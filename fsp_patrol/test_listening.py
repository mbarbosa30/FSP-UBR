"""Listening mode: off by default and identical to the original episodes; on, it hears through walls, slews the camera,
parks sentinels at low power, lets false cues fade, and the ablation pairs the two arms on the same seeds."""
import copy
import json
import os
import subprocess
import sys
import tempfile

import numpy as np

import env as E
import scenarios as SC
import listening as LI

KIT = ["camera", "radar", "lidar", "mics"]


def _fake_audio_eval(directory, recall, fa_h, doa_med, budgets=("1.0",)):
    """A minimal fsp_audio eval.json: intrusion-cue operating points plus a direction-error median."""
    os.makedirs(directory, exist_ok=True)
    ev = {"test_set_sha256": "a" * 64, "doa": {"median_deg": doa_med},
          "operating_points": {"intrusion_cues": {b: {"recall": recall, "test_false_alarms_per_h": fa_h, "threshold": 0.9, "n": 120} for b in budgets}}}
    p = os.path.join(directory, "eval.json"); json.dump(ev, open(p, "w")); return p


def test_default_is_the_original_episode():
    a = E.run(E.Patrol(E.Site(100), 2, seed=100, sensors=KIT), E.policy_target)[1]
    b = E.run(E.Patrol(E.Site(100), 2, seed=100, sensors=KIT, audio=False), E.policy_target)[1]
    assert a == b and "listening" not in a and E.Patrol(E.Site(100), 2, seed=100).obs(0).shape[1] == E.Patrol.NF


def test_arms_share_intruders_and_obs_width():
    on = E.Patrol(E.Site(101), 2, seed=101, sensors=KIT, audio={"listen": True}); off = E.Patrol(E.Site(101), 2, seed=101, sensors=KIT[:3], audio={"listen": False})
    assert on.obs(0).shape[1] == off.obs(0).shape[1] == E.Patrol.NF + E.AUDIO_NF
    A = E.run(on, E.policy_target_audio)[1]; B = E.run(off, E.policy_target_audio)[1]
    assert A["intruders"] == B["intruders"] and A["listening"] and not B["listening"] and B["audio_led"] == 0 and B["false_cues_per_h"] == 0


def test_hears_behind_a_wall_and_slews_the_camera():
    env = E.Patrol(E.Site(102), 1, seed=102, sensors=KIT, audio={"listen": True}); s = env.s; v = env.pos[0]
    hidden = [g for g in range(len(s.segs)) if not s.vis_seg[v, g] and s.seg_m[v, g] < 40]
    assert hidden, "site 102 should have an occluded fence point near the start"
    E.CFG["audio"]["p"], old = 1.0, E.CFG["audio"]["p"]
    old_slew = E.CFG.get("camera_slew")
    E.CFG["camera_slew"] = True
    try:
        env.intr.append({"t0": 0.0, "seg": hidden[0], "found": False, "loud": "loud"}); env._listen(0, night=False)
    finally:
        E.CFG["audio"]["p"] = old
        E.CFG["camera_slew"] = old_slew
    it = env.intr[-1]; assert it["cue"]["occluded"] and "mics" in it["hits"] and "camera" not in it["hits"]   # heard, not seen
    assert abs(((env.heading[0] - it["cue"]["deg"]) + 180) % 360 - 180) < 1e-6   # camera turned to the bearing


def test_camera_field_of_view_and_sentinel_power():
    env = E.Patrol(E.Site(103), 1, seed=103, sensors=KIT, audio={"listen": True}); s = env.s
    v = next(n for n in range(len(s.nodes)) if s.cover["camera"][n].any() and n not in s.chargers); env.pos[0] = v
    g = int(np.flatnonzero(s.cover["camera"][v])[0])
    env.heading[0] = env._bearing(0, g) + 180; assert not env._fov_ok(0, g)   # looking away
    env.heading[0] = env._bearing(0, g); assert env._fov_ok(0, g)
    b0 = env.bat[0]; env.step(0, len(env.candidates(0)) - 1)   # stay off the dock: a listening sentinel
    assert env.parked[0] and abs((b0 - env.bat[0]) - E.CFG["audio"]["sentinel_w"] * 60 / 3600) < 1e-6


def test_false_cues_fade_and_are_counted():
    env = E.Patrol(E.Site(104), 2, seed=104, sensors=KIT, audio={"listen": True}, events=[{"kind": "generator", "t0": 0, "t1": 1e9, "seg": 3}])
    E.CFG["audio"]["fa_h"], old = 60.0, E.CFG["audio"]["fa_h"]
    try:
        env._advance(600.0)
    finally:
        E.CFG["audio"]["fa_h"] = old
    assert env.stats["false_cues"] > 0 and all(env.t - x["t0"] <= E.CFG["audio"]["false_cue_ttl_s"] for x in env.intr if x.get("false_audio") and not x.get("confirmed"))


def test_listening_families_and_ablation_shape():
    for f in SC.AUDIO_NAMES:
        env = SC.build(f, SC.EVAL_BASE + 1, 2, KIT, audio={"listen": True}); assert all(isinstance(e.get("seg", 0), int) for e in env.events)
    res = LI.ablation(E.policy_target_audio, 2, KIT, episodes=1, families=["sentinel", "behind_wall"])
    assert set(res) == {"sentinel", "behind_wall"} and res["sentinel"]["on"]["intruders"] == res["sentinel"]["off"]["intruders"]
    for row in res.values():
        assert row["paired_detect"]["sites"] == 1
        assert row["off"]["audio"]["false_cues_per_h"] == 0
        assert all(isinstance(row[arm]["false_confirmed_per_fleet_h"], (int, float)) for arm in ("on", "off"))
    rc = LI.range_curves(); i60 = rc["distance_m"].index(60)
    assert rc["label"] == "ASSUMED" and rc["camera"]["day"][i60] == 0 and rc["hearing"]["loud_clear"][i60] > 0   # loud events heard past camera range
    assert rc["hearing"]["loud_wind"][i60] == 0   # wind shrinks it


def test_audio_params_from_eval_and_budget_fallback():
    with tempfile.TemporaryDirectory() as d:
        ev = {"test_set_sha256": "b" * 64, "doa": {"median_deg": 9.92},
              "operating_points": {"intrusion_cues": {"1.0": {"recall": None}, "2.0": {"recall": 0.42, "test_false_alarms_per_h": 3.25, "threshold": 0.9, "n": 120}}}}
        p = os.path.join(d, "eval.json"); json.dump(ev, open(p, "w"))
        params, sources, op = LI.audio_params_from_eval(p, "1.0")
        assert op["budget_used"] == "2.0" and params == {"p": 0.42, "fa_h": 3.25, "doa_sigma_deg": 14.71}   # 9.92 / 0.6745
        assert "SIM audio run" in sources["p"] and "2.0" in sources["p"]
        ev["operating_points"]["intrusion_cues"]["2.0"]["recall"] = None; json.dump(ev, open(p, "w"))
        try:
            LI.audio_params_from_eval(p, "1.0"); assert False, "no usable operating point should raise"
        except SystemExit:
            pass


def test_audio_params_context_restores_cfg():
    before_audio = copy.deepcopy(E.CFG["audio"]); before_mics = copy.deepcopy(E.CFG["sensors"]["mics"]); before_sources = dict(E.SOURCES_AUDIO)
    with LI.audio_params({"p": 0.9, "fa_h": 0.2, "doa_sigma_deg": 6.0}, {"p": "test"}):
        assert E.CFG["audio"]["p"] == 0.9 and E.CFG["audio"]["fa_h"] == 0.2 and E.CFG["audio"]["doa_sigma_deg"] == 6.0
        assert E.CFG["sensors"]["mics"]["p"] == (0.9, 0.9) and E.CFG["sensors"]["mics"]["fa_h"] == 0.2
        assert E.CFG["audio"]["range_m"] == before_audio["range_m"]   # ranges stay assumed: no eval measures them
        try:
            with LI.audio_params({"p": 0.1, "fa_h": None, "doa_sigma_deg": None}):
                raise RuntimeError("boom")
        except RuntimeError:
            pass
        assert E.CFG["audio"]["p"] == 0.9   # inner restore, even on error
    assert E.CFG["audio"] == before_audio and E.CFG["sensors"]["mics"] == before_mics and E.SOURCES_AUDIO == before_sources


def test_compare_audio_three_arms_same_seeds():
    with tempfile.TemporaryDirectory() as d:
        cur = _fake_audio_eval(os.path.join(d, "current"), 0.35, 1.0, 12.0)
        hard = _fake_audio_eval(os.path.join(d, "hardneg"), 0.9, 0.2, 6.0)
        before_audio = copy.deepcopy(E.CFG["audio"]); before_mics = copy.deepcopy(E.CFG["sensors"]["mics"])
        res = LI.compare_audio(E.rule_actor, 2, KIT, episodes=1, models=[("current", cur), ("hardneg", hard)],
                               families=["sentinel", "behind_wall"])
        assert res["label"] == "SIM" and res["models"]["current"]["params"]["p"] == 0.35 and res["models"]["hardneg"]["params"]["p"] == 0.9
        assert res["models"]["hardneg"]["operating_point"]["budget_used"] == "1.0"
        for f in ("sentinel", "behind_wall"):
            row = res["rows"][f]
            assert set(row) >= {"off", "current", "hardneg", "delta_current_vs_off", "delta_hardneg_vs_off",
                                "paired_current_vs_off", "paired_hardneg_vs_off", "seeds"}
            assert row["off"]["intruders"] == row["current"]["intruders"] == row["hardneg"]["intruders"]   # identical scenarios
            assert row["paired_hardneg_vs_off"]["sites"] == 1
            for arm in ("off", "current", "hardneg"):
                assert {"detect_rate", "false_alerts_per_h", "coverage", "confirmed_share", "false_confirmed_per_fleet_h"} <= set(row[arm])
                assert "_heard" not in row[arm] and "_seen" not in row[arm]
        assert set(res["overall"]) == {"off", "current", "hardneg"} and len(res["verdict"]["reads"]) == 3
        assert E.CFG["audio"] == before_audio and E.CFG["sensors"]["mics"] == before_mics   # no leakage between arms


def test_audio_ablation_cli_rule():
    with tempfile.TemporaryDirectory() as d:
        cur = _fake_audio_eval(os.path.join(d, "current"), 0.35, 1.0, 12.0)
        hard = _fake_audio_eval(os.path.join(d, "hardneg"), 0.9, 0.2, 6.0)
        out = os.path.join(d, "out")
        r = subprocess.run([sys.executable, os.path.join(os.path.dirname(os.path.abspath(__file__)), "audio_ablation.py"),
                            "--out", out, "--audio-eval", cur, "--audio-eval-hardneg", hard,
                            "--episodes", "1", "--families", "sentinel", "--rovers", "2"],
                           capture_output=True, text=True, cwd=os.path.dirname(os.path.abspath(__file__)))
        assert r.returncode == 0, r.stderr[-2000:]
        res = json.load(open(os.path.join(out, "audio_ablation.json")))
        assert res["policy"]["kind"] == "rule" and set(res["overall"]) == {"off", "current", "hardneg"}
        assert res["rows"]["sentinel"]["off"]["intruders"] == res["rows"]["sentinel"]["hardneg"]["intruders"]
