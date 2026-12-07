#!/bin/bash
# Hardware and software spec sweep, beside a running full run (read-only towards it).
#   1. camera settings on the detector: the latest full run's detector scored again on the same test images as a
#      720p, 480p and 360p sensor, a compressed stream, motion blur and low light (GPU, ~10 min, nothing posted)
#   2. the patrol sim: every spec one at a time, then three stacks, with the measured camera factors (CPU, ~20-40 min)
#   posted as one run: "hardware and software spec sweep". With COSTS=<your cost file> it is posted members-only.
#   curl -fsSL $HJ_URL/get/gym.sh | SRC=~/fsp-specs-src FETCH_ONLY=1 bash && bash ~/fsp-specs-src/gym/spec_sweep.sh
set -uo pipefail
GYM="$(cd "$(dirname "$0")" && pwd)"; SRC="$(cd "$GYM/.." && pwd)"
PY="$HOME/fsp-gym/bin/python"; [ -x "$PY" ] || PY=python3
FULL_DIR="${FULL_DIR:-$HOME/fsp-full/current}"; OUT="${OUT:-$HOME/fsp-specs}"; mkdir -p "$OUT"
COCO="${COCO:-$HOME/fsp-data-v4-cams2-coco}"
DET="${DET:-$(python3 "$GYM/pipeline.py" show "$FULL_DIR" 2>/dev/null | python3 -c 'import json,sys; print((json.load(sys.stdin).get("paths") or {}).get("detector_out",""))' 2>/dev/null)}"
EV=""
if [ -z "${NO_CAMERA:-}" ] && [ -n "$DET" ] && [ -d "$DET" ] && [ -d "$COCO/test" ]; then
  echo "[specs] 1/2 camera settings on the detector in $DET"
  if CORRUPT= "$PY" "$GYM/eval_detector.py" --data "$COCO" --split test --ckpt "$DET" --size "${SIZE:-small}" --model-id spec-sweep --no-publish --replay 0 \
       --corrupt "cam_720p,cam_480p,cam_360p,jpeg_q30,motion_blur,low_light,low_light_enh,motion_blur_enh" --corrupt-n "${CORRUPT_N:-300}" --out "$OUT/camera"; then EV="$OUT/camera/eval.json"
  else echo "[specs] the camera sweep failed; the patrol sweep uses the assumed camera factors"; fi
else
  echo "[specs] no detector run or test set found (DET=$DET, COCO=$COCO): the patrol sweep uses the assumed camera factors"
fi
echo "[specs] 2/2 patrol sim, every spec"
exec "$PY" "$SRC/fsp_patrol/specs.py" --out "$OUT" ${EV:+--detector-eval "$EV"} ${COSTS:+--costs "$COSTS"} --sites "${SPECS_SITES:-40}" --hard-sites "${SPECS_HARD_SITES:-12}" --eps-per-site "${SPECS_EPS:-3}"
