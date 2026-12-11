"""Two bearings recover a known position, and a shallow cross is refused."""
import math
import os
import random
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import fusion
import patrol_gates as PG


def _deg(origin, target):
    return math.degrees(math.atan2(target[1] - origin[1], target[0] - origin[0]))


class T(unittest.TestCase):
    def test_a_shallow_cross_is_refused(self):
        self.assertIsNone(fusion.bearing_fix([((0, 0), 0, 5), ((0, 1), 2, 5)]))

    def test_two_hundred_fixes_land_inside_their_own_covariance(self):
        rng = random.Random(11)
        inside = 0
        for _ in range(200):
            target = (rng.uniform(-20, 20), rng.uniform(10, 40))
            a = (target[0] - 25, target[1] - 20)
            b = (target[0] + 25, target[1] - 15)
            sigma = 4.0
            obs = [
                (a, _deg(a, target) + rng.gauss(0, sigma), sigma),
                (b, _deg(b, target) + rng.gauss(0, sigma), sigma),
            ]
            fix = fusion.bearing_fix(obs)
            self.assertIsNotNone(fix)
            inside += int(fusion.inside_covariance(target, fix))
        # A 2-sigma ellipse in two dimensions covers about 86% when the covariance is honest.
        self.assertGreaterEqual(inside, 160)

    def test_eyes_within_keeps_a_miss_in_the_share(self):
        self.assertEqual(PG.eyes_within_share([10, 40, None], 30), 1 / 3)
        self.assertEqual(PG.eyes_within_share([10, 20], 30), 1.0)
        self.assertIsNone(PG.eyes_within_share([]))


if __name__ == "__main__":
    unittest.main()
