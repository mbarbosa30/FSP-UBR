"""The training draw is tracked bodies. The walker is not in it."""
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
    def test_draw_stays_on_tracked_bodies(self):
        seen = set()
        for seed in range(200):
            d = body.draw(seed, CFG)
            seen.add(d["platform"])
            self.assertEqual(d["platform"], "tracked")
            self.assertIn(d["battery_wh"], (133.0, 200.0, 266.0))
            self.assertEqual(d["eye_m"], 1.0)
            self.assertGreaterEqual(d["fleet"], 1)
            self.assertLessEqual(d["fleet"], 6)
            self.assertTrue(d["kit"])
            self.assertNotIn("go2", d["name"])
        self.assertEqual(seen, {"tracked"})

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
            self.assertAlmostEqual(float(vec[-1]), 2 / 6)
        finally:
            if old is None:
                os.environ.pop("FSP_BODY", None)
            else:
                os.environ["FSP_BODY"] = old


if __name__ == "__main__":
    unittest.main()
