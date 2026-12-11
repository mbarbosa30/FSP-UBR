"""v20 controls on tiny synthetic fixtures. No acceptance or owner data."""
import json
from pathlib import Path
import sys
import unittest

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import transfer as t
import portable


class TransferTests(unittest.TestCase):
    def setUp(self):
        self.trip = t.Track(["out", "back"], np.ones((2, 1)), np.ones((2, 2)),
                            np.array([[2., 3.], [1., .5]]))
        self.fleet = np.zeros((2, 1, 2))

    def test_panels_are_disjoint_and_terrain_balanced(self):
        ids = [s for name in t.PANELS for s in t.seeds(name)]
        self.assertEqual(len(set(ids)), len(ids))
        for name in t.PANELS:
            self.assertEqual(sum(s%2 for s in t.seeds(name))*2, len(t.seeds(name)))
        self.assertNotIn("go2", (t.A, t.B))
        with self.assertRaises(ValueError):
            t.study_site((4,4,None,None))
        with self.assertRaises(ValueError):
            t.study_site((4,7,None,None))

    def test_snapshot_roundtrip_expiration_and_wrong_site_rejection(self):
        snapshot, stamp = t.handoff(7, self.trip, self.fleet)
        restored = t.recall(7, json.loads(json.dumps(snapshot)), stamp)
        self.assertEqual(set(restored), set(self.trip.keys))
        self.assertEqual(t.recall(7, snapshot, stamp+t.TTL+1), {})
        with self.assertRaises(ValueError):
            t.recall(8, snapshot, stamp)

    def test_no_use_of_B_truth_in_forecast_or_foreign_site_restore(self):
        local = {"out": [1., 0.]}
        donor = {"other": [-1., 0.]}
        def predict():
            return t.prior_predictions(self.trip, self.fleet, np.eye(2), local, donor, 42)
        before = predict()
        self.trip.actual *= 100
        after = predict()
        for key in t.ARMS:
            np.testing.assert_array_equal(after[key], before[key])
            np.testing.assert_array_equal(after[key][1], before["fleet"][1])
        self.assertGreater(after["site"][0,0], after["fleet"][0,0])
        self.assertLess(after["wrong_site"][0,0], after["fleet"][0,0])

    def test_adaptation_only_sees_completed_stretches_and_does_not_mutate_baseline(self):
        priors = {"cold": self.trip.nominal.copy()}
        log = [(1800., "out", np.array([3.,5.])), (1801., "back", np.array([99.,99.]))]
        result = t.adapt(priors, self.trip.keys, log, .5)["cold"]
        np.testing.assert_array_equal(result, [[2.,3.],[1.,1.]])
        np.testing.assert_array_equal(t.adapt(priors,self.trip.keys,log,0.)["cold"], np.ones((2,2)))

    def test_both_fresh_laps_and_both_dimensions_required(self):
        future = np.ones((2,2,2))
        self.assertTrue(t.score(self.trip.nominal, future)["met"])
        future[1,:,1] *= 1.3
        point = t.score(self.trip.nominal, future)
        self.assertLess(point["energy"], t.TARGET)
        self.assertFalse(point["met"])
        future[0,0,0] = np.nan
        with self.assertRaises(ValueError):
            t.score(self.trip.nominal, future)

    def test_censoring_and_reversal(self):
        points = [{"met":v} for v in (True,False,True,True,True)]
        self.assertEqual(t.sustained(points), 1.)
        points[-1]["met"] = False
        self.assertIsNone(t.sustained(points))
        with self.assertRaises(ValueError):
            t.sustained(points[:-1])

    def test_aggregation_keeps_non_crossers_in_all_site_estimate(self):
        def case(hour):
            return dict(hours=hour, curve=[dict(time=.1, energy=.1, met=hour is not None and b>=hour)
                                           for b in t.HOURS], unseen=dict(time=.3, energy=.4))
        rows = [dict(seed=i, donor=i+2, shared_fraction=.6, source_drive_h=2.,
                     stress={k:dict(case(1.), shared_fraction=.4, source_drive_h=2.) for k in t.STRESS},
                     arms={k:case(0. if i==0 and k=="site" else None) for k in t.ARMS}) for i in (0,1)]
        summary = t.summarize(rows)
        self.assertEqual(summary["arms"]["site"]["censored"], 1)
        self.assertEqual(summary["arms"]["fleet"]["censored"], 2)
        self.assertEqual(summary["savings"]["fleet"]["mean"], 2.)
        self.assertEqual(summary["savings_if_new_survey"]["mean"], 0.)
        self.assertEqual(summary["exploratory"]["direct_copy"]["vs_fleet"]["mean"], 3.)
        self.assertNotIn("history_sha256", json.dumps(summary))
        with self.assertRaises(ValueError):
            t.summarize(rows + [rows[0]])

    def test_robustness_probes_leave_B_trips_and_primary_sources_unchanged(self):
        primary = t.world(9250)
        *trips, probes = t.world(9250, variants=True)
        for old, new in zip(primary, trips):
            self.assertEqual(old.keys, new.keys)
            np.testing.assert_array_equal(old.actual, new.actual)
            np.testing.assert_array_equal(old.nominal, new.nominal)
        np.testing.assert_array_equal(probes["independent_map"].actual, trips[0].actual)
        self.assertFalse(np.array_equal(probes["independent_map"].x, trips[0].x))
        self.assertNotEqual(probes["different_route"].keys, trips[0].keys)

    def test_full_synthetic_path_and_new_roads_have_no_memory_advantage(self):
        sample = t.population_sample(9200)
        weights = t.fit_fleet([sample])
        bridge = t.fit_bridge([t.bridge_sample((9202,weights))])
        args = (9204,9206,weights,bridge)
        row = t.study_site(args)
        self.assertEqual(row, t.study_site(args))
        self.assertGreater(row["shared_fraction"], 0)
        for arm in ("site", "wrong_site"):
            self.assertEqual(row["arms"][arm]["unseen"], row["arms"]["fleet"]["unseen"])
        self.assertEqual(t.summarize([row])["sites"], 1)

    def test_physical_memory_is_independent_of_A_map_estimates(self):
        source, b, _, probes = t.world(9213, variants=True)
        actual, at = portable.measurements(9213, source)
        independent, at2 = portable.measurements(9213, probes["independent_map"])
        self.assertEqual(at, at2)
        self.assertEqual(set(actual), set(independent))
        for k in actual:
            np.testing.assert_array_equal(actual[k], independent[k])
        prediction = portable.apply(b, b.nominal, {}, np.ones((5,2)))
        np.testing.assert_array_equal(prediction, b.nominal)

    def test_followup_panel_excludes_all_discovery_sites(self):
        prior = {s for p in t.PANELS for s in t.seeds(p)}
        self.assertFalse(set(portable.FRESH) & set(portable.DONORS))
        self.assertFalse(prior & (set(portable.FRESH) | set(portable.DONORS)))
        with self.assertRaises(ValueError):
            portable.summarize([])
        with self.assertRaises(ValueError):
            portable.evaluate((next(iter(prior)), portable.DONORS[0], None, None, None))


if __name__ == "__main__":
    unittest.main()
