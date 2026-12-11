"""Public SIM profiles for synthetic inspection shifts, not device manifests.

Pass the same build_config result to Site and Patrol, and kit_for(profile) to
Patrol(sensors=...). The sensor table is a catalogue, not an inventory.
describe() reports public profile assumptions, never the caller's config.
"""
from copy import deepcopy
import os


SUPPORTED = ("reference", "ubr_proxy", "go2", "beast")

# Public aggregates: docs/field-calibration-ugv-a.md (clip estimates),
# docs/field-calibrated-training-env.md (reported equipment), env.py (power).
# The array is in the reference experiment. An office board does not establish
# that an industrial rover has a mounted, working array.
_REFERENCE_KIT = ("camera", "radar", "lidar", "mics")
_UBR = {
    "kit": ("camera", "radar", "lidar"),
    "eye_m": 0.19, "view": {"mode": "ahead", "fov_deg": 110.0},
    "battery_wh": 133.0, "reserve": 0.20, "idle_w": 15.0, "charge_w": 150.0,
    "v_cap": 1.0,  # nominal planning speed, not a measured hardware limit
}


def _preset(profile):
    if profile not in SUPPORTED:
        raise ValueError("Expected a SIM profile: " + ", ".join(SUPPORTED))
    if profile == "reference":
        return {"kit": _REFERENCE_KIT}
    if profile == "ubr_proxy":
        return _UBR

    # specs imports env, which otherwise auto-loads a field file on import.
    # Use only the public tables, never specs.build()'s process-wide CFG.
    if os.environ.get("FSP_FIELD_SIM"):
        raise ValueError("Unset FSP_FIELD_SIM for public SIM profiles")
    if __package__:
        from . import specs
    else:
        import specs
    return dict(specs.PLATFORMS[profile], assumptions=specs.assumed_for(profile))


def kit_for(profile):
    """Fresh list of available SIM channels; mic1 has no array bearing."""
    return list(_preset(profile)["kit"])


def build_config(base_cfg, profile="reference"):
    """Adapt a complete public env config without changing the site or globals."""
    pf = _preset(profile)
    cfg = deepcopy(base_cfg)
    if profile == "reference":
        return cfg

    # Do not inherit another body's pixel model, dwell, thermal option or array
    # size. body_vector infers mic count from the actual kit after ablations.
    for key in ("camera_px", "look_s", "mic_count"):
        cfg.pop(key, None)
    cfg["thermal"] = False
    for key in ("battery_wh", "charge_w", "idle_w"):
        cfg[key] = pf[key]
    cfg["relief"]["eye_m"] = pf["eye_m"]
    cfg["camera_view"] = deepcopy(pf["view"])
    cfg["listen_narrows_camera"] = False  # enforce this body's view with or without audio
    camera = cfg["sensors"]["camera"]
    if profile == "ubr_proxy":
        cfg["reserve"] = pf["reserve"]
        cfg["v_cap"] = pf["v_cap"]
        # A pooled moving median cannot identify speeds or draw by surface.
        # Retain the public SIM surface model; apply only the planning ceiling.
        cfg["surfaces"] = {k: (min(v, pf["v_cap"]), w, risk)
                           for k, (v, w, risk) in cfg["surfaces"].items()}
    else:
        cfg["relief"].update(mass_kg=pf["mass_kg"], max_grade=pf["max_grade"])
        cfg["motion"] = {"turn_dps": pf["turn_dps"], "wait_s": 0.0}
        camera.update(deepcopy(pf["camera"]))
        # The sweep has no sand/mud/snow rows. Use this body's rough-ground
        # row explicitly, not the reference drive or Site's grass fallback.
        surfaces = deepcopy(pf["surfaces"])
        for ground in cfg["surfaces"]:
            surfaces.setdefault(ground, surfaces["rubble"])
        cfg["surfaces"] = surfaces
        cfg["v_cap"] = max(v for v, _, _ in surfaces.values())

    # Site also uses the legacy range fields for observations and key spots.
    cfg["see_m"] = camera["range"]
    cfg["key_m"] = min(cfg["key_m"], camera["range"])
    cfg["mic_m"] = cfg["sensors"]["mic1"]["range"] if "mic1" in pf["kit"] else 0.0
    # No non-reference kit has an array. Parked shifts pay standing + kit
    # power, not the reference's assumed low-power listening mode.
    kit_w = sum(cfg["sensors"][k]["w"] for k in pf["kit"])
    cfg["audio"].update(cam_fov_deg=pf["view"]["fov_deg"], fa_h=0.0,
                        sentinel_w=cfg["idle_w"] + kit_w)
    return cfg


def describe(profile):
    """JSON-safe calibration audit. Only public aggregate values are exported."""
    pf = _preset(profile)
    report = {"label": "SIM", "profile": profile, "kit": list(pf["kit"]),
              "field_validated": False}
    if profile == "reference":
        return dict(report, evidence="Unchanged caller-supplied SIM configuration",
                    assumptions=["Reference experiment includes a simulated microphone array."])

    configured = {k: pf[k] for k in ("eye_m", "battery_wh", "idle_w", "charge_w")}
    configured["fov_deg"] = pf["view"]["fov_deg"]
    report["configured"] = configured
    assumptions = ["Parked draw is standing plus active kit watts; runtime is not measured."]
    if profile == "ubr_proxy":
        configured.update(reserve=pf["reserve"], planning_cap_mps=pf["v_cap"])
        report.update(
            evidence="Public clip estimates and owner-reported aggregates; inspection SIM proxy only",
            observed={"mixed_ground_moving_p50_mps": 0.22, "horizontal_fov_deg": 110.0},
            # Public defaults for comparison, not telemetry or the caller's overrides.
            public_sim_rough_mps={"tall_grass": 0.25, "bank": 0.30, "kerb": 0.20, "rubble": 0.18},
            reported={"eye_m": pf["eye_m"], "battery_wh": pf["battery_wh"],
                      "reserve": pf["reserve"], "idle_w": pf["idle_w"],
                      "planned_mps": pf["v_cap"],
                      "total_w_at_1_mps": {"easy": 32, "mean": 45, "roughest": 56}},
        )
        assumptions += [
            "One mixed-ground clip's moving median is not a speed limit or a per-surface fit.",
            "Use nominal planning speed as the SIM ceiling; retain base surface speed, draw and stuck risk.",
            "Reported watts include idle. The SIM adds kit and climbing costs separately.",
            "Forward view, charge rate, mass, grade and sensor performance are assumed.",
            "No installed array verified; no array channel enabled.",
        ]
    else:
        configured.update(mass_kg=pf["mass_kg"], max_grade=pf["max_grade"],
                          camera_range_m=pf["camera"]["range"], turn_dps=pf["turn_dps"],
                          patrol_cap_mps=max(row[0] for row in pf["surfaces"].values()))
        report["evidence"] = "Published specifications and SIM assumptions from the platform sweep"
        assumptions += pf["assumptions"] + [
            "Turn rate and terrain response are assumed; sand, mud and snow use this body's rubble row.",
            "No array; mic1, where present, is a non-directional SIM channel.",
        ]
    report["assumptions"] = assumptions
    return report
