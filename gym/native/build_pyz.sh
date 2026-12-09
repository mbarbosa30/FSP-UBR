#!/bin/sh
# Build one self-contained file from this folder: native-ingest.pyz (stdlib only, runs with any python3 >= 3.9).
#   sh gym/native/build_pyz.sh [output.pyz]
set -e
HERE="$(cd "$(dirname "$0")" && pwd)"
OUT="${1:-$PWD/native-ingest.pyz}"
STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT
mkdir "$STAGE/native"
for f in "$HERE"/*.py; do cp "$f" "$STAGE/native/"; done
python3 -m zipapp "$STAGE" -o "$OUT" -m "native.cli:main" -c
echo "built $OUT ($(wc -c < "$OUT") bytes), sha256 $(sha256sum "$OUT" | cut -d' ' -f1)"
