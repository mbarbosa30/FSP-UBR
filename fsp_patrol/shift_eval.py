"""Matched, development-only site-v19 evaluation. No independent-test loader."""
import argparse
from collections import Counter
from concurrent.futures import ProcessPoolExecutor
import json
import math
import multiprocessing
from pathlib import Path

from shift_world import BENCHMARK, FAMILIES, PROFILES, WIDE, build, configure
import env as E
import site_metrics
from site_runtime import scheduler


DEV = tuple(range(2400, 2500))
CONTROLS = ("hand", "scheduler", "silent", "always_page", "idle", "see", "no_audio", "one", "invalid_fix", "cue_first")
MOTION = {"loop": E.policy_loop, "mixed": E.policy_stackelberg, "coverage": E.policy_greedy}
ABLATIONS = (("site only", "learned", "loop", True),
             ("motion only", "scheduler", "learned", True),
             ("no memory", "learned", "learned", False))
if WIDE:
    ABLATIONS += (("muted", "muted", "learned", True),)
DIAGNOSTICS = ("sampled", "transit_samples", "audio_decisions", "multi_receiver",
               "clock_rejected", "visual_memory")
GATES = dict(review=.50, family_review=.25, light_review=.25, quiet=.90, false_per_h=.1,
             min_sites=100, min_minutes=60)


def scheduler19(f):
    if f[25]:  # scheduled inspection, not a sensor report
        return "slew" if f[2] and f[5] else "listen"
    if f[13] and f[0] < .5:
        return "listen"
    return scheduler(f)


def cue_first(f):
    """Same menu as the scheduler. A fresh cue holds the inspection inside the runtime, before this is asked."""
    return scheduler19(f)


def control(name):
    if name == "hand":
        return None
    if name in ("silent", "invalid_fix"):
        return lambda f: "slew" if f[2] and f[5] else "listen"
    if name == "always_page":
        return lambda f: "alert"
    if name == "idle":
        return lambda f: "listen"
    if name == "cue_first":
        return cue_first
    if name not in CONTROLS:
        raise ValueError("unknown control")
    return scheduler19


def _overlap(env):
    samples = int(env.stats.get("overlap_samples") or 0)
    acc = env.stats.get("overlap_ge2") or {}
    return {name: (float(acc.get(name, 0.0)) / samples) if samples else None for name in ("quiet", "normal", "loud")}


def _ears_hist(env):
    hist = {"0": 0, "1": 0, "2plus": 0}
    cover = env.stats.get("ear_cover") or {}
    for case in env.world["cases"]:
        if case.get("profile") not in ("drone", "person"):
            continue
        n = 0
        for (t0, seg), ears in cover.items():
            if int(seg) == int(case["seg"]) and abs(float(t0) - float(case["t0"])) < 1e-3:
                n = max(n, int(ears))
        hist["0" if n <= 0 else "1" if n == 1 else "2plus"] += 1
    return hist


def episode(seed, family, arm, minutes, profile="reference", movement="loop", memory=True,
            fleet=3, learner=None, post_mics=False):
    """The declared number of inspections stays fixed, including after early termination."""
    env = build(seed, family, minutes, profile, arm, memory, fleet, post_mics=post_mics)
    rt = env.site_runtime
    if arm == "muted":
        # Remove only the delivered audio from the policy, not the physical
        # kit, draws, energy cost or attempted transmissions.
        rt.receive = lambda *args: None
    env.response_policy = learner.respond if arm in ("learned","muted") else control(arm)
    mover = learner.move if movement == "learned" else MOTION[movement]
    st = E.run(env, E.shielded(mover))[1]
    rt.finish()
    n = len(env.world["cases"])
    missing = n - len(env.stats["scored_eyes"])
    if missing < 0 or (missing and not st["stranded"]):
        raise RuntimeError("scripted work diverged from the case manifest")
    diag = rt.counts
    result = dict(seed=int(seed), family=family, profile=profile, fleet=fleet, world=env.world_sha,
                  minutes=minutes, night=env.world["night"], terrain=env.world["terrain"],
                  ground=env.world["ground"],                   eyes=list(env.stats["scored_eyes"]) + [None]*missing,
                  eyes_floor=list(env.stats.get("eyes_floor") or []) + [None]*missing,
                  fix_error_m=list(getattr(rt, "fix_errors", []) or []),
                  pages=list(st["matched_pages_s"]) + [None]*missing, false_pages=rt.false_pages,
                  hours=float(env.t)/3600, cost=st["response_cost"], busy=st["alerts_busy"],
                  decisions=st["decisions"], agree_hand=st["agree_hand"], actions=dict(rt.actions),
                  pages_sent=st["team_alerts"], fixed_eyes=rt.fixed_eyes, stale_share=st["stale_share"],
                  wh=st["wh"], km=st["km"], stranded=st["stranded"], stuck=st["stuck"],
                  refusals=env.stats["refusals"], attempted_bytes=env.stats.get("attempt_bytes", 0),
                  budget_drops=env.stats.get("budget_drops", 0), nuisance=diag["visual_nuisances"],
                  receipts=diag["visual_receipts"], attention_s=diag["attention_s"], ack=diag["ack"],
                  backlogged=diag["undelivered"], expired=diag["expired_evidence"],
                  retries=diag["receipt_retries"], exposures=diag["asset_exposures"],
                  planned_checks=diag["planned_checks"], exposed_checks=diag["exposed_checks"],
                  windows_with_decision=sum(any(c["t0"] <= t <= c["t0"]+30 for t in rt.sensor_times)
                                            for c in env.world["cases"]),
                  memory=rt.memory.summary(env.t) if rt.memory else None,
                  ear_layout=getattr(env, "ear_layout", "robots"),
                  post_mics=len(getattr(env, "post_mics", ()) or ()),
                  located_by=dict(env.stats.get("located_by") or {}),
                  arrivals_by=dict(env.stats.get("arrivals_by") or {}),
                  ears_at_event=_ears_hist(env),
                  fence_overlap_ge2=_overlap(env))
    if WIDE:
        result.update({key:diag[key] for key in DIAGNOSTICS})
    if learner is not None and learner.training:
        learner.outcome(rt, result)
    return result


def upper95(k, hours):
    """One-sided Poisson upper bound for a count. Assumes independent arrivals."""
    if not hours:
        return None
    if not k:
        return -math.log(.05) / hours
    # Stable regularized gamma tail, even for thousands of nuisance pages.
    from scipy.special import gammainccinv
    return float(gammainccinv(k + 1, .05) / hours)


def report(rows):
    result = site_metrics.summarize(rows)
    if "error" in result or not rows:
        raise ValueError(result.get("error", "empty panel"))
    expected = {(s, f) for s in {r["seed"] for r in rows} for f in FAMILIES}
    if expected != {(r["seed"], r["family"]) for r in rows}:
        raise ValueError("incomplete development panel")
    for seed in {r["seed"] for r in rows}:
        linked = {r["world"] for r in rows if r["seed"] == seed and r["family"] in
                  ("drone_watch", "comms_stress", "subghz")}
        if len(linked) != 1:
            raise ValueError("radio comparison redrew the world")
    hours = math.fsum(r["hours"] for r in rows)
    def total(k):
        return math.fsum(r[k] for r in rows)
    def fraction(group):
        events = sum(len(r["eyes"]) for r in group)
        return sum(site_metrics._counts(r)[1] for r in group)/events if events else None
    slices = {f: fraction([r for r in rows if r["family"] == f]) for f in FAMILIES[:-1]}
    lights = {k: fraction([r for r in rows if r["night"] == night])
              for k, night in (("day", False), ("night", True))}
    bounds = {}
    for empty, name in ((True, "empty"), (False, "active")):
        group = [r for r in rows if (r["family"] == "noise_only") == empty]
        bounds[name] = upper95(sum(r["false_pages"] for r in group), math.fsum(r["hours"] for r in group))
    checks = dict(complete=result["sites"] >= GATES["min_sites"]
                  and all(r["minutes"] >= GATES["min_minutes"] and r["hours"]*60 >= r["minutes"]-1e-6 for r in rows),
                  review=result["review"] >= GATES["review"], quiet=result["quiet"] >= GATES["quiet"],
                  families=all(v is not None and v >= GATES["family_review"] for v in slices.values()),
                  lighting=all(v is not None and v >= GATES["light_review"] for v in lights.values()),
                  false_budget=all(v is not None and v <= GATES["false_per_h"] for v in bounds.values()),
                  mobility=not total("stranded"), queue=not total("backlogged"))
    result.update(qualified=all(checks.values()), failed=[k for k,v in checks.items() if not v],
                  review_by_family=slices, review_by_light=lights, upper95_false_per_h=bounds,
                  routine_exposure=total("exposed_checks")/total("planned_checks"),
                  sensor_decision_window=total("windows_with_decision")/result["events"],
                  hours=hours, wh_per_h=total("wh")/hours, km_per_h=total("km")/hours,
                  stale_share=math.fsum(r["hours"]*float(r["stale_share"]) for r in rows)/hours,
                  attention_min_per_h=total("attention_s")/60/hours,
                  actions=dict(sum((Counter(r["actions"]) for r in rows), Counter())))
    for k in ("stranded","stuck","refusals","attempted_bytes","budget_drops","receipts","nuisance",
              "ack","backlogged","expired","retries","exposures","fixed_eyes","pages_sent"):
        result[k] = int(total(k))
    if WIDE:
        # A hand-built row has no v21 counters. Missing means zero, not a crash.
        result.update({k: int(math.fsum(r.get(k, 0) for r in rows)) for k in DIAGNOSTICS})
    return result


def paired(rows, baseline):
    def index(panel):
        return {(r["seed"], r["family"]): (r["world"], r["profile"], r["fleet"]) for r in panel}
    if index(rows) != index(baseline):
        raise ValueError("unmatched worlds or hardware")
    return site_metrics.paired(rows, baseline)


def _run(job):
    seed, family, arm, minutes, profile, movement, memory, fleet, weights, train_seed = job
    learner = None
    if arm == "learned" or movement == "learned":
        from shift_learner import Rollout
        learner = Rollout(weights, train_seed)
    row = episode(seed, family, arm, minutes, profile, movement, memory, fleet, learner)
    return row, learner.batch if learner and learner.training else None


def workers(count):
    if not 1 <= count <= 16:
        raise ValueError("use 1–16 CPU workers")
    configure()
    return ProcessPoolExecutor(count, mp_context=multiprocessing.get_context("spawn"), initializer=configure)


def panel(pool, arm, sites, minutes, profile="reference", movement="loop", memory=True, fleet=3, weights=None):
    if not 1 <= sites <= len(DEV):
        raise ValueError("development panel size must be 1–100")
    jobs = [(s, f, arm, minutes, profile, movement, memory, fleet, weights, None)
            for s in DEV[:sites] for f in FAMILIES]
    rows = [r for r,_ in pool.map(_run, jobs, chunksize=3)]
    summary = report(rows)
    if arm in ("silent", "idle", "always_page", "invalid_fix") and summary["qualified"]:
        raise RuntimeError("negative control qualified")
    if arm == "invalid_fix" and summary["fixed_eyes"]:
        raise RuntimeError("invalid estimate received fixed-camera credit")
    return summary, rows


def write_json(path, data):
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, sort_keys=True, allow_nan=False) + "\n")
    tmp.replace(path)


def public_report(arms, training=None):
    fields = ("sites","events","eyes30","review","quiet","false_per_h","mixed_false_per_h",
              "qualified","wh_per_h","stale_share","attempted_bytes")
    out = dict(label="SIM", benchmark=BENCHMARK, scope="development", release=False,
               perception="assumed probabilities", arms=[dict(name=k, **{f:r[f] for f in fields})
                                                         for k,r in arms.items()])
    if training is not None:
        out["training"] = training
    return out


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--sites", type=int, default=100)
    ap.add_argument("--minutes", type=int, default=60)
    ap.add_argument("--workers", type=int, default=4)
    ap.add_argument("--arms", nargs="+", choices=CONTROLS, default=["scheduler", "hand", "silent", "always_page"])
    ap.add_argument("--profile", choices=PROFILES, default="reference")
    ap.add_argument("--motion", choices=list(MOTION), default="loop")
    ap.add_argument("--fleet", type=int, default=3)
    ap.add_argument("--no-memory", action="store_true")
    a = ap.parse_args()
    a.out.mkdir(parents=True, exist_ok=True)
    if any(a.out.iterdir()) or len(set(a.arms)) != len(a.arms):
        ap.error("use fresh output and distinct controls")
    with workers(a.workers) as pool:
        results, baseline = {}, None
        for arm in a.arms:
            score, rows = panel(pool, arm, a.sites, a.minutes, a.profile, a.motion, not a.no_memory, a.fleet)
            if baseline is not None:
                score["delta_vs_"+a.arms[0]] = paired(rows, baseline)
            else:
                baseline = rows
            write_json(a.out/(arm+".json"), rows)
            results[arm] = score
            print(arm, json.dumps({k:score[k] for k in ("eyes30","review","quiet","mixed_false_per_h","qualified","failed")}), flush=True)
        write_json(a.out/"controls.json", dict(label="SIM", benchmark=BENCHMARK, results=results,
                   gates=GATES, scope="development", minutes=a.minutes, profile=a.profile, motion=a.motion,
                   fleet=a.fleet, memory=not a.no_memory, release=False))
        write_json(a.out/(BENCHMARK+"-report.json"), public_report(results))


if __name__ == "__main__":
    main()
