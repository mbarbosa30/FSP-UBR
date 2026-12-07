"""Turn a site twin (the Santa Margarida twin's layout) into an fsp.plan/v1 plan, in memory, for the patrol trainer.

    from twin_site import plan_from_twin
    plan = plan_from_twin("/data/shared/twins/smargarida-twin")      # never written anywhere by this module
    site, rovers, kit = PlanSite.from_plan(plan)

The twin is CONFIDENTIAL and stays on the machines that hold it. This module reads it in place and returns a dict;
it writes nothing, and the trainer that uses it posts only aggregate numbers, from a members-only run.

What it reads (paths relative to the twin folder):
  config.json                    perimeter.ring_local: the fence ring in local metres (ASSUMED fence on the given AOI ring)
  out/stage/buildings.json       building footprints in local metres: blocked cells (sight and driving)
  patrol/out/c1_plan.json        fence coverage gaps the rover loop cannot see (become key spots to watch), surfaces
What it assumes, and says so in plan["params"]["sources"]:
  docks       one dock at the building nearest the AOI centroid (the unit has not named the reference building yet)
  key spots   the C1 coverage gaps (watch, revisit 900 s) and the dock building (protect, revisit 600 s)
  fleet       UBR-001 x3 with camera, lidar and a 4-mic array; the Go2, UAVs and G1 are not in the trainer yet
"""
import hashlib
import json
import math
import os

SCHEMA = "fsp.plan/v1"


def _canon(obj):
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def _inside(x, y, poly):
    c = False
    for i in range(len(poly)):
        (x1, y1), (x2, y2) = poly[i], poly[i - 1]
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
            c = not c
    return c


def _area(poly):
    return abs(sum(poly[i][0] * poly[i - 1][1] - poly[i - 1][0] * poly[i][1] for i in range(len(poly)))) / 2


def plan_from_twin(twin_dir, cell_m=5.0, margin_m=10.0, rovers=3, kit=("camera", "lidar", "mics")):
    J = lambda p: json.load(open(os.path.join(twin_dir, p), encoding="utf-8"))
    cfg = J("config.json")
    ring = [tuple(map(float, p[:2])) for p in cfg["perimeter"]["ring_local"]]
    if len(ring) > 3 and math.dist(ring[0], ring[-1]) < 1e-6:
        ring = ring[:-1]
    x0 = min(p[0] for p in ring) - margin_m; y0 = min(p[1] for p in ring) - margin_m
    W = max(max(p[0] for p in ring) - x0, max(p[1] for p in ring) - y0) + margin_m
    sh = lambda p: [round(p[0] - x0, 2), round(p[1] - y0, 2)]   # local metres -> plan metres (origin at the box corner)
    perim = [sh(p) for p in ring]
    G = int(math.ceil(W / cell_m))

    # buildings: every cell whose centre falls inside a footprint inside the box is blocked
    B = J("out/stage/buildings.json")
    foot = [[sh(q) for q in b["footprint"]] for b in B.get("buildings", []) if b.get("footprint")]
    foot = [f for f in foot if any(0 <= q[0] <= W and 0 <= q[1] <= W for q in f)]
    blocked = set()
    for f in foot:
        xs = [q[0] for q in f]; ys = [q[1] for q in f]; n0 = len(blocked)
        for cy in range(max(0, int(min(ys) // cell_m)), min(G, int(max(ys) // cell_m) + 1)):
            for cx in range(max(0, int(min(xs) // cell_m)), min(G, int(max(xs) // cell_m) + 1)):
                if _inside((cx + .5) * cell_m, (cy + .5) * cell_m, f):
                    blocked.add(cy * G + cx)
        if len(blocked) == n0 and _area(f) > 20:   # smaller than a cell's centre test: block the cell under its centroid
            c = (sum(xs) / len(xs), sum(ys) / len(ys))
            if 0 <= c[0] < W and 0 <= c[1] < W:
                blocked.add(int(c[1] // cell_m) * G + int(c[0] // cell_m))

    # dock: the building in the AOI nearest the ring's centroid (ASSUMED until the unit names the reference building)
    cx_, cy_ = sum(p[0] for p in perim) / len(perim), sum(p[1] for p in perim) / len(perim)
    inner = [f for f in foot if _inside(sum(q[0] for q in f) / len(f), sum(q[1] for q in f) / len(f), perim)]
    if inner:
        ref = min(inner, key=lambda f: math.dist((sum(q[0] for q in f) / len(f), sum(q[1] for q in f) / len(f)), (cx_, cy_)))
        rx, ry = sum(q[0] for q in ref) / len(ref), sum(q[1] for q in ref) / len(ref)
        # the dock stands just outside the building, on the side facing the centroid
        d = math.dist((rx, ry), (cx_, cy_)) or 1.0; dock = (rx + (cx_ - rx) / d * 12.0, ry + (cy_ - ry) / d * 12.0)
    else:
        rx, ry = cx_, cy_; dock = (cx_, cy_)

    keys = [{"id": "ref", "x_m": round(rx, 1), "y_m": round(ry, 1), "preset": "protect", "importance": 5, "revisit_s": 600}]
    surf = {}
    try:
        C1 = J("patrol/out/c1_plan.json")
        for n, (length, at) in enumerate(C1.get("fence_coverage", {}).get("30m", {}).get("gaps_ge_20m", [])):
            g = sh(at); keys.append({"id": f"gap{n + 1}", "x_m": g[0], "y_m": g[1], "preset": "watch", "importance": 3, "revisit_s": 900, "gap_m": length})
        surf = C1.get("ugv_route", {}).get("surfaces_pct", {})
    except FileNotFoundError:
        pass
    grassy = sum(v for k, v in surf.items() if "grass" in k or k in ("scrub", "dirt"))
    ground = "grass" if grassy >= 50 else "paving"

    body = {
        "schema": SCHEMA, "label": "SIM", "created": "twin", "base_map": "twin",
        "map": {"width_m": round(W, 1), "height_m": round(W, 1), "cell_m": cell_m, "blocked": sorted(blocked)},
        "ground": ground, "perimeter": perim, "key_spots": keys,
        "docks": [{"x_m": round(dock[0], 1), "y_m": round(dock[1], 1)}],
        "fleet": [{"type": "rover", "count": int(rovers), "kit": list(kit), "trainer": "supported"}],
        "params": {"cfg": {}, "drone": None, "sources": {
            "perimeter": "twin config.json perimeter.ring_local (fence ASSUMED along the given AOI ring)",
            "buildings": f"twin out/stage/buildings.json, {len(foot)} footprints in the box",
            "dock": "ASSUMED: next to the AOI building nearest the centroid", "key_spots": "C1 fence-coverage gaps (watch) and the dock building (protect)",
            "fleet": f"ASSUMED: UBR-001 x{rovers}; Go2, UAV and G1 layers not modelled by the trainer yet",
            "ground": f"C1 loop surfaces: {round(grassy)} % grass, scrub or dirt"}},
        "routes": {}, "rehearsal": {},
        "twin": {"perimeter_m": round(sum(math.dist(perim[i], perim[i - 1]) for i in range(len(perim)))), "area_ha": round(_area(perim) / 1e4, 1)},
    }
    body["sha256"] = hashlib.sha256(_canon(body).encode("utf-8")).hexdigest()
    return body


if __name__ == "__main__":   # summary only: prints sizes, never coordinates
    import sys
    p = plan_from_twin(sys.argv[1])
    print(json.dumps({"area_ha": p["twin"]["area_ha"], "perimeter_m": p["twin"]["perimeter_m"], "grid_m": p["map"]["width_m"],
                      "blocked_cells": len(p["map"]["blocked"]), "key_spots": len(p["key_spots"]), "ground": p["ground"]}))
