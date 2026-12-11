"""Fine-tune copies of a finished policy on the held-out site.

The checkpoint file is not replaced. Each budget starts from those weights.
Zero episodes is the policy before any of these updates. The same seeds score
the loop. competence_hours is read off this curve: sim hours until the
interval sits above the loop, or null when it never does.
"""
import argparse
import json
import os

import torch

import env as E
import patrol_gates as PG
import race_heldout as RH
import train
import twin as TW


def _score(policy, site, kit, cfg, rovers, seeds):
    found = intr = 0
    for seed in seeds:
        summ = E.run(E.Patrol(site, rovers, seed=seed, sensors=kit, cfg=cfg), policy)[1]
        found += int(summ["detected"])
        intr += int(summ["intruders"])
    return {"detect_rate": round(found / intr, 3) if intr else None, "detected": found, "intruders": intr,
            "ci95_clopper": TW.clopper_pearson(found, intr), "label": "SIM"}


def _chart(path, curve, loop_rate):
    width, height = 640, 280
    xs = [int(p["episodes"]) for p in curve]
    ys = [p["detect_rate"] for p in curve if p.get("detect_rate") is not None]
    if not xs or not ys:
        return
    lo, hi = min(ys + ([loop_rate] if loop_rate is not None else [])), max(ys + ([loop_rate] if loop_rate is not None else []))
    span = max(hi - lo, 0.05)
    def X(ep):
        return 48 + (ep - xs[0]) / max(xs[-1] - xs[0], 1) * (width - 80)
    def Y(rate):
        return 24 + (hi - rate) / span * (height - 64)
    pts = " ".join("%d,%.1f" % (X(p["episodes"]), Y(p["detect_rate"])) for p in curve if p.get("detect_rate") is not None)
    line = ""
    if loop_rate is not None:
        y = Y(loop_rate)
        line = '<line x1="48" y1="%.1f" x2="%d" y2="%.1f" stroke="#888" stroke-dasharray="4 3"/>' % (y, width - 24, y)
    svg = (
        '<svg xmlns="http://www.w3.org/2000/svg" width="%d" height="%d">'
        '<rect width="100%%" height="100%%" fill="#fff"/>'
        '<text x="48" y="18" font-size="13">SIM finds vs episodes on the held-out site</text>'
        '%s<polyline fill="none" stroke="#1a5" stroke-width="2" points="%s"/></svg>'
    ) % (width, height, line, pts)
    with open(path, "w", encoding="utf-8") as handle:
        handle.write(svg)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--policy", required=True)
    ap.add_argument("--site", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--budgets", default="0,10,50,200")
    ap.add_argument("--seeds", type=int, default=8)
    ap.add_argument("--rovers", type=int, default=3)
    ap.add_argument("--seed", type=int, default=8100)
    ap.add_argument("--sensors", default="camera,radar,lidar,mics")
    a = ap.parse_args()
    budgets = [int(x) for x in a.budgets.split(",") if x.strip() != ""]
    sd = torch.load(a.policy, map_location="cpu")
    nf = int(sd["pi.0.weight"].shape[1])
    RH.match_policy(nf)
    plan = RH._plan(a.site)
    if plan is None:
        raise SystemExit("[competence] the held-out site has no plan")
    cfg = E.CFG
    site = RH.site_for_body(plan, cfg)
    kit = [s for s in a.sensors.split(",") if s]
    train.KIT = kit
    seeds = list(range(a.seed, a.seed + a.seeds))
    loop = _score(E.policy_loop, site, kit, cfg, a.rovers, seeds)
    curve = []
    base = train.Net(nf=nf)
    base.load_state_dict(sd)
    base.eval()
    for n in budgets:
        net = train.Net(nf=nf)
        net.load_state_dict(base.state_dict())
        if n:
            train.adapt(net, site, n, a.seed + 17, a.rovers, "mics" in kit)
        point = _score(train.act(net, greedy=True, seed=13), site, kit, cfg, a.rovers, seeds)
        point["episodes"] = n
        curve.append(point)
        print("[competence] %d episodes detect %s" % (n, point["detect_rate"]), flush=True)
    hours = None
    horizon_h = float(cfg["horizon_s"]) / 3600.0
    loop_rate = loop.get("detect_rate")
    for point in curve:
        lo = (point.get("ci95_clopper") or [None])[0]
        if PG.competence_hours(lo, loop_rate) == 0.0:
            hours = round(point["episodes"] * horizon_h, 1)
            break
    os.makedirs(a.out, exist_ok=True)
    body = {"label": "SIM", "budgets": budgets, "seeds": a.seeds, "loop": loop, "curve": curve,
            "competence_hours": hours, "horizon_h": horizon_h,
            "note": "Copies only. policy.pt is the checkpoint from before these updates. competence_hours is sim hours of fine-tuning until the interval clears the loop on the same seeds. Null means this curve did not clear it."}
    with open(os.path.join(a.out, "competence.json"), "w", encoding="utf-8") as handle:
        json.dump(body, handle)
    _chart(os.path.join(a.out, "competence.svg"), curve, loop_rate)
    print(json.dumps({"competence_hours": hours, "points": len(curve)}))


if __name__ == "__main__":
    main()
