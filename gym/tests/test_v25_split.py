"""The fit reads the first 70% and fails if a sealed-block marker is read."""
import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
import v25_split


def session():
    frames = []
    for i in range(10):
        frames.append({"id": "f%d" % i, "t": i * 10.0, "marker": i == 9})
    return frames


class SplitTests(unittest.TestCase):
    def test_sealed_marker_is_in_the_last_20_percent(self):
        train, tune, sealed = v25_split.split_by_time(session())
        self.assertIn("f0", [frame["id"] for frame in train])
        self.assertTrue(any(frame["marker"] for frame in sealed))
        self.assertFalse(any(frame["marker"] for frame in train))
        self.assertFalse(any(frame["marker"] for frame in tune))
        self.assertLess(train[-1]["t"], sealed[0]["t"])

    def test_fit_refuses_the_sealed_marker(self):
        fit = v25_split.Fit(session())
        ids = [frame["id"] for frame in fit.frames()]
        self.assertNotIn("f9", ids)
        with self.assertRaises(RuntimeError):
            fit.read("f9")

    def test_blocks_stay_contiguous(self):
        train, tune, sealed = v25_split.split_by_time(session())
        times = [frame["t"] for frame in train + tune + sealed]
        self.assertEqual(times, sorted(times))
        self.assertEqual(len(train) + len(tune) + len(sealed), 10)


if __name__ == "__main__":
    unittest.main()
