#!/bin/bash
# huggingJorge gym, first run in one line (run it inside tmux on the GPU machine):
#   curl -fsSL https://fsp-ubr.marco-149.workers.dev/get/gym.sh | bash
# Downloads the gym scripts, finds the shared PyTorch, renders a small synthetic patrol dataset on this machine,
# trains a small detector and scores it. Each run is saved in its own folder under ~/fsp-runs/.
# Optional: export HJ_URL and HJ_RUNNER_TOKEN first to see the curve and scores live in the Gym.
# Bigger runs: FULL=1 (300 captures, small, 40 epochs, ~1.5 h) · LONG=1 (1,500 captures, small, 60 epochs, ~8-10 h).
# CAMS=1 (~2 h): renders 400 new captures from per-robot camera profiles at 10 to 60 cm, mixes in 300 older ones,
#   fine-tunes the long model at 640x640 with a 70 min training cap, scores per camera profile and height bin, and
#   re-scores the two small early models on one shared test set.
# TEST_SITE=lab holds one site out of training entirely, to test a place the model has never seen.
# FIELD=1 FIELD_DATA=<labelled real frames> MODELS="ours=<run>:classmaps/ours-7.yaml …" scores checkpoints on real frames
#   locally (gym/field_eval.sh). Every number is FIELD; nothing is posted unless POST_FIELD=1 (private metrics only).
# POST_RUN=~/fsp-runs/<folder> posts a run that was trained without the token (curves, scores, baseline, dataset counts),
#   e.g.  curl -fsSL .../get/gym.sh | SRC=~/fsp-gym-post CAMS=1 POST_RUN=~/fsp-runs/<folder> bash   (with HJ_URL and HJ_RUNNER_TOKEN exported)
set -e
SRC="${SRC:-$HOME/fsp-gym-src}"
mkdir -p "$SRC"
# the bundle's SHA-256 is written into this script whenever the bundle is rebuilt (tools/pack_gym.sh); a mismatch stops here
GYM_SHA256="c873dfc99b04f1db07f22677978b11dba24c7348c89adf835f02eff9ad9907ac"
TMP="$(mktemp)"; curl -fsSL https://fsp-ubr.marco-149.workers.dev/get/fsp-gym.tar.gz -o "$TMP"
GOT="$( (sha256sum "$TMP" 2>/dev/null || shasum -a 256 "$TMP") | cut -d' ' -f1)"
[ "$GOT" = "$GYM_SHA256" ] || { echo "[gym] bundle checksum mismatch (got $GOT, expected $GYM_SHA256): not running it"; rm -f "$TMP"; exit 1; }
tar -xzf "$TMP" -C "$SRC"; rm -f "$TMP"
if [ -n "${FETCH_ONLY:-}" ]; then echo "[gym] verified scripts unpacked in $SRC (nothing run)"; exit 0; fi   # curl … | SRC=~/fsp-gym-field FETCH_ONLY=1 bash
if [ -z "${TORCH_ENV:-}" ] && [ ! -x "$HOME/fsp-gym/bin/python" ]; then
  for c in /data/shared/*/ /data/shared/*/*/ /data/shared/*/*/*/ "$HOME"/venvs/*/ "$HOME"/.venv/; do
    [ -x "${c}bin/python" ] && "${c}bin/python" -c "import torch, sys; sys.exit(0 if torch.cuda.is_available() else 1)" 2>/dev/null && { TORCH_ENV="${c%/}"; break; }
  done
  [ -n "${TORCH_ENV:-}" ] || { echo "Could not find the shared PyTorch venv. Rerun with TORCH_ENV=/path/to/it"; exit 1; }
  echo "[gym] using PyTorch from $TORCH_ENV"
fi
export TORCH_ENV
if [ -n "${RESCORE:-}" ]; then   # re-score the latest run with the current scoring script: curl … | RESCORE=1 bash   (or RESCORE=~/fsp-runs/<folder>)
  RUN_DIR="$([ "$RESCORE" = 1 ] && ls -dt "$HOME"/fsp-runs/*/ 2>/dev/null | head -1 || echo "$RESCORE")"; RUN_DIR="${RUN_DIR%/}"
  [ -d "$RUN_DIR" ] || { echo "No run folder found (looked in ~/fsp-runs)"; exit 1; }
  RUN_ID=$("$HOME/fsp-gym/bin/python" -c "import json,sys; print(json.load(open(sys.argv[1])).get('run_id') or '')" "$RUN_DIR/summary.json" 2>/dev/null || true)
  echo "[gym] re-scoring $RUN_DIR"
  exec "$HOME/fsp-gym/bin/python" "$SRC/gym/eval_detector.py" --data "${COCO:-$HOME/fsp-data-v2-coco}" --split test --ckpt "$RUN_DIR" --size "${SIZE:-small}" --model-id "${MODEL_ID:-hj/patrol-det-b-long}" ${RUN_ID:+--run-id "$RUN_ID"}
fi
if [ -n "${FIELD:-}" ]; then   # score checkpoints on real robot frames, on this machine only: curl … | FIELD=1 FIELD_DATA=<folder> MODELS="name=path:classmap …" bash
  exec bash "$SRC/gym/field_eval.sh"
fi
if [ -n "${LONG:-}" ]; then   # overnight: 1,500 captures (12,000 images), RF-DETR small, 60 epochs; roughly 8-10 h on one DGX Spark
  export SEEDS="${SEEDS:-1-300}" SIZE="${SIZE:-small}" EPOCHS="${EPOCHS:-60}" BATCH="${BATCH:-16}" ACCUM="${ACCUM:-1}" NAME="${NAME:-det-B synth long}" MODEL_ID="${MODEL_ID:-hj/patrol-det-b-long}"
fi
if [ -n "${CAMS:-}" ]; then   # ~2 h on one DGX Spark: camera profiles, 640 input, fine-tune from the long run, time-capped
  export DATA="${DATA:-$HOME/fsp-data-v3-cams}" PROFILES="${PROFILES:-ugv-a:2,ugv-b:2,sweep:3}" SEEDS="${SEEDS:-1-80}" \
         EXTRA="${EXTRA:-$HOME/fsp-data-v2}" EXTRA_SEEDS="${EXTRA_SEEDS:-1-60}" SIZE="${SIZE:-small}" RES="${RES:-640}" \
         EPOCHS="${EPOCHS:-15}" MAX_MIN="${MAX_MIN:-70}" BATCH="${BATCH:-16}" ACCUM="${ACCUM:-1}" INIT="${INIT:-auto}" BASELINE="${BASELINE:-auto}" \
         RESCORE_SMALL="${RESCORE_SMALL:-1}" NAME="${NAME:-det-B cams 640}" MODEL_ID="${MODEL_ID:-hj/patrol-det-b-cams}" DATASET_ID="${DATASET_ID:-fsp/patrol-synth-cams-v1}"
fi
if [ -n "${FULL:-}" ]; then
  export SEEDS="${SEEDS:-1-60}" SIZE="${SIZE:-small}" EPOCHS="${EPOCHS:-40}" NAME="${NAME:-det-B synth pre-train}" MODEL_ID="${MODEL_ID:-hj/patrol-det-b}"
fi
if [ -n "${POST_RUN:-}" ]; then
  export RECIPE="${RECIPE:-$([ -n "${CAMS:-}" ] && echo cams || ([ -n "${LONG:-}" ] && echo long) || echo "")}"
  PYB="$HOME/fsp-gym/bin/python"; [ -x "$PYB" ] || PYB=python3
  exec "$PYB" "$SRC/gym/post_run.py" "$POST_RUN" ${NAME:+--name "$NAME"} ${MODEL_ID:+--model-id "$MODEL_ID"} ${DATASET_ID:+--dataset-id "$DATASET_ID"}
fi
export RECIPE="${RECIPE:-$([ -n "${TEST_SITE:-}" ] && echo unseen || ([ -n "${LONG:-}" ] && echo long) || ([ -n "${CAMS:-}" ] && echo cams) || ([ -n "${FULL:-}" ] && echo full) || echo quick)}"
export GEN="${GEN:-here}" SEEDS="${SEEDS:-1-12}" SIZE="${SIZE:-nano}" EPOCHS="${EPOCHS:-12}" NAME="${NAME:-quick run}" MODEL_ID="${MODEL_ID:-hj/patrol-det-quick}"
exec bash "$SRC/gym/quickstart.sh"
