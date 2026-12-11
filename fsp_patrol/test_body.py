"""The training draw is tracked bodies plus a humanoid. The walker is not in it."""
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import env as E
import body


CFG = {
    "surfaces": {"asphalt": (0.5, 20.0, 0.01), "grass": (0.4, 30.0, 0.02)},
    "camera_view": {"mode": "all", "fov_deg": 110.0},
    "relief": {"eye_m": 1.0},
    "sensors": {"camera": {"range": 30.0}},
}


class BodyDraw(unittest.TestCase):
    def test_draw_includes_the_g1_and_keeps_the_walker_out(self):
        seen = set()
        g1 = 0
        for seed in range(400):
            d = body.draw(seed, CFG)
            seen.add(d["platform"])
            self.assertIn(d["platform"], ("tracked", "g1"))
            self.assertNotIn("go2", d["name"])
            self.assertGreaterEqual(d["fleet"], 1)
            self.assertLessEqual(d["fleet"], 6)
            self.assertTrue(d["kit"])
            if d["platform"] == "g1":
                g1 += 1
                self.assertEqual(d["kit"], ["camera", "lidar", "mics"])
                self.assertEqual(d["eye_m"], 1.15)
                self.assertEqual(d["fov_deg"], 90.0)
                self.assertEqual(d["battery_wh"], 433.0)
                self.assertFalse(d["thermal"])
                self.assertNotIn("radar", d["kit"])
            else:
                self.assertIn(d["battery_wh"], (133.0, 200.0, 266.0))
                self.assertIn(d["eye_m"], (0.5, 1.0, 1.6))
                self.assertIn(d["fov_deg"], (80.0, 110.0, 140.0))
        self.assertEqual(seen, {"tracked", "g1"})
        self.assertGreater(g1 / 400, 0.05)
        self.assertLess(g1 / 400, 0.30)
        panel = body.selection_draws(CFG)
        self.assertEqual(len(panel), 16)
        self.assertEqual([d["name"] for d in panel], [d["name"] for d in body.selection_draws(CFG)])
        self.assertTrue(all(d["platform"] in ("tracked", "g1") for d in panel))
        self.assertTrue(all("go2" not in d["name"] for d in panel))

    def test_eleven_features_and_thermal_vary(self):
        cols = [set() for _ in range(12)]
        mics = 0
        for seed in range(400):
            d = body.draw(seed, CFG)
            kit = set(d["kit"])
            mic_n = 4 if "mics" in kit else (1 if "mic1" in kit else 0)
            vals = (
                int("camera" in kit), int("radar" in kit), int("lidar" in kit),
                int("mics" in kit), int("mic1" in kit), d["fov_deg"], d["eye_m"],
                round(d["top_speed"], 3), mic_n, d["battery_wh"], d["fleet"], int(d["thermal"]),
            )
            for col, val in zip(cols, vals):
                col.add(val)
            mics += int("mics" in kit)
        for col in cols:
            self.assertGreater(len(col), 1)
        self.assertGreater(mics / 400, 0.2)
        self.assertLess(mics / 400, 0.55)

    def test_wildlife_is_camera_only_and_paired(self):
        import copy
        cfg = copy.deepcopy(E.CFG)
        cfg["horizon_s"] = 60.0
        cfg["intruder_rate_per_h"] = 0.0
        event = [{"kind": "wildlife", "t0": 0.0}]
        quiet = E.Patrol(E.Site(2, cfg=cfg), 1, seed=9, sensors=["lidar"], cfg=cfg, events=event)
        E.run(quiet, E.policy_loop)
        self.assertEqual(quiet.stats["false_alerts"], 0)
        cam_a = E.Patrol(E.Site(2, cfg=cfg), 1, seed=9, sensors=["camera"], cfg=cfg, events=event)
        cam_b = E.Patrol(E.Site(2, cfg=cfg), 1, seed=9, sensors=["camera"], cfg=cfg, events=event)
        E.run(cam_a, E.policy_loop)
        E.run(cam_b, E.policy_loop)
        self.assertEqual(cam_a.stats["false_alerts"], cam_b.stats["false_alerts"])

    def test_confirm_and_slew_read_cfg(self):
        old_c, old_s = E.CFG.get("two_sensor_confirm"), E.CFG.get("camera_slew")
        try:
            E.CFG["two_sensor_confirm"] = False
            E.CFG["camera_slew"] = False
            self.assertFalse(E.two_sensor_on())
            self.assertFalse(E.slew_on())
            E.CFG["two_sensor_confirm"] = True
            E.CFG["camera_slew"] = True
            self.assertTrue(E.two_sensor_on())
            self.assertTrue(E.slew_on())
        finally:
            E.CFG["two_sensor_confirm"] = old_c
            E.CFG["camera_slew"] = old_s

    def test_same_seed_same_body(self):
        self.assertEqual(body.draw(7, CFG), body.draw(7, CFG))

    def test_observation_grows_only_when_asked(self):
        old = os.environ.get("FSP_BODY")
        try:
            os.environ.pop("FSP_BODY", None)
            off = E.Patrol(E.Site(3), 1, seed=3, sensors=["camera"])
            self.assertEqual(off.obs(0).shape[1], E.Patrol.NF)
            os.environ["FSP_BODY"] = "1"
            on = E.Patrol(E.Site(3), 2, seed=3, sensors=["camera", "mics"])
            self.assertEqual(on.obs(0).shape[1], E.Patrol.NF + E.BODY_NF)
            vec = on.obs(0)[0, -E.BODY_NF:]
            self.assertEqual(list(vec[:5]), [1.0, 0.0, 0.0, 1.0, 0.0])
            self.assertAlmostEqual(float(vec[10]), 2 / 6)
            self.assertIn(float(vec[11]), (0.0, 1.0))
        finally:
            if old is None:
                os.environ.pop("FSP_BODY", None)
            else:
                os.environ["FSP_BODY"] = old


if __name__ == "__main__":
    unittest.main()
