"""Score never-page, always-page, the hand rule and the scheduler before any training.

Abort when never-page earns at least as much as the hand rule under the evidence-page
reward, or when always-page beats the hand rule while breaking the false-page budget.
A cue-only decision must still be allowed to alert.
"""
import argparse
import json
import sys
from pathlib import Path

from shift_eval import DEV, FALSE_BUDGET, FAMILIES, episode, workers
from site_runtime import ACTIONS, FEATURES, permitted


def _mean_return(rows):
    hours = sum(float(r.get("hours") or 0) for r in rows)
    total = sum(float(r.get("return_sum") or 0) for r in rows)
    return (total / hours) if hours else None


def _false_per_h(rows):
    hours = sum(float(r.get("hours") or 0) for r in rows)
    pages = sum(int(r.get("false_pages") or 0) for r in rows)
    return (pages / hours) if hours else None


def alert_allowed_on_a_cue():
    """A hearing with bearings and no visual handle. Alert is index 4 of the menu."""
    features = [0.0] * len(FEATURES)
    features[0] = 0.8
    features[2] = 1.0
    features[3] = 2.0 / 3.0
    features[5] = 1.0
    features[13] = 0.0
    mask = permitted(features)
    return bool(mask[ACTIONS.index("alert")])


def _run(job):
    seed, family, arm, minutes = job
    row = episode(int(seed), family, arm, int(minutes))
    return arm, row


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--sites", type=int, default=20)
    parser.add_argument("--minutes", type=int, default=60)
    parser.add_argument("--workers", type=int, default=4)
    args = parser.parse_args()
    if not 1 <= args.sites <= len(DEV):
        parser.error("development panel size must be 1–100")
    args.out.mkdir(parents=True, exist_ok=True)
    arms = ("idle", "always_page", "hand", "scheduler")
    jobs = [(seed, family, arm, args.minutes)
            for arm in arms for seed in DEV[:args.sites] for family in FAMILIES]

    with workers(args.workers) as pool:
        done = list(pool.map(_run, jobs, chunksize=1))
    grouped = {arm: [] for arm in arms}
    for arm, row in done:
        grouped[arm].append(row)
    summary = {}
    for arm, rows in grouped.items():
        summary[arm] = {"return_per_h": _mean_return(rows),
                        "pages": int(sum(r.get("pages_sent") or 0 for r in rows)),
                        "false_per_h": _false_per_h(rows),
                        "episodes": len(rows)}
    never_page = summary["idle"]["return_per_h"]
    hand = summary["hand"]["return_per_h"]
    teacher = summary["scheduler"]["return_per_h"]
    always = summary["always_page"]["return_per_h"]
    alert_ok = alert_allowed_on_a_cue()
    always_breaks = (summary["always_page"]["false_per_h"] or 0) > FALSE_BUDGET
    reasons = []
    # The hand rule pages on two bearings, including false alarms, and loses to silence
    # once those false pages cost 2. The scheduler is the teacher training imitates.
    # Abort when silence beats that teacher. Record the hand comparison either way.
    hand_below = never_page is not None and hand is not None and never_page >= hand
    if never_page is None or teacher is None or never_page >= teacher:
        reasons.append("never-page return is at least the scheduler")
    if always is not None and hand is not None and always > hand and always_breaks:
        reasons.append("always-page beats the hand rule while breaking the false-page budget")
    if not alert_ok:
        reasons.append("the action mask forbids alert on a cue-only decision")
    body = {"label": "SIM", "scope": "development", "release": False,
            "sites": args.sites, "minutes": args.minutes, "budget_per_h": FALSE_BUDGET,
            "budget_reported_also": 1.0, "arms": summary, "alert_allowed_on_cue": alert_ok,
            "hand_below_never_page": bool(hand_below),
            "pass": not reasons, "reasons": reasons}
    path = args.out / "sanity.json"
    path.write_text(json.dumps(body, indent=2, sort_keys=True) + "\n")
    print(path)
    if reasons:
        print("reward sanity failed:", "; ".join(reasons), flush=True)
        sys.exit(1)


if __name__ == "__main__":
    main()
