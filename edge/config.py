"""Config: a YAML file over built-in defaults. Unknown keys are an error, so a typo cannot silently disable a safeguard."""
from __future__ import annotations

import copy
from typing import Any

DEFAULTS: dict = {
    "robot_id": "unset",          # set per unit; written into every event and manifest
    "label": "SIM",               # SIM or FIELD, copied into every manifest (same labels as the gym)
    "source": {
        "kind": "synthetic",      # synthetic | video | mjpeg | rosbridge
        "path": None,             # video file
        "url": None,              # mjpeg URL (read /clean, never /stream) or rosbridge ws:// URL
        "topic": "/camera/image/compressed",   # rosbridge image topic (sensor_msgs/CompressedImage)
        "verify_tls": True,
        "realtime": False,        # True: pace frames at their timestamps (video/synthetic)
        "fps": None,              # None: read it from the video, 5 for synthetic
        "base_time": None,        # epoch for replayed media; None = now
        "context": {},            # fixed hints for replay, e.g. {"weather": "rain"}
    },
    "aux": {                      # read-only side data for clips (odometry, camera_info, events)
        "rosbridge_url": None,
        "odom_topic": "/odom",
        "camera_info_topic": None,
        "events_topic": None,     # JSON in std_msgs/String, can carry {"weather": "rain"}
    },
    "camera_info": {              # used when no camera_info topic: unknown for UBR units, see open questions
        "frame_id": "camera", "width": 0, "height": 0, "fx": 0.0, "fy": 0.0, "cx": 0.0, "cy": 0.0,
    },
    "detector": {
        "kind": "stub",           # stub | onnx
        "model": None,            # .onnx path
        "decoder": "rfdetr",      # rfdetr (dets+logits) | nms_free (N x 6: x1 y1 x2 y2 score cls)
        "labels": ["person", "vehicle", "robot", "clutter", "animal", "anomaly", "fence_damage"],
        "input_size": 640,
        "score_floor": 0.05,      # detections below this are not even logged
        "providers": ["CPUExecutionProvider"],
        "intra_op_threads": 1,
        "gpu_mem_limit_mb": 0,    # 0 = not set; onnxruntime CUDA provider only
    },
    "reference": {
        "kind": "none",           # none | jsonl | onnx | stub | topic
        "path": None,             # jsonl of {"seq" or "t", "dets": [...]}
        "model": None,
        "decoder": "nms_free",
        "labels": None,
        "topic": None,            # rosbridge topic with JSON detections (std_msgs/String)
        "match": "seq",           # seq | nearest_t
        "max_dt_s": 0.5,
        "stub_drop": [],          # stub only: labels this reference never sees (demo of disagreement)
        "stub_rename": {},        # stub only: label -> label the reference calls it
    },
    "shadow": {
        "max_fps": 2.0,           # upper bound on detector frames per second
        "gpu_duty": 0.25,         # share of wall time the detector may use; sleeps to enforce it
        "nice": 19,               # process priority (best effort)
        "kill_switch_file": "edge-state/KILL",
        "status_file": "edge-state/status.json",
        "log_dir": "edge-state/logs",
        "log_max_mb": 50,
        "log_keep": 5,
        "status_every_s": 5.0,
        "max_frames": 0,          # 0 = until the source ends
    },
    "triggers": {
        "disagreement": {"enabled": True, "iou": 0.5, "min_score": 0.3, "cooldown_s": 30, "priority": 2},
        "near_threshold": {"enabled": True, "thresholds": {"person": 0.45, "default": 0.4}, "margin": 0.05,
                           "cooldown_s": 60, "priority": 3},
        "priority_class": {"enabled": True, "labels": ["person_lying", "anomaly"], "min_score": 0.3,
                           "cooldown_s": 20, "priority": 1},
        "rare_class": {"enabled": True, "labels": ["fence_damage", "animal", "robot"], "min_score": 0.3,
                       "cooldown_s": 60, "priority": 3},
        "night_rain": {"enabled": True, "night_luma": 40.0, "rain_values": ["rain", "storm", "dusk-rain"],
                       "min_detections": 1, "cooldown_s": 120, "priority": 4},
        "ood": {"enabled": True, "z": 3.0, "cooldown_s": 120, "priority": 3,
                "reference": {"luma": [110.0, 45.0], "luma_std": [50.0, 20.0], "sat": [0.25, 0.15]}},
        "operator_flag": {"enabled": True, "file": "edge-state/FLAG", "cooldown_s": 0, "priority": 0},
        "random_sample": {"enabled": True, "rate": 0.01, "salt": "edge", "priority": 5},
    },
    "recorder": {
        "dir": "edge-state/work",       # plaintext scratch for the clip being written (use tmpfs on the robot)
        "pre_s": 10.0,
        "post_s": 5.0,
        "max_event_s": 30.0,            # an open event never grows past this much post-roll
        "ring_max_mb": 64,
        "max_events_per_hour": 30,
        "async_write": False,
    },
    "signing": {
        "key_dir": "~/.fsp-edge",
        "required": True,
        "generate_if_missing": False,   # demo only; on a robot the key is provisioned, not generated
        "trusted_pubkeys": [],          # base64 ed25519 keys accepted for OTA bundles
    },
    "store": {
        "dir": "edge-state/store",
        "key_file": "~/.fsp-edge/store.key",
        "generate_key_if_missing": False,
        "retention_days": 30,
        "max_mb": 2048,
        "chunk_kb": 1024,
    },
    "uploader": {
        "queue_db": "edge-state/queue.sqlite",
        "link_file": "edge-state/LINK",   # one word: lte | lora | wifi_dock | wifi | offline
        "default_link": "offline",
        "target": {"kind": "folder", "path": "edge-state/outbox"},
        "chunk_kb": 256,
        "meta_max_bytes": 4096,
        "lora_max_bytes": 200,
        "budget_mb_per_day": {"lte": 20, "lora": 0.05, "wifi": 0, "wifi_dock": 0},   # 0 = unlimited
        "reserve_mb": 2,                 # operator-flag items may use this much beyond the day budget
    },
    "ota": {
        "root": "edge-state/ota",
        "ring": "shadow",                # shadow | canary | fleet
        "device_facts_file": None,       # JSON {"l4t": "39.2.1", "tensorrt": "10.16", "gpu_arch": "sm87"}
        "health": {"min_fps": 0.5, "max_p95_latency_ms": 400, "max_crashes": 0, "settle_s": 30},
        "allow_downgrade": False,
        "docked_idle_file": "edge-state/DOCKED_IDLE",   # marker: installs refuse without it (real signal: open question)
    },
}


FREE_FORM = {"triggers.near_threshold.thresholds", "triggers.ood.reference", "source.context", "uploader.budget_mb_per_day", "reference.stub_rename", "detector.stub_rename"}


def _merge(base: dict, over: dict, path: str = "") -> dict:
    out = copy.deepcopy(base)
    for k, v in (over or {}).items():
        if k not in out:
            raise ValueError(f"unknown config key: {path}{k}")
        here = f"{path}{k}"
        if isinstance(out[k], dict) and isinstance(v, dict):
            out[k] = {**out[k], **v} if here in FREE_FORM else _merge(out[k], v, here + ".")
        else:
            out[k] = v
    return out


def load(path: str | None = None, overrides: dict | None = None) -> dict:
    cfg = copy.deepcopy(DEFAULTS)
    if path:
        import yaml
        with open(path) as f:
            cfg = _merge(cfg, yaml.safe_load(f) or {})
    if overrides:
        cfg = _merge(cfg, overrides)
    return cfg


def get(cfg: dict, dotted: str, default: Any = None) -> Any:
    cur: Any = cfg
    for part in dotted.split("."):
        if not isinstance(cur, dict) or part not in cur:
            return default
        cur = cur[part]
    return cur
