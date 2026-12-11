"""Follow-up to transfer.py on fresh development sites, with separate A/B maps.

Store measured seconds/metre and Wh/metre instead of errors against A's
particular map. B learns how to interpret A's measurements using its own prior.
"""
import argparse
import json
from pathlib import Path

import numpy as np
import transfer as t


FRESH = range(205000, 205100)
DONORS = range(206000, 206100)
ARMS = ("fleet", "map_error", "physical", "wrong_site", "different_route")


def units(trip):
    metres = trip.x[:,1]*15.
    return np.column_stack((metres, metres*.01))  # 1 s/m and .01 Wh/m


def measurements(seed, source):
    snapshot, at = t.store(seed, source, units(source))
    return t.recall(seed, snapshot, at), at/3600


def features(b, baseline, data):
    idx = np.array([i for i,key in enumerate(b.keys) if key in data], dtype=int)
    source = np.asarray([data[b.keys[i]] for i in idx]).reshape(-1, 2)
    own = np.log(baseline[idx]/units(b)[idx])
    return idx, np.column_stack((np.ones(len(idx)), source, own))


def calibration(job):
    seed, fleet = job
    a, b, _ = t.world(seed)
    data, _ = measurements(seed, a)
    baseline = t.predict(b, fleet[1])
    idx, x = features(b, baseline, data)
    return x, np.log(t.observe(b, seed, 21)[0][idx]/baseline[idx])


def apply(b, baseline, data, weights):
    idx, x = features(b, baseline, data)
    pred = baseline.copy()
    pred[idx] *= np.exp(x @ weights)
    return pred


def evaluate(job):
    seed, donor_seed, fleet, bridge, weights = job
    if seed not in FRESH or donor_seed not in DONORS or donor_seed%2 != seed%2:
        raise ValueError("expected a fresh site and a terrain-matched donor")
    _, b, _, probes = t.world(seed, variants=True)
    a = probes["independent_map"]
    alternative = probes["different_route_and_map"]
    donor, _, _ = t.world(donor_seed)
    observations, hours = measurements(seed, a)
    other_route, _ = measurements(seed, alternative)
    foreign, _ = measurements(donor_seed, donor)
    prior = t.recall(seed, *t.handoff(seed, a, fleet))
    donor_prior = t.recall(donor_seed, *t.handoff(donor_seed, donor, fleet))
    residual = t.prior_predictions(b, fleet, bridge, prior, donor_prior, seed)
    baseline = residual["fleet"]
    known = sorted(set(b.keys) & observations.keys())
    bank = np.asarray(list(foreign.values()))
    rng = np.random.default_rng([20, seed, 30])
    indices = rng.choice(len(bank), len(known), replace=len(bank)<len(known))
    corrupted = {k:bank[i] for k,i in zip(known, indices)}
    priors = dict(fleet=baseline, map_error=residual["site"],
                  physical=apply(b, baseline, observations, weights),
                  wrong_site=apply(b, baseline, corrupted, weights),
                  different_route=apply(b, baseline, other_route, weights))
    records = t.adaptation(b, seed)
    future = t.observe(b, seed, 50, 2)
    points = [t.adapt(priors, b.keys, records, h) for h in t.HOURS]
    cases = {}
    for name in ARMS:
        curve = [t.score(p[name], future) for p in points]
        cases[name] = dict(curve=curve, hours=t.sustained(curve))
    return dict(seed=seed, donor=donor_seed, source_hours=hours, arms=cases,
                matched=sum(k in observations for k in b.keys)/len(b.keys),
                alternative=sum(k in other_route for k in b.keys)/len(b.keys))


def summarize(rows):
    if [(r["seed"],r["donor"]) for r in rows] != list(zip(FRESH,DONORS)):
        raise ValueError("incomplete or reordered follow-up")
    arms, capped = {}, {}
    for name in ARMS:
        cases = [r["arms"][name] for r in rows]
        times = [t.sustained(c["curve"]) for c in cases]
        capped[name] = np.array([t.HOURS[-1] if v is None else v for v in times])
        arms[name] = dict(capped_hours=float(capped[name].mean()), censored=times.count(None),
                          points=[dict(hours=h, reached=sum(v is not None and v<=h for v in times),
                                       **{k:float(np.mean([c["curve"][i][k] for c in cases]))
                                          for k in ("time","energy")}) for i,h in enumerate(t.HOURS)])
    gain = capped["fleet"] - capped["physical"]
    survey = np.array([r["source_hours"] for r in rows])
    return dict(sites=len(rows), arms=arms, mean_source_hours=float(survey.mean()),
                savings={k:t.paired(capped[k]-capped["physical"]) for k in ARMS if k!="physical"},
                savings_if_new_survey=t.paired(gain-survey),
                different_route_vs_fleet=t.paired(capped["fleet"]-capped["different_route"]),
                shared_fraction=float(np.mean([r["matched"] for r in rows])),
                other_fraction=float(np.mean([r["alternative"] for r in rows])))


def verified_study(study):
    """Recompute the public summary from the previous study, never publish raw rows."""
    def read(name):
        return json.loads((study/name).read_text())
    receipt = read("receipt.json")["sha256"]
    required = {"recipe.json", "sites.json", "frozen.json", "site-v20-report.json"}
    if set(receipt) != required or any(t.sha((study/k).read_bytes()) != receipt[k] for k in required):
        raise ValueError("inconsistent study receipt")
    recipe = read("recipe.json")
    if (recipe["benchmark"] != t.VERSION or recipe["target"] != t.TARGET or
            recipe["profiles"] != [t.A,t.B] or recipe["hours"] != list(t.HOURS)):
        raise ValueError("incompatible source study")
    for module, digest in recipe["sources"].items():
        if not module.isidentifier() or t.sha(Path(__file__).with_name(module+".py").read_bytes()) != digest:
            raise ValueError("source changed: "+module)
    rows = read("sites.json")
    if [(r["seed"],r["donor"]) for r in rows] != list(zip(t.seeds("study"), t.seeds("donor"))):
        raise ValueError("wrong development cohort")
    report = t.summarize(rows)
    if report != read("site-v20-report.json"):
        raise ValueError("summary mismatch")
    return read("frozen.json"), report


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--study", required=True, type=Path)
    ap.add_argument("--out", required=True, type=Path)
    ap.add_argument("--workers", type=int, default=4)
    a = ap.parse_args()
    if not 1 <= a.workers <= 12:
        ap.error("use 1–12 workers")
    frozen, report = verified_study(a.study)
    fleet, bridge = np.array(frozen["fleet"]), np.array(frozen["bridge"])
    a.out.mkdir(parents=True, exist_ok=False)
    with t.ProcessPoolExecutor(a.workers, mp_context=t.multiprocessing.get_context("spawn")) as pool:
        samples = pool.map(calibration, [(s,fleet) for s in t.seeds("bridge")])
        x, y = (np.concatenate(v) for v in zip(*samples))
        weights = np.linalg.solve(x.T @ x + np.eye(x.shape[1]), x.T @ y)
        files = {"frozen.json":t.save(a.out/"frozen.json", dict(
            source=t.sha(Path(__file__).read_bytes()), parent=t.sha((a.study/"receipt.json").read_bytes()),
            weights=weights.tolist(), fresh=list(FRESH), donors=list(DONORS)))}
        rows = list(pool.map(evaluate, [(s,d,fleet,bridge,weights) for s,d in zip(FRESH,DONORS)]))
    report["followup"] = summarize(rows)
    files["sites.json"] = t.save(a.out/"sites.json", rows)
    files["site-v20-report.json"] = t.save(a.out/"site-v20-report.json", report)
    t.save(a.out/"receipt.json", dict(sha256=files, signed=False))
    print("SIM: fresh sites, separate maps; B driving hours saved by physical history",report["followup"]["savings"])


if __name__ == "__main__":
    main()
