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
set -euo pipefail
GYM="$(cd "$(dirname "$0")" && pwd)"
PY="$HOME/fsp-gym/bin/python"
DATA="${DATA:-$HOME/fsp-data-v2}"; COCO="${COCO:-$DATA-coco${TEST_SITE:+-holdout-$TEST_SITE}}"
NAME="${NAME:-det-B synth pre-train}"; SIZE="${SIZE:-small}"; EPOCHS="${EPOCHS:-40}"; BATCH="${BATCH:-8}"; ACCUM="${ACCUM:-2}"
MODEL_ID="${MODEL_ID:-hj/patrol-det-b}"
SLUG="$(echo "$NAME" | tr 'A-Z' 'a-z' | sed 's/[^a-z0-9]\{1,\}/-/g; s/^-//; s/-$//')"
OUT="${OUT:-$HOME/fsp-runs/$(date +%Y%m%d-%H%M)-$SLUG}"   # one folder per run, never overwritten

say() { printf '\n\033[1m[quickstart] %s\033[0m\n' "$*"; }

if [ ! -x "$PY" ]; then say "setting up ~/fsp-gym"; sh "$GYM/setup.sh"; fi
"$PY" -c "import rfdetr" 2>/dev/null || { say "installing RF-DETR"; "$HOME/fsp-gym/bin/pip" install -q "rfdetr[train,loggers]"; }

mkdir -p "$DATA"
if [ -n "${HJ_URL:-}" ] && [ -n "${HJ_RUNNER_TOKEN:-}" ]; then   # machine load to the Compute page while this runs
  "$PY" "$GYM/../runner/hj_agent.py" --node "${HJ_NODE:-$(hostname)}" --no-jobs --every 30 >/dev/null 2>&1 &
  AGENT=$!; trap 'kill $AGENT 2>/dev/null' EXIT
fi
if [ "${GEN:-}" = "here" ]; then
  say "rendering captures on this machine (seeds ${SEEDS:-1-60})"
  "$PY" -c "import playwright" 2>/dev/null || "$HOME/fsp-gym/bin/pip" install -q playwright
  if ! "$PY" -m playwright install chromium; then
    echo "Could not install the headless browser here. Make the captures on the Mac instead (see gym/README.md, step 1)."; exit 1
  fi
  for gl in ${GL:-egl vulkan swiftshader}; do   # first graphics backend that renders wins
    if "$PY" "$GYM/make_dataset.py" --out "$DATA" --seeds "${SEEDS:-1-60}" --frames "${FRAMES:-8}" --workers "${WORKERS:-4}" --gl "$gl" --no-pairs; then break; fi
    echo "[quickstart] rendering with $gl failed; trying the next backend"
  done
fi
N=$(ls "$DATA"/*.zip 2>/dev/null | wc -l | tr -d ' ')
if [ "$N" -lt 20 ]; then
  echo "Only $N captures in $DATA. Make them on the Mac and copy them here:"
  echo "  python3 gym/make_dataset.py --out ~/fsp-data --seeds 1-60 --workers 3 --no-pairs"
  echo "  rsync -a --progress ~/fsp-data/ <you>@<dgx>:fsp-data/"
  echo "or run this script with GEN=here to render on the DGX."
  exit 1
fi

say "converting $N captures to COCO -> $COCO"
rm -rf "$COCO"; "$PY" "$GYM/fsp_to_coco.py" "$DATA" "$COCO" ${TEST_SITE:+--test-site "$TEST_SITE"}

say "training $SIZE for $EPOCHS epochs -> $OUT"
"$PY" "$GYM/train_detector.py" --data "$COCO" --name "$NAME" --size "$SIZE" --epochs "$EPOCHS" --batch "$BATCH" --accum "$ACCUM" \
      --out "$OUT" --model-id "$MODEL_ID" ${INIT:+--init "$INIT"} --public

say "scoring on the held-out split"
RUN_ID=$("$PY" -c "import json,sys; print(json.load(open(sys.argv[1])).get('run_id') or '')" "$OUT/summary.json" 2>/dev/null || true)
"$PY" "$GYM/eval_detector.py" --data "$COCO" --split test --ckpt "$OUT" --size "$SIZE" --model-id "$MODEL_ID" ${RUN_ID:+--run-id "$RUN_ID"}
say "done"
echo "  results:      $OUT/eval.json   (score per class and per light/weather)"
echo "  training log: $OUT/metrics.csv · $OUT/summary.json"
echo "  checkpoints:  $OUT/*.pth"
if [ -n "${HJ_URL:-}" ]; then
  echo "  watch it:     $HJ_URL/hub/#/watch/$MODEL_ID"
  echo "  on the hub:   $HJ_URL/hub/#/runs  and  $HJ_URL/hub/#/bench/fsp/detector-conditions-v0"
fi
