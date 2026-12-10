"""Compare a real odom route with the patrol simulator (fsp_patrol). Everything that comes out of here is SIM or ASSUMED.

What the simulator can do (read from fsp_patrol/env.py and plan_site.py): it takes a SITE (a perimeter polygon, blocked cells,
key spots, docks, a fleet) and a POLICY that picks the next graph node. It has no "load this GPS or odom track" input. So the
honest comparison is built like this:

  1. The real odom track is snapped to the sim's route graph (nodes every 15 m) and becomes the route of a custom policy.
  2. A stand-in site is built around the route: its convex hull grown by 20 m is the "fence", the start point is the dock,
     the ground is one uniform surface. The real fence and real ground are not in an odom file, so both are ASSUMED.
  3. The sim runs that policy for the real duration over several seeds (intruders, detections, false alerts, energy, stuck).
  4. The same stand-in fence is scored for the REAL track with the sim's own sight range (30 m, no line of sight), so
     "coverage" compares like with like.

If numpy or the fsp_patrol folder is not there, only step 4 and a plain-arithmetic estimate run (kind "estimate").
"""
from __future__ import annotations

import math
import os
import sys

from .common import rate_ci

PAD_M = 20.0
FENCE_STEP_M = 20.0            # fence points every 20 m, as plan_site does
SEE_M, MAX_STALE_S = 30.0, 900.0   # copies of env.CFG see_m and max_stale_s (SIM, ASSUMED)
REF_FENCE_M = 880.0            # copy of env.REF_FENCE_M: intruders arrive at intruder_rate_per_h per this much fence
INTRUDER_RATE_H, P_DET_DAY = 1.0, 0.85
KIT_FA_H = {"camera": 0.30, "radar": 0.50, "lidar": 0.20}   # copies of env.CFG["sensors"][..]["fa_h"]
SURFACE_SPEED = {"asphalt": 1.0, "paving": 0.8, "grass": 0.5}
MAX_EXTENT_M = 600.0
SIM_DIR_CANDIDATES = ("$FSP_PATROL_DIR", "~/fsp-gym-src/fsp_patrol", "~/fsp-field-src/fsp_patrol", "~/fsp-gym-post/fsp_patrol", "~/fsp-ubr/fsp_patrol")


def find_sim_dir(arg=None):
    cands = [arg] if arg and arg not in ("auto",) else list(SIM_DIR_CANDIDATES)
    for c in cands:
        p = os.path.expanduser(os.path.expandvars(c))
        if p and os.path.isfile(os.path.join(p, "env.py")) and os.path.isfile(os.path.join(p, "plan_site.py")):
            return p
    return None


# ---------------------------------------------------------------- geometry (stdlib)
def convex_hull(pts):
    pts = sorted(set((round(x, 3), round(y, 3)) for x, y in pts))
    if len(pts) <= 2:
        return pts
    def cross(o, a, b):
        return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
    lo, up = [], []
    for p in pts:
        while len(lo) >= 2 and cross(lo[-2], lo[-1], p) <= 0:
            lo.pop()
        lo.append(p)
    for p in reversed(pts):
        while len(up) >= 2 and cross(up[-2], up[-1], p) <= 0:
            up.pop()
        up.append(p)
    return lo[:-1] + up[:-1]


def standin_fence(xy, pad=PAD_M):
    """Convex hull of the route grown by pad metres (a ring of points round each hull vertex, then the hull again)."""
    h = convex_hull(xy)
    ring = [(x + pad * math.cos(a * math.pi / 8), y + pad * math.sin(a * math.pi / 8)) for x, y in h for a in range(16)]
    return convex_hull(ring)


def fence_points(poly, step=FENCE_STEP_M):
    out = []
    for i, p in enumerate(poly):
        q = poly[(i + 1) % len(poly)]
        n = max(1, round(math.dist(p, q) / step))
        out += [(p[0] + (q[0] - p[0]) * k / n, p[1] + (q[1] - p[1]) * k / n) for k in range(n)]
    return out, sum(math.dist(poly[i], poly[i - 1]) for i in range(len(poly)))


def real_coverage(track, fence_pts, see_m=SEE_M, max_stale=MAX_STALE_S, dt=5.0):
    """Share of (time x fence point) that was watched within max_stale, for the REAL track (FIELD path, SIM sight range).
    track: [(t, x, y)] sorted. A point is watched at t if the robot was within see_m of it at any sample up to t."""
    if not track or not fence_pts:
        return None
    last = [-1e18] * len(fence_pts)
    t0, t1 = track[0][0], track[-1][0]
    j, fresh, n = 0, 0, 0
    t = t0
    while t <= t1:
        while j < len(track) and track[j][0] <= t:
            _, x, y = track[j]
            for k, (fx, fy) in enumerate(fence_pts):
                if (fx - x) ** 2 + (fy - y) ** 2 <= see_m * see_m:
                    last[k] = track[j][0]
            j += 1
        fresh += sum(1 for v in last if t - v <= max_stale)
        n += len(last)
        t += dt
    return fresh / n if n else None


# ---------------------------------------------------------------- estimate without the simulator
def estimate(path_stats, coverage, fence_m, surface="paving"):
    hours = path_stats["duration_s"] / 3600.0
    speed = SURFACE_SPEED.get(surface, 0.8)
    rate = INTRUDER_RATE_H * fence_m / REF_FENCE_M
    exp_intr = rate * hours
    return {"kind": "estimate", "label": "SIM-ESTIMATE", "surface": surface, "speed_mps": speed,
            "lap_s": (path_stats["lap_length_m"] / speed) if path_stats.get("lap_length_m") else None,
            "km": path_stats["distance_m"] / 1000.0, "time_for_real_distance_s": path_stats["distance_m"] / speed,
            "intruders_expected": exp_intr, "detected_expected": exp_intr * (coverage or 0.0) * P_DET_DAY,
            "raw_alarms_per_h_per_rover": sum(KIT_FA_H.values()), "fence_m": fence_m,
            "coverage_fresh": coverage, "stuck_expected": None, "stops": None,
            "how": "plain arithmetic from the sim's assumed numbers (rate, sight range, day detection p, false alarms per hour); no simulation was run"}


# ---------------------------------------------------------------- the real simulator
def _snap_route(xy, nodes_m, min_gap=15.0):
    """xy: [(x, y)] in sim metres. -> node index sequence along the route, consecutive repeats dropped."""
    seq, last = [], None
    for x, y in xy:
        if last is not None and math.dist((x, y), last) < min_gap:
            continue
        last = (x, y)
        j = min(range(len(nodes_m)), key=lambda k: (nodes_m[k][0] - x) ** 2 + (nodes_m[k][1] - y) ** 2)
        if not seq or seq[-1] != j:
            seq.append(j)
    if len(seq) > 1 and seq[0] == seq[-1]:
        seq.pop()
    return seq


def run_sim(track, sim_dir, horizon_s, seeds=20, kit=("camera", "radar", "lidar"), ground="paving"):
    """track: [(t, x, y)] in the odom frame. -> dict (kind "sim") or raises ImportError / ValueError with a plain reason."""
    import numpy  # noqa: F401  (a plain ImportError tells the caller to fall back)
    xs, ys = [p[1] for p in track], [p[2] for p in track]
    ext = max(max(xs) - min(xs), max(ys) - min(ys)) + 2 * PAD_M + 20
    if ext > MAX_EXTENT_M:
        raise ValueError(f"route extent {ext:.0f} m is above the {MAX_EXTENT_M:.0f} m this bridge builds a site for")
    if sim_dir not in sys.path:
        sys.path.insert(0, sim_dir)
    import env as E
    import plan_site as P
    x0, y0 = min(xs) - PAD_M - 10, min(ys) - PAD_M - 10
    shifted = [(x - x0, y - y0) for _, x, y in track]
    poly = standin_fence(shifted)
    side = max(ext, 60.0)
    plan = {"schema": P.SCHEMA, "map": {"width_m": side, "height_m": side, "blocked": []}, "perimeter": [list(p) for p in poly],
            "ground": ground, "docks": [{"x_m": shifted[0][0], "y_m": shifted[0][1]}], "key_spots": [],
            "fleet": [{"trainer": "supported", "count": 1, "kit": list(kit)}], "sha256": "odom-route"}
    site, n, kitl = P.PlanSite.from_plan(plan)
    cm = E.CFG["cell_m"]
    nodes_m = [((int(c) + 0.5) * cm, (int(r) + 0.5) * cm) for r, c in site.nodes]
    seq = _snap_route(shifted, nodes_m)
    if len(seq) < 2:
        raise ValueError("the route snaps to fewer than 2 sim nodes")
    hops = {}
    def hop(target):
        if target not in hops:
            d = {target: 0}
            q = [target]
            for u in q:
                for v in site.nbr[u]:
                    if v not in d:
                        d[v] = d[u] + 1
                        q.append(v)
            hops[target] = d
        return hops[target]
    def policy(F, env, i):
        u = int(env.pos[i])
        st = env.__dict__.setdefault("_route", {"ptr": 1 if seq[0] == u else 0, "laps": [], "t_lap0": 0.0})
        if u == seq[st["ptr"]]:
            st["ptr"] = (st["ptr"] + 1) % len(seq)
            if st["ptr"] == 0 or (st["ptr"] == 1 and len(seq) == 1):
                st["laps"].append(env.t - st["t_lap0"]); st["t_lap0"] = env.t
        cand = env.candidates(i)
        d = hop(seq[st["ptr"]])
        return int(min(range(len(cand)), key=lambda k: (d.get(cand[k], 10**6), k == len(cand) - 1)))
    pol = E.shielded(policy)
    f = lambda v: None if v is None else float(v)

    def batch(h, tag):
        cfg = {**E.CFG, "horizon_s": float(h)}
        rows, laps = [], []
        for k in range(seeds):
            env = E.Patrol(site, 1, seed=k, sensors=kitl, cfg=cfg)
            E.run(env, pol)
            rows.append(env.summary())
            laps += env.__dict__.get("_route", {}).get("laps", [])
        return rows, laps

    def mean(rows, key):
        v = [r[key] for r in rows if r.get(key) is not None]
        return float(sum(v) / len(v)) if v else None

    A, laps = batch(max(600.0, horizon_s), "run")        # the real duration: lap, distance, energy, stops
    H = 7200.0
    B, _ = batch(H, "rates")                              # two hours: enough intruders for rates
    intr, det = sum(r["intruders"] for r in B), sum(r["detected"] for r in B)
    route_m = [[round(nodes_m[j][0] + x0, 1), round(nodes_m[j][1] + y0, 1)] for j in seq]
    cyc = route_m + route_m[:1]
    return {"kind": "sim", "label": "SIM", "seeds": seeds, "run_horizon_s": max(600.0, horizon_s), "rates_horizon_s": H, "ground": ground,
            "kit": list(kitl), "route_nodes": len(seq), "route_m": route_m, "route_len_m": sum(math.dist(a, b) for a, b in zip(cyc, cyc[1:])),
            "fence_m": float(site.fence_m), "fence_polygon_m": [[round(x + x0, 1), round(y + y0, 1)] for x, y in poly],
            "lap_s_median": (f(sorted(laps)[len(laps) // 2]) if laps else None), "laps_seen": len(laps),
            "km_in_run": mean(A, "km"), "wh_in_run": mean(A, "wh"), "wh_per_km": mean(A, "wh_per_km"), "stuck_in_run": mean(A, "stuck"),
            "standing_share": mean(A, "standing_share"), "moving_share": mean(A, "moving_share"), "charging_share": mean(A, "charging_share"),
            "stranded_total": int(sum(r["stranded"] for r in A + B)),
            "coverage_fresh": (1.0 - mean(B, "stale_share")) if mean(B, "stale_share") is not None else None,
            "false_alerts_per_h": mean(B, "false_alerts_per_h"), "false_confirmed_per_h": (mean(B, "false_confirmed") or 0.0) / (H / 3600),
            "intruders": int(intr), "detected": int(det), "detect": rate_ci(int(det), int(intr)) if intr else None,
            "intruders_per_h": intr / (seeds * H / 3600), "detected_per_h": det / (seeds * H / 3600),
            "sim_dir": os.path.basename(sim_dir.rstrip("/")),
            "note": "one rover follows the snapped route on a uniform ground inside the stand-in fence; intruders arrive at random on the stand-in fence"}
