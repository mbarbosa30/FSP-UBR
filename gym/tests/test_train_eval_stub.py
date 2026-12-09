"""train_detector.py and eval_detector.py end to end with a stub rfdetr and a local fake hub: SIM posts as before,
FIELD never posts a frame, runs are private, artefacts are hashed and signed."""
import base64, json, os, subprocess, sys, threading
from http.server import BaseHTTPRequestHandler, HTTPServer
import numpy as np
import pytest
from PIL import Image

GYM = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
STUB = os.path.join(os.path.dirname(os.path.abspath(__file__)), "stub_rfdetr")


@pytest.fixture
def hub():
    got = []

    class H(BaseHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def _ok(self, body=b"{}"):
            self.send_response(200); self.send_header("content-type", "application/json"); self.end_headers(); self.wfile.write(body)

        def do_POST(self):
            got.append(json.loads(self.rfile.read(int(self.headers["content-length"])))); self._ok()

        def do_GET(self):
            self.send_response(404); self.end_headers()
    srv = HTTPServer(("127.0.0.1", 0), H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{srv.server_port}", got
    srv.shutdown()


def coco_set(root, n=6):
    for s in ("train", "valid", "test"):
        d = root / s; d.mkdir(parents=True)
        ims, anns = [], []
        for i in range(n):
            fn = f"{s}_{i}.jpg"; Image.fromarray(np.full((64, 96, 3), 20 * i, np.uint8)).save(d / fn)
            ims.append({"id": i + 1, "file_name": fn, "width": 96, "height": 64})
            anns.append({"id": i + 1, "image_id": i + 1, "category_id": 0, "bbox": [10, 10, 30, 30], "area": 900, "iscrowd": 0})
        json.dump({"images": ims, "annotations": anns, "categories": [{"id": 0, "name": "person"}, {"id": 1, "name": "vehicle"}]}, open(d / "_annotations.coco.json", "w"))
    return root


def run(script, *args, env):
    r = subprocess.run([sys.executable, os.path.join(GYM, script), *map(str, args)], capture_output=True, text=True, env=env)
    assert r.returncode == 0, r.stdout[-3000:] + r.stderr[-3000:]
    return r.stdout


def env_for(data, url):
    return dict(os.environ, PYTHONPATH=STUB, HJ_URL=url, HJ_RUNNER_TOKEN="t", HJ_CURRENT_RUN_FILE=str(data / ".cur"))


def test_sim_train_and_eval_post_and_sign(tmp_path, hub, fsp_home):
    url, got = hub
    import sign; sign.keygen(str(fsp_home / "signing.key"))
    data = coco_set(tmp_path / "coco"); out = tmp_path / "run"; env = env_for(data, url)
    run("train_detector.py", "--data", data, "--out", out, "--epochs", "3", "--name", "t", "--public", env=env)
    cfg = json.load(open(out / "config.json"))
    assert cfg["experiment"]["schema"] == "fsp.training-experiment/0.2"
    assert "environment" in cfg["experiment"] and "machine" in cfg["environment"]
    assert "model_config" in cfg["architecture"]
    assert cfg["training"]["optimizer_settings_verified"] is False
    assert "not exposed by the wrapper" in cfg["training"]["optimizer"]
    summ = json.load(open(out / "summary.json"))
    assert "environment" in summ and "machine" in summ["environment"]
    assert summ["label"] == "SIM" and summ["attestation"]["signed"] and summ["attestation"]["step"] == "train"
    start = next(b for b in got if b["kind"] == "run_start"); assert start["run"]["visibility"] == "public"
    end = next(b for b in got if b["kind"] == "run_end"); assert end["summary"]["attestation"]["manifest_sha256"] == summ["attestation"]["manifest_sha256"]
    got.clear()
    run("eval_detector.py", "--data", data, "--ckpt", out, "--size", "small", "--run-id", summ["run_id"], "--replay", "3", env=env)
    blobs = [b["blob"] for b in got if b["kind"] == "blob"]
    assert any(b["ctype"] == "image/jpeg" for b in blobs)   # SIM replay frames still go out
    ev = next(json.loads(base64.b64decode(b["b64"])) for b in blobs if b["key"].startswith("evals/"))
    assert ev["label"] == "SIM" and ev["attestation"]["signed"] and "map50" in ev
    assert ev["latency_p50_ms"] is not None and ev["latency_p95_ms"] is not None
    assert ev["inference"]["batch_size"] == 1 and "hardware_id" in ev["inference"]
    op = ev["operating_points"]; assert op["label"] == "SIM" and op["budgets_fp_per_1k_frames"] == [1, 5, 10]
    pc = ev["pr_curve"]; assert pc["label"] == "SIM" and pc["by_class"] and all(len(v) <= 41 and all(0 <= r <= 1 and 0 <= p <= 1 for r, p, _ in v) for v in pc["by_class"].values())
    assert all(set(v) == {"1", "5", "10"} for v in op["by_class"].values())
    import provenance
    ok, lines = provenance.verify_dir(str(out)); assert ok, lines
    got.clear(); summ.pop("run_id"); json.dump(summ, open(out / "summary.json", "w"))   # the POST_RUN backfill path, unchanged for SIM
    run("post_run.py", out, env=env)
    st = next(b for b in got if b["kind"] == "run_start"); assert st["run"]["visibility"] == "public" and st["run"]["config"]["label"] == "SIM"
    evb = [json.loads(base64.b64decode(b["blob"]["b64"])) for b in got if b["kind"] == "blob" and b["blob"]["key"].startswith("evals/")]
    assert evb and evb[0]["attestation"]["signed"]


def test_field_train_needs_permission_and_stays_private(tmp_path, hub):
    url, got = hub
    data = coco_set(tmp_path / "coco"); env = env_for(data, url)
    json.dump({"source": "FIELD", "label": "FIELD", "permission": {"owner": None, "consent": None, "retention": None}}, open(data / "dataset_card.json", "w"))
    r = subprocess.run([sys.executable, os.path.join(GYM, "train_detector.py"), "--data", str(data), "--out", str(tmp_path / "r"), "--epochs", "1", "--public"], capture_output=True, text=True, env=env)
    assert r.returncode != 0 and "permission.owner" in (r.stdout + r.stderr) and not got
    json.dump({"source": "FIELD", "label": "FIELD", "permission": {"owner": "site", "consent": "notice", "retention": "30 days"}}, open(data / "dataset_card.json", "w"))
    run("train_detector.py", "--data", data, "--out", tmp_path / "r", "--epochs", "2", "--public", env=env)
    start = next(b for b in got if b["kind"] == "run_start")
    assert start["run"]["visibility"] == "private" and start["run"]["config"]["label"] == "FIELD"
    assert json.load(open(tmp_path / "r" / "summary.json"))["label"] == "FIELD"
    # backfill of the same folder under a new id: still private, no dataset card, no frames
    got.clear(); summ = json.load(open(tmp_path / "r" / "summary.json")); summ.pop("run_id"); json.dump(summ, open(tmp_path / "r" / "summary.json", "w"))
    run("post_run.py", tmp_path / "r", env=env)
    st = [b for b in got if b["kind"] == "run_start"]
    assert st and st[0]["run"]["visibility"] == "private" and st[0]["run"]["config"]["label"] == "FIELD"
    assert not [b for b in got if b["kind"] == "item" and b["item"]["type"] == "dataset"]
    assert not [b for b in got if b["kind"] == "blob" and b["blob"]["ctype"] != "application/json"]
    assert next(b for b in got if b["kind"] == "run_end")["summary"]["attestation"]["step"] == "train"


def test_field_eval_posts_nothing_by_default_and_never_frames(tmp_path, hub):
    url, got = hub
    data = coco_set(tmp_path / "coco"); env = env_for(data, url)
    json.dump({"source": "FIELD", "label": "FIELD", "permission": {}}, open(data / "dataset_card.json", "w"))
    ck = tmp_path / "ck"; ck.mkdir(); (ck / "checkpoint_best_total.pth").write_bytes(b"w")
    out = run("eval_detector.py", "--data", data, "--ckpt", ck, "--size", "small", "--run-id", "run-x", "--replay", "5", env=env)
    assert not got and "FIELD" in out
    ev = json.load(open(ck / "eval.json")); assert ev["label"] == "FIELD" and ev["source"] == "field"
    run("eval_detector.py", "--data", data, "--ckpt", ck, "--size", "small", "--run-id", "run-x", "--replay", "5", "--post-field", env=env)
    assert got and all(b["kind"] == "blob" and b["blob"]["ctype"] == "application/json" and b["blob"]["key"].startswith("evals/run-x/") for b in got)
    body = json.loads(base64.b64decode(got[0]["blob"]["b64"])); assert body["label"] == "FIELD"


def test_sim_epoch_filmstrip_sample(tmp_path, hub):
    """One fixed SIM validation frame: its jpg is posted once, the run config names samples_key, and index.json carries the
    checkpoint's boxes in hj.replay/0.1 format (scored in a CPU child). SAMPLES=0 turns it off."""
    url, got = hub
    data = coco_set(tmp_path / "coco"); env = env_for(data, url)
    preds = tmp_path / "p.json"; json.dump({"0": [[0, [10, 10, 40, 40], 0.9], [1, [60, 40, 90, 60], 0.8]]}, open(preds, "w"))
    env.update(STUB_PREDS=str(preds), SAMPLE_EVERY="2")
    run("train_detector.py", "--data", data, "--epochs", 4, "--out", tmp_path / "run", "--name", "t", env=env)
    start = next(b for b in got if b.get("kind") == "run_start"); rid = start["run"]["id"]
    assert start["run"]["config"]["samples_key"] == f"samples/{rid}/index.json"
    blobs = {b["blob"]["key"]: b["blob"] for b in got if b.get("kind") == "blob"}
    assert blobs[f"samples/{rid}/f.jpg"]["ctype"] == "image/jpeg"
    idx = json.loads(base64.b64decode(blobs[f"samples/{rid}/index.json"]["b64"]))
    assert idx["schema"] == "hj.replay/0.1" and idx["label"] == "SIM" and idx["frames"][-1]["epoch"] == 3
    f = idx["frames"][-1]
    assert f["key"] == f"samples/{rid}/f.jpg" and (f["w"], f["h"]) == (96, 64)
    assert f["gt"][0][0] == "person" and f["gt"][0][6] is True and f["false_alarms"] == 1
    assert [p[0] for p in f["pred"]] == ["person", "vehicle"] and f["pred"][0][6] is True and f["pred"][1][6] is False
    got.clear(); env["SAMPLES"] = "0"
    run("train_detector.py", "--data", data, "--epochs", 2, "--out", tmp_path / "run2", "--name", "t", env=env)
    assert "samples_key" not in next(b for b in got if b.get("kind") == "run_start")["run"]["config"]
    assert not any(b.get("kind") == "blob" and b["blob"]["key"].startswith("samples/") for b in got)
