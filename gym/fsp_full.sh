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
#   FSP_FIELD=<path> (field calibration for the sim-against-field check; default name "field", never a unit id)
# Resume only with the same verified recipe, code and effective settings. For changed inputs or legacy state, use a
# fresh FULL_DIR (or NEW=1 to archive the inactive old directory); neither KEEP_RUN nor REDO overrides lineage.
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
hub_note() {
  python3 -c '
import json, sys
kind, path = sys.argv[1], sys.argv[2]
try:
    d = json.load(open(path))
except Exception:
    print("scored")
    raise SystemExit
if kind == "race":
    bits = []
    for k, v in (d.get("competence_hours") or {}).items():
        n = ((d.get("bodies") or {}).get(k) or {}).get("camera_cells")
        bits.append("%s %s cells" % (k, n))
    print("SIM " + ", ".join(bits))
elif kind == "worlds":
    print("SIM %s procedural sites" % d.get("worlds"))
elif kind == "redteam":
    g = d.get("gate") or {}
    print("SIM scripted arrivals, worst %s, holds %s, wins %s, losses %s" % (g.get("worst"), g.get("pass"), len(g.get("wins") or []), len(g.get("losses") or [])))
elif kind == "baselines":
    print("SIM loop %s rule %s mixed %s" % ((d.get("loop") or {}).get("detect_rate"), (d.get("rule") or {}).get("detect_rate"), (d.get("stackelberg") or {}).get("detect_rate")))
elif kind == "seeds":
    print("SIM %s training seeds, median %s" % (len(d.get("seeds") or []), d.get("median_seed")))
elif kind == "competence":
    print("SIM competence_hours %s" % d.get("competence_hours"))
elif kind == "designs":
    print("SIM %s designs, %s on the front" % (d.get("designs"), len(d.get("pareto") or [])))
else:
    print("scored")
' "$1" "$2" 2>/dev/null || echo scored
}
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
if [ -z "${FSP_SKIP_CUDA_CHECK:-}" ]; then
  free_kb=$(df -Pk "$HOME" | awk 'NR==2 {print $4}')
  [ "${free_kb:-0}" -ge 31457280 ] || { echo "[full] refusing to start: under 30 GiB free under $HOME"; exit 1; }
fi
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
    (
      timer=
      trap 'if [ -n "$timer" ]; then kill "$timer" 2>/dev/null; wait "$timer" 2>/dev/null; fi; exit 0' TERM
      while true; do
        P heartbeat "$FULL_DIR" auto
        sleep 60 & timer=$!
        wait "$timer"; timer=
      done
    ) 9>&- </dev/null >/dev/null 2>&1 & HB_PID=$!
  fi
}
hb_stop() { if [ -n "$HB_PID" ]; then kill "$HB_PID" 2>/dev/null; wait "$HB_PID" 2>/dev/null; HB_PID=""; fi; }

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

export FULL_RECIPE="fsp-full-v10"
lineage() { "$PY" "$GYM/run_lineage.py" "$@" ; }
FN="$(echo "${FIELD_NAME:-field}" | tr -cd 'a-z0-9_.-')"; FF="$FULL_DIR/.field-$FN.json"
export FSP_PINNED_TEST="${FSP_PINNED_TEST:-$GYM/pinned_test_split.json}"
resolve_local_fields() {
  if [ -z "${FSP_FIELD:-}" ]; then
    if [ -f "$FF" ]; then FSP_FIELD="$FF"
    elif [ -f "$HOME/fsp-private/field.json" ]; then FSP_FIELD="$HOME/fsp-private/field.json"; fi
  fi
  [ -z "${FIELD_SIG:-}" ] && [ -f "$HOME/fsp-private/field_sig.json" ] && FIELD_SIG="$HOME/fsp-private/field_sig.json"
  if [ -n "${NO_TWIN:-}" ]; then FSP_SITE=""
  elif [ -z "${NO_PATROL:-}" ]; then
    # Explicit only. An unset site is the private training twin, never a search that could pick up Sines.
    FSP_SITE="$("$PY" -c 'import os,sys; sys.path.insert(0, sys.argv[1]); import site_guard; print(site_guard.resolve_training_site(os.environ.get("FSP_SITE", ""), os.environ["HOME"]))' "$GYM")" || exit 1
  fi
  export FSP_FIELD FIELD_SIG FSP_SITE
}
OLD_DIR=""
# one process per run: a second paste while this run is still going would train twice on the same folders
LOCK="$FULL_DIR.pid"
OTHER="$([ -n "${PARALLEL_OK:-}" ] || ps -eo pid=,ppid=,args= | awk -v me=$$ -v pp=$PPID '/gym\/fsp_full\.sh/ && !/awk/ && $1 != me && $2 != me && $1 != pp {print $1; exit}')"
killtree() { local k; for k in $(ps -o pid= --ppid "$1" 2>/dev/null); do killtree "$k"; done; kill -TERM "$1" 2>/dev/null; }
if [ -n "$OTHER" ] || { [ -f "$LOCK" ] && kill -0 "$(cat "$LOCK" 2>/dev/null)" 2>/dev/null; }; then
  if [ -n "${REPLACE:-}" ]; then   # REPLACE=1: stop the run that is going (it and everything it started), then carry on
    PREV="$(cat "$LOCK" 2>/dev/null)"
    if ! [[ "$PREV" =~ ^[1-9][0-9]*$ ]] || ! ps -o args= -p "$PREV" | grep -Eq '[b]ash .*/gym/fsp_full\.sh([[:space:]]|$)' || { [ -n "$OTHER" ] && [ "$PREV" != "$OTHER" ]; }; then
      say "refusing to replace a different or unidentified active run"; exit 1
    fi
    (resolve_local_fields; lineage check "$FULL_DIR") || exit 1
    say "REPLACE=1: stopping the verified run (pid $PREV) and everything it started"
    killtree "$PREV"; sleep 5
    if kill -0 "$PREV" 2>/dev/null; then say "previous run has not stopped; refusing to overlap"; exit 1; fi
  else
    say "a full run is already going on this machine (pid ${OTHER:-$(cat "$LOCK")}). Paste again with REPLACE=1 in front to stop it and carry on (finished stages are skipped)"; exit 1
  fi
fi
mkdir -p "$(dirname "$FULL_DIR")" || exit 1
# The advisory lock closes the race between two pastes that both saw no live PID.
exec 9>>"$FULL_DIR.launch.lock" || exit 1
python3 -c 'import fcntl; fcntl.flock(9, fcntl.LOCK_EX | fcntl.LOCK_NB)' 2>/dev/null || { say "another launcher owns this run"; exit 1; }
echo $$ > "$LOCK" || exit 1
trap 'rm -f "$LOCK"' EXIT
if { [ -f "$FULL_DIR/pipeline.json" ] || [ -f "$FULL_DIR/effective_config.json" ]; } && [ -n "${NEW:-}" ]; then
  kind=done; [ -f "$FULL_DIR/pipeline.json" ] && ! P 'finished?' "$FULL_DIR" && kind=superseded
  ARCH="$(dirname "$FULL_DIR")/$(date +%Y%m%d-%H%M%S)-$$-$kind"
  [ ! -e "$ARCH" ] && mv -- "$FULL_DIR" "$ARCH" || { say "could not archive previous directory; stopped"; exit 1; }
  [ "$kind" = superseded ] && OLD_DIR="$ARCH"
  say "NEW=1: archived previous directory to $ARCH; starting a fresh run"
fi
mkdir -p "$FULL_DIR" || exit 1
# Fetch only for new runs. Never replace a run's field input before (or after) its identity check.
if [ ! -e "$FULL_DIR/pipeline.json" ] && [ ! -e "$FULL_DIR/effective_config.json" ] && [ ! -e "$FF" ] && \
   [ -z "${FSP_FIELD:-}" ] && [ -n "${HJ_URL:-}" ] && [ -n "${HJ_RUNNER_TOKEN:-}" ]; then
  if ( umask 077; curl -fsS --max-time 30 -H "authorization: Bearer $HJ_RUNNER_TOKEN" "$HJ_URL/api/blob/private/field/$FN.json" -o "$FF.tmp" ) && python3 -c 'import json,sys; json.load(open(sys.argv[1]))["params"]' "$FF.tmp" 2>/dev/null; then
    mv "$FF.tmp" "$FF" || exit 1; say "field calibration read from the hub"
  else rm -f "$FF.tmp"; say "field calibration unavailable on the hub"; fi
fi
resolve_local_fields
bound="$(lineage bind "$FULL_DIR")" || exit 1
eval "$bound" || exit 1
# No stage restart, new hub post, log append, or artifact rename precedes this identity check.
if [ -f "$FULL_DIR/pipeline.json" ] && P 'finished?' "$FULL_DIR"; then
  if [ -n "${REDO:-}" ]; then
    say "this full run is finished: running $REDO again on the same run page (everything else is reused)"
  elif [ -n "${FSP_NATIVE_MOTION_SPLIT:-}" ]; then
    say "adding a private native motion replay to the existing results"
  elif [ -z "${NO_AUDIO:-}" ] && ! P 'succeeded?' "$FULL_DIR" audio; then
    say "this full run finished without hearing: adding the audio stage and a listening patrol re-run to the same run page (detector and export are reused)"
  elif ! "$PY" "$GYM/musan_gate.py" 'current?' --run "$FULL_DIR/audio" --musan "${MUSAN_DIR:-$HOME/fsp-musan}" --hours "${MUSAN_HOURS:-2}" ${NO_AUDIO:+--disabled}; then
    say "refreshing the held-out stress check for this candidate"
  else
    say "this full run is finished ($FULL_DIR). Scorecard: $FULL_DIR/scorecard.json · paste with NEW=1 to start another"; exit 0
  fi
fi
exec > >(tee -a "$FULL_DIR/full.log") 2>&1   # every line also goes to full.log: a run that stops leaves its last words on disk
say "log: $FULL_DIR/full.log"
export FSP_PIPELINE="$FULL_DIR"
mkdir -p /data/shared/field/incoming /data/shared/field/models /data/shared/field/status 2>/dev/null && chmod 1777 /data/shared/field/incoming /data/shared/field/status 2>/dev/null || true   # rovers send here under whichever account set them up
P init "$FULL_DIR" --name "${FULL_NAME:-FSP full run v10 $(date +%Y-%m-%d)}" || exit 1
if [ "${MODEL_ID:-}" = "hj/patrol-det-b-full" ] && [ -z "${ALLOW_FLAGSHIP:-}" ]; then
  say "refusing hj/patrol-det-b-full. That is the published card. Set MODEL_ID to a new id. ALLOW_FLAGSHIP=1 is required to replace it on purpose."
  exit 1
fi
[ -n "$OLD_DIR" ] && P supersede "$FULL_DIR" "$OLD_DIR"
trap 'hb_stop 2>/dev/null; P finish "$FULL_DIR" >/dev/null 2>&1; rm -f "$LOCK"' EXIT

# REDO never changes lineage. Set aside these stages only after the parent has committed its identity.
if [ -n "${REDO:-}" ]; then
  IFS=',' read -ra redo_stages <<< "$REDO"
  for x in "${redo_stages[@]}"; do
    case "$x" in audio|patrol|specs|field) ;; *) say "unknown REDO stage: $x"; exit 1 ;; esac
  done
  for x in "${redo_stages[@]}"; do
    for d in "$FULL_DIR/$x" "$FULL_DIR/$x-listen"; do
      [ -d "$d" ] || continue
      mv "$d" "$d-old-$(date +%Y%m%d-%H%M%S)-$$" || exit 1
      say "REDO: $(basename "$d") set aside, it runs again"
    done
    case "$x" in audio|patrol) P stage "$FULL_DIR" "$x" start --note "re-run under verified recipe (REDO)" >/dev/null || exit 1;; esac
  done
fi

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
# FSP_DET_REUSE points at a detector that already has eval.json. The eyes are not trained again. The receipt
# is written so a later resume of this full run still knows which images those eyes were scored on.
if [ -n "${FSP_DET_REUSE:-}" ] && [ -f "${FSP_DET_REUSE}/eval.json" ] && ! P 'succeeded?' "$FULL_DIR" eval; then
  DET_REUSE="$(cd "${FSP_DET_REUSE}" && pwd)"
  P link "$FULL_DIR" detector_out "$DET_REUSE"
  P stage "$FULL_DIR" render done --note "Eyes reused from a finished detector. Not trained again."
  P stage "$FULL_DIR" train done --note "Eyes reused from a finished detector. Not trained again."
  P stage "$FULL_DIR" eval done --note "Held-out score reused from a finished detector."
  if [ -n "${COCO:-}" ]; then
    "$PY" "$GYM/run_lineage.py" pin-data "$FULL_DIR" --coco "$COCO" --epochs 25 || say "detector input receipt was not written; a later resume of this run will refuse"
  fi
  say "reusing detector at $DET_REUSE"
fi
DET="$(P show "$FULL_DIR" | python3 -c 'import json,sys; print((json.load(sys.stdin).get("paths") or {}).get("detector_out",""))')"
if P 'succeeded?' "$FULL_DIR" eval && [ -f "$DET/eval.json" ]; then
  say "detector already trained and scored: $DET (skipping)"
else
  mkdir -p "$HOME/fsp-runs" || exit 1
  DET="$(mktemp -d "$HOME/fsp-runs/$(date +%Y%m%d-%H%M)-det-b-cams2-${RES}-full-XXXXXX")" || exit 1
  P link "$FULL_DIR" detector_out "$DET"
  # Build/reuse real public photo rehearsal (HF VisDrone2019-DET + COCO 2017) unless REAL_REHEARSAL=0
  REAL_COCO="${REAL_COCO:-}"
  if [ "${REAL_REHEARSAL:-1}" != "0" ] && [ -z "$REAL_COCO" ]; then
    REAL_COCO="$HOME/fsp-real-rehearsal-v1"
    if [ ! -f "$REAL_COCO/dataset_card.json" ] || [ -n "${REBUILD_REAL_REHEARSAL:-}" ]; then
      say "preparing real public photo rehearsal (HF VisDrone2019-DET + COCO 2017) -> $REAL_COCO"
      "$PY" "$GYM/hf_rehearsal.py" --out "$REAL_COCO" --visdrone-train "${HF_VISDRONE_TRAIN:-1000}" --visdrone-valid "${HF_VISDRONE_VALID:-120}" \
        --coco-src "${COCO_SUB_SRC:-$HOME/fsp-v6/work/coco-sub}" --coco-train "${COCO_REHEARSAL_TRAIN:-1400}" --coco-valid "${COCO_REHEARSAL_VALID:-150}" \
        --workers "${HF_WORKERS:-8}" --seed "${SEED:-42}" || { say "real rehearsal build failed; stopping before training on a different mix"; exit 1; }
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
  say "detector v10: render + prepare data + train (from ${INIT/coco/the pretrained RF-DETR weights}) + eval -> $DET"
  export SIM_URL="${SIM_URL:-}" REAL_COCO="${REAL_COCO:-}" OUT="$DET"
  hb_start   # render + dataset build + train + eval: the parent used to read Stalled through the ~6 min dataset build and between epochs (the detector's own time-based beat covers its child run; this loop covers the parent)
  if bash "$GYM/quickstart.sh" && [ -f "$DET/eval.json" ]; then
    [ -n "$SIM_PID" ] && kill "$SIM_PID" 2>/dev/null || true
  else
    [ -n "$SIM_PID" ] && kill "$SIM_PID" 2>/dev/null || true
    P stage "$FULL_DIR" train failed --note "detector stage failed; see the terminal log"; say "detector stage failed: nothing downstream can run. Fix and paste again (finished stages are skipped)"; exit 1
  fi
  hb_stop
fi

# ---- 1b. local paired REAL-PUBLIC benchmark; the val slice labels four of seven FSP classes.
REAL_VAL_SRC="${REAL_VAL_SRC:-$HOME/fsp-v6/work/coco-val}"
P link "$FULL_DIR" real_photo_out "$DET/real-coco-val"
P stage "$FULL_DIR" real_photo start
hb_start
real_rc=0
"$PY" "$GYM/real_photo_benchmark.py" --run "$DET" --source "$REAL_VAL_SRC" || real_rc=$?
hb_stop
case "$real_rc" in
  0) P stage "$FULL_DIR" real_photo done --note "Parent and candidate scored on the same REAL-PUBLIC slice (four supported FSP classes)." ;;
  3) P stage "$FULL_DIR" real_photo skipped --note "Paired REAL-PUBLIC comparison unavailable; no delta reported." ;;
  *) P stage "$FULL_DIR" real_photo failed --note "REAL-PUBLIC benchmark failed; independent downstream stages continue." ;;
esac

# ---- 1c. sim-to-real gap: the training frames' field signature against the real rover clip's (gym/clip_signature.py).
# FIELD_SIG is a field_sig.json made on the machine that holds the clip (only aggregate numbers, no frames); unset = skip.
if [ -n "${FIELD_SIG:-}" ] && [ -f "$FIELD_SIG" ]; then
  gap_log="$FULL_DIR/sim_gap.err"
  if "$PY" "$GYM/clip_signature.py" frames "$COCO" --out "$FULL_DIR/sim_sig.json" --max "${GAP_FRAMES:-1500}" >"$gap_log" 2>&1 \
     && "$PY" "$GYM/clip_signature.py" gap "$FIELD_SIG" "$FULL_DIR/sim_sig.json" > "$FULL_DIR/sim_gap.json" 2>>"$gap_log"; then
    say "sim-to-real gap, in field spreads (0 = same as the clip), worst first: $(python3 -c 'import json,sys; d=json.load(open(sys.argv[1])); print(", ".join(f"{k} {v}" for k, v in list(d.items())[:5]))' "$FULL_DIR/sim_gap.json")"
  else say "sim-to-real gap failed: $(tail -n 1 "$gap_log")"; fi
fi

# ---- 2. export: ONNX and TensorRT FP16 at 512, 640 and 768, latency on this machine (DGX GPU, not the robot computer)
hb_start   # export + parity + deploy: long foreground steps with no heartbeat between stage boundaries
if done_ export; then say "export already done (skipping)"; else
  P stage "$FULL_DIR" export start
  # the ONNX exporter's dependencies: until 8 Dec this asked for a package option that does not exist (rfdetr[onnxexport]) and hid the
  # error, so no run ever wrote an ONNX file. Now installed visibly, and the stage fails unless the ONNX files exist.
  "$PY" -c "import onnx" 2>/dev/null || { say "installing the ONNX exporter (rfdetr[onnx], onnx, onnxsim)"; "$PY" -m pip install -q "rfdetr[onnx]" onnx onnxsim || say "ONNX install failed: see above"; }
  if ! "$PY" -c 'import onnxruntime as ort; p=set(ort.get_available_providers()); raise SystemExit(0 if {"CUDAExecutionProvider","TensorrtExecutionProvider"} & p else 1)'; then
    say "onnxruntime has no CUDA provider; installing onnxruntime-gpu (a CPU session fails parity)"
    "$PY" -m pip uninstall -y onnxruntime >/dev/null 2>&1 || true
    "$PY" -m pip install -q onnxruntime-gpu || say "onnxruntime-gpu install failed: see above"
  fi
  EXPORT_RC=0
  "$PY" "$GYM/export_detector.py" --run "$DET" --data "$COCO" --sizes "${EXPORT_SIZES:-512,640,768}" || EXPORT_RC=$?
  if [ "$EXPORT_RC" = 0 ] && ls "$DET"/export/model-*.onnx >/dev/null 2>&1; then P stage "$FULL_DIR" export done
  elif [ "$EXPORT_RC" = 3 ]; then P stage "$FULL_DIR" export failed --note "ONNX ran without a CUDA provider; parity cannot pass until the export uses the GPU"
  else P stage "$FULL_DIR" export failed --note "no ONNX file written: see the terminal log"; fi
  # accuracy parity: PyTorch vs ONNX vs TensorRT FP16 on the same test frames (an export that loses accuracy is flagged)
  # The release parity gate runs below on every invocation, including resumed runs.
  # the speed chapter reads the detector run's DGX latency: post it now rather than after patrol (post_run skips what is there)
  [ -n "${HJ_URL:-}" ] && [ -n "${HJ_RUNNER_TOKEN:-}" ] && [ -f "$DET/export/export.json" ] && { "$PY" "$GYM/post_run.py" "$DET" --name "$NAME" --model-id "$MODEL_ID" --dataset-id "$DATASET_ID" >/dev/null 2>&1 || say "posting the DGX latency failed; it is posted again at the end"; }
fi

# Always recompute parity when resuming. ONNX is required for a shadow package.
# PARITY_N=0 runs the whole frozen test split; a smaller N only samples its first images and can hide a regression.
PARITY_OK=0
PARITY_RESOLVED="${PARITY_RES:-${DEPLOY_SIZE:-768}}"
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
  "$PY" "$GYM/post_run.py" "$DET" --name "$NAME" --model-id "$MODEL_ID" --dataset-id "$DATASET_ID" >/dev/null 2>&1 || say "posting DGX latency failed; it can be posted again later"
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
AEV=()
if [ -n "${NO_AUDIO:-}" ]; then P stage "$FULL_DIR" audio skipped --note "NO_AUDIO set"
elif P 'succeeded?' "$FULL_DIR" audio && [ -s "$AOUT/eval.json" ] && [ -s "$AOUT/best.pt" ]; then
  say "audio already trained and scored (skipping)"; AEV=(--audio-eval "$AOUT/eval.json")
else
  # The export-through-deploy heartbeat also covers training and held-out stress.
  P stage "$FULL_DIR" audio start
  if AUDIO_OUT="$AOUT" AUDIO_DATA="${AUDIO_DATA:-$HOME/fsp-data-audio-v2-hn}" AUDIO_HARD_NEG="${AUDIO_HARD_NEG:-0.5}" PER_NEG="${PER_NEG:-40}" bash "$SRC/fsp_audio/audio.sh" && [ -s "$AOUT/eval.json" ] && [ -s "$AOUT/best.pt" ]; then
    P stage "$FULL_DIR" audio done; AEV=(--audio-eval "$AOUT/eval.json")
  else P stage "$FULL_DIR" audio failed --note "see the terminal log; the patrol sim keeps the assumed mic values"; fi
fi
# Independent of SIM training; retry failed/interrupted/missing evidence even on a resumed audio stage.
MG=(--run "$AOUT" --musan "${MUSAN_DIR:-$HOME/fsp-musan}" --hours "${MUSAN_HOURS:-2}")
[ -n "${NO_AUDIO:-}" ] && MG+=(--disabled)
if [ -z "${NO_AUDIO:-}" ] && [ ${#AEV[@]} -eq 0 ]; then MG+=(--audio-failed); fi
if [ ${#AEV[@]} -eq 0 ] || [[ ",${REDO:-}," == *,musan,* ]] || ! "$PY" "$GYM/musan_gate.py" 'current?' "${MG[@]}"; then
  P stage "$FULL_DIR" musan start
  MUSAN_RC=0; "$PY" "$GYM/musan_gate.py" run "${MG[@]}" || MUSAN_RC=$?
else
  MUSAN_RC=0
fi
MUSAN_RESULT="$("$PY" "$GYM/musan_gate.py" summary --run "$AOUT" | python3 -c 'import json,sys; s=json.load(sys.stdin); print(s["outcome"]+":"+s["reason"])')"
case "$MUSAN_RC:$MUSAN_RESULT" in
  0:pass:observed_rate) P stage "$FULL_DIR" musan done --note "Held-out MUSAN noise passed the measured stress budget.";;
  0:skipped:audio_disabled|0:not_measured:no_manifest) P stage "$FULL_DIR" musan skipped --note "Held-out MUSAN noise not measured.";;
  *) P stage "$FULL_DIR" musan failed --note "Held-out MUSAN noise failed its budget or lacks usable evidence; see scorecard.";;
esac

# ---- 2a. deploy: package only when the explicit ONNX parity release gate passed.
if [ "$PARITY_OK" = "1" ]; then
  if ! done_ deploy; then
    P stage "$FULL_DIR" deploy start
    if "$PY" "$GYM/deploy_package.py" --run "$DET" --size "${DEPLOY_SIZE:-768}" --out "${DEPLOY_OUT:-/data/shared/field/models}"; then
      P stage "$FULL_DIR" deploy done
    else
      P stage "$FULL_DIR" deploy failed --note "release package rejected; see the terminal log"
    fi
  fi
else
  P stage "$FULL_DIR" deploy skipped --note "blocked because required ONNX parity did not pass"
fi
hb_stop   # export + parity + deploy done (or blocked): the loop stops here; audio/nav/patrol start their own beats

# Person-free frames for the recall gate. This writes a manifest. It does not score and it does not train.
if [ ! -f "${COCO:-}/test/_annotations.coco.json" ]; then
  say "person-free pool: the sealed test split is missing"
  exit 1
fi
"$PY" "$GYM/person_free_pool.py" --coco "$COCO" --split test --out "$FULL_DIR/person-free.json"
export PERSON_FREE_POOL="$FULL_DIR/person-free.json"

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
TRAIN_SEEDS="${TRAIN_SEEDS:-0,1,2}"
PATROL_FAIL=0
if [ -n "${NO_PATROL:-}" ]; then P stage "$FULL_DIR" patrol skipped --note "NO_PATROL set"; say "patrol: skipped (NO_PATROL)"
elif done_ patrol && [ -s "$POUT/eval.json" ] && [ -s "$POUT/policy.pt" ]; then say "patrol policy already trained (skipping)"; else
  ensure_cwd || exit 1
  P stage "$FULL_DIR" patrol start
  DRUN="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("run_id") or "")' "$DET/summary.json" 2>/dev/null || true)"
  mkdir -p "$POUT"
  # half the patrol episodes run as the calibrated robot (its ranges drawn per episode), read from the hub's private copy; the
  # patrol run is then members-only. NO_FIELD_MIX=1 trains on the assumed robot alone (public).
  FMIX=""; [ -z "${NO_FIELD_MIX:-}" ] && [ -n "${FSP_FIELD:-}" ] && [ -f "${FSP_FIELD}" ] && FMIX="$FSP_FIELD" && say "patrol: half the episodes as the calibrated robot (members-only run)"
  # the real site: a site twin on this machine, read where it lives (never copied). 30 % of training episodes run there and the final
  # race (learned, UBR loop, old rule; 2 to 6 rovers) is on it. NO_TWIN=1 leaves it out. The patrol run is then members-only.
  TW="${FSP_SITE:-}"   # resolved before the lineage check
  [ -n "$TW" ] && say "patrol: real site twin at $TW (read in place; members-only run)"
  say "patrol: teacher and reference are UBR's loop (TEACHER=${TEACHER:-loop}, ITERS=${ITERS:-120}, seeds=$TRAIN_SEEDS, ZOO=${ZOO:-0}, timeout=${PATROL_TIMEOUT_S:-21600}s)"
  IFS=',' read -ra SEED_LIST <<< "$TRAIN_SEEDS"
  for TRAIN_SEED in "${SEED_LIST[@]}"; do
    if ! [[ "$TRAIN_SEED" =~ ^(0|[1-9][0-9]*)$ ]]; then
      say "invalid training seed: $TRAIN_SEED"; PATROL_FAIL=1; break
    fi
    SOUT="$POUT/seed-$TRAIN_SEED"
    # A trainer can fail after writing both files. Only a clean exit clears the marker.
    if [ ! -e "$SOUT/.training" ] && [ -s "$SOUT/policy.pt" ] && [ -s "$SOUT/eval.json" ]; then
      say "patrol seed $TRAIN_SEED already has a policy"
      continue
    fi
    mkdir -p "$SOUT" && : > "$SOUT/.training" || { PATROL_FAIL=$?; break; }
    PATROL_CMD=(env FSP_SITE="$TW" FSP_BODY=1 FSP_RED=1 FSP_WORLDS=1 FSP_TWO_SENSOR=1 FSP_SLEW=1 FSP_ADVERSARY="$POUT/adversary.json" TEACHER="${TEACHER:-loop}" FSP_FIELD_MIX="$FMIX" FIELD_MIX_P="${FIELD_MIX_P:-0.5}" ZOO="${ZOO:-0}" "$PY" "$SRC/fsp_patrol/train.py" --out "$SOUT" --seed "$TRAIN_SEED" --iters "${ITERS:-120}" --eps "${EPS:-24}" --rovers "${ROVERS:-3}" --sensors "${SENSORS:-camera,radar,lidar,mics}" --bc-eps "${BC_EPS:-40}" --detector-eval "$DET/eval.json" --budget "${FP_BUDGET:-5}")
    [ -n "$DRUN" ] && PATROL_CMD+=(--parent-run "$DRUN")
    [ ${#AEV[@]} -gt 0 ] && PATROL_CMD+=("${AEV[@]}")
    if command -v timeout >/dev/null 2>&1 && [ "${PATROL_TIMEOUT_S:-21600}" -gt 0 ] 2>/dev/null; then
      PATROL_RUN=(timeout --signal=TERM --kill-after=60 "${PATROL_TIMEOUT_S:-21600}" "${PATROL_CMD[@]}")
    else
      PATROL_RUN=("${PATROL_CMD[@]}")
    fi
    "${PATROL_RUN[@]}" > >(tee -a "$SOUT/stage.log") 2>&1 || { PATROL_FAIL=$?; break; }
    if [ ! -s "$SOUT/policy.pt" ] || [ ! -s "$SOUT/eval.json" ] ||
       [ "$SOUT/policy.pt" -ot "$SOUT/.training" ] || [ "$SOUT/eval.json" -ot "$SOUT/.training" ]; then
      say "patrol seed $TRAIN_SEED did not produce a fresh policy and evaluation"
      PATROL_FAIL=1
      break
    fi
    rm -f "$SOUT/.training" || { PATROL_FAIL=$?; break; }
  done
  if [ "$PATROL_FAIL" = "124" ]; then
    say "patrol timed out after ${PATROL_TIMEOUT_S:-21600}s; inspect the seed stage log. Completed stages will be preserved."
    P stage "$FULL_DIR" patrol failed --note "Patrol trainer hit ${PATROL_TIMEOUT_S:-21600}s wall-clock timeout; completed stage results were preserved."
  elif [ "$PATROL_FAIL" != "0" ]; then
    say "patrol exited $PATROL_FAIL; inspect the seed stage log. Completed stages will be preserved."
    P stage "$FULL_DIR" patrol failed --note "Patrol trainer exited $PATROL_FAIL. See the DGX patrol stage log; completed stage results were preserved."
  elif env FSP_BODY=1 FSP_TWO_SENSOR=1 FSP_SLEW=1 "$PY" "$SRC/fsp_patrol/seeds.py" --patrol-out "$POUT" --expected-seeds "$TRAIN_SEEDS" --out "$FULL_DIR/seeds" > >(tee -a "$POUT/seeds.log") 2>&1; then
    P stage "$FULL_DIR" patrol done --note "SIM median training seed copied forward. Perception is detection probabilities, not pixels."
  else
    PATROL_FAIL=$?
    P stage "$FULL_DIR" patrol failed --note "Training-seed selection failed (exit $PATROL_FAIL); see seeds.log."
  fi
fi

# Loop and ground-station rule on this code, with the same confirm and slew switches as the patrol.
if [ -n "${NO_PATROL:-}" ]; then P stage "$FULL_DIR" baselines skipped --note "NO_PATROL set"
elif P 'succeeded?' "$FULL_DIR" baselines && [ -f "$FULL_DIR/baselines/baselines.json" ]; then say "baselines already scored (skipping)"
else
  P stage "$FULL_DIR" baselines start
  say "baselines: loop and ground-station rule on this code"
  if env FSP_TWO_SENSOR=1 FSP_SLEW=1 "$PY" "$SRC/fsp_patrol/baselines.py" --out "$FULL_DIR/baselines" --seeds "${BASELINE_SEEDS:-8}" --rovers "${ROVERS:-3}" --sensors "${SENSORS:-camera,radar,lidar,mics}" > >(tee -a "$FULL_DIR/baselines.log") 2>&1; then
    P stage "$FULL_DIR" baselines done --note "$(hub_note baselines "$FULL_DIR/baselines/baselines.json")"
  else
    P stage "$FULL_DIR" baselines failed --note "baseline rescore failed; see baselines.log"
    exit 1
  fi
fi

# ---- 3b. held-out race. Sines is not FSP_SITE and is not trained. The finished policy races the loop
#      on the fielded body and on the walker, same seeds. No policy.pt means the race does not train.
HELDOUT="${FSP_HELDOUT_SITE:-$HOME/fsp-private/sines-heldout}"
if [ -n "${NO_PATROL:-}" ]; then P stage "$FULL_DIR" heldout skipped --note "NO_PATROL set"
elif P 'succeeded?' "$FULL_DIR" heldout && [ -f "$FULL_DIR/heldout/race.json" ]; then say "held-out race already scored (skipping)"
elif [ ! -d "$HELDOUT" ] || [ ! -f "$HELDOUT/config.json" ]; then
  if [ -n "${FSP_HELDOUT_SITE:-}" ] || [ -d "$HOME/fsp-private" ]; then
    say "held-out site is missing; the race is not skipped"
    P stage "$FULL_DIR" heldout failed --note "Held-out site is missing. The race was not skipped."
    exit 1
  fi
  P stage "$FULL_DIR" heldout skipped --note "No held-out site on this machine."
elif [ "$PATROL_FAIL" != "0" ] || [ ! -f "$POUT/policy.pt" ]; then P stage "$FULL_DIR" heldout failed --note "no completed patrol policy; the held-out race does not train"
else
  if [ -f "$FULL_DIR/seeds/seeds.json" ] && python3 -c 'import json,sys; sys.exit(0 if json.load(open(sys.argv[1])).get("heldout") else 1)' "$FULL_DIR/seeds/seeds.json"; then
    say "training-seed comparison already scored"
  elif env FSP_BODY=1 FSP_TWO_SENSOR=1 FSP_SLEW=1 ROLL_WORKERS=1 "$PY" "$SRC/fsp_patrol/seeds.py" --patrol-out "$POUT" --expected-seeds "$TRAIN_SEEDS" --out "$FULL_DIR/seeds" --site "$HELDOUT" --seeds "${SEED_RACE_SEEDS:-4}" --rovers "${ROVERS:-3}" --sensors "${SENSORS:-camera,radar,lidar,mics}" > >(tee -a "$FULL_DIR/seeds.log") 2>&1; then
    say "training seeds raced on the held-out site: $(hub_note seeds "$FULL_DIR/seeds/seeds.json")"
  else
    P stage "$FULL_DIR" heldout failed --note "training-seed comparison failed"
    exit 1
  fi
  P stage "$FULL_DIR" heldout start
  say "held-out race: fielded body, camera, and walker against the loop and the mixed-strategy patrol (no training)"
  RACE=(env FSP_BODY=1 FSP_WORLDS=1 FSP_TWO_SENSOR=1 FSP_SLEW=1 "$PY" "$SRC/fsp_patrol/race_heldout.py" --site "$HELDOUT" --policy "$POUT/policy.pt" --out "$FULL_DIR/heldout" --seeds "${HELDOUT_SEEDS:-12}" --rovers "${ROVERS:-3}" --kit "${SENSORS:-camera,radar,lidar,mics}" --detector-eval "$DET/eval.json" --worlds "${WORLDS:-48}" --redteam --red-seeds "${RED_SEEDS:-40}")
  [ -n "${FSP_FIELD:-}" ] && [ -f "${FSP_FIELD}" ] && RACE+=(--field "$FSP_FIELD")
  [ -n "${FSP_SITE:-}" ] && [ -d "${FSP_SITE}" ] && RACE+=(--train-site "$FSP_SITE")
  [ ${#AEV[@]} -gt 0 ] && RACE+=(--audio-eval "$AOUT/eval.json")
  if "${RACE[@]}" > >(tee -a "$FULL_DIR/heldout.log") 2>&1; then P stage "$FULL_DIR" heldout done --note "$(hub_note race "$FULL_DIR/heldout/race.json")"
  else P stage "$FULL_DIR" heldout failed --note "held-out race failed; see heldout.log. Nothing was trained on that site."; fi
fi

# Worlds and the red team are scored inside that race. They do not train.
P link "$FULL_DIR" heldout_out "$FULL_DIR/heldout"
if [ -f "$FULL_DIR/heldout/worlds.json" ]; then P stage "$FULL_DIR" worlds done --note "$(hub_note worlds "$FULL_DIR/heldout/worlds.json")"
elif [ -n "${NO_PATROL:-}" ]; then P stage "$FULL_DIR" worlds skipped --note "NO_PATROL set"
else P stage "$FULL_DIR" worlds skipped --note "no worlds.json; the held-out race did not finish that sample"; fi
if [ -f "$FULL_DIR/heldout/redteam.json" ]; then P stage "$FULL_DIR" redteam done --note "$(hub_note redteam "$FULL_DIR/heldout/redteam.json")"
elif [ -n "${NO_PATROL:-}" ]; then P stage "$FULL_DIR" redteam skipped --note "NO_PATROL set"
else P stage "$FULL_DIR" redteam skipped --note "no redteam.json; the held-out race did not finish that sample"; fi

# Copies of the checkpoint, fine-tuned on the held-out site. policy.pt stays the pre-curve weights.
if [ -n "${NO_PATROL:-}" ]; then P stage "$FULL_DIR" competence skipped --note "NO_PATROL set"
elif [ "$PATROL_FAIL" != "0" ] || [ ! -f "$POUT/policy.pt" ]; then
  P stage "$FULL_DIR" competence failed --note "no completed patrol policy; the competence curve does not train a checkpoint"
  exit 1
elif [ ! -d "$HELDOUT" ] || [ ! -f "$HELDOUT/config.json" ]; then
  if [ -n "${FSP_HELDOUT_SITE:-}" ] || [ -d "$HOME/fsp-private" ]; then
    P stage "$FULL_DIR" competence failed --note "held-out site is missing; the competence curve was not skipped"
    exit 1
  fi
  P stage "$FULL_DIR" competence skipped --note "No held-out site on this machine."
elif P 'succeeded?' "$FULL_DIR" competence && [ -f "$FULL_DIR/competence/competence.json" ]; then say "competence curve already scored (skipping)"
else
  P stage "$FULL_DIR" competence start
  say "competence curve: budgets ${COMPETENCE_BUDGETS:-0,10,50,200}"
  if env FSP_BODY=1 FSP_TWO_SENSOR=1 FSP_SLEW=1 ROLL_WORKERS=1 "$PY" "$SRC/fsp_patrol/competence.py" --policy "$POUT/policy.pt" --site "$HELDOUT" --out "$FULL_DIR/competence" --budgets "${COMPETENCE_BUDGETS:-0,10,50,200}" --seeds "${COMPETENCE_SEEDS:-8}" --rovers "${ROVERS:-3}" --sensors "${SENSORS:-camera,radar,lidar,mics}" > >(tee -a "$FULL_DIR/competence.log") 2>&1; then
    P stage "$FULL_DIR" competence done --note "$(hub_note competence "$FULL_DIR/competence/competence.json")"
  else
    P stage "$FULL_DIR" competence failed --note "competence curve failed; see competence.log"
    exit 1
  fi
fi

# Joint hardware sample. The one-at-a-time sweep still drives the rule. This one drives the learned policy.
if [ -n "${NO_PATROL:-}" ]; then P stage "$FULL_DIR" designs skipped --note "NO_PATROL set"
elif [ ! -f "$POUT/policy.pt" ]; then P stage "$FULL_DIR" designs skipped --note "no policy.pt"
elif P 'succeeded?' "$FULL_DIR" designs && [ -f "$FULL_DIR/designs/pareto.json" ]; then say "design sample already scored (skipping)"
else
  P stage "$FULL_DIR" designs start
  say "design sample: ${PARETO_DESIGNS:-48} joint bodies, learned policy"
  if env FSP_BODY=1 FSP_TWO_SENSOR=1 FSP_SLEW=1 "$PY" "$SRC/fsp_patrol/pareto.py" --policy "$POUT/policy.pt" --designs "${PARETO_DESIGNS:-48}" --sites "${PARETO_SITES:-8}" --out "$FULL_DIR/designs" --detector-eval "$DET/eval.json" > >(tee -a "$FULL_DIR/designs.log") 2>&1; then
    P link "$FULL_DIR" designs_out "$FULL_DIR/designs"
    P stage "$FULL_DIR" designs done --note "$(hub_note designs "$FULL_DIR/designs/pareto.json")"
  else P stage "$FULL_DIR" designs failed --note "design sample failed; see designs.log"; fi
fi
[ -d "$FULL_DIR/designs" ] && P link "$FULL_DIR" designs_out "$FULL_DIR/designs"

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
POST_RC=0
if [ -n "${HJ_URL:-}" ] && [ -n "${HJ_RUNNER_TOKEN:-}" ]; then
  "$PY" "$GYM/post_run.py" "$DET" --name "$NAME" --model-id "$MODEL_ID" --dataset-id "$DATASET_ID" || POST_RC=$?
fi
if ! P scorecard "$FULL_DIR" --runs "$HOME/fsp-runs"; then
  P stage "$FULL_DIR" posted failed --note "Scorecard generation failed; retry to rebuild."
  exit 2
fi
if [ "$POST_RC" != 0 ]; then
  P stage "$FULL_DIR" posted failed --note "Detector post command failed. Local scorecard preserved; retry the pipeline."
  exit 2
fi
P stage "$FULL_DIR" posted done --note "Scorecard complete; not field qualification."
say "done. scorecard: $FULL_DIR/scorecard.json · learnings: $FULL_DIR/learnings.md · ledger: $(dirname "$FULL_DIR")/LEARNINGS.md"
RID="$(P show "$FULL_DIR" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("run_id") or "")')"
[ -n "${HJ_URL:-}" ] && [ -n "$RID" ] && echo "  on the hub: $HJ_URL/hub/#/run/$RID"
if ! P finished? "$FULL_DIR"; then
  say "one or more stages failed; inspect the scorecard and stage logs before retrying"
  exit 2
fi
exit 0
