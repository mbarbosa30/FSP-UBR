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
# PATROL=1 (CPU, ~1 to 2 h): trains the patrol decision policy on synthetic sites (fsp_patrol/); ROVERS=3, MICS=1, SENSORS=camera,radar,lidar,mics, ITERS, EPS to vary.
# CAMS2=1 (~1.5 h render + ~1 h 10 min train after the 5 Dec sim update): the next cams run. Re-renders captures made with an older camera profile or simulator, renders 100 more from the sweep camera (the weakest
#   profile), balances rare classes (fence_damage, anomaly) with repeat factor sampling, starts from the better of the last
#   cams run and its parent, sizes the epochs to the 70 min cap, scores with the shared scorer, posts the score and the
#   baseline, then compares the new model with its start and the long run on this machine (sim, local, nothing posted).
# FIX_SCORES=1 re-scores the latest cams run and its parent with the shared scorer, checks eval_detector and compare agree,
#   and re-posts: the old score stays on the run page marked superseded (RUN=~/fsp-runs/<folder> to pick another run).
# TEST_SITE=lab holds one site out of training entirely, to test a place the model has never seen.
# FIELD=1 FIELD_DATA=<labelled real frames> MODELS="ours=<run>:classmaps/ours-7.yaml …" scores checkpoints on real frames
#   locally (gym/field_eval.sh). Every number is FIELD; nothing is posted unless POST_FIELD=1 (private metrics only).
# FSP_FULL=1 (or RUN_ALL=1), overnight: detector fine-tuned from the previous best (DET_FROM=pretrained restarts from the public
#   weights) -> eval with operating points -> sim-to-real gap (FIELD_SIG=<field_sig.json>, optional) -> EXPORT + accuracy parity
#   (PyTorch vs ONNX vs TensorRT FP16 on the same frames) -> AUDIO -> PATROL (3 rovers, camera,radar,lidar,mics, battery safety
#   layer, then the strategy zoo, a watching attacker, bigger sites and the proof-of-patrol certificate) -> post, with a live stage timeline
#   and the FSP scorecard on the hub. Makes a signing key on first use (NO_SIGN=1 skips); uses ~/fsp-field/field_sig.json when present. Resumable (also on a newer bundle: stages not done yet run the newer code); an unfinished
#   v6 run is archived/marked superseded on the hub; v7 requires strict dataset audit and ONNX parity before packaging (NEW=1 starts a fresh run).
#   Audio is a stage of it (after EXPORT, ~35-45 min, training capped at AUDIO_MAX_MIN=25) and patrol then learns to listen
#   (+~15-20 min for the listening families, the audio on/off ablation and the fleet check).
# AUDIO=1 (~35-45 min on the DGX GPU): simulated hearing for the rover's 4-microphone array (fsp_audio/, docs/audio.md): FSD50K CC0/CC-BY clips,
#   seeded outdoor scenes, a small sound event + direction model, SIM evals (per-class F1, direction error, false alarms per hour,
#   recall at a false-alarm budget, energy + SRP-PHAT baseline), DGX latency, posted as fsp/audio-synth-v1. Resumable; NEW=1 starts another.
#   FSP_FULL=1 runs it as its own stage after EXPORT, then trains patrol listening (audio cues, slewing, sentinels, audio on/off
#   ablation). A full run that finished before audio existed: paste the same FSP_FULL=1 line again to add both (NO_AUDIO=1 skips them).
# EXPORT=1 (or EXPORT=~/fsp-runs/<folder>): ONNX + TensorRT FP16 at 512 and 640, p50/p95 latency and fps, labelled DGX GPU.
# FIELD_FA=1 FIELD_FA_DATA=<ingested folder or a video>: FIELD false alarms per hour without labels (ABSENT=fence_damage,anomaly),
#   blurred review crops stay local; POST_FIELD=1 posts the numbers as a private FIELD run.
# NATIVE=<date> (or NATIVE=/full/path, or NATIVE=latest): offline post-patrol replay of one rover export, this machine only. Reads
#   /data/shared/field/s01-native/<date>/ (read only; NATIVE_ROOT= changes the root), writes ~/fsp-native/<date>/ (OUT= changes it):
#   ingest report, review clips, and one self-contained replay HTML per boot (path in the odom frame, scrubber, FIELD vs SIM table).
#   Needs no hub token, posts nothing, and the only network call is the bundle download. Prints how to view the pages from a laptop.
#   curl -fsSL https://fsp-ubr.marco-149.workers.dev/get/gym.sh | NATIVE=2026-12-10 bash
# V6=1: the v6 candidate, one detector-only run (RF-DETR small, 640, 10 classes, synthetic + COCO rehearsal; no patrol, no audio). Opt-in; nothing else changes.
#   Private by default: no hub, nothing posted. Detaches itself; follow it with tail -f ~/fsp-v6/run.log. See docs/v6-candidate.md.
#   curl -fsSL https://fsp-ubr.marco-149.workers.dev/get/gym.sh | V6=1 bash
# VERBOSE=1 keeps torch/rfdetr/transformers warnings (hidden by default; our [eval]/[fix]/[post] lines always print).
# POST_RUN=~/fsp-runs/<folder> posts a run that was trained without the token (curves, scores, baseline, dataset counts),
#   e.g.  curl -fsSL .../get/gym.sh | SRC=~/fsp-gym-post CAMS=1 POST_RUN=~/fsp-runs/<folder> bash   (with HJ_URL and HJ_RUNNER_TOKEN exported)
set -e
# Restore the hub credentials saved by FIELD_WATCH in a previous shell/session.
# Explicit environment values always take precedence over the local 0600 file.
# hub.env may hold plain (HJ_URL=...) or exported (export HJ_URL=...) assignments, optionally quoted; the value is never printed.
_fsp_envval() {   # _fsp_envval FILE VAR
  local v; v="$(sed -nE "s/^[[:space:]]*(export[[:space:]]+)?$2=(.*)$/\2/p" "$1" | head -n 1)"
  v="${v%$'\r'}"; v="${v%"${v##*[![:space:]]}"}"
  case "$v" in \"*\") v="${v#\"}"; v="${v%\"}";; \'*\') v="${v#\'}"; v="${v%\'}";; esac
  printf '%s' "$v"
}
if [ -f "$HOME/.fsp/hub.env" ] && [ -z "${NATIVE:-}" ] && [ -z "${V6:-}" ]; then
  [ -n "${HJ_URL:-}" ] || HJ_URL="$(_fsp_envval "$HOME/.fsp/hub.env" HJ_URL)"
  [ -n "${HJ_RUNNER_TOKEN:-}" ] || HJ_RUNNER_TOKEN="$(_fsp_envval "$HOME/.fsp/hub.env" HJ_RUNNER_TOKEN)"
  export HJ_URL HJ_RUNNER_TOKEN
fi
if { [ -z "${HJ_URL:-}" ] || [ -z "${HJ_RUNNER_TOKEN:-}" ]; } && [ -z "${NO_HUB:-}" ] && [ -z "${FETCH_ONLY:-}" ] && [ -z "${FIELD_WATCH:-}" ] && [ -z "${NATIVE:-}" ] && [ -z "${V6:-}" ]; then
  printf '\n\033[1;97;41m !!! HJ_URL and/or HJ_RUNNER_TOKEN is NOT set in this shell (a new tmux window starts without them). !!! \033[0m\n'
  printf '\033[1m This run will NOT show on the hub: no live curves, no scores, no comparison.\033[0m\n'
  printf ' Stop now with Ctrl-c and paste the command again with both set in front of it:\n   HJ_URL=https://fsp-ubr.marco-149.workers.dev HJ_RUNNER_TOKEN=<your token> ...\n'
  printf ' (continuing in 15 s; set NO_HUB=1 to run without the hub on purpose and skip this wait)\n\n'
  sleep 15
fi
# NATIVE mode, checks first (before any download): where the data is, whether the output folder is writable. No hub, no token.
if [ -n "${NATIVE:-}" ]; then
  unset HJ_URL HJ_RUNNER_TOKEN
  NATIVE_ROOT="${NATIVE_ROOT:-/data/shared/field/s01-native}"
  case "$NATIVE" in
    /*) NATIVE_IN="${NATIVE%/}" ;;
    1|latest)
      NATIVE_IN="$(ls -1d "$NATIVE_ROOT"/*/ 2>/dev/null | sort | tail -n 1)"; NATIVE_IN="${NATIVE_IN%/}"
      [ -n "$NATIVE_IN" ] || { echo "[native] data not rsynced yet: no date folder under $NATIVE_ROOT"; exit 1; } ;;
    *)
      case "$NATIVE" in *[!A-Za-z0-9._-]*|.|..) echo "[native] NATIVE must be a date folder name such as 2026-12-10, or a full path"; exit 1;; esac
      NATIVE_IN="$NATIVE_ROOT/$NATIVE" ;;
  esac
  NATIVE_DATE="$(basename "$NATIVE_IN")"
  [ -d "$NATIVE_IN" ] || { echo "[native] data not rsynced yet: $NATIVE_IN does not exist. Once the rsync has finished, run this line again."; exit 1; }
  { [ -r "$NATIVE_IN" ] && [ -x "$NATIVE_IN" ]; } || { echo "[native] cannot read $NATIVE_IN: ask for read access to $NATIVE_ROOT (this script only reads it)"; exit 1; }
  [ -n "$(ls -A "$NATIVE_IN" 2>/dev/null)" ] || { echo "[native] data not rsynced yet: $NATIVE_IN is empty"; exit 1; }
  OUT="${OUT:-$HOME/fsp-native/$NATIVE_DATE}"; OUT="${OUT%/}"
  case "$OUT/" in "$NATIVE_IN"/*) echo "[native] OUT must not be inside the input folder (the input is read only): $OUT"; exit 1;; esac
  { mkdir -p "$OUT" 2>/dev/null && [ -w "$OUT" ]; } || { echo "[native] cannot write to $OUT. It must be a folder you can write to (your home folder is the default). Set OUT=/some/writable/folder and run again."; exit 1; }
  SRC="${SRC:-$HOME/fsp-native-src}"   # its own copy of the scripts: never overwrite what a training run is reading
fi
[ -n "${FIELD_WATCH:-}" ] && SRC="${SRC:-$HOME/fsp-field-src}"   # field processing keeps its own copy: never overwrite the scripts a training run is reading
SRC="${SRC:-$HOME/fsp-gym-src}"
mkdir -p "$SRC"
# the bundle's SHA-256 is written into this script whenever the bundle is rebuilt (tools/pack_gym.sh); a mismatch stops here
GYM_SHA256="76c04af94dccaeae41ac7a4310ecf829b869f073dbe9834394a724181cfe98bd"
export GYM_SHA256   # the data card names the exact bundle a run used
BUNDLE_URL="${BUNDLE_URL:-https://raw.githubusercontent.com/mbarbosa30/FSP-UBR/main/web/get/fsp-gym.tar.gz}"
TMP="$(mktemp)"; curl -fsSL --connect-timeout 20 --max-time "${CURL_MAX_TIME:-300}" "$BUNDLE_URL" -o "$TMP"
GOT="$( (sha256sum "$TMP" 2>/dev/null || shasum -a 256 "$TMP") | cut -d' ' -f1)"
[ "$GOT" = "$GYM_SHA256" ] || { echo "[gym] bundle checksum mismatch (got $GOT, expected $GYM_SHA256): not running it"; rm -f "$TMP"; exit 1; }
tar -xzf "$TMP" -C "$SRC"; rm -f "$TMP"
if [ -n "${FETCH_ONLY:-}" ]; then echo "[gym] verified scripts unpacked in $SRC (nothing run)"; exit 0; fi
if [ -n "${NATIVE:-}" ]; then   # offline replay of one native export: read-only input, output in the home folder, no network after the download
  PYN="$HOME/fsp-gym/bin/python"; [ -x "$PYN" ] || PYN=python3
  command -v "$PYN" >/dev/null 2>&1 || { echo "[native] python3 not found"; exit 1; }
  "$PYN" -c 'import sys; sys.exit(0 if sys.version_info >= (3, 9) else 1)' || { echo "[native] needs Python 3.9 or newer ($PYN is older)"; exit 1; }
  command -v ffmpeg >/dev/null 2>&1 || echo "[native] note: ffmpeg not found, so no review clips or video frames are cut. The path, timeline and alert JPEGs still work."
  "$PYN" -c "import numpy" 2>/dev/null || echo "[native] note: numpy not found in $PYN, so the SIM column is an arithmetic estimate, labelled SIM-ESTIMATE."
  echo "[native] reading $NATIVE_IN (read only), writing $OUT, python: $PYN"
  cd "$SRC/gym"
  NRC=0; PYTHONDONTWRITEBYTECODE=1 "$PYN" -m native ingest "$NATIVE_IN" --out "$OUT" --replay --sim-dir "$SRC/fsp_patrol" || NRC=$?
  [ "$NRC" -eq 0 ] || { echo "[native] ingest stopped (exit $NRC). The lines above say why; nothing was changed in $NATIVE_IN."; exit "$NRC"; }
  NPORT="${NATIVE_PORT:-8765}"
  ME="${USER:-$(id -un)}@$(tailscale status --self --json 2>/dev/null | python3 -c 'import json,sys; print(json.load(sys.stdin)["Self"]["DNSName"].split(".")[0])' 2>/dev/null || hostname)"
  echo
  if ls "$OUT"/replay/*.html >/dev/null 2>&1; then
    echo "Replay pages (one per boot):"; ls -1 "$OUT"/replay/*.html | sed 's/^/  /'
    echo
    echo "View them from your laptop (one command; the tunnel is private, nothing is exposed):"
    echo "  ssh -L $NPORT:127.0.0.1:$NPORT $ME 'cd $OUT && python3 -m http.server $NPORT --bind 127.0.0.1'"
    echo "then open http://127.0.0.1:$NPORT/replay/ in a browser on the laptop (Ctrl-c in that terminal stops it)."
    echo "Or copy them: scp -r $ME:$OUT ."
    echo "The pages can contain video and frames from the rover: treat them like the raw data."
  else
    echo "[native] no replay page was written: no boot had an odom path. See $OUT/ingest_report.txt (section UNKNOWN KEYS) for the real field names."
  fi
  exit 0
fi
if [ -n "${FIELD_WATCH:-}" ]; then   # the DGX side of the field pilot, set up once: folders, then every 10 min process what rovers sent and post the status page
  FIELD_ROOT="${FIELD_ROOT:-/data/shared/field}"
  mkdir -p "$FIELD_ROOT/incoming" "$FIELD_ROOT/models" "$FIELD_ROOT/status" 2>/dev/null && chmod 1777 "$FIELD_ROOT/incoming" "$FIELD_ROOT/status" 2>/dev/null; [ -w "$FIELD_ROOT/incoming" ] || { echo "[field] cannot create $FIELD_ROOT: ask for write access there"; exit 1; }
  mkdir -p "$HOME/.fsp" "$HOME/fsp-field"
  if [ -n "${HJ_URL:-}" ] && [ -n "${HJ_RUNNER_TOKEN:-}" ]; then umask 077; printf 'HJ_URL=%s\nHJ_RUNNER_TOKEN=%s\n' "$HJ_URL" "$HJ_RUNNER_TOKEN" > "$HOME/.fsp/hub.env"; umask 022
  elif [ ! -f "$HOME/.fsp/hub.env" ]; then
    : > "$HOME/.fsp/hub.env"; chmod 600 "$HOME/.fsp/hub.env"
    echo "[field] no hub credentials found (no HJ_URL/HJ_RUNNER_TOKEN in this shell and no ~/.fsp/hub.env): the receiver still ingests, but the status page will not update."
    echo "[field] to add them later, put these two lines in ~/.fsp/hub.env (plain or 'export' form both work): HJ_URL=... and HJ_RUNNER_TOKEN=..."
  fi
  command -v flock >/dev/null 2>&1 || { echo "[field] flock not found (package util-linux): it keeps two ingests from overlapping, so setup stopped"; exit 1; }
  # receiver dependencies live in their own venv: never in ~/fsp-gym, which a training run may be using
  VENV="$HOME/fsp-field-venv"; PYF="$VENV/bin/python"
  if [ ! -x "$PYF" ]; then
    python3 -m venv "$VENV" || { echo "[field] could not create $VENV (install python3-venv)"; exit 1; }
  fi
  "$PYF" -c 'import rosbags' >/dev/null 2>&1 || "$PYF" -m pip install -q rosbags || { echo "[field] could not install rosbags into $VENV; receiver setup stopped rather than leaving a broken 10-minute processor"; exit 1; }
  "$PYF" -c 'import rosbags; print("[field] MCAP reader ready")'
  # the 10-minute job runs this local script, under flock so two ingests never overlap; it needs no network
  TICK="$HOME/fsp-field/tick.sh"
  cat > "$TICK" <<TICK_EOF
#!/bin/bash
# written by get/gym.sh FIELD_WATCH=1; re-run that installer to update it and the scripts it uses
if [ -f "\$HOME/.fsp/hub.env" ]; then set -a; . "\$HOME/.fsp/hub.env"; set +a; fi
exec "\$HOME/fsp-field-venv/bin/python" "\$HOME/fsp-field-src/gym/field_session.py" --all "$FIELD_ROOT/incoming" --post
TICK_EOF
  chmod 755 "$TICK"
  LINE="*/10 * * * * flock -n \$HOME/fsp-field/ingest.lock \$HOME/fsp-field/tick.sh >> \$HOME/fsp-field/watch.log 2>&1"
  ( crontab -l 2>/dev/null | grep -v 'field_session.py' | grep -v 'fsp-field/tick.sh' || true; echo "$LINE" ) | crontab -
  # first ingest: logged, summarised and fatal when it fails ("no sessions yet" is fine)
  FIRST="$HOME/fsp-field/first-ingest.log"
  NSESS=0; for d in "$FIELD_ROOT"/incoming/*/; do if [ -f "${d}CLOSED" ] && [ -f "${d}ARRIVED" ]; then NSESS=$((NSESS+1)); fi; done
  RC=0; "$PYF" "$SRC/gym/field_session.py" --all "$FIELD_ROOT/incoming" --post > "$FIRST" 2>&1 || RC=$?
  if [ "$RC" -ne 0 ]; then
    echo; echo "[field] FIRST INGEST FAILED (exit $RC). This machine is NOT ready. Last lines of $FIRST:"
    tail -n 15 "$FIRST" | while IFS= read -r l; do if [ -n "${HJ_RUNNER_TOKEN:-}" ]; then l="${l//"$HJ_RUNNER_TOKEN"/***}"; fi; echo "  $l"; done
    echo "[field] the 10-minute job is installed and will retry; fix the cause above, then run this installer again."; exit 1
  fi
  if [ "$NSESS" -eq 0 ]; then echo "[field] first ingest OK: no sessions have arrived yet (that is fine); log: $FIRST"
  else echo "[field] first ingest OK: $NSESS arrived session(s) checked; log: $FIRST"; fi
  ME="$USER@$(tailscale status --self --json 2>/dev/null | python3 -c 'import json,sys; print(json.load(sys.stdin)["Self"]["DNSName"].split(".")[0])' 2>/dev/null || hostname)"
  echo; echo "Ready. This machine checks closed sessions in $FIELD_ROOT/incoming every 10 minutes."
  echo "Capture stays in the robot's own software. Copy a closed session into that folder with rsync."
  echo "Do not install a second process on the rover. A model pack, when there is one, is ONNX. The robot's software builds and loads the engine."
  echo
  [ -s "$HOME/.fsp/hub.env" ] || echo "(The status page fills in once someone with the hub key adds it to ~/.fsp/hub.env here: HJ_URL=... and HJ_RUNNER_TOKEN=...)"
  exit 0
fi
if [ -n "${PATROL:-}" ]; then   # patrol decision policy (CPU): behaviour cloning from the ground-station rule, then PPO; synthetic sites only
  PPY="$HOME/fsp-gym/bin/python"; [ -x "$PPY" ] || PPY=python3
  POUT="${POUT:-$HOME/fsp-runs/$(date +%Y%m%d-%H%M)-patrol${MICS:+-mics}}"; mkdir -p "$POUT"
  echo "[gym] patrol policy -> $POUT"
  exec "$PPY" "$SRC/fsp_patrol/train.py" --out "$POUT" --iters "${ITERS:-300}" --eps "${EPS:-12}" --rovers "${ROVERS:-2}" ${MICS:+--mics} ${SENSORS:+--sensors "$SENSORS"}
fi   # curl … | SRC=~/fsp-gym-field FETCH_ONLY=1 bash
# hide torch/rfdetr/transformers deprecation and compile noise; our [eval]/[fix]/[post] lines and real errors stay.
# VERBOSE=1 restores everything. Python also applies gym/quiet.py when those scripts start.
if [ "${VERBOSE:-}" != "1" ] && [ "${VERBOSE:-}" != "true" ] && [ "${VERBOSE:-}" != "yes" ]; then
  export PYTHONWARNINGS="${PYTHONWARNINGS:-ignore:torch.jit.script is deprecated:FutureWarning,ignore:torch.jit.trace:FutureWarning,ignore:torch.jit.freeze is deprecated:FutureWarning,ignore:is_gradient_checkpointing is deprecated:FutureWarning,ignore:Use a size-specific:FutureWarning,ignore:The \`RFDETRLargeDeprecated\`:FutureWarning,ignore:size-specific segmentation:FutureWarning}"
fi
if [ -z "${TORCH_ENV:-}" ] && [ ! -x "$HOME/fsp-gym/bin/python" ]; then
  for c in /data/shared/*/ /data/shared/*/*/ /data/shared/*/*/*/ "$HOME"/venvs/*/ "$HOME"/.venv/; do
    [ -x "${c}bin/python" ] && "${c}bin/python" -c "import torch, sys; sys.exit(0 if torch.cuda.is_available() else 1)" 2>/dev/null && { TORCH_ENV="${c%/}"; break; }
  done
  [ -n "${TORCH_ENV:-}" ] || { echo "Could not find the shared PyTorch venv. Rerun with TORCH_ENV=/path/to/it"; exit 1; }
  echo "[gym] using PyTorch from $TORCH_ENV"
fi
export TORCH_ENV
if [ -n "${V6:-}" ]; then   # v6 candidate: its own detector-only script (opt-in; see gym/v6_run.sh)
  exec bash "$SRC/gym/v6_run.sh"
fi
if [ -n "${AUDIO:-}" ] && [ -z "${FSP_FULL:-}${RUN_ALL:-}" ]; then   # simulated hearing for the 4-mic array (fsp_audio/): open clips, scenes, CRNN, SIM evals, posted (resumable)
  exec bash "$SRC/fsp_audio/audio.sh"
fi
if [ -n "${FSP_FULL:-}" ] || [ -n "${RUN_ALL:-}" ]; then   # the whole night in one paste: detector -> eval -> export -> patrol -> post (resumable)
  # signing: results are signed with this machine's ed25519 key; the first full run makes one (~/.fsp, private key stays here)
  if [ ! -f "$HOME/.fsp/signing.key" ] && [ -z "${NO_SIGN:-}" ]; then
    python3 "$SRC/gym/sign.py" keygen >/dev/null && echo "[gym] made this machine's signing key; its public key id (safe to share):" && python3 "$SRC/gym/sign.py" pubkey || echo "[gym] signing key not made: results will be hashed, not signed"
  fi
  # sim-to-real gap: a field signature (aggregate numbers from a real clip) in ~/fsp-field/field_sig.json is picked up by itself
  if [ -z "${FIELD_SIG:-}" ] && [ -f "$HOME/fsp-field/field_sig.json" ]; then export FIELD_SIG="$HOME/fsp-field/field_sig.json"; fi
  if [ -n "${FIELD_SIG:-}" ] && ! "$HOME/fsp-gym/bin/python" -c "import cv2" 2>/dev/null; then "$HOME/fsp-gym/bin/pip" install -q opencv-python-headless 2>/dev/null || true; fi
  exec bash "$SRC/gym/fsp_full.sh"
fi
if [ -n "${EXPORT:-}" ]; then   # ONNX + TensorRT FP16 export and latency at 512 and 640 (DGX GPU, not the robot computer): EXPORT=1 or EXPORT=~/fsp-runs/<folder>
  RUN_DIR="$([ "$EXPORT" = 1 ] && ls -dt "$HOME"/fsp-runs/*/ 2>/dev/null | while read -r d; do [ -f "$d/eval.json" ] && { echo "$d"; break; }; done || echo "$EXPORT")"; RUN_DIR="${RUN_DIR%/}"
  [ -d "$RUN_DIR" ] || { echo "No scored run folder found (looked in ~/fsp-runs)"; exit 1; }
  "$HOME/fsp-gym/bin/python" -c "import onnx" 2>/dev/null || "$HOME/fsp-gym/bin/pip" install -q "rfdetr[onnxexport]" onnxruntime || true
  "$HOME/fsp-gym/bin/python" "$SRC/gym/export_detector.py" --run "$RUN_DIR" --data "${COCO:-$HOME/fsp-data-v4-cams2-coco}" --sizes "${EXPORT_SIZES:-512,640}"
  [ -n "${HJ_URL:-}" ] && [ -n "${HJ_RUNNER_TOKEN:-}" ] && exec "$HOME/fsp-gym/bin/python" "$SRC/gym/post_run.py" "$RUN_DIR"
  exit 0
fi
if [ -n "${FIELD_FA:-}" ]; then   # FIELD false alarms on real footage, no labels, this machine only: FIELD_FA=1 FIELD_FA_DATA=<ingested folder or video>
  exec bash "$SRC/gym/field_fa.sh"
fi
if [ -n "${FIX_SCORES:-}" ]; then   # corrected scores for a finished run and its parent: curl … | FIX_SCORES=1 bash
  exec bash "$SRC/gym/rescore_run.sh"
fi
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
if [ -n "${CAMS2:-}" ]; then   # ~2 h 40 min: 100 more sweep captures, repeat factor sampling, best start, epochs sized to the 70 min cap, compare at the end
  export DATA="${DATA:-$HOME/fsp-data-v3-cams}" COCO="${COCO:-$HOME/fsp-data-v4-cams2-coco}" PROFILES="${PROFILES:-ugv-a:2,ugv-b:2,sweep:3}" SEEDS="${SEEDS:-1-80}" \
         ADD_CAPTURES="${ADD_CAPTURES:-sweep@81-100}" EXTRA="${EXTRA:-$HOME/fsp-data-v2}" EXTRA_SEEDS="${EXTRA_SEEDS:-1-20}" SIZE="${SIZE:-small}" RES="${RES:-640}" \
         EPOCHS="${EPOCHS:-auto}" MAX_MIN="${MAX_MIN:-70}" BATCH="${BATCH:-16}" ACCUM="${ACCUM:-1}" INIT="${INIT:-best}" BASELINE="${BASELINE:-init}" RFS_T="${RFS_T:-0.1}" RFS_MAX="${RFS_MAX:-3}" \
         COMPARE="${COMPARE:-1}" RESCORE_SMALL="${RESCORE_SMALL:-}" NAME="${NAME:-det-B cams2 640}" MODEL_ID="${MODEL_ID:-hj/patrol-det-b-cams2}" DATASET_ID="${DATASET_ID:-fsp/patrol-synth-cams-v2}"
fi
if [ -n "${FULL:-}" ]; then
  export SEEDS="${SEEDS:-1-60}" SIZE="${SIZE:-small}" EPOCHS="${EPOCHS:-40}" NAME="${NAME:-det-B synth pre-train}" MODEL_ID="${MODEL_ID:-hj/patrol-det-b}"
fi
if [ -n "${POST_RUN:-}" ]; then
  export RECIPE="${RECIPE:-$([ -n "${CAMS2:-}" ] && echo cams2 || ([ -n "${CAMS:-}" ] && echo cams) || ([ -n "${LONG:-}" ] && echo long) || echo "")}"
  PYB="$HOME/fsp-gym/bin/python"; [ -x "$PYB" ] || PYB=python3
  exec "$PYB" "$SRC/gym/post_run.py" "$POST_RUN" ${NAME:+--name "$NAME"} ${MODEL_ID:+--model-id "$MODEL_ID"} ${DATASET_ID:+--dataset-id "$DATASET_ID"}
fi
export RECIPE="${RECIPE:-$([ -n "${TEST_SITE:-}" ] && echo unseen || ([ -n "${LONG:-}" ] && echo long) || ([ -n "${CAMS2:-}" ] && echo cams2) || ([ -n "${CAMS:-}" ] && echo cams) || ([ -n "${FULL:-}" ] && echo full) || echo quick)}"
export GEN="${GEN:-here}" SEEDS="${SEEDS:-1-12}" SIZE="${SIZE:-nano}" EPOCHS="${EPOCHS:-12}" NAME="${NAME:-quick run}" MODEL_ID="${MODEL_ID:-hj/patrol-det-quick}"
exec bash "$SRC/gym/quickstart.sh"
