import json
import os

import pytest

from conftest import make_frames
from edge import sign
from edge.recorder import Recorder
from edge.store import Store
from edge.uploader import (FolderTarget, TargetError, Uploader, allowed, assert_private_target, meta_record)

T0 = 1_800_000_000.0


@pytest.fixture
def world(cfg, tmp_path):
    """A store with two events (priority 1 and 3), an uploader on a folder target, and a fixed clock."""
    ks = sign.KeyStore(cfg["signing"]["key_dir"])
    ks.generate()
    chain = sign.Chain(str(tmp_path / "state" / "chain.jsonl"))
    st = Store(cfg["store"]["dir"], cfg["store"]["key_file"], 30, 512, 4, True, chain)
    rec = Recorder(cfg, st, ks, chain, "test-unit", "SIM", None)
    import numpy as np
    from edge.common import Frame, to_jpeg
    rng = np.random.default_rng(1)
    for base, kind, prio in ((0, "priority_class", 1), (100, "rare_class", 3)):
        for i in range(200):                       # noisy frames so the clip is big enough to need several chunks
            j = to_jpeg(rng.integers(0, 255, (48, 64, 3), dtype=np.uint8))
            f = Frame(base * 10 + i, T0 + base + i / 10.0, j)
            rec.push_frame(f)
            if i == 100:
                rec.trigger([{"kind": kind, "priority": prio, "detail": {"score": 0.5}}], f.t)
        rec.flush()
    target = FolderTarget(str(tmp_path / "outbox"))
    clock = {"t": T0 + 1000}
    up = Uploader(cfg, st, target, clock=lambda: clock["t"])
    for e in rec.events:
        up.enqueue_event(e)
    return {"up": up, "st": st, "target": target, "events": rec.events, "cfg": cfg, "clock": clock, "tmp": tmp_path}


def delivered(target):
    out = {}
    for d in os.listdir(target.root):
        p = os.path.join(target.root, d)
        if d != ".partial" and os.path.isdir(p):
            out[d] = sorted(os.listdir(p))
    return out


# ---------------------------------------------------------------- pure policy
@pytest.mark.parametrize("kind,link,approved,expect", [
    ("clip", "lte", False, False), ("clip", "lte", True, False),            # never over LTE, even approved
    ("clip", "lora", True, False),
    ("clip", "wifi", False, False), ("clip", "wifi", True, True),
    ("clip", "wifi_dock", False, True),
    ("clip", "offline", True, False),
    ("meta", "lora", True, False), ("meta", "lte", False, True), ("meta", "wifi_dock", False, True),
    ("heartbeat", "lora", False, True), ("alert", "lora", False, True), ("heartbeat", "lte", False, True),
    ("heartbeat", "offline", False, False),
])
def test_policy_matrix(cfg, kind, link, approved, expect):
    assert allowed(kind, link, approved, 100, cfg)[0] is expect


def test_lora_size_cap_and_lte_meta_cap(cfg):
    assert not allowed("heartbeat", "lora", False, cfg["uploader"]["lora_max_bytes"] + 1, cfg)[0]
    assert not allowed("meta", "lte", False, cfg["uploader"]["meta_max_bytes"] + 1, cfg)[0]


def test_meta_record_fits_and_has_no_imagery_or_boxes(world):
    m = world["st"].manifest(world["events"][0])
    sig = json.load(open(os.path.join(world["st"].event_dir(world["events"][0]), "event.json.sig")))
    rec = meta_record(m, "ab" * 32, sig, 4096)
    assert len(json.dumps(rec, separators=(",", ":"))) <= 4096
    assert "box" not in json.dumps(rec) and "data" not in rec and rec["clip_sha256"] == m["files"][0]["sha256"]


# ---------------------------------------------------------------- end to end per link
def test_lte_sends_event_records_only_never_the_clip(world):
    res = world["up"].run_once("lte")
    assert {k for _, k, _, _ in res["sent"]} == {"meta"} and len(res["sent"]) == 2
    d = delivered(world["target"])
    assert all(f.endswith(".meta.json") for files in d.values() for f in files)
    assert not any(f.endswith(".mcap") for files in d.values() for f in files)
    assert any(r[2] == "clips are never sent over LTE" for r in res["skipped"])


def test_lora_sends_only_heartbeat_and_alert(world):
    up = world["up"]
    up.enqueue_heartbeat({"r": "u", "t": 1})
    up.enqueue_alert({"a": "ota_rollback"})
    res = up.run_once("lora")
    assert sorted(k for _, k, _, _ in res["sent"]) == ["alert", "heartbeat"]
    assert not any(d != "_health" for d in delivered(world["target"]))


def test_offline_sends_nothing(world):
    assert world["up"].run_once("offline")["sent"] == []


def test_wifi_clip_waits_for_operator_approval(world):
    up = world["up"]
    res = up.run_once("wifi")
    assert {k for _, k, _, _ in res["sent"]} == {"meta"}
    assert up.approve(world["events"][0]) == 1
    res = up.run_once("wifi")
    assert [e for _, k, e, _ in res["sent"] if k == "clip"] == [world["events"][0]]
    assert not any(f.endswith(".mcap") for f in delivered(world["target"]).get(world["events"][1], []))


def test_dock_wifi_sends_clips_in_priority_order_and_target_verifies(world):
    up, tgt = world["up"], world["target"]
    res = up.run_once("wifi_dock")
    clips = [e for _, k, e, _ in res["sent"] if k == "clip"]
    assert clips == world["events"]                            # priority 1 before priority 3
    for e in world["events"]:
        files = delivered(tgt)[e]
        assert any(f.endswith(".mcap") for f in files) and "event.json" in files
        ok, why = sign.verify_event(os.path.join(tgt.root, e, "event.json"))
        assert ok, why                                          # the receiver can verify signature and hashes by itself
    assert up.run_once("wifi_dock")["sent"] == []              # nothing left; idempotent


def test_priority_order_beats_arrival_order(world):
    up = world["up"]
    up.enqueue_alert({"late": "but urgent"})
    first = up.pending()[0]
    assert first[2] == "alert"                                  # alert (0) before event priority 1 and 3


def test_link_file_selects_the_link(world):
    cfg = world["cfg"]
    os.makedirs(os.path.dirname(cfg["uploader"]["link_file"]), exist_ok=True)
    open(cfg["uploader"]["link_file"], "w").write("lte\n")
    assert world["up"].current_link() == "lte"
    open(cfg["uploader"]["link_file"], "w").write("garbage\n")
    assert world["up"].current_link() == "offline"


# ---------------------------------------------------------------- budget
def test_daily_budget_limits_lte_and_resets_next_day(world):
    up, cfg = world["up"], world["cfg"]
    for i in range(50):
        up.enqueue_alert({"i": i, "pad": "x" * 100})
    cfg["uploader"]["budget_mb_per_day"]["lte"] = 0.001         # ~1 KB
    cfg["uploader"]["reserve_mb"] = 0
    r1 = up.run_once("lte")
    assert 0 < len(r1["sent"]) < 52 and any(s[2] == "daily budget" for s in r1["skipped"])
    assert up.used("lte") <= 0.001 * 1024 * 1024
    world["clock"]["t"] += 86400
    r2 = up.run_once("lte")
    assert len(r2["sent"]) > 0                                  # a new UTC day, a new budget


def test_operator_flag_may_use_the_reserve(world):
    up, cfg = world["up"], world["cfg"]
    cfg["uploader"]["budget_mb_per_day"]["lte"] = 0.0001
    cfg["uploader"]["reserve_mb"] = 1
    assert up.budget_left("lte", 0, T0) > up.budget_left("lte", 1, T0)
    assert up.budget_left("wifi_dock", 5, T0) is None           # unlimited


# ---------------------------------------------------------------- resumable
class Flaky(FolderTarget):
    def __init__(self, root, fail_after):
        super().__init__(root)
        self.fail_after, self.writes, self.offsets = fail_after, 0, []

    def write(self, event_id, name, offset, data):
        if name.endswith(".mcap"):
            self.writes += 1
            if self.fail_after is not None and self.writes > self.fail_after:
                raise TargetError("link dropped")
            self.offsets.append((event_id, offset))
        super().write(event_id, name, offset, data)


def test_clip_upload_resumes_from_the_stored_offset(world, cfg):
    tgt = Flaky(str(world["tmp"] / "flaky"), fail_after=2)
    up = Uploader(cfg, world["st"], tgt, clock=lambda: T0 + 1000)
    e = world["events"][0]                                       # the fixture already queued it (same queue database)
    r1 = up.run_once("wifi_dock")
    assert r1["error"] and "link dropped" in r1["error"]
    part = os.path.join(tgt.root, ".partial", f"{e}__{e}.mcap.part")
    assert os.path.exists(part) and os.path.getsize(part) > 0
    stored = os.path.getsize(part)
    tgt.fail_after = None
    tgt.offsets.clear()
    r2 = up.run_once("wifi_dock")
    assert r2["error"] is None
    mine = [o for ev, o in tgt.offsets if ev == e]
    assert mine[0] == stored                                     # resumed, did not start again at 0
    m = world["st"].manifest(e)
    assert sign.sha256_file(os.path.join(tgt.root, e, m["files"][0]["name"])) == m["files"][0]["sha256"]
    assert len(mine) < -(-m["files"][0]["bytes"] // (4 * 1024))   # fewer writes than a full upload would take


def test_corrupt_partial_is_rejected_by_hash_and_restarted(world, cfg):
    tgt = FolderTarget(str(world["tmp"] / "bad"))
    up = Uploader(cfg, world["st"], tgt, clock=lambda: T0 + 1000)
    e = world["events"][0]
    m = world["st"].manifest(e)
    f = m["files"][0]
    tgt.begin(e, f["name"], f["bytes"], f["sha256"])
    tgt.write(e, f["name"], 0, b"\x00" * f["bytes"])             # wrong bytes, right length, already "stored"
    res = up.run_once("wifi_dock")
    assert res["error"] and "mismatch" in res["error"]
    assert not os.path.exists(os.path.join(tgt.root, e, f["name"]))
    res2 = up.run_once("wifi_dock")                              # the bad partial was dropped, so this one succeeds
    assert res2["error"] is None
    assert sign.sha256_file(os.path.join(tgt.root, e, f["name"])) == f["sha256"]


def test_queue_survives_a_restart(world, cfg):
    up2 = Uploader(cfg, world["st"], world["target"], clock=lambda: T0 + 1000)
    assert len(up2.pending()) == len(world["up"].pending()) == 4


# ---------------------------------------------------------------- never the public Worker
@pytest.mark.parametrize("url", ["https://fsp-ubr.marco-149.workers.dev/api/ingest", "https://x.pages.dev/", "https://me.github.io/a",
                                 "", "not a url"])
def test_public_hosts_are_refused(url):
    with pytest.raises(ValueError):
        assert_private_target(url)


def test_private_host_is_accepted():
    assert_private_target("https://storage.example.internal/edge")
    assert_private_target("https://10.0.0.5:9000/bucket")


def test_unknown_target_kind_is_not_silently_accepted(world):
    from edge.uploader import build_target
    with pytest.raises(NotImplementedError):
        build_target({"kind": "https", "url": "https://fsp-ubr.marco-149.workers.dev"})
