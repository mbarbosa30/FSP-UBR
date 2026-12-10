"""Shell tests for the V6=1 mode of web/get/gym.sh: opt-in only, private by default, and the other modes keep their behaviour.
The real script runs in a temp HOME with a stubbed curl and a stub bundle (gym/v6_run.sh and gym/quickstart.sh just report that they ran)."""
import hashlib
import os
import subprocess
import tarfile
import time
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
GYM_SH = ROOT / "web" / "get" / "gym.sh"

CURL = """#!/bin/bash
echo "curl $*" >> "$STUB_LOG"
out=""; prev=""
for a in "$@"; do [ "$prev" = "-o" ] && out="$a"; prev="$a"; done
[ -n "$out" ] && cp "$STUB_BUNDLE" "$out"
exit 0
"""
RUN_STUB = """#!/bin/bash
echo "RAN $(basename "$0") HJ_URL=[$HJ_URL] HJ_RUNNER_TOKEN=[$HJ_RUNNER_TOKEN] V6=[$V6]" >> "$STUB_LOG"
"""


@pytest.fixture
def box(tmp_path):
    home = tmp_path / "home"; (home / "fsp-gym" / "bin").mkdir(parents=True)
    py = home / "fsp-gym" / "bin" / "python"; py.write_text("#!/bin/bash\nexit 0\n"); py.chmod(0o755)
    (home / ".fsp").mkdir()
    (home / ".fsp" / "hub.env").write_text("HJ_URL=https://example.invalid\nHJ_RUNNER_TOKEN=saved-token-not-real\n")
    b = tmp_path / "bin"; b.mkdir(); (b / "curl").write_text(CURL); (b / "curl").chmod(0o755)
    pkg = tmp_path / "pkg" / "gym"; pkg.mkdir(parents=True)
    for n in ("v6_run.sh", "quickstart.sh"):
        (pkg / n).write_text(RUN_STUB)
    bundle = tmp_path / "bundle.tar.gz"
    with tarfile.open(bundle, "w:gz") as t:
        t.add(pkg, arcname="gym")
    sha = hashlib.sha256(bundle.read_bytes()).hexdigest()
    script = tmp_path / "gym.sh"
    script.write_text("\n".join('GYM_SHA256="%s"' % sha if l.startswith("GYM_SHA256=") else l for l in GYM_SH.read_text().splitlines()) + "\n")
    log = tmp_path / "calls.log"; log.write_text("")

    def run(**extra):
        e = {"PATH": "%s:/usr/bin:/bin" % b, "HOME": str(home), "USER": "tester", "BUNDLE_URL": "http://stub/fsp-gym.tar.gz",
             "STUB_LOG": str(log), "STUB_BUNDLE": str(bundle), "TORCH_ENV": "/nonexistent"}
        e.update(extra)
        t0 = time.time()
        r = subprocess.run(["bash", str(script)], env={k: v for k, v in e.items() if v is not None}, capture_output=True, text=True, timeout=120, stdin=subprocess.DEVNULL)
        r.elapsed = time.time() - t0
        return r
    run.log, run.script, run.bundle = log, script, bundle
    return run


def test_v6_runs_its_own_script_after_the_checksum_and_never_waits_on_the_hub(box):
    r = box(V6="1")
    out = box.log.read_text()
    assert r.returncode == 0, r.stdout + r.stderr
    assert "RAN v6_run.sh" in out and "RAN quickstart.sh" not in out
    assert "NOT set" not in r.stdout and r.elapsed < 10


def test_v6_does_not_pick_up_saved_hub_credentials(box):
    box(V6="1")
    assert "HJ_URL=[]" in box.log.read_text() and "saved-token-not-real" not in box.log.read_text()


def test_v6_refuses_a_bundle_that_does_not_match_the_pin(box):
    text = box.script.read_text().replace("GYM_SHA256=\"", "GYM_SHA256=\"0", 1)
    box.script.write_text(text)
    r = box(V6="1")
    assert r.returncode == 1 and "checksum mismatch" in r.stdout and "RAN" not in box.log.read_text()


def test_without_v6_the_default_path_is_unchanged(box):
    r = box(NO_HUB="1")
    out = box.log.read_text()
    assert r.returncode == 0, r.stdout + r.stderr
    assert "RAN quickstart.sh" in out and "RAN v6_run.sh" not in out


def test_without_v6_saved_hub_credentials_are_still_picked_up(box):
    box(NO_HUB="1")
    assert "HJ_RUNNER_TOKEN=[saved-token-not-real]" in box.log.read_text()
