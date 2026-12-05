"""Real lens for synthetic frames: render a wider pinhole image, then bend it into the measured lens.

The simulator renders a pinhole camera. A real wide-angle webcam stream is not rectified, so straight lines bend near
the edges and the corners see further out than a pinhole of the same centre scale would. A profile with a "lens" block
describes that lens with the one-parameter-pair division model used by the self-calibration:

    u = d / (1 + lambda1 * |d|^2 + lambda2 * |d|^4)

where d is the distorted (observed) point and u the pinhole point, both in units of the focal length f_px, measured
from the image centre, at the profile's size. The renderer is given a pinhole field of view just wide enough to fill
every output pixel (render_hfov), and warp() resamples that render into the lens. map_box() moves a 2D box the same way.

Only numpy and Pillow, which the gym already installs with rfdetr.
"""
import io, math

import numpy as np


def _size(size):
    w, h = (int(v) for v in str(size).lower().split("x"))
    return w, h


def undistort_norm(dx, dy, lens):
    r2 = dx * dx + dy * dy
    s = 1.0 / (1.0 + lens["lambda1"] * r2 + lens["lambda2"] * r2 * r2)
    return dx * s, dy * s


def distort_norm(ux, uy, lens, iters=30):
    """Inverse of undistort_norm by fixed-point iteration (the model is mild enough for this to converge)."""
    dx, dy = np.array(ux, float), np.array(uy, float)
    for _ in range(iters):
        r2 = dx * dx + dy * dy
        k = 1.0 + lens["lambda1"] * r2 + lens["lambda2"] * r2 * r2
        dx, dy = ux * k, uy * k
    return dx, dy


def f_at(size, lens):
    """Lens focal length in pixels at this image size (the profile gives it at lens['size'])."""
    w, _ = _size(size)
    w0, _ = _size(lens.get("size", size))
    return lens["f_px"] * w / w0


def render_hfov(size, lens, margin=1.01):
    """Pinhole horizontal field of view (deg) whose render covers every pixel of the lensed output."""
    w, h = _size(size)
    f = f_at(size, lens)
    xs = np.array([0, w, 0, w, 0, w, w / 2, w / 2], float) - w / 2
    ys = np.array([0, 0, h, h, h / 2, h / 2, 0, h], float) - h / 2
    ux, uy = undistort_norm(xs / f, ys / f, lens)
    half = max(np.abs(ux).max(), np.abs(uy).max() * w / h) * margin   # pinhole render has the same aspect as the output
    return round(2 * math.degrees(math.atan(half)), 2)


def real_hfov(size, lens):
    w, h = _size(size)
    f = f_at(size, lens)
    ux, _ = undistort_norm(np.array([w / 2 / f]), np.array([0.0]), lens)
    return round(2 * math.degrees(math.atan(abs(ux[0]))), 1)


def _src_f(w, hfov_deg):
    return (w / 2) / math.tan(math.radians(hfov_deg) / 2)


def warp(png, lens, hfov_render, size=None):
    """PNG bytes of a pinhole render at hfov_render -> PNG bytes through the lens, same size."""
    from PIL import Image
    im = Image.open(io.BytesIO(png)).convert("RGB")
    w, h = im.size
    f, fs = f_at(size or f"{w}x{h}", lens), _src_f(w, hfov_render)
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float64)
    ux, uy = undistort_norm((xx + 0.5 - w / 2) / f, (yy + 0.5 - h / 2) / f, lens)
    sx, sy = ux * fs + w / 2 - 0.5, uy * fs + h / 2 - 0.5
    a = np.asarray(im, dtype=np.float32)
    x0, y0 = np.floor(sx).astype(int), np.floor(sy).astype(int)
    fx, fy = (sx - x0)[..., None], (sy - y0)[..., None]
    x0c, x1c = np.clip(x0, 0, w - 1), np.clip(x0 + 1, 0, w - 1)
    y0c, y1c = np.clip(y0, 0, h - 1), np.clip(y0 + 1, 0, h - 1)
    out = (a[y0c, x0c] * (1 - fx) * (1 - fy) + a[y0c, x1c] * fx * (1 - fy) + a[y1c, x0c] * (1 - fx) * fy + a[y1c, x1c] * fx * fy)
    buf = io.BytesIO()
    Image.fromarray(np.clip(out + 0.5, 0, 255).astype(np.uint8)).save(buf, format="PNG")
    return buf.getvalue()


def map_box(box, w, h, lens, hfov_render, n=9):
    """[x0, y0, x1, y1] in the pinhole render -> tight box in the lensed image (edges sampled, then clipped)."""
    x0, y0, x1, y1 = box
    t = np.linspace(0, 1, n)
    px = np.concatenate([x0 + (x1 - x0) * t, np.full(n, x1), x0 + (x1 - x0) * t, np.full(n, x0)])
    py = np.concatenate([np.full(n, y0), y0 + (y1 - y0) * t, np.full(n, y1), y0 + (y1 - y0) * t])
    f, fs = f_at(f"{w}x{h}", lens), _src_f(w, hfov_render)
    dx, dy = distort_norm((px - w / 2) / fs, (py - h / 2) / fs, lens)
    qx, qy = dx * f + w / 2, dy * f + h / 2
    return [max(0.0, float(qx.min())), max(0.0, float(qy.min())), min(float(w), float(qx.max())), min(float(h), float(qy.max()))]
