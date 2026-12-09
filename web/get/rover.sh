#!/bin/bash
# FSP field recorder for UBR rovers: curl -fsSL https://fsp-ubr.marco-149.workers.dev/get/rover.sh | sudo bash
set -euo pipefail
ROVER_SHA256="9dca3dcc21f4e617bd09112b8bb6d9c6cc44a2e4e1140c1211e796096be1c509"
BASE="${FSP_BASE:-https://fsp-ubr.marco-149.workers.dev}"; T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
curl -fsSL "$BASE/get/fsp-rover.tar.gz?v=${ROVER_SHA256:0:8}" -o "$T/r.tgz"
echo "$ROVER_SHA256  $T/r.tgz" | sha256sum -c --quiet || { echo "bundle hash does not match: not installing"; exit 1; }
tar -xzf "$T/r.tgz" -C "$T" && bash "$T/rover/install.sh"
