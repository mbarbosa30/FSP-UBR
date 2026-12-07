"""Field calibration hooks: the pixel-size camera model and the merge of a private calibration file."""
import copy, json, os, tempfile

import numpy as np

import env as E

CP = {"f_px": 400, "person_m": 1.7, "px50": 120, "hill": 8, "looks": 1.5}   # generic, not any robot's numbers


def test_pixel_model_falls_with_distance_and_grows_with_resolution():
    p = [E.cam_px_p(CP, d) for d in (2, 5, 8, 12, 20)]
    assert all(a >= b for a, b in zip(p, p[1:])) and p[0] > 0.95 and p[-1] < 0.05
    hi = dict(CP, f_px=CP["f_px"] * 2)
    assert abs(E.cam_px_range(hi) - 2 * E.cam_px_range(CP)) < 1e-6   # twice the pixels on target, twice the reach
    assert E.cam_px_p(CP, E.cam_px_range(CP)) <= 0.031


def test_site_under_field_model_sees_less_and_default_is_unchanged():
    c = copy.deepcopy(E.CFG); E._merge(c, {"camera_px": CP, "look_s": 5.0, "v_cap": 0.3, "relief": {"eye_m": 0.15}})
    s0 = E.Site(3, layout="v2"); s1 = E.Site(3, cfg=c, layout="v2")
    assert s0.cam_fall is None and s1.cam_fall is not None
    assert s1.cover["camera"].sum() < s0.cover["camera"].sum()
    assert np.all(s1.cam_fall[~s1.cover["camera"]] == 0) and s1.cam_fall.max() <= 1
    e0 = next(iter(s0.edge)); assert s1.edge[e0]["t"] >= s0.edge[e0]["t"]   # the speed cap only slows
    env = E.Patrol(s1, 2, seed=1, sensors=["camera", "lidar"], cfg=c)
    tot, summ = E.run(env, E.rule_actor)
    assert summ["intruders"] >= 0 and summ["km"] >= 0


def test_load_field_merges_nested_keys():
    c = copy.deepcopy(E.CFG)
    with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as f:
        json.dump({"source": "test", "cfg": {"relief": {"eye_m": 0.3}, "look_s": 4.0}}, f)
    try:
        F = E.load_field(f.name, c)
    finally:
        os.unlink(f.name)
    assert c["relief"]["eye_m"] == 0.3 and c["relief"]["max_grade"] == E.CFG["relief"]["max_grade"] and c["look_s"] == 4.0 and F["source"] == "test"


def test_field_check_runs_end_to_end():
    import subprocess, sys
    HERE = os.path.dirname(os.path.abspath(__file__))
    with tempfile.TemporaryDirectory() as d:
        json.dump({"source": "test", "cfg": {"camera_px": CP, "look_s": 5.0, "v_cap": 0.3}}, open(os.path.join(d, "f.json"), "w"))
        env = dict(os.environ, ZOO_WORKERS="1", HJ_URL="", HJ_RUNNER_TOKEN="")
        subprocess.run([sys.executable, os.path.join(HERE, "field_check.py"), "--field", os.path.join(d, "f.json"), "--sites", "1", "--eps", "1", "--cell", "5", "--out", d], check=True, env=env)
        X = json.load(open(os.path.join(d, "field_check.json")))
        assert X["schema"] == "fsp.field-check/0.1" and X["rows"][0]["key"] == "assumed" and X["rows"][1]["vs_fielded"] is None
        assert X["rows"][4]["camera_reach_m"] > X["rows"][1]["camera_reach_m"]


def test_params_with_ranges_are_drawn_and_central_by_default():
    F = {"params": [{"key": "camera_px.f_px", "value": 400, "range": [300, 500]}, {"key": "v_cap", "value": 0.5, "range": [0.3, 1.0]}], "cfg": {"camera_px": dict(CP)}}
    c0 = E.field_cfg(F); assert c0["camera_px"]["f_px"] == 400 and c0["v_cap"] == 0.5 and c0["camera_px"]["px50"] == CP["px50"]
    d = [E.field_cfg(F, np.random.default_rng(k)) for k in range(50)]
    assert all(300 <= x["camera_px"]["f_px"] <= 500 and 0.3 <= x["v_cap"] <= 1.0 for x in d) and len({x["v_cap"] for x in d}) > 40


def test_one_basic_mic_is_weaker_than_the_array():
    m1, m4 = E.CFG["sensors"]["mic1"], E.CFG["sensors"]["mics"]
    assert m1["range"] < m4["range"] and m1["p"][0] < m4["p"][0] and m1["fa_h"] > m4["fa_h"]


def test_how_the_robot_looks_and_drives():
    """Defaults leave the sim as it was; a one-way camera sees less, turns cost time, a geofence cuts the reachable fence,
    refusals stop rovers, and the field of view follows the camera model's focal length and width."""
    import zoo as Z
    def ep(mod, seed=703):
        c = copy.deepcopy(E.CFG); E._merge(c, copy.deepcopy(mod)); site = E.Site(seed, cfg=c, layout="v2")
        return E.run(E.Patrol(site, 3, seed=seed * 10, sensors=["camera", "lidar"], cfg=c), Z.policy_for("rule"))[1]
    base = ep({})
    assert "refusals" not in base and "reachable_fence_share" not in base
    ahead = ep({"camera_view": {"mode": "ahead", "fov_deg": 60.0}})
    assert ahead["stale_share"] > base["stale_share"]
    turns = ep({"camera_view": {"mode": "aimed", "fov_deg": 60.0}, "motion": {"turn_dps": 114, "wait_s": 1.0}})
    assert turns["turn_h"] > 0
    fence = ep({"geofence_m": 50})
    assert 0 < fence["reachable_fence_share"] < 1
    ref = ep({"refusal": {"per_km": 2.0, "operator_s": 600}})
    assert ref["refusals"] > 0 and ref["km"] < base["km"]
    c = copy.deepcopy(E.CFG); c["camera_px"] = dict(CP, f_px=336.0, width_px=672); site = E.Site(703, cfg=c, layout="v2")
    assert abs(E.Patrol(site, 1, cfg=c)._fov() - 90.0) < 0.01
