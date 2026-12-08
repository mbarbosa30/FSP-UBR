import base64
import io
import json
import os
import tarfile

import pytest

from edge import sign
from edge.ota import OtaError, OtaManager, ProbeHealth, build_bundle, docked_idle_from_file, read_tegra_release, verify_bundle

FACTS = {"l4t": "39.2.1", "tensorrt": "10.16.1.11", "gpu_arch": "sm87"}
ENGINES = [{"file": "engine_trt1016_sm87.plan", "tensorrt": "10.16.1.11", "gpu_arch": "sm87", "l4t": "39.2.1"},
           {"file": "engine_trt1014_sm87.plan", "tensorrt": "10.14.0.1", "gpu_arch": "sm87"}]


def payload(tmp_path, name, version="1.0.0"):
    d = tmp_path / name
    d.mkdir()
    (d / "config.yaml").write_text(f"version: {version}\n")
    (d / "sbom.json").write_text(json.dumps({"components": [{"name": "engine", "version": version}]}))
    (d / "engine_trt1016_sm87.plan").write_bytes(b"PLAN-A" * 100)
    (d / "engine_trt1014_sm87.plan").write_bytes(b"PLAN-B" * 100)
    return str(d)


@pytest.fixture
def rel(tmp_path):
    ks = sign.KeyStore(str(tmp_path / "relkey"))
    ks.generate()
    return ks


def bundle(tmp_path, rel, version, rings=("shadow", "canary", "fleet"), engines=ENGINES, name=None):
    src = payload(tmp_path, name or f"p{version}", version)
    out = str(tmp_path / f"b{version}.tar")
    build_bundle(src, out, version, rel.seed(), rings, engines)
    return out


def pub(ks):
    return base64.b64encode(ks.public()).decode()


def mgr(tmp_path, rel, ring="shadow", facts=FACTS, **kw):
    return OtaManager(str(tmp_path / "ota"), [pub(rel)], ring, facts, chain=sign.Chain(str(tmp_path / "chain.jsonl")), label="SIM", **kw)


OK_GATE = lambda: (True, "docked and idle")  # noqa: E731
HEALTHY = lambda d: (True, {"fps": 2.0})     # noqa: E731


class Recorder:
    def __init__(self):
        self.activated = []

    def __call__(self, d):
        self.activated.append(os.path.basename(d))


# ---------------------------------------------------------------- verification
def test_verify_accepts_a_good_bundle_and_picks_the_engine_for_this_unit(tmp_path, rel):
    b = bundle(tmp_path, rel, "1.0.0")
    man, eng = verify_bundle(b, [pub(rel)], FACTS, None, "shadow")
    assert man["version"] == "1.0.0" and eng["file"] == "engine_trt1016_sm87.plan"
    _, eng2 = verify_bundle(b, [pub(rel)], {**FACTS, "tensorrt": "10.14.0.1", "l4t": "39.1.0"}, None, "shadow")
    assert eng2["file"] == "engine_trt1014_sm87.plan"


def test_refuses_when_no_engine_matches_tensorrt_or_gpu(tmp_path, rel):
    b = bundle(tmp_path, rel, "1.0.0")
    with pytest.raises(OtaError, match="only runs where it was built"):
        verify_bundle(b, [pub(rel)], {**FACTS, "tensorrt": "10.9.0.0"}, None, "shadow")
    with pytest.raises(OtaError, match="only runs where it was built"):
        verify_bundle(b, [pub(rel)], {**FACTS, "gpu_arch": "sm72"}, None, "shadow")
    with pytest.raises(OtaError):
        verify_bundle(b, [pub(rel)], {}, None, "shadow")          # unknown platform: cannot show it fits, so refuse


def test_refuses_untrusted_key_and_no_pinned_keys(tmp_path, rel):
    b = bundle(tmp_path, rel, "1.0.0")
    other = sign.KeyStore(str(tmp_path / "other"))
    other.generate()
    with pytest.raises(OtaError, match="not trusted"):
        verify_bundle(b, [pub(other)], FACTS, None, "shadow")
    with pytest.raises(OtaError, match="no trusted public keys"):
        verify_bundle(b, [], FACTS, None, "shadow")


def _rewrite(src, dst, edit):
    with tarfile.open(src) as t, tarfile.open(dst, "w") as o:
        for m in t.getmembers():
            data = t.extractfile(m).read()
            data = edit(m.name, data)
            if data is None:
                continue
            m.size = len(data)
            o.addfile(m, io.BytesIO(data))


def test_payload_tamper_is_caught_even_though_the_signature_is_valid(tmp_path, rel):
    b = bundle(tmp_path, rel, "1.0.0")
    bad = str(tmp_path / "bad.tar")
    _rewrite(b, bad, lambda n, d: d + b"x" if n == "payload/config.yaml" else d)
    with pytest.raises(OtaError, match="config.yaml does not match"):
        verify_bundle(bad, [pub(rel)], FACTS, None, "shadow")


def test_manifest_tamper_breaks_the_signature(tmp_path, rel):
    b = bundle(tmp_path, rel, "1.0.0")
    bad = str(tmp_path / "bad.tar")

    def edit(n, d):
        if n == "manifest.json":
            j = json.loads(d)
            j["rings"] = ["shadow", "canary", "fleet", "everything"]
            return json.dumps(j, indent=1, sort_keys=True).encode()
        return d
    _rewrite(b, bad, edit)
    with pytest.raises(OtaError, match="signature"):
        verify_bundle(bad, [pub(rel)], FACTS, None, "shadow")


def test_missing_payload_file_and_missing_sbom(tmp_path, rel):
    b = bundle(tmp_path, rel, "1.0.0")
    bad = str(tmp_path / "bad.tar")
    _rewrite(b, bad, lambda n, d: None if n == "payload/config.yaml" else d)
    with pytest.raises(OtaError, match="missing"):
        verify_bundle(bad, [pub(rel)], FACTS, None, "shadow")
    src = payload(tmp_path, "nosbom")
    os.remove(os.path.join(src, "sbom.json"))
    with pytest.raises(OtaError, match="sbom"):
        build_bundle(src, str(tmp_path / "x.tar"), "1.0.0", rel.seed())


def test_path_traversal_member_is_refused(tmp_path, rel):
    b = bundle(tmp_path, rel, "1.0.0")
    bad = str(tmp_path / "bad.tar")
    with tarfile.open(b) as t, tarfile.open(bad, "w") as o:
        for m in t.getmembers():
            o.addfile(m, io.BytesIO(t.extractfile(m).read()))
        evil = tarfile.TarInfo("payload/../../evil")
        evil.size = 1
        o.addfile(evil, io.BytesIO(b"x"))
    with pytest.raises(OtaError, match="unsafe"):
        verify_bundle(bad, [pub(rel)], FACTS, None, "shadow")


def test_symlink_member_is_refused(tmp_path, rel):
    b = bundle(tmp_path, rel, "1.0.0")
    bad = str(tmp_path / "bad.tar")
    with tarfile.open(b) as t, tarfile.open(bad, "w") as o:
        for m in t.getmembers():
            o.addfile(m, io.BytesIO(t.extractfile(m).read()))
        ln = tarfile.TarInfo("payload/link")
        ln.type, ln.linkname = tarfile.SYMTYPE, "/etc/passwd"
        o.addfile(ln)
    with pytest.raises(OtaError, match="unsafe"):
        verify_bundle(bad, [pub(rel)], FACTS, None, "shadow")


def test_ring_gate_and_downgrade_and_same_version(tmp_path, rel):
    b = bundle(tmp_path, rel, "1.1.0", rings=("shadow",))
    with pytest.raises(OtaError, match="not enabled for ring 'canary'"):
        verify_bundle(b, [pub(rel)], FACTS, None, "canary")
    verify_bundle(b, [pub(rel)], FACTS, None, "shadow")
    with pytest.raises(OtaError, match="not newer"):
        verify_bundle(b, [pub(rel)], FACTS, "1.1.0", "shadow")
    with pytest.raises(OtaError, match="not newer"):
        verify_bundle(b, [pub(rel)], FACTS, "2.0.0", "shadow")
    verify_bundle(b, [pub(rel)], FACTS, "2.0.0", "shadow", allow_downgrade=True)
    b10 = bundle(tmp_path, rel, "1.10.0", name="v110")
    assert verify_bundle(b10, [pub(rel)], FACTS, "1.9.0", "shadow")[0]["version"] == "1.10.0"   # numeric, not text, compare


# ---------------------------------------------------------------- install, switch, health, rollback
def test_first_install_goes_to_slot_a_and_switches_atomically(tmp_path, rel):
    m, act = mgr(tmp_path, rel), Recorder()
    res = m.install(bundle(tmp_path, rel, "1.0.0"), OK_GATE, act, HEALTHY)
    assert res["result"] == "installed" and res["slot"] == "A"
    link = tmp_path / "ota" / "current"
    assert os.path.islink(link) and os.readlink(link) == os.path.join("slots", "A")
    assert m.current_version() == "1.0.0" and act.activated == ["A"]
    slot = tmp_path / "ota" / "slots" / "A"
    assert (slot / "config.yaml").exists() and (slot / "release.json").exists()
    assert json.load(open(slot / "selected_engine.json"))["file"] == "engine_trt1016_sm87.plan"
    assert not (slot / "engine_trt1014_sm87.plan").exists()                  # the other platform's plan is not installed
    assert sorted(os.listdir(tmp_path / "ota" / "slots")) == ["A"]            # no staging leftovers


def test_second_install_uses_slot_b_and_keeps_a_for_rollback(tmp_path, rel):
    m, act = mgr(tmp_path, rel), Recorder()
    m.install(bundle(tmp_path, rel, "1.0.0"), OK_GATE, act, HEALTHY)
    res = m.install(bundle(tmp_path, rel, "1.1.0"), OK_GATE, act, HEALTHY)
    assert res["slot"] == "B" and m.current_version() == "1.1.0"
    st = m.state()
    assert st["active"] == "B" and st["previous"] == "A" and st["pending"] is None
    assert (tmp_path / "ota" / "slots" / "A" / "config.yaml").read_text() == "version: 1.0.0\n"
    back = m.rollback(act)
    assert back["to"] == "A" and m.current_version() == "1.0.0" and act.activated[-1] == "A"


def test_failed_health_check_rolls_back_to_the_old_slot_and_blocks_a_retry(tmp_path, rel):
    m, act = mgr(tmp_path, rel), Recorder()
    m.install(bundle(tmp_path, rel, "1.0.0"), OK_GATE, act, HEALTHY)
    res = m.install(bundle(tmp_path, rel, "1.1.0"), OK_GATE, act, lambda d: (False, {"failed": ["fps"], "fps": 0.0}))
    assert res["result"] == "rolled_back" and res["to"] == "A"
    assert os.readlink(tmp_path / "ota" / "current") == os.path.join("slots", "A")
    assert m.current_version() == "1.0.0"
    assert act.activated == ["A", "B", "A"]                                  # old slot was restarted after the failed new one
    assert "1.1.0" in m.state()["bad_versions"] and m.state()["pending"] is None
    with pytest.raises(OtaError, match="failed its health check"):
        m.install(bundle(tmp_path, rel, "1.1.0", name="again"), OK_GATE, act, HEALTHY)
    assert m.install(bundle(tmp_path, rel, "1.2.0"), OK_GATE, act, HEALTHY)["result"] == "installed"   # a newer fix goes through


def test_exception_in_activate_or_health_also_rolls_back(tmp_path, rel):
    m = mgr(tmp_path, rel)
    m.install(bundle(tmp_path, rel, "1.0.0"), OK_GATE, Recorder(), HEALTHY)

    def boom(d):
        if os.path.basename(d) == "B":
            raise RuntimeError("service did not start")
    res = m.install(bundle(tmp_path, rel, "1.1.0"), OK_GATE, boom, HEALTHY)
    assert res["result"] == "rolled_back" and "service did not start" in res["reason"]
    assert m.current_version() == "1.0.0"
    res = m.install(bundle(tmp_path, rel, "1.2.0"), OK_GATE, Recorder(), lambda d: 1 / 0)
    assert res["result"] == "rolled_back" and m.current_version() == "1.0.0"


def test_first_install_failing_health_leaves_no_current_release(tmp_path, rel):
    m = mgr(tmp_path, rel)
    res = m.install(bundle(tmp_path, rel, "1.0.0"), OK_GATE, Recorder(), lambda d: (False, {}))
    assert res["result"] == "rolled_back" and res["to"] is None and "sidecar stays off" in res["reason"]
    assert not os.path.lexists(tmp_path / "ota" / "current")


def test_install_refused_unless_docked_and_idle(tmp_path, rel):
    m, act = mgr(tmp_path, rel), Recorder()
    with pytest.raises(OtaError, match="docked and idle"):
        m.install(bundle(tmp_path, rel, "1.0.0"), lambda: (False, "on patrol"), act, HEALTHY)
    assert act.activated == [] and m.current_version() is None
    assert not os.path.lexists(tmp_path / "ota" / "current")
    marker = tmp_path / "DOCKED_IDLE"
    gate = docked_idle_from_file(str(marker))
    assert gate()[0] is False                                                # safe default: no marker, no install
    marker.write_text('{"docked":true,"idle":true,"timestamp":9999999999}')
    assert gate()[0] is False and "not integrated" in gate()[1]


def test_interrupted_switch_is_recovered_by_rolling_back(tmp_path, rel):
    m = mgr(tmp_path, rel)
    m.install(bundle(tmp_path, rel, "1.0.0"), OK_GATE, Recorder(), HEALTHY)
    # Simulate a power cut after the switch but before the health verdict: the install function never returns.
    class Crash(BaseException):
        pass

    def crash(d):
        raise Crash()
    with pytest.raises(Crash):
        m.install(bundle(tmp_path, rel, "1.1.0"), OK_GATE, crash, HEALTHY)
    assert m.state()["pending"] is not None and os.readlink(tmp_path / "ota" / "current").endswith("B")
    m2 = mgr(tmp_path, rel)                                                  # a fresh process at the next boot
    act = Recorder()
    res = m2.recover(act)
    assert res["result"] == "rolled_back" and m2.current_version() == "1.0.0" and act.activated == ["A"]
    assert m2.recover(act) is None                                           # nothing pending any more


def test_install_refuses_while_a_switch_is_pending(tmp_path, rel):
    m = mgr(tmp_path, rel)
    m.install(bundle(tmp_path, rel, "1.0.0"), OK_GATE, Recorder(), HEALTHY)
    st = m.state()
    st["pending"] = {"slot": "B", "previous": "A", "since": 0}
    m._save(st)
    with pytest.raises(OtaError, match="pending"):
        m.install(bundle(tmp_path, rel, "1.1.0"), OK_GATE, Recorder(), HEALTHY)


def test_ota_actions_are_in_the_hash_chain(tmp_path, rel):
    m = mgr(tmp_path, rel)
    m.install(bundle(tmp_path, rel, "1.0.0"), OK_GATE, Recorder(), HEALTHY)
    m.install(bundle(tmp_path, rel, "1.1.0"), OK_GATE, Recorder(), lambda d: (False, {}))
    steps = [json.loads(l)["step"] for l in open(tmp_path / "chain.jsonl")]
    assert steps == ["edge.ota.switch", "edge.ota.commit", "edge.ota.switch", "edge.ota.rollback"]
    assert sign.Chain(str(tmp_path / "chain.jsonl")).verify()[0]


# ---------------------------------------------------------------- staged rollout rings
def test_staged_rollout_shadow_robot_then_canary_then_fleet(tmp_path, rel):
    for d in "scf":
        (tmp_path / d).mkdir()
    shadow_robot = mgr(tmp_path / "s", rel, ring="shadow")
    canary_robot = mgr(tmp_path / "c", rel, ring="canary")
    fleet_robot = mgr(tmp_path / "f", rel, ring="fleet")
    stage1 = bundle(tmp_path, rel, "2.0.0", rings=("shadow",), name="r1")
    for r, ok in ((shadow_robot, True), (canary_robot, False), (fleet_robot, False)):
        if ok:
            assert r.install(stage1, OK_GATE, Recorder(), HEALTHY)["result"] == "installed"
        else:
            with pytest.raises(OtaError, match="not enabled for ring"):
                r.install(stage1, OK_GATE, Recorder(), HEALTHY)
    stage2 = bundle(tmp_path, rel, "2.0.1", rings=("shadow", "canary"), name="r2")      # promotion = re-signed with a wider ring list
    assert canary_robot.install(stage2, OK_GATE, Recorder(), HEALTHY)["result"] == "installed"
    with pytest.raises(OtaError, match="not enabled for ring"):
        fleet_robot.install(stage2, OK_GATE, Recorder(), HEALTHY)
    stage3 = bundle(tmp_path, rel, "2.0.2", rings=("shadow", "canary", "fleet"), name="r3")
    assert fleet_robot.install(stage3, OK_GATE, Recorder(), HEALTHY)["result"] == "installed"


# ---------------------------------------------------------------- health probe and device facts
def write_status(path, **kw):
    json.dump({"fps": 1.0, "p95_latency_ms": 100.0, "restarts": 0, **kw}, open(path, "w"))


def test_probe_health_thresholds_and_stale_status(tmp_path):
    sf = str(tmp_path / "status.json")
    hc = {"min_fps": 0.5, "max_p95_latency_ms": 400, "max_crashes": 0, "settle_s": 30}
    clock = {"t": 1000.0}
    slept = []

    slot = tmp_path / "slot"; slot.mkdir()
    json.dump({"version": "2.0.0", "model_sha256": "a" * 64}, open(slot / "release.json", "w"))
    def mk(**kw):
        write_status(sf, updated=clock["t"] + 31, release_version="2.0.0", model_sha256="a" * 64, **kw)
        return ProbeHealth(sf, hc, sleep=lambda s: slept.append(s), clock=lambda: clock["t"])
    assert mk()(str(slot))[0] is True and slept == [30]
    assert mk(fps=0.1)(str(slot))[1]["failed"] == ["fps"]
    assert mk(p95_latency_ms=900.0)(str(slot))[1]["failed"] == ["latency"]
    assert mk(restarts=2)(str(slot))[1]["failed"] == ["crashes"]
    write_status(sf, updated=clock["t"] - 5)                                   # written before the switch: sidecar is not running
    ok, d = ProbeHealth(sf, hc, sleep=lambda s: None, clock=lambda: clock["t"])(str(slot))
    assert not ok and "stale" in d["error"]
    os.remove(sf)
    assert not ProbeHealth(sf, hc, sleep=lambda s: None, clock=lambda: clock["t"])(str(slot))[0]


def test_read_tegra_release(tmp_path):
    p = tmp_path / "nv_tegra_release"
    p.write_text("# R39 (release), REVISION: 2.1, GCID: 12345, BOARD: generic, EABI: aarch64\n")
    assert read_tegra_release(str(p)) == "39.2.1"
    assert read_tegra_release(str(tmp_path / "missing")) is None
