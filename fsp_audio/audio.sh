#!/bin/bash
# AUDIO=1 (through web/get/gym.sh) or a stage of FSP_FULL=1: simulated hearing for the rover's 4-microphone array.
# Resumable: paste the same line again and finished parts are skipped (rendered splits, epochs, the eval). NEW=1 archives
# a finished run and starts another. Everything it reports is SIM; latency is labelled with the machine it ran on (DGX).
#
#   open clips  FSD50K CC0 / CC-BY clips for 8 event classes and 8 beds, fetched clip by clip (a few hundred MB, once)
#   data        ~10,400 five-second scenes + 7 h of background-only trap audio (3 h validation, 4 h test), rendered on the CPU cores
#   train       CRNN, 60 epochs, best epoch by intrusion-cue recall at 1 false alarm per hour; live curves on the hub
#   eval        per-class F1, direction error by SNR and range, false alarms per hour, recall at 0.5 / 1 / 2 / 5 alarms
#               per hour, the energy + SRP-PHAT baseline, size, MACs and DGX latency; signed attestation; posted
# Knobs: AUDIO_OUT=~/fsp-audio/current  AUDIO_DATA=~/fsp-data-audio-v1  AUDIO_BANK=~/fsp-data-audio-bank
#        NO_OPEN_CLIPS=1 (procedural sounds only)  AUDIO_PRESET=full|tiny|smoke  AUDIO_EPOCHS  AUDIO_ENGINE=auto|pra|freefield  AUDIO_GEOMETRY=xvf3800|xvf3800-44mm|v2-circle|square-35mm|<file.json>
#        AUDIO_HARD_NEG=0..1 (share of training event clips that also get one hard-negative source; default 0, off)
#        AUDIO_NOISE_BANK=~/fsp-demand  AUDIO_NOISE_SHARE=1  AUDIO_WORKERS=2 (cap the render so a patrol on the same machine keeps the CPU)
#        PER_NEG=40 (FSD50K clips per confusable class, fetched only when AUDIO_HARD_NEG is set)
set -uo pipefail
AUD="$(cd "$(dirname "$0")" && pwd)"; SRC="$(cd "$AUD/.." && pwd)"
say() { printf '\n\033[1m[audio] %s\033[0m\n' "$*"; }
OUT="${AUDIO_OUT:-$HOME/fsp-audio/current}"; DATA="${AUDIO_DATA:-$HOME/fsp-data-audio-v1}"; BANK="${AUDIO_BANK:-$HOME/fsp-data-audio-bank}"
if [ -f "$OUT/eval.json" ] && [ -f "$OUT/fsp-manifest-audio-eval.json" ] && { [ -f "$OUT/posted.json" ] || [ -z "${HJ_URL:-}" ] || [ -z "${HJ_RUNNER_TOKEN:-}" ]; }; then
  if [ -n "${NEW:-}" ]; then ARCH="$(dirname "$OUT")/$(date +%Y%m%d-%H%M)-audio"; mv "$OUT" "$ARCH"; say "archived the finished run to $ARCH"
  else say "this audio run is finished: $OUT/eval.json (paste with NEW=1 AUDIO=1 to start another)"; exit 0; fi
fi
PY="$HOME/fsp-gym/bin/python"
if [ ! -x "$PY" ]; then
  if [ -n "${TORCH_ENV:-}" ]; then say "setting up ~/fsp-gym"; sh "$SRC/gym/setup.sh" || exit 1; else PY=python3; fi
fi
"$PY" -c "import torch" 2>/dev/null || { say "no PyTorch for $PY (set TORCH_ENV)"; exit 1; }
if [ "$PY" = "$HOME/fsp-gym/bin/python" ]; then
  "$PY" -c "import pyroomacoustics" 2>/dev/null || "$HOME/fsp-gym/bin/pip" install -q pyroomacoustics 2>/dev/null || say "pyroomacoustics did not install: free-field engine only"
fi
mkdir -p "$OUT"
if [ -z "${NO_OPEN_CLIPS:-}" ]; then
  say "open clips (FSD50K, CC0 and CC-BY only) -> $BANK"
  (cd "$SRC" && "$PY" -m fsp_audio.fsd50k --out "$BANK" --per-class "${PER_CLASS:-60}" --per-bed "${PER_BED:-30}" ${AUDIO_HARD_NEG:+--per-neg "${PER_NEG:-40}"}) || { say "open clips failed: this run uses procedural sounds only"; BANK=""; }
else
  BANK=""
fi
say "render, train, score -> $OUT"
cd "$SRC" && OMP_NUM_THREADS=1 MKL_NUM_THREADS=1 PYTHONUNBUFFERED=1 "$PY" -m fsp_audio.train --out "$OUT" --data "$DATA" ${BANK:+--bank "$BANK"} ${AUDIO_PRESET:+--preset "$AUDIO_PRESET"} ${AUDIO_EPOCHS:+--epochs "$AUDIO_EPOCHS"} \
  ${AUDIO_ENGINE:+--engine "$AUDIO_ENGINE"} ${AUDIO_GEOMETRY:+--geometry "$AUDIO_GEOMETRY"} ${AUDIO_NAME:+--name "$AUDIO_NAME"} ${AUDIO_HARD_NEG:+--hard-neg "$AUDIO_HARD_NEG"} \
  ${AUDIO_NOISE_BANK:+--noise-bank "$AUDIO_NOISE_BANK"} ${AUDIO_NOISE_SHARE:+--noise-share "$AUDIO_NOISE_SHARE"} ${AUDIO_WORKERS:+--workers "$AUDIO_WORKERS"} \
  ${AUDIO_MODEL_ID:+--model-id "$AUDIO_MODEL_ID"}
