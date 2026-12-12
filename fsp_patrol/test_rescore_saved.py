"""Saved-stream scoring. No simulator and no network."""
import unittest

if __package__:
    from . import rescore_saved as RS
else:
    import rescore_saved as RS


def stream():
    head = {"schema": "fsp.patrol-telemetry/0.2", "strategy": "learned", "sites": [7],
            "site_maps": {"7": {"cell_m": 5.0, "segs": [[0, 0], [20, 0]]}}}
    events = [
        {"site": 7, "t": 0.0, "r": 0, "ev": "move", "x_m": 0.0, "y_m": 0.0},
        {"site": 7, "t": 10.0, "r": -1, "ev": "intruder_arrive", "seg": 0, "iid": 1},
        {"site": 7, "t": 14.0, "r": 0, "ev": "cue", "seg": 0, "doa_deg": 90.0, "range_m": 20.0},
        {"site": 7, "t": 40.0, "r": 0, "ev": "eyes", "seg": 0},
        {"site": 7, "t": 50.0, "r": -1, "ev": "intruder_arrive", "seg": 1, "iid": 2},
        {"site": 7, "t": 55.0, "r": 0, "ev": "cue", "seg": 1, "doa_deg": 0.0, "range_m": 20.0},
    ]
    return head, events


class Rescore(unittest.TestCase):
    def test_located_alert_uses_the_logged_position_and_bearing(self):
        head, events = stream()
        # Robot at the origin. Segment 0 is due east, so a 90 degree bearing locates it.
        # The same bearing is 100 m off segment 1, which is not a located alert.
        score = RS.tripwire(events, head["site_maps"])
        self.assertEqual(score["arrivals"], 2)
        self.assertEqual(score["located_alerts"], 1)
        self.assertEqual(score["time_to_located_median_s"], 4.0)
        self.assertEqual(score["eyes"], 1)
        self.assertEqual(score["time_to_eyes_median_s"], 30.0)
        self.assertEqual(score["missing_position"], 0)

    def test_a_cue_without_a_robot_position_is_not_counted_as_a_miss(self):
        head, events = stream()
        events = [e for e in events if e["ev"] != "move"]
        score = RS.tripwire(events, head["site_maps"])
        self.assertEqual(score["located_alerts"], 0)
        self.assertEqual(score["missing_position"], 2)

    def test_header_without_a_map_is_refused(self):
        with self.assertRaises(ValueError):
            RS.tripwire([], {})


if __name__ == "__main__":
    unittest.main()
