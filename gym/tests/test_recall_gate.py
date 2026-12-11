import os, sys, unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import recall_gate as G


def ev(recall_1, recall_5=None):
    person = {}
    if recall_1 is not None:
        person["1"] = {"recall": recall_1}
    if recall_5 is not None:
        person["5"] = {"recall": recall_5}
    return {"operating_points": {"by_class": {"person": person}}}


class T(unittest.TestCase):
    def test_v11_drop_refuses(self):
        gate = G.recall_gate(ev(0.4684, 0.4684), ev(0.674, 0.674))
        self.assertFalse(gate["pass"])
        self.assertEqual(gate["reason"], "person_recall_drop")
        self.assertEqual([row["budget"] for row in gate["budgets"] if row["verdict"] == "drop"], ["1", "5"])

    def test_hold_passes(self):
        gate = G.recall_gate(ev(0.70, 0.72), ev(0.674, 0.70))
        self.assertTrue(gate["pass"])
        self.assertEqual(gate["reason"], "person_recall_held")

    def test_missing_is_not_zero_and_not_a_pass(self):
        self.assertIsNone(G.person_recall({}, 1))
        self.assertIsNone(G.person_recall(ev(None), 1))
        gate = G.recall_gate(ev(0.8, 0.8), {})
        self.assertFalse(gate["pass"])
        self.assertEqual(gate["reason"], "no_parent_recall")

    def test_one_budget_dropping_refuses(self):
        gate = G.recall_gate(ev(0.70, 0.40), ev(0.674, 0.50))
        self.assertFalse(gate["pass"])
        self.assertEqual([row["budget"] for row in gate["budgets"] if row["verdict"] == "drop"], ["5"])

    def test_collapsed_budgets_are_one_comparison_and_still_refuse_a_drop(self):
        def card(recall, n_neg=125):
            point = {"recall": recall, "allowed_fp": 0, "neg_frames": n_neg, "threshold": 0.8}
            return {"operating_points": {"by_class": {"person": {"1": dict(point), "5": dict(point)}}}}
        gate = G.recall_gate(card(0.5684), card(0.674))
        self.assertTrue(gate["collapsed_budgets"])
        self.assertFalse(gate["paired"])
        self.assertFalse(gate["pass"])
        self.assertEqual(gate["reason"], "person_recall_drop")
        self.assertEqual(len(gate["budgets"]), 1)


if __name__ == "__main__":
    unittest.main()
