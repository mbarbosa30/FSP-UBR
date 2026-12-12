"""v6 is not scored until the pass rule is locked. The shipped file stays a proposal."""
import json
import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
import v6_compare


class V6Tests(unittest.TestCase):
    def test_shipped_rule_is_not_locked_and_does_not_score(self):
        rule = v6_compare.load_rule()
        self.assertFalse(rule["locked"])
        self.assertEqual(rule["status"], "proposal")
        self.assertNotIn("candidate_minus_incumbent_min", rule)
        result = v6_compare.compare(rule, 0.40, {"real_only": 0.55, "sim_pretrained": 0.70})
        self.assertFalse(result["ran"])
        self.assertFalse(result["scores_read"])
        self.assertIsNone(result["winner"])
        self.assertEqual(result["incumbent"], "rfdetr_s640_10class_v5_fp16.plan")

    def test_a_locked_rule_can_name_the_arm_without_reading_clips(self):
        rule = {"schema": "fsp.v6-pass-rule/v1", "status": "locked", "locked": True, "candidate_minus_incumbent_min": 0.02, "incumbent": v6_compare.INCUMBENT}
        result = v6_compare.compare(rule, 0.40, {"real_only": 0.41, "sim_pretrained": 0.50})
        self.assertTrue(result["ran"])
        self.assertEqual(result["winner"], "sim_pretrained")
        self.assertFalse(result["passed"]["real_only"])
        self.assertTrue(result["passed"]["sim_pretrained"])

    def test_locked_without_a_bar_still_refuses(self):
        rule = {"schema": "fsp.v6-pass-rule/v1", "status": "locked", "locked": True}
        result = v6_compare.compare(rule, 0.40, {"real_only": 0.9, "sim_pretrained": 0.9})
        self.assertFalse(result["scores_read"])
        self.assertIsNone(result["winner"])


if __name__ == "__main__":
    unittest.main()
