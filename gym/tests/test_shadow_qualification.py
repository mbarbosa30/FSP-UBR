"""Synthetic file fixtures exercise verification only. No robot, camera, or hub access."""
import base64
import hashlib
import json
import subprocess
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest

import shadow_qualification as q
import sign

NS = 10**9


def dump(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value))


def jsonl(path, rows):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("".join(json.dumps(r) + "\n" for r in rows))


def freeze(s):
    (s / "MANIFEST.sha256").write_text("".join(
        f"{q.digest(p)}  {p.relative_to(s)}\n" for p in sorted(s.rglob("*"))
        if p.is_file() and p.name not in ("MANIFEST.sha256", "CLOSED")))


@pytest.fixture
def bench(tmp_path):
    s = tmp_path / "session"
    model = tmp_path / "det.onnx"
    model.write_bytes(b"fixture, not an ONNX")
    sh = q.digest(model)
    ns = 1700000000 * NS
    version = "fixture-L4T"
    dump(s / "session.json", {"format": "fsp.field-session/2", "confidential": True, "started_ns": ns, "ended_ns": ns+50*NS,
                              "robot": "PRIVATE-ID", "versions": {"l4t": version}})
    (s / "CLOSED").touch()
    d = s / "qualification"
    pol = {"model_sha256": sh, "device_sha256": "d"*64, "robot": "PRIVATE-ID", "l4t": version, "ort": "fixture",
           "provider": "CPUExecutionProvider", "max_age_hours": 1, "min_window_s": 15, "min_completed_frames": 20,
           "max_p95_ms": 50, "max_drop_fraction": 0.15, "thermal_zone": "GPU", "max_temperature_c": 80,
           "max_thermal_gap_s": 10, "min_shift_s": 15, "max_clock_error_ms": 1, "throttle_counter": "/sys/test-counter", "rollback_target": "shadow_off"}
    dump(d / "policy.json", pol)
    run = {**{k: pol[k] for k in ("model_sha256", "device_sha256", "robot", "l4t", "ort", "provider", "throttle_counter")},
           "schema": "fsp.shadow-observation/1", "origin": "FIELD", "finished": True, "source": "live_mjpeg_clean",
           "started_ns": ns+NS, "ended_ns": ns+40*NS, "reason": "kill switch", "throttle_before": 4,
           "throttle_after": 4, "frames_processed": 20}
    dump(d / "run.json", run)
    dump(s / "shadow/status.json", {"detector": "onnx", "role": "shadow", "publishes": 0, "running": False, "robot_id": "PRIVATE-ID",
                                     "model_sha256": sh, "label": "FIELD", "stop_reason": "kill switch", "frames_processed": 20, "updated": ns/NS+39})
    cam = [{"seq": i, "capture_ns": ns+(i+3)*NS, "jpeg_sha256": hashlib.sha256(str(i).encode()).hexdigest()} for i in range(22)]
    jsonl(d / "camera.jsonl", [{"schema": "fsp.camera-capture/1", "robot": "PRIVATE-ID", "clock": "capture_unix_ns", "max_clock_error_ms": 1}] + cam)
    trace = [{"jpeg_sha256": c["jpeg_sha256"], "received_ns": c["capture_ns"]+5*10**6,
              "completed_ns": c["capture_ns"]+(35 if c["seq"] >= 20 else 20)*10**6 if c["seq"] != 3 else None,
              "reconnect_count": int(c["seq"] >= 10)} for c in cam if c["seq"] != 6]
    jsonl(d / "frames.jsonl", trace)
    jsonl(s / "system.jsonl", [{"t_ns": ns+i*NS, "temps_c": {"GPU": 70}} for i in (4, 14, 24, 34)])
    jsonl(s / "events.jsonl", [{"tag": "shadow_"+tag, "t_ns": ns+i*NS} for i, tag in ((11, "disconnect"), (13, "reconnect"), (39, "rollback"))])
    key = tmp_path / "operator.key"
    pub = base64.b64encode(sign.keygen(str(key))).decode()
    review = tmp_path / "review.json"

    def seal(**override):
        freeze(s)
        obj = q.template(s, model)
        obj.update(physical_target_confirmed=True, shift_held_out=True, complete_shift_reviewed=True, operator_approves_shadow_only=True,
                   reference_model_sha256="b"*64, shift_start_ns=ns+3*NS, shift_end_ns=ns+24*NS,
                   candidate_review_seconds=25, reference_review_seconds=60,
                   events=[{"id": "PRIVATE-INCIDENT", "true_event": True, "candidate_notifications": 1, "reference_notifications": 3}])
        dump(review, {**obj, **override})
        sign.sign_file(str(review), str(key))
    seal()
    def verify(**kwargs):
        return q.verify(s, model, review, kwargs.get("pub", pub), kwargs.get("now_ns", ns+60*NS))
    return s, model, review, seal, verify


def test_checked_private_shift_and_frame_accounting(bench):
    s, model, review, seal, verify = bench
    report = verify()
    assert report["outcome"] == "passed_shadow_only", report
    assert report["active_deployment_authorized"] is False
    checks = report["checks"]
    assert checks["end_to_end_latency"]["p95_ms"] == 35
    assert checks["dropped_frames"]["source_frames"] == 22
    assert checks["dropped_frames"]["not_received"] == checks["dropped_frames"]["budget_or_cadence_skips"] == 1
    assert checks["operator_shift"]["candidate"]["review_minutes"] == 25/60
    assert "PRIVATE-INCIDENT" not in json.dumps(report)
    assert verify(now_ns=1700005000*NS)["outcome"] == "incomplete"
    assert verify(pub=base64.b64encode(b"a"*32).decode())["outcome"] == "incomplete"
    review.write_text(review.read_text()+"\n")
    assert verify()["outcome"] == "incomplete"
    seal()
    model.write_bytes(b"different candidate")
    assert verify()["outcome"] == "incomplete"


@pytest.mark.parametrize("file,field,value,key,outcome", [
    ("qualification/run.json", "origin", "SIM", "target", "unknown"),
    ("qualification/run.json", "provider", "different provider", "target", "unknown"),
    ("qualification/run.json", "device_sha256", "e"*64, "target", "unknown"),
    ("qualification/run.json", "throttle_after", None, "thermals", "unknown"),
    ("qualification/run.json", "throttle_after", 5, "thermals", "fail"),
    ("qualification/policy.json", "max_p95_ms", 35, "end_to_end_latency", "fail"),
    ("qualification/policy.json", "max_drop_fraction", 0.05, "dropped_frames", "fail"),
    ("qualification/policy.json", "max_thermal_gap_s", 3, "thermals", "unknown"),
])
def test_failure_is_not_unknown_or_zero(bench, file, field, value, key, outcome):
    s, _, _, seal, verify = bench
    p = s / file
    dump(p, {**q.jsonfile(p), field: value})
    assert verify()["outcome"] == "incomplete"  # broken manifest, even before inspecting metrics
    seal()
    result = verify()
    assert result["checks"][key]["outcome"] == outcome and result["outcome"] != "passed_shadow_only"


def test_unstamped_feed_missing_drill_and_review(bench):
    s, _, _, seal, verify = bench
    (s / "qualification/camera.jsonl").unlink()
    (s / "events.jsonl").unlink()
    seal(events=[])
    report = verify()
    assert {k for k, c in report["checks"].items() if c["outcome"] == "unknown"} == {
        "end_to_end_latency", "dropped_frames", "disconnect_and_rollback", "operator_shift"}
    assert report["checks"]["thermals"]["outcome"] == "pass"
    seal(candidate_review_seconds=100)
    assert verify()["checks"]["operator_shift"]["outcome"] == "fail"


def test_stopping_is_not_restoring_a_pinned_previous_model(bench):
    s, _, _, seal, verify = bench
    d = s/"qualification"
    goal = "c"*64
    pol = q.jsonfile(d/"policy.json")
    dump(d/"policy.json", {**pol, "rollback_target": goal})
    seal()
    assert verify()["checks"]["disconnect_and_rollback"]["outcome"] == "unknown"
    run = q.jsonfile(d/"run.json")
    t = run["ended_ns"] + NS
    dump(d/"fallback/run.json", {**run, "started_ns": t, "ended_ns": t+NS, "model_sha256": goal, "frames_processed": 1, "reason": "max frames"})
    st = q.jsonfile(s/"shadow/status.json")
    dump(d/"fallback/status.json", {**st, "stop_reason": "max frames", "model_sha256": goal, "frames_processed": 1, "updated": t/NS+.5})
    jsonl(d/"fallback/frames.jsonl", [{"received_ns": t+1000, "completed_ns": t+3000}])
    seal()
    result = verify()["checks"]["disconnect_and_rollback"]
    assert result["outcome"] == "pass" and result["rollback_target"] == "previous_shadow_model"


def test_verify_cli_writes_private_incomplete_report(bench, tmp_path):
    s, model, review, _, _ = bench
    key = tmp_path / "operator.pub"
    out = tmp_path / "private" / "report.json"
    cmd = [sys.executable, q.__file__, "verify", "--model", str(model), "--session", str(s), "--review", str(review),
           "--trusted-pubkey", str(key), "--out", str(out)]
    p = subprocess.run(cmd, capture_output=True, text=True)
    assert p.returncode == 2 and p.stdout.strip() == "incomplete"  # historical fixture is stale
    assert out.stat().st_mode & 0o077 == 0
    assert q.jsonfile(out)["active_deployment_authorized"] is False
    for sub in ("web/assets", "gym", "simulator/dist"):
        with pytest.raises(ValueError):
            q.outside_public_artifacts(q.ROOT / sub / "report.json")


def test_observer_records_completion_and_skips_without_upload(tmp_path, monkeypatch):
    # Inject a sidecar, not a sensor simulator into production code. No network, keys or hardware.
    monkeypatch.syspath_prepend(str(q.ROOT))
    from edge import config, shadow
    import time
    s = tmp_path / "fake"
    model = tmp_path / "model.onnx"
    model.write_bytes(b"fixture")
    dump(s/"session.json", {"format": "fsp.field-session/2", "robot": "test"})
    pol = tmp_path / "policy.json"
    dump(pol, {"robot": "test", "model_sha256": q.digest(model), "l4t": "fixture", "device_sha256": "a"*64})
    cfg = {"robot_id": "test", "label": "FIELD", "source": {"kind": "mjpeg", "url": "http://localhost/clean"},
           "aux": {"rosbridge_url": None}, "reference": {"kind": "none"}, "detector": {"kind": "onnx", "model": str(model)},
           "shadow": {"status_file": str(s/"shadow/status.json"), "kill_switch_file": str(s/"shadow/KILL"),
                      "gpu_duty": .2, "max_fps": 2}}
    monkeypatch.setattr(config, "load", lambda _: cfg)
    monkeypatch.setitem(sys.modules, "onnxruntime", SimpleNamespace(__version__="fixture"))
    monkeypatch.setattr(q, "device_fingerprint", lambda: "a"*64)
    original = Path.read_text
    monkeypatch.setattr(Path, "read_text", lambda p, *a, **k: "fixture\n" if str(p) == "/etc/nv_tegra_release" else original(p, *a, **k))
    monkeypatch.setattr(q.os, "nice", lambda v: None)
    monkeypatch.setattr(q.signal, "signal", lambda *a: None)
    monkeypatch.setenv("FSP_MODEL_SHA256", "")
    class Sh:
        stats = {"frames_processed": 0}
        det = SimpleNamespace(provider="CPUExecutionProvider")
        def request_stop(self): pass
        def process(self, frame):
            self.stats["frames_processed"] += frame.jpeg == b"first"
        def run(self):
            for payload in (b"first", b"second"):
                self.process(SimpleNamespace(t=time.time(), jpeg=payload, meta={"reconnect_count": 0}))
            return {"reason": "max frames"}
    def build(cfg, uploader):
        assert uploader is False and cfg["shadow"]["max_frames"] == 2
        return Sh()
    monkeypatch.setattr(shadow, "build", build)
    args = SimpleNamespace(session=s, config=None, policy=pol, max_frames=2, throttle_counter=None)
    q.observe(args)
    frames = q.lines(s/"qualification/frames.jsonl")
    assert frames[0]["completed_ns"] >= frames[0]["received_ns"] and frames[1]["completed_ns"] is None
    assert "first" not in json.dumps(frames)
    obs = q.jsonfile(s/"qualification/run.json")
    assert obs["model_sha256"] == q.digest(model) and obs["finished"] and obs["frames_processed"] == 1
    with pytest.raises(FileExistsError):  # preserve evidence on retries
        q.observe(args)
    cfg["source"]["kind"] = "synthetic"
    with pytest.raises(ValueError):
        q.observe(args)
