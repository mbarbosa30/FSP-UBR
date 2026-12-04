#!/bin/bash
# Re-score a finished run and its parent with the shared scorer (gym/detscore.py) and re-post.
#   FIX_SCORES=1 bash -c 'curl -fsSL $HJ_URL/get/gym.sh | bash'      (with HJ_URL and HJ_RUNNER_TOKEN in front, as for any run)
#   bash gym/rescore_run.sh                                            the latest *det-b-cams* run under ~/fsp-runs
#   RUN=~/fsp-runs/<folder> bash gym/rescore_run.sh                    another run
#
# What it does, in order:
#   1. scores the run, at the input size it was trained at, on the test split it was trained with  -> <run>/fixed-eval/eval.json
#   2. scores its parent on that same split                                                        -> <run>/fixed-baseline-<parent>/eval.json
#   3. runs compare.py on the same two checkpoints and the same split, and checks that it gives the same mAP50 as step 1 and 2
#      (the two tools disagreed on 4 Dec: 0.907 against 0.856 for the same model). A mismatch stops here and nothing is posted.
#   4. posts the corrected scores. The old score of each stays on the hub, marked superseded; nothing is overwritten.
# Needs the GPU, a minute or two per model. Nothing is retrained. Frames never leave this machine.
set -uo pipefail
# hide torch/rfdetr/transformers deprecation and compile noise; our [eval]/[fix]/[post] lines and real errors stay.
# VERBOSE=1 restores everything. Python also applies gym/quiet.py when those scripts start.
if [ "${VERBOSE:-}" != "1" ] && [ "${VERBOSE:-}" != "true" ] && [ "${VERBOSE:-}" != "yes" ]; then
  export PYTHONWARNINGS="${PYTHONWARNINGS:-ignore:torch.jit.script is deprecated:FutureWarning,ignore:torch.jit.trace:FutureWarning,ignore:torch.jit.freeze is deprecated:FutureWarning,ignore:is_gradient_checkpointing is deprecated:FutureWarning,ignore:Use a size-specific:FutureWarning,ignore:The \`RFDETRLargeDeprecated\`:FutureWarning,ignore:size-specific segmentation:FutureWarning}"
fi
GYM="$(cd "$(dirname "$0")" && pwd)"
PY="${PY:-$HOME/fsp-gym/bin/python}"
RUN="${RUN:-$(ls -dt "$HOME"/fsp-runs/*det-b-cams*/ 2>/dev/null | head -1)}"; RUN="${RUN%/}"
[ -d "$RUN" ] && [ -f "$RUN/config.json" ] || { echo "[fix] no run folder with a config.json (looked for ~/fsp-runs/*det-b-cams*; set RUN=<folder>)"; exit 1; }
cfg() { "$PY" -c "import json,sys; v=json.load(open(sys.argv[1])).get(sys.argv[2]); print('' if v is None else v)" "$RUN/config.json" "$1"; }
COCO="${COCO:-$(cfg data)}"; SIZE="$(cfg size)"; SIZE="${SIZE:-small}"; MID="$(cfg model_id)"; INIT="$(cfg init)"
[ -f "$COCO/test/_annotations.coco.json" ] || { echo "[fix] no test split at $COCO/test (the run was trained on it; set COCO=<folder> if it moved)"; exit 1; }
PARENT=""; [ -n "$INIT" ] && [ "$INIT" != "coco" ] && PARENT="$(dirname "$INIT")"
echo "[fix] run $RUN  (model $MID, size $SIZE, input $(cfg resolution) px)"
echo "[fix] test split $COCO/test"
echo "[fix] parent ${PARENT:-none (trained from COCO weights)}"

echo; echo "[fix] 1/4 scoring the run"
"$PY" "$GYM/eval_detector.py" --data "$COCO" --split test --ckpt "$RUN" --size "$SIZE" --model-id "${MID:-hj/patrol-det}" --no-publish --replay 0 --out "$RUN/fixed-eval" || { echo "[fix] scoring failed"; exit 1; }
MODELS=(--model "run=$RUN:$GYM/classmaps/ours-7.yaml")
if [ -n "$PARENT" ] && [ -d "$PARENT" ]; then
  echo; echo "[fix] 2/4 scoring the parent on the same split"
  "$PY" "$GYM/eval_detector.py" --data "$COCO" --split test --ckpt "$PARENT" --size "$SIZE" --model-id baseline --no-publish --replay 0 --out "$RUN/fixed-baseline-$(basename "$PARENT")" || { echo "[fix] parent scoring failed"; exit 1; }
  MODELS+=(--model "parent=$PARENT:$GYM/classmaps/ours-7.yaml")
else
  echo; echo "[fix] 2/4 no parent folder on this machine: skipped"
fi

echo; echo "[fix] 3/4 checking eval_detector and compare.py agree on the same checkpoints"
"$PY" "$GYM/compare.py" --data "$COCO" --split test "${MODELS[@]}" --out "$RUN/fixed-compare" > "$RUN/fixed-compare.log" 2>&1 || { echo "[fix] compare.py failed, see $RUN/fixed-compare.log"; tail -5 "$RUN/fixed-compare.log"; exit 1; }
"$PY" - "$RUN" "$(basename "${PARENT:-none}")" <<'PYEOF' || { echo "[fix] STOPPED: the two scorers disagree. Nothing was posted. Send me $RUN/fixed-compare.log and the numbers above."; exit 3; }
import json, os, sys
run, parent = sys.argv[1], sys.argv[2]
cmp_ = {m["name"]: m for m in json.load(open(f"{run}/fixed-compare/compare.json"))["models"]}
rows = [("run", f"{run}/fixed-eval/eval.json")] + ([("parent", f"{run}/fixed-baseline-{parent}/eval.json")] if "parent" in cmp_ else [])
bad = False
print(f"  {'model':8} {'eval_detector':>14} {'compare.py':>11}  input px (how it was chosen)")
for name, path in rows:
    ev, c = json.load(open(path)), cmp_[name]
    d = abs(ev["map50"] - c["own"]["map50"]); ok = d <= 0.002 and ev["test_set_sha256"].startswith(json.load(open(f"{run}/fixed-compare/compare.json"))["test_set_sha256"][:16])
    inf = c.get("inference") or {}
    print(f"  {name:8} {ev['map50']:14.4f} {c['own']['map50']:11.4f}  {inf.get('resolution')} ({inf.get('resolution_source')})  {'OK' if ok else 'MISMATCH ' + format(d, '.4f')}")
    bad |= not ok
sys.exit(1 if bad else 0)
PYEOF

echo; echo "[fix] 4/4 posting the corrected scores"
if [ -n "${HJ_URL:-}" ] && [ -n "${HJ_RUNNER_TOKEN:-}" ]; then
  "$PY" "$GYM/post_run.py" "$RUN" --rescore
else
  echo "  HJ_URL and HJ_RUNNER_TOKEN are not set, so nothing was posted. The corrected scores are in $RUN/fixed-eval and $RUN/fixed-baseline-*."
  echo "  To post them:  HJ_URL=... HJ_RUNNER_TOKEN=... python3 $GYM/post_run.py $RUN --rescore"
fi
