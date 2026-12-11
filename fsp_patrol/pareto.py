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


def pareto_front(rows):
    """Names no other row beats on both cost and finds."""
    front = []
    for p in rows:
        if p.get("detect_rate") is None or p.get("cost_units") is None:
            continue
        dominated = False
        for q in rows:
            if q is p or q.get("detect_rate") is None or q.get("cost_units") is None:
                continue
            if q["cost_units"] <= p["cost_units"] and q["detect_rate"] >= p["detect_rate"] and (
                    q["cost_units"] < p["cost_units"] or q["detect_rate"] > p["detect_rate"]):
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
    choices = latin(specs.OPTIONS, a.designs, a.seed)
    costs = {"base_rover": 100, "options": {}}
    rows = []
    for i, choice in enumerate(choices):
        c, kit, rovers, _notes = specs.build(choice, {})
        found = intr = 0
        fa = []
        for s in range(a.sites):
            ground = ("sand", "mud", "snow", None)[s % 4]
            season = "winter" if ground == "snow" else None
            site = E.Site(9100 + a.seed + s, cfg=c, layout="v2", terrain=s % 3, ground=ground, season=season)
            summ = E.run(E.Patrol(site, rovers, seed=9100 + s, sensors=kit, cfg=c), pol)[1]
            found += int(summ["detected"]); intr += int(summ["intruders"])
            if summ.get("fleet_false_alerts_per_h") is not None:
                fa.append(summ["fleet_false_alerts_per_h"])
        rate = round(found / intr, 3) if intr else None
        cost = specs.cost_of(choice, costs)
        rows.append({"name": f"d{i}", "choice": choice, "detect_rate": rate, "cost_units": cost,
                     "fleet_false_alerts_per_h": round(sum(fa) / len(fa), 3) if fa else None,
                     "kit": kit, "rovers": rovers})
        print(f"[designs] {i + 1}/{len(choices)} detect {rate} cost {cost}", flush=True)
    body = {"label": "SIM", "policy": driven, "designs": len(rows), "sites": a.sites,
            "pareto": pareto_front(rows), "rows": rows,
            "note": "Joint sample. The one-at-a-time table is still the rule's sweep. Walker is not in this sample."}
    with open(os.path.join(a.out, "pareto.json"), "w", encoding="utf-8") as f:
        json.dump(body, f)
    print(json.dumps({"policy": driven, "designs": len(rows), "pareto": len(body["pareto"])}))


if __name__ == "__main__":
    main()
