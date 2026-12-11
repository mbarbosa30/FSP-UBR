"""Synthetic sensor readings only. Run with python3 fsp_patrol/test_site_engram.py."""
import json
import unittest

if __package__:
    from .site_engram import SiteMemory
else:
    from site_engram import SiteMemory


EMPTY = (0., 0., 0.)


class SiteMemoryTests(unittest.TestCase):
    def setUp(self):
        self.memory = SiteMemory("sim-a")

    def test_missing_future_expired_and_historical_reads(self):
        m = self.memory
        m.observe("light", 0., 10., "meter")
        self.assertEqual(m.features("other", 10.), EMPTY)
        self.assertEqual(m.features("light", 9.), EMPTY)
        self.assertEqual(m.features("light", 10.), (0., 1., .5))
        self.assertEqual(m.features("light", 1810.), EMPTY)
        self.assertEqual(m.features("light", 910.), (0., .5, .5))

    def test_retries_corrections_and_independent_sensors(self):
        m = self.memory
        for _ in range(3):
            m.observe("light", 0., 0., "meter-a")
        self.assertEqual(m.features("light", 0.), (0., 1., .5))
        m.observe("light", 1., 0., "meter-a", ttl_s=10.)
        self.assertEqual(m.features("light", 0.), (1., 1., .5))
        m.observe("light", 0., 0., "meter-b")
        self.assertEqual(m.features("light", 0.), (.5, 1., 2 / 3))
        self.assertEqual(m.features("light", 10.)[0], 0.)
        m.observe("light", 0., 0., "meter-b", ttl_s=0.)
        self.assertEqual(m.features("light", 10.), EMPTY)

    def test_order_independent_weighting_and_individual_expiry(self):
        rows = [("light", 0., 0., "meter", 10.), ("light", 1., 5., "meter", 20.)]
        other = SiteMemory("sim-a")
        for m, readings in ((self.memory, rows), (other, reversed(rows))):
            for row in readings:
                m.observe(*row)
            self.assertEqual(m.features("light", 4.), (0., .6, .5))
            self.assertEqual(m.features("light", 5.), (2 / 3, 1., 2 / 3))
            self.assertEqual(m.features("light", 10.), (1., .75, .5))
            self.assertEqual(m.features("light", 25.), EMPTY)
        self.assertEqual(self.memory.snapshot(), other.snapshot())

    def test_fractional_time_just_before_expiry(self):
        m = self.memory
        start, ttl = 3 * 2.**-53, 1.5
        m.observe("light", 1., start, "meter", ttl)
        mean, freshness, _ = m.features("light", ttl + 2.**-52)
        self.assertEqual(mean, 1.)
        self.assertGreater(freshness, 0.)
        self.assertEqual(m.features("light", start + ttl), EMPTY)

    def test_summary_is_only_active_aggregate_counts(self):
        m = self.memory
        m.observe("area-a", .1, 0., "meter-a", 3.)
        m.observe("area-a", .2, 1., "meter-b")
        m.observe("area-b", .4, 2., "meter-b")
        m.observe("area-c", .8, 4., "meter-c")
        before = m.snapshot()
        self.assertEqual(json.loads(json.dumps(m.summary(2.), allow_nan=False)),
                         dict(active_keys=2, active_sources=2, active_observations=3))
        self.assertEqual(m.summary(3.), dict(active_keys=2, active_sources=1, active_observations=2))
        self.assertEqual(m.snapshot(), before)

    def test_private_roundtrip_reset_and_site_boundary(self):
        m = self.memory
        m.observe("area-a", .25, 1., "meter-a", 2.)
        saved = json.loads(json.dumps(m.snapshot(), allow_nan=False))
        self.assertEqual(saved["observations"][0]["source"], "meter-a")
        with self.assertRaises(ValueError):
            SiteMemory("sim-b").restore(saved)
        m.reset()
        self.assertEqual(m.features("area-a", 1.), EMPTY)
        m.restore(saved)
        self.assertEqual(m.snapshot(), saved)
        self.assertEqual(m.features("area-a", 2.), (.25, .5, .5))
        self.assertEqual(m.features("area-a", 3.), EMPTY)

    def test_failed_restore_is_atomic(self):
        m = self.memory
        m.observe("area-a", .5, 0., "meter")
        saved = m.snapshot()
        row = saved["observations"][0]
        for change in (dict(schema="fsp.engram/0.1"), dict(observations=[row, row]),
                       dict(observations=[dict(row, value=1.), dict(row, value=-1.)]),
                       dict(observations=[row] * (m.MAX_OBSERVATIONS + 1))):
            with self.assertRaises(ValueError):
                m.restore({**saved, **change})
            self.assertEqual(m.snapshot(), saved)

    def test_capacity_keeps_latest_even_with_late_arrivals(self):
        m = self.memory
        for i in reversed(range(m.MAX_OBSERVATIONS + 1)):
            m.observe(f"sample-{i}", .5, i, "meter")
        self.assertEqual(m.features("sample-0", 0.), EMPTY)
        m.observe("sample-1", 1., 1., "meter")
        self.assertEqual(m.features("sample-1", 1.), (1., 1., .5))
        m.observe("new", .75, m.MAX_OBSERVATIONS + 1, "meter")
        self.assertEqual(m.features("sample-1", 1.), EMPTY)
        self.assertEqual(len(m.snapshot()["observations"]), m.MAX_OBSERVATIONS)

    def test_invalid_inputs_never_change_state(self):
        m = self.memory
        good = dict(key="light", value=.5, at_s=0., source="meter", ttl_s=1.)
        for bad in (-1., float("nan"), float("inf"), True, "0"):
            for name in ("at_s", "value", "ttl_s"):
                with self.assertRaises(ValueError):
                    m.observe(**{**good, name: bad})
            with self.assertRaises(ValueError):
                m.features("light", bad)
            with self.assertRaises(ValueError):
                m.summary(bad)
        with self.assertRaises(ValueError):
            m.observe(**dict(good, value=1.01))
        for bad in (None, " ", "x" * 129):
            with self.assertRaises(ValueError):
                SiteMemory(bad)
            for name in ("key", "source"):
                with self.assertRaises(ValueError):
                    m.observe(**{**good, name: bad})
        self.assertEqual(m.snapshot()["observations"], [])


if __name__ == "__main__":
    unittest.main()
