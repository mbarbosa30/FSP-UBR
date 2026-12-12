"""Ear-layout accounting. No campaign and no network."""
import unittest

import env as E
from shift_world import build, configure


class EarLayout(unittest.TestCase):
    def test_a_crossing_is_not_counted_as_a_band(self):
        truth = (30.0, 0.0)
        band = [((0.0, 0.0), 90.0, "normal")]
        self.assertEqual(E.fix_method(band, truth)[0], "band")
        crossing = [((0.0, 10.0), 108.43494882292201, "quiet"), ((30.0, 10.0), 180.0, "loud")]
        self.assertEqual(E.fix_method(crossing, truth)[0], "crossing")
        self.assertEqual(E.fix_method(crossing + band, truth)[0], "crossing")
        self.assertIsNone(E.fix_method([((0.0, 0.0), 90.0, None)], truth)[0])

    def test_a_loud_source_is_not_handed_back_as_its_own_band(self):
        self.assertNotEqual(E.estimate_band("loud", 60.0, 0.0)[0], "loud")

    def test_six_db_moves_some_band_calls_and_the_pass_rule_is_fixed(self):
        import ear_layout as EL
        flipped = E.band_sensitivity(6.0)
        self.assertGreater(flipped["+6"]["locate_flips"] + flipped["-6"]["locate_flips"], 0)
        # v21's 3 hits in 185. The next count that clears that interval is the power bar.
        self.assertFalse(EL.separated(3, 185, 12, 185))
        self.assertGreater(EL.hits_to_separate(3, 185), 12)

    def test_post_mics_use_the_same_world(self):
        configure()
        plain = build(2400, "fence_walker", 10, post_mics=False)
        proposed = build(2400, "fence_walker", 10, post_mics=True)
        self.assertEqual(plain.world_sha, proposed.world_sha)
        self.assertEqual(plain.post_mics, ())
        self.assertEqual(plain.ear_layout, "robots")
        self.assertGreater(len(proposed.post_mics), 0)
        self.assertEqual(proposed.ear_layout, "posts_mics")
        self.assertEqual(proposed.post_mics, tuple(dict.fromkeys(int(p["node"]) for p in proposed.posts)))


if __name__ == "__main__":
    unittest.main()
