#!/bin/bash
# Builds web/get/fsp-rover.tar.gz from fieldkit/rover and pins its sha256 in web/get/rover.sh.
set -euo pipefail; cd "$(dirname "$0")/.."
T=$(mktemp -d); cp -r fieldkit/rover "$T/rover"; mkdir -p "$T/rover/edge"; cp edge/*.py edge/config.example.yaml "$T/rover/edge/"   # the shadow sidecar travels inside
tar --sort=name --mtime='2026-01-01' --owner=0 --group=0 --numeric-owner --exclude='__pycache__' -C "$T" -czf web/get/fsp-rover.tar.gz rover; rm -rf "$T"
S=$(sha256sum web/get/fsp-rover.tar.gz | cut -d' ' -f1); sed -i "s/^ROVER_SHA256=.*/ROVER_SHA256=\"$S\"/" web/get/rover.sh; echo "rover bundle $S"
