import hashlib
import json
import sys
from pathlib import Path

GYM = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(GYM))
import field_session


def _session(root):
    root.mkdir()
    session = {"format": "fsp.field-session/2", "robot": "r1", "started": "2026-12-09T00:00:00Z",
               "duration_s": 1, "streams": {}, "clocks": {}}
    raw = json.dumps(session).encode()
    (root / "session.json").write_bytes(raw)
    (root / "events.jsonl").write_text("")
    (root / "CLOSED").write_text("2026-12-09T00:00:01Z\n")
    (root / "ARRIVED").write_text("")
    (root / "MANIFEST.sha256").write_text(
        f"{hashlib.sha256(raw).hexdigest()}  session.json\n"
        f"{hashlib.sha256(b'').hexdigest()}  events.jsonl\n"
    )
    return root


def test_verified_arrival_and_complete_manifest_are_required(tmp_path):
    s = _session(tmp_path / "session")
    ses, n = field_session.require_arrived_session(str(s))
    assert ses["format"] == "fsp.field-session/2"
    assert n == 2


def test_processing_refuses_session_before_dgx_arrival(tmp_path):
    s = _session(tmp_path / "session")
    (s / "ARRIVED").unlink()
    try:
        field_session.process(str(s))
        assert False, "must reject unarrived session"
    except ValueError as e:
        assert "ARRIVED marker missing" in str(e)
    assert not (s / "fsp").exists()


def test_processing_refuses_modified_raw_file(tmp_path):
    s = _session(tmp_path / "session")
    (s / "events.jsonl").write_text('{"tag":"tampered"}\n')
    try:
        field_session.process(str(s))
        assert False, "must reject changed source file"
    except ValueError as e:
        assert "SHA-256 mismatch" in str(e)


def test_manifest_rejects_path_traversal_and_duplicate_entries(tmp_path):
    s = _session(tmp_path / "session")
    good = hashlib.sha256((s / "session.json").read_bytes()).hexdigest()
    (s / "MANIFEST.sha256").write_text(
        f"{good}  session.json\n{good}  ../outside.json\n{good}  session.json\n"
    )
    n, bad = field_session.verify(str(s))
    assert n == 3
    assert any("unsafe relative path" in x for x in bad)
    assert any("duplicate path" in x for x in bad)


def test_manifest_rejects_unlisted_raw_file(tmp_path):
    s = _session(tmp_path / "session")
    (s / "extra.json").write_text("{}")
    _, bad = field_session.verify(str(s))
    assert any("not covered by MANIFEST" in x for x in bad)


def test_arrived_session_requires_closed_and_supported_format(tmp_path):
    s = _session(tmp_path / "session")
    (s / "CLOSED").unlink()
    try:
        field_session.require_arrived_session(str(s))
        assert False, "must reject open session"
    except ValueError as e:
        assert "not closed" in str(e)


def test_navigation_energy_separates_discharge_and_charge_and_does_not_invent_slip():
    # Normalized current: negative discharges, positive charges. 24 V × 2 A × 60 s = 0.8 Wh.
    d = {
        "odom": [(0, 0.0, 0.0, 0.25), (60_000_000_000, 15.0, 0.0, 0.25)],
        "bat": [(0, 24.0, -2.0, 0.8), (60_000_000_000, 24.0, -2.0, 0.8)],
        "cmd": [(0, 0.30), (60_000_000_000, 0.30)],
        "imu": [],
    }
    rows = field_session.stretches(d, [])
    assert len(rows) == 1
    assert rows[0]["wh"] == 0.8
    assert rows[0]["wh_discharge"] == 0.8
    assert rows[0]["wh_charge"] == 0.0
    assert rows[0]["command_tracking_error_mps"] == 0.05
    assert rows[0]["slip"] is None
    assert "wheel radius" in rows[0]["slip_status"]

    d["bat"] = [(0, 24.0, 1.0, 0.8), (60_000_000_000, 24.0, 1.0, 0.8)]
    charging = field_session.stretches(d, [])[0]
    assert charging["wh_discharge"] == 0.0
    assert charging["wh_charge"] == 0.4


def test_manifest_rejects_symlinked_raw_file(tmp_path):
    s = _session(tmp_path / "session")
    target = tmp_path / "outside.txt"
    target.write_text("external")
    link = s / "external.txt"
    link.symlink_to(target)
    digest = hashlib.sha256(target.read_bytes()).hexdigest()
    with (s / "MANIFEST.sha256").open("a") as out:
        out.write(f"{digest}  external.txt\\n")
    _, bad = field_session.verify(str(s))
    assert any("symlink is not allowed" in x or "not a regular non-symlink" in x for x in bad)


def test_v2_field_aggregate_is_private_and_never_claims_clock_calibration(tmp_path):
    import hashlib

    session = tmp_path / "r1-20261209"
    session.mkdir()
    (session / "ARRIVED").write_text("")
    (session / "events.jsonl").write_text(
        '{"tag":"sync","t_ns":1000000000}\\n{"tag":"sync","t_ns":2000000000}\\n'
    )
    manifest_sha = hashlib.sha256(b"verified source manifest").hexdigest()

    class Hub:
        def __init__(self):
            self.world = []
            self.calibrations = []

        def publish_world_snapshot(self, record):
            self.world.append(record)

        def publish_clock_calibration(self, record):
            self.calibrations.append(record)

    hub = Hub()
    check = {
        "site": "SANTA-MARGARIDA",
        "started": "2026-12-09T00:00:00Z",
        "duration_h": 1.5,
        "km": 2.4,
        "stretches": 160,
        "walk_ins": 3,
        "false_alarm_tags": 1,
        "windows": 4,
        "clips": {"moments": 10, "kept": 8},
        "topics": {"/odom": {"hz": 10}},
        "manifest": {"files": 4, "bad": []},
        "missing": ["audio"],
        "source_manifest_sha256": manifest_sha,
        "clock_sync": {"video_timestamp_basis": "wall_clock"},
    }
    field_session._publish_v2_session(hub, str(session), check)

    assert len(hub.world) == 1
    world = hub.world[0]
    assert world["evidence_class"] == "FIELD"
    assert world["visibility"] == "private"
    assert world["site_ref"] != "SANTA-MARGARIDA"
    assert world["time_alignment"]["status"] == "unknown"
    assert world["state"]["distance_km"] == 2.4
    assert world["state"]["manifest_verified"] is True
    assert "SANTA-MARGARIDA" not in json.dumps(world)

    assert len(hub.calibrations) == 1
    calibration = hub.calibrations[0]
    assert calibration["status"] == "candidate"
    assert calibration["evidence_class"] == "FIELD"
    assert "offset_ms" not in calibration
    assert "uncertainty_ms" not in calibration
    assert calibration["evidence"]["sync_marker_count"] == 2
