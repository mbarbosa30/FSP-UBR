"""One tracked body per episode. The walker is not in this draw.

The policy sees the draw through env.body_vector. The walker (go2) stays out:
its drive, eye height and battery are a different machine, raced later, never trained.
"""
import numpy as np

import specs

KIT_ROWS = (
    ("fielded", ["camera", "radar", "lidar", "mics"]),
    ("cam_radar", ["camera", "radar"]),
    ("cam_lidar", ["camera", "lidar"]),
    ("hearing_off", ["camera", "radar", "lidar"]),
    ("mic1", ["camera", "radar", "lidar", "mic1"]),
)
DROP_P = 0.2
CAM_ROWS = ("now", "hi", "lean", "low", "budget", "adaptive")
BATTERIES = ("now", "200", "266")


def draw(seed, cfg):
    """A tracked body. Same seed, same body. Fleet is 1 to 6. The walker is not a row."""
    rng = np.random.default_rng(int(seed) + 909091)
    name, kit = KIT_ROWS[int(rng.integers(len(KIT_ROWS)))]
    kept = [s for s in kit if float(rng.random()) > DROP_P]
    if not kept:
        kept = ["camera"]
    factor = float(specs.SPEED[list(specs.SPEED)[int(rng.integers(len(specs.SPEED)))]])
    base_v = max(v[0] for v in cfg["surfaces"].values())
    battery_key = BATTERIES[int(rng.integers(len(BATTERIES)))]
    battery = 133.0 if battery_key == "now" else float(battery_key)
    cam = CAM_ROWS[int(rng.integers(len(CAM_ROWS)))]
    return {
        "name": name,
        "kit": kept,
        "fleet": int(rng.integers(1, 7)),
        "battery_wh": battery,
        "top_speed": base_v * factor,
        "fov_deg": float((cfg.get("camera_view") or {}).get("fov_deg", 110.0)),
        "eye_m": float((cfg.get("relief") or {}).get("eye_m", 1.0)),
        "camera_range": float(specs.CAMERAS[cam][6]),
        "platform": "tracked",
    }


def overlay(cfg, drawn):
    """Cfg fragment merged onto the episode. Kit is applied by the caller, not here."""
    view = dict(cfg.get("camera_view") or {})
    view["fov_deg"] = drawn["fov_deg"]
    relief = dict(cfg.get("relief") or {})
    relief["eye_m"] = drawn["eye_m"]
    camera = dict((cfg.get("sensors") or {}).get("camera") or {})
    camera["range"] = drawn["camera_range"]
    return {
        "battery_wh": drawn["battery_wh"],
        "v_cap": drawn["top_speed"],
        "camera_view": view,
        "relief": relief,
        "sensors": {"camera": camera},
    }
