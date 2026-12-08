"""python3 fsp_patrol/test_patrol_gates.py: the early-stop, ships and mean predicates behind train.py.

Pure functions (fsp_patrol/patrol_gates.py), so they run without torch. The numbers in the v6 case come
from run-97f98328: it stopped at iter 99 of 300 with the clone never beaten by MIN_GAIN on validation.
"""
import os, sys, unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import patrol_gates as PG


class T(unittest.TestCase):
    def test_mean_or_none(self):
        self.assertIsNone(PG.mean_or_none([]))
        self.assertIsNone(PG.mean_or_none([None, None]))
        self.assertEqual(PG.mean_or_none([1, 2]), 1.5)
        self.assertEqual(PG.mean_or_none([0.1234, 0.1234]), 0.123)

    def test_early_stop_v6_case(self):
        # no gain at all since the clone (last gain iter -1): first possible stop is iter 99, the
        # earliest MIN_ITERS (100) allows -- exactly where v6 stopped out of 300
        self.assertFalse(PG.should_stop_early(74, -1, 300))
        self.assertTrue(PG.should_stop_early(99, -1, 300))
        self.assertTrue(PG.should_stop_early(124, -1, 300))

    def test_early_stop_gain_resets_the_clock(self):
        self.assertFalse(PG.should_stop_early(99, 24, 300))    # gain at 24: only 75 iters since
        self.assertTrue(PG.should_stop_early(124, 24, 300))    # 100 iters since, patience exhausted
        self.assertFalse(PG.should_stop_early(148, 49, 300))   # gain at 49: 99 iters since, one short
        self.assertTrue(PG.should_stop_early(149, 49, 300))    # 100 iters since: patience exhausted

    def test_early_stop_never_on_the_last_iteration(self):
        self.assertFalse(PG.should_stop_early(299, -1, 300))   # nothing left to save
        self.assertFalse(PG.should_stop_early(0, -1, 300))

    def test_gained_needs_the_full_min_gain(self):
        self.assertFalse(PG.gained(0.444, 0.44, 0.005))
        self.assertTrue(PG.gained(0.445, 0.44, 0.005))

    def test_ships_rule_on_no_clear_gain(self):
        ships, why = PG.ships_decision({"mean": 0.0, "ci95": [-0.01, 0.01], "sites": 40, "verdict": "no clear difference"})
        self.assertEqual(ships, "rule")
        self.assertIn("rule ships", why)

    def test_ships_learned_on_a_clear_gain(self):
        ships, _ = PG.ships_decision({"mean": 0.05, "ci95": [0.01, 0.09], "sites": 40, "verdict": "better (95% CI above 0)"})
        self.assertEqual(ships, "learned")

    def test_ships_rule_when_the_interval_dips_or_the_field_check_fails(self):
        self.assertEqual(PG.ships_decision({"mean": 0.05, "ci95": [-0.02, 0.10]})[0], "rule")
        self.assertEqual(PG.ships_decision({"mean": -0.03, "ci95": [-0.06, 0.0]})[0], "rule")
        self.assertEqual(PG.ships_decision(None)[0], "rule")
        self.assertEqual(PG.ships_decision({"mean": 0.05, "ci95": [0.01, 0.09]}, ok_field=False)[0], "rule")


if __name__ == "__main__":
    unittest.main()
