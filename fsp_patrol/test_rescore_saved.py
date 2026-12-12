"""Saved-stream scoring. No simulator and no network."""
import unittest

if __package__:
    from . import rescore_saved as RS
else:
    import rescore_saved as RS


def stream():
    # Cell is 5 m. Segment 0 is 30 m east of the origin. Segment 1 is the origin.
    head = {"schema": "fsp.patrol-telemetry/0.2", "strategy": "learned", "sites": [7],
            "site_maps": {"7": {"cell_m": 5.0, "segs": [[6, 0], [0, 0]]}}}
    events = [
        {"site": 7, "t": 0.0, "r": 0, "ev": "move", "x_m": 0.0, "y_m": 10.0},
        {"site": 7, "t": 0.0, "r": 1, "ev": "move", "x_m": 30.0, "y_m": 10.0},
        {"site": 7, "t": 10.0, "r": -1, "ev": "intruder_arrive", "seg": 0, "iid": 1},
        # True distance would be about 31 m. The logged range is a decoy and must be ignored.
        {"site": 7, "t": 12.0, "r": 0, "ev": "cue", "seg": 0, "doa_deg": 108.43494882292201, "range_m": 1.0},
        {"site": 7, "t": 14.0, "r": 1, "ev": "cue", "seg": 0, "doa_deg": 180.0, "range_m": 1.0},
        {"site": 7, "t": 40.0, "r": 0, "ev": "eyes", "seg": 0},
        {"site": 7, "t": 50.0, "r": -1, "ev": "intruder_arrive", "seg": 1, "iid": 2},
        {"site": 7, "t": 55.0, "r": 0, "ev": "cue", "seg": 1, "doa_deg": 90.0, "range_m": 0.0},
    ]
    return head, events


class Rescore(unittest.TestCase):
    def test_a_true_range_on_one_bearing_is_not_a_location(self):
        head, events = stream()
        score = RS.tripwire(events, head["site_maps"])
        self.assertEqual(score["arrivals"], 2)
        self.assertEqual(score["located_alerts"], 1)
        self.assertEqual(score["time_to_located_median_s"], 4.0)
        self.assertLess(score["fix_error_median_m"], 1.0)
        self.assertEqual(score["located_before_eyes"], 1)
        self.assertEqual(score["missing_position"], 0)

    def test_one_bearing_can_use_a_loudness_band_and_not_the_true_distance(self):
        point = RS.band_fix((0.0, 0.0), 90.0, "normal")
        self.assertAlmostEqual(point[0], 30.0, places=6)
        self.assertAlmostEqual(point[1], 0.0, places=6)
        self.assertIsNone(RS.band_fix((0.0, 0.0), 90.0, None))
        self.assertIsNone(RS.cross_fix([((0.0, 0.0), 90.0)]))

    def test_a_true_loudness_label_does_not_locate_and_a_level_band_can(self):
        import env as E
        self.assertEqual(E.estimate_band("normal", 30.0, 0.0)[0], "normal")
        self.assertNotEqual(E.estimate_band("loud", 60.0, 0.0)[0], "loud")
        head = {"site_maps": {"7": {"cell_m": 5.0, "segs": [[6, 0]]}}}

        def located(extra):
            events = [
                {"site": 7, "t": 0.0, "r": 0, "ev": "move", "x_m": 0.0, "y_m": 0.0},
                {"site": 7, "t": 10.0, "r": -1, "ev": "intruder_arrive", "seg": 0, "iid": 1},
                {"site": 7, "t": 12.0, "r": 0, "ev": "cue", "seg": 0, "doa_deg": 90.0, **extra},
            ]
            return RS.tripwire(events, head["site_maps"])["located_alerts"]

        self.assertEqual(located({"loud": "loud", "range_m": 30.0}), 0)
        self.assertEqual(located({"band": "normal"}), 1)

    def test_a_cue_without_a_robot_position_is_not_counted_as_a_miss(self):
        head, events = stream()
        events = [e for e in events if e["ev"] != "move"]
        score = RS.tripwire(events, head["site_maps"])
        self.assertEqual(score["located_alerts"], 0)
        self.assertGreater(score["missing_position"], 0)

    def test_header_without_a_map_is_refused(self):
        with self.assertRaises(ValueError):
            RS.tripwire([], {})


if __name__ == "__main__":
    unittest.main()
