"""One body per episode. The walker is not in this draw. A humanoid is.

The policy sees the draw through env.body_vector. The walker (go2) stays out:
its drive, eye height and battery are a different machine, raced later, never trained.
About 15% of episodes are the humanoid: its sensors and pack, with an assumed gait.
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


SELECTION_SEEDS = (11, 29, 47, 83, 101, 137, 173, 211, 239, 257, 281, 307, 331, 359, 383, 401)
# Assumed tracked mounts. The walker (eye 0.35 m, 120 deg) is not in this list.
# The low mount is under 0.6 m, which is the height where tall grass blocks the camera.
TRACKED_VIEWS = ((110.0, 1.0), (80.0, 0.5), (140.0, 1.6))
KIT_WEIGHTS = (3, 2, 2, 2, 1)   # fielded, with the array, is 3 of 10 draws: about 30%
G1_P = 0.15   # share of training episodes that are the humanoid


def selection_draws(cfg):
    """The bodies checkpoint selection scores. Sixteen fixed seeds from the training draw.

    The same sixteen come back every validation. The walker is absent because draw() never returns it.
    """
    return [draw(seed, cfg) for seed in SELECTION_SEEDS]


def _speed_factor(rng):
    return float(specs.SPEED[list(specs.SPEED)[int(rng.integers(len(specs.SPEED)))]])


def _g1(rng):
    """The humanoid. The 4-mic array stays. Speed is the assumed patrol gait times the same 0.8/1/1.25 factors."""
    pf = specs.PLATFORMS["g1"]
    factor = _speed_factor(rng)
    return {
        "name": "g1",
        "kit": list(pf["kit"]),
        "fleet": int(rng.integers(1, 7)),
        "battery_wh": float(pf["battery_wh"]),
        "top_speed": float(pf["surfaces"]["asphalt"][0]) * factor,
        "fov_deg": float(pf["view"]["fov_deg"]),
        "eye_m": float(pf["eye_m"]),
        "camera_range": float(pf["camera"]["range"]),
        "platform": "g1",
        "thermal": False,
        "view": "assumed",
    }


def draw(seed, cfg):
    """A tracked body, or the G1. Same seed, same body. Fleet is 1 to 6. The walker is not a row.

    The fielded kit, which carries the 4-mic array, is drawn more often than the others,
    and the array is not dropped. Field of view and eye height come from TRACKED_VIEWS.
    Those two mounts besides the configured camera are assumed. The G1 uses its own.
    """
    rng = np.random.default_rng(int(seed) + 909091)
    if float(rng.random()) < G1_P:
        return _g1(rng)
    weights = np.asarray(KIT_WEIGHTS, dtype=float)
    name, kit = KIT_ROWS[int(rng.choice(len(KIT_ROWS), p=weights / weights.sum()))]
    kept = [s for s in kit if s == "mics" or float(rng.random()) > DROP_P]
    if not kept:
        kept = ["camera"]
    factor = _speed_factor(rng)
    base_v = max(v[0] for v in cfg["surfaces"].values())
    battery_key = BATTERIES[int(rng.integers(len(BATTERIES)))]
    battery = 133.0 if battery_key == "now" else float(battery_key)
    cam = CAM_ROWS[int(rng.integers(len(CAM_ROWS)))]
    fov, eye = TRACKED_VIEWS[int(rng.integers(len(TRACKED_VIEWS)))]
    thermal = "camera" in kept and float(rng.random()) < 0.35
    return {
        "name": name,
        "kit": kept,
        "fleet": int(rng.integers(1, 7)),
        "battery_wh": battery,
        "top_speed": base_v * factor,
        "fov_deg": float(fov),
        "eye_m": float(eye),
        "camera_range": float(specs.CAMERAS[cam][6]),
        "platform": "tracked",
        "thermal": thermal,
        "view": "configured" if (fov, eye) == TRACKED_VIEWS[0] else "assumed",
    }


def overlay(cfg, drawn):
    """Cfg fragment merged onto the episode. Kit is applied by the caller, not here."""
    view = dict(cfg.get("camera_view") or {})
    view["fov_deg"] = drawn["fov_deg"]
    relief = dict(cfg.get("relief") or {})
    relief["eye_m"] = drawn["eye_m"]
    camera = dict((cfg.get("sensors") or {}).get("camera") or {})
    camera["range"] = drawn["camera_range"]
    out = {
        "battery_wh": drawn["battery_wh"],
        "v_cap": drawn["top_speed"],
        "camera_view": view,
        "relief": relief,
        "sensors": {"camera": camera},
        "thermal": bool(drawn.get("thermal")),
    }
    if drawn.get("platform") != "g1":
        return out
    pf = specs.PLATFORMS["g1"]
    base = float(pf["surfaces"]["asphalt"][0])
    factor = float(drawn["top_speed"]) / base if base else 1.0
    out["surfaces"] = {k: (v * factor, w, s) for k, (v, w, s) in pf["surfaces"].items()}
    out["idle_w"] = pf["idle_w"]
    out["charge_w"] = pf["charge_w"]
    out["relief"] = {"eye_m": drawn["eye_m"], "mass_kg": pf["mass_kg"], "max_grade": pf["max_grade"]}
    out["motion"] = {"turn_dps": pf["turn_dps"], "wait_s": 0.0}
    out["mic_count"] = 4
    camera["p"] = tuple(pf["camera"]["p"])
    prior = camera.get("p_light") or {}
    camera["p_light"] = {"day": camera["p"][0], "night": camera["p"][1], "dusk": prior.get("dusk", camera["p"][1])}
    lidar = dict((cfg.get("sensors") or {}).get("lidar") or {})
    lidar["range"] = pf["lidar_range"]
    out["sensors"]["lidar"] = lidar
    return out
