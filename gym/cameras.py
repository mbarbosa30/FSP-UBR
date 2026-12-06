"""Camera profiles for the gym: load gym/camera_profiles.json and draw one concrete camera per capture.

A profile field is a value or a [min, max] range. sample(profile, site, seed) turns the ranges into numbers with a
hash of (profile, site, seed), so the same capture always gets the same camera. to_sim() converts the numbers into the
simulator's batch-API camera (fwd, h, lookH, hfov): pitch becomes an aim point 40 m ahead, lookH = h + 40 tan(pitch).
"""
import hashlib, json, math, os, re

import lens as _lens

HERE = os.path.dirname(os.path.abspath(__file__))
PROFILES_FILE = os.path.join(HERE, "camera_profiles.json")
AIM_M = 40.0   # the simulator aims the robot camera at a point this far ahead (c-robots.js povUpdate)


def load(path=PROFILES_FILE):
    return json.load(open(path))


def _u(key, lo, hi):
    x = int(hashlib.sha256(key.encode()).hexdigest()[:12], 16) / float(1 << 48)
    return lo + (hi - lo) * x


def _pick(v, key):
    if isinstance(v, (list, tuple)):
        return round(_u(key, float(v[0]), float(v[1])), 3)
    return v


def sample(name, site, seed, cfg=None):
    """-> dict with the camera actually rendered for this capture, plus where each number came from."""
    cfg = cfg or load()
    if name not in cfg["profiles"]:
        raise SystemExit(f"unknown camera profile {name!r}; known: {', '.join(cfg['profiles'])}")
    p = {**cfg.get("defaults", {}), **cfg["profiles"][name]}
    k = f"{name}|{site}|{seed}"
    cam = {"profile": name, "builtin": bool(p.get("builtin")), "size": p.get("size", "1280x720"),
           "h": _pick(p["h"], k + "|h"), "hfov": (round(_pick(p.get("hfov"), k + "|hfov"), 1) if p.get("hfov") is not None else None), "fwd": _pick(p.get("fwd", 0.86), k + "|fwd"),
           "jit": float(p.get("jit", 0.0)), "status": p.get("status", "assumed")}
    if not cam["builtin"]:
        cam["pitch_deg"] = _pick(p.get("pitch_deg", 0.0), k + "|pitch")
        cam["roll_deg"] = 0.0
        tm = p.get("tilt_mix")   # field tilt: with probability p a large body tilt (kerbs, banks), else a small one
        if tm:
            big = _u(k + "|tilt_big", 0, 1) < tm["p"]
            sgn = -1 if _u(k + "|tilt_sgn", 0, 1) < 0.5 else 1
            cam["roll_deg"] = round(sgn * (_u(k + "|roll", *tm["big_deg"]) if big else _u(k + "|roll", -tm["small_deg"], tm["small_deg"])), 2)
            if _u(k + "|ptilt_big", 0, 1) < tm.get("p_pitch", 0):
                cam["pitch_deg"] = round(cam["pitch_deg"] + (-1 if _u(k + "|psgn", 0, 1) < 0.5 else 1) * _u(k + "|pbig", *tm["big_deg"]), 2)
        jt = p.get("jit_tail")   # jolts: with probability p the frame is caught mid-jolt, pitched off by up to deg (clip signature p95)
        if jt and _u(k + "|jolt", 0, 1) < jt["p"]:
            j = round((-1 if _u(k + "|jolt_sgn", 0, 1) < 0.5 else 1) * _u(k + "|jolt_deg", 0.5 * jt["deg"], jt["deg"]), 2)
            cam["pitch_deg"] = round(cam["pitch_deg"] + j, 2); cam["jolt_deg"] = j
    if p.get("look"):   # field look (gym/look.py): sky-metered exposure, vignetting, colour drift, motion blur, body in view
        cam["look"] = {**p["look"], "size": p["look"].get("size", cam["size"])}
    if p.get("lens"):   # a measured unrectified lens: render a wider pinhole, fsp_to_coco.py bends it into the lens
        L = p["lens"]
        ln = {"model": L.get("model", "division"), "size": L.get("size", cam["size"]), "f_px": _pick(L["f_px"], k + "|f_px"),
              "lambda1": L["lambda1"], "lambda2": L.get("lambda2", 0.0)}
        cam["lens"] = ln
        cam["hfov"] = _lens.render_hfov(cam["size"], ln)
        cam["hfov_real"] = _lens.real_hfov(cam["size"], ln)
    return cam


def to_sim(cam):
    """Batch-API camera for fspBatch.cams (the simulator reads fwd, h, lookH, hfov, jit = mount jitter in deg, roll in deg)."""
    look = cam["h"] + AIM_M * math.tan(math.radians(cam.get("pitch_deg") or 0.0))
    return {"fwd": cam["fwd"], "h": cam["h"], "lookH": round(look, 3), "hfov": cam["hfov"], "jit": cam.get("jit", 0.0), "roll": cam.get("roll_deg", 0.0)}


def sim_name(cam):
    """Name the camera is registered under in the page, unique per concrete camera."""
    if cam["builtin"]:
        return cam["profile"]
    return f"{cam['profile']}-h{int(round(cam['h'] * 1000)):03d}-p{cam['pitch_deg']:+.1f}-r{cam.get('roll_deg', 0.0):+.1f}-f{cam['hfov']}"


def height_bin(h, cfg=None):
    if h is None:
        return "unknown"
    edges = (cfg or load()).get("height_bins_m", [0.10, 0.15, 0.20, 0.30, 0.45, 0.61])
    for a, b in zip(edges, edges[1:]):
        if a <= h < b:
            return f"{int(round(a * 100))}-{int(round(b * 100))}cm"
    return f"<{int(edges[0] * 100)}cm" if h < edges[0] else f">={int(edges[-1] * 100)}cm"


LEGACY = {"ubr001": ("low-025-rgbd", 0.25), "low-025-rgbd": ("low-025-rgbd", 0.25), "low-019": ("low-019", 0.19),
          "tall-060": ("tall-060", 0.60), "fsp": ("fsp", 0.52)}


def from_filename(stem):
    """Camera of a capture made before manifests existed, read from its file name (fsp-dataset-<site>-seed<n>-<cam>)."""
    m = re.match(r"fsp-dataset-[a-z0-9]+-seed\d+-(.+)$", stem)
    tag = m.group(1) if m else None
    prof, h = LEGACY.get(tag, (tag or "unknown", None))
    return {"profile": prof, "h": h, "pitch_deg": None, "hfov": None, "status": "legacy capture, profile read from its file name"}
