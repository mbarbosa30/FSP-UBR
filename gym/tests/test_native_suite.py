"""CI runs gym/tests, edge/tests and runner/tests in one pytest process. gym/native/tests has its own conftest and fixtures, so it
runs in a child process here and the CI job keeps one command."""
import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def test_native_suite_passes_in_its_own_process():
    r = subprocess.run([sys.executable, "-m", "pytest", "-q", "-x", "-p", "no:cacheprovider", "native/tests"], cwd=ROOT / "gym",
                       env={**os.environ, "PYTHONDONTWRITEBYTECODE": "1"}, capture_output=True, text=True, timeout=900)
    assert r.returncode == 0, (r.stdout + r.stderr)[-4000:]
