"""Read-only v21 scorer. Emit only aggregate SIM data on stdout.

    python -B fsp_patrol/overlap.py /path/to/wide/run

Existing 'both' measures observations, not delivery. Each member of a pair
must separately meet its own two deadlines. Never read a partial checkpoint.
"""
import argparse
import hashlib
import json
import math
from pathlib import Path
import random

if __package__:
    from . import site_metrics
else:
    import site_metrics


def read(path):
    return json.loads(path.read_text())


def bound(root, path, receipt):
    if path not in receipt or (root/path).is_symlink():
        raise ValueError("unbound evaluation file")
    data = (root/path).read_bytes()
    if hashlib.sha256(data).hexdigest() != receipt[path]:
        raise ValueError("evaluation bytes changed")
    return json.loads(data)


def interval(deltas):
    """Paired percentage-point differences; one sample per whole site."""
    rng = random.Random(22)
    n = len(deltas)
    draws = sorted(100*sum(rng.choices(deltas,k=n))/n for _ in range(2000))
    return {"pp":100*sum(deltas)/n, "ci95_pp":[draws[50],draws[-51]],
            "wins":sum(v>0 for v in deltas), "losses":sum(v<0 for v in deltas)}


def index(rows):
    sites = site_metrics._by_site(rows)
    if not site_metrics._complete(sites):
        raise ValueError("incomplete family panel")
    for row in rows:
        if not row.get("world") or not row.get("profile") or not row.get("fleet"):
            raise ValueError("missing world or hardware identity")
        if any(p is not None and (e is None or p<e) for e,p in zip(row["eyes"],row["pages"])):
            raise ValueError("unmatched delivery in matched latency field")
    return sites


def delivered(row):
    return tuple(e is not None and 0 <= e <= 30 and p is not None and e <= p <= 60
                 for e,p in zip(row["eyes"],row["pages"]))


def summarize(sites):
    rows = [s["two_at_once"] for s in sites.values()]
    counts = [sum(delivered(r)) for r in rows]
    hours = math.fsum(r["hours"] for r in rows)
    return dict(sites=len(rows), required_jobs=2*len(rows), timely_jobs=sum(counts),
                both_seen=sum(all(t is not None and t<=30 for t in r["eyes"]) for r in rows),
                both_delivered=counts.count(2), one_delivered=counts.count(1),
                neither_delivered=counts.count(0), unmatched_pages=sum(r["false_pages"] for r in rows),
                unmatched_per_h=sum(r["false_pages"] for r in rows)/hours,
                all_timely_jobs=sum(sum(delivered(r)) for s in sites.values() for r in s.values()))


def compare(a,b):
    if a.keys() != b.keys():
        raise ValueError("different site panels")
    pairs, jobs = [], []
    for seed in sorted(a):
        for family, left in a[seed].items():
            right = b[seed][family]
            if any(left.get(k)!=right.get(k) for k in ("world","fleet","profile","minutes")):
                raise ValueError("unpaired conditions")
        candidate = delivered(a[seed]["two_at_once"])
        control = delivered(b[seed]["two_at_once"])
        pairs.append(int(all(candidate))-int(all(control)))
        jobs.append((sum(candidate)-sum(control))/2)
    return dict(both_delivered=interval(pairs), timely_job_share=interval(jobs))


def score_run(root):
    recipe = read(root/"recipe.json")
    if (recipe.get("recipe"),recipe.get("profile"),recipe.get("scope"),recipe.get("release")) != (
            "fsp-wide-v21","wide","development",False):
        raise ValueError("expected a v21 SIM development campaign")
    receipt = read(root/"receipts/controls.json")
    canonical = json.dumps(recipe, sort_keys=True, separators=(",",":"),allow_nan=False).encode()
    if receipt["recipe"] != hashlib.sha256(canonical).hexdigest():
        raise ValueError("wrong campaign receipt")
    files = receipt["outputs"]
    meta = bound(root,"controls/controls.json",files)
    if (meta["benchmark"],meta["scope"],meta["label"],meta["release"]) != ("site-v21","development","SIM",False):
        raise ValueError("not a public synthetic control panel")
    panels = {k:index(bound(root,"controls/"+k+".json",files)) for k in ("scheduler","hand","no_audio")}
    reference = panels["scheduler"]
    if set(reference) != set(range(2400,2500)):
        raise ValueError("unexpected development seeds")
    report = dict(benchmark="site-v21",label="SIM",release=False,scope="development",
                  controls={k:summarize(p) for k,p in panels.items()},
                  scheduler_vs_no_audio=compare(reference,panels["no_audio"]),
                  scheduler_vs_hand=compare(reference,panels["hand"]), learned=None)
    # Until the full campaign runner certifies the joint study, a matched
    # controls result is valid but no claim about learned hearing is possible.
    if not (root/"receipts/verify-shift.json").is_file():
        return report
    verify = read(root/"receipts/verify-shift.json")
    if verify["recipe"] != receipt["recipe"]:
        raise ValueError("different joint study recipe")
    files = bound(root,"shift/receipt.json",verify["outputs"])["sha256"]
    shift = root/"shift"
    config = bound(shift,"recipe.json",files)
    result = bound(shift,"results.json",files)
    if (config["benchmark"]!="site-v21" or config["seeds"]!=[0,1,2] or not config["crossed"]
            or result["completed_seeds"]!=3 or result["release"] is not False
            or result["recipe_sha256"]!=files["recipe.json"] or result["scope"]!="development"):
        raise ValueError("incomplete joint study")
    if bound(shift,"scheduler.json",files) != bound(root,"controls/scheduler.json",receipt["outputs"]):
        raise ValueError("scheduler did not reproduce")
    report["learned"] = []
    for seed in config["seeds"]:
        prefix = f"seed-{seed}/"
        joint = index(bound(shift,prefix+f"validation-{config['iters']-1}.json",files))
        baselines = {"scheduler":reference}
        for name in ("motion-only","site-only","muted","no-memory"):
            baselines[name] = index(bound(shift,prefix+name+".json",files))
        report["learned"].append(dict(seed=seed, joint=summarize(joint),
            controls={k:summarize(b) for k,b in baselines.items()},
            deltas={k:compare(joint,b) for k,b in baselines.items()}))
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root",type=Path)
    print(json.dumps(score_run(parser.parse_args().root),allow_nan=False,sort_keys=True))
