"""Race a finished policy against the loop on a site twin. No training.

Writes aggregate rates only. The twin stays where it is.
"""
import argparse
import json
import os

import torch

import train
import twin as TW


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--site", required=True)
    ap.add_argument("--policy", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--seeds", type=int, default=12)
    ap.add_argument("--rovers", default="3")
    ap.add_argument("--kit", default="camera,radar,lidar,mics")
    a = ap.parse_args()
    loaded = TW.load(a.site)
    if not loaded:
        raise SystemExit("site twin did not load")
    site, _n, _kit = loaded
    kit = [s for s in a.kit.split(",") if s]
    net = train.Net()
    net.load_state_dict(torch.load(a.policy, map_location="cpu"))
    net.eval()
    pol = train.act(net, greedy=False, seed=13)
    pols = {"learned": pol, "ubr_loop": train.E.shielded(train.E.policy_loop)}
    rovers = tuple(int(x) for x in a.rovers.split(",") if x.strip())
    race = TW.race(pols, site, kit, rovers=rovers, seeds=a.seeds)
    os.makedirs(a.out, exist_ok=True)
    body = {"label": "SIM", "paired_seeds": True, "policies": list(pols), "kit": kit,
            "rovers": list(rovers), "seeds": a.seeds, "race": race, "verdict": TW.verdict(race)}
    with open(os.path.join(a.out, "race.json"), "w") as f:
        json.dump(body, f, indent=1)
    print(json.dumps({p: {n: v["detect_rate"] for n, v in race[p].items()} for p in race}))


if __name__ == "__main__":
    main()
