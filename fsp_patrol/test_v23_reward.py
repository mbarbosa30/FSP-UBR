"""v23 page payoff. No campaign."""
import unittest

import env as E
from shift_eval import evidence_page_credit, false_page_lambda
from site_runtime import ACTIONS, FEATURES, permitted


class PageReward(unittest.TestCase):
    def test_a_located_page_pays_without_eyes_and_eyes_are_a_bonus(self):
        self.assertEqual(evidence_page_credit(None, 20, True), 1.0)
        self.assertEqual(evidence_page_credit(10, 20, True), 1.25)
        self.assertEqual(evidence_page_credit(None, 20, False), 0.0)
        self.assertEqual(evidence_page_credit(10, 80, True), 0.0)

    def test_lambda_rises_above_the_budget_and_falls_below_it(self):
        lam, ema = 0.0, 0.0
        for _ in range(30):
            lam, ema = false_page_lambda(lam, 5.0, ema, budget=0.1)
        self.assertGreater(lam, 1.0)
        for _ in range(5000):
            lam, ema = false_page_lambda(lam, 0.0, ema, budget=0.1)
            if lam == 0.0:
                break
        self.assertEqual(lam, 0.0)
        saturated, ema = 0.0, 0.0
        for _ in range(5000):
            saturated, ema = false_page_lambda(saturated, 100.0, ema, budget=0.1)
        self.assertEqual(saturated, 20.0)

    def test_a_refused_clone_can_write_the_camera_table(self):
        from train import camera_range_rows
        listed = [{"band": "0-10m", "light": "day", "p": 0.85}]
        self.assertEqual(camera_range_rows(listed), listed)
        self.assertEqual(camera_range_rows({("0-10m", "night"): 0.5043}),
                         [{"band": "0-10m", "light": "night", "p": 0.5043}])
        # sorted(dict) is the list the refused path used to call .items() on.
        as_sorted = sorted({("35m+", "day"): 0.2})
        self.assertIsInstance(as_sorted, list)
        self.assertEqual(camera_range_rows(as_sorted), [])
        stopped = {"at_iter": -1, "reason": "clone_below_rule", "detect": 0.505, "rule": 0.594, "drop": 0.08}
        record = {"stopped_early": stopped, "camera_p_range": camera_range_rows(listed)}
        self.assertEqual(record["stopped_early"]["reason"], "clone_below_rule")
        self.assertEqual(record["camera_p_range"][0]["p"], 0.85)

    def test_a_cue_can_still_alert(self):
        features = [0.0] * len(FEATURES)
        features[3] = 2.0 / 3.0
        features[13] = 0.0
        self.assertTrue(permitted(features)[ACTIONS.index("alert")])

    def test_a_same_place_pair_is_not_a_two_ear_crossing(self):
        truth = (0.0, 10.0)
        same = [((0.0, 0.0), 0.0, "normal", "robot:0"), ((0.0, 0.0), 40.0, "normal", "robot:0")]
        self.assertEqual(E.crossing_kind(same, truth), "same_place")
        moved = [((0.0, 10.0), 108.43494882292201, "normal", "robot:0"),
                 ((6.0, 10.0), 180.0, "normal", "robot:0")]
        self.assertEqual(E.crossing_kind(moved, (30.0, 0.0)), "one_sender_moved")
        two = [((0.0, 10.0), 108.43494882292201, "quiet", "robot:0"),
               ((30.0, 10.0), 180.0, "loud", "post:1")]
        self.assertEqual(E.crossing_kind(two, (30.0, 0.0)), "two_senders")


if __name__ == "__main__":
    unittest.main()
