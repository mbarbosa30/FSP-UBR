#!/bin/bash
# huggingJorge gym, first run in one line (run it inside tmux on the GPU machine):
#   curl -fsSL https://fsp-ubr.marco-149.workers.dev/get/gym.sh | bash
# Downloads the gym scripts, finds the shared PyTorch, renders a small synthetic patrol dataset on this machine,
# trains a small detector and scores it. Everything is saved under ~/fsp-gym-src/gym/runs/.
# Optional: export HJ_URL and HJ_RUNNER_TOKEN first to see the curve and scores live in the Gym.
# Bigger run: SEEDS=1-60 SIZE=small EPOCHS=40 NAME="det-B synth pre-train" (same command).
set -e
SRC="${SRC:-$HOME/fsp-gym-src}"
mkdir -p "$SRC"
curl -fsSL https://fsp-ubr.marco-149.workers.dev/get/fsp-gym.tar.gz | tar -xz -C "$SRC"
if [ -z "${TORCH_ENV:-}" ] && [ ! -x "$HOME/fsp-gym/bin/python" ]; then
  for c in /data/shared/*/ /data/shared/*/*/ /data/shared/*/*/*/ "$HOME"/venvs/*/ "$HOME"/.venv/; do
    [ -x "${c}bin/python" ] && "${c}bin/python" -c "import torch, sys; sys.exit(0 if torch.cuda.is_available() else 1)" 2>/dev/null && { TORCH_ENV="${c%/}"; break; }
  done
  [ -n "${TORCH_ENV:-}" ] || { echo "Could not find the shared PyTorch venv. Rerun with TORCH_ENV=/path/to/it"; exit 1; }
  echo "[gym] using PyTorch from $TORCH_ENV"
fi
export TORCH_ENV
export GEN="${GEN:-here}" SEEDS="${SEEDS:-1-12}" SIZE="${SIZE:-nano}" EPOCHS="${EPOCHS:-12}" NAME="${NAME:-first run}" MODEL_ID="${MODEL_ID:-hj/patrol-det-first}"
exec bash "$SRC/gym/quickstart.sh"
