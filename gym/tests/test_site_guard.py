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

    def test_renamed_folder_is_refused_when_the_config_name_says_sines(self):
        import tempfile
        with tempfile.TemporaryDirectory() as folder:
            held = os.path.join(folder, "held-out")
            os.makedirs(held)
            with open(os.path.join(held, "config.json"), "w", encoding="utf-8") as handle:
                handle.write('{"name": "sines-heldout"}')
            with self.assertRaises(SystemExit):
                G.resolve_training_site(held, folder)
            twin = os.path.join(folder, "site-twin")
            os.makedirs(twin)
            with open(os.path.join(twin, "config.json"), "w", encoding="utf-8") as handle:
                handle.write('{"name": "training-twin"}')
            self.assertFalse(G.is_sines(twin))

    def test_same_bytes_are_the_held_out_site_and_a_link_resolves(self):
        import tempfile
        with tempfile.TemporaryDirectory() as folder:
            held = os.path.join(folder, "held")
            twin = os.path.join(folder, "twin")
            os.makedirs(held)
            os.makedirs(twin)
            payload = '{"name": "training-twin"}'
            for path in (held, twin):
                with open(os.path.join(path, "config.json"), "w", encoding="utf-8") as handle:
                    handle.write(payload)
            link = os.path.join(folder, "link")
            os.symlink(twin, link)
            self.assertEqual(G.identity(link), G.identity(twin))
            old = os.environ.get("FSP_HELDOUT_SITE")
            os.environ["FSP_HELDOUT_SITE"] = held
            try:
                with self.assertRaises(SystemExit):
                    G.resolve_training_site(link, folder)
            finally:
                if old is None:
                    os.environ.pop("FSP_HELDOUT_SITE", None)
                else:
                    os.environ["FSP_HELDOUT_SITE"] = old


if __name__ == "__main__":
    unittest.main()
