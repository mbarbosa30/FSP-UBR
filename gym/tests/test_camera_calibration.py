import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import camera_calibration as C


class T(unittest.TestCase):
    def test_plan_mixes_poses_on_yards_the_detector_has_not_trained(self):
        with self.assertRaises(ValueError):
            C.plan(["port", "energy"])
        with self.assertRaises(ValueError):
            C.plan(["yard-a"], seed=40)
        rows = C.plan(["yard-a", "yard-b"])
        self.assertEqual(len(rows), 12 * 100)
        self.assertEqual(len({r["seed"] for r in rows}), len(rows))
        self.assertTrue(all(r["seed"] > C.SEEN_SEED_MAX and r["site"] in ("yard-a", "yard-b") for r in rows))
        self.assertTrue(all(r["frames"] == 1 and r["threshold"] == 0.59 and r["calibration"] for r in rows))
        cell = [r for r in rows if r["band"] == "10-20m" and r["light"] == "dusk"]
        self.assertEqual({r["pose"] for r in cell}, {"walk", "crouch", "seated"})
        self.assertGreater(sum(r["pose"] == "walk" for r in cell), 30)
        self.assertTrue(all(r["occlusion"] == "none" for r in cell if r["pose"] == "walk"))
        self.assertTrue(all(r["occlusion"] == "partial" for r in cell if r["pose"] != "walk"))
        hold = C.hold_for(cell[1])
        self.assertEqual(hold["pose"], cell[1]["pose"])
        self.assertEqual(hold["occlusion"], cell[1]["occlusion"])
        self.assertTrue(hold["calibration"])

    def test_a_short_cell_is_still_missing(self):
        full = {(name, light): 100 for light in C.LIGHTS for _lo, _hi, name in C.BANDS}
        self.assertEqual(C.missing(full), [])
        full[("0-10m", "day")] = 14
        self.assertIn({"band": "0-10m", "light": "day", "clips": 14, "need": 100}, C.missing(full))


if __name__ == "__main__":
    unittest.main()
