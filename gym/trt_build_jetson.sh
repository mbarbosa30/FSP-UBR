#!/bin/bash
# Build a TensorRT FP16 engine from the v6 candidate's ONNX, ON A BENCH JETSON.
#
# READ FIRST
#   * Run this only on an idle bench Jetson that the Jetson owner has cleared for it. NEVER on the pilot rover or any robot in service.
#     Nothing in the FSP gym runs it for you; a person starts it by hand, after agreeing the time with the people testing on that unit.
#   * A TensorRT engine only runs on the TensorRT version and GPU that built it. Build it on the same JetPack/TensorRT as the deployed
#     model's unit. Which JetPack and TensorRT that is: UNKNOWN to us (open question), so this script prints them and builds nothing
#     if they are missing.
#   * The input is model-640.onnx from the DGX run. Check its SHA-256 against the signed manifest first:
#       python3 gym/sign.py verify-dir <run folder>        (on the DGX)   and   sha256sum model-640.onnx   (here)
#
#   bash trt_build_jetson.sh /path/to/model-640.onnx [out dir]
set -euo pipefail
ONNX="${1:?usage: trt_build_jetson.sh model-640.onnx [outdir]}"; OUT="${2:-$(dirname "$ONNX")/engine}"
[ -f "$ONNX" ] || { echo "no such file: $ONNX"; exit 1; }
echo "== this unit (copy these lines into the report) =="
cat /etc/nv_tegra_release 2>/dev/null || echo "not a Jetson: /etc/nv_tegra_release missing"
dpkg -l 2>/dev/null | awk '/tensorrt|nvidia-jetpack/{print $2, $3}' | head
command -v trtexec >/dev/null 2>&1 || TRTEXEC=/usr/src/tensorrt/bin/trtexec; TRTEXEC="${TRTEXEC:-trtexec}"
[ -x "$(command -v "$TRTEXEC" || echo "$TRTEXEC")" ] || { echo "trtexec not found (JetPack ships it in /usr/src/tensorrt/bin): nothing built"; exit 1; }
[ -n "${CONFIRM_BENCH_UNIT:-}" ] || { echo "Set CONFIRM_BENCH_UNIT=1 to confirm this is an idle bench unit and not a robot in service. Nothing built."; exit 1; }
tegrastats --interval 1000 --logfile /tmp/trt-build-tegrastats.log >/dev/null 2>&1 & TS=$!
mkdir -p "$OUT"
# FP16 only. No INT8 (needs a calibration set and a parity check on real frames). 640x640 is baked into the ONNX.
"$TRTEXEC" --onnx="$ONNX" --saveEngine="$OUT/model-640.fp16.engine" --fp16 --memPoolSize=workspace:2048MiB --avgRuns=100 --warmUp=500 --duration=10 2>&1 | tee "$OUT/trtexec.log" | tail -n 40
kill $TS 2>/dev/null || true
sha256sum "$ONNX" "$OUT/model-640.fp16.engine" | tee "$OUT/sha256.txt"
echo "engine: $OUT/model-640.fp16.engine  (latency lines above are JETSON numbers for THIS unit only; label them FIELD-HW, bench, not the DGX)"
echo "Next: check the engine's detections against the ONNX on the same frames (gym/native scorer) before anyone considers shadow mode."
