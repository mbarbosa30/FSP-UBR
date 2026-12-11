"""Synthetic, local checks for the site SIM hardware adapter."""
from copy import deepcopy
import json
import os

import pytest

if os.environ.get("FSP_FIELD_SIM"):
    pytest.skip("Public profiles require an isolated env import", allow_module_level=True)

import env as E
import site_platform as P
import specs


KITS = {
    "reference": ["camera", "radar", "lidar", "mics"],
    "ubr_proxy": ["camera", "radar", "lidar"],
    "go2": ["camera", "lidar"],
    "beast": ["camera", "mic1"],
}


@pytest.mark.parametrize("profile", KITS)
def test_isolated_complete_config_and_audit(profile):
    original, presets = deepcopy(E.CFG), deepcopy(specs.PLATFORMS)
    base = deepcopy(original)
    base.update(horizon_s=777, scenario={"flags": ["synthetic-only"]})
    cfg = P.build_config(base, profile)
    if profile == "reference":
        assert cfg == P.build_config(base) == base
    assert cfg["horizon_s"] == 777 and cfg["terrain"] == base["terrain"]
    assert set(cfg["sensors"]) == set(base["sensors"])
    kit = P.kit_for(profile)
    assert kit == KITS[profile] and set(kit) <= cfg["sensors"].keys()
    audit = P.describe(profile)
    assert audit["kit"] == kit and audit["label"] == "SIM" and not audit["field_validated"]
    assert audit["evidence"] and audit["assumptions"]
    encoded = json.dumps(audit, allow_nan=False)
    assert json.loads(encoded) == audit and "synthetic-only" not in encoded

    cfg["camera_view"]["fov_deg"] = cfg["sensors"]["camera"]["range"] = -1
    cfg["surfaces"].clear()
    cfg["scenario"]["flags"].clear()
    cfg["terrain"]["blocks_per_h"].clear()
    kit.clear()
    audit["kit"].clear()
    audit["assumptions"].clear()
    assert base == dict(original, horizon_s=777, scenario={"flags": ["synthetic-only"]})
    assert E.CFG == original and specs.PLATFORMS == presets
    assert P.kit_for(profile) == KITS[profile] and P.describe(profile) == json.loads(encoded)


def test_public_aggregate_is_not_a_speed_limit_or_surface_fit():
    cfg = P.build_config(E.CFG, "ubr_proxy")
    audit = P.describe("ubr_proxy")
    assert audit["observed"]["mixed_ground_moving_p50_mps"] == 0.22
    assert cfg["v_cap"] == audit["configured"]["planning_cap_mps"] == 1.0
    assert cfg["relief"]["eye_m"] == 0.19 and cfg["camera_view"] == {"mode": "ahead", "fov_deg": 110.0}
    assert (cfg["battery_wh"], cfg["reserve"], cfg["idle_w"]) == (133, 0.2, 15)
    for name, (v, w, risk) in E.CFG["surfaces"].items():
        assert cfg["surfaces"][name] == (min(v, 1.0), w, risk)
    for name, v in audit["public_sim_rough_mps"].items():
        assert cfg["surfaces"][name][0] == v
    watts = audit["reported"]["total_w_at_1_mps"]
    assert watts["easy"] == cfg["idle_w"] + cfg["surfaces"]["asphalt"][1]
    assert watts["roughest"] == cfg["idle_w"] + cfg["surfaces"]["rubble"][1]
    assert cfg["mic_m"] == 0 and cfg["audio"]["fa_h"] == 0


@pytest.mark.parametrize("profile", ["go2", "beast"])
def test_hardware_matches_sweep_without_carrying_another_body(profile):
    base = dict(E.CFG, thermal=True, mic_count=8, v_cap=4, look_s=10, camera_px={"width_px": 128})
    cfg = P.build_config(base, profile)
    pf = specs.PLATFORMS[profile]
    assert not cfg["thermal"] and not {"mic_count", "look_s", "camera_px"}.intersection(cfg)
    assert P.kit_for(profile) == pf["kit"]
    for key in ("idle_w", "charge_w", "battery_wh"):
        assert cfg[key] == pf[key]
    for key in ("eye_m", "max_grade", "mass_kg"):
        assert cfg["relief"][key] == pf[key]
    assert cfg["motion"]["turn_dps"] == pf["turn_dps"] and cfg["camera_view"] == pf["view"]
    assert pf["camera"].items() <= cfg["sensors"]["camera"].items()
    assert cfg["key_m"] <= cfg["see_m"] == pf["camera"]["range"]
    assert pf["surfaces"].items() <= cfg["surfaces"].items()
    assert all(cfg["surfaces"][k] == pf["surfaces"]["rubble"] for k in ("sand", "mud", "snow"))
    assert cfg["v_cap"] == max(v for v, _, _ in cfg["surfaces"].values()) == pf["surfaces"]["asphalt"][0]
    assert cfg["audio"]["sentinel_w"] == pf["idle_w"] + sum(cfg["sensors"][k]["w"] for k in pf["kit"])


@pytest.mark.parametrize("profile", KITS)
def test_rough_site_and_active_sensor_kit(profile):
    cfg, kit = P.build_config(E.CFG, profile), P.kit_for(profile)
    cfg["grid"] = 24
    site = E.Site(43, cfg=cfg, layout="v2", terrain=2, ground="mud", season="winter")
    env = E.Patrol(site, 1, cfg=cfg, sensors=kit, audio={"listen": True}, rate_h=0)
    assert site.cover.keys() == E.CFG["sensors"].keys()
    assert env.kit == KITS[profile] and env.listen == ("mics" in kit)
    assert E.body_vector(env)[8] * 4 == {"reference": 4, "go2": 0, "beast": 1, "ubr_proxy": 0}[profile]
    assert env.obs(0).shape[0] == len(env.candidates(0)) > 1
    env.step(0, 0)
    assert env.stats["moving_t"] > 0 and 0 < env.bat[0] < cfg["battery_wh"]


def test_only_explicit_profiles_are_supported():
    assert set(P.SUPPORTED) == set(KITS)
    for call in (P.kit_for, P.describe, lambda name: P.build_config(E.CFG, name)):
        with pytest.raises(ValueError):
            call("beast_ros2")
