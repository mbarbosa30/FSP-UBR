"""Run with python3 fsp_patrol/test_site_metrics.py; no simulator needed."""
import unittest

if __package__:
    from .site_metrics import paired, summarize
else:
    from site_metrics import paired, summarize


def site(seed=0):
    counts = {"drone_watch": 1, "fence_walker": 1, "comms_stress": 1,
              "subghz": 1, "two_at_once": 2, "noise_only": 0}
    return [dict(seed=seed, family=family, eyes=[15] * n, pages=[60] * n,
                 false_pages=0, busy=0, hours=1.0, cost=2.0, decisions=1, agree_hand=1)
            for family, n in counts.items()]


class SummaryTests(unittest.TestCase):
    def test_smoke_panel_and_overlap_denominators(self):
        rows = site()
        rows[4].update(eyes=[30, None], pages=[30, None])
        score = summarize(rows)
        self.assertIs(score["qualified"], True)
        self.assertEqual(score["eyes15"], 4 / 6)
        self.assertEqual(score["eyes30"], 5 / 6)
        self.assertEqual(score["review"], 5 / 6)
        self.assertEqual(score["two"], 0.5)
        self.assertEqual(score["both"], 0)
        self.assertEqual(summarize(rows + site(1))["both"], 0.5)
        self.assertIsNone(score["eyes30_possible"])

    def test_thirty_second_gate_ignores_events_no_camera_could_reach(self):
        rows = site()
        # Six mixed events. Only the drone can be seen within 30 s. It was late.
        # The fence event was seen, but its floor is 80 s, so it is not a 30 s miss.
        rows[0].update(eyes=[40], pages=[50], eyes_floor=[3])
        for row in rows[1:5]:
            row["eyes_floor"] = [80] * len(row["eyes"])
        rows[5]["eyes_floor"] = []
        score = summarize(rows)
        self.assertEqual(score["eyes30"], 5 / 6)
        self.assertEqual(score["possible_events"], 1)
        self.assertEqual(score["eyes30_possible"], 0)
        self.assertEqual(score["review_possible"], 0)
        self.assertAlmostEqual(score["eyes_lag_s"], (37 + 5 * (15 - 80)) / 6)
        self.assertFalse(score["qualified"])

    def test_deadlines_are_inclusive_and_pages_match_by_index(self):
        rows = site()
        rows[0].update(eyes=[0], pages=[0])
        rows[1].update(eyes=[30.01], pages=[50])
        rows[2].update(eyes=[60], pages=[60])
        rows[3].update(eyes=[15], pages=[60.01])
        rows[4].update(eyes=[30, None], pages=[29, 30])
        score = summarize(rows)
        self.assertEqual(score["eyes15"], 2 / 6)
        self.assertEqual(score["eyes30"], 3 / 6)
        self.assertEqual(score["eyes60"], 5 / 6)
        self.assertEqual(score["review"], 1 / 6)
        self.assertEqual([score[k] for k in ("lte", "fence", "down", "subghz")], [1, 0, 0, 1])
        self.assertFalse(score["qualified"])

    def test_queue_is_not_delivery_or_an_extra_false_page(self):
        rows = site()
        rows[-1]["busy"] = 17
        rows[0].update(busy=4, pages=[None])
        score = summarize(rows)
        self.assertEqual(score["quiet"], 1)
        self.assertEqual(score["false_per_h"], 0)
        self.assertEqual(score["mixed_false_per_h"], 0)
        self.assertEqual(score["review"], 5 / 6)
        self.assertFalse(score["qualified"])  # No timely page in drone_watch.

    def test_review_floor_and_family_coverage_across_sites(self):
        rows = site() + site(1)
        for row in rows[6:]:
            row["pages"] = [None] * len(row["eyes"])
        self.assertEqual(summarize(rows)["review"], 0.5)
        self.assertTrue(summarize(rows)["qualified"])
        rows[4]["pages"][0] = None  # Still covers every family.
        self.assertFalse(summarize(rows)["qualified"])

    def test_pooled_exposure_and_decision_counts(self):
        rows = site()
        rows[0].update(hours=6, cost=12, decisions=5, agree_hand=0, false_pages=1)
        rows[-1].update(hours=10, cost=0)
        score = summarize(rows)
        self.assertEqual(score["agree"], 5 / 10)
        self.assertEqual(score["cost_per_h"], 20 / 20)
        self.assertEqual(score["mixed_false_per_h"], 1 / 10)
        self.assertEqual(score["false_per_h"], 0)
        self.assertTrue(score["qualified"])
        rows[0]["hours"] = 5.999
        self.assertFalse(summarize(rows)["qualified"])

    def test_quiet_nights_and_empty_exposure_are_separate_gates(self):
        rows = [row for seed in range(10) for row in site(seed)]
        rows[-1]["false_pages"] = 1
        self.assertEqual(summarize(rows)["quiet"], 0.9)
        self.assertEqual(summarize(rows)["false_per_h"], 0.1)
        self.assertTrue(summarize(rows)["qualified"])
        rows[-1]["false_pages"] = 2
        self.assertFalse(summarize(rows)["qualified"])
        rows[-1].update(false_pages=1, hours=11)
        rows[5]["false_pages"] = 1
        self.assertEqual(summarize(rows)["false_per_h"], 0.1)
        self.assertFalse(summarize(rows)["qualified"])

    def test_no_decisions_is_not_perfect_agreement(self):
        rows = site()
        for row in rows:
            row.update(decisions=0, agree_hand=0)
        self.assertIsNone(summarize(rows)["agree"])

    def test_missing_duplicate_or_incomplete_sites_fail_closed(self):
        rows = site()
        for panel in ([], rows[:-1], rows[1:], rows + [rows[0]], rows + site(1)[:-1]):
            self.assertIs(summarize(panel)["qualified"], False)
        for key in rows[0]:
            with self.subTest(missing=key):
                panel = site()
                del panel[0][key]
                self.assertIs(summarize(panel)["qualified"], False)

    def test_inconsistent_event_counts_fail_closed(self):
        for index, count in ((4, 1), (4, 3), (5, 1), (0, 0), (0, 2)):
            rows = site()
            rows[index].update(eyes=[1] * count, pages=[2] * count)
            self.assertFalse(summarize(rows)["qualified"])
        rows = site()
        rows[4]["pages"].pop()
        self.assertFalse(summarize(rows)["qualified"])

    def test_invalid_measurements_fail_closed(self):
        for key, value in (("hours", 0), ("hours", float("inf")), ("cost", float("nan")),
                           ("false_pages", -1), ("busy", 0.5), ("seed", False),
                           ("family", "other"), ("decisions", -1), ("agree_hand", 2),
                           ("eyes", [-1]), ("pages", [float("nan")]), ("eyes", None)):
            with self.subTest(key=key, value=value):
                rows = site()
                rows[0][key] = value
                self.assertFalse(summarize(rows)["qualified"])


class PairedTests(unittest.TestCase):
    def test_signed_pooled_difference_and_single_site_interval(self):
        candidate, baseline = site(), site()
        baseline[4].update(eyes=[None, 15], pages=[None, 60])
        candidate[4]["pages"] = [None, None]
        result = paired(candidate, baseline)
        for key, delta in (("eyes30", 1 / 6), ("review", -1 / 6), ("both", 1)):
            self.assertEqual(result[key]["mean"], delta)
            self.assertEqual(result[key]["ci95"], [delta, delta])

    def test_whole_sites_resampled_together_in_seed_order(self):
        candidate, baseline = site() + site(1), site() + site(1)
        for row in candidate[:6] + baseline[6:]:
            row.update(eyes=[None] * len(row["eyes"]), pages=[None] * len(row["pages"]))
        result = paired(candidate, baseline)
        self.assertEqual(paired(candidate[::-1], baseline), result)
        for key in ("eyes30", "review", "both"):
            self.assertEqual(result[key]["mean"], 0)
            self.assertEqual(result[key]["ci95"], [-1, 1])
            self.assertEqual(paired(candidate, candidate[::-1])[key]["ci95"], [0, 0])

    def test_never_intersect_mismatched_panels(self):
        rows = site()
        for baseline in ([], site(1), rows[:-1], rows + [rows[0]], rows + site(1)):
            with self.assertRaises(ValueError):
                paired(rows, baseline)
        with self.assertRaises(ValueError):
            paired(rows[:-1], rows[:-1])


if __name__ == "__main__":
    unittest.main()
