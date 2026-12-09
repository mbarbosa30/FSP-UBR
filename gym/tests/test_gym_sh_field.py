"""Shell tests for the FIELD_WATCH installer path of web/get/gym.sh: run the real script in a temp HOME with stubbed
curl, python3, crontab. Covers: credential restore, separate venv, first-ingest failure, cron without network, flock."""
import hashlib
import os
import subprocess
import tarfile
import threading
import time
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
GYM_SH = ROOT / "web" / "get" / "gym.sh"
TOKEN = "tok_SECRET-123/abc"
URL = "https://hub.example.test"

CURL = """#!/bin/bash
echo "curl $*" >> "$STUB_LOG"
out=""; prev=""
for a in "$@"; do [ "$prev" = "-o" ] && out="$a"; prev="$a"; done
[ -n "$out" ] && cp "$STUB_BUNDLE" "$out"
exit 0
"""
PYTHON3 = """#!/bin/bash
echo "python3 $*" >> "$STUB_LOG"
if [ "$1" = "-m" ] && [ "$2" = "venv" ]; then
  mkdir -p "$3/bin"; cp "$STUB_VENV_PY" "$3/bin/python"; chmod +x "$3/bin/python"; exit 0
fi
exit 1
"""
VENV_PY = """#!/bin/bash
here="$(cd "$(dirname "$0")" && pwd)"
echo "venvpython $here $*" >> "$STUB_LOG"
if [ "$1" = "-m" ] && [ "$2" = "pip" ]; then touch "$here/.rosbags"; exit 0; fi
if [ "$1" = "-c" ]; then case "$2" in *rosbags*) [ -f "$here/.rosbags" ] && exit 0 || exit 1;; esac; exit 0; fi
case "$1" in *field_session.py)
  echo "ingest HJ_URL=$HJ_URL TOKEN=$HJ_RUNNER_TOKEN args=$*" >> "$STUB_INGEST_LOG"
  echo "stub ingest output token=$HJ_RUNNER_TOKEN"
  sleep "${STUB_INGEST_SLEEP:-0}"
  exit "${STUB_INGEST_RC:-0}";;
esac
exit 0
"""
CRONTAB = """#!/bin/bash
if [ "$1" = "-l" ]; then [ -f "$STUB_CRON" ] && cat "$STUB_CRON" || { echo "no crontab" >&2; exit 1; }; exit 0; fi
if [ "$1" = "-" ]; then data="$(cat)"; printf '%s\n' "$data" > "$STUB_CRON"; exit 0; fi
exit 1
"""


class Box:
    def __init__(self, tmp):
        self.tmp = tmp
        self.home = tmp / "home"; self.home.mkdir()
        self.field = tmp / "field"
        self.bin = tmp / "bin"; self.bin.mkdir()
        for name, body in (("curl", CURL), ("python3", PYTHON3), ("crontab", CRONTAB)):
            (self.bin / name).write_text(body); (self.bin / name).chmod(0o755)
        (tmp / "venv_py").write_text(VENV_PY); (tmp / "venv_py").chmod(0o755)
        bundle = tmp / "bundle.tar.gz"
        (tmp / "pkg" / "gym").mkdir(parents=True)
        (tmp / "pkg" / "gym" / "field_session.py").write_text("# stub\n")
        with tarfile.open(bundle, "w:gz") as t:
            t.add(tmp / "pkg" / "gym", arcname="gym")
        self.sha = hashlib.sha256(bundle.read_bytes()).hexdigest()
        self.bundle = bundle
        self.script = tmp / "gym.sh"
        self.set_script_sha(self.sha)
        self.log = tmp / "calls.log"; self.log.write_text("")
        self.ingest_log = tmp / "ingest.log"; self.ingest_log.write_text("")
        self.cron = tmp / "cron.txt"

    def set_script_sha(self, sha):
        lines = []
        for l in GYM_SH.read_text().splitlines():
            lines.append('GYM_SHA256="%s"' % sha if l.startswith("GYM_SHA256=") else l)
        self.script.write_text("\n".join(lines) + "\n")

    def env(self, **extra):
        e = {"PATH": "%s:/usr/bin:/bin" % self.bin, "HOME": str(self.home), "USER": "tester", "FIELD_ROOT": str(self.field),
             "FIELD_WATCH": "1", "BUNDLE_URL": "http://stub/fsp-gym.tar.gz", "STUB_LOG": str(self.log), "STUB_BUNDLE": str(self.bundle),
             "STUB_VENV_PY": str(self.tmp / "venv_py"), "STUB_INGEST_LOG": str(self.ingest_log), "STUB_CRON": str(self.cron)}
        e.update(extra)
        return e

    def run(self, **extra):
        return subprocess.run(["bash", str(self.script)], env=self.env(**extra), capture_output=True, text=True, timeout=60)

    def hub_env(self, text):
        d = self.home / ".fsp"; d.mkdir(exist_ok=True)
        (d / "hub.env").write_text(text)


@pytest.fixture
def box(tmp_path):
    return Box(tmp_path)


@pytest.mark.parametrize("text", [
    "HJ_URL=%s\nHJ_RUNNER_TOKEN=%s\n" % (URL, TOKEN),
    "export HJ_URL=%s\nexport HJ_RUNNER_TOKEN=%s\n" % (URL, TOKEN),
    "export HJ_URL='%s'\nexport HJ_RUNNER_TOKEN=\"%s\"\n" % (URL, TOKEN),
    "  export  HJ_URL=\"%s\"\r\nHJ_RUNNER_TOKEN='%s'\r\n" % (URL, TOKEN),
])
def test_a_credentials_restore_plain_export_and_quoted(box, text):
    box.hub_env(text)
    r = box.run()
    assert r.returncode == 0, r.stdout + r.stderr
    seen = box.ingest_log.read_text()
    assert "HJ_URL=%s TOKEN=%s " % (URL, TOKEN) in seen
    assert TOKEN not in r.stdout + r.stderr   # the stub prints the token; the installer must hide it
    assert "ingest" in seen


def test_a_token_is_never_echoed_when_it_comes_from_the_environment(box):
    r = box.run(HJ_URL=URL, HJ_RUNNER_TOKEN=TOKEN)
    assert r.returncode == 0
    assert TOKEN not in r.stdout + r.stderr
    assert "HJ_RUNNER_TOKEN=%s" % TOKEN in (box.home / ".fsp" / "hub.env").read_text()


def test_a_missing_hub_env_gives_a_helpful_message_and_still_installs(box):
    r = box.run()
    assert r.returncode == 0, r.stdout + r.stderr
    assert "no hub credentials found" in r.stdout and "~/.fsp/hub.env" in r.stdout


def test_b_deps_go_to_the_field_venv_never_to_fsp_gym(box):
    gym_py = box.home / "fsp-gym" / "bin" / "python"
    gym_py.parent.mkdir(parents=True)
    gym_py.write_text("#!/bin/bash\necho used >> \"$STUB_LOG\".gym\nexit 0\n"); gym_py.chmod(0o755)
    r = box.run()
    assert r.returncode == 0, r.stdout + r.stderr
    calls = box.log.read_text()
    venv = str(box.home / "fsp-field-venv" / "bin")
    assert "venvpython %s -m pip install -q rosbags" % venv in calls
    assert not Path(str(box.log) + ".gym").exists()
    assert "/fsp-gym/" not in calls
    assert (box.home / "fsp-field-venv" / "bin" / "python").exists()


def test_b_second_run_does_not_reinstall_rosbags(box):
    assert box.run().returncode == 0
    box.log.write_text("")
    assert box.run().returncode == 0
    assert "pip install" not in box.log.read_text()


def test_c_failed_first_ingest_is_loud_logged_and_fatal(box):
    r = box.run(STUB_INGEST_RC="3", HJ_URL=URL, HJ_RUNNER_TOKEN=TOKEN)
    assert r.returncode != 0
    assert "FIRST INGEST FAILED (exit 3)" in r.stdout
    assert "Ready." not in r.stdout
    assert TOKEN not in r.stdout + r.stderr and "***" in r.stdout
    assert "stub ingest output" in (box.home / "fsp-field" / "first-ingest.log").read_text()
    assert "flock -n" in box.cron.read_text()   # the 10-minute job is still installed and will retry


def test_c_no_sessions_yet_is_fine_and_summarised(box):
    r = box.run()
    assert r.returncode == 0
    assert "first ingest OK: no sessions have arrived yet" in r.stdout and "Ready." in r.stdout


def test_c_arrived_sessions_are_counted(box):
    s = box.field / "incoming" / "s1"; s.mkdir(parents=True)
    (s / "CLOSED").write_text(""); (s / "ARRIVED").write_text("")
    r = box.run()
    assert r.returncode == 0
    assert "first ingest OK: 1 arrived session(s) checked" in r.stdout


def test_d_cron_runs_the_local_script_and_never_fetches_gym_sh(box):
    box.cron.write_text("0 3 * * * echo keep-me\n*/10 * * * * curl -fsSL https://x/get/gym.sh | bash; python field_session.py --all /d\n")
    assert box.run().returncode == 0
    cron = box.cron.read_text()
    assert "keep-me" in cron and "field_session.py" not in cron
    lines = [l for l in cron.splitlines() if "tick.sh" in l]
    assert len(lines) == 1 and "curl" not in cron and "gym.sh" not in cron
    tick = (box.home / "fsp-field" / "tick.sh").read_text()
    assert "curl" not in tick and "fsp-field-src/gym/field_session.py" in tick and "fsp-field-venv" in tick
    box.log.write_text("")
    t = subprocess.run([str(box.home / "fsp-field" / "tick.sh")], env=box.env(), capture_output=True, text=True, timeout=30)
    assert t.returncode == 0
    assert "curl" not in box.log.read_text()
    assert "--all %s/incoming --post" % box.field in box.ingest_log.read_text()


def test_e_cron_ingest_is_wrapped_in_flock_and_never_overlaps(box):
    assert box.run().returncode == 0
    line = [l for l in box.cron.read_text().splitlines() if "tick.sh" in l][0]
    assert "flock -n $HOME/fsp-field/ingest.lock" in line
    box.ingest_log.write_text("")
    cmd = ["flock", "-n", str(box.home / "fsp-field" / "ingest.lock"), str(box.home / "fsp-field" / "tick.sh")]
    env = box.env(STUB_INGEST_SLEEP="2")
    results = []
    def go():
        results.append(subprocess.run(cmd, env=env, capture_output=True, text=True, timeout=30).returncode)
    threads = [threading.Thread(target=go) for _ in range(2)]
    threads[0].start(); time.sleep(0.8); threads[1].start()
    for t in threads: t.join()
    assert sorted(results) != [0, 0]                      # the second one was refused by flock
    assert len(box.ingest_log.read_text().splitlines()) == 1


def test_bundle_checksum_check_is_kept(box):
    box.set_script_sha("0" * 64)
    r = box.run()
    assert r.returncode == 1 and "bundle checksum mismatch" in r.stdout
    assert not (box.home / "fsp-field-venv").exists()
