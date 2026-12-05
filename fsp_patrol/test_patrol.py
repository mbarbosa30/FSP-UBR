"""python3 fsp_patrol/test_patrol.py: the patrol simulator is reproducible, connected, and its baselines behave."""
import os, sys, unittest

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import env as E


class T(unittest.TestCase):
    def test_site_is_seeded_and_connected(self):
        a, b = E.Site(7), E.Site(7)
        self.assertTrue((a.nodes == b.nodes).all() and a.edge.keys() == b.edge.keys())
        self.assertTrue(np.isfinite(a.dist_charger).all())          # every node can reach a charger
        self.assertTrue(a.vis_seg.any(0).mean() > 0.9)              # almost all fence is visible from somewhere

    def test_episode_is_reproducible(self):
        r1 = E.run(E.Patrol(E.Site(3), 2, seed=5), E.policy_target)[1]
        r2 = E.run(E.Patrol(E.Site(3), 2, seed=5), E.policy_target)[1]
        self.assertEqual(r1, r2)

    def test_ground_station_beats_random_and_never_strands(self):
        rd = [E.run(E.Patrol(E.Site(s), 2, seed=s), E.policy_random)[1] for s in range(100, 104)]
        gs = [E.run(E.Patrol(E.Site(s), 2, seed=s), E.policy_target)[1] for s in range(100, 104)]
        self.assertLess(np.mean([r["stale_share"] for r in gs]), np.mean([r["stale_share"] for r in rd]))
        self.assertEqual(sum(r["stranded"] for r in gs), 0)

    def test_features_have_fixed_width(self):
        env = E.Patrol(E.Site(1), 2, seed=1); i = env.next_rover()
        self.assertEqual(env.obs(i).shape[1], E.Patrol.NF)

    def test_telemetry_does_not_change_the_episode_and_is_versioned(self):
        import json, tempfile, hashlib
        import telemetry as TM
        kit = ["camera", "radar", "lidar", "mics"]
        plain = E.run(E.Patrol(E.Site(100), 3, seed=100, sensors=kit), E.policy_target)[1]
        tel = []; withtel = E.run(E.Patrol(E.Site(100), 3, seed=100, sensors=kit, telemetry=tel), E.policy_target)[1]
        self.assertEqual(plain, withtel)   # own random stream: every score is the same with telemetry on
        evs = {e["ev"] for e in tel}
        self.assertTrue({"move", "charge", "false_alert"} <= evs)
        moves = [e for e in tel if e["ev"] == "move"]
        self.assertTrue(all(0 <= e["bat_wh"] <= E.CFG["battery_wh"] and e["comms"] in ("lte", "lora") for e in moves))
        for r in range(3):   # odometry never goes backwards
            od = [e["odom_m"] for e in moves if e["r"] == r]; self.assertEqual(od, sorted(od))
        mic = [e for e in tel if e.get("sensor") == "mics"]
        self.assertTrue(mic and all("doa_deg" in e and -180 <= e["doa_deg"] <= 180 for e in mic))
        self.assertFalse(any(k in e for e in tel for k in ("audio", "wav", "samples")))   # a bearing, never audio
        with tempfile.TemporaryDirectory() as d:
            p = os.path.join(d, "t.jsonl")
            sha, per = TM.record(E.policy_target, [100], 3, kit, p, {"camera.p_day": "SIM detector x"})
            self.assertEqual(sha, hashlib.sha256(open(p, "rb").read()).hexdigest())
            head = json.loads(open(p).readline())
            self.assertEqual(head["schema"], TM.SCHEMA)
            self.assertEqual(head["params"]["camera.p_day_night"]["source"], "SIM detector x")
            self.assertEqual(head["params"]["mics.p_day_night"]["source"], "assumed")
            sm = TM.summarize(per, kit)
            self.assertEqual(sm["label"], "SIM"); self.assertEqual(len(sm["hits_per_bin"]["mics"]), 12)
            self.assertLess(len(json.dumps(sm)), 40000)   # small enough to post

    def test_scenario_families_do_what_they_say(self):
        import scenarios as SC
        kit = ["camera", "radar", "lidar", "mics"]
        for f in SC.NAMES:
            env = SC.build(f, SC.EVAL_BASE + 1, 3, kit); r = E.run(env, E.policy_target)[1]
            self.assertEqual(r, E.run(SC.build(f, SC.EVAL_BASE + 1, 3, kit), E.policy_target)[1])   # seeded
            self.assertEqual(env.s.layout, "v2")
            if f == "distraction":
                self.assertEqual((r["decoys"], r["key_intruders"]), (1, 1))
            if f == "low_battery":
                self.assertEqual(len(env.s.chargers), 1)
        # rain lowers camera detection, a blind camera sees nothing, wind raises mic false alarms (all assumed multipliers)
        env = SC.build("weather", SC.EVAL_BASE + 2, 3, kit); rain = next(e for e in env.events if e["kind"] == "rain"); env.t = rain["t0"] + 1
        self.assertAlmostEqual(env._p("camera", False, 0), E.CFG["sensors"]["camera"]["p"][0] * E.CFG["weather"]["rain"]["camera"])
        env = SC.build("sensor_fault", SC.EVAL_BASE + 2, 3, kit); env.t = 6 * 3600 - 1
        self.assertEqual(env._p("camera", False, 0), 0.0); self.assertGreater(env._p("camera", False, 1), 0.0)
        # the curriculum replays failures, mutated, more often than fresh draws
        cur = SC.Curriculum(0); cur.buf = [("weather", 5, 0)] * 6
        draws = [cur.draw() for _ in range(6)]
        self.assertGreaterEqual(sum(1 for d in draws if d[3]), 3); self.assertTrue(all(d[2] == 1 for d in draws if d[3]))
        row = cur.log_iter(0, [("weather", True), ("weather", False), ("comms_loss", True)])
        self.assertEqual(row["fail/weather"], 0.5); self.assertEqual(row["fail/comms_loss"], 1.0)
        res = SC.run_suite(E.policy_target, 2, kit, episodes=1)
        self.assertEqual(set(res), set(SC.NAMES)); self.assertIsNotNone(res["low_battery"]["pass_share"])


if __name__ == "__main__":
    unittest.main()
