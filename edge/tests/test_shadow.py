import base64
import http.server
import json
import os
import re
import shutil
import threading

import numpy as np
import pytest

from edge import sign
from edge.common import Frame, to_jpeg
from edge.detectors import (JsonlReference, OnnxDetector, StubDetector, decode_nms_free, decode_rfdetr)
from edge.shadow import Shadow, build
from edge.sources import (MjpegSource, RosbridgeAux, RosbridgeClient, RosbridgeImageSource, SyntheticSource, VideoSource,
                          split_jpegs)
from edge import synth

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))


def run_shadow(cfg, **overrides):
    for k, v in overrides.items():
        sec, _, key = k.partition("__")
        cfg[sec][key] = v
    sh = build(cfg, source=SyntheticSource(5.0, 60.0, 1_800_000_000.0))
    return sh, sh.run()


# ---------------------------------------------------------------- end to end on synthetic frames
def test_end_to_end_events_are_signed_chained_and_logged_side_by_side(cfg):
    cfg["reference"].update(kind="stub", stub_drop=["anomaly"], stub_rename={"vehicle": "clutter"})
    sh, res = run_shadow(cfg)
    assert res["reason"] == "source ended" and res["frames_seen"] == 300
    kinds = {e.split("-")[-1] for e in res["events_written"]}
    assert {"priority_class", "disagreement"} <= kinds
    st = sh.rec.store
    for e in res["events_written"]:
        ok, why = sign.verify_file(os.path.join(st.event_dir(e), "event.json"))
        assert ok, why
        assert st.verify_event(e)[0]
    assert sh.rec.chain.verify()[0]
    rows = [json.loads(l) for l in open(res["log"])]
    assert rows and all("own" in r and "ref" in r and "meta" in r for r in rows)
    assert any(r["own"] and r["ref"] is not None and r["own"] != r["ref"] for r in rows)    # both detectors' outputs, side by side


def test_status_file_says_shadow_and_publishes_nothing(cfg):
    sh, res = run_shadow(cfg)
    s = json.load(open(cfg["shadow"]["status_file"]))
    assert s["role"] == "shadow" and s["publishes"] == 0 and s["running"] is False and s["stop_reason"] == "source ended"
    assert s["frames_processed"] == res["frames_processed"] > 0


def test_kill_switch_stops_within_one_frame(cfg):
    sh = build(cfg, source=SyntheticSource(5.0, 60.0, 1_800_000_000.0))
    seen = []
    orig = sh.process

    def spy(frame):
        seen.append(frame.seq)
        if frame.seq == 49:
            open(sh.kill, "w").write("stop")
        orig(frame)
    sh.process = spy
    res = sh.run()
    assert res["reason"] == "kill switch" and seen[-1] == 49                  # frame 50 was never processed
    assert json.load(open(cfg["shadow"]["status_file"]))["stop_reason"] == "kill switch"


def test_open_event_is_flushed_when_stopped(cfg):
    cfg["triggers"]["priority_class"]["enabled"] = True
    sh = build(cfg, source=SyntheticSource(5.0, 60.0, 1_800_000_000.0))
    sh.process = (lambda orig: (lambda f: (orig(f), open(sh.kill, "w").write("x") if f.seq == 155 else None)))(sh.process)
    res = sh.run()                                                             # person_lying runs t=30..36 s = frames 150..180
    assert res["reason"] == "kill switch" and any(e.endswith("priority_class") for e in res["events_written"])


def test_operator_flag_file_makes_an_event_and_is_consumed(cfg, tmp_path):
    sh = build(cfg, source=SyntheticSource(5.0, 20.0, 1_800_000_000.0))
    flag = sh._flag_path
    os.makedirs(os.path.dirname(flag), exist_ok=True)
    orig = sh.process

    def spy(frame):
        if frame.seq == 40:
            open(flag, "w").write("saw something odd")
        orig(frame)
    sh.process = spy
    res = sh.run()
    ev = [e for e in res["events_written"] if e.endswith("operator_flag")]
    assert ev and not os.path.exists(flag)
    m = sh.rec.store.manifest(ev[0])
    assert m["priority"] == 0 and m["triggers"][0]["detail"]["note"] == "saw something odd"


def test_gpu_duty_budget_drops_frames_instead_of_queueing(cfg):
    cfg["shadow"].update(gpu_duty=0.1, max_fps=100)
    clock = {"t": 0.0}

    class SlowDet(StubDetector):
        def detect(self, frame):
            clock["t"] += 0.1                                                  # each inference "takes" 100 ms
            return super().detect(frame)
    sh = build(cfg, source=SyntheticSource(10.0, 30.0, 1_800_000_000.0))
    sh.det = SlowDet()
    sh.perf = lambda: clock["t"]
    res = sh.run()
    # 10 fps source, 100 ms per inference, 10% duty: one inference per 1.0 s of media time.
    assert 28 <= res["frames_processed"] <= 31 and res["dropped_by_budget"] > 200


def test_max_fps_limits_detector_but_every_frame_is_recorded(cfg):
    cfg["shadow"].update(max_fps=1.0)
    sh, res = run_shadow(cfg)
    assert res["frames_processed"] in range(58, 62)
    assert sh.rec.ring.bytes > 0 and res["frames_seen"] == 300


def test_random_sample_trigger_fires_and_is_counted(cfg):
    cfg["triggers"] = {**cfg["triggers"], "random_sample": {**cfg["triggers"]["random_sample"], "enabled": True, "rate": 0.5}}
    cfg["recorder"]["max_events_per_hour"] = 1000
    sh, res = run_shadow(cfg)
    assert res["triggers"].get("random_sample", 0) > 20


# ---------------------------------------------------------------- it cannot publish
def test_rosbridge_client_only_ever_sends_subscribe(cfg):
    sent = []

    class WS:
        def send(self, m): sent.append(json.loads(m))
        def recv(self): return ""
        def close(self): pass
    aux = RosbridgeAux("ws://x", "/odom", "/camera_info", "/events", "/dets", ws_factory=lambda u: WS()).start()
    aux._th.join(1)
    RosbridgeImageSource("ws://x", "/img", ws_factory=lambda u: WS()).cli.subscribe("/img", "sensor_msgs/CompressedImage")
    aux.close()
    assert sent and {m["op"] for m in sent} <= {"subscribe", "unsubscribe"}
    assert not hasattr(RosbridgeClient, "publish") and not hasattr(RosbridgeClient, "advertise")


def test_no_module_contains_a_publish_or_advertise_path():
    pat = re.compile(r"""["']op["']\s*:\s*["'](publish|advertise|call_service|advertise_service)["']|\.publish\(|create_publisher|rclpy""")
    for f in os.listdir(os.path.join(ROOT, "edge")):
        if f.endswith(".py"):
            assert not pat.search(open(os.path.join(ROOT, "edge", f)).read()), f"{f} has a publisher"


def test_rosbridge_aux_collects_odom_context_and_camera_info():
    class WS:
        def __init__(self): self.q = [json.dumps({"op": "publish", "topic": "/odom", "msg": {"pose": {"x": 1}}}),
                                      json.dumps({"op": "publish", "topic": "/events", "msg": {"data": json.dumps({"weather": "rain"})}}),
                                      json.dumps({"op": "publish", "topic": "/camera_info", "msg": {"width": 640}}), ""]
        def send(self, m): pass
        def recv(self): return self.q.pop(0)
        def close(self): pass
    aux = RosbridgeAux("ws://x", "/odom", "/camera_info", "/events", ws_factory=lambda u: WS()).start()
    aux._th.join(2)
    assert aux.drain()[0][0] == "/odom" and aux.context() == {"weather": "rain"} and aux.camera_info()["width"] == 640


def test_rosbridge_image_source_decodes_compressed_images():
    jpg = to_jpeg(np.zeros((16, 16, 3), np.uint8))
    msgs = [json.dumps({"op": "publish", "topic": "/img", "msg": {"header": {"stamp": {"sec": 100, "nanosec": 500_000_000}},
                                                                   "format": "jpeg", "data": base64.b64encode(jpg).decode()}}), ""]

    class WS:
        def send(self, m): pass
        def recv(self): return msgs.pop(0)
        def close(self): pass
    fr = list(RosbridgeImageSource("ws://x", "/img", ws_factory=lambda u: WS()).frames())
    assert len(fr) == 1 and fr[0].t == pytest.approx(100.5) and fr[0].size == (16, 16)


# ---------------------------------------------------------------- sources
def test_split_jpegs_handles_multipart_wrapping_and_split_chunks():
    a, b = to_jpeg(np.zeros((8, 8, 3), np.uint8)), to_jpeg(np.full((8, 8, 3), 200, np.uint8))
    stream = b"--frame\r\nContent-Type: image/jpeg\r\n\r\n" + a + b"\r\n--frame\r\n\r\n" + b + b"\r\n"
    chunks = [stream[i:i + 7] for i in range(0, len(stream), 7)]
    assert list(split_jpegs(iter(chunks))) == [a, b]


def test_mjpeg_source_reads_clean_stream_from_a_local_server():
    frames = [to_jpeg(np.full((24, 32, 3), 20 * i, np.uint8)) for i in range(4)]

    class H(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            self.send_response(200)
            self.send_header("Content-Type", "multipart/x-mixed-replace; boundary=frame")
            self.end_headers()
            for f in frames:
                self.wfile.write(b"--frame\r\nContent-Type: image/jpeg\r\n\r\n" + f + b"\r\n")
        def log_message(self, *a): pass
    srv = http.server.HTTPServer(("127.0.0.1", 0), H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    try:
        got = list(MjpegSource(f"http://127.0.0.1:{srv.server_port}/clean").frames())
    finally:
        srv.shutdown()
    assert [g.jpeg for g in got] == frames and got[0].size == (32, 24)


@pytest.mark.skipif(not shutil.which("ffmpeg"), reason="ffmpeg not installed")
def test_video_source_roundtrip_and_shadow_on_a_video_file(cfg, tmp_path):
    p = synth.write_video(str(tmp_path / "v.mp4"), seconds=20, fps=5)
    src = VideoSource(p, fps=5.0, base_time=1_800_000_000.0)
    got = list(src.frames())
    assert len(got) == 100 and got[1].t - got[0].t == pytest.approx(0.2)
    cfg["source"].update(kind="video", path=p, base_time=1_800_000_000.0, fps=5.0)
    sh = build(cfg)
    res = sh.run()
    assert res["frames_seen"] == 100 and res["frames_processed"] > 90


# ---------------------------------------------------------------- detectors
def test_stub_finds_colours_and_labels_wide_red_as_lying():
    f = lambda i: Frame(i, 0.0, to_jpeg(synth.render(i, 5.0)))                 # noqa: E731
    assert [d["label"] for d in StubDetector().detect(f(60))] == ["person"]            # t=12 s
    assert [d["label"] for d in StubDetector().detect(f(110))] == ["vehicle"]          # t=22 s
    assert [d["label"] for d in StubDetector().detect(f(165))] == ["person_lying"]     # t=33 s
    assert StubDetector().detect(f(5)) == []                                           # empty yard
    night = StubDetector().detect(f(200))                                              # t=40 s, dark, person
    assert night and night[0]["label"] == "person" and night[0]["score"] < StubDetector().detect(f(60))[0]["score"]
    assert [d["label"] for d in StubDetector(drop=["person"]).detect(f(60))] == []
    assert [d["label"] for d in StubDetector(rename={"person": "clutter"}).detect(f(60))] == ["clutter"]


def test_decode_rfdetr_matches_the_gym_layout():
    boxes = np.array([[0.5, 0.5, 0.2, 0.4], [0.2, 0.2, 0.1, 0.1]], np.float32)
    logits = np.full((2, 7), -6.0, np.float32)
    logits[0, 0], logits[1, 4] = 3.0, 0.5
    out = decode_rfdetr(boxes[None], logits[None], ["person", "vehicle", "robot", "clutter", "animal", "anomaly", "fence_damage"], 0.05)
    assert out[0]["label"] == "person" and out[0]["box"] == pytest.approx([0.4, 0.3, 0.6, 0.7], abs=1e-3)
    assert out[1]["label"] == "animal" and out[1]["score"] == pytest.approx(0.6225, abs=1e-3)
    assert decode_rfdetr(boxes[None], logits[None], ["a"] * 7, 0.99) == []
    one = decode_rfdetr(boxes, logits, ["a", "b"], 0.05)                        # an unused trailing channel is dropped
    assert all(d["label"] in ("a", "b") for d in one)


def test_decode_nms_free_undoes_the_letterbox():
    rows = np.array([[100, 120, 300, 320, 0.9, 1], [0, 0, 5, 5, 0.1, 0]], np.float32)
    out = decode_nms_free(rows[None], ["person", "vehicle"], 640, scale=0.5, px=0, py=80, w=1280, h=480, min_score=0.3)
    assert len(out) == 1 and out[0]["label"] == "vehicle"
    assert out[0]["box"][0] == pytest.approx(200 / 1280, abs=1e-3) and out[0]["box"][1] == pytest.approx(80 / 480, abs=1e-3)


def tiny_onnx(path, size=64):
    onnx = pytest.importorskip("onnx")
    from onnx import TensorProto as T, helper as h, numpy_helper as nh
    boxes = np.array([[[0.5, 0.5, 0.2, 0.4], [0.2, 0.2, 0.1, 0.1]]], np.float32)
    logits = np.full((1, 2, 7), -6.0, np.float32)
    logits[0, 0, 0] = 3.0
    nodes = [h.make_node("Constant", [], ["dets"], value=nh.from_array(boxes)),
             h.make_node("Constant", [], ["labels"], value=nh.from_array(logits))]
    g = h.make_graph(nodes, "g", [h.make_tensor_value_info("images", T.FLOAT, [1, 3, size, size])],
                     [h.make_tensor_value_info("dets", T.FLOAT, [1, 2, 4]), h.make_tensor_value_info("labels", T.FLOAT, [1, 2, 7])])
    m = h.make_model(g, opset_imports=[h.make_opsetid("", 13)])
    m.ir_version = 8
    onnx.save(m, path)
    return path


def test_onnx_detector_runs_a_tiny_model_through_onnxruntime(tmp_path):
    p = tiny_onnx(str(tmp_path / "t.onnx"))
    d = OnnxDetector(p, "rfdetr", ["person", "vehicle", "robot", "clutter", "animal", "anomaly", "fence_damage"])
    out = d.detect(Frame(0, 0.0, to_jpeg(np.zeros((48, 64, 3), np.uint8))))
    assert out[0]["label"] == "person" and out[0]["score"] > 0.9 and d.provider == "CPUExecutionProvider"


def test_onnx_detector_in_the_pipeline_with_a_jsonl_reference(cfg, tmp_path):
    p = tiny_onnx(str(tmp_path / "t.onnx"))
    ref = tmp_path / "ref.jsonl"
    ref.write_text("\n".join(json.dumps({"seq": i, "dets": []}) for i in range(100)))     # the reference sees nothing
    cfg["detector"].update(kind="onnx", model=p)
    cfg["reference"].update(kind="jsonl", path=str(ref))
    sh = build(cfg, source=SyntheticSource(5.0, 20.0, 1_800_000_000.0))
    res = sh.run()
    assert "disagreement" in res["triggers"] and res["events"] >= 1
    r = JsonlReference(str(ref))
    assert r.get(Frame(3, 0.0, b"")) == [] and r.get(Frame(500, 0.0, b"")) is None


def test_jsonl_reference_matches_by_nearest_time(tmp_path):
    ref = tmp_path / "r.jsonl"
    ref.write_text(json.dumps({"t": 10.0, "dets": ["a"]}) + "\n" + json.dumps({"t": 11.0, "dets": ["b"]}) + "\n")
    r = JsonlReference(str(ref), match="nearest_t", max_dt_s=0.3)
    assert r.get(Frame(0, 10.9, b"")) == ["b"] and r.get(Frame(0, 10.5, b"")) is None


def test_unknown_config_key_is_an_error():
    from edge import config as C
    with pytest.raises(ValueError, match="unknown config key"):
        C.load(None, {"shadow": {"max_fsp": 3}})
    with pytest.raises(ValueError):
        C.load(None, {"triggers": {"disagreement": {"enabeld": True}}})


def test_example_config_loads():
    from edge import config as C
    c = C.load(os.path.join(ROOT, "edge", "config.example.yaml"))
    assert c["recorder"]["pre_s"] == 10 and c["recorder"]["post_s"] == 5 and c["triggers"]["random_sample"]["rate"] == 0.01


def test_refuses_to_start_without_a_signing_key(cfg, tmp_path):
    cfg["signing"].update(key_dir=str(tmp_path / "nokeys"), generate_if_missing=False)
    with pytest.raises(SystemExit, match="no signing key"):
        build(cfg, source=SyntheticSource())


def test_realsense_tbd_unknown_fields_stay_null():
    from edge import config as C
    c = C.load(os.path.join(ROOT, "edge", "config.example.yaml"))
    p = C.resolved_profile(c, "realsense-tbd")
    assert set(p) == set(C.CAMERA_PROFILE_FIELDS)
    for k, v in p.items():
        assert v is None, f"{k} should stay null, got {v!r}"
    # nothing defaulted to a guessed model, height, resolution or stream
    assert p["model"] is None and p["height_cm"] is None and p["pitch_deg"] is None
    assert p["width"] is None and p["height"] is None and p["eye"] is None
    assert p["stream"] is None and p["fx"] is p["fy"] is p["cx"] is p["cy"] is None
    assert p["frame_id"] is None
    blob = repr(p)
    assert "D455" not in blob and "0.15" not in blob and "ZED" not in blob
    assert "8090" not in blob and "672" not in blob and "376" not in blob


def test_zed2i_19cm_uses_francisco_height_and_leaves_unmeasured_fields_null():
    from edge import config as C
    c = C.load(os.path.join(ROOT, "edge", "config.example.yaml"))
    p = C.resolved_profile(c, "zed2i-19cm")
    assert p["model"] == "ZED 2i" and p["height_cm"] == 19
    assert p["width"] == 672 and p["height"] == 376 and p["eye"] == "left"
    assert p["stream"] == {"kind": "mjpeg", "path": "/clean", "port": 8090}
    # pitch  -0.3 and height 0.15 m in the repo were copied from UGV-001-1; do not use them
    assert p["pitch_deg"] is None
    assert p["fx"] is p["fy"] is p["cx"] is p["cy"] is None
    assert p["height_cm"] != 15


def test_selecting_realsense_tbd_does_not_inherit_zed_values():
    from edge import config as C
    c = C.load(os.path.join(ROOT, "edge", "config.example.yaml"), {"camera": {"profile": "realsense-tbd"}})
    p = C.resolved_profile(c)
    assert p == C.empty_camera_profile()
    # a partial override replaces that profile wholesale and fills the rest with null, not with ZED values
    c2 = C.load(None, {"camera": {"profiles": {"realsense-tbd": {"model": "D455"}}}})
    p2 = C.resolved_profile(c2, "realsense-tbd")
    assert p2["model"] == "D455"
    for k, v in p2.items():
        if k != "model":
            assert v is None, f"{k} leaked a default: {v!r}"


def test_unknown_camera_profile_is_an_error():
    from edge import config as C
    c = C.load(None, {"camera": {"profile": "made-up"}})
    with pytest.raises(ValueError, match="unknown camera profile"):
        C.resolved_profile(c)
