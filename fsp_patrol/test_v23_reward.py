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
