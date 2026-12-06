"""clip_signature on synthetic frames only: a signature has the expected fields, a set matches itself, and a brighter,
blur-free set is measurably further from a dark, blurred one."""
import os, sys

import numpy as np
import pytest

cv2 = pytest.importorskip("cv2")
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import clip_signature as C  # noqa: E402


def frames(n, dark, blur, seed=0):
    r = np.random.default_rng(seed)
    for i in range(n):
        f = np.zeros((188, 336, 3), np.uint8); f[:70] = 240                       # sky
        g = (r.random((118, 336)) * (40 if dark else 160)).astype(np.uint8); f[70:] = g[..., None]
        cv2.line(f, (160, 10), (162, 69), (20, 20, 20), 2)                          # a pole against the sky
        yield cv2.GaussianBlur(f, (9, 9), 4) if blur else f


def test_signature_fields_and_gap():
    a = C.signature(frames(30, True, True), fps=10, f_px=126)
    for k in ("blur", "sky_clip", "ground_level", "skyline_row", "thin_clutter", "blur_share", "no_sky_share"):
        assert k in a
    assert a["schema"] == C.SCHEMA and a["frames"] == 30
    same = C.gap(a, C.signature(frames(30, True, True, seed=1), fps=None, f_px=126))
    other = C.gap(a, C.signature(frames(30, False, False, seed=2), fps=None, f_px=126))
    assert other["ground_level"] > same["ground_level"] and other["blur_share"] >= same["blur_share"]
    p = C.profile(a)   # a still synthetic scene has no measurable shake, so no jit; roll needs vertical structures in 30% of frames
    assert p["status"].startswith("measured") and "tilt_note" in p["measured"]
