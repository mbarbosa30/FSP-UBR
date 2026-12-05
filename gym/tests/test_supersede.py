"""A paste on a newer bundle over an unfinished full run: the old run is archived and marked cancelled on the hub with a
pointer to the new run (and its still-running detector run too); the new run records the bundle it started with."""
import json, os, re, subprocess, sys, threading
from http.server import BaseHTTPRequestHandler, HTTPServer
import pytest
GYM = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


@pytest.fixture
def hub():
    got, runs = [], {}

    class H(BaseHTTPRequestHandler):
        def log_message(self, *a): pass
        def do_POST(self):
            b = json.loads(self.rfile.read(int(self.headers["content-length"]))); got.append(b)
            if b["kind"] == "run_start":
                runs[b["run"]["id"]] = {"id": b["run"]["id"], "status": "running"}
            elif b["kind"] == "run_end" and b["run_id"] in runs:
                runs[b["run_id"]]["status"] = b["status"]
            self.send_response(200); self.end_headers(); self.wfile.write(b"{}")
        def do_GET(self):
            m = re.match(r"^/api/runs/([\w-]+)$", self.path)
            if m and m.group(1) in runs:
                self.send_response(200); self.end_headers(); self.wfile.write(json.dumps({"run": runs[m.group(1)]}).encode()); return
            self.send_response(404); self.end_headers()
    srv = HTTPServer(("127.0.0.1", 0), H); threading.Thread(target=srv.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{srv.server_port}", got, runs
    srv.shutdown()


def test_supersede_marks_the_old_run_and_its_detector_cancelled(tmp_path, hub):
    url, got, runs = hub
    env = dict(os.environ, HJ_URL=url, HJ_RUNNER_TOKEN="t", HJ_CURRENT_RUN_FILE=str(tmp_path / ".cur"))
    P = lambda *a, **kw: subprocess.run([sys.executable, os.path.join(GYM, "pipeline.py"), *map(str, a)], capture_output=True, text=True, env={**env, **kw})
    old, new = tmp_path / "old", tmp_path / "new"
    assert P("init", old).returncode == 0   # an old bundle recorded no sha
    assert P("bundle", old).stdout.strip() == ""
    runs["run-det-old"] = {"id": "run-det-old", "status": "running"}
    assert P("link", old, "detector_run", "run-det-old").returncode == 0
    old_id = json.load(open(old / "pipeline.json"))["run_id"]
    assert P("recipe", old).stdout.strip() == ""   # v1 recorded no recipe: a v2 paste starts a new run
    assert P("init", new, "--name", "FSP full run v2 2026-12-06", GYM_SHA256="ab" * 32, FULL_RECIPE="fsp-full-v2").returncode == 0
    assert P("recipe", new).stdout.strip() == "fsp-full-v2"
    st = json.load(open(new / "pipeline.json")); assert st["bundle_sha256"] == "ab" * 32 and st["run_id"] != old_id
    assert P("bundle", new).stdout.strip() == "ab" * 32
    r = P("supersede", new, old); assert r.returncode == 0, r.stderr
    ends = {b["run_id"]: b for b in got if b["kind"] == "run_end" and b["status"] == "cancelled"}
    assert ends[old_id]["summary"]["superseded_by"] == st["run_id"] and "run-det-old" in ends
    assert json.load(open(new / "pipeline.json"))["supersedes"] == old_id
    last = [b for b in got if b["kind"] == "run_end" and b["run_id"] == st["run_id"]][-1]
    assert last["status"] == "running" and last["summary"]["supersedes"] == old_id and last["summary"]["bundle_sha256"] == "ab" * 32


def test_posted_with_a_failed_stage_is_not_finished(tmp_path):
    """v1 on the DGX: patrol was killed, the last stage still posted; that run must resume or be archived, not 'finished'."""
    sys.path.insert(0, GYM); import pipeline
    d = tmp_path / "r"; os.makedirs(d)
    st = {"stages": {"train": {"status": "done"}, "patrol": {"status": "failed"}, "field_fa": {"status": "skipped"}, "posted": {"status": "done"}}, "links": {}}
    json.dump(st, open(d / "pipeline.json", "w"))
    assert not pipeline.is_finished(str(d))
    st["stages"]["patrol"]["status"] = "done"; json.dump(st, open(d / "pipeline.json", "w"))
    assert pipeline.is_finished(str(d))
    st["stages"]["audio"] = {"status": "running"}; json.dump(st, open(d / "pipeline.json", "w"))
    assert not pipeline.is_finished(str(d))
