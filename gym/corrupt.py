"""Weather and lens corruptions for scoring a detector under bad conditions (SIM): fog, raindrops on the lens, dusk glare.

Deterministic per image (seeded), PIL + numpy only. They are image-space approximations of what the twin does not render
yet; the corrupted frames are the same held-out test images, so the score is a separate condition on the same test-set
hash. Strengths are assumed, not measured.
"""
import numpy as np
from PIL import Image, ImageFilter

NAMES = ("fog", "rain", "glare", "cam_720p", "cam_480p", "cam_360p", "jpeg_q30", "motion_blur", "low_light", "low_light_enh", "motion_blur_enh")
STRENGTH = {"fog": 0.55, "rain": 22, "glare": 0.65,   # assumed: fog veil opacity, drops per frame, glare peak
            "jpeg_q30": 30, "motion_blur": 9, "low_light": 0.35}   # camera settings: JPEG quality, blur length px at 640, gain
# Camera settings (for the hardware spec sweep, fsp_patrol/specs.py): what a cheaper or leaner camera setting does to the
# same frames. cam_<N>p: the sensor delivers N lines, the model sees them upscaled to its input (detail lost, size kept).
# Only resolutions below the renders' own can be measured this way. jpeg_q30: a heavily compressed stream. motion_blur:
# a fast rover with a slow shutter. low_light: a smaller sensor at dusk (dimmer, noisier).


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


def lines(n):
    def f(im, r):
        w, h = im.size
        if h <= n:
            return im
        return im.resize((max(1, round(w * n / h)), n), Image.BILINEAR).resize((w, h), Image.BILINEAR)
    return f


def jpeg(im, r):
    import io
    b = io.BytesIO(); im.save(b, "JPEG", quality=int(STRENGTH["jpeg_q30"])); b.seek(0)
    return Image.open(b).convert("RGB")


def motion_blur(im, r):
    w, h = im.size; L = max(3, int(round(STRENGTH["motion_blur"] * w / 640))); a = np.asarray(im).astype(np.float32)
    k = np.ones(L, np.float32) / L; out = np.zeros_like(a)
    for c in range(3):   # horizontal: the rover drives and turns, the scene smears sideways
        out[..., c] = np.apply_along_axis(lambda x: np.convolve(x, k, mode="same"), 1, a[..., c])
    return Image.fromarray(np.clip(out, 0, 255).astype(np.uint8))


def low_light(im, r):
    a = np.asarray(im).astype(np.float32) * STRENGTH["low_light"]
    a = a + r.normal(0, 6.0, a.shape)   # sensor noise after the gain
    return Image.fromarray(np.clip(a / STRENGTH["low_light"] * 0.8, 0, 255).astype(np.uint8))


def enhance(im):
    """The software filter a robot could run before its detector: denoise, stretch the contrast, lift the shadows."""
    from PIL import ImageFilter, ImageOps
    im = im.filter(ImageFilter.MedianFilter(3)); im = ImageOps.autocontrast(im, cutoff=1)
    a = np.asarray(im).astype(np.float32) / 255.0
    return Image.fromarray(np.clip(255 * a ** 0.8, 0, 255).astype(np.uint8))


def sharpen(im):
    from PIL import ImageFilter
    return im.filter(ImageFilter.UnsharpMask(radius=2, percent=120, threshold=2))


def apply(name, im, seed):
    r = np.random.default_rng([NAMES.index(name.replace("_enh", "")), int(seed)])   # a filtered condition gets the same noise as its plain one: paired
    return {"fog": fog, "rain": rain, "glare": glare, "cam_720p": lines(720), "cam_480p": lines(480), "cam_360p": lines(360),
            "jpeg_q30": jpeg, "motion_blur": motion_blur, "low_light": low_light,
            # the same degradations, then the software filter: does filtering the image before the detector win anything back?
            "low_light_enh": lambda im, r: enhance(low_light(im, r)), "motion_blur_enh": lambda im, r: sharpen(motion_blur(im, r))}[name](im.convert("RGB"), r)
