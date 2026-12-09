import json
import os
import sys
from pathlib import Path

GYM = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(GYM))
from deploy_package import release_gate


def _run(tmp_path, size=512):
    run = tmp_path / "run"
    (run / "export").mkdir(parents=True)
    ev = {"scorer": {"version": 3}, "label": "SIM", "source": "synthetic",
          "test_set_fingerprint": "labels+pixels", "test_set_sha256": "a" * 64,
          "images": 304}
    report = {"schema": "fsp.parity/0.3", "verdict": "PASS", "complete": True,
              "full_test_set": True, "images_compared": 304, "test_images_total": 304,
              "limit": 0, "required_backends": ["onnx"], "scorer_version": 3,
              "test_set_sha256": "a" * 64, "input": size,
              "backends": {"onnx": {"verdict": "pass"}}}
    (run / "export" / "parity.json").write_text(json.dumps(report))
    return run, ev


def test_release_gate_accepts_matching_full_test_parity(tmp_path):
    run, ev = _run(tmp_path)
    ok, detail = release_gate(str(run), ev, 512)
    assert ok is True
    assert detail["verdict"] == "PASS"


def test_release_gate_refuses_stale_scorer(tmp_path):
    run, ev = _run(tmp_path)
    ev["scorer"]["version"] = 2
    ok, detail = release_gate(str(run), ev, 512)
    assert not ok and "scorer" in detail


def test_release_gate_refuses_different_input_size(tmp_path):
    run, ev = _run(tmp_path, 640)
    ok, detail = release_gate(str(run), ev, 512)
    assert not ok and "input" in detail


def test_release_gate_refuses_non_sim_or_missing_pixel_fingerprint(tmp_path):
    run, ev = _run(tmp_path)
    ev["label"] = "FIELD"
    ok, detail = release_gate(str(run), ev, 512)
    assert not ok and "SIM" in detail
    ev["label"] = "SIM"
    ev["test_set_fingerprint"] = "labels"
    ok, detail = release_gate(str(run), ev, 512)
    assert not ok and "labels+pixels" in detail


def test_release_gate_refuses_sampled_parity_even_if_backend_passes(tmp_path):
    run, ev = _run(tmp_path)
    p = run / "export" / "parity.json"
    report = json.loads(p.read_text())
    report.update({"full_test_set": False, "images_compared": 100, "test_images_total": 304, "limit": 100})
    p.write_text(json.dumps(report))
    ok, detail = release_gate(str(run), ev, 512)
    assert not ok and "full test split" in detail


def test_release_gate_refuses_inconsistent_image_coverage(tmp_path):
    run, ev = _run(tmp_path)
    p = run / "export" / "parity.json"
    report = json.loads(p.read_text())
    report["images_compared"] = 303
    p.write_text(json.dumps(report))
    ok, detail = release_gate(str(run), ev, 512)
    assert not ok and "coverage" in detail
