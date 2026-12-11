import os, sys, unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from noise_split import split_noise


class T(unittest.TestCase):
    def test_halves_are_stable_and_disjoint(self):
        names = [f"noise-{i:03d}.wav" for i in range(40)]
        a, b = split_noise(names)
        again, _ = split_noise(list(reversed(names)))
        self.assertEqual(a, again)
        self.assertFalse(set(a) & set(b))
        self.assertEqual(sorted(set(a) | set(b)), names)

    def test_one_file_refuses(self):
        with self.assertRaises(ValueError):
            split_noise(["only.wav"] * 3)


if __name__ == "__main__":
    unittest.main()
