#!/bin/sh
# Rebuild the downloadable gym bundle served at /get/fsp-gym.tar.gz (run after changing gym/ or runner/),
# then pin its SHA-256 inside web/get/gym.sh so the GPU machine refuses any other bundle.
set -e
cd "$(dirname "$0")/.."
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
tar --sort=name --mtime='2026-01-01 00:00Z' --owner=0 --group=0 --numeric-owner --exclude='__pycache__' --exclude='runs' --exclude='gym/classmaps/local' --exclude='gym/compare-out' --exclude='gym/camera_profiles.local.json' --exclude='.pytest_cache' -cf "$TMP/gym.tar" gym fsp_patrol fsp_audio simulator/dist runner/hj.py runner/hj_agent.py runner/jobs.example.json fieldkit/audio_analyze.py fieldkit/audio_record.py edge/__init__.py edge/common.py edge/detectors.py edge/preflight.py web/paired-replay docs/paired-replay.md
gzip -n -c "$TMP/gym.tar" > "$TMP/gym.tar.gz"
mv "$TMP/gym.tar.gz" web/get/fsp-gym.tar.gz
SUM=$(sha256sum web/get/fsp-gym.tar.gz | cut -d' ' -f1)
sed -i "s/^GYM_SHA256=\"[0-9a-f]*\"/GYM_SHA256=\"$SUM\"/" web/get/gym.sh
echo "$SUM  fsp-gym.tar.gz" > web/get/fsp-gym.tar.gz.sha256
echo "bundle $SUM"
