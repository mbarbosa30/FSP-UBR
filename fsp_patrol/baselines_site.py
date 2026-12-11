"""Four arms, same world, no learned weights.

see: the loop, own cameras, no microphones.
no_audio: the site menu, no microphones.
one: one parked ear. A single bearing is not a position, so the fixed camera stays put.
hand: parked ears, a crossed fix or a time-difference fix, then the fixed camera slews.

The score is eyes within 30 seconds of the target appearing. A miss stays in the denominator.
Unmatched team pages are counted on every night, separately from sensor false alarms. SIM only.
"""
import os

import env as E
import patrol_gates as PG
import scenarios as SC

ARMS = ("see", "no_audio", "one", "hand")
FAMILIES = ("drone_watch", "fence_walker", "noise_only")


def run_one(arm, family, seed):
    """Every arm has three rovers. The single-ear arm hears with one of them."""
    os.environ.update(FSP_SITEBRAIN="1", RESIDUAL="0")
    listen = arm in ("one", "hand")
    kit = ["camera"] if arm == "see" else ["camera", "radar", "lidar"] + (["mics"] if listen else [])
    env = SC.build(family, seed, 3, kit, audio={"listen": listen}, parked=True)
    if arm == "one":
        env.ear_rovers = {0}
    policy = E.shielded(E.policy_loop)
    summary = E.run(env, policy)[1]
    eyes = list(env.stats["scored_eyes"])
    return {
        "eyes30": PG.eyes_within_share(eyes, 30) if eyes else None,
        "eyes": eyes,
        "team_alerts_per_h": summary.get("team_alerts_per_h"),
        "false_cues_per_h": summary.get("false_cues_per_h"),
        "false_alerts_per_h": summary.get("false_alerts_per_h"),
        "false_pages": summary["false_pages"],
        "hours": float(env.t)/3600,
        "posts": len(getattr(env, "posts", []) or []),
    }


def suite(seeds, families=FAMILIES):
    seeds = tuple(seeds)
    rows = []
    for family in families:
        for arm in ARMS:
            eyes_hits, eyes_n, alerts, cues = 0, 0, [], []
            false_pages, hours = 0, 0.
            for seed in seeds:
                row = run_one(arm, family, seed)
                false_pages += row["false_pages"]
                hours += row["hours"]
                if row["eyes30"] is not None:
                    eyes_n += 1
                    eyes_hits += row["eyes30"]
                if row["team_alerts_per_h"] is not None:
                    alerts.append(row["team_alerts_per_h"])
                if row["false_cues_per_h"] is not None:
                    cues.append(row["false_cues_per_h"])
            share = (eyes_hits / eyes_n) if eyes_n else None
            rows.append({
                "family": family, "arm": arm, "n": len(seeds),
                "eyes30": None if share is None else round(share, 3),
                "eyes_ci": SC.wilson(int(round(eyes_hits)), eyes_n) if eyes_n else None,
                "team_alerts_per_h": None if not alerts else round(sum(alerts) / len(alerts), 3),
                "false_pages_per_h": round(false_pages / hours, 3) if hours else None,
                "false_cues_per_h": None if not cues else round(sum(cues) / len(cues), 3),
            })
    return rows


if __name__ == "__main__":
    import sys
    n = int(sys.argv[1]) if len(sys.argv) > 1 else 100
    base = int(sys.argv[2]) if len(sys.argv) > 2 else 300
    rows = suite(range(base, base + n))
    print("SIM site baselines, seeds %d-%d" % (base, base + n - 1))
    for row in rows:
        print("%s %s n=%d eyes30=%s ci=%s team_alerts/h=%s false_pages/h=%s false_cues/h=%s" % (
            row["family"], row["arm"], row["n"], row["eyes30"], row["eyes_ci"], row["team_alerts_per_h"],
            row["false_pages_per_h"], row["false_cues_per_h"]))
