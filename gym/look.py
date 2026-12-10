"""Field look for synthetic frames: what a cheap unrectified webcam does to a scene that the renderer does not.

Measured on real field video from a low ground camera: auto-exposure is metered on the sky, so the sky
clips and the ground goes nearly black; dark corners; colour casts that drift between frames; motion blur on jolts;
and the robot's own wheel in the lower-left corner. A profile's "look" block turns these on, with ranges that apply()
samples per frame from a key (the output file name), so a dataset is reproducible.

    "look": {"gamma": [2.2, 3.2], "clip_pct": [80, 90], "black": [0.03, 0.08], "vignette": [0.3, 0.6], "wb": 0.08,
             "blur_p": 0.3, "blur_px": [2, 7], "occluder": [[x, y], ...]}   # occluder in pixels at the profile size

apply() returns the new PNG bytes and the occluder mask (or None), so the caller can drop boxes hidden behind the body.
Only numpy and Pillow.
"""
import hashlib, io

import numpy as np


def _rng(key):
    return np.random.default_rng(int(hashlib.sha256(key.encode()).hexdigest()[:16], 16))


def _pick(r, v):
    return float(r.uniform(v[0], v[1])) if isinstance(v, (list, tuple)) else float(v)


def occluder_mask(poly, w, h, ref_size):
    """Polygon (pixels at ref_size) -> boolean mask at w x h."""
    from PIL import Image, ImageDraw
    rw, rh = (int(v) for v in str(ref_size).lower().split("x"))
    pts = [(x * w / rw, y * h / rh) for x, y in poly]
    im = Image.new("L", (w, h), 0)
    ImageDraw.Draw(im).polygon(pts, fill=255)
    return np.asarray(im) > 127


def _blur_line(a, length, angle):
    """Linear motion blur by averaging shifted copies (no OpenCV needed)."""
    n = max(1, int(round(length)))
    if n < 2:
        return a
    dx, dy = np.cos(angle), np.sin(angle)
    acc = np.zeros_like(a)
    for i in range(n):
        t = i - (n - 1) / 2
        acc += np.roll(np.roll(a, int(round(t * dy)), axis=0), int(round(t * dx)), axis=1)
    return acc / n


def apply(png, look, key, size=None):
    from PIL import Image
    im = Image.open(io.BytesIO(png)).convert("RGB")
    w, h = im.size
    a = np.asarray(im, dtype=np.float32) / 255.0
    r = _rng(key)
    day = (look.get("tod") or "").lower() == "day"   # the tone was measured at dusk: milder by day (below)
    if look.get("p") is not None and r.random() >= look["p"]:   # only a share of frames: the look was measured at dusk
        return png, None
    # motion blur first: it happens in the scene, before the sensor clips
    if look.get("blur_p") and r.random() < look["blur_p"]:
        a = _blur_line(a, _pick(r, look.get("blur_px", [2, 7])), float(r.uniform(-0.6, 0.6)) + (np.pi / 2 if r.random() < 0.4 else 0.0))
    # white balance drift
    if look.get("wb"):
        a = a * (1.0 + r.uniform(-look["wb"], look["wb"], 3)).astype(np.float32)
    # vignetting: radial fall-off to the corners
    if look.get("vignette"):
        v = _pick(r, look["vignette"]) * (0.5 if day else 1.0)   # the fall-off shows most against a dusk sky
        yy, xx = np.mgrid[0:h, 0:w]
        rr = ((xx - w / 2) / (w / 2)) ** 2 + ((yy - h / 2) / (h / 2)) ** 2
        a = a * (1.0 - v * np.clip(rr / 2.0, 0, 1) ** 1.2)[..., None].astype(np.float32)
    # exposure metered on the brightest part: the clip_pct percentile of luma goes to white, then a gamma darkens mids.
    # The tone numbers were measured on a dusk clip (backlit sky, dark ground): in a daytime scene only a mild version applies
    # (gamma pulled most of the way back to 1, no crushed blacks), as the same camera by day does not silhouette people.
    if look.get("gamma"):
        y = 0.299 * a[..., 0] + 0.587 * a[..., 1] + 0.114 * a[..., 2]
        top = max(float(np.percentile(y, _pick(r, look.get("clip_pct", [84, 93])))), 1e-3)
        g = _pick(r, look["gamma"]); g = 1.0 + 0.25 * (g - 1.0) if day else g
        a = np.clip(a / (top if not day else max(top, float(np.percentile(y, 99)))), 0, 1) ** g
        if look.get("black") and not day:   # the sensor's black level crushes the darkest shadows
            k = _pick(r, look["black"]); a = np.clip((a - k) / (1 - k), 0, 1)
    a = np.clip(a, 0, 1)
    mask = None
    if look.get("occluder"):
        mask = occluder_mask(look["occluder"], w, h, look.get("size", size or f"{w}x{h}"))
        # Render realistic textured rubber own-tyre & fender shading (not a flat solid polygon) so the detector
        # learns to ignore the rover's own tyre in the lower FOV (fixes the 66.8% field own-tyre FP storm).
        ys, xs = np.nonzero(mask)
        if len(ys):
            yn = (ys - ys.min()) / max(1.0, float(ys.max() - ys.min()))
            xn = (xs - xs.min()) / max(1.0, float(xs.max() - xs.min()))
            # Curved cylindrical rubber shading + angled tread lugs + subtle dust/mud grit
            cyl = np.clip(1.0 - 0.55 * (xn - 0.35) ** 2 - 0.35 * (yn - 0.45) ** 2, 0.25, 1.0)
            phase = r.uniform(0.0, 2.0 * np.pi)
            freq = r.uniform(14.0, 26.0)
            tread = 0.5 + 0.5 * np.sin((yn * freq + xn * 5.0) * 2.0 * np.pi + phase)
            tread = (tread > 0.45).astype(np.float32) * 0.055
            base = (0.045 + 0.065 * r.random()) * cyl + tread * cyl
            if day:
                base = base * 1.65 + 0.03
            dust = r.uniform(0.0, 0.035) * np.array([1.15, 1.05, 0.85], dtype=np.float32)
            grit = r.normal(0.0, 0.014, (len(ys), 3)).astype(np.float32)
            a[ys, xs] = np.clip(base[:, None] + dust[None, :] + grit, 0.01, 0.45)
    buf = io.BytesIO()
    Image.fromarray((a * 255 + 0.5).astype(np.uint8)).save(buf, format="PNG")
    return buf.getvalue(), mask


def hidden_share(box, mask):
    """Share of a box's area behind the occluder mask."""
    if mask is None:
        return 0.0
    h, w = mask.shape
    x0, y0, x1, y1 = (int(round(v)) for v in box)
    x0, y0, x1, y1 = max(0, x0), max(0, y0), min(w, x1), min(h, y1)
    if x1 <= x0 or y1 <= y0:
        return 0.0
    return float(mask[y0:y1, x0:x1].mean())
