"""Same worlds, two ear layouts. Posts with microphones are PROPOSED, not a fielded design.

Robot ears stay on their own random stream. The proposed arm only adds fixed arrays
at posts the world already installed. Located alerts are split by fix method and by
the true loudness, because a band assumes a normal source and a loud sound far away
can look like a normal one nearby.
"""
import argparse
import json
import os
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

os.environ.setdefault("FSP_SHIFT_VERSION", "21")

from shift_eval import DEV, episode, workers
from shift_world import FAMILIES, configure


LOUDS = ("quiet", "normal", "loud")
LAYOUTS = ("robots", "posts_mics")


def _job(payload):
    seed, family, minutes, layout = payload
    row = episode(int(seed), family, "scheduler", int(minutes), post_mics=(layout == "posts_mics"))
    return layout, row


def _sum_maps(rows, key):
    total = defaultdict(int)
    for row in rows:
        for name, count in (row.get(key) or {}).items():
            if isinstance(count, dict):
                continue
            total[name] += int(count)
    return dict(total)


def _table(located_by, arrivals_by):
    out = {}
    for method in ("crossing", "band"):
        out[method] = {}
        for loud in LOUDS:
            arrivals = int(arrivals_by.get(loud, 0))
            located = int(located_by.get(method + "|" + loud, 0))
            out[method][loud] = {"located": located, "arrivals": arrivals,
                                 "share": (located / arrivals) if arrivals else None}
    return out


def _layout(name, rows):
    located_by = _sum_maps(rows, "located_by")
    arrivals_by = _sum_maps(rows, "arrivals_by")
    ears = _sum_maps(rows, "ears_at_event")
    overlap = defaultdict(float)
    n = 0
    for row in rows:
        got = row.get("fence_overlap_ge2") or {}
        if any(got.get(k) is not None for k in LOUDS):
            n += 1
            for k in LOUDS:
                if got.get(k) is not None:
                    overlap[k] += float(got[k])
    return {"status": "PROPOSED" if name == "posts_mics" else "as_now",
            "episodes": len(rows),
            "post_mics": {"min": min(int(r["post_mics"]) for r in rows),
                          "max": max(int(r["post_mics"]) for r in rows)} if rows else {"min": 0, "max": 0},
            "arrivals_by": {k: int(arrivals_by.get(k, 0)) for k in LOUDS},
            "located_by_method_and_loudness": _table(located_by, arrivals_by),
            "ears_at_event": {k: int(ears.get(k, 0)) for k in ("0", "1", "2plus")},
            "fence_overlap_ge2": {k: (overlap[k] / n) if n else None for k in LOUDS}}


def report(rows, sites, minutes):
    grouped = defaultdict(list)
    worlds = defaultdict(dict)
    for layout, row in rows:
        grouped[layout].append(row)
        worlds[(int(row["seed"]), row["family"])][layout] = row["world"]
    same = all(set(v) == {v["robots"]} and "posts_mics" in v and v["posts_mics"] == v["robots"]
               for v in worlds.values()) and len(worlds) == sites * len(FAMILIES)
    return {"label": "SIM", "benchmark": "ear-layout", "scope": "development", "release": False,
            "sites": sites, "minutes": minutes, "families": list(FAMILIES), "same_worlds": bool(same),
            "source_levels": "ASSUMED",
            "note": "Quiet and loud sources sit 12 dB either side of normal. A single-array band assumes a normal source, so a loud sound far away can be placed about four times too near. Crossings and bands are counted apart, and each is split by the true loudness.",
            "layouts": {name: _layout(name, grouped[name]) for name in LAYOUTS}}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--sites", type=int, default=100)
    parser.add_argument("--minutes", type=int, default=60)
    parser.add_argument("--workers", type=int, default=4)
    args = parser.parse_args()
    if not 1 <= args.sites <= len(DEV):
        parser.error("development panel size must be 1–100")
    args.out.mkdir(parents=True, exist_ok=True)
    if any(args.out.iterdir()):
        parser.error("use a fresh output directory")
    configure()
    jobs = [(seed, family, args.minutes, layout)
            for layout in LAYOUTS for seed in DEV[:args.sites] for family in FAMILIES]
    with workers(args.workers) as pool:
        done = list(pool.map(_job, jobs, chunksize=1))
    body = report(done, args.sites, args.minutes)
    if not body["same_worlds"]:
        raise RuntimeError("the two layouts did not share worlds")
    path = args.out / "ear-layout.json"
    path.write_text(json.dumps(body, indent=2, sort_keys=True) + "\n")
    print(path)


if __name__ == "__main__":
    main()
