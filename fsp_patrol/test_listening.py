"""Listening mode: off by default and identical to the original episodes; on, it hears through walls, slews the camera,
parks sentinels at low power, lets false cues fade, and the ablation pairs the two arms on the same seeds."""
import numpy as np

import env as E
import scenarios as SC
import listening as LI

KIT = ["camera", "radar", "lidar", "mics"]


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
    try:
        env.intr.append({"t0": 0.0, "seg": hidden[0], "found": False, "loud": "loud"}); env._listen(0, night=False)
    finally:
        E.CFG["audio"]["p"] = old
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
