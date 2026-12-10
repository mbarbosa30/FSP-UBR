"""Learning to drive the paths of least resistance.

A rover knows a site only from its map: surface types from aerial imagery (ruts and broken ground mostly invisible from
above) and a coarse terrain model (15 m cells). What a stretch of ground really costs (seconds, watt-hours, the chance of
getting stuck) shows only once something drives it. This module learns that cost from driving:

  1. Features of a stretch, from the map alone: length, the share of each mapped surface, coarse slope, uphill, steepest
     coarse grade.
  2. Drives on training sites give noisy observations: time and energy (about 10 % noise), IMU slip events (about five
     slips per real stuck, ASSUMED), and the occasional real stuck.
  3. Three models fitted on those: pace (s/m), energy (Wh/m) by ridge regression on log values, and the stuck hazard by
     Poisson regression on slip counts.
  4. A planner routes on cost = time + 60 s per Wh + recovery time x P(stuck) (weights ASSUMED, stated in the eval).

Learning curves and map blend selection use validation sites. The final comparison routes identical missions on
separate test sites against the shortest route, the map surface table, and the simulated optimum. The paired verdict
bootstraps site means. The repeat-drive experiment shows per-stretch memory on one simulated site.

Synthetic sites only (env.Site, terrain levels 1 and 2). The site twin has no height map, so it is not used here.
Run: python3 fsp_patrol/navigate.py --out ~/fsp-runs/nav  (HJ_URL / HJ_RUNNER_TOKEN set: posted as a hub run)
"""
import argparse, heapq, json, math, os, sys, threading, time

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import env as E

SURF = E.SURF
W_WH = 60.0                                     # ASSUMED: one Wh is worth a minute of patrol time
RECOVER_S = E.CFG.get("stuck_recover_s", 1800.0)
SLIPS_PER_STUCK = 5.0                           # ASSUMED: the IMU feels about five slips for every real stuck
OBS_NOISE = 0.10                                # ASSUMED: time and energy measured within about 10 %
MAP_MISS = {"rubble": 0.6, "bank": 0.2}         # ASSUMED: share of these cells the aerial map shows as grass
MAP_FLIP = 0.05                                 # ASSUMED: other cells mislabelled at random
DEM_CELLS, DEM_NOISE_M = 3, 0.25                # the coarse terrain model: 3 x 3 cells (15 m), 25 cm noise


# ---------------------------------------------------------------- what the map says
def site_map(s, seed):
    """The rover's prior view of a site: an imperfect surface map and a coarse height model."""
    r = np.random.default_rng(seed + 9001); G = s.G; m = s.surf.copy(); grass = SURF.index("grass")
    for name, p in MAP_MISS.items():
        k = SURF.index(name); m[(s.surf == k) & (r.random((G, G)) < p)] = grass
    flip = r.random((G, G)) < MAP_FLIP
    m[flip] = r.integers(0, len(SURF), int(flip.sum()))
    dem = None
    if s.h is not None:
        k = DEM_CELLS; Gp = int(math.ceil(G / k)) * k; hp = np.pad(s.h, ((0, Gp - G), (0, Gp - G)), mode="edge")
        blk = hp.reshape(Gp // k, k, Gp // k, k).mean((1, 3)) + r.normal(0, DEM_NOISE_M, (Gp // k, Gp // k))
        yy, xx = np.mgrid[0:G, 0:G] / k - 0.5
        y0, x0 = np.clip(np.floor(yy).astype(int), 0, blk.shape[0] - 2), np.clip(np.floor(xx).astype(int), 0, blk.shape[1] - 2)
        fy, fx = np.clip(yy - y0, 0, 1), np.clip(xx - x0, 0, 1)
        dem = (blk[y0, x0] * (1 - fy) * (1 - fx) + blk[y0 + 1, x0] * fy * (1 - fx) + blk[y0, x0 + 1] * (1 - fy) * fx + blk[y0 + 1, x0 + 1] * fy * fx)
    return m, dem


ROUGH = [SURF.index(k) for k in ("rubble", "bank", "tall_grass", "kerb")]
NF = 4 + len(SURF) + 2 + len(ROUGH) + len(SURF) + 3


def _context(mp):
    """Share of each rough mapped surface within one cell (5 m) of every cell: broken ground comes in patches, so cells
    the map shows as grass next to mapped rubble are often rubble too."""
    G = mp.shape[0]; out = []
    for k in ROUGH:
        a = np.pad((mp == k).astype(float), 1); out.append(sum(a[1 + dy:1 + dy + G, 1 + dx:1 + dx + G] for dy in (-1, 0, 1) for dx in (-1, 0, 1)) / 9)
    return out


def edge_features(s, mp, dem):
    """-> keys [(i, j)], X [n, NF]: per stretch, from the map only. Lengths in units of 15 m."""
    keys = list(s.edge); X = np.zeros((len(keys), NF)); ctx = _context(mp)
    for n, (i, j) in enumerate(keys):
        a, b = tuple(s.nodes[i]), tuple(s.nodes[j]); line = s._ordered(s._line(a, b), a); e = s.edge[(i, j)]; L = e["m"] / 15.0
        frac = np.bincount([mp[y, x] for y, x in line], minlength=len(SURF)) / len(line)
        if dem is not None:
            hs = np.array([dem[y, x] for y, x in line]); per = e["m"] / max(1, len(line) - 1); g = np.diff(hs) / per if len(hs) > 1 else np.zeros(1)
            dh = hs[-1] - hs[0]; gm, gx, up = float(np.abs(g).mean()), float(np.abs(g).max()), max(0.0, dh) / e["m"]
        else:
            gm = gx = up = 0.0
        near = [float(np.mean([c[y, x] for y, x in line])) for c in ctx]
        X[n] = [1.0, L, gm, gx, *frac, up, gx * gx, *near, *(frac * gm), float(gx > .1), float(gx > .2), float(gx > .3)]
    return keys, X


def truth(s, keys):
    """True pace (s/m), energy (Wh/m) and stuck hazard (per m) of each stretch: what driving would reveal on average."""
    m = np.array([s.edge[k]["m"] for k in keys])
    pace = np.array([s.edge[k]["t"] for k in keys]) / m; wpm = np.array([s.edge[k]["wh"] for k in keys]) / m
    haz = -np.log(np.clip(1 - np.array([s.edge[k]["p_stuck"] for k in keys]), 1e-9, 1)) / m
    return m, pace, wpm, haz


def cost(m, pace, wpm, haz):
    return m * pace + W_WH * m * wpm + RECOVER_S * (1 - np.exp(-haz * m))


def map_table_cost(s, keys, mp):
    """What a planner that trusts the map's surface table would believe (no slope, mapped surfaces)."""
    sf = E.CFG["surfaces"]; out = np.zeros(len(keys))
    for n, (i, j) in enumerate(keys):
        a = tuple(s.nodes[i]); line = s._ordered(s._line(a, tuple(s.nodes[j])), a); L = s.edge[(i, j)]["m"]; per = L / max(1, len(line) - 1)
        t = e = 0.0; ok = 1.0
        for (y, x) in line[1:] or line:
            v, w, st = sf[SURF[mp[y, x]]]; t += per / v; e += (w + E.CFG["idle_w"]) * per / v / 3600; ok *= (1 - st) ** (per / 100)
        out[n] = t + W_WH * e + RECOVER_S * (1 - ok)
    return out


# ---------------------------------------------------------------- the learner
class Model:
    def __init__(self, lam=1.0):
        self.lam = lam; self.wp = self.we = self.wh = None

    def _ridge(self, X, y, w):
        A = X.T @ (X * w[:, None]) + self.lam * np.eye(X.shape[1]); return np.linalg.solve(A, X.T @ (y * w))

    def fit(self, X, m, t_obs, e_obs, slips, stucks, drives):
        w = drives.astype(float)
        self.wp = self._ridge(X, np.log(t_obs / m), w); self.we = self._ridge(X, np.log(e_obs / m), w)
        # Poisson regression on slip counts (and the rare real stucks), exposure = metres driven: IRLS, a few steps
        ev = slips / SLIPS_PER_STUCK + stucks; expo = m * drives; b = np.zeros(X.shape[1]); b[0] = math.log(max(1e-6, ev.sum() / max(1e-9, expo.sum())))
        for _ in range(25):
            mu = expo * np.exp(np.clip(X @ b, -30, 5)); g = X.T @ (ev - mu) - self.lam * 0.1 * np.r_[0, b[1:]]
            H = X.T @ (X * mu[:, None]) + self.lam * 0.1 * np.eye(len(b)); step = np.linalg.solve(H + 1e-9 * np.eye(len(b)), g); b += step
            if np.abs(step).max() < 1e-6:
                break
        self.wh = b
        return self

    def predict(self, X):
        if self.wp is None:   # nothing driven yet: a flat prior (1 m/s, 32 W, the map average risk)
            n = len(X); return np.full(n, 1.0), np.full(n, 32.0 / 3600), np.full(n, 0.01 / 100)
        return np.exp(X @ self.wp), np.exp(X @ self.we), np.exp(np.clip(X @ self.wh, -30, 5))

    def to_json(self):
        return {"pace": self.wp.tolist(), "energy": self.we.tolist(), "hazard": self.wh.tolist(), "features": ["bias", "length_15m", "coarse_grade_mean", "coarse_grade_max", *[f"map_{k}" for k in SURF], "coarse_uphill", "coarse_grade_max_sq", *[f"near_{SURF[k]}" for k in ROUGH], *[f"map_{k}_x_grade" for k in SURF], "grade_over_10pct", "grade_over_20pct", "grade_over_30pct"],
                "w_wh_s": W_WH, "recover_s": RECOVER_S}


# ---------------------------------------------------------------- routing and driving
def route(s, w_of, a, b):
    """Cheapest path a -> b with edge weights w_of[(i, j)]; -> list of nodes."""
    d = {a: 0.0}; prev = {}; h = [(0.0, a)]
    while h:
        du, u = heapq.heappop(h)
        if u == b:
            break
        if du > d.get(u, math.inf):
            continue
        for v in s.nbr[u]:
            nd = du + w_of[(u, v)]
            if nd < d.get(v, math.inf):
                d[v] = nd; prev[v] = u; heapq.heappush(h, (nd, v))
    if b not in d:
        return None
    p = [b]
    while p[-1] != a:
        p.append(prev[p[-1]])
    return p[::-1]


class SiteCase:
    """One site with its map, features and true costs, ready for routing."""
    def __init__(self, seed, terrain):
        self.s = s = E.Site(seed, terrain=terrain, layout="v2"); self.seed = seed; self.terrain = terrain
        self.mp, self.dem = site_map(s, seed); self.keys, self.X = edge_features(s, self.mp, self.dem)
        self.idx = {k: n for n, k in enumerate(self.keys)}
        self.m, self.pace, self.wpm, self.haz = truth(s, self.keys); self.C = cost(self.m, self.pace, self.wpm, self.haz)
        self.Cmap = map_table_cost(s, self.keys, self.mp)
        self.drives = np.zeros(len(self.keys)); self.t_sum = np.zeros(len(self.keys)); self.e_sum = np.zeros(len(self.keys)); self.slips = np.zeros(len(self.keys)); self.stucks = np.zeros(len(self.keys))

    def weights(self, c):
        return {k: float(c[n]) for n, k in enumerate(self.keys)}

    def missions(self, n, seed):
        r = np.random.default_rng(seed); N = len(self.s.nodes); out = []
        while len(out) < n:
            a, b = (int(x) for x in r.integers(0, N, 2))
            if a != b and np.abs(self.s.nodes[a] - self.s.nodes[b]).max() >= 15:   # at least 75 m apart
                out.append((a, b))
        return out

    def path_cost(self, p, c=None):
        c = self.C if c is None else c; return float(sum(c[self.idx[(u, v)]] for u, v in zip(p, p[1:])))

    def drive(self, p, r):
        """Drive a route once: noisy time and energy, slips and stucks recorded per stretch. -> (s, Wh, stucks, metres)."""
        T = Wh = 0.0; st = 0; M = 0.0
        for u, v in zip(p, p[1:]):
            n = self.idx[(u, v)]; m = self.m[n]; t = m * self.pace[n] * math.exp(r.normal(0, OBS_NOISE)); e = m * self.wpm[n] * math.exp(r.normal(0, OBS_NOISE))
            sl = r.poisson(SLIPS_PER_STUCK * self.haz[n] * m); k = int(r.random() < 1 - math.exp(-self.haz[n] * m))
            self.drives[n] += 1; self.t_sum[n] += t; self.e_sum[n] += e; self.slips[n] += sl; self.stucks[n] += k
            T += t + k * RECOVER_S; Wh += e; st += k; M += m
        return T, Wh, st, M


def model_cost(model, case):
    p, e, h = model.predict(case.X); return cost(case.m, p, e, h)


def memory_cost(model, case, n0=3.0):
    """The model's belief for each stretch, updated by what the fleet felt there (a per-stretch posterior, n0 pseudo-drives)."""
    p, e, h = model.predict(case.X); d = case.drives; m = case.m
    with np.errstate(invalid="ignore", divide="ignore"):
        p2 = np.where(d > 0, (n0 * p + case.t_sum / m) / (n0 + d), p); e2 = np.where(d > 0, (n0 * e + case.e_sum / m) / (n0 + d), e)
        ev = case.slips / SLIPS_PER_STUCK + case.stucks; h2 = (n0 * h * m + ev) / (n0 * m + d * m)
    return cost(m, p2, e2, h2)


def ci(xs, seed=0, B=1000):
    xs = np.asarray(xs, float); r = np.random.default_rng(seed)
    if len(xs) < 2:
        return [float(xs.mean()) if len(xs) else None] * 2
    bs = xs[r.integers(0, len(xs), (B, len(xs)))].mean(1); return [float(np.quantile(bs, .025)), float(np.quantile(bs, .975))]


def score(cases, planners, n_per_site, seed):
    """Route the same missions with each planner; regret against the best possible route under the true costs."""
    out = {k: [] for k in planners}; per = {k: {"km": 0.0, "stuck_p": 0.0, "min": 0.0, "wh": 0.0} for k in planners}
    site_ids = []
    for ci_, case in enumerate(cases):
        Wt = case.weights(case.C); Ws = {k: case.weights(f(case)) for k, f in planners.items()}
        for a, b in case.missions(n_per_site, seed + 101 * ci_):
            best = route(case.s, Wt, a, b)
            if not best:
                continue
            site_ids.append(ci_)
            cb = case.path_cost(best)
            for k in planners:
                p = route(case.s, Ws[k], a, b); c_ = case.path_cost(p)
                out[k].append(c_ / cb - 1.0)
                idx = [case.idx[(u, v)] for u, v in zip(p, p[1:])]; m = case.m[idx]
                per[k]["km"] += m.sum() / 1000; per[k]["min"] += float((m * case.pace[idx]).sum()) / 60; per[k]["wh"] += float((m * case.wpm[idx]).sum())
                per[k]["stuck_p"] += float((1 - np.exp(-case.haz[idx] * m)).sum())
    res = {}
    for k, xs in out.items():
        xs = np.array(xs); n = len(xs)
        res[k] = {"_x": xs, "site_counts": [site_ids.count(i) for i in range(len(cases))], "n": n, "regret_mean": float(xs.mean()), "regret_ci95": ci(xs, seed), "regret_median": float(np.median(xs)), "best_share": float((xs < 1e-9).mean()),
                  "km": round(per[k]["km"], 2), "minutes": round(per[k]["min"], 1), "wh": round(per[k]["wh"], 1), "stucks_expected": round(per[k]["stuck_p"], 3),
                  "stucks_per_km": round(per[k]["stuck_p"] / max(1e-9, per[k]["km"]), 4)}
    return res


def paired_sites(candidate, baseline):
    differences = candidate["_x"] - baseline["_x"]
    sections = np.split(differences, np.cumsum(candidate["site_counts"])[:-1])
    site_rows = [{"site": i + 1, "missions": len(x), "delta": float(x.mean())}
                 for i, x in enumerate(sections) if len(x)]
    site_means = [row["delta"] for row in site_rows]
    return {
        "diff_mean": float(differences.mean()),
        "diff_ci95": ci(differences, 11),
        "learned_better_share": float((differences < -1e-9).mean()),
        "worse_share": float((differences > 1e-9).mean()),
        "sites": site_rows,
        "site_mean_differences": site_means,
        "site_equal_weight_diff_mean": float(np.mean(site_means)),
        "site_equal_weight_diff_ci95": ci(site_means, 11) if len(site_means) >= 2 else None,
    }


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--out", required=True); ap.add_argument("--train-sites", type=int, default=int(os.environ.get("NAV_SITES", 48)))
    ap.add_argument("--val-sites", type=int, default=8)
    ap.add_argument("--test-sites", type=int, default=8); ap.add_argument("--rounds", type=int, default=int(os.environ.get("NAV_ROUNDS", 24)))
    ap.add_argument("--missions", type=int, default=int(os.environ.get("NAV_MISSIONS", 40)), help="training missions driven per round")
    ap.add_argument("--eval-missions", type=int, default=20, help="per held-out site"); ap.add_argument("--seed", type=int, default=0)
    ap.add_argument("--parent-run", default=os.environ.get("PARENT_RUN")); a = ap.parse_args()
    if min(a.train_sites, a.val_sites, a.test_sites, a.missions, a.eval_missions) < 1 or a.rounds < 0:
        ap.error("site and mission counts must be positive, and rounds cannot be negative")
    if max(a.train_sites, a.val_sites, a.test_sites) > 40_000:
        ap.error("site counts must fit in the disjoint seed ranges")
    os.makedirs(a.out, exist_ok=True); t0 = time.time(); r = np.random.default_rng(a.seed)
    lv = lambda k: 1 + (k % 2)   # terrain levels 1 (rough) and 2 (very rough), alternating
    train = [SiteCase(10_000 + a.seed * 1000 + k, lv(k)) for k in range(a.train_sites)]
    val = [SiteCase(50_000 + a.seed * 1000 + k, lv(k)) for k in range(a.val_sites)]
    test = [SiteCase(90_000 + a.seed * 1000 + k, lv(k)) for k in range(a.test_sites)]
    print(f"[nav] {len(train)} training sites, {len(val)} validation sites, {len(test)} held-out test sites, {sum(len(c.keys) for c in train)} training stretches")

    hub = run = None
    try:
        sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "runner")); import hj
        if os.environ.get("HJ_URL") and os.environ.get("HJ_RUNNER_TOKEN"):
            hub = hj.Hub()
            rid = hub.start_run("navigation: paths of least resistance", kind="train", visibility="public", model_id="hj/nav-cost", suite_id="fsp/nav-sim",
                                config={"recipe": "nav-cost", "kind": "navigation", "source": "synthetic", "train_sites": a.train_sites, "val_sites": a.val_sites, "test_sites": a.test_sites, "rounds": a.rounds,
                                        "missions_per_round": a.missions, "eval_missions": a.eval_missions * a.test_sites,
                                        "assumed": {"w_wh_s": W_WH, "slips_per_stuck": SLIPS_PER_STUCK, "obs_noise": OBS_NOISE, "map_miss": MAP_MISS, "map_flip": MAP_FLIP, "dem_m": DEM_CELLS * E.CFG["cell_m"], "dem_noise_m": DEM_NOISE_M}},
                                **({"parent_id": a.parent_run} if a.parent_run else {}))
            run = hj.Run(hub, rid) if not hasattr(rid, "log") else rid
            if os.environ.get("FSP_PIPELINE"):
                sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "gym")); import pipeline
                pipeline.link(os.environ["FSP_PIPELINE"], "nav_run", run.id)
    except Exception as e:
        print("[nav] not reporting to the hub:", e); run = None

    # Live heartbeat: nav used to log metrics per round but never heartbeat, so both
    # the nav run and the parent pipeline run read Stalled for the whole stage.
    # Rounds drive 40 missions each and can take minutes, so besides the per-round
    # beat below there is a time-based beat every 60 s re-sending the last round's
    # numbers, labelled as the round now in progress. Never raises, never blocks.
    hb = None
    _pipe = {"mod": None}
    _nav_last = {"round": None, "metrics": None, "log_tail": None, "frac": None}
    _nav_stop = threading.Event()

    def forward_parent(stage, frac, metrics=None, log_tail=None, iters=None, iters_total=None, force=False):
        if not os.environ.get("FSP_PIPELINE"):
            return
        try:
            if _pipe["mod"] is None:
                sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "gym"))
                import pipeline as _p
                _pipe["mod"] = _p
            _pipe["mod"].forward_heartbeat(os.environ["FSP_PIPELINE"], stage, frac, metrics=metrics,
                                           log_tail=log_tail, iters=iters, iters_total=iters_total, force=force)
        except Exception as e:
            print(f"[nav] parent heartbeat skipped: {e}")

    def nav_time_beat():
        while not _nav_stop.wait(60):
            try:
                if _nav_last["round"] is None:
                    if hb:
                        hb.beat(stage="nav", log_tail="driving — first round in progress")
                    forward_parent("nav", None, log_tail="driving — first round in progress")
                else:
                    rd = _nav_last["round"]
                    if hb:
                        hb.beat(stage="nav", iter=rd, iters_total=a.rounds + 1, progress=_nav_last["frac"],
                                metrics=_nav_last["metrics"], log_tail=_nav_last["log_tail"])
                    forward_parent("nav", _nav_last["frac"], metrics=_nav_last["metrics"],
                                   log_tail=_nav_last["log_tail"], iters=rd, iters_total=a.rounds + 1)
            except Exception as e:
                print(f"[nav] time beat skipped: {e}")

    if run:
        try:
            hb = hj.Heartbeat(hub, run.id)
        except Exception as e:
            print(f"[nav] heartbeat off: {e}")
    if run or os.environ.get("FSP_PIPELINE"):
        threading.Thread(target=nav_time_beat, daemon=True).start()

    model = Model(); curve = []; km = 0.0; fixed = {"shortest": lambda c: c.m, "map table": lambda c: c.Cmap}
    base = score(val, fixed, a.eval_missions, 777); [v.pop("_x", None) for v in base.values()]
    print(f"[nav] before driving: shortest {base['shortest']['regret_mean']:.1%} over the best route, map table {base['map table']['regret_mean']:.1%}")
    for rd in range(a.rounds + 1):
        if rd:   # drive: each mission routed on the current belief, with Thompson-style noise so untried ground gets tried
            for k in range(a.missions):
                case = train[int(r.integers(0, len(train)))]; c = model_cost(model, case)
                noise = np.exp(r.normal(0, 0.35 / np.sqrt(1 + case.drives), len(c)))
                (s_, g_), = case.missions(1, int(r.integers(1 << 30))); p = route(case.s, case.weights(c * noise), s_, g_)
                if p:
                    km += case.drive(p, r)[3] / 1000
            Xs = np.vstack([c.X[c.drives > 0] for c in train]); sel = lambda f: np.concatenate([f(c)[c.drives > 0] for c in train])
            model.fit(Xs, sel(lambda c: c.m), sel(lambda c: c.t_sum / np.maximum(1, c.drives)), sel(lambda c: c.e_sum / np.maximum(1, c.drives)),
                      sel(lambda c: c.slips), sel(lambda c: c.stucks), sel(lambda c: c.drives))
        sc = score(val, {"learned": lambda c: model_cost(model, c)}, a.eval_missions, 777)["learned"]; sc.pop("_x", None)
        pt = {"round": rd, "km": round(km, 2), "regret": sc["regret_mean"], "regret_ci95": sc["regret_ci95"], "best_share": sc["best_share"], "stucks_per_km": sc["stucks_per_km"]}
        curve.append(pt); print(f"[nav] validation round {rd:2d}  {km:7.1f} km driven  learned {sc['regret_mean']:.1%} [{sc['regret_ci95'][0]:.1%}, {sc['regret_ci95'][1]:.1%}] over the best route")
        if run:
            try: run.log(rd, {"val/regret_learned": sc["regret_mean"], "val/regret_map": base["map table"]["regret_mean"], "val/regret_shortest": base["shortest"]["regret_mean"],
                              "km_driven": km, "val/best_share": sc["best_share"], "val/stucks_per_km": sc["stucks_per_km"]})
            except Exception as e: print("[nav] log skipped:", e)
            _nav_last.update({"round": rd,
                              "metrics": {"val/regret_learned": sc["regret_mean"], "km_driven": km},
                              "log_tail": f"round {rd}: regret {sc['regret_mean']:.1%} over the best route",
                              "frac": (rd + 1) / max(1, a.rounds + 1)})
            if hb:
                hb.beat(stage="nav", iter=rd, iters_total=a.rounds + 1, progress=_nav_last["frac"],
                        metrics=_nav_last["metrics"], log_tail=_nav_last["log_tail"])
            forward_parent("nav", _nav_last["frac"], metrics=_nav_last["metrics"],
                           log_tail=_nav_last["log_tail"], iters=rd, iters_total=a.rounds + 1)

    blend_weights = (0.0, 0.25, 0.5, 0.75, 1.0)

    def blended_cost(case, weight):
        return (1 - weight) * case.Cmap + weight * model_cost(model, case)

    val_blends = score(val, {w: lambda c, w=w: blended_cost(c, w) for w in blend_weights}, a.eval_missions, 777)
    blend = min(blend_weights, key=lambda w: val_blends[w]["regret_mean"])
    candidate = {"learned_weight": blend, "chosen_on": "validation", "validation": [
        {"learned_weight": w, "regret_mean": val_blends[w]["regret_mean"]} for w in blend_weights
    ]}
    print(f"[nav] validation selected {blend:.0%} learned cost in the map blend")
    final = score(test, {**fixed, "learned": lambda c: model_cost(model, c),
                         "map blend": lambda c: blended_cost(c, blend), "best possible": lambda c: c.C},
                  a.eval_missions, 777)
    # memory on one unseen site: the fleet drives it again and again and remembers each stretch it felt
    mem_case = test[0]; mem = []; rm = np.random.default_rng(a.seed + 5)
    for k in range(0, 61):
        if k:
            (s_, g_), = mem_case.missions(1, 10_000 + k); p = route(mem_case.s, mem_case.weights(memory_cost(model, mem_case) * np.exp(rm.normal(0, 0.25 / np.sqrt(1 + mem_case.drives), len(mem_case.keys)))), s_, g_)
            if p: mem_case.drive(p, rm)
        if k % 5 == 0:
            sc = score([mem_case], {"memory": lambda c: memory_cost(model, c)}, 40, 4242)["memory"]; sc.pop("_x", None)
            mem.append({"missions": k, "regret": sc["regret_mean"], "regret_ci95": sc["regret_ci95"], "n": sc["n"]})
    # a picture of one held-out site: mapped surface, true and learned cost per metre, and three routes for one mission
    pc = test[1] if len(test) > 1 else test[0]; G = pc.s.G
    def per_cell(cv):
        g = np.full((G, G), np.nan); acc = {}
        for n, (i, j) in enumerate(pc.keys):
            y, x = pc.s.nodes[i]; acc.setdefault((y, x), []).append(cv[n] / pc.m[n])
        for (y, x), v in acc.items():
            g[y, x] = float(np.mean(v))
        return g
    (s_, g_), = pc.missions(1, 31337)
    routes = {k: [pc.s.nodes[u].tolist() for u in route(pc.s, pc.weights(c), s_, g_)] for k, c in {"shortest": pc.m, "map table": pc.Cmap, "learned": model_cost(model, pc), "best possible": pc.C}.items()}
    pic = {"G": G, "cell_m": E.CFG["cell_m"], "surf_true": pc.s.surf.tolist(), "surf_map": pc.mp.tolist(), "obst": pc.s.obst.astype(int).tolist(),
           "h": np.round(pc.s.h, 2).tolist() if pc.s.h is not None else None, "nodes": pc.s.nodes.tolist(),
           "cost_true": np.round(per_cell(pc.C), 2).tolist(), "cost_learned": np.round(per_cell(model_cost(model, pc)), 2).tolist(), "routes": routes, "surfaces": SURF, "terrain": pc.terrain}
    pic = json.loads(json.dumps(pic).replace("NaN", "null"))
    ev = {"kind": "navigation", "label": "SIM", "sites": {"train": a.train_sites, "validation": a.val_sites, "test": a.test_sites, "terrain_levels": [1, 2]}, "missions_scored": final["learned"]["n"],
          "planners": final, "curve": curve, "curve_split": "validation", "map_blend": candidate, "memory": mem, "km_driven": round(km, 1), "model": model.to_json(), "picture": pic,
          "cost": {"formula": "seconds + 60 s per Wh + recovery time x P(stuck)", "w_wh_s": W_WH, "recover_s": RECOVER_S, "label": "ASSUMED"},
          "assumed": {"slips_per_stuck": SLIPS_PER_STUCK, "obs_noise": OBS_NOISE, "map_miss": MAP_MISS, "map_flip": MAP_FLIP, "dem_m": DEM_CELLS * E.CFG["cell_m"], "dem_noise_m": DEM_NOISE_M},
          "claim": "routes planned on costs learned from driving come closer to the best route on unseen sites than the shortest route or the map's surface table",
          "minutes": round((time.time() - t0) / 60, 1)}
    L = final["learned"]
    pair = {name: paired_sites(L, final[name]) for name in ("map table", "shortest")}
    ev["paired"] = pair
    ev["map_blend"]["paired_vs_map"] = paired_sites(final["map blend"], final["map table"])
    held = all(result["site_equal_weight_diff_ci95"] is not None
               and result["site_equal_weight_diff_ci95"][1] < 0 for result in pair.values())
    map_pair = pair["map table"]
    bounds = map_pair["site_equal_weight_diff_ci95"]
    interval = f" [{bounds[0]:+.1%}, {bounds[1]:+.1%}]" if bounds else " (interval unavailable)"
    ev["verdict"] = {"held": held, "unit": "site",
                     "why": f"learned minus map table {map_pair['site_equal_weight_diff_mean']:+.1%}{interval}; "
                            f"95% interval bootstrapped by site; {L['n']} missions on {len(map_pair['sites'])} unseen sites"}
    for v in final.values():
        v.pop("_x", None)
    json.dump(ev, open(os.path.join(a.out, "eval.json"), "w")); json.dump(model.to_json(), open(os.path.join(a.out, "nav_model.json"), "w"))
    print(f"[nav] final on {L['n']} missions: " + "; ".join(f"{k} {v['regret_mean']:.1%} ({v['stucks_per_km']:.3f} stucks/km)" for k, v in final.items()))
    print(f"[nav] claim {'HELD' if held else 'NOT SHOWN'}: {ev['verdict']['why']}")
    _nav_stop.set()   # the time-based beat thread ends; the final beat below is run.finish
    if run:
        try:
            run.finish("done", {"kind": "navigation", "label": "SIM", "navigation": {k: v for k, v in ev.items() if k != "model"}})
        except Exception as e:
            print("[nav] posting failed:", e)


def apply(site, model_json):
    """Patrol hook: the stuck risk a rover believes before it has driven a stretch comes from the learned model, not the surface table."""
    m = Model(); m.wp, m.we, m.wh = (np.array(model_json[k]) for k in ("pace", "energy", "hazard"))
    if getattr(site, "h", None) is None and len(m.wh) != NF:
        return site
    mp, dem = site_map(site, int(site.seed) if str(site.seed).isdigit() else 0); keys, X = edge_features(site, mp, dem)
    if X.shape[1] != len(m.wh):
        return site   # a model from older features: leave the table prior
    _, _, h = m.predict(X)
    for n, k in enumerate(keys):
        site.edge[k]["p_stuck0"] = float(1 - math.exp(-h[n] * site.edge[k]["m"]))
    return site


if __name__ == "__main__":
    main()
