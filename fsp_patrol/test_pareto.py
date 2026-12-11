"""The joint-design sampler, without the simulator."""
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import pareto


class T(unittest.TestCase):
    def test_latin_covers_each_factor(self):
        options = {"hearing": {"now": 1, "off": 1, "array8": 1}, "battery": {"now": 1, "200": 1}, "platform": {"go2": 1}}
        rows = pareto.latin(options, 6, seed=1)
        self.assertEqual(len(rows), 6)
        self.assertTrue(all("platform" not in r for r in rows))
        self.assertIn("array8", {r["hearing"] for r in rows})

    def test_front_drops_a_dominated_design(self):
        rows = [{"name": "a", "cost_units": 10, "detect_rate": 0.5},
                {"name": "b", "cost_units": 12, "detect_rate": 0.4},
                {"name": "c", "cost_units": 9, "detect_rate": 0.2}]
        self.assertEqual(pareto.pareto_front(rows), ["a", "c"])

    def test_front_keeps_a_row_that_is_worse_on_false_alerts(self):
        rows = [{"name": "a", "cost_units": 10, "detect_rate": 0.6, "km": 1.0, "area_ha": 5.0,
                 "fleet_false_alerts_per_h": 4.0, "wh_per_find": 2.0},
                {"name": "b", "cost_units": 10, "detect_rate": 0.6, "km": 1.0, "area_ha": 5.0,
                 "fleet_false_alerts_per_h": 1.0, "wh_per_find": 2.0}]
        self.assertEqual(pareto.pareto_front(rows), ["b"])

    def test_acquire_skips_a_choice_already_scored(self):
        options = {"hearing": {"off": 1, "array": 1}, "battery": {"133": 1, "200": 1}}
        seen = {"choice": {"hearing": "off", "battery": "133"}, "detect_rate": 0.4}
        nxt = pareto.acquire([seen], options, 1, seed=3)
        self.assertEqual(len(nxt), 1)
        self.assertNotEqual(nxt[0], seen["choice"])


if __name__ == "__main__":
    unittest.main()
