"""Shell tests for the NATIVE mode of web/get/gym.sh: the real script in a temp HOME with a stubbed curl, an offline
data root (NATIVE_ROOT) and, for the end-to-end tests, the real gym/native package on synthetic fixtures (native/tests/synth.py)."""
import hashlib
import os
import shutil
import subprocess
import sys
import tarfile
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
GYM_SH = ROOT / "web" / "get" / "gym.sh"
sys.path.insert(0, str(ROOT / "gym" / "native" / "tests"))
sys.path.insert(0, str(ROOT / "gym"))
import synth  # noqa: E402

IS_ROOT = hasattr(os, "geteuid") and os.geteuid() == 0
DATE = "2026-12-10"

CURL = """#!/bin/bash
echo "curl $*" >> "$STUB_LOG"
out=""; prev=""
for a in "$@"; do [ "$prev" = "-o" ] && out="$a"; prev="$a"; done
[ -n "$out" ] && cp "$STUB_BUNDLE" "$out"
exit 0
"""
STUB_PY = """#!/bin/bash
echo "$0 $*" >> "$STUB_LOG"
echo "env HJ_URL=[$HJ_URL] HJ_RUNNER_TOKEN=[$HJ_RUNNER_TOKEN] cwd=$(pwd)" >> "$STUB_LOG"
case "$1" in -c) exit 0;; esac
if [ "$1" = "-m" ] && [ "$2" = "native" ]; then
  out=""; prev=""
  for a in "$@"; do [ "$prev" = "--out" ] && out="$a"; prev="$a"; done
  [ -n "$STUB_MAKE_REPLAY" ] && { mkdir -p "$out/replay"; echo "<html>" > "$out/replay/replay-boot-1.html"; }
  exit "${STUB_RC:-0}"
fi
exit 0
""".replace("${", chr(36) + "{")


def tree(p):
    return sorted((str(f.relative_to(p)), hashlib.sha256(f.read_bytes()).hexdigest()) for f in Path(p).rglob("*") if f.is_file())


class Box:
    def __init__(self, tmp, real=False):
        self.tmp, self.real = tmp, real
        self.home = tmp / "home"; self.home.mkdir()
        self.root = tmp / "s01-native"; self.root.mkdir()
        self.bin = tmp / "bin"; self.bin.mkdir()
        (self.bin / "curl").write_text(CURL); (self.bin / "curl").chmod(0o755)
        if not real:
            (self.bin / "python3").write_text(STUB_PY); (self.bin / "python3").chmod(0o755)
        pkg = tmp / "pkg"
        (pkg / "gym").mkdir(parents=True); (pkg / "fsp_patrol").mkdir()
        (pkg / "fsp_patrol" / "__init__.py").write_text("")
        if real:
            shutil.copytree(ROOT / "gym" / "native", pkg / "gym" / "native", ignore=shutil.ignore_patterns("__pycache__", "tests", "*.pyc"))
        else:
            (pkg / "gym" / "native").mkdir(); (pkg / "gym" / "native" / "__init__.py").write_text("")
        self.bundle = tmp / "bundle.tar.gz"
        with tarfile.open(self.bundle, "w:gz") as t:
            for d in ("gym", "fsp_patrol"):
                t.add(pkg / d, arcname=d)
        self.sha = hashlib.sha256(self.bundle.read_bytes()).hexdigest()
        self.script = tmp / "gym.sh"
        self.set_sha(self.sha)
        self.log = tmp / "calls.log"; self.log.write_text("")

    def set_sha(self, sha):
        self.script.write_text("\n".join('GYM_SHA256="%s"' % sha if l.startswith("GYM_SHA256=") else l for l in GYM_SH.read_text().splitlines()) + "\n")

    def day(self, name=DATE, synthetic=False):
        d = self.root / name
        if synthetic:
            synth.make_day(str(d), with_video=False)
        else:
            d.mkdir(parents=True); (d / "status.jsonl").write_text("{}\n")
        return d

    def env(self, **extra):
        path = "%s:%s:/usr/bin:/bin" % (self.bin, os.path.dirname(sys.executable)) if self.real else "%s:/usr/bin:/bin" % self.bin
        e = {"PATH": path, "HOME": str(self.home), "USER": "tester", "NATIVE_ROOT": str(self.root), "BUNDLE_URL": "http://stub/fsp-gym.tar.gz",
             "STUB_LOG": str(self.log), "STUB_BUNDLE": str(self.bundle), "NATIVE": DATE}
        e.update(extra)
        return {k: v for k, v in e.items() if v is not None}

    def run(self, **extra):
        return subprocess.run(["bash", str(self.script)], env=self.env(**extra), capture_output=True, text=True, timeout=180, stdin=subprocess.DEVNULL)

    def calls(self):
        return self.log.read_text()


@pytest.fixture
def box(tmp_path):
    return Box(tmp_path)


@pytest.fixture
def real(tmp_path):
    return Box(tmp_path, real=True)


def test_missing_date_folder_says_data_not_rsynced_yet_and_downloads_nothing(box):
    r = box.run()
    assert r.returncode == 1 and "data not rsynced yet" in r.stdout and str(box.root / DATE) in r.stdout
    assert "curl" not in box.calls() and not (box.home / "fsp-native").exists() and not (box.home / "fsp-native-src").exists()


def test_empty_date_folder_is_also_not_rsynced_yet(box):
    (box.root / DATE).mkdir()
    r = box.run()
    assert r.returncode == 1 and "data not rsynced yet" in r.stdout and "is empty" in r.stdout and "curl" not in box.calls()


@pytest.mark.skipif(IS_ROOT, reason="root can read anything")
def test_unreadable_input_names_the_permission_to_ask_for(box):
    d = box.day(); d.chmod(0)
    try:
        r = box.run()
    finally:
        d.chmod(0o755)
    assert r.returncode == 1 and "cannot read" in r.stdout and "read access" in r.stdout and "curl" not in box.calls()


@pytest.mark.skipif(IS_ROOT, reason="root can write anywhere")
def test_unwritable_output_fails_clearly_before_the_download(box):
    box.day()
    ro = box.tmp / "ro"; ro.mkdir(); ro.chmod(0o555)
    try:
        r = box.run(OUT=str(ro / "out"))
    finally:
        ro.chmod(0o755)
    assert r.returncode == 1 and "cannot write to" in r.stdout and "OUT=" in r.stdout and "curl" not in box.calls()


def test_output_inside_the_input_is_refused(box):
    d = box.day()
    r = box.run(OUT=str(d / "out"))
    assert r.returncode == 1 and "must not be inside the input" in r.stdout and not (d / "out").exists()


@pytest.mark.parametrize("bad", ["../x", "a b", "2026-12-10;ls", "x/y", ".."])
def test_odd_date_names_are_refused(box, bad):
    r = box.run(NATIVE=bad)
    assert r.returncode == 1 and "NATIVE must be" in r.stdout and "curl" not in box.calls()


def test_stubbed_run_uses_one_download_no_hub_and_the_right_command(box):
    d = box.day()
    before = tree(d)
    box.home.joinpath(".fsp").mkdir()
    box.home.joinpath(".fsp", "hub.env").write_text("HJ_URL=https://hub.example.test\nHJ_RUNNER_TOKEN=tok_SECRET\n")
    r = box.run(HJ_URL="https://hub.example.test", HJ_RUNNER_TOKEN="tok_SECRET", STUB_MAKE_REPLAY="1")
    assert r.returncode == 0, r.stdout + r.stderr
    calls = box.calls()
    assert calls.count("curl ") == 1 and "stub/fsp-gym.tar.gz" in calls
    assert "NOT set" not in r.stdout and "tok_SECRET" not in r.stdout + r.stderr + calls
    out = box.home / "fsp-native" / DATE
    assert "-m native ingest %s --out %s --replay --sim-dir %s" % (d, out, box.home / "fsp-native-src" / "fsp_patrol") in calls
    assert "env HJ_URL=[] HJ_RUNNER_TOKEN=[]" in calls and "cwd=%s" % (box.home / "fsp-native-src" / "gym") in calls
    assert not (box.home / "fsp-gym-src").exists() and tree(d) == before


def test_view_command_is_a_private_tunnel_or_scp(box):
    box.day()
    r = box.run(STUB_MAKE_REPLAY="1")
    out = box.home / "fsp-native" / DATE
    assert r.returncode == 0
    assert "replay-boot-1.html" in r.stdout
    assert "ssh -L 8765:127.0.0.1:8765 tester@" in r.stdout and "python3 -m http.server 8765 --bind 127.0.0.1" in r.stdout and "cd %s &&" % out in r.stdout
    assert "http://127.0.0.1:8765/replay/" in r.stdout and "scp -r tester@" in r.stdout
    assert "0.0.0.0" not in r.stdout
    assert "treat them like the raw data" in r.stdout


def test_full_path_and_out_override_and_gym_python_preferred(box):
    d = box.day("2026-12-11")
    gp = box.home / "fsp-gym" / "bin" / "python"; gp.parent.mkdir(parents=True); gp.write_text(STUB_PY); gp.chmod(0o755)
    r = box.run(NATIVE=str(d) + "/", OUT=str(box.tmp / "elsewhere"), STUB_MAKE_REPLAY="1")
    assert r.returncode == 0, r.stdout
    calls = box.calls()
    assert "%s -m native ingest %s --out %s" % (gp, d, box.tmp / "elsewhere") in calls
    assert (box.tmp / "elsewhere" / "replay" / "replay-boot-1.html").exists()
    r2 = box.run(NATIVE=str(d))
    assert "writing %s" % (box.home / "fsp-native" / "2026-12-11") in r2.stdout


def test_latest_picks_the_newest_date_folder(box):
    box.day("2026-12-08"); box.day("2026-12-10"); box.day("2026-12-09")
    r = box.run(NATIVE="latest", STUB_MAKE_REPLAY="1")
    assert r.returncode == 0 and "reading %s" % (box.root / "2026-12-10") in r.stdout
    r = box.run(NATIVE="1")
    assert "reading %s" % (box.root / "2026-12-10") in r.stdout


def test_ingest_failure_is_reported_and_input_untouched(box):
    d = box.day(); before = tree(d)
    r = box.run(STUB_RC="3")
    assert r.returncode == 3 and "ingest stopped (exit 3)" in r.stdout and tree(d) == before


def test_no_odom_means_a_clear_message_instead_of_view_commands(box):
    box.day()
    r = box.run()
    assert r.returncode == 0 and "no replay page was written" in r.stdout and "ssh -L" not in r.stdout


def test_bundle_checksum_is_still_checked(box):
    box.day(); box.set_sha("0" * 64)
    r = box.run()
    assert r.returncode == 1 and "bundle checksum mismatch" in r.stdout and "-m native" not in box.calls()


def test_old_python_is_refused(box):
    box.day()
    (box.bin / "python3").write_text("#!/bin/bash\nexit 1\n"); (box.bin / "python3").chmod(0o755)
    r = box.run()
    assert r.returncode == 1 and "needs Python 3.9" in r.stdout


def test_end_to_end_on_synthetic_fixtures(real):
    d = real.day(synthetic=True)
    before = tree(d)
    r = real.run(HJ_URL="https://hub.example.test", HJ_RUNNER_TOKEN="tok_SECRET")
    assert r.returncode == 0, r.stdout[-3000:] + r.stderr[-2000:]
    out = real.home / "fsp-native" / DATE
    pages = sorted((out / "replay").glob("replay-*.html"))
    assert len(pages) == 2 and (out / "ingest_report.txt").exists() and (out / "series.json").exists()
    html = pages[0].read_text() + pages[1].read_text()
    for bad in ("http://", "https://", "fetch("):
        assert bad not in html
    assert "SYNTHETIC TEST FIXTURE" in html and "FIELD" in html and "SIM" in html
    assert "ssh -L 8765:127.0.0.1:8765" in r.stdout and "tok_SECRET" not in r.stdout + r.stderr
    assert tree(d) == before                                  # the input is read only
    assert real.calls().count("curl ") == 1                   # the bundle, nothing else
    assert not list(real.home.rglob("hub.env"))


def test_end_to_end_rerun_into_the_same_output_works(real):
    real.day(synthetic=True)
    assert real.run().returncode == 0
    r = real.run()
    assert r.returncode == 0, r.stdout[-2000:] + r.stderr[-1000:]
    assert len(list((real.home / "fsp-native" / DATE / "replay").glob("replay-*.html"))) == 2


def test_end_to_end_without_ffmpeg_still_makes_pages(real):
    real.day(synthetic=True)
    tools = real.tmp / "tools"; tools.mkdir()           # a PATH with the basics and no ffmpeg
    for name in ("bash", "sh", "ls", "sed", "sort", "tail", "head", "basename", "dirname", "cat", "mkdir", "id", "hostname", "cp", "tar", "gzip",
                 "sha256sum", "shasum", "cut", "mktemp", "rm", "date", "env", "tr", "grep", "uname", "sleep", "touch", "chmod", "python3"):
        src = shutil.which(name)
        if src and not (tools / name).exists():
            (tools / name).symlink_to(src)
    assert not (tools / "ffmpeg").exists()
    r = real.run(PATH="%s:%s" % (real.bin, tools))
    assert "ffmpeg not found" in r.stdout
    assert r.returncode == 0, r.stdout[-2000:] + r.stderr[-1000:]
    assert list((real.home / "fsp-native" / DATE / "replay").glob("replay-*.html"))


def test_field_page_and_docs_carry_the_one_line_command():
    line = "curl -fsSL https://fsp-ubr.marco-149.workers.dev/get/gym.sh | NATIVE=2026-12-10 bash"
    page = (ROOT / "web" / "field" / "index.html").read_text()
    docs = (ROOT / "docs" / "native-ingest.md").read_text()
    assert line in page and line in docs
    section = page[page.index("Replay a session on the DGX"):page.index("From pilot to next training run")]   # the page has older placeholder dashes elsewhere
    for text in (section, docs, GYM_SH.read_text()):
        assert chr(0x2014) not in text
    import re
    for banned in (r"jetson", r"class\s?maps?", r"\borin\b", r"\bthor\b", r"\bv5\b"):
        assert not re.search(banned, page, re.I), banned
