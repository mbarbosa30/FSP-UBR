"""The assumed bed sweep reports false alarms at -6, 0 and +6 dB."""
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import scenes as SC


class T(unittest.TestCase):
    def test_a_point_over_one_per_hour_blocks_tuning(self):
        out = SC.bed_false_alarm_sweep(0.35, {-6.0: 2.5, 0.0: 0.4, 6.0: 0.2})
        self.assertEqual([p["shift_db"] for p in out["points"]], [-6.0, 0.0, 6.0])
        self.assertTrue(all(p["label"] == "ASSUMED" for p in out["points"]))
        self.assertIn("not tuned until there is real site audio", out["note"])

    def test_missing_clips_leave_the_numeric_sweep_pending(self):
        out = SC.bed_false_alarm_sweep(0.35, None)
        self.assertEqual(out["numeric"], "pending")
        self.assertTrue(all(p["false_alarms_per_h"] is None for p in out["points"]))


if __name__ == "__main__":
    unittest.main()
