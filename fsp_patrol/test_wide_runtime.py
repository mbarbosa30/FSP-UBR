"""v21-only observation and SIM memory invariants; no real recordings."""
import os
import unittest
from unittest.mock import patch

import numpy as np

from observation_clock import ObservationClock
import shift_world as world


class ClockTests(unittest.TestCase):
    def test_capture_jitter_duplicate_and_bounded_spread(self):
        clock = ObservationClock()
        self.assertEqual(clock.group(1., 1.06, 0), 1.)
        self.assertEqual(clock.group(1.001, 1.07, 1), 1.)
        self.assertEqual(clock.group(1.001, 1.09, 1), 1.)
        self.assertEqual(clock.group(1.019, 1.10, 2), 1.)
        self.assertNotEqual(clock.group(1.021, 1.11, 3), 1.)
        self.assertNotEqual(clock.group(1.002, 1.12, 0), 1.)

    def test_no_future_or_stale_records(self):
        clock = ObservationClock()
        self.assertIsNone(clock.group(2., 1., 0))
        self.assertIsNone(clock.group(float("nan"), 1., 0))
        self.assertIsNone(clock.group(0., 11., 0))
        self.assertEqual(clock.group(20., 20.1, 1), 20.)
        self.assertEqual(clock.group(19.999, 20.2, 0), 20.)


class WideShiftTests(unittest.TestCase):
    def setUp(self):
        for ctx in (patch.dict(os.environ, FSP_SITEBRAIN="1"), patch.object(world,"WIDE",True)):
            ctx.start()
            self.addCleanup(ctx.stop)
        self.env = world.build(2401, "noise_only", 10)

    def test_sample_on_route_without_committing_destination(self):
        e = self.env
        origin, target = e.pos[0], e.candidates(0)[0]
        e.step(0,0)
        halfway = float(e.free_at[0]/2)
        e.t = halfway
        np.testing.assert_allclose(e.capture_position(0), (e.s.nodes[origin]+e.s.nodes[target])/2)
        self.assertEqual(e.pos[0],origin)
        e.t = 0.
        e.response_policy = lambda f: "listen"
        e.site_runtime.flush(5.)
        self.assertGreater(e.site_runtime.counts["transit_samples"], 0)

    def test_visual_history_is_observed_only_after_delivery(self):
        e, seen = self.env, []
        e.response_policy = lambda f: seen.append(f) or "listen"
        rt = e.site_runtime
        with patch.object(rt,"send",return_value={"arrive_s":.25}):
            rt.false_visual(0)
            rt.flush(.1)
            self.assertFalse(seen)
            rt.flush(.25)
            e.t = 1.
            rt.false_visual(0)
            rt.flush(1.25)
        self.assertEqual(seen[0][21],0.)
        self.assertGreater(seen[1][21],0.)
        self.assertEqual(rt.counts["visual_memory"],1)
        self.assertEqual(rt.false_pages,0)
        self.assertEqual(rt.rewards[:2],[0.,0.])


if __name__ == "__main__":
    unittest.main()
