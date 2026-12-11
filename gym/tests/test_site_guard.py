import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import site_guard as G


class SiteGuard(unittest.TestCase):
    def test_sines_is_refused(self):
        with self.assertRaises(SystemExit):
            G.resolve_training_site("/tmp/sines-heldout", "/tmp")

    def test_unset_is_only_the_training_twin(self):
        home = self.id()  # not a home; the private twin is absent
        self.assertEqual(G.resolve_training_site("", "/no/such/home"), "")

    def test_explicit_other_site_is_kept(self):
        path = G.resolve_training_site("/tmp/site-twin", "/tmp")
        self.assertTrue(path.endswith("site-twin"))
        self.assertFalse(G.is_sines(path))


if __name__ == "__main__":
    unittest.main()
