"""Fast checks for the gym's pure parts (no GPU, no rfdetr): python3 gym/test_gym.py"""
import os, sys, unittest
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import cameras
from fsp_to_coco import split_of


def cp(k, n):   # imported lazily: eval_detector imports nothing heavy at module level
    from eval_detector import clopper_pearson
    return clopper_pearson(k, n)


class T(unittest.TestCase):
    def test_clopper_pearson_known_values(self):
        self.assertEqual(cp(0, 10), (0.0, 0.3085))
        self.assertEqual(cp(10, 10), (0.6915, 1.0))
        lo, hi = cp(5, 10); self.assertAlmostEqual(lo, 0.1871, 3); self.assertAlmostEqual(hi, 0.8129, 3)
        self.assertEqual(cp(0, 0), (None, None))

    def test_profiles_sample_inside_ranges_and_repeat(self):
        cfg = cameras.load()
        for name, p in cfg["profiles"].items():
            for seed in range(50):
                c = cameras.sample(name, "port", seed, cfg)
                self.assertEqual(c, cameras.sample(name, "port", seed, cfg))
                if isinstance(p["h"], list):
                    self.assertTrue(p["h"][0] <= c["h"] <= p["h"][1], (name, c["h"]))
        hs = [cameras.sample("sweep", "lab", s, cfg)["h"] for s in range(300)]
        self.assertLess(min(hs), 0.13); self.assertGreater(max(hs), 0.57)

    def test_lens_roundtrip_cover_and_boxes(self):
        import io, lens
        import numpy as np
        from PIL import Image
        L = {"model": "division", "size": "672x376", "f_px": 252.0, "lambda1": -0.0085, "lambda2": -0.0174}
        ux, uy = lens.undistort_norm(*lens.distort_norm(np.array([0.9, -0.4]), np.array([0.3, 0.5]), L), L)
        self.assertTrue(np.allclose(ux, [0.9, -0.4], atol=1e-6) and np.allclose(uy, [0.3, 0.5], atol=1e-6))
        self.assertAlmostEqual(lens.real_hfov("672x376", L), 110.2, delta=0.3)   # the measured lens
        hf = lens.render_hfov("672x376", L)
        w, h = 672, 376
        a = np.full((h, w, 3), 255, np.uint8); a[150:230, 500:560] = 0          # white render with one dark block
        buf = io.BytesIO(); Image.fromarray(a).save(buf, format="PNG")
        out = np.asarray(Image.open(io.BytesIO(lens.warp(buf.getvalue(), L, hf))))
        border = np.concatenate([out[0], out[-1], out[:, 0], out[:, -1]])
        self.assertGreater(border.min(), 200)                                     # the wider render fills every corner
        ys, xs = np.where(out[..., 0] < 128)
        bx = lens.map_box([500, 150, 560, 230], w, h, L, hf)
        self.assertTrue(all(abs(p - q) <= 2 for p, q in zip(bx, [xs.min(), ys.min(), xs.max() + 1, ys.max() + 1])), (bx, xs.min(), ys.min(), xs.max(), ys.max()))

    def test_ugv_a_profile_has_lens(self):
        c = cameras.sample("ugv-a", "lab", 3)
        self.assertIn("lens", c); self.assertGreater(c["hfov"], c["hfov_real"])
        self.assertTrue(108 <= c["hfov_real"] <= 112.5, c["hfov_real"])

    def test_look_is_seeded_and_hides_boxes_behind_the_wheel(self):
        import io, look
        import numpy as np
        from PIL import Image
        L = cameras.load()["profiles"]["ugv-a"]["look"]
        a = (np.random.default_rng(0).random((376, 672, 3)) * 255).astype(np.uint8)
        buf = io.BytesIO(); Image.fromarray(a).save(buf, format="PNG"); png = buf.getvalue()
        on = {**L, "p": 1.0}
        o1, m1 = look.apply(png, on, "k1"); o2, m2 = look.apply(png, on, "k1")
        self.assertEqual(o1, o2)                                   # reproducible per key
        self.assertGreater(look.hidden_share([0, 300, 40, 376], m1), 0.9)
        self.assertEqual(look.hidden_share([300, 100, 400, 200], m1), 0.0)
        self.assertEqual(look.apply(png, {**L, "p": 0.0}, "k1"), (png, None))

    def test_height_bins(self):
        self.assertEqual(cameras.height_bin(0.19), "15-20cm")
        self.assertEqual(cameras.height_bin(0.10), "10-15cm")
        self.assertEqual(cameras.height_bin(0.60), "45-61cm")
        self.assertEqual(cameras.height_bin(None), "unknown")

    def test_legacy_names(self):
        self.assertEqual(cameras.from_filename("fsp-dataset-port-seed3-ubr001")["profile"], "low-025-rgbd")
        self.assertEqual(cameras.from_filename("fsp-dataset-port-seed3-low-025-rgbd")["h"], 0.25)

    def test_split_is_a_function_of_the_name_only(self):
        n = "fsp-dataset-port-seed7-ubr001"
        self.assertEqual(split_of(n), split_of(n))
        # heldout_scenes is a SET of scene ids (as test_scene_split.py passes it): passing the profile string
        # "ugv-a" instead made `scene_id in heldout_scenes` a substring test, which is always False here, so the
        # result was never "test" and the test asserted nothing about the holdout.
        self.assertEqual(split_of(n, "port", None, "ugv-a", {n}), "test")

    def test_no_vendor_or_owner_names_in_public_profiles(self):
        txt = open(cameras.PROFILES_FILE).read().lower()
        for w in ("zed", "realsense", "stereolabs", "intel", "ubr"):
            self.assertNotIn(w, txt)


if __name__ == "__main__":
    unittest.main(verbosity=1)
