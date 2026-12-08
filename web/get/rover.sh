#!/bin/bash
# FSP field recorder for UBR rovers: curl -fsSL https://fsp-ubr.marco-149.workers.dev/get/rover.sh | sudo bash
set -euo pipefail
ROVER_SHA256="695c15f70b98300cb12f09bfc3be0be2cbdcd7221de05ed422d73d33765fe7a6"
BASE="${FSP_BASE:-https://fsp-ubr.marco-149.workers.dev}"; T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
curl -fsSL "$BASE/get/fsp-rover.tar.gz?v=${ROVER_SHA256:0:8}" -o "$T/r.tgz"
echo "$ROVER_SHA256  $T/r.tgz" | sha256sum -c --quiet || { echo "bundle hash does not match: not installing"; exit 1; }
tar -xzf "$T/r.tgz" -C "$T" && bash "$T/rover/install.sh"
