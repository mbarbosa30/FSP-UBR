"""Joint hardware sample, driven by a finished policy when one is given.

The one-at-a-time sweep stays the rule's table. This is the sample that varies the factors together.
Default size is a night-sized sample. PARETO_DESIGNS=260 is the larger pass.
"""
import json
import os
import random


def latin(options, n, seed=0):
    """n joint designs. Each factor steps through its options. The walking platform is not in this sample."""
    rng = random.Random(seed)
    keys = [k for k in options if k != "platform"]
    rows = []
    for i in range(n):
        choice = {}
        for k in keys:
            opts = [o for o in options[k] if o != "now"] or list(options[k])
            choice[k] = opts[(i + rng.randrange(len(opts))) % len(opts)]
        rows.append(choice)
    return rows


def acquire(observed, options, k, seed=0):
    """Next designs from a match-kernel estimate of the find rate.

    A candidate that shares factors with a high-scoring design is preferred,
    and a candidate far from everything already scored keeps some uncertainty.
    Already scored choices are not returned.
    """
    rng = random.Random(seed)
    keys = [key for key in options if key != "platform"]
    seen = set()
    usable = []
    for row in observed:
        choice = row.get("choice")
        if not choice or row.get("detect_rate") is None:
            continue
        seen.add(tuple(choice.get(key) for key in keys))
        usable.append(row)
    best = max((row["detect_rate"] for row in usable), default=0.0)
    pool = []
    pool_seen = set()
    for _ in range(400):
        choice = {}
        for key in keys:
            opts = [o for o in options[key] if o != "now"] or list(options[key])
            choice[key] = rng.choice(list(opts))
        sig = tuple(choice.get(key) for key in keys)
        if sig in seen or sig in pool_seen:
            continue
        pool_seen.add(sig)
        pool.append(choice)
        if len(pool) >= 80:
            break
    ranked = []
    for choice in pool:
        weights, rates = [], []
        for row in usable:
            match = sum(row["choice"].get(key) == choice.get(key) for key in keys) / float(len(keys) or 1)
            weights.append(match * match)
            rates.append(row["detect_rate"])
        if not weights or sum(weights) <= 0:
            mean, unc = 0.0, 1.0
        else:
            mean = sum(w * y for w, y in zip(weights, rates)) / sum(weights)
            var = sum(w * (y - mean) ** 2 for w, y in zip(weights, rates)) / sum(weights)
            unc = (1.0 - max(weights)) + var
        ranked.append(((mean - best) + 0.5 * (max(unc, 0.0) ** 0.5), choice))
    ranked.sort(key=lambda item: item[0], reverse=True)
    return [choice for _score, choice in ranked[:k]]


_AXES = (
    ("cost_units", False),
    ("detect_rate", True),
    ("km", True),
    ("area_ha", True),
    ("fleet_false_alerts_per_h", False),
    ("wh_per_find", False),
)


def pareto_front(rows):
    """Names no other row beats on cost, finds, autonomy, area, false alerts, and Wh per find.

    An axis is skipped when either row is missing it. Lower is better for cost, false alerts, and Wh per find.
    """
    front = []
    for p in rows:
        if p.get("detect_rate") is None or p.get("cost_units") is None:
            continue
        dominated = False
        for q in rows:
            if q is p or q.get("detect_rate") is None or q.get("cost_units") is None:
                continue
            worse = False
            strict = False
            for key, higher in _AXES:
                qv, pv = q.get(key), p.get(key)
                if qv is None or pv is None:
                    continue
                if higher:
                    if qv < pv:
                        worse = True
                        break
                    if qv > pv:
                        strict = True
                else:
                    if qv > pv:
                        worse = True
                        break
                    if qv < pv:
                        strict = True
            if not worse and strict:
                dominated = True
                break
        if not dominated:
            front.append(p["name"])
    return front


def main():
    import argparse
    import env as E
    import specs
    import train
    ap = argparse.ArgumentParser()
    ap.add_argument("--policy", default="")
    ap.add_argument("--designs", type=int, default=48)
    ap.add_argument("--sites", type=int, default=8)
    ap.add_argument("--out", required=True)
    ap.add_argument("--detector-eval", default="")
    ap.add_argument("--seed", type=int, default=0)
    a = ap.parse_args()
    if a.detector_eval:
        train.camera_from_detector(a.detector_eval, os.environ.get("FP_BUDGET", "5"))
    pol = E.policy_loop
    driven = "rule"
    if a.policy and os.path.isfile(a.policy):
        import torch
        import race_heldout
        sd = torch.load(a.policy, map_location="cpu")
        race_heldout.match_policy(int(sd["pi.0.weight"].shape[1]))
        net = train.Net(nf=int(sd["pi.0.weight"].shape[1]))
        net.load_state_dict(sd)
        net.eval()
        pol = train.act(net, greedy=True, seed=13)
        driven = "learned"
    os.makedirs(a.out, exist_ok=True)
    refine = 16 if a.designs >= 32 else 0
    choices = latin(specs.OPTIONS, max(1, a.designs - refine), a.seed)
    costs = {"base_rover": 100, "options": {}}
    grids = (32, 48, 64)

    def score(choice, index):
        c, kit, rovers, _notes = specs.build(choice, {})
        c["grid"] = grids[index % 3]
        area = round((c["grid"] * float(c["cell_m"])) ** 2 / 10000.0, 3)
        found = intr = 0
        fa, km, whf = [], [], []
        for s in range(a.sites):
            ground = ("sand", "mud", "snow", None)[s % 4]
            season = "winter" if ground == "snow" else None
            site = E.Site(9100 + a.seed + s, cfg=c, layout="v2", terrain=s % 3, ground=ground, season=season)
            summ = E.run(E.Patrol(site, rovers, seed=9100 + s, sensors=kit, cfg=c), pol)[1]
            found += int(summ["detected"]); intr += int(summ["intruders"])
            if summ.get("fleet_false_alerts_per_h") is not None:
                fa.append(summ["fleet_false_alerts_per_h"])
            if summ.get("km") is not None:
                km.append(summ["km"])
            if summ.get("wh_per_detection") is not None:
                whf.append(summ["wh_per_detection"])
        rate = round(found / intr, 3) if intr else None
        cost = specs.cost_of(choice, costs)
        row = {"name": "d%d" % index, "choice": choice, "detect_rate": rate, "cost_units": cost,
               "km": round(sum(km) / len(km), 3) if km else None, "area_ha": area,
               "fleet_false_alerts_per_h": round(sum(fa) / len(fa), 3) if fa else None,
               "wh_per_find": round(sum(whf) / len(whf), 3) if whf else None,
               "kit": kit, "rovers": rovers, "grid": c["grid"], "area_label": "ASSUMED"}
        print("[designs] %d detect %s cost %s" % (index + 1, rate, cost), flush=True)
        return row

    rows = [score(choice, i) for i, choice in enumerate(choices)]
    picks = 8 if refine else 0
    for rnd in range(2 if refine else 0):
        nxt = acquire(rows, specs.OPTIONS, picks, seed=a.seed + 50 + rnd)
        for choice in nxt:
            rows.append(score(choice, len(rows)))
    body = {"label": "SIM", "policy": driven, "designs": len(rows), "sites": a.sites,
            "pareto": pareto_front(rows), "rows": rows,
            "search": "32-point Latin hypercube, then two rounds of 8 match-kernel picks" if refine else "latin hypercube",
            "note": "Opening designs fill the factor grid. Sixteen more are chosen from the scores so far when the sample is at least 32. The front keeps cost, finds, autonomy (km), area, false alerts, and Wh per find. Site side is 32, 48, or 64 cells (ASSUMED). The one-at-a-time table is still the rule's sweep. Walker is not in this sample. Thermal on a drawn body is a separate ASSUMED option and is not a measured Lepton."}
    with open(os.path.join(a.out, "pareto.json"), "w", encoding="utf-8") as f:
        json.dump(body, f)
    print(json.dumps({"policy": driven, "designs": len(rows), "pareto": len(body["pareto"])}))


if __name__ == "__main__":
    main()
