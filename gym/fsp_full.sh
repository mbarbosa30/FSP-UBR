#!/bin/bash
# One full self-patrolling run, overnight, in one paste (through web/get/gym.sh: FSP_FULL=1). Resumable: paste the same
# line again and finished stages are skipped. Every stage reports to one 'pipeline' run on the hub, which shows the stage
# timeline, the live curves of the detector and patrol runs, and at the end the FSP scorecard and what changed.
#
# Stages: render + train + eval (CAMS2 detector, operating points)  ->  export (ONNX / TensorRT FP16, DGX latency)
#         ->  audio (4-mic hearing, SIM; fsp_audio/audio.sh)  ->  patrol (BC + PPO, 3 rovers, camera,radar,lidar,mics; camera detection rate from the detector's SIM
#         operating point; beside it, in the background: the hardware/software spec sweep)  ->  field_fa (only with FIELD_FA_DATA, FIELD, private)  ->  posted (+ scorecard, learnings)
#
# Detector: trained from the public pretrained RF-DETR weights (its curve climbs), epochs sized to the 70 min cap; the previous
#   best model is scored on the same test split for before/after. Default DET_FROM=ckpt (fine-tune the previous best); DET_FROM=pretrained restarts.
# Knobs: FULL_DIR=~/fsp-full/current (state; NEW=1 archives a finished one and starts again)  FP_BUDGET=5 (false positives
#   per 1,000 frames for the operating point fed to the patrol sim)  ROVERS=3  SENSORS=camera,radar,lidar,mics  ITERS=300  EPS=12
#   FIELD_FA_DATA=<ingested folder or a video>  ABSENT=fence_damage,anomaly  POST_FIELD=1 (post FIELD numbers, private)
#   REPLACE=1 (stop a run that is going, then carry on)  REDO=patrol,specs (run those stages again with this code)
#   FSP_FIELD=<path> (field calibration for the sim-against-field check; default: the hub's private copy FIELD_NAME=ugv-001-3)
# Add-on: a run that finished before the audio stage existed, pasted again, gets the audio stage and a listening patrol
#   re-run on the same run page (detector and export reused). NO_AUDIO=1 skips both.
# ZOO=1 enables the optional strategy comparison after the patrol decision (ZOO_TIMEOUT_S defaults to 900).
# A stage that fails is marked failed on the hub and the night carries on with the stages that do not need it.
set -uo pipefail
# DETECTOR_ONLY=1: detector, eval, export, parity and post only. Audio, navigation, the spec sweep and the patrol policy are skipped (each is
# marked skipped on the run page), so a detector run cannot fail or stall on them. NO_PATROL=1 skips just the patrol policy.
if [ -n "${DETECTOR_ONLY:-}" ]; then NO_AUDIO=1; NO_NAV=1; NO_SPECS=1; NO_PATROL=1; export NO_AUDIO NO_NAV NO_SPECS NO_PATROL; fi
GYM="$(cd "$(dirname "$0")" && pwd)"; SRC="$(cd "$GYM/.." && pwd)"
PY="$HOME/fsp-gym/bin/python"
FULL_DIR="${FULL_DIR:-$HOME/fsp-full/current}"
COCO_ROOT="${COCO_ROOT:-$HOME/fsp-coco-outputs}"
export COCO_ROOT
P() { python3 "$GYM/pipeline.py" "$@"; }
say() { printf '\n\033[1m[full] %s\033[0m\n' "$*"; }
# Detached launches can inherit the temporary directory used to unpack a kit.
# Recheck at late stage boundaries before Python resolves relative import paths.
ensure_cwd() {
  pwd -P >/dev/null 2>&1 && return 0
  cd -P -- "$HOME" || return 1
  say "launch directory disappeared; continuing from the DGX home directory"
}
ensure_cwd || exit 1

# Never enter the multi-stage run with system Python: quickstart may create the venv in a child shell,
# leaving export/parity/audio on the wrong interpreter. Bootstrap it here, then verify CUDA before creating a run.
if [ ! -x "$PY" ]; then
  [ -n "${TORCH_ENV:-}" ] || { echo "[full] no ~/fsp-gym and TORCH_ENV is unset; run through /get/gym.sh or set TORCH_ENV to the shared CUDA PyTorch venv"; exit 1; }
  say "bootstrapping ~/fsp-gym from the shared CUDA PyTorch environment"
  sh "$GYM/setup.sh"
fi
[ -x "$PY" ] || { echo "[full] expected Python environment is missing: $PY"; exit 1; }
[ -n "${FSP_SKIP_CUDA_CHECK:-}" ] || "$PY" -c 'import torch; print("[full] torch", torch.__version__, "| CUDA", torch.cuda.is_available()); assert torch.cuda.is_available(), "CUDA is not available in this Python environment"' || { echo "[full] CUDA preflight failed; refusing to start"; exit 1; }   # FSP_SKIP_CUDA_CHECK: tests only
[ -n "${FSP_SKIP_CUDA_CHECK:-}" ] || command -v nvidia-smi >/dev/null 2>&1 || { echo "[full] nvidia-smi is unavailable; refusing to start a DGX training run without GPU telemetry"; exit 1; }
[ -n "${FSP_SKIP_CUDA_CHECK:-}" ] || nvidia-smi --query-gpu=name,memory.total,memory.free,utilization.gpu --format=csv,noheader || { echo "[full] GPU telemetry failed; refusing to start"; exit 1; }
df -h "$HOME" | tail -n 1
done_() { P 'done?' "$FULL_DIR" "$1"; }

# Live liveness: the hub calls a run Stalled after 300 s without a beat, but export,
# parity, deploy, audio, nav, field_fa and the background waits are long foreground
# steps (or waits) with no heartbeat between stage boundaries. A background loop
# beats the parent every 60 s while such a step runs; it never raises and never
# blocks the run (each beat is one pipeline.py call, dropped on failure). The beat
# carries stage "auto", so pipeline.py labels it with the stage the run is really in.
HB_PID=""
hb_start() {
  if [ -n "${HJ_URL:-}" ] && [ -n "${HJ_RUNNER_TOKEN:-}" ] && [ -n "$FULL_DIR" ]; then
    ( trap 'exit 0' TERM; while true; do P heartbeat "$FULL_DIR" auto >/dev/null 2>&1; sleep 60 & wait $!; done ) & HB_PID=$!
  fi
}
hb_stop() { if [ -n "$HB_PID" ]; then kill "$HB_PID" 2>/dev/null; HB_PID=""; fi; }

# The night must not depend on the terminal. Closing the SSH window, a dropped Wi-Fi link or a laptop going to sleep sends a
# hang-up that kills a run started in the foreground (run-2cffbb69 died that way at 02:34, mid-patrol). So the run re-starts
# itself in its own session, writes everything to $FULL_DIR.log, and this window only follows the log: closing it, or Ctrl-C,
# leaves the run going. FOREGROUND=1 keeps the old behaviour.
if [ -z "${FSP_DETACHED:-}" ] && [ -z "${FOREGROUND:-}" ]; then
  mkdir -p "$(dirname "$FULL_DIR")"; LOGF="$FULL_DIR.log"; : >> "$LOGF"
  BG="$( (FSP_DETACHED=1 setsid nohup bash "$0" "$@" >> "$LOGF" 2>&1 < /dev/null & echo $!) )"   # in a subshell: the run is not this shell's child, so the follower below ends when it ends
  say "running in the background as pid $BG: safe to close this window or press Ctrl-C"
  say "follow it again any time with: tail -f $LOGF"
  exec tail -n 40 -f --pid="$BG" "$LOGF"
fi
trap '' HUP

# a run left unfinished by an older recipe (v1, before the detector trained from the pretrained weights) is archived and
# marked superseded on the hub; this paste then starts a new run with a new run id (NEW=1 does that for any unfinished run).
# Same recipe: it resumes, even on a newer bundle, and the stages not done yet run with the newer code. KEEP_RUN=1 resumes anyway.
FULL_RECIPE="fsp-full-v9"   # v9: unified real+sim run — simulator v3 (seated & far 55 m people + realistic textured own-tyre), HF VisDrone2019-DET + COCO 2017 real-photo rehearsal, FSD50K hard negatives (AUDIO_HARD_NEG=0.5) + automated MUSAN stress gate, and automatic UBR field_sig visual gap calibration. v8: RF-DETR ONNX comparison preprocessing aligned with inference; DGX launcher restores credentials and verifies CUDA before starting. v7: scene-disjoint audited datasets, provenance-preserving data merges, and a fail-closed ONNX parity gate before shadow packaging.
OLD_DIR=""
# one process per run: a second paste while this run is still going would train twice on the same folders
LOCK="$FULL_DIR.pid"
OTHER="$([ -n "${PARALLEL_OK:-}" ] || ps -eo pid=,ppid=,args= | awk -v me=$$ -v pp=$PPID '/gym\/fsp_full\.sh/ && !/awk/ && $1 != me && $2 != me && $1 != pp {print $1; exit}')"
killtree() { local k; for k in $(ps -o pid= --ppid "$1" 2>/dev/null); do killtree "$k"; done; kill -TERM "$1" 2>/dev/null; }
if [ -n "$OTHER" ] || { [ -f "$LOCK" ] && kill -0 "$(cat "$LOCK" 2>/dev/null)" 2>/dev/null; }; then
  if [ -n "${REPLACE:-}" ]; then   # REPLACE=1: stop the run that is going (it and everything it started), then carry on
    PREV="${OTHER:-$(cat "$LOCK")}"; say "REPLACE=1: stopping the run that is going (pid $PREV) and everything it started"
    killtree "$PREV"; sleep 5; rm -f "$LOCK"
  else
    say "a full run is already going on this machine (pid ${OTHER:-$(cat "$LOCK")}). Paste again with REPLACE=1 in front to stop it and carry on (finished stages are skipped)"; exit 1
  fi
fi
mkdir -p "$(dirname "$FULL_DIR")"; echo $$ > "$LOCK"
if [ -f "$FULL_DIR/pipeline.json" ] && ! P 'finished?' "$FULL_DIR" && [ -z "${KEEP_RUN:-}" ] && { [ -n "${NEW:-}" ] || [ "$(P recipe "$FULL_DIR")" != "$FULL_RECIPE" ]; }; then
  OLD_DIR="$(dirname "$FULL_DIR")/$(date +%Y%m%d-%H%M)-superseded"; mv "$FULL_DIR" "$OLD_DIR"
  say "the unfinished run in $FULL_DIR came from an older recipe (or NEW=1): archived to $OLD_DIR and marked superseded on the hub; starting a new run"
fi
if [ -f "$FULL_DIR/pipeline.json" ] && P 'finished?' "$FULL_DIR"; then
  if [ -n "${NEW:-}" ]; then
    ARCH="$(dirname "$FULL_DIR")/$(date +%Y%m%d-%H%M)-done"; mv "$FULL_DIR" "$ARCH"; say "archived the finished run to $ARCH; starting a new one"
  elif [ -n "${REDO:-}" ]; then
    say "this full run is finished: running $REDO again on the same run page (everything else is reused)"
  elif [ -n "${FSP_NATIVE_MOTION_SPLIT:-}" ]; then
    say "adding a private native motion replay to the existing results"
  elif [ -z "${NO_AUDIO:-}" ] && ! done_ audio; then
    say "this full run finished without hearing: adding the audio stage and a listening patrol re-run to the same run page (detector and export are reused)"
  else
    say "this full run is finished ($FULL_DIR). Scorecard: $FULL_DIR/scorecard.json · paste with NEW=1 to start another"; exit 0
  fi
fi
mkdir -p "$FULL_DIR"
# REDO=patrol,specs,field,audio: set those stages' outputs aside (renamed, never deleted) so they run again with this code
for x in $(echo "${REDO:-}" | tr ',' ' '); do
  for d in "$FULL_DIR/$x" "$FULL_DIR/$x-listen"; do [ -d "$d" ] && mv "$d" "$d-old-$(date +%Y%m%d-%H%M)" && say "REDO: $(basename "$d") set aside, it runs again"; done
  case "$x" in audio|patrol) P stage "$FULL_DIR" "$x" start --note "re-run with newer code (REDO)" >/dev/null 2>&1 || true;; esac
done
# the field calibration: FSP_FIELD=<any path>; else the hub's private copy (FIELD_NAME, default ugv-001-3), read with the
# runner token so nothing has to be copied to this machine; else ~/fsp-private/field.json when it exists
if [ -z "${FSP_FIELD:-}" ] && [ -n "${HJ_URL:-}" ] && [ -n "${HJ_RUNNER_TOKEN:-}" ]; then
  FN="$(echo "${FIELD_NAME:-ugv-001-3}" | tr -cd 'a-z0-9_.-')"; FF="$FULL_DIR/.field-$FN.json"; mkdir -p "$FULL_DIR"
  if ( umask 077; curl -fsS --max-time 30 -H "authorization: Bearer $HJ_RUNNER_TOKEN" "$HJ_URL/api/blob/private/field/$FN.json" -o "$FF.tmp" ) && python3 -c 'import json,sys; json.load(open(sys.argv[1]))["params"]' "$FF.tmp" 2>/dev/null; then
    mv "$FF.tmp" "$FF"; FSP_FIELD="$FF"; say "field calibration $FN read from the hub"
  else rm -f "$FF.tmp"; say "field calibration $FN not on the hub"; fi
fi
[ -z "${FSP_FIELD:-}" ] && [ -f "$HOME/fsp-private/field.json" ] && FSP_FIELD="$HOME/fsp-private/field.json"
[ -z "${FIELD_SIG:-}" ] && [ -f "$HOME/fsp-private/field_sig.json" ] && FIELD_SIG="$HOME/fsp-private/field_sig.json"
exec > >(tee -a "$FULL_DIR/full.log") 2>&1   # every line also goes to full.log: a run that stops leaves its last words on disk
say "log: $FULL_DIR/full.log"
export FSP_PIPELINE="$FULL_DIR"
mkdir -p /data/shared/field/incoming /data/shared/field/models /data/shared/field/status 2>/dev/null && chmod 1777 /data/shared/field/incoming /data/shared/field/status 2>/dev/null || true   # rovers send here under whichever account set them up
export CORRUPT="${CORRUPT:-fog,rain,glare}"   # the detector is also scored under fog, lens raindrops and dusk glare (same test images, SIM)
FULL_RECIPE="$FULL_RECIPE" P init "$FULL_DIR" --name "${FULL_NAME:-FSP full run v9 $(date +%Y-%m-%d)}"
[ -n "$OLD_DIR" ] && P supersede "$FULL_DIR" "$OLD_DIR"
trap 'hb_stop 2>/dev/null; P finish "$FULL_DIR" >/dev/null 2>&1; rm -f "$LOCK"' EXIT

# Private engineering benchmark. The rover collector and the public hub do not read these files.
lap_inputs="${FSP_LAP_INPUTS:-$HOME/fsp-private/lab-laps.json}"
if [ -f "$lap_inputs" ] || [ -n "${FSP_LAP_INPUTS:-}" ]; then
  (umask 077; unset FSP_FIELD_SIM; "$PY" "$GYM/lap_benchmark.py" --inputs "$lap_inputs" --out "$FULL_DIR/private/lab-lap-timing.json") || {
    say "private lab-lap comparison failed; inspect the specified frozen inputs"; exit 1
  }
  if ! (umask 077; "$PY" "$GYM/lap_memory.py" --timing "$FULL_DIR/private/lab-lap-timing.json" --out "$FULL_DIR/private/lap-memory-replay.json"); then
    say "private lap memory replay failed; training continues with the timing report"
  fi
else
  say "lab-lap timing benchmark skipped: private inputs unavailable"
fi

# An explicitly requested native replay is a preflight: validate it before spending GPU time.
if [ -n "${FSP_NATIVE_MOTION_SPLIT:-}" ]; then
  P stage "$FULL_DIR" native_motion start
  if (
    umask 077
    mkdir -p "$FULL_DIR/private" || exit 1
    MOTION_ATTEMPT="$(mktemp -d "$FULL_DIR/private/native-motion-XXXXXX")" || exit 1
    "$PY" "$GYM/native_motion.py" --split "$FSP_NATIVE_MOTION_SPLIT" --out "$MOTION_ATTEMPT/run" > >(tee -a "$MOTION_ATTEMPT/stage.log") 2>&1 || exit $?
    say "private native motion scorecard: $MOTION_ATTEMPT/run/scorecard.json"
  ); then
    P stage "$FULL_DIR" native_motion done --note "Private native motion replay completed. No field metrics were published."
  else
    P stage "$FULL_DIR" native_motion failed --note "Private native motion replay failed. Review the split and stage log before retrying."
    say "requested native motion replay failed before detector training"
    exit 2
  fi
elif ! done_ native_motion; then
  P stage "$FULL_DIR" native_motion skipped --note "No approved native motion split was requested."
fi

# ---- 1. detector: render, train, eval (+ operating points), compare, post (gym/quickstart.sh with the CAMS2 recipe)
DET="$(P show "$FULL_DIR" | python3 -c 'import json,sys; print((json.load(sys.stdin).get("paths") or {}).get("detector_out",""))')"
if done_ eval && [ -f "$DET/eval.json" ]; then
  say "detector already trained and scored: $DET (skipping)"
else
  DET="$HOME/fsp-runs/$(date +%Y%m%d-%H%M)-det-b-cams2-${RES:-768}-full"
  P link "$FULL_DIR" detector_out "$DET"
  # default: fine-tune from the previous best checkpoint, scored before and after on the same test split. Full run v2 trained
  # from the public pretrained weights for 22 epochs and lost 0.09 mAP50 on the same test set (0.782 vs 0.872), so
  # DET_FROM=pretrained is now opt-in (give it more epochs, e.g. EPOCHS=60 MAX_MIN=180).
  if [ "${DET_FROM:-ckpt}" = "ckpt" ]; then DET_INIT="${INIT:-best}"; DET_BASE="${BASELINE:-init}"; else DET_INIT="${INIT:-coco}"; DET_BASE="${BASELINE:-best}"; fi
  # Build/reuse real public photo rehearsal (HF VisDrone2019-DET + COCO 2017) unless REAL_REHEARSAL=0
  REAL_COCO="${REAL_COCO:-}"
  if [ "${REAL_REHEARSAL:-1}" != "0" ] && [ -z "$REAL_COCO" ]; then
    REAL_COCO="$HOME/fsp-real-rehearsal-v1"
    if [ ! -f "$REAL_COCO/dataset_card.json" ] || [ -n "${REBUILD_REAL_REHEARSAL:-}" ]; then
      say "preparing real public photo rehearsal (HF VisDrone2019-DET + COCO 2017) -> $REAL_COCO"
      "$PY" "$GYM/hf_rehearsal.py" --out "$REAL_COCO" --visdrone-train "${HF_VISDRONE_TRAIN:-1000}" --visdrone-valid "${HF_VISDRONE_VALID:-120}" \
        --coco-src "${COCO_SUB_SRC:-$HOME/fsp-v6/work/coco-sub}" --coco-train "${COCO_REHEARSAL_TRAIN:-1400}" --coco-valid "${COCO_REHEARSAL_VALID:-150}" \
        --workers "${HF_WORKERS:-8}" --seed "${SEED:-42}" || { say "real rehearsal build failed; continuing without real rehearsal"; REAL_COCO=""; }
    else
      say "reusing real public photo rehearsal at $REAL_COCO"
    fi
  fi
  # Serve the freshly built local simulator/dist (SIM_GEN=3: seated/far people + textured own-tyre) so render uses this repo's simulator
  SIM_PID=""
  if [ -z "${SIM_URL:-}" ] && [ -f "$SRC/simulator/dist/main.js" ]; then
    SIM_PORT="${SIM_PORT:-8769}"
    "$PY" -m http.server "$SIM_PORT" --bind 127.0.0.1 --directory "$SRC/simulator/dist" >/dev/null 2>&1 &
    SIM_PID=$!
    sleep 1
    SIM_URL="http://127.0.0.1:$SIM_PORT/"
    say "serving local simulator v3 at $SIM_URL (pid $SIM_PID)"
  fi
  say "detector: render (SIM_GEN=3) + real rehearsal (HF VisDrone + COCO) + train (from ${DET_INIT/coco/the pretrained RF-DETR weights}) + eval -> $DET"
  export DATA="${DATA:-$HOME/fsp-data-v4-sim3}" COCO="${COCO:-$COCO_ROOT/fsp-data-v10-realmix}" PROFILES="${PROFILES:-ugv-a:2,ugv-b:2,sweep:3}" SEEDS="${SEEDS:-1-80}" \
         ADD_CAPTURES="${ADD_CAPTURES:-sweep@81-100}" EXTRA="${EXTRA:-}" EXTRA_SEEDS="${EXTRA_SEEDS:-}" SIZE="${SIZE:-small}" RES="${RES:-768}" \
         EPOCHS="${EPOCHS:-auto}" SEC_PER_IMG="${SEC_PER_IMG:-0.072}" MAX_MIN="${MAX_MIN:-240}" BATCH="${BATCH:-8}" ACCUM="${ACCUM:-2}" INIT="$DET_INIT" BASELINE="$DET_BASE" BASELINE_VAL="${BASELINE_VAL:-1}" RFS_T="${RFS_T:-0.1}" RFS_MAX="${RFS_MAX:-3}" \
         COMPARE="${COMPARE:-1}" NAME="${NAME:-det-B ${RES:-768} v10 (sim3 + HF VisDrone + COCO + field_sig)}" MODEL_ID="${MODEL_ID:-hj/patrol-det-b-full}" DATASET_ID="${DATASET_ID:-fsp/patrol-synth-cams-v2}" \
         GEN="${GEN:-here}" RECIPE="${RECIPE:-cams2}" WILD="${WILD:-1}" WILD_FRAC="${WILD_FRAC:-0.5}" FIELD_SIG="${FIELD_SIG:-}" V6_EXTRAS="${V6_EXTRAS:-1}" SIM_URL="${SIM_URL:-}" REAL_COCO="${REAL_COCO:-}" OUT="$DET"
  hb_start   # render + dataset build + train + eval: the parent used to read Stalled through the ~6 min dataset build and between epochs (the detector's own time-based beat covers its child run; this loop covers the parent)
  if bash "$GYM/quickstart.sh" && [ -f "$DET/eval.json" ]; then
    [ -n "$SIM_PID" ] && kill "$SIM_PID" 2>/dev/null || true
  else
    [ -n "$SIM_PID" ] && kill "$SIM_PID" 2>/dev/null || true
    P stage "$FULL_DIR" train failed --note "detector stage failed; see the terminal log"; say "detector stage failed: nothing downstream can run. Fix and paste again (finished stages are skipped)"; exit 1
  fi
  hb_stop
fi
COCO="${COCO:-$COCO_ROOT/fsp-data-v10-realmix}"

# ---- 1b. real-photo COCO val2017 benchmark (700 public real photographs mapped to 7 FSP classes)
REAL_VAL_SRC="${REAL_VAL_SRC:-$HOME/fsp-v6/work/coco-val}"
if [ -f "$REAL_VAL_SRC/test/_annotations.coco.json" ] && [ -f "$DET/eval.json" ]; then
  REAL_VAL_7="$HOME/fsp-coco-val-7cls"
  "$PY" - "$REAL_VAL_SRC" "$REAL_VAL_7" <<'PYEOF'
import json, os, shutil, sys
src, dst = sys.argv[1], sys.argv[2]
FSP = ["person", "vehicle", "robot", "clutter", "animal", "anomaly", "fence_damage"]
MAP = {"person": 0, "person_lying": 0, "car": 1, "truck": 1, "dog": 4, "backpack": 3, "handbag": 3, "suitcase": 3, "box": 3}
if not os.path.isfile(os.path.join(dst, "test", "_annotations.coco.json")):
    os.makedirs(os.path.join(dst, "test"), exist_ok=True)
    d = json.load(open(os.path.join(src, "test", "_annotations.coco.json")))
    cid = {c["id"]: c["name"] for c in d["categories"]}
    anns = []
    for a in d["annotations"]:
        n = cid.get(a["category_id"])
        if n in MAP:
            anns.append({**a, "category_id": MAP[n]})
    imgs = []
    for im in d["images"]:
        sp = os.path.join(src, "test", im["file_name"])
        dp = os.path.join(dst, "test", im["file_name"])
        if os.path.isfile(sp) and not os.path.exists(dp):
            try: os.link(sp, dp)
            except OSError: shutil.copy2(sp, dp)
        if os.path.exists(dp):
            imgs.append(im)
    keep = {im["id"] for im in imgs}
    anns = [a for a in anns if a["image_id"] in keep]
    out = {"info": {"description": "COCO val2017 mapped to 7 FSP classes"}, "categories": [{"id": i, "name": c} for i, c in enumerate(FSP)], "images": imgs, "annotations": anns}
    json.dump(out, open(os.path.join(dst, "test", "_annotations.coco.json"), "w"))
    print(f"[real-coco-val] prepared {len(imgs)} images, {len(anns)} boxes -> {dst}")
PYEOF
  if "$PY" "$GYM/eval_detector.py" --data "$REAL_VAL_7" --split test --ckpt "$DET" --size "${SIZE:-small}" --model-id "real-coco-val" --no-publish --replay 0 --out "$DET/real-coco-val" >/dev/null 2>&1 && [ -f "$DET/real-coco-val/eval.json" ]; then
    say "real-photo COCO val2017 (700 imgs, 7-cls): $(python3 -c 'import json,sys; d=json.load(open(sys.argv[1])); print(f"mAP50={d.get(\"map50\",0):.4f} mAP50-95={d.get(\"map50_95\",0):.4f} person_AP50={(d.get(\"per_class\",{}).get(\"person\") or {}).get(\"ap50\",0):.4f}")' "$DET/real-coco-val/eval.json")"
  else
    say "real-photo COCO val2017 scoring failed; continuing"
  fi
fi

# ---- 1c. sim-to-real gap: the training frames' field signature against the real rover clip's (gym/clip_signature.py).
# FIELD_SIG is a field_sig.json made on the machine that holds the clip (only aggregate numbers, no frames); unset = skip.
if [ -n "${FIELD_SIG:-}" ] && [ -f "$FIELD_SIG" ]; then
  if "$PY" "$GYM/clip_signature.py" frames "$COCO" --out "$FULL_DIR/sim_sig.json" --max "${GAP_FRAMES:-1500}" >/dev/null \
     && "$PY" "$GYM/clip_signature.py" gap "$FIELD_SIG" "$FULL_DIR/sim_sig.json" > "$FULL_DIR/sim_gap.json"; then
    say "sim-to-real gap, in field spreads (0 = same as the clip), worst first: $(python3 -c 'import json,sys; d=json.load(open(sys.argv[1])); print(", ".join(f"{k} {v}" for k, v in list(d.items())[:5]))' "$FULL_DIR/sim_gap.json")"
  else say "sim-to-real gap skipped (needs OpenCV in the gym venv: pip install opencv-python-headless)"; fi
fi

# ---- 2. export: ONNX and TensorRT FP16 at 512 and 640, latency on this machine (DGX GPU, not the robot computer)
hb_start   # export + parity + deploy: long foreground steps with no heartbeat between stage boundaries
if done_ export; then say "export already done (skipping)"; else
  P stage "$FULL_DIR" export start
  # the ONNX exporter's dependencies: until 8 Dec this asked for a package option that does not exist (rfdetr[onnxexport]) and hid the
  # error, so no run ever wrote an ONNX file. Now installed visibly, and the stage fails unless the ONNX files exist.
  "$PY" -c "import onnx, onnxruntime" 2>/dev/null || { say "installing the ONNX exporter (rfdetr[onnx], onnx, onnxsim, onnxruntime)"; "$PY" -m pip install -q "rfdetr[onnx]" onnx onnxsim onnxruntime || "$PY" -m pip install -q onnx onnxsim onnxruntime || say "ONNX install failed: see above"; }
  if "$PY" "$GYM/export_detector.py" --run "$DET" --data "$COCO" --sizes "${EXPORT_SIZES:-512,640}" && ls "$DET"/export/model-*.onnx >/dev/null 2>&1; then P stage "$FULL_DIR" export done
  else P stage "$FULL_DIR" export failed --note "no ONNX file written: see the terminal log"; fi
  # accuracy parity: PyTorch vs ONNX vs TensorRT FP16 on the same test frames (an export that loses accuracy is flagged)
  # The release parity gate runs below on every invocation, including resumed runs.
  # the speed chapter reads the detector run's DGX latency: post it now rather than after patrol (post_run skips what is there)
  [ -n "${HJ_URL:-}" ] && [ -n "${HJ_RUNNER_TOKEN:-}" ] && [ -f "$DET/export/export.json" ] && { "$PY" "$GYM/post_run.py" "$DET" --name "${NAME:-det-B 640 from pretrained (full run v2)}" --model-id "${MODEL_ID:-hj/patrol-det-b-full}" --dataset-id "${DATASET_ID:-fsp/patrol-synth-cams-v2}" >/dev/null 2>&1 || say "posting the DGX latency failed; it is posted again at the end"; }
fi

# Always recompute parity when resuming. ONNX is required for a shadow package.
# PARITY_N=0 runs the whole frozen test split; a smaller N only samples its first images and can hide a regression.
PARITY_OK=0
PARITY_RESOLVED="${PARITY_RES:-${DEPLOY_SIZE:-512}}"
if "$PY" "$GYM/parity.py" --run "$DET" --data "$COCO" --res "$PARITY_RESOLVED" --limit "${PARITY_N:-0}" --require-backend onnx \
   && python3 -c 'import json,sys; p=json.load(open(sys.argv[1])); sys.exit(0 if p.get("verdict")=="PASS" and p.get("complete") is True else 1)' "$DET/export/parity.json"; then
  PARITY_OK=1
  P stage "$FULL_DIR" export done --note "ONNX parity passed on the frozen test set"
else
  P stage "$FULL_DIR" export failed --note "release gate failed: ONNX parity missing, incomplete or outside tolerance; deploy is blocked"
  say "RELEASE GATE CLOSED: no shadow package will be built."
fi
# DGX speed metrics do not represent robot hardware latency.
[ -n "${HJ_URL:-}" ] && [ -n "${HJ_RUNNER_TOKEN:-}" ] && [ -f "$DET/export/export.json" ] && {
  "$PY" "$GYM/post_run.py" "$DET" --name "${NAME:-det-B full run v7}" --model-id "${MODEL_ID:-hj/patrol-det-b-full}" --dataset-id "${DATASET_ID:-fsp/patrol-detector-cams-v3}" >/dev/null 2>&1 || say "posting DGX latency failed; it can be posted again later"
}

# ---- 2c. hardware and software spec sweep (gym/spec_sweep.sh: camera settings on this detector, then every rover spec in
#      the patrol sim), in the background beside audio and patrol; posted as its own run, linked from this run's page.
#      NO_SPECS=1 skips it. Waited for before the run is posted.
SPECS_PID=""
if [ -z "${NO_SPECS:-}" ] && [ ! -f "$FULL_DIR/specs/specs.json" ]; then
  ensure_cwd || exit 1
  say "spec sweep started in the background (log: $FULL_DIR/specs.log)"
  ( DET="$DET" COCO="$COCO" OUT="$FULL_DIR/specs" FULL_DIR="$FULL_DIR" ZOO_WORKERS="${SPECS_WORKERS:-8}" bash "$GYM/spec_sweep.sh" > "$FULL_DIR/specs.log" 2>&1 ) &
  SPECS_PID=$!
fi
# ---- 2d. sim against the field (fsp_patrol/field_check.py): only when FSP_FIELD names a private calibration file made
#      from a robot's own logs. The sim as assumed, the robot as fielded and the upgrades, posted members-only.
FIELD_PID=""
if [ -n "${FSP_FIELD:-}" ] && [ -f "${FSP_FIELD}" ] && [ ! -f "$FULL_DIR/field/field_check.json" ]; then
  say "field check started in the background (log: $FULL_DIR/field.log)"
  ( ZOO_WORKERS="${SPECS_WORKERS:-8}" "$PY" "$SRC/fsp_patrol/field_check.py" --field "$FSP_FIELD" --out "$FULL_DIR/field" --sites "${FIELD_SITES:-25}" --eps "${FIELD_EPS:-2}" --cell "${FIELD_CELL:-2.5}" --pipeline "$(P show "$FULL_DIR" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("run_id") or "")')" > "$FULL_DIR/field.log" 2>&1 ) &
  FIELD_PID=$!
fi

# ---- 2b. audio: simulated hearing for the 4-microphone array (fsp_audio/audio.sh, SIM). Its recall at 1 false alarm per hour
#      and its false alarms per hour become the patrol sim's mic sensor values. NO_AUDIO=1 skips it.
AOUT="$FULL_DIR/audio"; P link "$FULL_DIR" audio_out "$AOUT"
if done_ audio && [ -f "$AOUT/eval.json" ]; then say "audio already trained and scored (skipping)"
elif [ -n "${NO_AUDIO:-}" ]; then P stage "$FULL_DIR" audio skipped --note "NO_AUDIO set"
else
  hb_start   # audio data render + train + eval: the audio child had no heartbeat at all, and the parent none between stage boundaries
  P stage "$FULL_DIR" audio start
  if AUDIO_OUT="$AOUT" AUDIO_DATA="${AUDIO_DATA:-$HOME/fsp-data-audio-v2-hn}" AUDIO_HARD_NEG="${AUDIO_HARD_NEG:-0.5}" PER_NEG="${PER_NEG:-40}" bash "$SRC/fsp_audio/audio.sh" && [ -f "$AOUT/eval.json" ]; then
    if [ -f "${MUSAN_DIR:-$HOME/fsp-musan}/manifest.json" ]; then
      say "audio: running held-out MUSAN real-noise stress test -> $AOUT/musan_stress.json"
      (cd "$SRC" && "$PY" -m fsp_audio.musan score --run "$AOUT" --musan "${MUSAN_DIR:-$HOME/fsp-musan}" --max-hours "${MUSAN_HOURS:-2}" --out "$AOUT/musan_stress.json") || say "MUSAN stress score failed; continuing"
    fi
    P stage "$FULL_DIR" audio done
  else P stage "$FULL_DIR" audio failed --note "see the terminal log; the patrol sim keeps the assumed mic values"; fi
  hb_stop
fi
AEV=(); [ -f "$AOUT/eval.json" ] && AEV=(--audio-eval "$AOUT/eval.json")

# ---- 2a. deploy: package only when the explicit ONNX parity release gate passed.
if [ "$PARITY_OK" = "1" ]; then
  if ! done_ deploy; then
    P stage "$FULL_DIR" deploy start
    if "$PY" "$GYM/deploy_package.py" --run "$DET" --size "${DEPLOY_SIZE:-512}" --out "${DEPLOY_OUT:-/data/shared/field/models}"; then
      P stage "$FULL_DIR" deploy done
    else
      P stage "$FULL_DIR" deploy failed --note "release package rejected; see the terminal log"
    fi
  fi
else
  P stage "$FULL_DIR" deploy skipped --note "blocked because required ONNX parity did not pass"
fi
hb_stop   # export + parity + deploy done (or blocked): the loop stops here; audio/nav/patrol start their own beats

# ---- 2b. navigation: learn what each stretch of ground costs (time, energy, the chance of getting stuck) from driving it, on
#      synthetic rough sites, and test the routes it plans on sites it never drove against the shortest route, the map's surface
#      table and the best route possible (paired, 95 % intervals). The patrol below then believes the learned risk on ground
#      it has not driven yet. NO_NAV=1 skips both. Minutes on the CPU.
NOUT="$FULL_DIR/nav"; P link "$FULL_DIR" nav_out "$NOUT"
if [ -n "${NO_NAV:-}" ]; then P stage "$FULL_DIR" nav skipped --note "NO_NAV set"
elif done_ nav && [ -f "$NOUT/nav_model.json" ]; then say "navigation already learned (skipping)"
else
  hb_start   # nav: 24 rounds on the CPU, no heartbeat in navigate.py between rounds until this run
  P stage "$FULL_DIR" nav start; mkdir -p "$NOUT"
  if "$PY" "$SRC/fsp_patrol/navigate.py" --out "$NOUT" && [ -f "$NOUT/nav_model.json" ]; then P stage "$FULL_DIR" nav done; else P stage "$FULL_DIR" nav failed --note "see the terminal log; the patrol keeps the map's surface table"; fi
  hb_stop
fi
[ -z "${NO_NAV:-}" ] && [ -f "$NOUT/nav_model.json" ] && export FSP_NAV="$NOUT/nav_model.json"

# ---- 3. patrol policy: behaviour cloning, then PPO; the camera's detection rate comes from the detector's SIM operating point.
#      With an audio eval the rovers listen (audio cues, slewing, investigating, sentinels, listening families, audio on/off
#      ablation). A patrol trained before hearing existed is kept as patrol_noaudio_out and re-trained listening in patrol-listen/.
POUT="$FULL_DIR/patrol"
if [ ${#AEV[@]} -gt 0 ]; then
  if [ -f "$POUT/eval.json" ] && ! python3 -c 'import json,sys; sys.exit(0 if json.load(open(sys.argv[1])).get("listen") else 1)' "$POUT/eval.json" 2>/dev/null; then
    P link "$FULL_DIR" patrol_noaudio_out "$POUT"; POUT="$FULL_DIR/patrol-listen"
    if ! [ -f "$POUT/eval.json" ] && [ -z "${NO_PATROL:-}" ]; then P stage "$FULL_DIR" patrol start --note "re-training with hearing (the earlier patrol is kept for comparison)"; fi
  fi
  [ -d "$FULL_DIR/patrol-listen" ] && POUT="$FULL_DIR/patrol-listen"
fi
P link "$FULL_DIR" patrol_out "$POUT"
if [ -n "${NO_PATROL:-}" ]; then P stage "$FULL_DIR" patrol skipped --note "NO_PATROL set"; say "patrol: skipped (NO_PATROL)"
elif done_ patrol && [ -f "$POUT/eval.json" ]; then say "patrol policy already trained (skipping)"; else
  ensure_cwd || exit 1
  P stage "$FULL_DIR" patrol start
  DRUN="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("run_id") or "")' "$DET/summary.json" 2>/dev/null || true)"
  mkdir -p "$POUT"
  # half the patrol episodes run as the calibrated robot (its ranges drawn per episode), read from the hub's private copy; the
  # patrol run is then members-only. NO_FIELD_MIX=1 trains on the assumed robot alone (public).
  FMIX=""; [ -z "${NO_FIELD_MIX:-}" ] && [ -n "${FSP_FIELD:-}" ] && [ -f "${FSP_FIELD}" ] && FMIX="$FSP_FIELD" && say "patrol: half the episodes as the calibrated robot (members-only run)"
  # the real site: a site twin on this machine, read where it lives (never copied). 30 % of training episodes run there and the final
  # race (learned, UBR loop, old rule; 2 to 6 rovers) is on it. NO_TWIN=1 leaves it out. The patrol run is then members-only.
  TW="${FSP_SITE:-}"; if [ -z "$TW" ] && [ -z "${NO_TWIN:-}" ]; then for d in /data/shared/twins/*/ "$HOME"/work/*twin*/; do [ -f "$d/config.json" ] && [ -f "$d/patrol/out/c1_plan.json" ] && TW="${d%/}" && break; done; fi   # the first twin with a patrol plan
  [ -n "${NO_TWIN:-}" ] && TW=""
  [ -n "$TW" ] && say "patrol: real site twin at $TW (read in place; members-only run)"
  say "patrol: teacher and reference are UBR's loop (TEACHER=${TEACHER:-loop}, ITERS=${ITERS:-120}, ZOO=${ZOO:-0}, timeout=${PATROL_TIMEOUT_S:-7200}s)"
  PATROL_CMD=(env FSP_SITE="$TW" TEACHER="${TEACHER:-loop}" FSP_FIELD_MIX="$FMIX" FIELD_MIX_P="${FIELD_MIX_P:-0.5}" ZOO="${ZOO:-0}" "$PY" "$SRC/fsp_patrol/train.py" --out "$POUT" --iters "${ITERS:-120}" --eps "${EPS:-24}" --rovers "${ROVERS:-3}" --sensors "${SENSORS:-camera,radar,lidar,mics}" --bc-eps "${BC_EPS:-40}" --detector-eval "$DET/eval.json" --budget "${FP_BUDGET:-5}")
  [ -n "$DRUN" ] && PATROL_CMD+=(--parent-run "$DRUN")
  [ ${#AEV[@]} -gt 0 ] && PATROL_CMD+=("${AEV[@]}")
  if command -v timeout >/dev/null 2>&1 && [ "${PATROL_TIMEOUT_S:-7200}" -gt 0 ] 2>/dev/null; then
    PATROL_RUN=(timeout --signal=TERM --kill-after=60 "${PATROL_TIMEOUT_S:-7200}" "${PATROL_CMD[@]}")
  else
    PATROL_RUN=("${PATROL_CMD[@]}")
  fi
  if "${PATROL_RUN[@]}" > >(tee -a "$POUT/stage.log") 2>&1; then
    P stage "$FULL_DIR" patrol done
  else
    PATROL_EXIT=$?
    if [ "$PATROL_EXIT" = "124" ]; then
      say "patrol timed out after ${PATROL_TIMEOUT_S:-7200}s; inspect $POUT/stage.log. Completed stages will be preserved."
      P stage "$FULL_DIR" patrol failed --note "Patrol trainer hit ${PATROL_TIMEOUT_S:-7200}s wall-clock timeout; completed stage results were preserved."
    else
      say "patrol exited $PATROL_EXIT; inspect $POUT/stage.log. Completed stages will be preserved."
      P stage "$FULL_DIR" patrol failed --note "Patrol trainer exited $PATROL_EXIT. See the DGX patrol stage log; completed stage results were preserved."
    fi
  fi
fi

# ---- 4. FIELD false alarms on real footage (optional, this machine only, posted private with POST_FIELD=1)
if [ -n "${FIELD_FA_DATA:-}" ] && ! done_ field_fa; then
  hb_start   # field_fa: a long run over real footage with no heartbeat between stage boundaries
  P stage "$FULL_DIR" field_fa start
  FOUT="$FULL_DIR/field-fa"; P link "$FULL_DIR" field_fa_out "$FOUT"
  if FIELD_FA_DATA="$FIELD_FA_DATA" MODELS="${FA_MODELS:-ours=$DET:classmaps/ours-7.yaml}" FA_OUT="$FOUT" CALIB="$COCO/test" bash "$GYM/field_fa.sh"; then P stage "$FULL_DIR" field_fa done; else P stage "$FULL_DIR" field_fa failed; fi
  hb_stop
elif [ -z "${FIELD_FA_DATA:-}" ] && ! done_ field_fa; then
  P stage "$FULL_DIR" field_fa skipped --note "no FIELD_FA_DATA: no field number this run"
fi

# ---- 5. post: the run's summary with the DGX export numbers, then the scorecard and learnings on the pipeline run
if [ -n "$FIELD_PID" ]; then hb_start; wait "$FIELD_PID" && say "field check posted" || say "field check failed (see $FULL_DIR/field.log)"; hb_stop; fi
if [ -n "$SPECS_PID" ]; then say "waiting for the spec sweep to finish"; hb_start; wait "$SPECS_PID" && say "spec sweep posted" || say "spec sweep failed (see $FULL_DIR/specs.log); the run is posted without it"; hb_stop; fi
P heartbeat "$FULL_DIR" posted
P stage "$FULL_DIR" posted start
if [ -n "${HJ_URL:-}" ] && [ -n "${HJ_RUNNER_TOKEN:-}" ]; then
  "$PY" "$GYM/post_run.py" "$DET" --name "${NAME:-det-B 640 from pretrained (full run v2)}" --model-id "${MODEL_ID:-hj/patrol-det-b-full}" --dataset-id "${DATASET_ID:-fsp/patrol-synth-cams-v2}" || say "post_run failed (rerun: python3 $GYM/post_run.py $DET)"
fi
P scorecard "$FULL_DIR" --runs "$HOME/fsp-runs"
P stage "$FULL_DIR" posted done
say "done. scorecard: $FULL_DIR/scorecard.json · learnings: $FULL_DIR/learnings.md · ledger: $(dirname "$FULL_DIR")/LEARNINGS.md"
RID="$(P show "$FULL_DIR" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("run_id") or "")')"
[ -n "${HJ_URL:-}" ] && [ -n "$RID" ] && echo "  on the hub: $HJ_URL/hub/#/run/$RID"
if ! P finished? "$FULL_DIR"; then
  say "one or more stages failed; inspect the scorecard and stage logs before retrying"
  exit 2
fi
exit 0
