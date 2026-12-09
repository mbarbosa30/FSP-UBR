"""Paired factorial simulation of patrol hardware, robot capacity, site and policy."""

import argparse
from concurrent.futures import ProcessPoolExecutor, as_completed
import hashlib
import itertools
import json
import os
from pathlib import Path

import env
import specs
import zoo


PLATFORMS = {"now": "FSP reference", "go2": "Unitree Go2 Pro", "beast_ros2": "UGV Beast PT + lidar"}
KITS = {"camera": "Camera only", "configured": "Configured sensor kit"}
TERRAINS = {0: "Original ground", 2: "Very rough"}
FLEETS = (1, 3)
GRIDS = (48, 72)
STRATEGIES = ("rule", "reactive", "sectors")
SCHEMA = "fsp.patrol-crossed/2"
DEFAULT_SITES = 40
ZOO_METRICS = (
    "detect_rate", "coverage", "wh_per_detection", "detections_per_rover_h",
    "fleet_false_alerts_per_h", "stuck_per_6h", "stranded_per_6h", "fresh_m_per_wh",
)
# confirmed_rate: share of intruders a second sensor or the camera confirmed. false_confirmed_per_h: false alerts that
# survived confirmation and reached an operator. fleet_false_alerts_per_h stays in the file but is the RAW per-sensor
# alarm rate before any confirmation or fusion: show it as "raw sensor false alarms".
METRICS = ZOO_METRICS + ("confirmed_rate", "false_confirmed_per_h")
LABELS = {"fleet_false_alerts_per_h": "raw sensor false alarms per fleet-hour (before confirmation)"}


def confirmed_metrics(rows):
    """Pooled over the cell's sites: confirmed share of intruders, and operator-confirmed false alerts per fleet-hour."""
    n = sum(x["intruders"] for x in rows)
    confirmed = sum(round((x["confirmed_rate"] or 0.0) * x["intruders"]) for x in rows)
    hours = sum(x["hours"] for x in rows)
    return {
        "confirmed_rate": round(confirmed / n, 3) if n else None,
        "false_confirmed_per_h": round(sum(x["false_confirmed"] for x in rows) / hours, 3) if hours else None,
    }


def feasibility(config, rows, rovers):
    """Best-case lap time of the fence: lap_s = fence_m / v / rovers, with v the patrol speed on the best surface
    (asphalt) times the share of time the rover can drive while it also has to charge (charge duty = C / (C + P),
    C the charger watts, P the driving plus standing watts). It ignores detours, slopes, turns and sensor power, so
    it is a lower bound: a cell whose lap already exceeds max_stale_s cannot hold the fence at that site."""
    v_cap = config.get("v_cap") or float("inf")
    v, drive_w, _ = config["surfaces"]["asphalt"]
    v = min(v, v_cap)
    power = drive_w + config["idle_w"]
    move_share = config["charge_w"] / (config["charge_w"] + power)
    laps = [x["fence_m"] / (v * move_share) / rovers for x in rows]
    laps.sort()
    median = laps[len(laps) // 2] if len(laps) % 2 else (laps[len(laps) // 2 - 1] + laps[len(laps) // 2]) / 2
    stale = config["max_stale_s"]
    bad = sum(1 for x in laps if x > stale)
    return {
        "lap_s_median": round(median), "max_stale_s": stale, "speed_m_s": round(v, 3), "move_share": round(move_share, 3),
        "infeasible_sites": bad, "sites": len(laps), "infeasible": median > stale,
        "note": "cannot hold the fence at this site" if median > stale else "lap fits the freshness limit (lower bound, not a result)",
    }


class MatchedShift(env.Patrol):
    def _advance(self, t_new):
        # A long final action must not add events from beyond the evaluation window.
        super()._advance(min(t_new, self.c["horizon_s"]))


def run_episode(job):
    platform, kit, grid, terrain, rovers, strategy, seed = job
    config, platform_kit, _, _ = specs.build({"platform": platform}, {})
    config["grid"] = grid
    site = env.Site(seed, cfg=config, layout="v2", terrain=terrain)
    patrol = MatchedShift(site, rovers, seed=seed * 10, cfg=config,
                          sensors=["camera"] if kit == "camera" else platform_kit)
    env.run(patrol, zoo.policy_for(strategy))
    # If all robots strand, subsequent events still count as missed and coverage ages.
    while patrol.t < config["horizon_s"]:
        patrol._advance(patrol.t + 60)
    return job, patrol.summary()


def summarize(results, sites):
    by_cell = {}
    arrivals = {}
    for (platform, kit, grid, terrain, rovers, strategy, seed), stats in results:
        # Within each site/terrain stratum, policy and hardware see the same arrivals.
        pair = (grid, terrain, seed)
        expected = arrivals.setdefault(pair, stats["intruders"])
        if stats["intruders"] != expected:
            raise ValueError(f"unmatched arrival count in stratum {pair}")
        cell = (platform, kit, grid, terrain, rovers, strategy)
        group = by_cell.setdefault(cell, {})
        if seed in group:
            raise ValueError(f"duplicate episode for {cell}, seed {seed}")
        group[seed] = stats

    cells = []
    for cell, group in sorted(by_cell.items()):
        if set(group) != set(sites):
            continue
        platform, kit, grid, terrain, rovers, strategy = cell
        baseline = by_cell.get((*cell[:-1], "rule"), {})
        rows = [group[s] for s in sites]
        score = zoo.score(rows)
        config = specs.build({"platform": platform}, {})[0]
        paired = zoo.paired_diff(rows, [baseline[s] for s in sites]) if set(baseline) == set(sites) else None
        cells.append({
            "platform": platform, "kit": kit, "grid": grid, "terrain": terrain,
            "rovers": rovers, "strategy": strategy,
            "detection_events": sum(x["detected"] for x in rows), "events": score["intruders"],
            "by_site": [[x["detected"], x["intruders"]] for x in rows],
            "metrics": {**{k: score[k] for k in ZOO_METRICS}, **confirmed_metrics(rows)},
            "feasibility": feasibility(config, rows, rovers),
            "vs_rule": {"mean": paired["mean"], "ci95": paired["ci95"], "sites": paired["sites"]} if paired else None,
        })
    return cells


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--sites", type=int, default=DEFAULT_SITES)
    parser.add_argument("--workers", type=int, default=min(8, os.cpu_count() or 1))
    args = parser.parse_args()
    if args.sites < 2 or args.workers < 1:
        parser.error("requires at least two site seeds and one worker")
    if os.environ.get("FSP_FIELD_SIM"):
        parser.error("unset FSP_FIELD_SIM to reproduce the public simulation profiles")

    sites = list(range(12100, 12100 + args.sites))
    cells = list(itertools.product(PLATFORMS, KITS, GRIDS, TERRAINS, FLEETS, STRATEGIES))
    jobs = [(*cell, seed) for cell in cells for seed in sites]
    source = {
        p.name: hashlib.sha256(p.read_bytes()).hexdigest()
        for p in (Path(__file__), Path(env.__file__), Path(specs.__file__), Path(zoo.__file__))
    }

    results = []
    args.out.parent.mkdir(parents=True, exist_ok=True)

    def save():
        report = {
            "schema": SCHEMA, "label": "SIM", "version": 2,
            "planned_cells": len(cells), "completed_episodes": len(results), "planned_episodes": len(jobs),
            "site_seeds": sites, "cell_m": env.CFG["cell_m"], "source_sha256": source,
            "axes": {
                "platform": PLATFORMS, "kit": KITS, "terrain": TERRAINS, "grid": GRIDS,
                "rovers": FLEETS, "strategy": {k: zoo.TITLES[k] for k in STRATEGIES},
            },
            "metric_labels": LABELS,
            "assumed_specs": {k: specs.assumed_for(k) for k in PLATFORMS},
            "feasibility_rule": "lap_s = fence_m / (asphalt speed x charge duty) / rovers; infeasible when the median lap exceeds max_stale_s",
            "configured_kits": {k: specs.build({"platform": k}, {})[1] for k in PLATFORMS},
            "cells": summarize(results, sites),
        }
        temporary = args.out.with_suffix(args.out.suffix + ".tmp")
        temporary.write_text(json.dumps(report, separators=(",", ":"), allow_nan=False) + "\n")
        temporary.replace(args.out)

    save()
    with ProcessPoolExecutor(max_workers=args.workers) as executor:
        pending = [executor.submit(run_episode, job) for job in jobs]
        for future in as_completed(pending):
            results.append(future.result())
            if len(results) % 72 == 0:
                save()
                print(f"{len(results)}/{len(jobs)} episodes recorded", flush=True)
    save()
    print(f"Completed {len(cells)} matched configurations. Results: {args.out}")


if __name__ == "__main__":
    main()
