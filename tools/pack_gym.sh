#!/bin/sh
# Build from a source checkout. Set GYM_BUNDLE_DIR to a scratch directory
# to test the bundle, checksum and installer without changing web/get.
set -eu
cd "$(dirname "$0")/.."
python3 -B - "${GYM_BUNDLE_DIR:-web/get}" <<'PY'
import gzip
import hashlib
from pathlib import Path
import re
import subprocess
import sys
import tarfile
import tempfile

# Only discover versioned source at known depths. Never walk a training
# directory: even an ignored checkpoint, local map or replay can be private.
patterns = """
gym/*.py gym/*.sh gym/native/*.py gym/native/*.sh gym/native/tests/*.py
gym/tests/*.py gym/tests/*.cjs gym/tests/stub_rfdetr/rfdetr/*.py
fsp_patrol/*.py fsp_audio/*.py fsp_audio/*.sh fsp_audio/tests/*.py
simulator/dist/fonts/*.woff2 simulator/dist/vendor/*/LICENSE simulator/dist/vendor/**/*.js
""".split()
tracked = subprocess.check_output([
    "git", "ls-files", "-z", "--error-unmatch", "--", *(":(glob)" + p for p in patterns)
])
files = set(tracked.decode().split("\0")[:-1])

# Name public data, adapters and offline entry points explicitly. A missing
# dependency must fail the build, not silently produce a partial download.
files.update("""
gym/README.md gym/native/README.md gym/pilot_review.html gym/paired_replay.cjs
gym/camera_profiles.json gym/compare_profiles.json gym/compare.models.example.yaml gym/pinned_test_split.json
gym/classmaps/import_classes.py gym/classmaps/coco80-to-fsp7.yaml gym/classmaps/reference-10.template.yaml
gym/classmaps/ours-7.yaml gym/classmaps/det10.yaml gym/tests/test_patrol_seed_integrity.py
gym/wide.py gym/wide_data.py gym/wide_perception.py gym/dataset_audit.py gym/decontaminate.py gym/run_lineage.py
fsp_patrol/README.md fsp_patrol/site_eval.py fsp_patrol/site_metrics.py fsp_patrol/site_runtime.py
fsp_patrol/site_engram.py fsp_patrol/site_platform.py fsp_patrol/train_site.py
fsp_patrol/shift_eval.py fsp_patrol/shift_learner.py fsp_patrol/shift_world.py fsp_patrol/observation_clock.py
fsp_patrol/train_shift.py fsp_patrol/verify_shift.py fsp_patrol/transfer.py fsp_patrol/portable.py
fsp_patrol/test_site_metrics.py fsp_patrol/test_site_runtime.py fsp_patrol/test_site_engram.py
fsp_patrol/test_site_platform.py fsp_patrol/test_shift.py fsp_patrol/test_transfer.py
fsp_audio/site_replay.py fsp_audio/inspection_replay.py
fsp_audio/tests/test_site_replay.py fsp_audio/tests/test_inspection_replay.py
edge/__init__.py edge/common.py edge/detectors.py edge/preflight.py edge/synth.py
runner/hj.py runner/hj_agent.py runner/jobs.example.json fieldkit/audio_analyze.py fieldkit/audio_record.py
simulator/dist/index.html simulator/dist/main.js
simulator/dist/hdr/city.txt simulator/dist/hdr/night.txt simulator/dist/hdr/sunset.txt
web/paired-replay/index.html web/paired-replay/model.js web/paired-replay/replay.css web/paired-replay/viewer.js
docs/paired-replay.md docs/site-v18.md docs/site-v19.md docs/site-v20.md
docs/wide-training.md docs/inspection-replay.md docs/audio-site-replay.md
""".split())

root = Path.cwd()
dest = Path(sys.argv[1])
dest.mkdir(parents=True, exist_ok=True)
with tempfile.TemporaryDirectory(dir=dest) as work:
    bundle = Path(work) / "fsp-gym.tar.gz"
    # Fixed names, order, metadata and gzip header on macOS and Linux.
    with bundle.open("wb") as raw, gzip.GzipFile("", "wb", compresslevel=6, fileobj=raw, mtime=0) as gz, \
            tarfile.open(fileobj=gz, mode="w") as archive:
        for name in sorted(files):
            path = root / name
            if path.resolve() != path or not path.is_file():
                sys.exit(f"Expected a regular, non-symlink bundle input: {name}")
            metadata = path.stat()
            info = tarfile.TarInfo(name)
            info.size = metadata.st_size
            info.mode = 0o755 if metadata.st_mode & 0o100 else 0o644
            info.mtime = 1767225600  # 2026-01-01 00:00 UTC
            with path.open("rb") as source:
                archive.addfile(info, source)

    digest = hashlib.sha256(bundle.read_bytes()).hexdigest()
    installer, count = re.subn(rb'^GYM_SHA256="[0-9a-f]{64}"$', f'GYM_SHA256="{digest}"'.encode(),
                               Path("web/get/gym.sh").read_bytes(), flags=re.M)
    if count != 1:
        sys.exit("Expected one GYM_SHA256 pin in web/get/gym.sh")
    bundle.replace(dest / bundle.name)
    (dest / "gym.sh").write_bytes(installer)
    (dest / "fsp-gym.tar.gz.sha256").write_text(f"{digest}  {bundle.name}\n")
    print(f"bundle {digest}")
PY
