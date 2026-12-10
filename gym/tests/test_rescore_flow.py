"""Re-score and re-post: the old score is kept and marked superseded, never overwritten; the hub's headline moves to the new one.
Also: pick_init chooses the better start, repeat factor sampling only touches train."""
import base64, json, os, subprocess, sys, threading
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import urlparse, parse_qs
import numpy as np
import pytest
from PIL import Image

GYM = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SHA = "d45f1db4e8e6c138" + "0" * 48


class FakeHub:
    def __init__(self):
        self.blobs, self.items, self.runs, self.posts, self.n = {}, {}, {}, [], 0
        hub = self

        class H(BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def _send(self, obj, code=200):
                b = json.dumps(obj).encode(); self.send_response(code); self.send_header("content-type", "application/json"); self.end_headers(); self.wfile.write(b)

            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers["content-length"]))); hub.posts.append(body); hub.n += 1
                if body["kind"] == "blob":
                    hub.blobs[body["blob"]["key"]] = (json.loads(base64.b64decode(body["blob"]["b64"])), hub.n)
                if body["kind"] == "item":
                    hub.items[(body["item"]["type"], body["item"]["id"])] = body["item"]
                self._send({"ok": True})

            def do_GET(self):
                u = urlparse(self.path); q = parse_qs(u.query)
                if u.path == "/api/evals":
                    run = (q.get("run") or [None])[0]
                    out = [{"key": k, "posted": n, "run_id": k.split("/")[1], "eval": e} for k, (e, n) in sorted(hub.blobs.items(), key=lambda kv: kv[1][1]) if k.startswith("evals/") and (not run or k.split("/")[1] == run)]
                    return self._send({"evals": out})
                if u.path.startswith("/api/runs/"):
                    r = hub.runs.get(u.path.rsplit("/", 1)[1]); return self._send({"run": r}) if r else self._send({}, 404)
                if u.path.startswith("/api/items/"):
                    _, _, _, t, i = u.path.split("/", 4); it = hub.items.get((t, i)); return self._send({"item": it}) if it else self._send({}, 404)
                self._send({}, 404)
        self.srv = HTTPServer(("127.0.0.1", 0), H); self.url = f"http://127.0.0.1:{self.srv.server_port}"
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()


def ev(map50, version=None, role=None, for_run=None):
    e = {"label": "SIM", "source": "synthetic", "map50": map50, "images": 512, "test_set_sha256": SHA, "ap50": {"person": map50}, "resolution": 640}
    if version:
        e["scorer"] = {"version": version}
    if role:
        e["role"], e["for_run"] = role, for_run
    return e


def test_rescore_marks_old_superseded_and_posts_new(tmp_path, fsp_home):
    hub = FakeHub()
    parent = tmp_path / "runs" / "20261203-2310-det-b-synth-long"; parent.mkdir(parents=True)
    run = tmp_path / "runs" / "20261204-1712-det-b-cams-640"; run.mkdir()
    (run / "config.json").write_text(json.dumps({"name": "det-B cams 640", "model_id": "hj/patrol-det-b-cams", "dataset_id": "fsp/x", "size": "small", "resolution": 640,
                                                 "init": str(parent / "checkpoint_best_total.pth"), "parent_run": "run-par", "data": str(tmp_path / "coco")}))
    (run / "summary.json").write_text(json.dumps({"run_id": "run-new", "ok": True, "epochs_done": 15}))
    (run / "eval.json").write_text(json.dumps(ev(0.9071)))
    for sub, e in (("fixed-eval", ev(0.9012, version=3)), (f"fixed-baseline-{parent.name}", ev(0.8539, version=3))):
        (run / sub).mkdir(); (run / sub / "eval.json").write_text(json.dumps(e))
    # what the hub holds from the first posting
    hub.runs["run-new"] = {"id": "run-new", "status": "done", "ended": "2026-12-04T18:05:00.000Z", "summary": {"test_map50": 0.9071, "best_epoch": 14}, "series": {}}
    hub.blobs[f"evals/run-new/{SHA[:12]}.json"] = (dict(ev(0.9071), role="final"), 1)
    hub.blobs[f"evals/run-par/{SHA[:12]}.json"] = (dict(ev(0.8539), role="baseline", for_run="run-new"), 2)
    hub.items[("model", "hj/patrol-det-b-cams")] = {"type": "model", "id": "hj/patrol-det-b-cams", "name": "x", "card": {"eval": {"run_id": "run-new", "map50": 0.9071}}}
    env = dict(os.environ, HJ_URL=hub.url, HJ_RUNNER_TOKEN="t", HOME=str(tmp_path / "home"))
    r = subprocess.run([sys.executable, os.path.join(GYM, "post_run.py"), str(run), "--rescore"], capture_output=True, text=True, env=env)
    assert r.returncode == 0, r.stdout + r.stderr
    old, n_old = hub.blobs[f"evals/run-new/{SHA[:12]}.json"]
    assert old["map50"] == 0.9071 and old["superseded_by"]["map50"] == 0.9012 and old["superseded_by"]["key"].endswith("-s2.json")   # kept, marked, not overwritten
    new, n_new = hub.blobs[f"evals/run-new/{SHA[:12]}-s2.json"]
    assert new["map50"] == 0.9012 and new["role"] == "final" and new["scorer"]["version"] == 3 and new["supersedes"][0]["map50"] == 0.9071
    assert n_new > n_old                                                       # the new one is the newest, so the hub's headline uses it
    b_old, _ = hub.blobs[f"evals/run-par/{SHA[:12]}.json"]; b_new, _ = hub.blobs[f"evals/run-par/{SHA[:12]}-s2.json"]
    assert b_old["superseded_by"] and b_new["role"] == "baseline" and b_new["for_run"] == "run-new" and b_new["map50"] == 0.8539
    card = hub.items[("model", "hj/patrol-det-b-cams")]["card"]["eval"]
    assert card["map50"] == 0.9012 and card["previous"]["map50"] == 0.9071 and card["scorer_version"] == 3
    end = [p for p in hub.posts if p["kind"] == "run_end"][-1]
    assert end["summary"]["test_map50"] == 0.9012 and end["summary"]["test_map50_superseded"]["value"] == 0.9071 and end["summary"]["best_epoch"] == 14
    assert end["summary"]["delta_vs_parent_map50"] == pytest.approx(0.0473, abs=1e-4)
    # again: nothing new is superseded, the same keys are rewritten
    r = subprocess.run([sys.executable, os.path.join(GYM, "post_run.py"), str(run), "--rescore"], capture_output=True, text=True, env=env)
    assert r.returncode == 0, r.stdout + r.stderr
    assert hub.blobs[f"evals/run-new/{SHA[:12]}-s2.json"][0]["supersedes"] == []


def test_rescore_refuses_an_eval_from_the_old_scorer(tmp_path):
    hub = FakeHub()
    run = tmp_path / "20261204-1712-det-b-cams-640"; (run / "fixed-eval").mkdir(parents=True)
    (run / "config.json").write_text(json.dumps({"model_id": "m", "size": "small"})); (run / "summary.json").write_text(json.dumps({"run_id": "run-new"}))
    (run / "fixed-eval" / "eval.json").write_text(json.dumps(ev(0.9)))   # no scorer version
    hub.runs["run-new"] = {"id": "run-new", "status": "done", "summary": {}, "series": {}}
    r = subprocess.run([sys.executable, os.path.join(GYM, "post_run.py"), str(run), "--rescore"], capture_output=True, text=True, env=dict(os.environ, HJ_URL=hub.url, HJ_RUNNER_TOKEN="t"))
    assert r.returncode != 0 and "shared scorer" in (r.stdout + r.stderr)
    assert not hub.posts


def test_regular_post_skips_fixed_dirs(tmp_path):
    """A later plain post_run must not re-file fixed-* evals as 'rescore' over the superseding keys."""
    src = open(os.path.join(GYM, "post_run.py")).read()
    import re
    assert re.search(r'sub\.startswith\(\(?"fixed-"', src)   # alone, or first in the tuple of skipped evidence dirs


# ------------------------------------------------------------------ pick_init

def test_pick_init_prefers_the_better_start(tmp_path):
    import pick_init
    runs = tmp_path / "runs"
    par = runs / "20261203-2310-det-b-synth-long"; cams = runs / "20261204-1712-det-b-cams-640"
    for d in (par, cams):
        d.mkdir(parents=True); (d / "checkpoint_best_total.pth").write_bytes(b"x")
    (cams / "config.json").write_text(json.dumps({"init": str(par / "checkpoint_best_total.pth")}))
    def put(dirname, m, version=None):
        d = cams / dirname; d.mkdir(exist_ok=True); (d / "eval.json").write_text(json.dumps(dict(ev(m, version))))
    (cams / "eval.json").write_text(json.dumps(ev(0.907))); put("baseline-20261203-2310-det-b-synth-long", 0.854)
    assert pick_init.pick(str(runs))[0] == str(cams)
    put("fixed-eval", 0.84, 3); put("fixed-baseline-20261203-2310-det-b-synth-long", 0.854, 3)   # the corrected scores say the parent is better
    d, why = pick_init.pick(str(runs))
    assert d == str(par) and "corrected" in why
    assert pick_init.pick(str(tmp_path / "nothing"))[0] is None


def test_pick_init_skips_a_cams_run_stopped_before_scoring(tmp_path):
    """A full run cancelled mid-training leaves checkpoints but no eval.json: it must never become the 'previous best'."""
    import pick_init, time as _t
    runs = tmp_path / "runs"
    good = runs / "20261205-1500-det-b-cams2-640"; stopped = runs / "20261205-2222-det-b-cams2-640-full"
    for d in (good, stopped):
        d.mkdir(parents=True); (d / "checkpoint_best_total.pth").write_bytes(b"x")
    (good / "eval.json").write_text(json.dumps(ev(0.779)))
    os.utime(good, (_t.time() - 3600, _t.time() - 3600))
    assert pick_init.pick(str(runs))[0] == str(good)


# ------------------------------------------------------------------ repeat factor sampling

def test_repeat_factor_only_touches_train_and_favours_rare_classes(tmp_path):
    import fsp_to_coco
    for split in ("train", "valid"):
        d = tmp_path / split; d.mkdir()
        ims, anns = [], []
        for i in range(1, 21):
            fn = f"{split}{i}.png"; Image.fromarray(np.zeros((8, 8, 3), np.uint8)).save(d / fn); ims.append({"id": i, "file_name": fn, "width": 8, "height": 8})
            anns.append({"id": i, "image_id": i, "category_id": 0, "bbox": [0, 0, 4, 4], "area": 16, "iscrowd": 0})
        anns.append({"id": 100, "image_id": 1, "category_id": 1, "bbox": [0, 0, 4, 4], "area": 16, "iscrowd": 0})   # class 1 is in 1 of 20 images
        json.dump({"images": ims, "annotations": anns, "categories": [{"id": 0, "name": "person"}, {"id": 1, "name": "fence_damage"}]}, open(d / "_annotations.coco.json", "w"))
    rep = fsp_to_coco.repeat_factor(str(tmp_path), 0.1, 3.0, "train")
    assert rep["repeat_factor"]["person"] == 1.0 and rep["repeat_factor"]["fence_damage"] == 1.41
    coco = json.load(open(tmp_path / "train" / "_annotations.coco.json"))
    assert len(coco["images"]) == 20 + rep["repeat_copies"] and rep["repeat_copies"] >= 1
    assert len({i["id"] for i in coco["images"]}) == len(coco["images"]) and len({a["id"] for a in coco["annotations"]}) == len(coco["annotations"])
    fence = [a for a in coco["annotations"] if a["category_id"] == 1]
    assert len(fence) == 1 + rep["repeat_copies"]                                    # only the image with the rare class repeats
    assert all(os.path.exists(tmp_path / "train" / i["file_name"]) for i in coco["images"])
    assert len(json.load(open(tmp_path / "valid" / "_annotations.coco.json"))["images"]) == 20   # valid untouched
    rep2_names = sorted(i["file_name"] for i in coco["images"] if "__rep" in i["file_name"])
    assert rep2_names == sorted(set(rep2_names)) and all(n.startswith("train1__rep") for n in rep2_names)
