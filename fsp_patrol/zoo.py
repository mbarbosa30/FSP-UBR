"""Strategy zoo, a learning attacker and the proof-of-patrol certificate.

The questions a buyer, an insurer or a red team ask of a patrol, answered on the same seeded sites for every strategy:
  - does it find intruders (detection share, paired against the rule site by site),
  - does it keep the fence and the key spots watched (coverage, key-spot staleness),
  - can an attacker who watches it for a while find a gap (best-response attack window, measured on fresh shifts),
  - how predictable is it (route entropy: bits of choice per decision; revisit-gap regularity),
  - what does it cost (Wh per km driven, Wh per detection, detections per rover-hour) as sites get larger.

Strategies (all under the same battery safety layer, all decide at route-graph nodes like the learned policy):
  random       a random neighbour (shielded): the floor
  fixed        one loop through nodes that see the whole fence, rovers spread along it (the classic guard round)
  reactive     the loop, but the closest rover breaks off to confirm an alert
  sectors      the fence split into one slice per rover, each keeps its slice fresh (cooperative split)
  randomized   the next fence point is drawn with probability rising with its staleness (unpredictable on purpose)
  info_gain    go where the expected number of unseen intruders per second of driving is highest (Bayesian search)
  rule         the ground-station rule: stalest fence first, key spots when overdue, alerts confirmed (env.policy_target)
  sentinel     park where the camera sees the most fence (spread apart) and watch; confirm alerts nearby
  mix_*        mixed fleets with roles: one sentinel and two on the rule; rule and randomized alternating; one on sectors
               and two on information gain (approaches combined, rover by rover)
  learned      the trained policy, sampled (train.py)

Besides detection, every strategy reports how it spends the fleet: fresh fence metres watched per rover-hour and per Wh,
re-watch share (looks at points still fresh; overlap = a teammate's), time moving / standing / charging, energy split,
and the median distance to the nearest teammate (env.Patrol._usage_summary).

The attacker: watches K_OBS shifts on a site, records how long each fence point goes unwatched after a rover leaves it,
picks the point where a window of ATTACK_S seconds was most often free, then strikes right after a rover leaves it on
K_TEST fresh shifts. Its success rate there is the exploitability of the strategy. A strategy that is regular (a fixed
loop slower than ATTACK_S) is fully exploitable even if its average coverage looks fine.

Everything here is SIM with assumed parameters (env.CFG). Seeds never overlap training seeds.
"""
import math
import os
from concurrent.futures import ProcessPoolExecutor, as_completed

import numpy as np

import env as E

ATTACK_S = 600.0          # an intrusion needs 10 min unseen at one fence point (cut, pass, leave): assumed
K_OBS, K_TEST = 4, 4      # shifts the attacker watches, shifts it then attacks
STRATS = ["random", "fixed", "reactive", "sectors", "randomized", "info_gain", "rule", "sentinel", "mix_sentinel_rule", "mix_rule_random", "mix_sectors_info"]
TITLES = {"random": "Random moves", "fixed": "Fixed loop", "reactive": "Loop + alerts", "sectors": "Sectors",
          "randomized": "Randomized coverage", "info_gain": "Information gain", "rule": "Ground-station rule", "learned": "Learned policy",
          "sentinel": "Sentinels: park and watch", "mix_sentinel_rule": "1 sentinel + 2 on the rule", "mix_rule_random": "Rule + randomized, alternating",
          "mix_sectors_info": "1 on sectors + 2 on information gain"}


# ---------------------------------------------------------------- shared habits
def _home(env, i):
    """Return to charge at the reserve, charge to 95% (the rule's habit, shared by every zoo strategy)."""
    s, c = env.s, env.c; u = env.pos[i]; cand = env.candidates(i); bat = env.bat[i] / c["battery_wh"]
    ret = env.__dict__.setdefault("_ret", set())
    if u in s.chargers and (i in ret or bat < c["reserve"] + 0.15) and bat < 0.95:
        ret.add(i); return len(cand) - 1
    if bat >= 0.95:
        ret.discard(i)
    if (env.bat[i] - s.dist_charger[u]) / c["battery_wh"] < c["reserve"] + 0.05 or i in ret:
        ret.add(i); nxt = E._path_next(s, u, s.chargers); return cand.index(nxt)
    return None


def _go(env, i, goals):
    u = env.pos[i]; cand = env.candidates(i); nxt = E._path_next(env.s, u, goals)
    return cand.index(nxt) if nxt != u else None


def _cue(env, i):
    """The closest free rover confirms an alert (others' plans as last known, like the rule)."""
    cues = env.cues(i)
    if not cues:
        return None
    s, u = env.s, env.pos[i]; mine = env.__dict__.setdefault("_cue_by", {})
    free = [g for g in cues if mine.get(g, i) == i]
    if not free:
        return None
    g = min(free, key=lambda x: np.linalg.norm(s.segs[x] - s.nodes[u])); mine[g] = i
    return _go(env, i, np.flatnonzero(s.cover["camera"][:, g]))


def _rng(env):
    return env.__dict__.setdefault("_zr", np.random.default_rng(int(env.s.seed) * 7 + 99991))


# ---------------------------------------------------------------- strategies
def _tour(s):
    if getattr(s, "_tour", None) is not None:
        return s._tour
    V = s.vis_seg; unc = np.ones(V.shape[1], bool); pick = []
    while unc.any():
        gain = V[:, unc].sum(1)
        if gain.max() == 0:
            break
        j = int(np.argmax(gain)); pick.append(j); unc &= ~V[j]
    ctr = s.nodes.mean(0); ang = [math.atan2(*(s.nodes[j] - ctr)) for j in pick]
    s._tour = [pick[k] for k in np.argsort(ang)] or [int(s.chargers[0])]
    return s._tour


def p_fixed(F, env, i):
    h = _home(env, i)
    if h is not None:
        return h
    tour = _tour(env.s); st = env.__dict__.setdefault("_route", {}); k = st.get(i, (i * len(tour)) // env.n)
    for _ in range(len(tour)):
        if env.pos[i] == tour[k]:
            k = (k + 1) % len(tour); continue
        a = _go(env, i, [tour[k]])
        if a is not None:
            st[i] = k; return a
        k = (k + 1) % len(tour)
    st[i] = k; return len(F) - 1


def p_reactive(F, env, i):
    h = _home(env, i)
    if h is not None:
        return h
    a = _cue(env, i)
    return a if a is not None else p_fixed(F, env, i)


def p_sectors(F, env, i):
    h = _home(env, i)
    if h is not None:
        return h
    a = _cue(env, i)
    if a is not None:
        return a
    s = env.s; n = len(s.segs); lo, hi = (i * n) // env.n, ((i + 1) * n) // env.n
    stale = env.t - env.last_seen[lo:hi]; g = lo + int(np.argmax(stale))
    a = _go(env, i, np.flatnonzero(s.vis_seg[:, g]))
    return a if a is not None else int(np.argmax(F[:-1, 0])) if len(F) > 1 else 0


def p_randomized(F, env, i, beta=2.0):
    h = _home(env, i)
    if h is not None:
        return h
    a = _cue(env, i)
    if a is not None:
        return a
    s = env.s; st = env.__dict__.setdefault("_rtgt", {}); g = st.get(i)
    if g is None or s.vis_seg[env.pos[i], g]:
        w = np.clip((env.t - env.last_seen) / env.c["max_stale_s"], 0.05, None) ** beta
        for k, v in st.items():
            if k != i and v is not None:
                w[v] = 0.0
        g = int(_rng(env).choice(len(w), p=w / w.sum())) if w.sum() > 0 else int(_rng(env).integers(len(w))); st[i] = g
    a = _go(env, i, np.flatnonzero(s.vis_seg[:, g]))
    if a is None:
        st[i] = None; return int(np.argmax(F[:-1, 0])) if len(F) > 1 else 0
    return a


def p_info_gain(F, env, i):
    h = _home(env, i)
    if h is not None:
        return h
    a = _cue(env, i)
    if a is not None:
        return a
    s, c = env.s, env.c; u = env.pos[i]; st = env.__dict__.setdefault("_igt", {})
    g = st.get(i)
    if g is None or g == u:
        lam = env.rate_h / 3600 / len(s.segs)
        age = np.minimum(env.t - env.last_seen, c["intruder_dwell_s"])
        belief = 1 - np.exp(-lam * age)                    # P(an unseen intruder stands at this fence point now)
        pd = c["sensors"]["camera"]["p"][1 if env.t >= c["night_from_s"] else 0]
        gain = s.vis_seg.astype(np.float32) @ (belief * pd)
        others = [st.get(k) for k in range(env.n) if k != i and st.get(k) is not None]
        for o in others:                                   # do not pile onto another rover's goal
            gain[np.linalg.norm(s.nodes - s.nodes[o], axis=1) * c["cell_m"] < 40] *= 0.2
        top = np.argsort(-gain)[:30]
        eta = np.linalg.norm(s.nodes[top] - s.nodes[u], axis=1) * c["cell_m"] / 0.6 + 60.0
        g = int(top[int(np.argmax(gain[top] / eta))]); st[i] = g
    a = _go(env, i, [g])
    if a is None:
        st[i] = None; return len(F) - 1
    return a


def p_sentinel(F, env, i):
    """Park where the camera sees the most fence (each sentinel its own spot) and watch from there; confirm alerts nearby."""
    h = _home(env, i)
    if h is not None:
        return h
    a = _cue(env, i)
    if a is not None:
        return a
    s = env.s; spots = env.__dict__.setdefault("_spots", {})
    if i not in spots:
        taken = set(spots.values()); cov = s.cover["camera"].sum(1).astype(float)
        for t in taken:   # spread the sentinels: discount spots that see what another one already sees
            cov -= (s.cover["camera"] & s.cover["camera"][t]).sum(1) * 0.9
        cov[list(s.chargers)] -= 0.5; spots[i] = int(np.argmax(cov))
    a = _go(env, i, [spots[i]])
    return a if a is not None else len(F) - 1


def combo(*names):
    """A mixed fleet: rover i follows names[i % len(names)] (roles, e.g. one sentinel and two patrollers)."""
    def f(F, env, i):
        return POLICIES[names[i % len(names)]](F, env, i)
    f.__name__ = "combo_" + "_".join(names)
    return f


POLICIES = {"random": E.policy_random, "fixed": p_fixed, "reactive": p_reactive, "sectors": p_sectors,
            "randomized": p_randomized, "info_gain": p_info_gain, "rule": E.rule_actor, "sentinel": p_sentinel}
POLICIES.update({"mix_sentinel_rule": combo("sentinel", "rule", "rule"), "mix_rule_random": combo("rule", "randomized"),
                 "mix_sectors_info": combo("sectors", "info_gain", "info_gain")})   # the rule: its cached pick when envs carry it (no double planning)


class Learned:
    """Picklable handle on the trained policy, rebuilt in each worker process (sampled, seeded)."""
    def __init__(self, state_dict, seed=11, audio=None, greedy=False):
        self.sd = {k: v.cpu() for k, v in state_dict.items()}; self.seed = seed; self.audio = audio; self.pol = None; self.greedy = greedy

    def __call__(self, F, env, i):
        if self.pol is None:
            import torch
            import train as T
            torch.set_num_threads(1)
            if self.audio is not None:
                E.AUDIO_DEFAULT = self.audio
            net = T.Net(); net.load_state_dict(self.sd); net.eval(); self.pol = T.act(net, greedy=getattr(self, "greedy", False), seed=self.seed)
        return self.pol(F, env, i)


def policy_for(name, learned=None):
    if name == "learned":
        return E.shielded(learned)
    return E.shielded(POLICIES[name])


# ---------------------------------------------------------------- episodes
def _cfg(grid):
    return E.CFG if grid == E.CFG["grid"] else {**E.CFG, "grid": int(grid)}


def _episode(args):
    name, learned, site_seed, ep_seed, rovers, kit, grid, layout, record = args[:9]
    terrain = args[9] if len(args) > 9 else 0
    cfg = _cfg(grid); site = E.Site(site_seed, cfg=cfg, layout=layout, terrain=terrain)
    env = E.Patrol(site, rovers, seed=ep_seed, sensors=kit, cfg=cfg)
    if record:
        env.gaps = [[] for _ in range(len(site.segs))]; env.path = []
    summ = E.run(env, policy_for(name, learned))[1]
    out = {"name": name, "site": site_seed, "ep": ep_seed, "grid": grid, "rovers": rovers, "terrain": terrain, "summary": summ}
    if record:
        out["gaps"] = [[round(b - a, 1) for a, b in g] for g in env.gaps]
        out["path"] = env.path; out["horizon"] = float(env.t)
    return out


def _map(jobs, workers=None, on_completed=None):
    workers = workers or int(os.environ.get("ZOO_WORKERS", str(max(1, min(16, (os.cpu_count() or 2) - 1)))))
    def collect(results):
        out = []
        for result in results:
            out.append(result)
            if on_completed:
                on_completed(len(out), len(jobs))
        return out

    if workers <= 1:
        return collect(map(_episode, jobs))
    with ProcessPoolExecutor(workers) as executor:
        if on_completed is None:
            return list(executor.map(_episode, jobs, chunksize=2))
        pending = {executor.submit(_episode, job): index for index, job in enumerate(jobs)}
        out = [None] * len(jobs)
        for done, future in enumerate(as_completed(pending), 1):
            out[pending[future]] = future.result()
            on_completed(done, len(jobs))
        return out


# ---------------------------------------------------------------- statistics
def wilson(k, n, z=1.96):
    if not n:
        return None
    p = k / n; d = 1 + z * z / n; c = (p + z * z / (2 * n)) / d; h = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
    return [max(0.0, round(c - h, 3)), min(1.0, round(c + h, 3))]


def boot_ci(x, stat=np.mean, n=2000, seed=0):
    x = np.asarray(x, float)
    if len(x) < 2:
        return None
    r = np.random.default_rng(seed); b = [stat(x[r.integers(len(x), size=len(x))]) for _ in range(n)]
    return [round(float(np.quantile(b, .025)), 4), round(float(np.quantile(b, .975)), 4)]


def paired_diff(a, b):
    """Site-paired difference in detection share a - b (same sites, same intruder arrivals), bootstrap over sites."""
    d = [(x["detected"] / x["intruders"]) - (y["detected"] / y["intruders"]) for x, y in zip(a, b) if x["intruders"] and y["intruders"]]
    if not d:
        return None
    ci = boot_ci(d)
    verdict = "better (95% CI above 0)" if ci and ci[0] > 0 else "worse (95% CI below 0)" if ci and ci[1] < 0 else "no clear difference"
    return {"mean": round(float(np.mean(d)), 4), "ci95": ci, "sites": len(d), "verdict": verdict}


def score(S):
    k = sum(s["detected"] for s in S); n = sum(s["intruders"] for s in S); m = lambda key: [s[key] for s in S if s.get(key) is not None]
    cov = [1 - s["stale_share"] for s in S]; hrs = sum(s["hours"] for s in S)
    return {"episodes": len(S), "detect_rate": round(k / n, 3) if n else None, "detect_ci95": wilson(k, n), "intruders": n,
            "coverage": round(float(np.mean(cov)), 3), "coverage_ci95": boot_ci(cov),
            "key_stale_share": round(float(np.mean(m("key_stale_share"))), 3),
            "key_gap_max_median_s": round(float(np.median(m("key_gap_max_s"))), 0),
            "ttd_median_s": round(float(np.median([t for s in S for t in s.get("ttd_s", [])])), 0) if any(s.get("ttd_s") for s in S) else None,
            "wh_per_km": round(float(np.mean(m("wh_per_km"))), 1) if m("wh_per_km") else None,
            "wh_per_detection": round(sum(s["wh"] for s in S) / k, 1) if k else None,
            "detections_per_rover_h": round(k / max(1e-9, sum(s["hours"] * s.get("rovers", 1) for s in S)), 3),
            "km_per_h": round(sum(s["km"] for s in S) / max(hrs, 1e-9), 2),
            "fleet_false_alerts_per_h": round(float(np.mean(m("fleet_false_alerts_per_h"))), 2),
            "stranded_per_6h": round(float(np.mean([s["stranded"] for s in S])), 3), "stuck_per_6h": round(float(np.mean([s["stuck"] for s in S])), 3),
            **{k: (round(float(np.mean(m(k))), 3 if "share" in k else 1) if m(k) else None) for k in USAGE}}


# how a strategy spends the fleet (env.Patrol._usage_summary): watching delivered per rover-hour and per Wh, re-watching
# (by itself or a teammate: wasted looks), and where time and energy go
USAGE = ("fresh_m_per_rover_h", "fresh_m_per_wh", "rewatch_share", "overlap_share", "moving_share", "standing_share", "charging_share",
         "wh_moving_share", "wh_sensors_share", "spacing_m")


def route_entropy(paths):
    """H(next node | current node) in bits, pooled over rovers and shifts. 0 = fully predictable route."""
    from collections import Counter, defaultdict
    nxt = defaultdict(Counter)
    for p in paths:
        for _, u, v in p:
            nxt[u][v] += 1
    tot = sum(sum(c.values()) for c in nxt.values())
    if not tot:
        return None
    h = 0.0
    for c in nxt.values():
        n = sum(c.values()); h += n / tot * -sum(k / n * math.log2(k / n) for k in c.values())
    return round(h, 3)


def attack(obs, test, attack_s=ATTACK_S):
    """Best-response attacker on one site: pick the fence point whose watched gaps most often exceeded attack_s while it
    observed, then strike right after a rover leaves it on fresh shifts. Returns the observed and the real success."""
    n = len(obs[0]["gaps"])
    k_o = np.zeros(n); n_o = np.zeros(n)
    for e in obs:
        for g, gs in enumerate(e["gaps"]):
            k_o[g] += sum(1 for x in gs if x > attack_s); n_o[g] += len(gs)
        # a point never revisited after its last sighting is an open window too
    p_o = (k_o + 1) / (n_o + 2)   # Laplace: a point seen rarely is not trusted blindly
    tgt = int(np.argmax(p_o))
    k_t = sum(1 for e in test for x in e["gaps"][tgt] if x > attack_s); n_t = sum(len(e["gaps"][tgt]) for e in test)
    # naive attacker: random point, random moment: share of fence-time inside a free window of attack_s
    free = [sum(max(0.0, x - attack_s) for gs in e["gaps"] for x in gs) / (e["horizon"] * n) for e in test]
    return {"target": tgt, "observed": round(float(p_o[tgt]), 3), "success_k": int(k_t), "success_n": int(n_t),
            "naive": round(float(np.mean(free)), 4)}


def gap_regularity(eps):
    cv = []
    for e in eps:
        for gs in e["gaps"]:
            if len(gs) >= 3:
                cv.append(float(np.std(gs) / (np.mean(gs) or 1)))
    return round(float(np.mean(cv)), 3) if cv else None


# ---------------------------------------------------------------- the zoo
def run_zoo(kit, rovers=3, learned=None, sites=range(300, 340), attack_sites=range(400, 412), sizes=((48, 3), (96, 3), (96, 6), (144, 6), (144, 9)),
            size_sites=range(500, 508), layout="v2", names=None, log=print, terrain_sites=range(600, 616), terrains=(0, 1, 2), on_phase=None, on_episode=None):
    # on_phase(phase, done, total): called after each phase (headline, attacker, size, terrain) so a
    # caller can heartbeat while the zoo runs — it is a single synchronous call that takes tens of
    # minutes, and without this the hub marks the run stalled after 5 min (v6 did exactly that).
    def _phase(name, done, total):
        if on_phase:
            try:
                on_phase(name, done, total)
            except Exception:
                pass   # a liveness callback must never break the zoo
    def run_phase(name, jobs):
        if on_episode is None:
            return _map(jobs)
        on_episode(name, 0, len(jobs))
        return _map(jobs, on_completed=lambda done, total: on_episode(name, done, total))

    names = list(names or STRATS) + (["learned"] if learned is not None else [])
    log(f"[zoo] {len(names)} strategies x {len(sites)} sites (headline), attacker on {len(attack_sites)} sites, {len(sizes)} site sizes")
    # 1. headline: same sites and intruder arrivals for every strategy (paired)
    res = run_phase("headline", [(nm, learned, sd, sd, rovers, kit, 48, layout, False) for nm in names for sd in sites])
    _phase("headline", 1, 4)
    by = {nm: [r["summary"] for r in res if r["name"] == nm] for nm in names}
    head = {nm: score(by[nm]) for nm in names}
    base = "rule"
    for nm in names:
        head[nm]["vs_rule"] = paired_diff(by[nm], by[base]) if nm != base else None
    # 2. attacker: watch K_OBS shifts, attack K_TEST fresh shifts, per site
    jobs = [(nm, learned, sd, sd * 1000 + j, rovers, kit, 48, layout, True) for nm in names for sd in attack_sites for j in range(K_OBS + K_TEST)]
    rec = run_phase("attacker", jobs); adv = {}
    for nm in names:
        per, ent_paths, reg = [], [], []
        for sd in attack_sites:
            eps = sorted([r for r in rec if r["name"] == nm and r["site"] == sd], key=lambda r: r["ep"])
            per.append(attack(eps[:K_OBS], eps[K_OBS:])); ent_paths += [e["path"] for e in eps]; reg += eps
        succ = [p["success_k"] / p["success_n"] if p["success_n"] else 1.0 for p in per]   # a point never revisited: the window is open
        adv[nm] = {"exploitability": round(float(np.mean(succ)), 3), "exploitability_ci95": boot_ci(succ),
                   "naive_window": round(float(np.mean([p["naive"] for p in per])), 4),
                   "route_entropy_bits": route_entropy(ent_paths), "gap_cv": gap_regularity(reg), "sites": len(per), "per_site": per}
    _phase("attacker", 2, 4)
    # 3. size and fleet: cost, capacity and coverage as sites grow
    jobs = [(nm, learned, sd, sd, rv, kit, G, layout, False) for nm in names for (G, rv) in sizes for sd in size_sites]
    big = run_phase("size", jobs); scale = []
    for (G, rv) in sizes:
        for nm in names:
            S = [r["summary"] for r in big if r["name"] == nm and r["grid"] == G and r["rovers"] == rv]
            sc = score(S); side = G * E.CFG["cell_m"]
            scale.append({"strategy": nm, "grid": G, "side_m": side, "area_ha": round(side * side / 1e4, 1), "rovers": rv,
                          "fence_m": S[0].get("fence_m") if S else None, **{k: sc[k] for k in ("detect_rate", "detect_ci95", "coverage", "wh_per_km", "wh_per_detection",
                                                                                                 "detections_per_rover_h", "km_per_h", "stranded_per_6h", "key_stale_share")}})
    _phase("size", 3, 4)
    # 4. terrain: the same strategies on smooth, rough and very rough ground with routes blocked without warning
    terr = []
    if terrain_sites and terrains:
        tj = [(nm, learned, sd, sd, rovers, kit, 48, layout, False, tl) for nm in names for tl in terrains for sd in terrain_sites]
        tres = run_phase("terrain", tj)
        for tl in terrains:
            for nm in names:
                S = [r["summary"] for r in tres if r["name"] == nm and r["terrain"] == tl]
                sc = score(S)
                terr.append({"strategy": nm, "terrain": tl, **{k: sc[k] for k in ("detect_rate", "detect_ci95", "coverage", "wh_per_detection", "wh_per_km", "stuck_per_6h", "stranded_per_6h")},
                             "detours_per_6h": round(float(np.mean([x.get("detours", 0) for x in S])), 2) if S else None,
                             "blocks_per_6h": round(float(np.mean([x.get("blocks", 0) for x in S])), 2) if S else None})
    _phase("terrain", 4, 4)
    pareto = pareto_front([{"strategy": nm, "detect_rate": head[nm]["detect_rate"], "exploitability": adv[nm]["exploitability"], "wh_per_detection": head[nm]["wh_per_detection"]} for nm in names])
    return {"label": "SIM", "assumed_parameters": True, "layout": layout, "rovers": rovers, "kit": kit, "titles": {k: TITLES[k] for k in names},
            "attack_s": ATTACK_S, "k_obs": K_OBS, "k_test": K_TEST, "sites": f"{min(sites)}-{max(sites)}", "attack_sites": f"{min(attack_sites)}-{max(attack_sites)}",
            "headline": head, "attacker": adv, "scale": scale, "terrain": terr, "terrain_levels": {"0": "original ground", "1": "rough", "2": "very rough"}, "pareto": pareto,
            "note": "Same sites and intruder arrivals for every strategy; vs_rule is a site-paired bootstrap. Exploitability: a best-response attacker "
                    f"that watched {K_OBS} shifts strikes after a rover leaves its chosen point on {K_TEST} fresh shifts; success = no rover sees that point for {int(ATTACK_S)} s."}


def pareto_front(rows):
    """Strategies not beaten on all three of: detection (higher), exploitability (lower), Wh per detection (lower)."""
    ok = [r for r in rows if None not in (r["detect_rate"], r["exploitability"], r["wh_per_detection"])]
    front = []
    for r in ok:
        dom = any(o is not r and o["detect_rate"] >= r["detect_rate"] and o["exploitability"] <= r["exploitability"] and o["wh_per_detection"] <= r["wh_per_detection"]
                  and (o["detect_rate"] > r["detect_rate"] or o["exploitability"] < r["exploitability"] or o["wh_per_detection"] < r["wh_per_detection"]) for o in ok)
        if not dom:
            front.append(r["strategy"])
    return front


# ---------------------------------------------------------------- proof of patrol
def certificate(zoo, deployed="learned", extra=None):
    """The claims a site owner could check, for the deployed strategy, each with its interval and its evidence label.
    It is part of eval.json, so the run's signed attestation covers it."""
    nm = deployed if deployed in zoo["headline"] else "rule"; h = zoo["headline"][nm]; a = zoo["attacker"][nm]; r = zoo["headline"].get("rule", {})
    claims = [
        {"claim": "intruders detected", "value": h["detect_rate"], "ci95": h["detect_ci95"], "unit": "share", "better": "higher"},
        {"claim": "fence watched", "value": h["coverage"], "ci95": h["coverage_ci95"], "unit": "share of fence-time within 15 min of a working sensor", "better": "higher"},
        {"claim": "key spots overdue", "value": h["key_stale_share"], "ci95": None, "unit": "share of key-spot time unwatched for over 15 min", "better": "lower"},
        {"claim": "attack window found by a watching attacker", "value": a["exploitability"], "ci95": a["exploitability_ci95"], "unit": f"share of {int(zoo['attack_s'] // 60)} min attacks unseen", "better": "lower"},
        {"claim": "route unpredictability", "value": a["route_entropy_bits"], "ci95": None, "unit": "bits per decision", "better": "higher"},
        {"claim": "energy per km", "value": h["wh_per_km"], "ci95": None, "unit": "Wh/km", "better": "lower"},
        {"claim": "rovers stranded", "value": h["stranded_per_6h"], "ci95": None, "unit": "per 6 h shift", "better": "lower"},
    ]
    vs = h.get("vs_rule")
    return {"schema": "fsp.patrol-certificate/0.1", "label": "SIM", "assumed_parameters": True, "strategy": nm, "title": zoo["titles"].get(nm, nm),
            "claims": claims, "vs_rule": vs, "rule": {k: r.get(k) for k in ("detect_rate", "coverage")} if r else None,
            "sites": zoo["sites"], "attack_sites": zoo["attack_sites"], "rovers": zoo["rovers"], "kit": zoo["kit"],
            "bundle_sha256": os.environ.get("GYM_SHA256"), **(extra or {}),
            "reading": "Simulated shifts with assumed sensor and energy values: what this policy would guarantee if the field matched the sim. "
                       "FIELD replaces SIM claim by claim as field logs arrive. Signed with the run (attestation covers eval.json)."}
