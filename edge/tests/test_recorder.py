import json
import os

import pytest
from mcap.reader import make_reader

from conftest import make_frames
from edge import sign
from edge.recorder import Recorder, Ring
from edge.store import Store

T0 = 1_800_000_000.0


def trig(kind="priority_class", prio=1):
    return [{"kind": kind, "priority": prio, "detail": {}}]


def build(cfg, tmp_path, **kw):
    ks = sign.KeyStore(cfg["signing"]["key_dir"])
    if not ks.exists():
        ks.generate()
    chain = sign.Chain(str(tmp_path / "state" / "chain.jsonl"))
    st = Store(cfg["store"]["dir"], cfg["store"]["key_file"], 30, 512, 4, True, chain)
    rec = Recorder(cfg, st, ks, chain, "test-unit", "SIM", {"width": 64, "height": 48, "fx": 50.0, "fy": 50.0, "cx": 32.0, "cy": 24.0}, **kw)
    return rec, st, chain


def feed(rec, frames, trigger_at=None, kinds=None):
    for f in frames:
        rec.push_frame(f)
        rec.push_msg("/odom", f.t, {"pose": {"x": f.seq * 0.1}})
        if trigger_at is not None and f.seq in trigger_at:
            rec.trigger(trig(*(kinds or ("priority_class", 1))), f.t)


def read_clip(st, eid, tmp_path):
    m = st.manifest(eid)
    p = st.decrypt_to(eid, m["files"][0]["name"], str(tmp_path / "back.mcap"))
    r = make_reader(open(p, "rb"))
    msgs = [(ch.topic, msg.log_time / 1e9) for s, ch, msg in r.iter_messages()]
    return m, msgs


def test_ring_keeps_span_and_byte_cap():
    r = Ring(span_s=2.0, max_bytes=10_000)
    for i in range(100):
        r.add("c", i * 0.1, i, 10)
    ts = [x[1] for x in r.items]
    assert max(ts) - min(ts) <= 2.0 + 1e-9 and len(ts) >= 20
    r2 = Ring(span_s=1000, max_bytes=100)
    for i in range(50):
        r2.add("c", i, i, 10)
    assert r2.bytes <= 100 and len(r2.items) == 10


def test_pre_and_post_roll_are_exactly_10s_and_5s(cfg, tmp_path):
    rec, st, _ = build(cfg, tmp_path)
    frames = make_frames(600, fps=10.0, t0=T0)                 # 60 s at 10 fps
    trigger_seq = 300                                          # t = T0 + 30
    feed(rec, frames, trigger_at={trigger_seq})
    assert rec.flush() is None and len(rec.events) == 1        # closed by the frame that passed t + 5 s
    m, msgs = read_clip(st, rec.events[0], tmp_path)
    cam = [t for tp, t in msgs if tp == "/camera/compressed"]
    t_trig = T0 + 30.0
    assert cam[0] == pytest.approx(t_trig - 10.0, abs=1e-6)    # 10 s before
    assert cam[-1] == pytest.approx(t_trig + 5.0, abs=1e-6)    # 5 s after
    assert len(cam) == 151                                     # both ends included at 10 fps
    assert m["window"]["pre_s"] == 10.0 and m["window"]["post_s"] == 5.0
    odom = [t for tp, t in msgs if tp == "/odom"]
    assert odom[0] == pytest.approx(t_trig - 10.0, abs=1e-6)   # side data is cut to the same window
    assert [tp for tp, _ in msgs].count("/camera_info") == 1
    assert [tp for tp, _ in msgs].count("/event") == 1


def test_trigger_near_start_has_short_pre_roll(cfg, tmp_path):
    rec, st, _ = build(cfg, tmp_path)
    feed(rec, make_frames(200, 10.0, T0), trigger_at={20})     # only 2 s of history exists
    rec.flush()
    _, msgs = read_clip(st, rec.events[0], tmp_path)
    cam = [t for tp, t in msgs if tp == "/camera/compressed"]
    assert cam[0] == pytest.approx(T0)
    assert cam[-1] == pytest.approx(T0 + 2.0 + 5.0, abs=1e-6)


def test_second_trigger_extends_post_roll_up_to_the_cap(cfg, tmp_path):
    rec, st, _ = build(cfg, tmp_path)
    # triggers at 30 s, 33 s, 36 s ... every 3 s: each moves the end 5 s on, until the 30 s cap.
    feed(rec, make_frames(1000, 10.0, T0), trigger_at=set(range(300, 700, 30)))
    rec.flush()
    assert len(rec.events) >= 1
    m, msgs = read_clip(st, rec.events[0], tmp_path)
    cam = [t for tp, t in msgs if tp == "/camera/compressed"]
    assert cam[-1] - (T0 + 30.0) <= 30.0 + 1e-6                # never past max_event_s
    assert cam[-1] - (T0 + 30.0) > 20.0                        # but it did grow
    assert len(m["triggers"]) > 1


def test_rate_limit_but_operator_flag_always_passes(cfg, tmp_path):
    cfg["recorder"]["max_events_per_hour"] = 2
    rec, st, _ = build(cfg, tmp_path)
    t = T0
    for i in range(4):
        rec.push_frame(make_frames(1, t0=t)[0])
        out = rec.trigger(trig(), t)
        rec.close_event()
        t += 60
    assert len(rec.events) == 2 and rec.dropped_rate_limited == 2
    rec.push_frame(make_frames(1, t0=t)[0])
    assert rec.trigger(trig("operator_flag", 0), t) == "opened"


def test_event_manifest_is_signed_chained_and_clip_is_encrypted(cfg, tmp_path):
    rec, st, chain = build(cfg, tmp_path)
    feed(rec, make_frames(300, 10.0, T0), trigger_at={150})
    rec.flush()
    eid = rec.events[0]
    d = st.event_dir(eid)
    assert sorted(os.listdir(d)) == sorted(["event.json", "event.json.sig", f"{eid}.mcap.enc"])
    assert not any(f.endswith(".mcap") for f in os.listdir(rec.work))               # no plaintext left behind
    assert b"MCAP" not in open(os.path.join(d, f"{eid}.mcap.enc"), "rb").read(64)
    ok, why = sign.verify_file(os.path.join(d, "event.json"))
    assert ok, why
    m = st.manifest(eid)
    assert m["schema"] == "fsp.edge.event/0.1" and m["robot_id"] == "test-unit" and m["camera_info_known"] is True
    assert m["retention_until"] > m["created"]
    ok, why = chain.verify()
    assert ok and "1 entries" in why
    assert st.verify_event(eid) == (True, "ok")


def test_refuses_to_write_unsigned_event_when_signing_required(cfg, tmp_path):
    chain = sign.Chain(str(tmp_path / "c.jsonl"))
    st = Store(cfg["store"]["dir"], cfg["store"]["key_file"], 30, 512, 4, True, chain)
    rec = Recorder(cfg, st, None, chain, "u", "SIM", None, sign_required=True)
    feed(rec, make_frames(50, 10.0, T0), trigger_at={10})
    with pytest.raises(RuntimeError, match="signing is required"):
        rec.flush()


def test_unsigned_allowed_only_when_not_required(cfg, tmp_path):
    chain = sign.Chain(str(tmp_path / "c.jsonl"))
    st = Store(cfg["store"]["dir"], cfg["store"]["key_file"], 30, 512, 4, True, chain)
    rec = Recorder(cfg, st, None, chain, "u", "SIM", None, sign_required=False)
    feed(rec, make_frames(50, 10.0, T0), trigger_at={10})
    rec.flush()
    assert "event.json.sig" not in os.listdir(st.event_dir(rec.events[0]))
    assert chain.verify()[0]


def test_mcap_has_expected_channels_and_schemas(cfg, tmp_path):
    rec, st, _ = build(cfg, tmp_path)
    feed(rec, make_frames(200, 10.0, T0), trigger_at={100})
    rec.flush()
    m = st.manifest(rec.events[0])
    p = st.decrypt_to(rec.events[0], m["files"][0]["name"], str(tmp_path / "x.mcap"))
    r = make_reader(open(p, "rb"))
    s = r.get_summary()
    topics = {c.topic for c in s.channels.values()}
    assert {"/camera/compressed", "/camera_info", "/odom", "/detections/own", "/event"} <= topics
    assert {sc.name for sc in s.schemas.values()} >= {"foxglove.CompressedImage", "sensor_msgs/CameraInfo"}
    first = next(r.iter_messages(topics=["/camera/compressed"]))[2].data
    j = json.loads(first)
    assert j["format"] == "jpeg" and len(j["data"]) > 100
    ci = json.loads(next(r.iter_messages(topics=["/camera_info"]))[2].data)
    assert ci["width"] == 64 and ci["K"][0] == 50.0
