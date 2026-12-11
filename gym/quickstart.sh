#!/bin/bash
# From synthetic captures to a scored patrol detector, in one command on the DGX.
#
#   TORCH_ENV=/path/to/shared/torch/venv bash gym/quickstart.sh     # first time (sets up ~/fsp-gym)
#   bash gym/quickstart.sh                                          # afterwards
#
# Steps: set up the venv if missing -> make sure there are captures in $DATA (generate them here only if GEN=here)
#        -> convert to COCO -> train RF-DETR -> score it by class and condition on the held-out split.
# Run it inside tmux; it takes a while. With HJ_URL and HJ_RUNNER_TOKEN exported, curves and results show live in the Gym.
#
# Knobs (environment variables, all optional):
#   DATA=~/fsp-data-v2  COCO=<DATA>-coco  OUT=~/fsp-runs/<date>-<name>  NAME="det-B synth pre-train"  SIZE=small  EPOCHS=40  BATCH=8  ACCUM=2
#   MODEL_ID=hj/patrol-det-b  INIT=<checkpoint to fine-tune from>  GEN=here (render captures on this machine)
#   SEEDS=1-60  FRAMES=8  WORKERS=4  GL=egl  TEST_SITE=lab (hold one site out entirely: tests a site the model never saw)
#   PROFILES=ugv-a,ugv-b,sweep (camera profiles from gym/camera_profiles.json, 10 to 60 cm; default: the one legacy camera)
#   RES=640 (train and score at this input size)  MAX_MIN=70 (stop training at this wall-clock cap, then score what exists)
#   EXTRA=~/fsp-data-v2 EXTRA_SEEDS=1-60 (mix in older captures)  TEST_PROFILE=ugv-a (hold a camera profile out of training)
#   BASELINE=auto|<run folder> (score an earlier model on this test set first; posted with the run at the end when the token is set; auto = latest long run)
#   INIT=auto (fine-tune from the latest long run)  RESCORE_SMALL=1 (re-score the two small early models at the end)
#   DATASET_ID=fsp/patrol-synth-v1 (the hub's dataset card)
#   INIT=best (start from the better of the latest cams run and its parent, by gym/pick_init.py)  BASELINE=init (score the model it starts from)
#   ADD_CAPTURES="sweep@81-120" (render more captures after the first pass: <profiles>@<seeds>, several separated by spaces; resumable, new seeds only)
#   RFS_T=0.1 RFS_MAX=3 (repeat factor sampling on the train split: rare classes such as fence_damage and anomaly repeat more)
#   EPOCHS=auto (as many epochs as fit MAX_MIN, from the size of the train split; SEC_PER_IMG=0.044 is what the DGX did on the cams run)
#   INIT=coco (train from the public pretrained RF-DETR weights)  BASELINE=best (score the previous best model, by gym/pick_init.py, on this test split)
#   BASELINE_VAL=1 (also score it on the validation frames: a 'previous best' reference line on the live curve)
#   COMPARE=1 (at the end, compare the new model with the one it started from and the long run, sim only, local; writes <run>/compare/)
set -euo pipefail
# hide torch/rfdetr/transformers deprecation and compile noise; our [eval]/[fix]/[post] lines and real errors stay.
# VERBOSE=1 restores everything. Python also applies gym/quiet.py when those scripts start.
if [ "${VERBOSE:-}" != "1" ] && [ "${VERBOSE:-}" != "true" ] && [ "${VERBOSE:-}" != "yes" ]; then
  export PYTHONWARNINGS="${PYTHONWARNINGS:-ignore:torch.jit.script is deprecated:FutureWarning,ignore:torch.jit.trace:FutureWarning,ignore:torch.jit.freeze is deprecated:FutureWarning,ignore:is_gradient_checkpointing is deprecated:FutureWarning,ignore:Use a size-specific:FutureWarning,ignore:The \`RFDETRLargeDeprecated\`:FutureWarning,ignore:size-specific segmentation:FutureWarning}"
fi
GYM="$(cd "$(dirname "$0")" && pwd)"
PY="$HOME/fsp-gym/bin/python"
DATA="${DATA:-$HOME/fsp-data-v2}"; COCO_ROOT="${COCO_ROOT:-$HOME/fsp-coco-outputs}"
COCO="${COCO:-$COCO_ROOT/$(basename "$DATA")${TEST_SITE:+-holdout-$TEST_SITE}${TEST_PROFILE:+-holdout-$TEST_PROFILE}}"
DATASET_ID="${DATASET_ID:-fsp/patrol-synth-v1}"
latest_long() { ls -dt "$HOME"/fsp-runs/*det-b-synth-long*/ 2>/dev/null | while read -r d; do [ -n "$(find "$d" -name "*.pth" -print -quit)" ] && { echo "${d%/}"; break; }; done; }
if [ "${INIT:-}" = "auto" ]; then INIT="$(latest_long || true)"; [ -n "$INIT" ] && echo "[quickstart] fine-tuning from $INIT" || echo "[quickstart] no long run found under ~/fsp-runs: training from COCO weights"; fi
if [ "${INIT:-}" = "best" ]; then
  INIT="$(python3 "$GYM/pick_init.py" "$HOME/fsp-runs" || true)"
  [ -n "$INIT" ] && echo "[quickstart] fine-tuning from $INIT" || echo "[quickstart] nothing to start from: training from COCO weights"
fi
if [ "${INIT:-}" = "coco" ]; then INIT=""; echo "[quickstart] training from the public pretrained RF-DETR weights (COCO), not from an earlier run"; fi
if [ "${BASELINE:-}" = "auto" ]; then BASELINE="$(latest_long || true)"; fi
if [ "${BASELINE:-}" = "init" ]; then BASELINE="${INIT:-}"; fi
if [ "${BASELINE:-}" = "best" ]; then   # the previous best model, scored on this run's test split as the 'previous best' line
  BASELINE="$(python3 "$GYM/pick_init.py" "$HOME/fsp-runs" || true)"
  [ -n "$BASELINE" ] && echo "[quickstart] previous best for before/after: $BASELINE" || echo "[quickstart] no earlier model found: no previous best line this run"
fi
NAME="${NAME:-det-B synth pre-train}"; SIZE="${SIZE:-small}"; EPOCHS="${EPOCHS:-40}"; BATCH="${BATCH:-8}"; ACCUM="${ACCUM:-2}"
MODEL_ID="${MODEL_ID:-hj/patrol-det-b}"
SLUG="$(echo "$NAME" | tr 'A-Z' 'a-z' | sed 's/[^a-z0-9]\{1,\}/-/g; s/^-//; s/-$//')"
OUT="${OUT:-$HOME/fsp-runs/$(date +%Y%m%d-%H%M)-$SLUG}"   # one folder per run, never overwritten

say() { printf '\n\033[1m[quickstart] %s\033[0m\n' "$*"; }
st() { [ -n "${FSP_PIPELINE:-}" ] && python3 "$GYM/pipeline.py" stage "$FSP_PIPELINE" "$@" >/dev/null 2>&1; return 0; }   # full run: stage timeline on the hub

if [ ! -x "$PY" ]; then say "setting up ~/fsp-gym"; sh "$GYM/setup.sh"; fi
"$PY" -c "import rfdetr" 2>/dev/null || { say "installing RF-DETR"; "$HOME/fsp-gym/bin/pip" install -q "rfdetr[train,loggers]"; }

mkdir -p "$DATA"
if [ -n "${HJ_URL:-}" ] && [ -n "${HJ_RUNNER_TOKEN:-}" ]; then   # machine load to the Compute page while this runs, tagged with the run
  "$PY" "$GYM/../runner/hj_agent.py" --node "${HJ_NODE:-$(hostname)}" --no-jobs --every 30 >/dev/null 2>&1 &
  AGENT=$!; trap 'kill $AGENT 2>/dev/null' EXIT
else
  say "HJ_URL and HJ_RUNNER_TOKEN are not set: this run will NOT show on the hub (it still trains and scores locally)"
  echo "  to post it afterwards: export both, then  python3 $GYM/post_run.py $OUT"
fi
if [ -n "${FSP_CONFIG_SHA256:-}" ] && [ -f "$FSP_PIPELINE/detector_inputs.json" ]; then
  # A previous attempt reached training. Never delete or reconstruct its frozen data on retry.
  EPOCHS=$("$PY" "$GYM/run_lineage.py" check-data "$FSP_PIPELINE" --coco "$COCO")
  say "reusing the verified detector inputs and their $EPOCHS-epoch schedule"
else
if [ -z "${FSP_REUSE_COCO:-}" ]; then   # a fresh dataset. FSP_REUSE_COCO=1 keeps one whose test split matches the pin.
st render start
if [ "${GEN:-}" = "here" ]; then
  say "rendering captures on this machine (seeds ${SEEDS:-1-60})"
  "$PY" -c "import playwright" 2>/dev/null || "$HOME/fsp-gym/bin/pip" install -q playwright
  if ! "$PY" -m playwright install chromium; then
    echo "Could not install the headless browser here. Make the captures on the Mac instead (see gym/README.md, step 1)."; exit 1
  fi
  for gl in ${GL:-egl vulkan swiftshader}; do   # first graphics backend that renders wins
    if "$PY" "$GYM/make_dataset.py" ${SIM_URL:+--url "$SIM_URL"} --out "$DATA" --seeds "${SEEDS:-1-60}" --frames "${FRAMES:-8}" --workers "${WORKERS:-4}" --gl "$gl" --no-pairs \
         ${PROFILES:+--profiles "$PROFILES"} ${V6_EXTRAS:+--v6-extras} --dataset-id "$DATASET_ID"; then break; fi
    echo "[quickstart] rendering with $gl failed; trying the next backend"
  done
fi
if [ "${GEN:-}" = "here" ] && [ -n "${ADD_CAPTURES:-}" ]; then   # a second render pass with other profiles or seeds; zips that exist are skipped
  for spec in $ADD_CAPTURES; do
    say "rendering more captures: profiles ${spec%@*}, seeds ${spec#*@}"
    for gl in ${GL:-egl vulkan swiftshader}; do
      if "$PY" "$GYM/make_dataset.py" ${SIM_URL:+--url "$SIM_URL"} --out "$DATA" --seeds "${spec#*@}" --frames "${FRAMES:-8}" --workers "${WORKERS:-4}" --gl "$gl" --no-pairs \
           --profiles "${spec%@*}" ${V6_EXTRAS:+--v6-extras} --dataset-id "$DATASET_ID"; then break; fi
      echo "[quickstart] rendering with $gl failed; trying the next backend"
    done
  done
fi
N=$(ls "$DATA"/*.zip 2>/dev/null | wc -l | tr -d ' ')
[ "$N" -ge 20 ] && st render done || st render failed
if [ "$N" -lt 20 ]; then
  echo "Only $N captures in $DATA. Make them on the Mac and copy them here:"
  echo "  python3 gym/make_dataset.py --out ~/fsp-data --seeds 1-60 --workers 3 --no-pairs"
  echo "  rsync -a --progress ~/fsp-data/ <you>@<dgx>:fsp-data/"
  echo "or run this script with GEN=here to render on the DGX."
  exit 1
fi

say "converting $N captures to COCO -> $COCO"
mkdir -p "$COCO_ROOT"
COCO_ROOT_REAL="$(realpath -m "$COCO_ROOT")"
COCO_REAL="$(realpath -m "$COCO")"
case "$COCO_REAL" in
  "$COCO_ROOT_REAL"/*) ;;
  *) echo "[quickstart] REFUSED: COCO must be a child of COCO_ROOT ($COCO_ROOT_REAL), got $COCO_REAL" >&2; exit 1 ;;
esac
[ "$COCO_REAL" != "$HOME" ] && [ "$COCO_REAL" != "/" ] || { echo "[quickstart] REFUSED: unsafe COCO output path" >&2; exit 1; }
is_same_or_child() {
  local child="$1" parent="$2"
  [ "$child" = "$parent" ] && return 0
  case "$child/" in "$parent/"*) return 0;; esac
  return 1
}
for INPUT in "$DATA" "${EXTRA:-}" "${ISAAC_COCO:-}" "${REAL_COCO:-}"; do
  [ -n "$INPUT" ] && [ -d "$INPUT" ] || continue
  INPUT_REAL="$(realpath -m "$INPUT")"
  if is_same_or_child "$COCO_REAL" "$INPUT_REAL" || is_same_or_child "$INPUT_REAL" "$COCO_REAL"; then
    echo "[quickstart] REFUSED: COCO output ($COCO_REAL) overlaps source data ($INPUT_REAL)" >&2
    exit 1
  fi
done
if [ -e "$COCO_REAL" ]; then
  [ -d "$COCO_REAL" ] && [ -f "$COCO_REAL/.fsp-generated-coco" ] || {
    echo "[quickstart] REFUSED: refusing to delete an existing unmarked directory: $COCO_REAL" >&2
    echo "[quickstart] Move it aside or set COCO to a fresh child of COCO_ROOT." >&2
    exit 1
  }
  if { [ -n "${FSP_CONFIG_SHA256:-}" ] || grep -q '^owner=' "$COCO_REAL/.fsp-generated-coco"; } && \
     ! grep -Fxq -- "owner=${FSP_CONFIG_SHA256:-}" "$COCO_REAL/.fsp-generated-coco"; then
    echo "[quickstart] REFUSED: existing COCO belongs to a different or unverified run. Use a fresh COCO." >&2; exit 1
  fi
  rm -rf -- "$COCO_REAL"
fi
mkdir -p "$COCO_REAL"
printf 'FSP generated COCO output; safe for quickstart to replace.\\n' > "$COCO_REAL/.fsp-generated-coco"
[ -z "${FSP_CONFIG_SHA256:-}" ] || printf 'owner=%s\n' "$FSP_CONFIG_SHA256" >> "$COCO_REAL/.fsp-generated-coco"
"$PY" "$GYM/fsp_to_coco.py" "$DATA" "$COCO_REAL" ${TEST_SITE:+--test-site "$TEST_SITE"} ${TEST_PROFILE:+--test-profile "$TEST_PROFILE"} \
  ${EXTRA:+--extra "$EXTRA"} ${EXTRA_SEEDS:+--extra-seeds "$EXTRA_SEEDS"} ${RFS_T:+--rfs-t "$RFS_T" --rfs-max "${RFS_MAX:-3}"}
if [ -n "${WILD:-}" ] && [ "${WILD}" != "0" ]; then   # wild training frames: degraded copies of a share of the train images (val and test stay clean)
  say "wild training frames on ${WILD_FRAC:-0.5} of train; wild.json records which field aggregates, if any, informed SIM sampling weights"
  "$PY" "$GYM/wild_augment.py" "$COCO" --frac "${WILD_FRAC:-0.5}" --seed "${WILD_SEED:-7}" ${FIELD_SIG:+--field-sig "$FIELD_SIG"} ${WILD_FLAT:+--flat-weights}
fi

if [ -n "${REAL_COCO:-}" ] && [ -f "$REAL_COCO/train/_annotations.coco.json" ]; then   # real public photos (HF VisDrone + COCO 2017 rehearsal), merged into train/valid; test stays frozen synthetic
  say "merging real public photo rehearsal from $REAL_COCO (HF VisDrone2019-DET + COCO 2017)"
  "$PY" "$GYM/merge_coco.py" "$COCO" "$REAL_COCO" --prefix real_ || {
    echo "[quickstart] REFUSED: the real-photo rehearsal dataset could not be merged cleanly; stopping before training." >&2
    exit 1
  }
fi

if [ -n "${ISAAC_COCO:-}" ] && [ -f "$ISAAC_COCO/train/_annotations.coco.json" ]; then   # photoreal frames of a real-site twin (gym/isaac_capture.py), kept private
  say "adding Isaac real-site frames from $ISAAC_COCO (the run becomes private; no frames are posted)"
  "$PY" "$GYM/merge_coco.py" "$COCO" "$ISAAC_COCO" --prefix isaac_ || {
    echo "[quickstart] REFUSED: the requested Isaac dataset could not be merged completely; stopping before training." >&2
    exit 1
  }
fi

else
  [ -f "$COCO/train/_annotations.coco.json" ] && [ -f "$COCO/test/_annotations.coco.json" ] || { echo "[quickstart] REFUSED: FSP_REUSE_COCO set but $COCO has no train and test annotations" >&2; exit 1; }
  say "reusing $COCO: rebuilding wild training copies from the current field aggregates; the test split is not rewritten"
  "$PY" "$GYM/wild_augment.py" "$COCO" --strip || exit 1
  if [ -n "${WILD:-}" ] && [ "${WILD}" != "0" ]; then
    "$PY" "$GYM/wild_augment.py" "$COCO" --frac "${WILD_FRAC:-0.5}" --seed "${WILD_SEED:-7}" ${FIELD_SIG:+--field-sig "$FIELD_SIG"} ${WILD_FLAT:+--flat-weights} || exit 1
  fi
fi

# Decontaminate before the audit: different seeds can render the same patrol moment (same beat, same
# viewpoint) and land in different splits, so near-duplicates of a test frame sit in train/valid. Drop those
# copies (train/valid only; the test split is never touched, its fingerprint is checked) with a report.
say "decontaminating cross-split near-duplicates (test split untouched, report in _decontamination.json)"
"$PY" "$GYM/decontaminate.py" "$COCO"
if [ -n "${FSP_PINNED_TEST:-}" ] && [ -z "${FSP_SKIP_CUDA_CHECK:-}" ]; then
  say "checking the test split against the frozen pin"
  "$PY" -c 'import sys; sys.path.insert(0, sys.argv[1]); from detscore import require_pinned_test; print("[pinned-test]", require_pinned_test(sys.argv[2], sys.argv[3])[:16])' "$GYM" "$COCO/test" "$FSP_PINNED_TEST" || exit 1
fi

# Audit the final dataset (including any real-site twin) before augmentation or training.
say "auditing dataset provenance, labels and cross-split leakage"
"$PY" "$GYM/dataset_audit.py" --data "$COCO" --strict

if [ "$EPOCHS" = "auto" ]; then   # as many epochs as fit the time cap, from how many train images there are (repeats included)
  EPOCHS=$("$PY" - "$COCO" "${MAX_MIN:-70}" "${SEC_PER_IMG:-0.044}" <<'PYEOF'
import json, sys
n = len(json.load(open(sys.argv[1] + "/train/_annotations.coco.json"))["images"])
cap, spi = float(sys.argv[2]), float(sys.argv[3])
print(max(8, min(30, int(cap * 0.95 / (n * spi / 60)))))
PYEOF
)
  say "EPOCHS=auto: $EPOCHS epochs fit the ${MAX_MIN:-70} min cap at ${SEC_PER_IMG:-0.044} s per train image"
fi

if [ -n "${FSP_CONFIG_SHA256:-}" ]; then
  "$PY" "$GYM/run_lineage.py" pin-data "$FSP_PIPELINE" --coco "$COCO" --epochs "$EPOCHS"
fi
fi  # frozen data reuse vs. build

if [ -n "${BASELINE:-}" ] && [ -d "$BASELINE" ]; then
  say "baseline: scoring $(basename "$BASELINE") on this test split (posted with the run at the end, for new vs parent)"
  "$PY" "$GYM/eval_detector.py" --data "$COCO" --split test --ckpt "$BASELINE" --size "$SIZE" --model-id baseline --no-publish --replay 0 \
    --out "$OUT/baseline-$(basename "$BASELINE")" || echo "[quickstart] baseline scoring failed; carrying on"
  if [ -n "${BASELINE_VAL:-}" ]; then   # same model on the validation frames, so the live curve has a 'previous best' reference line
    say "previous best on the validation frames (reference line for the live curve)"; mkdir -p "$OUT"
    if CORRUPT= "$PY" "$GYM/eval_detector.py" --data "$COCO" --split valid --ckpt "$BASELINE" --size "$SIZE" --model-id baseline --no-publish --replay 0 \
         --out "$OUT/.prevbest-val" >/dev/null 2>&1 && [ -f "$OUT/.prevbest-val/eval.json" ]; then
      mv "$OUT/.prevbest-val/eval.json" "$OUT/prevbest_val.json"; export PREV_BEST_VAL="$OUT/prevbest_val.json"
    else echo "[quickstart] validation score of the previous best failed; the curve just has no reference line"; fi
    rm -rf "$OUT/.prevbest-val"
    export PREV_BEST_TEST="$OUT/baseline-$(basename "$BASELINE")/eval.json" PREV_BEST_NAME="$(basename "$BASELINE")"
  fi
fi

say "training $SIZE for $EPOCHS epochs -> $OUT"
st train start
"$PY" "$GYM/train_detector.py" --data "$COCO" --name "$NAME" --size "$SIZE" --epochs "$EPOCHS" --batch "$BATCH" --accum "$ACCUM" \
      --out "$OUT" --model-id "$MODEL_ID" ${INIT:+--init "$INIT"} --public --dataset-id "$DATASET_ID" \
      --seed "${SEED:-42}" ${RES:+--resolution "$RES"} ${MAX_MIN:+--max-minutes "$MAX_MIN"}

st train done
say "scoring on the held-out split"
st eval start
RUN_ID=$("$PY" -c "import json,sys; print(json.load(open(sys.argv[1])).get('run_id') or '')" "$OUT/summary.json" 2>/dev/null || true)
"$PY" "$GYM/eval_detector.py" --data "$COCO" --split test --ckpt "$OUT" --size "$SIZE" --model-id "$MODEL_ID" ${RUN_ID:+--run-id "$RUN_ID"}
st eval done
if [ -n "${COMPARE:-}" ]; then   # new model against the one it started from and the long run: same test split, sim only, nothing posted
  say "comparing the new model with the one it started from (sim only, local)"
  CMP=(--model "new=$OUT:$GYM/classmaps/ours-7.yaml")
  [ -n "${INIT:-}" ] && [ -d "$INIT" ] && CMP+=(--model "start=$INIT:$GYM/classmaps/ours-7.yaml")
  [ -n "${BASELINE:-}" ] && [ -d "$BASELINE" ] && [ "$BASELINE" != "${INIT:-}" ] && CMP+=(--model "previous=$BASELINE:$GYM/classmaps/ours-7.yaml")
  LONG_DIR="$(latest_long || true)"; [ -n "$LONG_DIR" ] && [ "$LONG_DIR" != "${INIT:-}" ] && [ "$LONG_DIR" != "${BASELINE:-}" ] && CMP+=(--model "long=$LONG_DIR:$GYM/classmaps/ours-7.yaml")
  if [ "${#CMP[@]}" -lt 4 ]; then echo "[quickstart] nothing earlier to compare with; skipping the compare"
  elif "$PY" "$GYM/compare.py" --data "$COCO" --split test "${CMP[@]}" --out "$OUT/compare" > "$OUT/compare.log" 2>&1; then
    awk '/^## Headline/{p=1} /^## Per class/{p=0} p' "$OUT/compare/compare.md"
    echo "  full table: $OUT/compare/compare.md"
  else
    echo "[quickstart] compare failed (see $OUT/compare.log); the run itself is fine"
  fi
fi
if [ -n "${RESCORE_SMALL:-}" ]; then say "re-scoring the two small early models on one shared test set"; PY="$PY" bash "$GYM/rescore.sh" || true; fi
if [ -n "${HJ_URL:-}" ] && [ -n "${HJ_RUNNER_TOKEN:-}" ]; then   # the parent's baseline score, dataset split counts and the run summary
  say "posting the baseline, dataset card and summary to the hub"
  "$PY" "$GYM/post_run.py" "$OUT" --name "$NAME" --model-id "$MODEL_ID" --dataset-id "$DATASET_ID" || echo "[quickstart] posting failed; rerun: python3 $GYM/post_run.py $OUT"
fi
say "done"
echo "  results:      $OUT/eval.json   (score per class and per light/weather)"
echo "  training log: $OUT/metrics.csv · $OUT/summary.json"
echo "  checkpoints:  $OUT/*.pth"
if [ -n "${HJ_URL:-}" ]; then
  echo "  watch it:     $HJ_URL/hub/#/watch/$MODEL_ID"
  echo "  on the hub:   $HJ_URL/hub/#/runs  and  $HJ_URL/hub/#/compare"
fi
