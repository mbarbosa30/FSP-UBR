"""Weather and lens corruptions for scoring a detector under bad conditions (SIM): fog, raindrops on the lens, dusk glare.

Deterministic per image (seeded), PIL + numpy only. They are image-space approximations of what the twin does not render
yet; the corrupted frames are the same held-out test images, so the score is a separate condition on the same test-set
hash. Strengths are assumed, not measured.
"""
import numpy as np
from PIL import Image, ImageFilter

NAMES = ("fog", "rain", "glare")
STRENGTH = {"fog": 0.55, "rain": 22, "glare": 0.65}   # assumed: fog veil opacity, drops per frame, glare peak


def fog(im, r):
    a = np.asarray(im).astype(np.float32); h, w = a.shape[:2]
    depth = np.linspace(1.0, 0.35, h)[:, None, None]   # farther (higher in the frame) gets more veil
    veil = STRENGTH["fog"] * depth * (0.85 + 0.15 * r.random())
    out = a * (1 - veil) + 205.0 * veil
    return Image.fromarray(np.clip(out, 0, 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(1.2))


def rain(im, r):
    """Water drops on the lens: round blurred patches that smear what is behind them."""
    w, h = im.size; blurred = im.filter(ImageFilter.GaussianBlur(max(3, w // 90)))
    mask = Image.new("L", (w, h), 0); m = np.zeros((h, w), np.float32); yy, xx = np.mgrid[0:h, 0:w]
    for _ in range(int(STRENGTH["rain"] * (0.7 + 0.6 * r.random()))):
        cx, cy, rad = r.uniform(0, w), r.uniform(0, h), r.uniform(w * 0.015, w * 0.06)
        m = np.maximum(m, np.clip(1 - ((xx - cx) ** 2 + (yy - cy) ** 2) / rad ** 2, 0, 1))
    mask = Image.fromarray((np.sqrt(m) * 255).astype(np.uint8))
    out = Image.composite(blurred, im, mask)
    a = np.asarray(out).astype(np.float32) * 0.92 + 8   # a little contrast lost to the wet lens
    return Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))


def glare(im, r):
    """Low sun near the frame edge: a warm bloom and lifted blacks."""
    a = np.asarray(im).astype(np.float32); h, w = a.shape[:2]
    cx, cy = r.uniform(0.6, 1.0) * w if r.random() < .5 else r.uniform(0, 0.4) * w, r.uniform(0, 0.35) * h
    yy, xx = np.mgrid[0:h, 0:w]; d = np.sqrt((xx - cx) ** 2 + (yy - cy) ** 2) / max(w, h)
    g = STRENGTH["glare"] * np.exp(-(d / 0.35) ** 2)[..., None]
    out = a * (1 - 0.6 * g) + np.array([255, 220, 170], np.float32) * g
    return Image.fromarray(np.clip(out, 0, 255).astype(np.uint8))


def apply(name, im, seed):
    r = np.random.default_rng([NAMES.index(name), int(seed)])
    return {"fog": fog, "rain": rain, "glare": glare}[name](im.convert("RGB"), r)
