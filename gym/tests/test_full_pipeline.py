"""FSP_FULL end to end on a laptop: a stub detector run is already scored, so the pipeline resumes at export, trains a
tiny patrol policy fed by the detector's SIM operating point, posts progress to a fake hub, writes the scorecard and the
learnings, and a second paste does nothing. Needs torch (the patrol policy); skipped without it."""
import json, os, subprocess, sys, threading
from http.server import BaseHTTPRequestHandler, HTTPServer
import pytest
pytest.importorskip("torch")
GYM = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
STUB = os.path.join(os.path.dirname(os.path.abspath(__file__)), "stub_rfdetr")
from test_train_eval_stub import coco_set


@pytest.fixture
def fake_hub():
    got = []

    class H(BaseHTTPRequestHandler):
        def log_message(self, *a): pass
        def do_POST(self):
            got.append(json.loads(self.rfile.read(int(self.headers["content-length"])))); self.send_response(200); self.end_headers(); self.wfile.write(b"{}")
        def do_GET(self):
            self.send_response(404); self.end_headers()
    srv = HTTPServer(("127.0.0.1", 0), H); threading.Thread(target=srv.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{srv.server_port}", got
    srv.shutdown()


def _prepared(tmp_path, url):   # a detector trained and scored by hand, then FSP_FULL picks up from EXPORT
    home = tmp_path / "home"; (home / "fsp-gym" / "bin").mkdir(parents=True)
    py = home / "fsp-gym" / "bin" / "python"
    py.write_text(f"#!/bin/sh\nPYTHONPATH={STUB}${{PYTHONPATH:+:$PYTHONPATH}} exec {sys.executable} \"$@\"\n"); py.chmod(0o755)
    data = coco_set(tmp_path / "coco", n=8)
    from PIL import Image
    import numpy as np
    coco = json.load(open(data / "test" / "_annotations.coco.json"))
    for j in range(4):   # frames with nobody in them, so a false-positive budget means something
        fn = f"neg_{j}.jpg"; Image.fromarray(np.full((64, 96, 3), 200 + j, np.uint8)).save(data / "test" / fn)
        coco["images"].append({"id": 100 + j, "file_name": fn, "width": 96, "height": 64})
    json.dump(coco, open(data / "test" / "_annotations.coco.json", "w"))
    json.dump({"schema": "fsp.dataset-card/0.1", "source": "synthetic", "made": "2026-12-05T00:00:00Z", "images": {"train": 8, "valid": 8, "test": 12},
               "manifest_sha256": {"train": "ab" * 32, "test": "cd" * 32}, "camera_profiles_sha256": "ef" * 32,
               "by_profile": {"train": {"ubr001": 4, "ugv-a": 4}}, "captures": [{"capture": "secret-name.zip", "site": "port", "seed": s_, "sim_gen": 2, "sim_build_sha256": "12" * 32} for s_ in (1, 2, 3, 7)]},
              open(data / "dataset_card.json", "w"))
    conds = {f"test_{i}.jpg": {"tod": "day" if i % 2 else "night", "weather": "clear"} for i in range(8)}
    (data / "test" / "_conditions.json").write_text(json.dumps(conds))
    preds = {str(20 * i): [[0, [10, 10, 40, 40], 0.9]] for i in range(8) if i != 2}
    preds["200"] = [[0, [5, 5, 20, 20], 0.1]]
    (tmp_path / "preds.json").write_text(json.dumps(preds))
    env = dict(os.environ, HOME=str(home), PYTHONPATH=STUB, STUB_PREDS=str(tmp_path / "preds.json"), HJ_URL=url, HJ_RUNNER_TOKEN="t",
               HJ_CURRENT_RUN_FILE=str(tmp_path / ".cur"), FULL_DIR=str(home / "fsp-full" / "current"), COCO=str(data),
               ITERS="1", EPS="1", BC_EPS="1", ROVERS="2", EXPORT_SIZES="512", SENSORS="camera,radar,lidar,mics",
               CORRUPT="fog,rain,glare", CORRUPT_N="4", SUITE_EPS="1", SUITE_EVERY="1",
               AUDIO_PRESET="tiny", NO_OPEN_CLIPS="1", AUDIO_ENGINE="freefield", AUDIO_DATA=str(home / "fsp-data-audio"),
               LISTEN_EPS="1", LISTEN_FLEET_SITES="1", ZOO_SITES="2", ATTACK_SITES="1", SIZE_SITES="1", ZOO_SIZES="48x2", ZOO_WORKERS="1", TERRAIN_SITES="1", VAL_SITES="2", SPECS_SITES="1", SPECS_HARD_SITES="1", SPECS_EPS="1", NO_CAMERA="1", SPECS_WORKERS="1", GYM_SHA256="test-bundle", FULL_RECIPE="fsp-full-v8", FOREGROUND="1")   # same recipe as the run it resumes; foreground so the test waits for it
    (tmp_path / "field.json").write_text(json.dumps({"source": "test", "cfg": {"camera_px": {"f_px": 400, "person_m": 1.7, "px50": 120, "hill": 8, "looks": 1.5}, "v_cap": 0.4, "look_s": 5.0}}))
    env.update(FSP_SKIP_CUDA_CHECK="1", FSP_FIELD=str(tmp_path / "field.json"), FIELD_SITES="1", FIELD_EPS="1", FIELD_CELL="5")
    det = home / "fsp-runs" / "20261205-2000-det"; det.parent.mkdir(parents=True)
    run = lambda *a: subprocess.run([sys.executable, *map(str, a)], capture_output=True, text=True, env=env)
    r = run(os.path.join(GYM, "train_detector.py"), "--data", data, "--out", det, "--epochs", "2", "--name", "t", "--public"); assert r.returncode == 0, r.stderr[-2000:]
    r = run(os.path.join(GYM, "eval_detector.py"), "--data", data, "--ckpt", det, "--size", "small", "--replay", "0"); assert r.returncode == 0, r.stderr[-2000:]
    ev = json.load(open(det / "eval.json")); assert ev["operating_points"]["by_class"]["person"]["5"]["by_tod"]["day"]["n_gt"] == 4
    cor = ev["corruptions"]; assert cor["label"] == "SIM" and set(cor["by"]) == {"fog", "rain", "glare"} and cor["test_set_sha256"] == ev["test_set_sha256"] and cor["images"] == 4
    fd = env["FULL_DIR"]; P = os.path.join(GYM, "pipeline.py")
    for args in (("init", fd), ("link", fd, "detector_out", det), ("stage", fd, "render", "done"), ("stage", fd, "train", "done"), ("stage", fd, "eval", "done")):
        assert run(P, *args).returncode == 0
    return env, fd, run, P, det


def test_full_run_resumes_feeds_patrol_and_writes_scorecard(tmp_path, fake_hub, fsp_home):
    url, got = fake_hub
    env, fd, run, P, det = _prepared(tmp_path, url)
    got.clear()
    r = subprocess.run(["bash", os.path.join(GYM, "fsp_full.sh")], capture_output=True, text=True, env=dict(env, NO_AUDIO="1"))   # the run as it was before hearing
    assert r.returncode == 0, r.stdout[-3000:] + r.stderr[-3000:]
    st = json.load(open(os.path.join(fd, "pipeline.json")))
    S = st["stages"]
    # the stub detector has no real ONNX, so the fail-closed parity gate must stop export and block the shadow package
    assert S["export"]["status"] == "failed" and "parity" in S["export"].get("note", "") and S["deploy"]["status"] == "skipped"
    assert S["audio"]["status"] == "skipped" and S["patrol"]["status"] == "done" and S["field_fa"]["status"] == "skipped" and S["posted"]["status"] == "done"
    layers = {l["layer"]: l for l in st["scorecard"]["layers"]}
    assert {"perception", "edge", "patrol", "provenance", "field false alarms"} <= set(layers) and "hearing" not in layers
    assert layers["perception"]["rows"][0]["label"] == "SIM" and any(r_["label"] == "DGX" for r_ in layers["edge"]["rows"])
    src = layers["patrol"]["param_sources"]; assert src["camera.p_day"].startswith("SIM detector") and src["camera.fa_h"].startswith("assumed")
    assert any(r_["label"] == "ASSUMED" for r_ in layers["patrol"]["rows"])
    assert st["learnings"] and os.path.exists(os.path.join(fd, "learnings.md"))
    dcard = st["data_card"]; det_c = dcard["detector"]
    assert det_c["seeds"] == {"port": "1-3,7"} and det_c["scenarios"] == {"port": 4} and det_c["simulator"]["build_sha256"] == ["12" * 6]
    assert det_c["camera_profiles"] == {"low-025-rgbd": 4, "ugv-a": 4} and det_c["test_set_sha256"] and "camera RGB only" in det_c["detector_input"]
    assert "secret-name" not in json.dumps(dcard) and str(tmp_path) not in json.dumps(dcard)   # no capture names or paths
    assert dcard["patrol"]["telemetry"]["sha256"] and "mics" in dcard["patrol"]["streams"] and "assumed" in dcard["note"]
    tel = st["telemetry"]; assert tel["label"] == "SIM" and set(tel["hits_per_bin"]) == {"camera", "radar", "lidar", "mics"}
    tfile = os.path.join(fd, "patrol", "telemetry.jsonl"); import hashlib
    assert tel["sha256"] == hashlib.sha256(open(tfile, "rb").read()).hexdigest()
    assert any(p_.get("path", "").endswith("telemetry.jsonl") for p_ in json.load(open(os.path.join(fd, "patrol", "fsp-manifest-patrol.json")))["products"])
    pev = json.load(open(os.path.join(fd, "patrol", "eval.json"))); assert pev["camera_p"] == [1.0, 0.75]   # 4/4 day, 3/4 night from STUB_PREDS
    assert set(pev["scenarios"]["learned"]) == {"unseen_layout", "weather", "sensor_fault", "comms_loss", "distraction", "low_battery"}
    assert [r_["rovers"] for r_ in pev["scaling"]["learned"]] == [1, 2, 3, 4, 5] and pev["range_curves"]["model"]["camera"]["range_m"]
    assert any(r_["name"].startswith("mAP50 under fog") for r_ in layers["perception"]["rows"]) and len(layers["scenarios"]["rows"]) == 6
    pat_end = [b for b in got if b["kind"] == "run_end" and (b.get("summary") or {}).get("scenarios")]
    assert pat_end and pat_end[-1]["summary"]["scaling"]["label"] == "SIM"
    ups = [b for b in got if b["kind"] == "run_end" and b["run_id"] == st["run_id"]]
    assert ups and ups[0]["status"] == "running" and ups[-1]["status"] == "done" and "scorecard" in ups[-1]["summary"]
    assert "data_card" in ups[-1]["summary"] and "telemetry" in ups[-1]["summary"]
    det_end = [b for b in got if b["kind"] == "run_end" and b["run_id"] != st["run_id"] and (b.get("summary") or {}).get("data_card", {}).get("detector_input")]
    assert det_end, "post_run puts the data card on the detector run"
    assert any(b["kind"] == "run_start" and b["run"].get("parent_id") for b in got)   # the patrol run points at the detector run
    assert "patrol_run" in st["links"]
    fc = json.load(open(os.path.join(fd, "field", "field_check.json"))); assert fc["rows"][1]["key"] == "fielded" and fc["params"]   # the sim against the field ran beside the patrol
    assert any(b["kind"] == "run_start" and (b["run"].get("config") or {}).get("recipe") == "field-check" for b in got)
    assert not json.load(open(os.path.join(fd, "patrol", "eval.json"))).get("listen")
    # the add-on: a run finished by an older bundle (no audio stage at all), then the same line pasted again with this one
    stj = json.load(open(os.path.join(fd, "pipeline.json"))); stj["stages"].pop("audio"); json.dump(stj, open(os.path.join(fd, "pipeline.json"), "w"))
    got.clear()
    r = subprocess.run(["bash", os.path.join(GYM, "fsp_full.sh")], capture_output=True, text=True, env=env)
    assert r.returncode == 0, r.stdout[-3000:] + r.stderr[-3000:]
    assert "adding the audio stage" in r.stdout and "detector already trained" in r.stdout
    st = json.load(open(os.path.join(fd, "pipeline.json"))); S = st["stages"]
    assert S["audio"]["status"] == "done" and S["patrol"]["status"] == "done" and S["posted"]["status"] == "done", r.stdout[-4000:]
    assert st["paths"]["patrol_out"].endswith("patrol-listen") and st["paths"]["patrol_noaudio_out"].endswith("patrol")
    lev = json.load(open(os.path.join(fd, "patrol-listen", "eval.json"))); assert lev["listen"] is True
    lis = lev["listening"]; assert lis["label"] == "SIM" and [b["key"] for b in lis["benefits"]] == ["sentinel", "behind_wall", "far_hearing", "noisy_night", "fleet"]
    assert set(lis["learned"]) == {"behind_wall", "far_hearing", "noisy_night", "mic_fault", "multi_source", "sentinel"} and lis["range_curves"]["label"] == "ASSUMED"
    assert all(v["on"]["episodes"] == v["off"]["episodes"] == 1 for v in lis["learned"].values())
    layers = {l["layer"]: l for l in st["scorecard"]["layers"]}
    assert layers["hearing"]["rows"][0]["label"] == "SIM" and layers["listening"]["rows"][0]["before_name"] == "microphones off"
    assert "before_hearing" in layers["patrol"]
    src = layers["patrol"]["param_sources"]; assert src["mics.p_day"].startswith("SIM audio") and src["mics.range"] == "assumed"
    assert src["listening.p"].startswith("SIM audio") and src["listening.range_m"] == "assumed"
    assert any(b["kind"] == "run_end" and (b.get("summary") or {}).get("listening") for b in got)   # the listening patrol run posts its ablation
    # a further paste of the same line: nothing runs again
    got.clear()
    r = subprocess.run(["bash", os.path.join(GYM, "fsp_full.sh")], capture_output=True, text=True, env=env)
    assert r.returncode == 0 and "finished" in r.stdout and not any(b["kind"] == "run_start" for b in got)


def test_fresh_full_run_hears_from_the_start(tmp_path, fake_hub, fsp_home):   # NEW=1 FSP_FULL=1 with this bundle: audio is a stage, patrol listens first time
    url, got = fake_hub
    env, fd, run, P, det = _prepared(tmp_path, url)
    got.clear()
    r = subprocess.run(["bash", os.path.join(GYM, "fsp_full.sh")], capture_output=True, text=True, env=env)
    assert r.returncode == 0, r.stdout[-3000:] + r.stderr[-3000:]
    assert "adding the audio stage" not in r.stdout
    st = json.load(open(os.path.join(fd, "pipeline.json"))); S = st["stages"]
    assert all(S[k]["status"] == "done" for k in ("audio", "patrol", "posted")) and S["export"]["status"] == "failed"   # stub ONNX: parity gate closed
    import importlib.util; sp = importlib.util.spec_from_file_location("pl", P); pl = importlib.util.module_from_spec(sp); sp.loader.exec_module(pl)
    order = list(pl.STAGES); assert order.index("export") < order.index("audio") < order.index("patrol") < order.index("posted")
    assert S["audio"]["ended"] <= S["patrol"]["started"]
    assert st["paths"]["patrol_out"].endswith("patrol") and "patrol_noaudio_out" not in st["paths"]
    lev = json.load(open(os.path.join(fd, "patrol", "eval.json"))); assert lev["listen"] is True and lev["listening"]["label"] == "SIM"
    layers = {l["layer"]: l for l in st["scorecard"]["layers"]}
    assert {"hearing", "listening", "patrol", "perception", "edge"} <= set(layers)
    assert layers["patrol"]["param_sources"]["mics.p_day"].startswith("SIM audio")
    ups = [b for b in got if b["kind"] == "run_end" and b["run_id"] == st["run_id"]]
    assert ups[-1]["status"] == "done" and "scorecard" in ups[-1]["summary"]
    assert any(b["kind"] == "run_end" and (b.get("summary") or {}).get("audio") for b in got)   # the audio run posts its SIM eval


def test_detector_only_skips_audio_nav_specs_and_patrol(tmp_path, fake_hub, fsp_home):
    """DETECTOR_ONLY=1: a detector run cannot die on, or wait for, the stages it does not need (run-5834d180 ended failed after its patrol was interrupted)."""
    url, got = fake_hub
    env, fd, run, P, det = _prepared(tmp_path, url)
    r = subprocess.run(["bash", os.path.join(GYM, "fsp_full.sh")], capture_output=True, text=True, env=dict(env, DETECTOR_ONLY="1"))
    assert r.returncode == 0, r.stdout[-3000:] + r.stderr[-3000:]
    S = json.load(open(os.path.join(fd, "pipeline.json")))["stages"]
    assert all(S[k]["status"] == "skipped" for k in ("audio", "nav", "patrol")), S
    assert S["posted"]["status"] == "done" and not os.path.exists(os.path.join(fd, "patrol", "eval.json")) and not os.path.exists(os.path.join(fd, "specs"))
    assert "NO_PATROL" in S["patrol"].get("note", "")
    r2 = subprocess.run(["bash", os.path.join(GYM, "fsp_full.sh")], capture_output=True, text=True, env=dict(env, DETECTOR_ONLY="1"))
    assert r2.returncode == 0 and "finished" in r2.stdout   # a second paste does nothing
