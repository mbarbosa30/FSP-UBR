"""Tests for gym/native/eval_incident.py on a SYNTHETIC fixture.

The fixture is a miniature incident bundle built here (a few detection rows, a
few telemetry rows, a manifest whose hashes match). It checks the eval's
numbers against what the fixture was generated with, that the calibration file
is in the repo's field format and loads through fsp_patrol.env.field_cfg, and
that no bundle file is copied to the output directory. It says nothing about
real files.
"""
import csv
import gzip
import hashlib
import json
import os
import subprocess
import sys

import pytest

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, "..", "..", ".."))
sys.path.insert(0, os.path.join(REPO, "gym"))

from native import eval_incident as ev  # noqa: E402

T0 = 1_796_322_186.468


def det_row(ts, boxes, confirmed=True):
    out = []
    for b in boxes:
        d = dict(b)
        if d["label"] == "person":
            d["confirmed"] = confirmed
        out.append(d)
    return {"kind": "patrol_detection", "ts": ts, "boot_id": "synthetic-boot",
            "mono_s": ts - T0 + 1000.0, "frame_t": ts - T0 + 1000.0,
            "patrol_mode": "idle", "model_sha256": "ab" * 32,
            "model": "models/rfdetr_s640_10class_v5.onnx", "frame_size": [640, 480],
            "boxes": out}


def make_bundle(root):
    inc = os.path.join(root, "incident-0027", "0027-test")
    os.makedirs(os.path.join(inc, "video"))
    dets = [
        det_row(T0 + 0.0, [{"label": "person", "conf": 0.9, "box": [460, 200, 525, 330],
                            "bearing_deg": -17.0, "track_id": 1},
                           {"label": "object", "conf": 0.95, "box": [0, 250, 85, 425],
                            "bearing_deg": 26.6}]),
        det_row(T0 + 0.333, [{"label": "person", "conf": 0.8, "box": [460, 200, 525, 330],
                              "bearing_deg": -17.0, "track_id": 1},
                             {"label": "object", "conf": 0.92, "box": [0, 250, 85, 425],
                              "bearing_deg": 26.6}]),
        det_row(T0 + 0.666, [{"label": "object", "conf": 0.9, "box": [0, 250, 85, 425],
                              "bearing_deg": 26.6}]),
        det_row(T0 + 1.0, []),
    ]
    with open(os.path.join(inc, "detections.jsonl"), "w") as f:
        for d in dets:
            f.write(json.dumps(d) + "\n")
    with open(os.path.join(inc, "detections.truth.jsonl"), "w") as f:
        for i, d in enumerate(dets):
            f.write(json.dumps({"row": i, "frame_t": d["mono_s"], "video": "seg-1-v.mkv",
                                "frame": i * 3, "frame_wall": d["ts"], "tick_wall": d["ts"]}) + "\n")
    tele = []
    for i in range(11):
        t = T0 + i * 0.1
        tele.append({"k": "odom", "t": t, "x": 0.05 * i, "y": 0.0, "yaw": 0.0,
                     "v": 0.5 if i < 5 else 0.0, "w": 0.0, "frame": "odom"})
        tele.append({"k": "imu", "t": t, "roll": 0.0, "pitch": 0.0, "yaw": 0.0,
                     "wx": 0.0, "wy": 0.0, "wz": 0.0, "ax": 0.0, "ay": 0.0, "az": 9.8})
        tele.append({"k": "ring", "t": t, "bins": 36, "sectors": 36, "mount_offset_deg": 0.0,
                     "fwd_cone_deg": 30.0, "min_fwd_mm": 2000, "min_any_mm": 1500,
                     "min_any_deg": 10.0, "frames": 1, "points": 100, "seq": i})
        tele.append({"k": "battery", "t": t, "v": 12.1, "a": 0.5, "pct": 0.82,
                     "temp_c": 25.0, "status": "ok", "health": "good", "tech": "li-ion",
                     "present": True})
    tele.append({"k": "alert", "t": T0 + 0.5,
                 "rec": {"alert": {"alert": "stop_order", "source": "gcs", "level": "info"},
                         "boot_id": "synthetic-boot", "mono_s": 1000.5}})
    with gzip.open(os.path.join(inc, "data.ndjson.gz"), "wt") as f:
        for r in tele:
            f.write(json.dumps(r) + "\n")
    json.dump({"id": "0027-test", "identity": {"robot_id": "ugv-a"},
               "window": {"start": T0, "end": T0 + 1.0},
               "triggers": [{"utc": "2026-12-03T18:33:31Z"}]},
              open(os.path.join(inc, "incident.json"), "w"))
    files = []
    for name in ("detections.jsonl", "detections.truth.jsonl", "data.ndjson.gz", "incident.json"):
        p = os.path.join(inc, name)
        files.append({"name": name, "bytes": os.path.getsize(p),
                      "sha256": hashlib.sha256(open(p, "rb").read()).hexdigest()})
    json.dump({"files": files}, open(os.path.join(inc, "manifest.json"), "w"))
    labels = os.path.join(root, "labels.csv")
    with open(labels, "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["ts", "video", "frame", "persons_visible", "person_boxes",
                    "person_match", "suitcase_fp", "handbag_fp", "backpack_fp", "notes"])
        w.writerow([T0, "seg-1-v.mkv", 0, 1, 1, 1, 0, 0, 0, "one person"])
        w.writerow([T0 + 0.666, "seg-1-v.mkv", 6, 0, 0, 0, 0, 0, 0, "empty room"])
    return inc, labels


@pytest.fixture(scope="module")
def run(tmp_path_factory):
    root = tmp_path_factory.mktemp("eval-incident")
    inc, labels = make_bundle(str(root))
    out = str(root / "out")
    rc = ev.main([inc, "--out", out, "--labels", labels])
    assert rc == 0
    return out, inc


def test_numbers_match_fixture(run):
    out, _ = run
    calib = json.load(open(os.path.join(out, "native-eval-0027-calibration.json")))
    m = calib["measured"]
    assert m["detection_rows"] == 4
    assert m["rows_with_person_share"] == 0.5
    assert m["rows_with_confirmed_person_share"] == 0.5
    assert m["person_box_h_median_px"] == 130
    assert m["sampled_frame_person_recall"] == 1.0
    assert m["sampled_persons_visible"] == 1
    assert m["path_length_m"] == 0.5  # 10 steps of 0.05 m at 0.5 m/s, then stopped
    assert m["speed_abs_max_mps"] == 0.5
    assert m["reflex_stop_events_lt_250mm"] == 0
    assert m["lidar_ring_min_fwd_median_mm"] == 2000
    assert m["estop_utc"] == "2026-12-03 18:23:06"  # the fixture's stop_order is at T0+0.5 s
    assert calib["cfg"]["camera_px"]["f_px"] == pytest.approx(554.3, abs=0.1)
    assert calib["cfg"]["camera_view"] == {"mode": "ahead", "fov_deg": 60.0}
    assert calib["cfg"]["v_cap"] == 0.5
    assert calib["schema"] == "fsp.field-calibration/0.1"
    assert any(p["key"] == "camera_px.px50" and p["source"] == "extrapolated"
               for p in calib["params"])
    assert calib["limits"]  # the file states what it does not contain


def test_report_states_limits(run):
    out, _ = run
    report = open(os.path.join(out, "native-eval-0027.md")).read()
    for phrase in ("No audio", "No lidar scans verified", "Detections are a replay",
                   "11 minutes indoors only", "No ground-truth labels"):
        assert phrase in report


def test_no_bundle_data_copied(run):
    out, _ = run
    copied = []
    for base, _dirs, files in os.walk(out):
        for f in files:
            assert not f.endswith((".mkv", ".ndjson.gz", ".jsonl")), f
            copied.append(f)
    assert sorted(copied) == ["native-eval-0027-calibration.json", "native-eval-0027.md"]


def test_calibration_loads_as_field_file(run):
    out, _ = run
    env_path = os.path.join(REPO, "fsp_patrol")
    if not os.path.isfile(os.path.join(env_path, "env.py")):
        pytest.skip("fsp_patrol/env.py not next to gym/")
    sys.path.insert(0, env_path)
    import env as E
    F = json.load(open(os.path.join(out, "native-eval-0027-calibration.json")))
    cfg = E.field_cfg(F)
    assert cfg["camera_px"]["f_px"] == pytest.approx(554.3, abs=0.1)
    assert cfg["camera_view"]["mode"] == "ahead"
    assert E.cam_px_range(cfg["camera_px"]) > 0  # a reach comes out of the bound


def test_cli_on_fixture_bundle(tmp_path):
    inc, _labels = make_bundle(str(tmp_path))
    out = str(tmp_path / "cli-out")
    r = subprocess.run([sys.executable, os.path.join(REPO, "gym", "native", "eval_incident.py"),
                        inc, "--out", out], capture_output=True, text=True)
    assert r.returncode == 0, r.stderr
    assert "recall=unmeasured" in r.stdout
    assert os.path.isfile(os.path.join(out, "native-eval-0027.md"))
