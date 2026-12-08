"""Load a plan exported by the twin's on-demand planner (web/sim, #planner) as a patrol-trainer site.

The planner writes `fsp.plan/v1` JSON: map size and blocked 5 m cells, a perimeter polygon in metres, key spots with a
preset and importance, docks, and a fleet. This turns it into an object with the same attributes env.Site has, so
env.Patrol and the policies run on a client's drawn site unchanged. Isolated on purpose: env.py is not touched.

    from plan_site import load_plan, PlanSite
    plan = load_plan("fsp-plan-1a2b3c4d.json")       # checks schema and sha256
    site, rovers, kit = PlanSite.from_plan(plan)
    summary = E.run(E.Patrol(site, rovers, sensors=kit), E.policy_target)[1]

Ground robots (rover, overwatch) become patrol rovers with the union of their sensor kits; the drone is planner only
and is skipped (the trainer has no aerial model yet). Everything is SIM; parameter values stay those of env.CFG.
"""
import hashlib
import json
import math

import numpy as np

import env as E

SCHEMA = "fsp.plan/v1"


def canon(obj):
    """Same canonical form the planner hashes: sorted keys, no spaces, UTF-8."""
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def load_plan(path_or_obj, verify=True):
    plan = path_or_obj if isinstance(path_or_obj, dict) else json.load(open(path_or_obj, encoding="utf-8"))
    if plan.get("schema") != SCHEMA:
        raise ValueError(f"not a {SCHEMA} plan: {plan.get('schema')!r}")
    if verify:
        body = {k: v for k, v in plan.items() if k != "sha256"}
        h = hashlib.sha256(canon(body).encode("utf-8")).hexdigest()
        if h != plan.get("sha256"):
            raise ValueError(f"sha256 mismatch: file says {plan.get('sha256')}, content hashes to {h}")
    return plan


def _inside(x, y, poly):
    c = False; j = len(poly) - 1
    for i in range(len(poly)):
        (xi, yi), (xj, yj) = poly[i], poly[j]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
            c = not c
        j = i
    return c


class PlanSite(E.Site):
    """env.Site built from a plan instead of a seed. Cells are cfg['cell_m'] (5 m); grid coordinates are (row, col)."""

    def __init__(self, plan, cfg=E.CFG):   # noqa: super().__init__ is replaced, the helper methods are reused
        self.cfg = cfg; self.seed, self.layout = plan.get("sha256", "plan")[:12], "plan"
        cm = cfg["cell_m"]; W = plan["map"]["width_m"]; H = plan["map"].get("height_m", W)
        GX, GY = int(math.ceil(W / cm)), int(math.ceil(H / cm)); self.GX, self.GY = GX, GY; self.G = GX
        wall = np.zeros((GY, GX), bool)
        for k in plan["map"].get("blocked", []):
            if 0 <= k < GX * GY:
                wall[k // GX, k % GX] = True
        poly = plan["perimeter"]
        inside = np.array([[_inside((x + .5) * cm, (y + .5) * cm, poly) for x in range(GX)] for y in range(GY)])
        ground = plan.get("ground", "paving"); ground = ground if ground in E.SURF else "paving"
        self.surf = np.full((GY, GX), E.SURF.index(ground)); self.obst = wall | ~inside; self.wall = wall
        step = 3; pts = [(y, x) for y in range(1, GY, step) for x in range(1, GX, step) if not self.obst[y, x]]
        self.nodes = np.array(pts); idx = {p: i for i, p in enumerate(pts)}
        self.nbr = [[] for _ in pts]; self.edge = {}
        for i, (y, x) in enumerate(pts):
            for dy in (-step, 0, step):
                for dx in (-step, 0, step):
                    j = idx.get((y + dy, x + dx))
                    if j is None or j == i:
                        continue
                    line = self._line((y, x), (y + dy, x + dx))
                    if any(self.obst[a, b] for a, b in line):
                        continue
                    self.nbr[i].append(j); self.edge[(i, j)] = self._edge_cost(line)
        self._keep_largest()
        to_cell = lambda xm, ym: (min(GY - 1, max(0, int(ym // cm))), min(GX - 1, max(0, int(xm // cm))))
        segs = []
        for i, p in enumerate(poly):   # fence points every 20 m, like the planner and the generated sites
            q = poly[(i + 1) % len(poly)]; n = max(1, round(math.dist(p, q) / 20.0))
            segs += [to_cell(p[0] + (q[0] - p[0]) * k / n, p[1] + (q[1] - p[1]) * k / n) for k in range(n)]
        self.segs = np.array(segs)
        self.vis_seg = self._visibility(self.segs, cfg["see_m"])
        near = lambda c: int(np.argmin(np.linalg.norm(self.nodes - np.array(c), axis=1)))
        self.chargers = sorted({near(to_cell(d["x_m"], d["y_m"])) for d in plan.get("docks", [])}) or [near((GY // 2, GX // 2))]
        self.key_spots = plan.get("key_spots", [])
        # No key spots means no key spots: before, the loader invented one at the first node, so a plan with nothing
        # to protect still reported a key spot (and a patrol that "watched" it). env.Patrol handles zero keys
        # (key_seen is empty; key stats stay zero).
        self.keys = np.array([to_cell(k["x_m"], k["y_m"]) for k in self.key_spots], dtype=int) if self.key_spots else np.zeros((0, 2), dtype=int)
        self.vis_key = self._visibility(self.keys, cfg["key_m"])
        self.hear_seg = self._within(self.segs, cfg["mic_m"])
        self.cover = {k: (self._visibility(self.segs, v["range"]) if v["los"] else self._within(self.segs, v["range"])) for k, v in cfg["sensors"].items()}
        self.dist_charger = self._dijkstra(self.chargers)
        # the fields env.Site gained after this loader was written: without fence_m the trainer counted no fence as watched
        self.fence_m = sum(math.dist(poly[i], poly[i - 1]) for i in range(len(poly)))
        self.terrain = 0; self.h = None; self.grade = None; self.inside = self.seg_ok = None

    def _visibility(self, targets, rng_m):
        """Only buildings and walls block sight; the area outside the perimeter does not (the fence is seen from inside)."""
        V = np.zeros((len(self.nodes), len(targets)), bool); c = self.cfg["cell_m"]
        for i, p in enumerate(self.nodes):
            for k, q in enumerate(targets):
                if math.dist(p, q) * c > rng_m:
                    continue
                V[i, k] = not any(self.wall[a, b] for a, b in self._line(tuple(p), tuple(q)) if (a, b) != tuple(q))
        return V

    @classmethod
    def from_plan(cls, plan, cfg=E.CFG):
        """-> (site, n_rovers, kit): ground robots become rovers with the union of their kits; drones are skipped."""
        ground = [f for f in plan.get("fleet", []) if f.get("trainer") == "supported" and f.get("count")]
        n = sum(int(f["count"]) for f in ground) or 1
        kit = sorted({k for f in ground for k in f.get("kit", [])} & set(cfg["sensors"])) or ["camera", "radar", "lidar"]
        return cls(plan, cfg), n, kit
