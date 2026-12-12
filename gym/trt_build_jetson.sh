#!/bin/bash
# Build a TensorRT FP16 engine from the v6 candidate's ONNX.
#
# READ FIRST
#   * This is not how the rover gets the model. robot-brain builds the engine on the Orin Nano and loads it.
#     Nothing from this repository runs on the rover. There is no sidecar.
#   * The known board is an Orin Nano 8 GB on JetPack 7.2, ROS 2 Jazzy. The incumbent engine is
#     models/rfdetr_s640_10class_v5_fp16.plan. The navigation stack and the latency budget are still open.
#   * A TensorRT engine only runs on the TensorRT version and GPU that built it. This script prints the unit it is on
#     and builds nothing unless that unit is an idle bench the owner has cleared, never a robot in service.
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
echo "Next: hand model-640.onnx and the parity set to robot-brain. robot-brain builds and loads the engine. This script does not."
