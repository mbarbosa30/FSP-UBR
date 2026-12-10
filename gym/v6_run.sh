#!/bin/bash
# v6 candidate: one detector-only run on the DGX. RF-DETR small at 640x640, 10 classes, trained on
#   synthetic frames (with the v6 extras) + a COCO 2017 rehearsal slice, scored on held-out synthetic scenes and a COCO val slice,
#   exported to ONNX with a parity gate, signed. No patrol, no audio, no navigation: nothing here can die on them.
#
#   bash gym/v6_run.sh                 # resumes where it stopped (each stage leaves a marker in $V6_DIR)
#   NEW=1 bash gym/v6_run.sh           # starts over in a new folder
#   SKIP=render,data bash ...          # skip stages by name: render data train eval export report
#
# Knobs (all optional): V6_DIR=~/fsp-v6  SEEDS=1-100  SITES=port,energy,forest,airbase,lab  PROFILES=ugv-a:2,ugv-b:2,sweep:3
#   SHARE=0.4 (COCO fraction of train images, ASSUMED)  EPOCHS=auto  MAX_MIN=240 (training wall-clock cap)  SEC_PER_IMG=0.044 (DGX, 640, from the cams run)
#   COCO_IMAGES=<local COCO 2017 folder with train2017/ val2017/>  COCO_ANNOTATIONS=<folder with instances_*2017.json>  NEED_GB=40
#   V6_NATIVE_DATA=<labelled native clips, 10-class COCO folder>  V6_V5_EVAL=<eval.json of the deployed model on the same frames>
# The hub is NOT used unless V6_HUB=1 (then HJ_URL and HJ_RUNNER_TOKEN must already be exported): this run's data and scores stay on this machine.
set -euo pipefail
umask 077
GYM="$(cd "$(dirname "$0")" && pwd)"; SRC="$(cd "$GYM/.." && pwd)"
V6="${V6_DIR:-$HOME/fsp-v6}"
PY="${V6_PY:-$HOME/fsp-gym/bin/python}"
say() { printf '\n\033[1m[v6] %s\033[0m\n' "$*"; }
[ -n "${V6_HUB:-}" ] || unset HJ_URL HJ_RUNNER_TOKEN
export PYTHONWARNINGS="${PYTHONWARNINGS:-ignore::FutureWarning}"
export FSP_CONFIDENTIAL=1   # keeps train/eval from posting frames or public cards even if a hub is set

# The run must not depend on the terminal: it restarts itself in its own session, writes everything to $V6/run.log, and this window only
# follows the log (closing it or pressing Ctrl-C leaves the run going). FOREGROUND=1 keeps it in this window.
if [ -z "${V6_DETACHED:-}" ]; then
  if [ -n "${NEW:-}" ] && [ -d "$V6" ]; then mv "$V6" "$V6-old-$(date +%Y%m%d-%H%M)"; say "started fresh; the earlier folder was set aside"; fi
  mkdir -p "$V6/stages"
  if [ -z "${FOREGROUND:-}" ]; then
    LOGF="$V6/run.log"; : >> "$LOGF"
    BG="$( (V6_DETACHED=1 NEW= setsid nohup bash "$0" "$@" >> "$LOGF" 2>&1 < /dev/null & echo $!) )"
    say "running in the background as pid $BG: safe to close this window or press Ctrl-C"
    say "follow it again any time with: tail -f $LOGF"
    tail -n 40 -f --pid="$BG" "$LOGF"
    if [ -f "$V6/outcome.json" ]; then
      python3 -c 'import json,sys; outcome=json.load(open(sys.argv[1])); sys.exit(outcome["exit_code"] if outcome["pid"] == int(sys.argv[2]) else 1)' "$V6/outcome.json" "$BG"
      exit $?
    fi
    say "runner exited without a terminal outcome; inspect $LOGF"
    exit 1
  fi
  exec > >(tee -a "$V6/run.log") 2>&1
fi
trap '' HUP
exec 9>"$V6/.lock"; flock -n 9 || { say "another v6 run holds $V6/.lock on this machine: not starting a second one"; exit 1; }
record_outcome() {
  local status=$?
  printf '{"schema":"fsp.v6-outcome/1","pid":%s,"exit_code":%s,"ended_at":"%s"}\n' "$$" "$status" "$(date -u +%FT%TZ)" > "$V6/.outcome-$$"
  mv -f "$V6/.outcome-$$" "$V6/outcome.json"
}
trap record_outcome EXIT
trap 'exit 143' TERM
trap 'exit 130' INT
done_() { [ -f "$V6/stages/$1.done" ]; }
skip_() { case ",${SKIP:-}," in *",$1,"*) return 0;; esac; return 1; }
mark_() { date -u +%FT%TZ > "$V6/stages/$1.done"; }

# ---- preflight: GPU, python env, disk, class list. Fails before spending hours.
[ -x "$PY" ] || { [ -n "${TORCH_ENV:-}" ] && sh "$GYM/setup.sh"; }
[ -x "$PY" ] || { say "no $PY: run the usual gym.sh setup once, or set V6_PY to a python with torch, rfdetr, playwright"; exit 1; }
[ -n "${FSP_SKIP_CUDA_CHECK:-}" ] || "$PY" -c 'import torch; assert torch.cuda.is_available(), "CUDA is not available"; print("[v6] torch", torch.__version__, "CUDA ok")'
[ -n "${FSP_SKIP_CUDA_CHECK:-}" ] || nvidia-smi --query-gpu=name,memory.total,memory.free --format=csv,noheader
FREE_GB=$(df -Pk "$V6" | awk 'NR==2{print int($4/1048576)}')
[ "$FREE_GB" -ge "${NEED_GB:-40}" ] || { say "only $FREE_GB GB free where $V6 lives; this run needs about ${NEED_GB:-40} GB (ESTIMATE). Free space or set V6_DIR elsewhere"; exit 1; }
"$PY" -c "import sys; sys.path.insert(0, '$GYM'); import v6_classes; print('[v6] classes:', ', '.join(v6_classes.CLASSES))"
"$PY" -c "import rfdetr" 2>/dev/null || "$PY" -m pip install -q "rfdetr[train,loggers]"
"$PY" -c "import onnx, onnxruntime" 2>/dev/null || "$PY" -m pip install -q "rfdetr[onnx]" onnx onnxsim onnxruntime || { say "ONNX dependencies unavailable; stop before training"; exit 1; }

# ---- signing: a key made before the first artefact, so train, eval and export are all signed (the private key never leaves this machine)
if [ ! -f "$HOME/.fsp/signing.key" ]; then
  "$PY" "$GYM/sign.py" keygen >/dev/null && say "made this machine's signing key; public key id (safe to share):" && "$PY" "$GYM/sign.py" pubkey
fi

CAP="$V6/captures"; WORK="$V6/work"; RUN="$V6/run"; DATA="$WORK/data"; CV="$WORK/coco-val"

# ---- 1. render synthetic captures with the v6 extras, from the simulator in this bundle (not from the website)
if skip_ render || done_ render; then say "render: skipped or already done"; else
  say "render: ${SITES:-port,energy,forest,airbase,lab}, seeds ${SEEDS:-1-100}, extras on (person lying, suitcase, handbag, kinds in boxes.json)"
  [ -f "$SRC/simulator/dist/main.js" ] || { say "this bundle has no simulator/dist: cannot render the v6 extras"; exit 1; }
  PORT="${SIM_PORT:-8765}"
  "$PY" -m http.server "$PORT" --bind 127.0.0.1 --directory "$SRC/simulator/dist" >/dev/null 2>&1 & SIMPID=$!
  trap 'kill $SIMPID 2>/dev/null || true' EXIT
  sleep 2
  "$PY" -c "import playwright" 2>/dev/null || "$PY" -m pip install -q playwright
  "$PY" -m playwright install chromium || { say "could not install the headless browser; render the captures elsewhere (gym/README.md) into $CAP and rerun with SKIP=render"; exit 1; }
  mkdir -p "$CAP"; OKGL=""
  for gl in ${GL:-egl vulkan swiftshader}; do
    if "$PY" "$GYM/make_dataset.py" --url "http://127.0.0.1:$PORT/" --out "$CAP" --sites "${SITES:-port,energy,forest,airbase,lab}" --seeds "${SEEDS:-1-100}" --frames "${FRAMES:-8}" \
         --workers "${WORKERS:-4}" --gl "$gl" --no-pairs --profiles "${PROFILES:-ugv-a:2,ugv-b:2,sweep:3}" --v6-extras --dataset-id v6/synth; then OKGL=1; break; fi
    echo "[v6] rendering with $gl failed; trying the next backend"
  done
  [ -n "$OKGL" ] || { say "no graphics backend rendered"; exit 1; }
  kill $SIMPID 2>/dev/null || true; trap - EXIT
  N=$(ls "$CAP"/*.zip 2>/dev/null | wc -l | tr -d ' '); [ "$N" -ge 100 ] || { say "only $N captures: not enough to train on"; exit 1; }
  mark_ render
fi

# ---- 2. dataset: 10-class synthetic + COCO rehearsal, decontaminated, strict audit
if skip_ data || done_ data; then say "data: skipped or already done"; else
  say "data: 10 classes, COCO share ${SHARE:-0.4}"
  "$PY" "$GYM/v6_data.py" build --synth "$CAP" --work "$WORK" --share "${SHARE:-0.4}" ${COCO_IMAGES:+--coco-images "$COCO_IMAGES"} ${COCO_ANNOTATIONS:+--coco-annotations "$COCO_ANNOTATIONS"}
  mark_ data
fi
[ -f "$DATA/v6_data_report.json" ] || { say "no dataset at $DATA: run the data stage"; exit 1; }
"$PY" - "$DATA/v6_data_report.json" <<'PYEOF'
import json
import sys
with open(sys.argv[1]) as file:
    report = json.load(file)
missing = report["classes_without_synthetic_test_boxes"]
if missing:
    sys.exit("[v6] frozen SIM test needs labelled examples for: " + ", ".join(missing))
PYEOF

# ---- 3. train: RF-DETR small from the public pretrained weights (the class head changes from 7 to 10, so nothing is fine-tuned from an older run)
if skip_ train || done_ train; then say "train: skipped or already done"; else
  EPOCHS="${EPOCHS:-auto}"
  if [ "$EPOCHS" = "auto" ]; then
    EPOCHS=$("$PY" - "$DATA" "${MAX_MIN:-240}" "${SEC_PER_IMG:-0.044}" <<'PYEOF'
import json, sys
n = len(json.load(open(sys.argv[1] + "/train/_annotations.coco.json"))["images"])
cap, spi = float(sys.argv[2]), float(sys.argv[3])
print(max(8, min(40, int(cap * 0.95 / (n * spi / 60)))))
PYEOF
)
    say "EPOCHS=auto: $EPOCHS epochs fit the ${MAX_MIN:-240} min cap at ${SEC_PER_IMG:-0.044} s per train image"
  fi
  say "train: small, 640x640, $EPOCHS epochs"
  "$PY" "$GYM/train_detector.py" --data "$DATA" --name "v6 candidate" --size small --resolution 640 --epochs "$EPOCHS" --batch "${BATCH:-8}" --accum "${ACCUM:-2}" \
        --out "$RUN" --model-id v6-candidate --dataset-id v6/synth-coco --seed "${SEED:-42}" --max-minutes "${MAX_MIN:-240}"
  mark_ train
fi

# ---- 4. eval: SIM (held-out synthetic scenes) and REAL-PUBLIC (COCO val2017 slice), local only
if skip_ eval || done_ eval; then say "eval: skipped or already done"; else
  say "eval SIM: held-out synthetic scenes"
  "$PY" "$GYM/eval_detector.py" --data "$DATA" --split test --ckpt "$RUN" --size small --model-id v6-candidate --no-publish --replay 0 --out "$RUN"
  say "eval REAL-PUBLIC: COCO val2017 slice"
  CORRUPT= "$PY" "$GYM/eval_detector.py" --data "$CV" --split test --ckpt "$RUN" --size small --model-id v6-candidate --no-publish --replay 0 --out "$RUN/eval-cocoval"
  mark_ eval
fi

# ---- 5. export: ONNX at 640 + parity gate on the full SIM test set; a TensorRT engine here only if TensorRT is installed (it is NOT the robot's engine)
if skip_ export || done_ export; then say "export: skipped or already done"; else
  if "$PY" "$GYM/export_detector.py" --run "$RUN" --data "$DATA" --size small --sizes 640 &&
     "$PY" "$GYM/parity.py" --run "$RUN" --data "$DATA" --res 640 --limit 0 --require-backend onnx --classmap "$GYM/classmaps/det10.yaml"; then
    mark_ export
  else
    rm -f "$V6/stages/export.done"
    say "export gate closed; writing diagnostics without marking this stage complete"
    EXPORT_FAILED=1
  fi
fi

# ---- 6. report and one signed release manifest. Exit code 2 when a required gate fails; the report is written either way.
RC=${EXPORT_FAILED:+2}
RC=${RC:-0}
"$PY" "$GYM/v6_gates.py" report --run "$RUN" --data "$DATA" --coco-val "$CV" ${V6_NATIVE_DATA:+--native-data "$V6_NATIVE_DATA"} ${V6_V5_EVAL:+--v5-eval "$V6_V5_EVAL"} || RC=$?
"$PY" - "$GYM" "$RUN" "$DATA" <<'PYEOF'
import glob, os, sys
sys.path.insert(0, sys.argv[1]); import provenance
run, data = sys.argv[2], sys.argv[3]
prods = [p for p in [os.path.join(run, "v6_report.json"), os.path.join(run, "v6_report.md"), os.path.join(run, "eval.json"), os.path.join(run, "eval-cocoval", "eval.json"),
         os.path.join(run, "export", "parity.json"), *glob.glob(os.path.join(run, "export", "model-640.onnx"))] if os.path.isfile(p)]
mats = [{"path": os.path.basename(p), "sha256": provenance.sha256_file(p), "bytes": os.path.getsize(p)} for p in
        [os.path.join(data, "dataset_card.json"), os.path.join(data, "v6_data_report.json"), os.path.join(data, "_dataset_audit.json")] if os.path.isfile(p)]
att = provenance.attest(run, "v6-release-candidate", prods, mats, label="SIM")
print("[v6] release-candidate manifest", att["manifest_sha256"][:16], "signed" if att.get("signed") else "NOT signed (no key)")
PYEOF
"$PY" "$GYM/v6_gates.py" verify-release --run "$RUN" || RC=2
say "done (exit $RC). report: $RUN/v6_report.md . ONNX: $RUN/export/model-640.onnx . Next: build the engine on an IDLE BENCH Jetson only (gym/trt_build_jetson.sh), never the pilot rover."
exit $RC
