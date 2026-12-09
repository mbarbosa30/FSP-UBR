#!/usr/bin/env python3
"""Validate a robot capability manifest against FSP's read-only edge contract.

    python -m edge.preflight --manifest edge/robot-capabilities.example.json
    python -m edge.preflight --manifest /etc/fsp/robot-capabilities.json --strict

This is an onboarding preflight, not a hardware certification. It never connects to or modifies a robot.
"""
import argparse
import datetime
import hashlib
import json
import os
import platform
import re
import sys

SCHEMA = "fsp.robot-capabilities/0.1"
SUPPORTED_CAMERA_TRANSPORTS = {"video_file", "mjpeg_http", "ros2_compressed_image"}
SUPPORTED_ENCODINGS = {"image/jpeg", "image/png", "sensor_msgs/CompressedImage"}
SUPPORTED_ROS2 = {"humble", "jazzy", "kilted"}
SUPPORTED_PROVIDERS = {"CPUExecutionProvider", "CUDAExecutionProvider", "TensorrtExecutionProvider"}


def _has(d, *path):
    cur = d
    for p in path:
        if not isinstance(cur, dict) or p not in cur or cur[p] in (None, ""):
            return False
        cur = cur[p]
    return True


def _positive_number(v):
    return isinstance(v, (int, float)) and v > 0


def validate(manifest):
    errors, warnings, checks = [], [], []
    def ok(name, detail=""):
        checks.append({"check": name, "status": "pass", "detail": detail})
    def warn(name, detail):
        warnings.append(detail)
        checks.append({"check": name, "status": "warning", "detail": detail})
    def fail(name, detail):
        errors.append(detail)
        checks.append({"check": name, "status": "fail", "detail": detail})

    if manifest.get("schema") != SCHEMA:
        fail("schema", f"schema must be {SCHEMA}")
    else:
        ok("schema", SCHEMA)

    if not _has(manifest, "robot", "id",) or not _has(manifest, "robot", "manufacturer") or not _has(manifest, "robot", "model"):
        fail("robot_identity", "robot.id, robot.manufacturer and robot.model are required")
    else:
        ok("robot_identity", f"{manifest['robot']['manufacturer']} {manifest['robot']['model']}")

    osinfo = manifest.get("os") or {}
    if osinfo.get("family") not in ("linux", "linux-jetson"):
        fail("operating_system", "FSP edge currently supports Linux-based hosts only")
    elif not _has(osinfo, "architecture"):
        fail("operating_system", "os.architecture is required (for example aarch64 or x86_64)")
    else:
        ok("operating_system", f"{osinfo['family']} / {osinfo['architecture']}")

    camera = manifest.get("camera") or {}
    transport = camera.get("transport")
    if transport not in SUPPORTED_CAMERA_TRANSPORTS:
        fail("camera_transport", f"camera.transport must be one of {sorted(SUPPORTED_CAMERA_TRANSPORTS)}")
    elif camera.get("encoding") not in SUPPORTED_ENCODINGS:
        fail("camera_encoding", f"camera.encoding must be one of {sorted(SUPPORTED_ENCODINGS)}")
    elif not all(_positive_number(camera.get(k)) for k in ("width", "height", "fps")):
        fail("camera_format", "camera.width, camera.height and camera.fps must be positive measurements")
    else:
        ok("camera_input", f"{transport} · {camera['encoding']} · {camera['width']}×{camera['height']} @ {camera['fps']} fps")
    if camera.get("timestamp_source") not in ("capture", "arrival"):
        warn("camera_timestamps", "camera.timestamp_source is unknown; capture/arrival clock alignment must be measured")
    elif camera.get("timestamp_source") == "arrival":
        warn("camera_timestamps", "frames are timestamped on arrival; capture-time alignment and stream lag remain unverified")
    else:
        ok("camera_timestamps", "camera capture timestamps declared")

    if transport == "ros2_compressed_image":
        ros = manifest.get("ros2") or {}
        distro = str(ros.get("distribution", "")).lower()
        if distro not in SUPPORTED_ROS2:
            warn("ros2_distribution", f"ROS 2 distribution {distro or 'unspecified'} is not in the currently exercised set {sorted(SUPPORTED_ROS2)}")
        if not ros.get("image_topic"):
            fail("ros2_topic", "ros2.image_topic is required for ROS 2 compressed-image input")
        else:
            ok("ros2_topic", ros["image_topic"])

    runtime = manifest.get("runtime") or {}
    providers = runtime.get("onnxruntime_providers") or []
    usable = [p for p in providers if p in SUPPORTED_PROVIDERS]
    if not usable:
        fail("inference_runtime", "runtime.onnxruntime_providers must include CPU, CUDA or TensorRT Execution Provider")
    else:
        ok("inference_runtime", ", ".join(usable))
    runtime_sha = str((runtime.get("model") or {}).get("sha256", "")).lower()
    runtime_sha_valid = bool(re.fullmatch(r"[a-f0-9]{64}", runtime_sha))
    if not runtime_sha_valid:
        warn("model_identity", "runtime.model.sha256 is missing/invalid; this robot has no pinned model identity")
    else:
        ok("model_identity", runtime_sha[:16])
    if not _positive_number((runtime.get("model") or {}).get("input_size")):
        warn("model_input", "model input_size is not recorded; runtime tensor compatibility is unverified")

    compute = manifest.get("compute") or {}
    if not _positive_number(compute.get("memory_gb")):
        warn("compute_memory", "compute.memory_gb is not measured; no edge memory-budget claim can be made")
    if not compute.get("gpu_arch"):
        warn("gpu_architecture", "compute.gpu_arch is unspecified; TensorRT engines must not be assumed portable")
    if not (manifest.get("os") or {}).get("jetpack") or not (manifest.get("os") or {}).get("l4t"):
        warn("jetpack_l4t", "JetPack/L4T versions are missing; TensorRT/Jetson compatibility is not established")

    safety = manifest.get("safety") or {}
    if safety.get("read_only") is not True or safety.get("shadow_only") is not True:
        fail("safety_mode", "safety.read_only=true and safety.shadow_only=true are mandatory")
    elif safety.get("publishes_ros_commands") is not False:
        fail("safety_mode", "safety.publishes_ros_commands must be explicitly false: FSP never publishes ROS commands")
    else:
        ok("safety_mode", "read-only shadow mode; no ROS command publishing")
    if safety.get("ota_enabled") is True:
        fail("ota", "FSP OTA is not authorized by this preflight; use the robot owner's deployment controls")
    else:
        ok("ota", "FSP OTA disabled")

    validation = manifest.get("on_device_validation") or {}
    evidence_fields = ("tested_at", "model_sha256", "fps", "p95_latency_ms", "peak_memory_mb",
                       "kill_switch_test", "disconnect_recovery_test", "operator_approval")
    validation_complete = (
        validation.get("status") == "passed"
        and all(validation.get(k) not in (None, "", False) for k in evidence_fields)
        and validation.get("kill_switch_test") is True
        and validation.get("disconnect_recovery_test") is True
        and validation.get("operator_approval") is True
        and _positive_number(validation.get("fps"))
        and _positive_number(validation.get("p95_latency_ms"))
        and _positive_number(validation.get("peak_memory_mb"))
        and re.fullmatch(r"[a-fA-F0-9]{64}", str(validation.get("model_sha256", ""))) is not None
    )
    validation_sha = str(validation.get("model_sha256", "")).lower()
    if validation_complete and runtime_sha_valid and validation_sha != runtime_sha:
        fail("validation_model_identity", "on-device validation evidence is for a different model hash than runtime.model.sha256; READY is forbidden")
        validation_complete = False
    elif validation_complete and not runtime_sha_valid:
        fail("validation_model_identity", "on-device validation cannot establish READY without a valid runtime.model.sha256")
        validation_complete = False

    if validation_complete:
        ok("on_device_validation", "measured device evidence and operator approval recorded for the exact runtime model hash")
    else:
        warn("on_device_validation", "no complete, model-bound signed-off on-device validation evidence; status cannot be READY")

    status = "blocked" if errors else ("ready" if validation_complete else "candidate_needs_on_device_validation")
    return {
        "schema": "fsp.robot-preflight/0.1", "robot_id": (manifest.get("robot") or {}).get("id"),
        "status": status, "ready": status == "ready", "errors": errors, "warnings": warnings,
        "checks": checks, "tested_manifest_schema": manifest.get("schema")
    }


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--manifest", required=True, help="JSON robot capability manifest")
    ap.add_argument("--out", default=None, help="optional JSON report path")
    ap.add_argument("--strict", action="store_true", help="exit non-zero unless all checks including on-device validation pass")
    a = ap.parse_args()
    with open(os.path.expanduser(a.manifest), encoding="utf-8") as f:
        manifest = json.load(f)
    report = validate(manifest)
    if a.out:
        with open(a.out, "w", encoding="utf-8") as f:
            json.dump(report, f, indent=2)
    print(f"[preflight] {report['status'].upper()} · {report['robot_id'] or 'unnamed robot'}")
    for item in report["checks"]:
        print(f"[preflight] {item['status'].upper():7} {item['check']}: {item['detail']}")
    return 0 if (report["ready"] or (not a.strict and report["status"] != "blocked")) else 2


if __name__ == "__main__":
    raise SystemExit(main())
