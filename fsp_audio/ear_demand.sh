#!/bin/bash
# A separate ear. Field noise from DEMAND is a training negative. The hearing test is unchanged.
# This does not write into the live patrol directory and it does not attach to that run.
set -euo pipefail
unset FSP_PIPELINE REPLACE
AUD="$(cd "$(dirname "$0")" && pwd)"; SRC="$(cd "$AUD/.." && pwd)"
OUT="${EAR_OUT:-$HOME/fsp-full/ear-demand}"
DATA="${EAR_DATA:-$HOME/fsp-data-audio-ear-demand}"
NOISE="${AUDIO_NOISE_BANK:-$HOME/fsp-demand}"
PY="${PY:-$HOME/fsp-gym/bin/python}"
cd "$SRC"
nice -n 15 "$PY" -m fsp_audio.demand fetch --out "$NOISE"
export AUDIO_OUT="$OUT" AUDIO_DATA="$DATA" AUDIO_NOISE_BANK="$NOISE" AUDIO_NOISE_SHARE="${AUDIO_NOISE_SHARE:-1}"
export AUDIO_HARD_NEG="${AUDIO_HARD_NEG:-0.5}" AUDIO_WORKERS="${AUDIO_WORKERS:-2}" AUDIO_PRESET="${AUDIO_PRESET:-full}"
export AUDIO_NAME="${AUDIO_NAME:-Ear on field noise. Patrol threshold.}"
export AUDIO_MODEL_ID="${AUDIO_MODEL_ID:-hj/audio-ear-demand}"
export OMP_NUM_THREADS=1 MKL_NUM_THREADS=1 PYTHONUNBUFFERED=1
nice -n 15 bash "$AUD/audio.sh"
"$PY" -m fsp_audio.musan score --run "$OUT" --musan "${MUSAN_DIR:-$HOME/fsp-musan}" --subsets noise --max-hours 2 --out "$OUT/musan_stress.json"
