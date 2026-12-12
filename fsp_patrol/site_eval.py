"""Matched SIM controls for the site trainer. CLI only evaluates development seeds."""
import argparse
import json
import os
from collections import Counter

import env as E
import scenarios as SC
import site_metrics
from site_runtime import scheduler

BENCHMARK = "site-v18"
FAMILIES = ("drone_watch", "fence_walker", "comms_stress", "subghz", "two_at_once", "noise_only")
CONTROLS = ("hand", "scheduler", "silent", "always_page", "invalid_fix", "see", "no_audio", "one")
VAL_SEEDS = range(400, 500)


def silent(f):
    return "slew" if f[2] and f[5] else "listen"


def episode(seed, family, arm, policy=None, replay=False):
    if not E.sitebrain_enabled() or family not in FAMILIES:
        raise ValueError("site benchmark requires FSP_SITEBRAIN=1 and a supported family")
    if arm == "learned":
        if policy is None:
            raise ValueError("no response policy")
    elif arm not in CONTROLS or policy is not None:
        raise ValueError("invalid control")
    # Keep placement, duty cycle and camera model fixed even for microphone ablations.
    kit = ["camera"] if arm == "see" else ["camera", "radar", "lidar"]
    listen = arm not in ("see", "no_audio")
    if listen:
        kit.append("mics")
    env = SC.build(family, seed, 3, kit, audio={"listen": listen}, parked=True)
    if arm == "one":
        env.ear_rovers = {0}
    env.invalidate_fix = arm == "invalid_fix"
    env.response_policy = {"scheduler": scheduler, "silent": silent, "invalid_fix": silent,
                           "always_page": lambda f: "alert", "learned": policy}.get(arm)
    st = E.run(env, E.shielded(E.policy_loop))[1]
    rt = env.site_runtime
    row = dict(seed=int(seed), family=family, eyes=list(env.stats["scored_eyes"]),
               pages=st["matched_pages_s"], false_pages=st["false_pages"], busy=st["alerts_busy"],
               hours=float(env.t)/3600, cost=st["response_cost"], decisions=st["decisions"],
               agree_hand=st["agree_hand"], actions=dict(rt.actions), pages_sent=st["team_alerts"],
               fixed_eyes=rt.fixed_eyes, stale_share=st["stale_share"], wh=st["wh"],
               stranded=st["stranded"], attempted_bytes=env.stats.get("attempt_bytes", 0))
    if replay:
        start = min((x["t"] for x in rt.ledger if x["ev"] == "onset"), default=0.)
        # The ledger may carry slew diagnostics. The public replay keeps the original fields.
        keep = {"t", "ev", "case", "action", "link", "cost"}
        row["events"] = []
        for event in sorted(rt.ledger, key=lambda x: x["t"]):
            if not (start - 5 <= event["t"] <= start + 120):
                continue
            shown = {k: event[k] for k in event if k in keep}
            shown["t"] = round(event["t"] - start, 3)
            row["events"].append(shown)
    return row, rt.rewards


def report(rows):
    metrics = site_metrics.summarize(rows)
    if metrics.get("error"):
        raise ValueError(metrics["error"])
    actions = Counter()
    for row in rows:
        actions.update(row["actions"])
    metrics.update(actions=dict(actions), pages_sent=sum(r["pages_sent"] for r in rows),
                   fixed_eyes=sum(r["fixed_eyes"] for r in rows),
                   stranded=sum(r["stranded"] for r in rows),
                   attempted_bytes=sum(r["attempted_bytes"] for r in rows))
    if metrics["stranded"]:
        metrics["qualified"] = False
    return metrics


def panel(arm, seeds, policy=None):
    rows = [episode(seed, family, arm, policy)[0] for seed in seeds for family in FAMILIES]
    return report(rows), rows


def replay_pair(seed):
    arms = []
    for key, name in (("hand", "Written rule"), ("silent", "Listen / slew")):
        row, _ = episode(seed, "two_at_once", key, replay=True)
        for field in ("eyes", "pages"):
            row[field] = [round(x, 3) if x is not None else None for x in row[field]]
        arms.append(dict(name=name, **{k: row[k] for k in ("events", "eyes", "pages", "false_pages", "cost")}))
    return dict(label="SIM", benchmark=BENCHMARK, family="two_at_once", seed=seed, arms=arms)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--arm", choices=CONTROLS+("all",), default="all")
    parser.add_argument("--replay", type=int, choices=VAL_SEEDS)
    parser.add_argument("--export-replay", action="store_true", help="Generate site-replay.json for the static SIM page")
    parser.add_argument("--sites", type=int, default=len(VAL_SEEDS))
    a = parser.parse_args()
    os.environ.update(FSP_SITEBRAIN="1", RESIDUAL="0")
    if a.replay is not None:
        data = json.dumps(replay_pair(a.replay), allow_nan=False)
        if a.export_replay:
            with open("site-replay.json", "w") as out:
                out.write(data + "\n")
        else:
            print(data)
        return
    if not 1 <= a.sites <= len(VAL_SEEDS):
        parser.error("development panel must have 1–100 sites")
    for arm in CONTROLS if a.arm == "all" else [a.arm]:
        result, _ = panel(arm, VAL_SEEDS[:a.sites])
        if arm in ("invalid_fix", "silent", "always_page") and result["qualified"]:
            raise RuntimeError("negative control passed qualification")
        if arm == "invalid_fix" and result["fixed_eyes"]:
            raise RuntimeError("out-of-map estimate credited a fixed camera")
        print(json.dumps(dict(label="SIM", benchmark=BENCHMARK, arm=arm, **result), allow_nan=False), flush=True)


if __name__ == "__main__":
    main()
