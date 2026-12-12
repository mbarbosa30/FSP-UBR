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
import env as E
from shift_world import FAMILIES, configure


LOUDS = ("quiet", "normal", "loud")
LAYOUTS = ("robots", "posts_mics")
# Written before the run. A higher point estimate with overlapping intervals is not a pass.
# A located-share pass that raises false pages per hour or lowers the quiet-window share is not a pass.
# One training seed is not a call. v21 qualified none of three.


def clopper_pearson(k, n, alpha=0.05):
    """95% Clopper-Pearson interval for k successes in n trials."""
    from scipy.stats import beta
    k, n = int(k), int(n)
    if n <= 0 or k < 0 or k > n:
        return None, None
    lower = 0.0 if k == 0 else float(beta.ppf(alpha / 2, k, n - k + 1))
    upper = 1.0 if k == n else float(beta.ppf(1 - alpha / 2, k + 1, n - k))
    return lower, upper


def separated(k0, n0, k1, n1):
    """True when the higher rate's interval sits entirely above the lower rate's."""
    a = clopper_pearson(k0, n0)
    b = clopper_pearson(k1, n1)
    if None in a or None in b:
        return False
    if k1 / n1 > k0 / n0:
        return a[1] < b[0]
    if k0 / n0 > k1 / n1:
        return b[1] < a[0]
    return False


def hits_to_separate(k0, n, k_max=None):
    """Smallest hit count on the same n whose interval clears k0. None if n cannot show it."""
    if n <= 0:
        return None
    for k in range(int(k0) + 1, int(n if k_max is None else k_max) + 1):
        if separated(k0, n, k, n):
            return k
    return None


def _job(payload):
    seed, family, minutes, layout, shift = payload
    row = episode(int(seed), family, "scheduler", int(minutes), post_mics=(layout == "posts_mics"),
                  source_shift_db=float(shift))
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


def _located_total(located_by):
    return sum(int(v) for v in located_by.values())


def _layout(name, rows):
    located_by = _sum_maps(rows, "located_by")
    arrivals_by = _sum_maps(rows, "arrivals_by")
    ears = _sum_maps(rows, "ears_at_event")
    overlap = defaultdict(float)
    n = 0
    hours = sum(float(r.get("hours") or 0) for r in rows)
    false_pages = sum(int(r.get("false_pages") or 0) for r in rows)
    def _rate(group):
        h = sum(float(r.get("hours") or 0) for r in group)
        return (sum(int(r.get("false_pages") or 0) for r in group) / h) if h else None
    empty = [r for r in rows if r.get("family") == "noise_only"]
    active = [r for r in rows if r.get("family") != "noise_only"]
    quiet_rows = [r for r in rows if r.get("family") == "noise_only"]
    quiet_hits = sum(1 for r in quiet_rows if int(r.get("false_pages") or 0) == 0)
    for row in rows:
        got = row.get("fence_overlap_ge2") or {}
        if any(got.get(k) is not None for k in LOUDS):
            n += 1
            for k in LOUDS:
                if got.get(k) is not None:
                    overlap[k] += float(got[k])
    arrivals = sum(int(arrivals_by.get(k, 0)) for k in LOUDS)
    located = _located_total(located_by)
    lo, hi = clopper_pearson(located, arrivals)
    return {"status": "PROPOSED" if name == "posts_mics" else "as_now",
            "episodes": len(rows),
            "post_mics": {"min": min(int(r["post_mics"]) for r in rows),
                          "max": max(int(r["post_mics"]) for r in rows)} if rows else {"min": 0, "max": 0},
            "arrivals": arrivals,
            "located": located,
            "located_interval": {"low": lo, "high": hi},
            "arrivals_by": {k: int(arrivals_by.get(k, 0)) for k in LOUDS},
            "located_by_method_and_loudness": _table(located_by, arrivals_by),
            "ears_at_event": {k: int(ears.get(k, 0)) for k in ("0", "1", "2plus")},
            "false_per_h": (false_pages / hours) if hours else None,
            "false_per_h_empty": _rate(empty),
            "false_per_h_active": _rate(active),
            "quiet": (quiet_hits / len(quiet_rows)) if quiet_rows else None,
            "fence_overlap_ge2": {k: (overlap[k] / n) if n else None for k in LOUDS}}


def _verdict(layouts):
    robots, posts = layouts["robots"], layouts["posts_mics"]
    located = separated(robots["located"], robots["arrivals"], posts["located"], posts["arrivals"]) and posts["located"] / posts["arrivals"] > robots["located"] / robots["arrivals"] if robots["arrivals"] and posts["arrivals"] else False
    false_ok = posts["false_per_h"] is not None and robots["false_per_h"] is not None and posts["false_per_h"] <= robots["false_per_h"]
    quiet_ok = posts["quiet"] is not None and robots["quiet"] is not None and posts["quiet"] >= robots["quiet"]
    need = hits_to_separate(robots["located"], posts["arrivals"]) if posts["arrivals"] else None
    return {"pass": bool(located and false_ok and quiet_ok),
            "located_separated": bool(located),
            "false_per_h_not_worse": bool(false_ok),
            "quiet_not_worse": bool(quiet_ok),
            "posts_hits_needed_to_separate": need,
            "rule": "Post ears matter only when their located share is higher, the 95% Clopper-Pearson intervals do not overlap, false pages per hour do not rise, and the quiet-window share does not fall. Three training seeds are required before calling an arm. One seed is not a result."}


def report(rows, sites, minutes):
    grouped = defaultdict(list)
    worlds = defaultdict(dict)
    for layout, row in rows:
        grouped[layout].append(row)
        worlds[(int(row["seed"]), row["family"])][layout] = row["world"]
    same = all(set(v.values()) == {v.get("robots")} and v.get("posts_mics") == v.get("robots")
               for v in worlds.values()) and len(worlds) == sites * len(FAMILIES)
    layouts = {name: _layout(name, grouped[name]) for name in LAYOUTS}
    return {"label": "SIM", "benchmark": "ear-layout", "scope": "development", "release": False,
            "sites": sites, "minutes": minutes, "families": list(FAMILIES), "same_worlds": bool(same),
            "source_levels": "ASSUMED",
            "source_shift_6db": E.band_sensitivity(6.0),
            "clock_limit_m": round(343.0 * 0.020, 1),
            "training_seeds_required": 3,
            "note": "Quiet and loud sources sit 12 dB either side of normal. A single-array band assumes a normal source, so a loud sound far away can be placed about four times too near. Crossings and bands are counted apart, and each is split by the true loudness. The shared clock groups events in 20 ms, about 7 m of sound travel: fine for a crossing, not a time-difference fix across posts.",
            "layouts": layouts,
            "verdict": _verdict(layouts)}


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
    shifts = {}
    body = None
    with workers(args.workers) as pool:
        for shift in (0.0, -6.0, 6.0):
            jobs = [(seed, family, args.minutes, layout, shift)
                    for layout in LAYOUTS for seed in DEV[:args.sites] for family in FAMILIES]
            done = list(pool.map(_job, jobs, chunksize=1))
            report_body = report(done, args.sites, args.minutes)
            if shift == 0.0 and not report_body["same_worlds"]:
                raise RuntimeError("the two layouts did not share worlds")
            key = "%+d" % int(shift)
            shifts[key] = {"pass": report_body["verdict"]["pass"],
                           "robots": report_body["layouts"]["robots"]["located"],
                           "posts_mics": report_body["layouts"]["posts_mics"]["located"]}
            if shift == 0.0:
                body = report_body
    body["source_shift_runs"] = shifts
    body["source_shift_verdict_flip"] = len({v["pass"] for v in shifts.values()}) > 1
    path = args.out / "ear-layout.json"
    path.write_text(json.dumps(body, indent=2, sort_keys=True) + "\n")
    print(path)


if __name__ == "__main__":
    main()
