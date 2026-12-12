#!/bin/bash
# Not the capture path. The robot records with its own software. This script refuses to install unless CONFIRM_SIDECAR=1, and that flag is only for an idle bench that is not a robot in service.
set -euo pipefail
if [ "${CONFIRM_SIDECAR:-}" != "1" ]; then
  echo "Refusing to install. Capture stays in the robot's own software. Copy a closed session to the DGX with rsync."
  echo "A model pack is ONNX. The robot's software builds and loads the engine. This repo does not run a second process on the rover."
  exit 1
fi
ROVER_SHA256="fc32af85eccdd6dd85c3133c828d97d8bc30e506538e89c869c01bb6d110b21e"
BASE="${FSP_BASE:-https://fsp-ubr.marco-149.workers.dev}"; T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
curl -fsSL "$BASE/get/fsp-rover.tar.gz?v=${ROVER_SHA256:0:8}" -o "$T/r.tgz"
echo "$ROVER_SHA256  $T/r.tgz" | sha256sum -c --quiet || { echo "bundle hash does not match: not installing"; exit 1; }
tar -xzf "$T/r.tgz" -C "$T" && bash "$T/rover/install.sh"
