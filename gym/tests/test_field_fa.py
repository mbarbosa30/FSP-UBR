"""FIELD false alarms without labels (gym/field_fa.py), persistence alerts and Poisson intervals (gym/rates.py), and the
SIM operating points (detscore.operating_points). No model needed: the counting is pure, the end-to-end run uses compare.py's
dummy backend."""
import json, os, subprocess, sys
import numpy as np
import pytest
from PIL import Image

GYM = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
import rates, detscore, field_fa


def test_poisson_ci_matches_chi2():
    st = pytest.importorskip("scipy.stats")
    for x in (0, 1, 3, 17, 250):
        lo, hi = rates.poisson_mean_ci(x)
        assert lo == pytest.approx(st.chi2.ppf(0.025, 2 * x) / 2 if x else 0.0, abs=1e-6)
        assert hi == pytest.approx(st.chi2.ppf(0.975, 2 * x + 2) / 2, rel=1e-6)
    assert rates.poisson_ci(2, 0.5)[0] == 4.0 and rates.poisson_ci(1, 0) == (None, None, None)


def test_alerts_k_of_n():
    assert rates.alerts([0, 1, 1, 1, 0, 0, 0, 0]) == [(1, 3)]
    assert rates.alerts([1, 0, 1, 0, 1, 0, 0, 0, 0, 0, 1]) == [(0, 4)]          # 3 of 5, not consecutive
    assert rates.alerts([1, 1, 0, 0, 0, 1, 1]) == []                            # never 3 inside 5
    assert rates.alerts([1] * 50) == [(0, 49)]                                  # one long event is one alert
    assert rates.alerts([1, 1, 1, 0, 0, 0, 0, 0, 1, 1, 1]) == [(0, 2), (8, 10)]


def test_operating_points_against_brute_force():
    rng = np.random.default_rng(0)
    tps = [(float(s), bool(rng.random() < s)) for s in rng.random(300)]
    n_gt = sum(ok for _, ok in tps) + 20
    neg = [float(s) * 0.8 for s in rng.random(400)]
    op = detscore.operating_points(tps, n_gt, neg, 2000, ci=lambda k, n: (0, 1))
    prev = -1
    for b in ("1", "5", "10"):
        r = op[b]
        assert r["fp"] <= r["allowed_fp"] == int(int(b) * 2000 / 1000)
        assert r["fp"] == sum(1 for s in neg if s >= r["threshold"])
        assert r["recall"] >= prev; prev = r["recall"]                         # a bigger budget never lowers recall
        assert r["tp"] == sum(1 for s, ok in tps if ok and s >= r["threshold"])
    assert detscore.operating_points([], 0, [], 0)["1"]["recall"] is None


def make_ingest(root, n=40, fps=10.0):
    alld = root / "all"; alld.mkdir(parents=True)
    rows = []
    for i in range(n):
        fn = f"clip-a_{i:06d}.jpg"; Image.fromarray(np.full((120, 200, 3), (i * 5) % 255, np.uint8)).save(alld / fn)
        rows.append({"file": fn, "clip": "clip-a", "frame_index": i, "t_ns": None, "width": 200, "height": 120, "label": "FIELD", "source": "field"})
    (alld / "_manifest.jsonl").write_text("".join(json.dumps(r) + "\n" for r in rows))
    card = {"source": "FIELD", "label": "FIELD", "name": "t", "provenance": {"sources": [{"clip": "clip-a", "kind": "video", "fps": fps, "frames_seen": n}],
            "sampling": {"fps": 0, "min_motion": 0}}, "permission": {"owner": None}}
    (root / "dataset_card.json").write_text(json.dumps(card))
    return root


def test_count_marks_absent_classes_as_false_alarms(tmp_path):
    frames, clips, *_ = field_fa.load_footage(str(make_ingest(tmp_path / "d", n=20, fps=10.0)))
    assert clips["clip-a"]["seconds"] == 2.0
    dets = {f["file"]: [] for f in frames}
    for i in (3, 4, 5, 12):   # one alert (3, 4, 5) and a lone frame
        dets[frames[i]["file"]] = [("fence_damage", [10, 10, 50, 50], 0.9)]
    dets[frames[8]["file"]] = [("person", [0, 0, 20, 60], 0.2)]   # under threshold
    cls, al, hours = field_fa.count(frames, dets, clips, ["person", "fence_damage"], lambda c: 0.35, {"fence_damage"})
    fd = cls["fence_damage"]
    assert fd["alerts"] == 1 and fd["frames_with_detection"] == 4 and fd["false_alarms"]["alerts_per_hour"] == pytest.approx(1 / hours, rel=1e-3)
    assert cls["person"]["detections"] == 0 and "false_alarms" not in cls["person"]
    assert al[0]["peak_file"] == frames[3]["file"]


def test_end_to_end_dummy_model_writes_json_review_and_signed_manifest(tmp_path, fsp_home):
    import sign; sign.keygen(str(fsp_home / "signing.key"))
    data = make_ingest(tmp_path / "ing", n=60)
    out = tmp_path / "fa"
    r = subprocess.run([sys.executable, os.path.join(GYM, "field_fa.py"), "--data", str(data), "--model", "d=dummy:classmaps/ours-7.yaml",
                        "--absent", "fence_damage,anomaly", "--k", "1", "--n", "1", "--out", str(out)], capture_output=True, text=True, env=dict(os.environ))
    assert r.returncode == 0, r.stdout[-2000:] + r.stderr[-2000:]
    res = json.load(open(out / "field_fa.json"))
    assert res["label"] == "FIELD" and res["tag"] == "unlabelled, false alarms only"
    assert res["manifest_sha256"] == res["test_set_sha256"] and len(res["manifest_sha256"]) == 64
    m = res["models"][0]
    assert set(m["classes"]["fence_damage"]["false_alarms"]) >= {"alerts_per_hour", "alerts_per_hour_ci95"}
    assert "false_alarms" not in m["classes"]["person"]
    assert (out / "fsp-manifest-field-fa.json.sig").exists()
    import provenance
    ok, lines = provenance.verify_dir(str(out)); assert ok, lines
    if m["review_crops"]:
        assert (out / "review" / "d" / "contact_sheet.jpg").exists()


def test_post_run_field_fa_is_private_and_sends_no_images(tmp_path, fsp_home):
    import threading, base64
    from http.server import BaseHTTPRequestHandler, HTTPServer
    got = []

    class H(BaseHTTPRequestHandler):
        def log_message(self, *a): pass
        def do_POST(self):
            got.append(json.loads(self.rfile.read(int(self.headers["content-length"])))); self.send_response(200); self.end_headers(); self.wfile.write(b"{}")
        def do_GET(self):
            self.send_response(404); self.end_headers()
    srv = HTTPServer(("127.0.0.1", 0), H); threading.Thread(target=srv.serve_forever, daemon=True).start()
    data = make_ingest(tmp_path / "ing", n=30); out = tmp_path / "fa"
    env = dict(os.environ, HJ_URL=f"http://127.0.0.1:{srv.server_port}", HJ_RUNNER_TOKEN="t")
    subprocess.run([sys.executable, os.path.join(GYM, "field_fa.py"), "--data", str(data), "--model", "d=dummy:classmaps/ours-7.yaml", "--absent", "anomaly", "--out", str(out)], check=True, capture_output=True, env=env)
    r = subprocess.run([sys.executable, os.path.join(GYM, "post_run.py"), str(out), "--field-fa"], capture_output=True, text=True, env=env)
    srv.shutdown()
    assert r.returncode == 0, r.stdout + r.stderr
    start = next(b for b in got if b["kind"] == "run_start")
    assert start["run"]["visibility"] == "private" and start["run"]["config"]["label"] == "FIELD"
    blobs = [b["blob"] for b in got if b["kind"] == "blob"]
    assert blobs and all(b["ctype"] == "application/json" for b in blobs)
    ev = json.loads(base64.b64decode(blobs[0]["b64"]))
    assert ev["tag"] == "unlabelled, false alarms only" and blobs[0]["key"].split("/")[-1].startswith(ev["test_set_sha256"][:12])
    assert "alerts" not in ev["models"][0] and '"crop"' not in json.dumps(ev) and '.jpg' not in json.dumps(ev)   # no per-alert file names or crops leave
    end = next(b for b in got if b["kind"] == "run_end"); assert end["summary"]["attestation"]["manifest_sha256"]
