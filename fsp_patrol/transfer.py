"""v20: how much new driving does B need to forecast ordinary work at A's site?

Development SIM only. Compare predictors on identical trips, never give one
arm easier routes. No robot control, private site, acceptance or hub access.
"""
import argparse
from concurrent.futures import ProcessPoolExecutor
from copy import copy
from dataclasses import dataclass
import hashlib
import json
import multiprocessing
import os
from pathlib import Path

import numpy as np

if os.environ.get("FSP_FIELD_SIM") or os.environ.get("FSP_SPEED"):
    raise RuntimeError("unset field and speed overrides before importing the SIM")

import env as E
import navigate as nav
from site_engram import SiteMemory
from site_platform import build_config


VERSION = "site-v20-transfer"
A, B = "ubr_proxy", "beast"
ARMS = ("cold", "fleet", "site", "wrong_site")
STRESS = ("direct_copy", "independent_map", "different_route", "different_route_and_map")
HOURS = (0., .5, 1., 2., 4.)
TARGET = .15  # ASSUMED, both segment time and energy WAPE on each future lap
TTL = 24 * 3600.
PANELS = {"fleet": (201000, 48), "bridge": (202000, 24),
          "donor": (203000, 100), "study": (204000, 100)}


def seeds(panel):
    start, count = PANELS[panel]
    return range(start, start + count)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def save(path, obj):
    raw = (json.dumps(obj, allow_nan=False, sort_keys=True, separators=(",", ":")) + "\n").encode()
    temp = path.with_suffix(".tmp")
    temp.write_bytes(raw)
    temp.replace(path)
    return sha(raw)


@dataclass
class Track:
    keys: list
    x: np.ndarray
    nominal: np.ndarray
    actual: np.ndarray


def track(site, edges, seed):
    """Known map, body datasheet and simulator answers kept in separate arrays."""
    subset = copy(site)
    subset.edge = {k:site.edge[k] for k in edges}
    keys, x = nav.edge_features(subset, *nav.site_map(site, seed))
    index = {k:i for i,k in enumerate(keys)}
    x = x[[index[k] for k in edges]]
    # Columns 4.. are noisy mapped surface fractions, not the true surface.
    cfg = site.cfg
    table = np.asarray([cfg["surfaces"][s] for s in nav.SURF])
    per_m = np.column_stack((1./table[:,0], (table[:,1]+cfg["idle_w"])/table[:,0]/3600))
    nominal = (x[:,4:4+len(nav.SURF)] @ per_m) * (x[:,1:2]*15.)
    actual = np.asarray([[site.edge[k]["t"], site.edge[k]["wh"]] for k in edges])
    # Match physical direction, never a body-specific graph row number.
    ids = [":".join(map(str, (*site.nodes[i], *site.nodes[j]))) for i,j in edges]
    return Track(ids, x, nominal, actual)


def tour(site, stops):
    lengths = {k:e["m"] for k,e in site.edge.items()}
    edges = []
    for start, end in zip(stops, stops[1:]+stops[:1]):
        path = nav.route(site, lengths, start, end)
        if not path:
            raise ValueError("disconnected planned trip")
        edges.extend(zip(path, path[1:]))
    return edges


def world(seed, variants=False):
    """Two distinct bodies on the same terrain; assignments use distance only."""
    terrain = 1 + seed % 2
    a, b = [E.Site(seed, cfg=build_config(E.CFG, profile), layout="v2", terrain=terrain)
            for profile in (A, B)]
    if not (np.array_equal(a.surf, b.surf) and np.array_equal(a.h, b.h)):
        raise ValueError("robot profile changed the site")
    def nodes(s):
        return {tuple(p):i for i,p in enumerate(s.nodes)}
    aa, bb = nodes(a), nodes(b)
    common = sorted(aa.keys() & bb.keys())
    rng = np.random.default_rng([20, seed, 1])
    stops = [common[i] for i in rng.choice(len(common), 10, replace=False)]
    source_edges = tour(a, [aa[p] for p in stops])
    source = track(a, source_edges, seed)
    routine = track(b, tour(b, [bb[p] for p in stops]), seed)
    # The negative-control slice excludes both directions of any visited road.
    def road(key):
        x, y, u, v = key.split(":")
        return frozenset(((x,y), (u,v)))
    used = {road(k) for k in source.keys + routine.keys}
    other = [k for k in b.edge if road(":".join(map(str, (*b.nodes[k[0]], *b.nodes[k[1]])))) not in used]
    fresh = track(b, [other[i] for i in rng.choice(len(other), 50, replace=False)], seed)
    if not variants:
        return source, routine, fresh
    # Exploratory controls: do not change B's map, calibration or scoring trips.
    route_rng = np.random.default_rng([20, seed, 2])
    other_stops = [common[i] for i in route_rng.choice(len(common), 10, replace=False)]
    alternative = tour(a, [aa[p] for p in other_stops])
    return source, routine, fresh, {
        "direct_copy": source,
        "independent_map": track(a, source_edges, seed+300000),
        "different_route": track(a, alternative, seed),
        "different_route_and_map": track(a, alternative, seed+300000),
    }


def observe(trip, seed, stream, laps=1):
    """Independent lognormal instrument noise, common to every arm."""
    rng = np.random.default_rng([20, seed, stream])
    noise = rng.normal(-.5*nav.OBS_NOISE**2, nav.OBS_NOISE, (laps, len(trip.keys), 2))
    return trip.actual * np.exp(noise)


def population_sample(seed):
    a, b, _ = world(seed)
    return [(t.x, np.log(observe(t, seed, j)[0]/t.nominal)) for j,t in enumerate((a,b), 10)]


def fit_fleet(samples):
    """Learn a map correction for each known body on other sites only."""
    weights = []
    for body in zip(*samples):
        x, y = (np.concatenate(v) for v in zip(*body))
        weights.append(np.linalg.solve(x.T @ x + np.eye(x.shape[1]), x.T @ y))
    return np.stack(weights)


def predict(trip, weights):
    return trip.nominal * np.exp(trip.x @ weights)


def handoff(seed, trip, fleet):
    """A records deviations from its own forecasts, never B's measurements."""
    return store(seed, trip, predict(trip, fleet[0]))


def store(seed, trip, normalizer):
    """Encode A's observations relative to the specified units or prediction."""
    measurements = observe(trip, seed, 20, 2)
    ratios = np.log(measurements/normalizer)
    memory = SiteMemory(f"sim-{seed}")
    if ratios.size > memory.MAX_OBSERVATIONS:
        raise ValueError("history exceeds capacity; refusing an unreported partial handoff")
    stamp = 0.
    for lap, measurements_lap in zip(ratios, measurements):
        for key, pair, sample in zip(trip.keys, lap, measurements_lap):
            stamp += float(sample[0])
            # The engram interface stores unit-interval values. Codec is invertible.
            for j, value in enumerate(.5 + np.arctan(pair)/np.pi):
                memory.observe(key+f"/{j}", float(value), stamp, A, TTL)
    return memory.snapshot(), stamp


def recall(seed, snapshot, at):
    memory = SiteMemory(f"sim-{seed}")
    memory.restore(snapshot)
    values = {}
    for key in sorted({r["key"].rsplit("/",1)[0] for r in snapshot["observations"]}):
        obs = [memory.features(key+f"/{j}", at) for j in (0,1)]
        if all(r[2] > 0 for r in obs):
            values[key] = np.tan((np.array([r[0] for r in obs])-.5)*np.pi)
    return values


def bridge_sample(job):
    seed, fleet = job
    a, b, _ = world(seed)
    prior = recall(seed, *handoff(seed, a, fleet))
    take = [i for i,k in enumerate(b.keys) if k in prior]
    x = np.asarray([prior[b.keys[i]] for i in take])
    y = np.log(observe(b, seed, 21)[0]/predict(b, fleet[1]))
    return x, y[take]


def fit_bridge(samples):
    # Learn how much of A's time/energy error carries over to B. No intercept:
    # an absent observation contributes exactly zero correction.
    x, y = (np.concatenate(v) for v in zip(*samples))
    return np.linalg.solve(x.T @ x + np.eye(2), x.T @ y)


def prior_predictions(b, fleet, bridge, local, donor, seed):
    shared = predict(b, fleet[1])
    known = sorted(set(b.keys) & local.keys())
    # Deliberately corrupt VALUES in an isolated SIM control. Preserve the
    # coverage pattern; never restore a foreign site's snapshot into B.
    rng = np.random.default_rng([20, seed, 30])
    bank = np.asarray(list(donor.values()))
    samples = rng.choice(len(bank), len(known), replace=len(bank)<len(known))
    wrong = {key:bank[i] for key,i in zip(known, samples)}
    def apply(values):
        residual = np.asarray([values.get(key, (0.,0.)) for key in b.keys])
        return shared * np.exp(residual @ bridge)
    return dict(cold=b.nominal.copy(), fleet=shared, site=apply(local), wrong_site=apply(wrong))


def adaptation(trip, seed):
    """One chronological B driving log, with completion times, for all arms."""
    rng = np.random.default_rng([20, seed, 40])
    records, t = [], 0.
    while t < HOURS[-1]*3600:
        i = len(records) % len(trip.keys)
        sample = trip.actual[i] * np.exp(rng.normal(-.5*nav.OBS_NOISE**2, nav.OBS_NOISE, 2))
        t += float(sample[0])
        if t > HOURS[-1]*3600:
            break
        records.append((t, trip.keys[i], sample))
    return records


def adapt(priors, keys, records, hours):
    """Common update: one pseudo-visit for the original prediction per stretch."""
    sums, counts = {}, {}
    for t, key, sample in records:
        if t > hours*3600:
            break
        sums[key] = sums.get(key, 0.) + sample
        counts[key] = counts.get(key, 0) + 1
    obs = np.asarray([sums.get(k, (0.,0.)) for k in keys])
    weight = np.asarray([1 + counts.get(k, 0) for k in keys])[:,None]
    return {arm:(v+obs)/weight for arm,v in priors.items()}


def score(predicted, future):
    if (future.shape != (2, *predicted.shape) or predicted.shape[1:] != (2,) or not len(predicted)
            or not np.all(np.isfinite(predicted)) or not np.all(np.isfinite(future))
            or np.any(predicted <= 0) or np.any(future <= 0)):
        raise ValueError("invalid time or energy")
    error = np.abs(predicted-future).sum(axis=1)/future.sum(axis=1)
    return dict(time=float(error[:,0].mean()), energy=float(error[:,1].mean()),
                met=bool((error <= TARGET).all()))


def sustained(points):
    if len(points) != len(HOURS):
        raise ValueError("missing budget")
    return next((h for i,h in enumerate(HOURS) if all(p["met"] for p in points[i:])), None)


def paired(difference):
    draws = np.random.default_rng(20).integers(0,len(difference),(2000,len(difference)))
    lo, hi = np.quantile(difference[draws].mean(axis=1), [.025,.975])
    return dict(mean=_mean(difference), ci95=[float(lo),float(hi)])


def study_site(job):
    seed, donor_seed, fleet, bridge = job
    if seed == donor_seed or seed % 2 != donor_seed % 2:
        raise ValueError("wrong-site control needs a distinct terrain-matched donor")
    a, b, fresh, variants = world(seed, variants=True)
    other, _, _ = world(donor_seed)
    snapshot, last = handoff(seed, a, fleet)
    local = recall(seed, snapshot, last)
    donor = recall(donor_seed, *handoff(donor_seed, other, fleet))
    nominal = prior_predictions(b, fleet, bridge, local, donor, seed)
    prior_fresh = prior_predictions(fresh, fleet, bridge, local, donor, seed)
    records = adaptation(b, seed)
    future = observe(b, seed, 50, 2)
    future_fresh = observe(fresh, seed, 51, 2)
    by_arm, stress = {}, {}
    for name, source in variants.items():
        model = np.eye(2) if name == "direct_copy" else bridge
        alternate, effort = handoff(seed, source, fleet)
        readings = recall(seed, alternate, effort)
        nominal[name] = prior_predictions(b, fleet, model, readings, donor, seed)["site"]
        stress[name] = dict(shared_fraction=sum(k in readings for k in b.keys)/len(b.keys),
                            source_drive_h=effort/3600)
    curves = [adapt(nominal, b.keys, records, h) for h in HOURS]
    for arm in (*ARMS, *STRESS):
        points = [score(p[arm], future) for p in curves]
        if arm in STRESS:
            stress[arm].update(curve=points, hours=sustained(points))
        else:
            by_arm[arm] = dict(curve=points, hours=sustained(points), unseen=score(prior_fresh[arm], future_fresh))
    return dict(seed=seed, donor=donor_seed, terrain=1+seed%2, arms=by_arm, stress=stress,
                source_drive_h=last/3600,
                shared_fraction=sum(k in local for k in b.keys)/len(b.keys),
                history_sha256=sha(json.dumps(snapshot, sort_keys=True).encode()))


def _mean(x):
    return float(np.mean(x))


def summarize(rows):
    if (not rows or len({r["seed"] for r in rows}) != len(rows)
            or len({r["donor"] for r in rows}) != len(rows)
            or {r["seed"] for r in rows} & {r["donor"] for r in rows}):
        raise ValueError("empty or overlapping study and donor panels")
    curves, capped = {}, {}
    for arm in (*ARMS, *STRESS):
        cases = [r["stress" if arm in STRESS else "arms"][arm] for r in rows]
        times = [sustained(c["curve"]) for c in cases]
        if times != [c["hours"] for c in cases]:
            raise ValueError("inconsistent time-to-competence result")
        capped[arm] = np.asarray([t if t is not None else HOURS[-1] for t in times])
        points = []
        for i,h in enumerate(HOURS):
            points.append(dict(hours=h, reached=sum(t is not None and t<=h for t in times),
                               **{k:_mean([c["curve"][i][k] for c in cases]) for k in ("time","energy")}))
        curves[arm] = dict(points=points, capped_hours=_mean(capped[arm]), censored=times.count(None))
        if arm in STRESS:
            curves[arm].update(shared_fraction=_mean([c["shared_fraction"] for c in cases]),
                               mean_source_hours=_mean([c["source_drive_h"] for c in cases]))
        else:
            curves[arm]["unseen"] = {k:_mean([c["unseen"][k] for c in cases]) for k in ("time","energy")}
    savings = {arm:paired(capped[arm]-capped["site"]) for arm in ("cold","fleet","wrong_site")}
    stress = {arm:dict(curves.pop(arm), vs_fleet=paired(capped["fleet"]-capped[arm])) for arm in STRESS}
    net = paired(capped["fleet"]-capped["site"]-np.asarray([r["source_drive_h"] for r in rows]))
    return dict(label="SIM", benchmark=VERSION, scope="development", release=False,
                source=A, destination=B, sites=len(rows), target=TARGET, arms=curves, savings=savings,
                exploratory=stress, savings_if_new_survey=net,
                mean_source_hours=_mean([r["source_drive_h"] for r in rows]),
                shared_fraction=_mean([r["shared_fraction"] for r in rows]))


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--out", required=True, type=Path)
    ap.add_argument("--workers", type=int, default=4)
    args = ap.parse_args()
    if not 1 <= args.workers <= 12:
        ap.error("use 1–12 workers")
    args.out.mkdir(parents=True, exist_ok=False)
    root = Path(__file__).resolve().parent
    recipe = dict(benchmark=VERSION, numpy=np.__version__, panels=PANELS, hours=HOURS,
                  target=TARGET, profiles=[A,B], noise=nav.OBS_NOISE, ttl_s=TTL,
                  sources={k:sha((root/(k+".py")).read_bytes()) for k in
                           ("env","specs","site_platform","site_engram","navigate","transfer","zoo")})
    files = {"recipe.json": save(args.out/"recipe.json", recipe)}
    with ProcessPoolExecutor(args.workers, mp_context=multiprocessing.get_context("spawn")) as pool:
        fleet = fit_fleet(pool.map(population_sample, seeds("fleet")))
        bridge = fit_bridge(pool.map(bridge_sample, [(i,fleet) for i in seeds("bridge")]))
        files["frozen.json"] = save(args.out/"frozen.json", dict(fleet=fleet.tolist(), bridge=bridge.tolist()))
        print("SIM: froze map and cross-body models before evaluating new sites", flush=True)
        rows = list(pool.map(study_site, [(i,j,fleet,bridge) for i,j in zip(seeds("study"),seeds("donor"))]))
    if [r["seed"] for r in rows] != list(seeds("study")):
        raise ValueError("incomplete panel")
    files["sites.json"] = save(args.out/"sites.json", rows)
    report = summarize(rows)
    files["site-v20-report.json"] = save(args.out/"site-v20-report.json", report)
    save(args.out/"receipt.json", dict(sha256=files, signed=False))
    print("SIM: capped B hours saved by site history vs each baseline", report["savings"])


if __name__ == "__main__":
    main()
