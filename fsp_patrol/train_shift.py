"""v19 CPU development study. No publication, acceptance set, or deployment path."""
import argparse
import fcntl
import hashlib
import math
import json
import os
from pathlib import Path
import signal
import sys
import time

import numpy as np

import shift_eval as ev
import shift_learner as agent
from shift_world import SHIFT_FEATURES, fingerprint
from site_platform import describe


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def recipe(a):
    import scipy
    import torch
    root = Path(__file__).resolve().parent
    files = ("train_shift","shift_eval","shift_world","shift_learner","site_metrics","site_runtime",
             "site_engram","site_platform","env","comms","response","fusion","robot_brain",
             "patrol_gates","specs","zoo")
    if ev.WIDE:
        files += ("observation_clock",)
    return dict(benchmark=ev.BENCHMARK, label="SIM", scope="development", release=False,
                perception="assumed probabilities", movement="joint masked graph policy",
                hardware=[describe(p) for p in ev.PROFILES], seeds=a.seeds, sites=a.sites,
                iters=a.iters, eps=a.eps, minutes=a.minutes, validation_every=a.every,
                fleet=a.fleet, validation_seeds=list(ev.DEV[:a.sites]), gates=ev.GATES,
                features=list(SHIFT_FEATURES), actions=list(agent.ACTIONS), lr=.002,
                sources={n:digest(root/(n+".py")) for n in files}, python=sys.version.split()[0],
                numpy=np.__version__, torch=str(torch.__version__), scipy=scipy.__version__)


def jobs(a, seed, step, weights, false_lambda=0.0):
    # Do not couple family, hardware and lighting via the same modulo operation.
    rng = np.random.default_rng([19, seed, step])
    families = list(ev.FAMILIES) * (a.eps//len(ev.FAMILIES))
    profiles = list(ev.PROFILES) * (a.eps//len(ev.PROFILES))
    rng.shuffle(families)
    rng.shuffle(profiles)
    for j, (family, profile) in enumerate(zip(families, profiles)):
        world = 1000000*(seed+1) + step*a.eps + j
        yield (world, family, "learned", a.minutes, profile, "learned", True,
               a.fleet, weights, world+19000000, float(false_lambda))


def rank(summary):
    if not summary["qualified"]:
        return None
    return (summary["review"], summary["both"], summary["eyes30"],
            -summary["attention_min_per_h"], -summary["wh_per_h"])


def save_state(out, state):
    import torch
    # Commit the cursor last. A failed write never replaces the last good pair.
    slot = state["step"] % 2
    path = out/("resume-%d.pt" % slot)
    tmp = path.with_suffix(".tmp")
    # Never require unrestricted pickle loading for NumPy aggregate scalars.
    # Model and optimizer tensors stay native; metadata is portable JSON.
    metadata = json.dumps(dict(history=state["history"], best=state["best"]), allow_nan=False)
    tensors = {k:v for k,v in state.items() if k not in ("history","best")}
    torch.save(dict(tensors, metadata=metadata), tmp)
    tmp.replace(path)
    ev.write_json(out/"cursor.json", dict(slot=slot, sha256=digest(path)))


def load_state(out, expected):
    import torch
    receipt = json.loads((out/"cursor.json").read_text())
    if receipt["slot"] not in (0, 1):
        raise ValueError("invalid resume slot")
    path = out/("resume-%d.pt" % receipt["slot"])
    if digest(path) != receipt["sha256"]:
        raise ValueError("resume bytes changed")
    state = torch.load(path, map_location="cpu", weights_only=True)
    if state["recipe"] != expected:
        raise ValueError("incompatible resume recipe")
    state.update(json.loads(state.pop("metadata")))
    if state["best"] is not None:
        state["best"]["rank"] = tuple(state["best"]["rank"])
    return state


def train_seed(a, seed, root, config, pool, progress):
    import torch
    out = root/("seed-%d" % seed)
    out.mkdir(exist_ok=True)
    torch.manual_seed(seed)
    model = agent.models()
    opt = torch.optim.Adam(model.parameters(), lr=config["lr"])
    key = fingerprint([config, seed])
    first, history, best = 0, [], None
    lam, ema = 0.0, 0.0
    if a.resume and (out/"cursor.json").exists():
        state = load_state(out, key)
        model.load_state_dict(state["model"])
        opt.load_state_dict(state["optimizer"])
        first, history, best = state["step"]+1, state["history"], state["best"]
        if best and digest(out/best["file"]) != best["sha256"]:
            raise RuntimeError("selected candidate changed")
    for step in range(first, a.iters):
        progress("rollout", seed, step)
        start = time.monotonic()
        batch = list(pool.map(ev._run, jobs(a, seed, step, agent.export(model), lam)))
        mid = time.monotonic()
        metrics = agent.update(model, opt, [item[1] for item in batch], max(.1, 1.-step/a.iters))
        hours = math.fsum(item[0].get("hours") or 0 for item in batch)
        false_pages = math.fsum(item[0].get("false_pages") or 0 for item in batch)
        fp_h = (false_pages / hours) if hours else 0.0
        lam, ema = ev.false_page_lambda(lam, fp_h, ema, budget=ev.FALSE_BUDGET)
        row = dict(step=step, seed=seed, rollout_s=round(mid-start, 3),
                   update_s=round(time.monotonic()-mid, 3), false_per_h=fp_h,
                   false_lambda=lam, false_budget=ev.FALSE_BUDGET,
                   false_budget_also=ev.FALSE_BUDGET_REPORT, **metrics)
        if step % a.every == 0 or step == a.iters-1:
            progress("validation", seed, step)
            before = time.monotonic()
            summary, rows = ev.panel(pool, "learned", a.sites, a.minutes, movement="learned",
                                     fleet=a.fleet, weights=agent.export(model))
            row.update(validation=summary, validation_s=round(time.monotonic()-before, 3))
            panel_path = out/("validation-%d.json" % step)
            ev.write_json(panel_path, rows)
            row["validation_sha256"] = digest(panel_path)
            score = rank(summary)
            if score is not None and (best is None or score > best["rank"]):
                selected = out/("candidate-%d.pt" % step)
                torch.save(dict(model=model.state_dict(), recipe=key, step=step), selected)
                best = dict(rank=score, file=selected.name, sha256=digest(selected), step=step)
        history.append(row)
        save_state(out, dict(step=step, history=history, best=best, recipe=key, model=model.state_dict(),
                             optimizer=opt.state_dict()))
        ev.write_json(out/"history.json", history)
        summary = row.get("validation", {})
        print(ev.BENCHMARK, "SIM", seed, step+1, "/", a.iters, "loss", round(metrics["loss"], 3),
              {k:summary[k] for k in ("review","eyes30","quiet","qualified") if k in summary}, flush=True)
    # Use the predeclared last iterate for development comparisons, including
    # failed candidates. This file is never a qualified release checkpoint.
    path = out/("validation-%d.json" % (a.iters-1))
    if digest(path) != history[-1]["validation_sha256"]:
        raise ValueError("validation rows changed")
    rows = json.loads(path.read_text())
    if ev.report(rows) != history[-1]["validation"]:
        raise ValueError("stored validation summary mismatch")
    return dict(seed=seed, selected=best, last=history[-1]["validation"], test=None), rows, agent.export(model)


def study(a, out, config):
    done, arms = [], {}
    def progress(stage, seed=None, step=None):
        ev.write_json(out/"progress.json", dict(label="SIM", benchmark=ev.BENCHMARK,
                      scope="development", stage=stage, seed=seed, step=step, utc=time.time(),
                      completed_seeds=len(done), requested_seeds=a.seeds, release=False))
    progress("starting")
    try:
        with ev.workers(a.workers) as pool:
            controls = {}
            for arm in ("scheduler", "hand"):
                progress("baseline:"+arm)
                arms[arm], controls[arm] = ev.panel(pool, arm, a.sites, a.minutes, fleet=a.fleet)
                ev.write_json(out/(arm+".json"), controls[arm])
            for seed in a.seeds:
                record, rows, weights = train_seed(a, seed, out, config, pool, progress)
                record["paired"] = {name:ev.paired(rows, panel) for name,panel in controls.items()}
                arms["joint seed %d" % seed] = record["last"]
                if a.crossed:
                    for name, site, motion, memory in ev.ABLATIONS:
                        progress("ablation:"+name, seed)
                        score, other = ev.panel(pool, site, a.sites, a.minutes, movement=motion,
                                                memory=memory, fleet=a.fleet, weights=weights)
                        arms[name+" seed %d" % seed] = score
                        ev.write_json(out/("seed-%d" % seed)/(name.replace(" ","-")+".json"), other)
                        record["paired"][name] = ev.paired(rows, other)
                done.append(record)
                ev.write_json(out/"selection.json", done)
        if [r["seed"] for r in done] != a.seeds:
            raise RuntimeError("incomplete seed set")
        result = dict(label="SIM", benchmark=ev.BENCHMARK, scope="development", release=False,
                      verdict="development-only", completed_seeds=len(done), seeds=done, arms=arms,
                      recipe_sha256=digest(out/"recipe.json"), qualified_seeds=sum(r["selected"] is not None for r in done))
        ev.write_json(out/"results.json", result)
        ev.write_json(out/(ev.BENCHMARK+"-report.json"), ev.public_report(arms, dict(status="completed", completed_seeds=len(done))))
        receipt = {str(p.relative_to(out)):digest(p) for p in sorted(out.rglob("*"))
                   if p.is_file() and p.suffix in (".json",".pt") and p.name not in ("progress.json","receipt.json")}
        ev.write_json(out/"receipt.json", dict(signed=False, sha256=receipt))
        progress("completed")
        print(ev.BENCHMARK, "development only, qualified seeds:", result["qualified_seeds"], "/", len(done), flush=True)
    except BaseException as exc:
        progress("cancelled" if isinstance(exc, (KeyboardInterrupt, SystemExit)) else "failed")
        raise


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--out", required=True, type=Path)
    ap.add_argument("--seeds", default="0,1,2")
    ap.add_argument("--sites", type=int, default=100)
    ap.add_argument("--iters", type=int, default=120)
    ap.add_argument("--eps", type=int, default=12)
    ap.add_argument("--minutes", type=int, default=60)
    ap.add_argument("--every", type=int, default=40)
    ap.add_argument("--fleet", type=int, default=3)
    ap.add_argument("--workers", type=int, default=6)
    ap.add_argument("--resume", action="store_true")
    ap.add_argument("--crossed", action="store_true")
    a = ap.parse_args()
    a.seeds = [int(s) for s in a.seeds.split(",")]
    if min(a.seeds)<0 or len(set(a.seeds)) != len(a.seeds) or not 1 <= a.sites <= len(ev.DEV):
        ap.error("use distinct nonnegative training seeds, 1–100 development sites")
    if (a.eps % 6 or min(a.eps, a.iters, a.every) <= 0 or a.eps*a.iters > 1000000
            or not 10 <= a.minutes <= 480 or not 1 <= a.fleet <= 6):
        ap.error("use multiples of six episodes, positive counts, 10–480 min and 1–6 robots")
    if os.environ.get("CUDA_VISIBLE_DEVICES") != "":
        ap.error("set CUDA_VISIBLE_DEVICES='' for the CPU-only development study")
    ev.configure()
    import torch
    torch.set_num_threads(1)
    torch.use_deterministic_algorithms(True)
    config = json.loads(json.dumps(dict(recipe(a), crossed=a.crossed), allow_nan=False))
    out = a.out
    out.mkdir(parents=True, exist_ok=True)
    with (out/".lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        if a.resume:
            if (out/"receipt.json").exists() or json.loads((out/"recipe.json").read_text()) != config:
                ap.error("finished study or changed recipe; choose a fresh output")
        elif any(p.name != ".lock" for p in out.iterdir()):
            ap.error("fresh output required")
        else:
            ev.write_json(out/"recipe.json", config)
        def terminate(signum, frame):
            raise SystemExit(128 + signum)
        signal.signal(signal.SIGTERM, terminate)
        study(a, out, config)


if __name__ == "__main__":
    main()
