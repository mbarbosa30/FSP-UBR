"""The patrol on a real site twin: load it, drive UBR's own plan on it, and score policies there.

    FSP_SITE=/data/shared/twins/<site>        (a twin folder, read in place)   or   FSP_SITE=<fsp.plan/v1 json>

The twin is confidential: it is read on the machine that holds it, never copied, and only aggregate scores leave
(from a members-only run). Three policies race on the same twin, intruder arrivals and seeds:
  ubr_loop  UBR's plan for the site (its reference round): rovers drive one loop just inside the fence, phased evenly
  rule      the ground-station rule (stalest fence no other rover is heading to)
  learned   the trained policy
and the fleet size sweeps 2 to 4 rovers, so the answer reads as "how many rovers hold this fence, and with which plan".
"""
import math
import os

import numpy as np

import env as E


def load(path=None):
    """-> (site, n_rovers, kit) or None. path: a twin folder or a plan file; default FSP_SITE."""
    path = path or os.environ.get("FSP_SITE")
    if not path or not os.path.exists(path):
        return None
    from plan_site import PlanSite, load_plan
    if os.path.isdir(path):
        from twin_site import plan_from_twin
        plan = load_plan(plan_from_twin(path))
    else:
        plan = load_plan(path)
    site, n, kit = PlanSite.from_plan(plan)
    site.plan_meta = {"area_ha": plan.get("twin", {}).get("area_ha"), "perimeter_m": plan.get("twin", {}).get("perimeter_m"),
                      "sources": plan.get("params", {}).get("sources", {})}
    return site, n, kit


_loop, policy_loop = E.loop_nodes, E.policy_loop   # defined in env.py so the residual prior can use the loop as its teacher


_STREAM = {"move", "stay", "charge", "intruder_arrive", "intruder_leave", "cue", "slew", "hit", "detect", "confirm", "false_alert"}


def _pointer_totals(rows):
    keys = ("slews", "confirms", "misses", "false_cues", "false_cue_clears", "false_confirmations")
    tot = {k: sum(int((x.get("pointer") or {}).get(k) or 0) for x in rows) for k in keys}
    clears = tot["false_cue_clears"]
    tot["confirmed_finds_per_false_clear"] = round(tot["confirms"] / clears, 3) if clears else None
    return tot


def race(policies, site, kit, rovers=(2, 3, 4), seeds=12, cfg=None, horizon_s=None, stream_path=None, stream_rovers=None):
    """-> {policy: {rovers: metrics}} on the twin, same seeds for every policy (paired). Metrics are means over seeds.
    stream_path writes one compact line per move, arrival, cue and detection for stream_rovers, so a replay does not
    need another episode. The file stays next to the run. It is not a score."""
    import copy
    import json
    import os
    c = copy.deepcopy(cfg or E.CFG)
    if horizon_s:
        c["horizon_s"] = horizon_s
    stream = None
    if stream_path and stream_rovers is not None:
        os.makedirs(os.path.dirname(os.path.abspath(stream_path)), exist_ok=True)
        stream = open(stream_path, "w")
        stream.write(json.dumps({"schema": "fsp.patrol-events/0.1", "label": "SIM",
                                 "events": sorted(_STREAM), "rovers": int(stream_rovers), "seeds": int(seeds)}) + "\n")
    out = {}
    try:
        for name, pol in policies.items():
            out[name] = {}
            for n in rovers:
                S = []
                for k in range(seeds):
                    tel = [] if stream is not None and int(n) == int(stream_rovers) else None
                    _rew, summ = E.run(E.Patrol(site, n, seed=1000 + k, sensors=kit, cfg=c, telemetry=tel), pol)
                    S.append(summ)
                    if tel is not None:
                        for e in tel:
                            if e.get("ev") in _STREAM:
                                stream.write(json.dumps({"policy": name, "rovers": int(n), "seed": 1000 + k, **e}) + "\n")
                det = sum(x["detected"] for x in S); arr = sum(x["intruders"] for x in S)
                lo, hi = _wilson(det, arr)
                ttd = [x["ttd_median_s"] for x in S if x.get("ttd_median_s") is not None]
                out[name][str(n)] = {"detected": det, "intruders": arr, "detect_rate": round(det / arr, 3) if arr else None, "ci95": [lo, hi],
                                     "ci95_clopper": clopper_pearson(det, arr),
                                     "fence_fresh_share": round(1 - float(np.mean([x["stale_share"] for x in S])), 3),
                                     "key_watched_share": round(float(np.mean([x["key_watched_share"] or 0 for x in S])), 3),
                                     "ttd_median_s": round(float(np.median(ttd))) if ttd else None,
                                     "km_per_rover_h": round(float(np.mean([x["km"] / max(1e-9, x["hours"] * n) for x in S])), 2),
                                     "stuck_per_6h": round(float(np.mean([x["stuck"] for x in S])), 2), "stranded": int(sum(x["stranded"] for x in S)),
                                     "pointer": _pointer_totals(S),
                                     "per_seed": [x["detect_rate"] for x in S]}
    finally:
        if stream is not None:
            stream.close()
    return out


def clopper_pearson(k, n, alpha=0.05):
    """Exact interval for k detections out of n intruders. Same values as gym/eval_detector.clopper_pearson."""
    if n == 0:
        return [None, None]
    def cdf(kk, p):
        if p <= 0:
            return 1.0
        if p >= 1:
            return 0.0 if kk < n else 1.0
        t = 0.0
        for i in range(0, kk + 1):
            t += math.exp(math.lgamma(n + 1) - math.lgamma(i + 1) - math.lgamma(n - i + 1) + i * math.log(p) + (n - i) * math.log1p(-p))
        return min(1.0, t)
    def solve(f):
        lo, hi = 0.0, 1.0
        for _ in range(60):
            mid = (lo + hi) / 2
            lo, hi = (mid, hi) if f(mid) else (lo, mid)
        return (lo + hi) / 2
    lo = 0.0 if k == 0 else solve(lambda p: 1 - cdf(k - 1, p) < alpha / 2)
    hi = 1.0 if k == n else solve(lambda p: cdf(k, p) > alpha / 2)
    return [round(lo, 4), round(hi, 4)]


def _wilson(k, n, z=1.96):
    if not n:
        return [None, None]
    p = k / n; d = 1 + z * z / n; c = (p + z * z / (2 * n)) / d; h = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
    return [round(max(0, c - h), 3), round(min(1, c + h), 3)]


def verdict(R, ref="ubr_loop"):
    """One sentence per fleet size: who finds more intruders than UBR's own loop, and how many rovers keep most of the
    fence fresh (watched in the last 15 min)."""
    lines = []
    for n in sorted(R[ref], key=int):
        b = R[ref][n]["detect_rate"] or 0
        best = max(R, key=lambda p: R[p][n]["detect_rate"] or 0)
        lines.append({"rovers": int(n), "best": best, "best_rate": R[best][n]["detect_rate"], "loop_rate": b,
                      "fresh": {p: R[p][n]["fence_fresh_share"] for p in R}})
    return lines
