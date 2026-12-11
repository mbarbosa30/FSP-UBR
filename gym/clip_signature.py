"""Field signature of a robot camera clip, and how far a set of rendered frames is from it.

A real patrol clip is used as the distribution the simulator must match, not as training images: this reads a clip
(or a folder of frames) and writes only aggregate numbers, so no frame leaves the machine that holds the video.

    python3 gym/clip_signature.py clip  UGV.mp4 --out field_sig.json [--f-px 252] [--every 1]
    python3 gym/clip_signature.py frames ~/fsp-data-v4-cams2/train/images --out sim_sig.json [--max 2000]
    python3 gym/clip_signature.py gap field_sig.json sim_sig.json          # per-feature distance, worst first
    python3 gym/clip_signature.py profile field_sig.json                   # measured values for a camera profile

What it measures, per frame (quantiles over the clip):
  shake    image motion of far-field features (top half; LK + partial affine) integrated to a camera angle, minus its 1 s
           running mean, in degrees: shake about the smooth path, not turning or slopes; spectrum peak (clips only, limited to fps/2)
  skyline  sky/ground boundary from a per-frame Otsu split: row as a share of height and slope in degrees. From a 0.19 m
           camera this is mostly banks, slopes and kerbs beside the path, not the horizon, so it describes the scene
  roll     body roll from near-vertical structures (poles, posts, building edges), length-weighted median
  clutter  thin dark structures against the sky (dry weed stalks, wires, fences): black-hat share in the top half
  blur     variance of the Laplacian; share of frames under the blur line (jolts at low frame rate)
  light    sky clipped share (>= 250), ground crushed share (<= 12), ground mean level, frame-to-frame exposure step
  path     excess-green share (2G - R - B) in the trapezoid straight ahead (weeds and grass in the path), and ground
           texture energy in the lower third (rough versus smooth surface)
  motion   share of frames where the robot is moving (median feature motion above 0.3 px)

Clips and rendered frames are compared on the same numbers ("gap"): a Wasserstein-1 distance per feature, scaled by
the field spread, so 0 means the same distribution and 1 means one field spread apart. The full-run scorecard can
carry the worst five features as the sim-to-real gap of that run.
Needs numpy and OpenCV only.
"""
import argparse, glob, json, math, os, sys

import numpy as np

try:
    import cv2
except ImportError:  # pragma: no cover
    sys.exit("clip_signature needs OpenCV: pip install opencv-python-headless")

SCHEMA = "fsp.clip-signature/0.1"
Q = [0.05, 0.25, 0.5, 0.75, 0.95]
BLUR_LINE = 60.0


def _gray(f):
    return cv2.cvtColor(f, cv2.COLOR_BGR2GRAY)


def horizon(g):
    """Sky/ground boundary: (row share, slope deg) or None when there is no sky in view."""
    h, w = g.shape; b = cv2.GaussianBlur(g, (5, 5), 0)
    t, m = cv2.threshold(b, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    if (m[: h // 3] > 0).mean() < 0.25 or b[: h // 4].mean() - b[-h // 4:].mean() < 25:
        return None
    xs, ys = [], []
    for x in range(w // 16, w, w // 16):
        col = m[:, x] == 0
        run = np.convolve(col.astype(np.int8), np.ones(6, np.int8), "valid") >= 6
        r = int(np.argmax(run)) if run.any() else None
        if r and 2 < r < h - 4:
            xs.append(x); ys.append(r)
    if len(xs) < 6:
        return None
    xs, ys = np.array(xs, float), np.array(ys, float)
    best = None
    for _ in range(30):   # small RANSAC: trees and posts break single columns
        i, j = np.random.choice(len(xs), 2, replace=False)
        if xs[i] == xs[j]:
            continue
        k = (ys[j] - ys[i]) / (xs[j] - xs[i]); c = ys[i] - k * xs[i]; inl = np.abs(ys - (k * xs + c)) < 4
        if best is None or inl.sum() > best[0]:
            best = (inl.sum(), inl)
    if best is None or best[0] < 5:
        return None
    k, c = np.polyfit(xs[best[1]], ys[best[1]], 1)
    return float((k * w / 2 + c) / h), float(math.degrees(math.atan(k)))


def vertical_roll(g):
    """Body roll from near-vertical structures (poles, posts, building edges, fence uprights): length-weighted median tilt
    of line segments within 25 deg of vertical, central 60% of the width (the wide lens bends lines near the edges).
    None when fewer than 3 such segments. The skyline is not used for roll: a low camera mostly sees banks and slopes."""
    h, w = g.shape; e = cv2.Canny(cv2.GaussianBlur(g, (3, 3), 0), 40, 120)
    L = cv2.HoughLinesP(e, 1, np.pi / 360, 30, minLineLength=h // 6, maxLineGap=4)
    if L is None:
        return None
    a, wt = [], []
    for x1, y1, x2, y2 in L.reshape(-1, 4):
        if not (0.2 * w < (x1 + x2) / 2 < 0.8 * w):
            continue
        d = math.degrees(math.atan2(x2 - x1, abs(y2 - y1) + 1e-9)) * (1 if y2 < y1 else -1)
        if abs(d) <= 25:
            a.append(d); wt.append(math.hypot(x2 - x1, y2 - y1))
    if len(a) < 3:
        return None
    o = np.argsort(a); c = np.cumsum(np.asarray(wt)[o]); return float(np.asarray(a)[o][np.searchsorted(c, c[-1] / 2)])


def thin_clutter(g):
    """Thin dark structures against the sky (dry weed stalks, wires, fences): black-hat share in the top half."""
    t = g[: g.shape[0] // 2]; bh = cv2.morphologyEx(t, cv2.MORPH_BLACKHAT, cv2.getStructuringElement(cv2.MORPH_RECT, (7, 7)))
    return float(((bh > 40) & (t > 60)).mean())


def path_mask(h, w):
    m = np.zeros((h, w), np.uint8)
    cv2.fillPoly(m, [np.array([[int(w * .30), h - 1], [int(w * .70), h - 1], [int(w * .56), int(h * .62)], [int(w * .44), int(h * .62)]])], 1)
    return m.astype(bool)


DARK_LINE = 40.0   # mean gray below this counts as a dark frame. Not ground_crush and not ground_level.


def frame_stats(f, pm):
    g = _gray(f); h, w = g.shape; fl = f.astype(np.int16)
    if getattr(pm, "shape", None) != g.shape:
        pm = cv2.resize(np.asarray(pm).astype(np.uint8), (w, h), interpolation=cv2.INTER_NEAREST).astype(bool)
    exg = 2 * fl[..., 1] - fl[..., 2] - fl[..., 0]
    low = g[2 * h // 3:]
    hz = horizon(g)
    return {"blur": float(cv2.Laplacian(g, cv2.CV_64F).var()),
            "sky_clip": float((g[: h // 3] >= 250).mean()), "ground_crush": float((low <= 12).mean()), "ground_level": float(low.mean() / 255),
            "path_green": float((exg[pm] > 20).mean()),
            "ground_texture": float(np.abs(cv2.Sobel(low, cv2.CV_32F, 1, 0)).mean() + np.abs(cv2.Sobel(low, cv2.CV_32F, 0, 1)).mean()),
            "skyline_row": hz[0] if hz else None, "skyline_slope_deg": hz[1] if hz else None, "roll_deg": vertical_roll(g),
            "thin_clutter": thin_clutter(g), "mean": float(g.mean())}


def motion(g0, g1):
    m = np.zeros_like(g0); m[: int(g0.shape[0] * .5)] = 255   # far field only: its image motion is rotation, not driving
    p0 = cv2.goodFeaturesToTrack(g0, 300, 0.01, 8, mask=m)
    if p0 is None or len(p0) < 12:
        return None
    p1, st, _ = cv2.calcOpticalFlowPyrLK(g0, g1, p0, None, winSize=(21, 21), maxLevel=3)
    ok = st.ravel() == 1
    if ok.sum() < 12:
        return None
    A, inl = cv2.estimateAffinePartial2D(p0[ok], p1[ok], method=cv2.RANSAC, ransacReprojThreshold=2.0)
    if A is None:
        return None
    mag = float(np.median(np.linalg.norm((p1[ok] - p0[ok]).reshape(-1, 2), axis=1)))
    return float(A[1, 2]), float(math.degrees(math.atan2(A[1, 0], A[0, 0]))), mag


def _q(v):
    v = np.asarray([x for x in v if x is not None and np.isfinite(x)], float)
    return {"n": int(len(v)), "q": [round(float(x), 4) for x in np.quantile(v, Q)] if len(v) else None,
            "mean": round(float(v.mean()), 4) if len(v) else None, "sample": [round(float(x), 4) for x in np.random.default_rng(0).choice(v, min(400, len(v)), replace=False)] if len(v) else []}


def signature(frames, fps=None, f_px=None, source="clip"):
    rows, mot, prev = [], [], None
    H = W = None
    for f in frames:
        h, w = f.shape[:2]
        if H is None:
            H, W = h, w
        # Each frame carries its own path mask. A mask built from the first frame
        # crashes when a later frame has a different height (540 against 600).
        rows.append(frame_stats(f, path_mask(h, w))); g = cv2.resize(_gray(f), None, fx=.5, fy=.5)
        if fps and prev is not None:
            mot.append(motion(prev, g))
        prev = g
    if not rows:
        raise SystemExit("no frames read")
    f_px = f_px or W * 0.375   # field estimate for the wide stereo camera at 672 px (gym/camera_profiles.json ugv-a lens)
    out = {"schema": SCHEMA, "source": source, "frames": len(rows), "size": f"{W}x{H}", "fps": fps, "f_px": round(f_px, 1)}
    for k in ("blur", "sky_clip", "ground_crush", "ground_level", "path_green", "ground_texture", "skyline_row", "skyline_slope_deg", "roll_deg", "thin_clutter"):
        out[k] = _q([r[k] for r in rows])
    hz = [r["skyline_row"] for r in rows]
    out["no_sky_share"] = round(sum(1 for x in hz if x is None) / len(hz), 4)
    out["blur_share"] = round(float(np.mean([r["blur"] < BLUR_LINE for r in rows])), 4)
    out["brightness"] = {"dark_share": round(float(np.mean([r["mean"] < DARK_LINE for r in rows])), 4)}
    if fps:   # consecutive frames only: a folder of independent renders has no exposure steps
        m = np.array([r["mean"] for r in rows]); out["exposure_step"] = _q(np.abs(np.diff(m)) / 255 if len(m) > 1 else [])
    ok = [x for x in mot if x]; deg = math.degrees(1 / f_px) * 2   # half-size frames: 2 px of the original per px
    if fps and len(ok) >= 4:
        dy = np.array([x[0] for x in ok]) * deg; rot = np.array([x[1] for x in ok]); mag = np.array([x[2] for x in ok]) * 2
        k = max(1, int(round(fps)))   # high-pass over 1 s: what is left is vibration, not turning or slopes
        hp = lambda s: s - np.convolve(s, np.ones(k) / k, "same")
        pv, rv = hp(np.cumsum(dy)), hp(np.cumsum(rot))   # camera angle about its 1 s running mean = what a still render's jitter is
        out["shake_pitch_deg"] = _q(np.abs(pv)); out["shake_roll_deg"] = _q(np.abs(rv))
        out["shake_rms_deg"] = {"pitch": round(float(np.sqrt((pv ** 2).mean())), 3), "roll": round(float(np.sqrt((rv ** 2).mean())), 3)}
        sp = np.abs(np.fft.rfft(pv * np.hanning(len(pv)))) if len(pv) > 16 else None
        if sp is not None:
            fr = np.fft.rfftfreq(len(pv), 1 / fps); i = int(np.argmax(sp[1:])) + 1
            out["shake_peak_hz"] = round(float(fr[i]), 2); out["shake_note"] = f"spectrum only to {fps / 2:g} Hz at {fps:g} fps; chassis modes above that alias"
        out["moving_share"] = round(float(np.mean(mag > 0.3)), 4); out["tracked_pairs"] = len(ok)
    return out


def read_clip(path, every=1, max_frames=None):
    cap = cv2.VideoCapture(path); fps = cap.get(cv2.CAP_PROP_FPS) or None; i = n = 0
    def gen():
        nonlocal i, n
        while True:
            ok, f = cap.read()
            if not ok or (max_frames and n >= max_frames):
                break
            if i % every == 0:
                n += 1; yield f
            i += 1
    return gen(), (fps / every if fps else None)


def read_frames(folder, max_n=2000):
    fs = sorted(glob.glob(os.path.join(folder, "**", "*.png"), recursive=True) + glob.glob(os.path.join(folder, "**", "*.jpg"), recursive=True))
    if len(fs) > max_n:
        fs = [fs[int(i)] for i in np.linspace(0, len(fs) - 1, max_n)]
    return (cv2.imread(f) for f in fs if cv2.imread(f) is not None)


def wasserstein(a, b):
    a, b = np.sort(np.asarray(a, float)), np.sort(np.asarray(b, float))
    if not len(a) or not len(b):
        return None
    u = np.linspace(0, 1, 200); return float(np.mean(np.abs(np.quantile(a, u) - np.quantile(b, u))))


def gap(field, sim):
    out = {}
    for k, v in field.items():
        if isinstance(v, dict) and "sample" in v and isinstance(sim.get(k), dict) and sim[k].get("sample"):
            fq = v["q"] or [0, 0, 0, 1, 1]; spread = (fq[3] - fq[1]) or (fq[4] - fq[0]) or 0.01   # a feature the clip never shows: 0.01
            d = wasserstein(v["sample"], sim[k]["sample"]); out[k] = round(d / spread, 3) if d is not None else None
    for k in ("no_sky_share", "blur_share"):
        if k in field and k in sim:
            out[k] = round(abs(field[k] - sim[k]) / 0.1, 3)   # in steps of 10 percentage points
    fd = (field.get("brightness") or {}).get("dark_share") if isinstance(field.get("brightness"), dict) else None
    sd = (sim.get("brightness") or {}).get("dark_share") if isinstance(sim.get("brightness"), dict) else None
    if fd is not None and sd is not None:
        out["dark_share"] = round(abs(fd - sd) / 0.1, 3)
    return dict(sorted(out.items(), key=lambda kv: -(kv[1] or 0)))


def profile(field):
    """Measured values for a camera profile block (gym/camera_profiles.json), with status 'measured from field clip'."""
    p = {}
    if field.get("shake_rms_deg"):
        sp = field.get("shake_pitch_deg") or {}
        p["jit"] = sp["q"][3] if sp.get("q") else round(field["shake_rms_deg"]["pitch"], 2)   # typical (p75) deviation, deg
        if sp.get("q"):
            p["jit_tail"] = {"p": 0.05, "deg": sp["q"][4], "note": "jolts over kerbs and cracks: 1 frame in 20 is this far off"}
    r = field.get("roll_deg") or {}
    if r.get("q") and r["n"] >= 0.3 * (field.get("frames") or 1):   # too few vertical structures: roll stays unmeasured
        v = np.abs(np.asarray(r["sample"])); small = round(float(np.quantile(v, .5)), 1); big = round(float(np.quantile(v, .95)), 1)
        p["tilt_mix"] = {"small_deg": small, "big_deg": [small, max(big, small + 1)], "p": round(float((v > small * 2).mean()), 2), "from_frames": r["n"]}
    p["blur_p"] = field.get("blur_share")
    if "tilt_mix" not in p:
        p["tilt_note"] = (f"roll not measurable from this clip: near-vertical structures in {r.get('n', 0)} of {field.get('frames')} frames, and an "
                          "upward-pitched wide lens leans verticals; measure roll from the camera's IMU (record SVO, not MP4)")
    return {"measured": p, "status": "measured from field clip (gym/clip_signature.py)", "from_frames": field.get("frames")}


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    c = sub.add_parser("clip"); c.add_argument("path"); c.add_argument("--out", required=True); c.add_argument("--every", type=int, default=1); c.add_argument("--max", type=int); c.add_argument("--f-px", type=float)
    f = sub.add_parser("frames"); f.add_argument("path"); f.add_argument("--out", required=True); f.add_argument("--max", type=int, default=2000); f.add_argument("--f-px", type=float)
    g = sub.add_parser("gap"); g.add_argument("field"); g.add_argument("sim")
    p = sub.add_parser("profile"); p.add_argument("field")
    a = ap.parse_args()
    if a.cmd == "clip":
        fr, fps = read_clip(a.path, a.every, a.max); s = signature(fr, fps, a.f_px, "clip")
    elif a.cmd == "frames":
        s = signature(read_frames(a.path, a.max), None, a.f_px, "frames")
    elif a.cmd == "gap":
        print(json.dumps(gap(json.load(open(a.field)), json.load(open(a.sim))), indent=1)); return
    else:
        print(json.dumps(profile(json.load(open(a.field))), indent=1)); return
    json.dump(s, open(a.out, "w"), indent=1); print(json.dumps({k: v for k, v in s.items() if not isinstance(v, dict) or "q" not in v} | {k: v["q"] for k, v in s.items() if isinstance(v, dict) and "q" in v}, indent=1))


if __name__ == "__main__":
    main()
