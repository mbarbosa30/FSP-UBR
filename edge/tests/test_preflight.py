import os
import sys
from pathlib import Path

EDGE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(EDGE))
from preflight import validate, SCHEMA


def valid_manifest():
    return {
        "schema": SCHEMA,
        "robot": {"id": "r1", "manufacturer": "Example", "model": "UGV"},
        "os": {"family": "linux-jetson", "architecture": "aarch64", "jetpack": "7.2", "l4t": "39.2.0"},
        "compute": {"memory_gb": 8, "gpu_arch": "sm87"},
        "camera": {"transport": "mjpeg_http", "encoding": "image/jpeg", "width": 672, "height": 376,
                   "fps": 10, "timestamp_source": "capture"},
        "runtime": {"onnxruntime_providers": ["CPUExecutionProvider"],
                    "model": {"sha256": "a" * 64, "input_size": 512}},
        "safety": {"read_only": True, "shadow_only": True, "publishes_ros_commands": False, "ota_enabled": False},
        "on_device_validation": {"status": "not_run"}
    }


def _complete_validation(model_sha="a" * 64):
    return {
        "status": "passed", "tested_at": "2026-12-08T10:00:00Z", "model_sha256": model_sha,
        "fps": 2.0, "p95_latency_ms": 180.0, "peak_memory_mb": 900,
        "kill_switch_test": True, "disconnect_recovery_test": True, "operator_approval": True
    }


def test_preflight_returns_candidate_not_ready_before_hardware_validation():
    r = validate(valid_manifest())
    assert r["status"] == "candidate_needs_on_device_validation"
    assert not r["ready"] and not r["errors"]


def test_preflight_blocks_if_shadow_only_or_read_only_is_not_explicit():
    m = valid_manifest()
    m["safety"]["publishes_ros_commands"] = True
    r = validate(m)
    assert r["status"] == "blocked"
    assert any("ROS command" in e for e in r["errors"])


def test_preflight_ready_requires_complete_device_validation_for_same_model():
    m = valid_manifest()
    m["on_device_validation"] = _complete_validation()
    assert validate(m)["status"] == "ready"


def test_preflight_blocks_validation_evidence_for_different_model_hash():
    m = valid_manifest()
    m["on_device_validation"] = _complete_validation("b" * 64)
    r = validate(m)
    assert r["status"] == "blocked"
    assert not r["ready"]
    assert any("different model hash" in e for e in r["errors"])


def test_preflight_rejects_unsupported_camera_transport():
    m = valid_manifest()
    m["camera"]["transport"] = "rtsp"
    assert validate(m)["status"] == "blocked"
