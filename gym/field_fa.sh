#!/bin/bash
# FIELD false alarms on real footage, on this machine only (gym/field_fa.py). Through the bootstrap:
#   curl -fsSL .../get/gym.sh | FIELD_FA=1 FIELD_FA_DATA=<ingested folder or a video file> bash
# FIELD_FA_DATA: an ingest_robot.py output folder, or a video / bag (ingested first into ~/fsp-field/<name>, every frame, no
# motion filter, so per-hour rates are exact). MODELS="name=path:classmap ..." (default: the latest cams2 run, our 7 classes).
# ABSENT=fence_damage,anomaly: classes a person who watched the footage says are not in it (their detections are false
# alarms). K=3 N=5: the alert rule. POST_FIELD=1 with HJ_URL and HJ_RUNNER_TOKEN posts the numbers as a private FIELD run.
# Frames, crops and the review folder never leave this machine.
set -euo pipefail
GYM="$(cd "$(dirname "$0")" && pwd)"
PY="${PY:-$HOME/fsp-gym/bin/python}"; [ -x "$PY" ] || PY=python3
: "${FIELD_FA_DATA:?set FIELD_FA_DATA to an ingested folder or a video file}"
export FSP_SOURCE=FIELD
D="$FIELD_FA_DATA"
if [ -f "$D" ]; then
  ING="$HOME/fsp-field/$(basename "${D%.*}" | tr -c 'A-Za-z0-9_-\n' '-')-all"
  if [ ! -f "$ING/all/_manifest.jsonl" ]; then
    echo "[field-fa] ingesting every frame of $(basename "$D") -> $ING (local)"
    "$PY" "$GYM/ingest_robot.py" "$D" --out "$ING" --fps 0 --min-motion 0 ${CAMERA_PROFILE:+--camera-profile "$CAMERA_PROFILE"}
  fi
  D="$ING"
fi
latest_cams2() { ls -dt "$HOME"/fsp-runs/*cams2*/ 2>/dev/null | while read -r d; do [ -f "$d/eval.json" ] && { echo "${d%/}"; break; }; done; }
MODELS="${MODELS:-ours=$(latest_cams2):classmaps/ours-7.yaml}"
case "$MODELS" in *"=:"*) echo "[field-fa] no scored cams2 run under ~/fsp-runs; set MODELS=\"name=<run folder>:classmaps/ours-7.yaml\""; exit 1;; esac
OUT="${FA_OUT:-$HOME/fsp-field-fa/$(date +%Y%m%d-%H%M)-$(basename "$D")}"
ARGS=(); for m in $MODELS; do ARGS+=(--model "$m"); done
CAL="${CALIB:-${COCO:-$HOME/fsp-data-v4-cams2-coco}/test}"; [ -f "$CAL/_annotations.coco.json" ] || CAL=""
( cd "$GYM" && "$PY" field_fa.py --data "$D" "${ARGS[@]}" --absent "${ABSENT:-fence_damage,anomaly}" --k "${K:-3}" --n "${N:-5}" --out "$OUT" ${CAL:+--calib "$CAL"} )
if [ -n "${POST_FIELD:-}" ] && [ -n "${HJ_URL:-}" ] && [ -n "${HJ_RUNNER_TOKEN:-}" ]; then
  "$PY" "$GYM/post_run.py" "$OUT" --field-fa
else
  echo "[field-fa] nothing posted (POST_FIELD=1 with the token posts the numbers as a private FIELD run; crops never leave)"
fi
echo "[field-fa] review: $OUT/review/*/contact_sheet.jpg · numbers: $OUT/field_fa.md"
