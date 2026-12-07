"""Strategy zoo, attacker, certificate and the measurement fixes: python3 fsp_patrol/test_zoo.py (about a minute on one core)."""
import os, sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
os.environ.setdefault("ZOO_WORKERS", "1")
import numpy as np

import env as E
import zoo as Z

KIT = ["camera", "radar", "lidar"]


def test_coverage_needs_a_working_sensor():
    site = E.Site(101); env = E.Patrol(site, 1, seed=1, sensors=["camera"], events=[{"kind": "camera_blind", "t0": 0.0, "t1": 1e9, "rover": 0}])
    v = int(np.flatnonzero(site.cover["camera"].any(1))[0]); env.pos[0] = v
    env.last_seen[:] = -5000.0; env.t = 100.0; env._observe(0)
    assert (env.last_seen == -5000.0).all(), "a blind camera must not refresh coverage"
    env2 = E.Patrol(site, 1, seed=1, sensors=["camera"]); env2.pos[0] = v; env2.last_seen[:] = -5000.0; env2.t = 100.0; env2._observe(0)
    seen = env2.last_seen > -5000.0; assert seen.any(), "a working camera refreshes what it sees"
    p = env2._p("camera", False, 0); gap = 100.0 - env2.last_seen[seen]   # gradual: the time since last watched shrinks by the miss chance
    assert np.allclose(gap.min(), 5100.0 * (1 - p), rtol=1e-3), (gap.min(), p)


def test_comms_loss_freezes_what_rovers_know():
    site = E.Site(102)
    env = E.Patrol(site, 3, seed=2, sensors=KIT, events=[{"kind": "comms_loss", "t0": 0.0, "t1": 1e9, "packet_loss": 1.0}])
    before = env.known_pos.copy(); E.run(env, E.shielded(E.policy_target))
    assert (env.known_pos == before).all(), "during a comms loss the fleet's picture of the others must not update"


def test_stranded_rovers_raise_no_false_alerts():
    site = E.Site(103); env = E.Patrol(site, 2, seed=3, sensors=KIT); env.stranded[:] = True
    env._advance(3600.0); assert env.stats["false_alerts"] == 0


def test_zoo_attacker_and_certificate():
    z = Z.run_zoo(KIT, rovers=3, sites=range(300, 302), attack_sites=range(400, 401), sizes=((48, 3),), size_sites=range(500, 501),
                  names=["fixed", "randomized", "rule"], log=lambda *a: None)
    for nm in ("fixed", "randomized", "rule"):
        h, a = z["headline"][nm], z["attacker"][nm]
        assert 0 <= h["coverage"] <= 1 and h["wh_per_km"] and 0 <= a["exploitability"] <= 1 and a["route_entropy_bits"] is not None
    assert z["attacker"]["fixed"]["route_entropy_bits"] < z["attacker"]["randomized"]["route_entropy_bits"], "a fixed loop must be more predictable"
    c = Z.certificate(z, "rule"); assert c["label"] == "SIM" and len(c["claims"]) >= 6 and c["strategy"] == "rule"
    assert z["pareto"], "at least one strategy is on the front"


def test_paired_difference():
    a = [{"detected": 3, "intruders": 4}] * 10; b = [{"detected": 1, "intruders": 4}] * 10
    d = Z.paired_diff(a, b); assert d["mean"] == 0.5 and "better" in d["verdict"]


if __name__ == "__main__":
    for k, f in list(globals().items()):
        if k.startswith("test_"):
            f(); print("ok", k)
