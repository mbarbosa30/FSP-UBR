"""Score the loop and the ground-station rule on this code.

The published v11 cards were scored with confirm and camera slew always on.
This file is the like-for-like rescore: the same two rules, the switches as
this process left them, procedural sites only. The v11 neural weights are a
different observation width and are not loaded.
"""
import argparse
import json
import os

import env as E


def _score(policy, kit, seeds, rovers):
    found = intr = 0
    for seed in seeds:
        site = E.Site(seed, layout="v2", terrain=seed % 3)
        summ = E.run(E.Patrol(site, rovers, seed=seed, sensors=kit), policy)[1]
        found += int(summ["detected"])
        intr += int(summ["intruders"])
    return {"detect_rate": round(found / intr, 3) if intr else None, "detected": found, "intruders": intr, "label": "SIM"}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True)
    ap.add_argument("--seeds", type=int, default=8)
    ap.add_argument("--seed", type=int, default=7300)
    ap.add_argument("--rovers", type=int, default=3)
    ap.add_argument("--sensors", default="camera,radar,lidar,mics")
    a = ap.parse_args()
    kit = [s for s in a.sensors.split(",") if s]
    seeds = list(range(a.seed, a.seed + a.seeds))
    loop = _score(E.policy_loop, kit, seeds, a.rovers)
    rule = _score(E.shielded(E.TEACHER or E.policy_target), kit, seeds, a.rovers)
    mixed = _score(E.shielded(E.policy_stackelberg), kit, seeds, a.rovers)
    os.makedirs(a.out, exist_ok=True)
    body = {"label": "SIM", "seeds": a.seeds, "loop": loop, "rule": rule, "stackelberg": mixed,
            "two_sensor_confirm": E.two_sensor_on(), "camera_slew": E.slew_on(),
            "note": "Loop, ground-station rule, and a mixed strategy over the loop, on this code. Procedural sites. The mixed strategy is not a solved equilibrium. The v11 neural checkpoint is not reloaded. Patrol episodes use detection probabilities, not the detector on frames."}
    with open(os.path.join(a.out, "baselines.json"), "w", encoding="utf-8") as handle:
        json.dump(body, handle)
    print(json.dumps({"loop": loop["detect_rate"], "rule": rule["detect_rate"],
                      "two_sensor": body["two_sensor_confirm"], "slew": body["camera_slew"]}))


if __name__ == "__main__":
    main()
