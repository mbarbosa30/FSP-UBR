"""Headline comparison across training seeds.

Each seed is its own patrol. This script copies the median seed's weights to
policy.pt (the middle rate, not the best) and, when a held-out site is given,
races every seed against the loop and the mixed-strategy patrol on that site.
Those races do not replace the checkpoint.
"""
import argparse
import hashlib
import json
import os
import re
import shutil
from pathlib import Path

import patrol_gates as PG


def _rate(ev):
    learned = ev.get("learned") or {}
    return learned.get("detect_rate")


# The scorecard and the later stages read the patrol directory, not seed-N.
_PUBLISH = ("eval.json", "telemetry.jsonl", "telemetry_rule.jsonl", "decision.json", "history.json",
            "fsp-manifest-patrol.json", "fsp-manifest-patrol.json.sig")


def _publish(src_dir, patrol_out):
    if os.path.abspath(src_dir) == os.path.abspath(patrol_out):
        return
    for name in _PUBLISH:
        src = os.path.join(src_dir, name)
        if not os.path.isfile(src):
            continue
        dest = os.path.join(patrol_out, name)
        shutil.copyfile(src, dest + ".tmp")
        os.replace(dest + ".tmp", dest)


def _check_directories(directories, expected_seeds):
    seeds = expected_seeds.split(",") if isinstance(expected_seeds, str) else list(expected_seeds)
    if not seeds or any(not re.fullmatch(r"0|[1-9][0-9]*", str(seed)) for seed in seeds):
        raise SystemExit("[seeds] expected a nonempty list of nonnegative integer seeds")
    expected = {f"seed-{seed}" for seed in seeds}
    if len(expected) != len(seeds):
        raise SystemExit("[seeds] duplicate training seed requested")
    actual = {d.name for d in directories}
    if actual != expected:
        raise SystemExit(f"[seeds] missing {sorted(expected - actual)}, unexpected {sorted(actual - expected)}")


def _check_evaluation(seed, ev, policy):
    if not isinstance(ev, dict) or type(ev.get("train_seed")) is not int or ev["train_seed"] != seed:
        raise SystemExit(f"[seeds] seed-{seed} has a missing or mismatched train_seed")
    learned = ev.get("learned")
    rate = learned.get("detect_rate") if isinstance(learned, dict) else None
    if type(rate) not in (int, float) or not 0 <= rate <= 1:
        raise SystemExit(f"[seeds] seed-{seed} has no usable detect_rate")
    # Current trainers record the evaluated checkpoint digest in both sections.
    digest = None
    for section in ("patrol_decision", "data_card"):
        metadata = ev.get(section, {})
        if not isinstance(metadata, dict):
            raise SystemExit(f"[seeds] seed-{seed} has invalid {section} metadata")
        weights = metadata.get("evaluated_weights")
        if weights is not None:
            digest = digest or hashlib.sha256(policy.read_bytes()).hexdigest()
            if not isinstance(weights, dict) or weights.get("sha256") != digest:
                raise SystemExit(f"[seeds] seed-{seed} policy.pt does not match eval.json")


def collect(patrol_out, expected_seeds=None):
    """Validate the full requested set before publishing. Legacy callers may auto-discover."""
    directories = sorted(Path(patrol_out).glob("seed-*"))
    strict = expected_seeds is not None
    if strict:
        _check_directories(directories, expected_seeds)
    rows = []
    for directory in directories:
        path, policy = directory / "eval.json", directory / "policy.pt"
        if strict:
            if directory.is_symlink() or (directory / ".training").exists():
                raise SystemExit(f"[seeds] unverified or unfinished {directory.name}")
            for artifact in (path, policy):
                if artifact.is_symlink() or not artifact.is_file() or not artifact.stat().st_size:
                    raise SystemExit(f"[seeds] missing or invalid {artifact}")
        elif not path.is_file() or not policy.is_file():
            continue
        seed = int(directory.name.split("-", 1)[1])
        try:
            ev = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError) as exc:
            if not strict:
                raise
            raise SystemExit(f"[seeds] invalid {path}: {exc}") from exc
        if strict:
            _check_evaluation(seed, ev, policy)
        rows.append({"seed": seed, "detect_rate": _rate(ev), "policy": str(policy),
                     "stackelberg": (ev.get("stackelberg") or {}).get("detect_rate"),
                     "loop_sites": "procedural headline sites in that seed's eval.json", "label": "SIM"})
    if not strict and not rows and os.path.isfile(os.path.join(patrol_out, "policy.pt")):
        ev_path = Path(patrol_out) / "eval.json"
        ev = json.loads(ev_path.read_text(encoding="utf-8")) if ev_path.is_file() else {}
        rows.append({"seed": ev.get("train_seed", 0), "detect_rate": _rate(ev),
                     "policy": os.path.join(patrol_out, "policy.pt"),
                     "stackelberg": (ev.get("stackelberg") or {}).get("detect_rate"), "label": "SIM"})
    median = PG.median_seed(rows)
    if median is None:
        raise SystemExit("[seeds] no training seed produced a policy")
    dest = os.path.join(patrol_out, "policy.pt")
    src_dir = os.path.dirname(median["policy"])
    if os.path.abspath(median["policy"]) != os.path.abspath(dest):
        shutil.copyfile(median["policy"], dest + ".tmp")
        os.replace(dest + ".tmp", dest)
    _publish(src_dir, patrol_out)
    return rows, median


def _load(path):
    import torch
    import race_heldout as RH
    import train

    sd = torch.load(path, map_location="cpu")
    nf = int(sd["pi.0.weight"].shape[1])
    RH.match_policy(nf)
    net = train.Net(nf=nf)
    net.load_state_dict(sd)
    net.eval()
    return train.act(net, greedy=False, seed=13)


def _tally(policy, site, kit, cfg, rovers, seeds):
    import env as E

    found = intr = 0
    for seed in seeds:
        summ = E.run(E.Patrol(site, rovers, seed=seed, sensors=kit, cfg=cfg), policy)[1]
        found += int(summ["detected"])
        intr += int(summ["intruders"])
    return {"detect_rate": round(found / intr, 3) if intr else None, "detected": found, "intruders": intr, "label": "SIM"}


def race(rows, site_path, out, seeds, rovers, sensors):
    import env as E
    import race_heldout as RH

    plan = RH._plan(site_path)
    if plan is None:
        raise SystemExit("[seeds] the held-out site has no plan")
    kit = [s for s in sensors.split(",") if s]
    cfg = E.CFG
    fielded = RH.site_for_body(plan, cfg)
    wcfg, wkit, _notes = RH.walker()
    walker = RH.site_for_body(plan, wcfg)
    seed_list = list(range(8100, 8100 + seeds))
    loop = {
        "fielded": _tally(E.shielded(E.policy_loop), fielded, kit, cfg, rovers, seed_list),
        "walker": _tally(E.shielded(E.policy_loop), walker, wkit, wcfg, rovers, seed_list),
    }
    mixed = {
        "fielded": _tally(E.shielded(E.policy_stackelberg), fielded, kit, cfg, rovers, seed_list),
        "walker": _tally(E.shielded(E.policy_stackelberg), walker, wkit, wcfg, rovers, seed_list),
    }
    raced = []
    for row in rows:
        pol = _load(row["policy"])
        raced.append({"seed": row["seed"], "label": "SIM",
                      "fielded": _tally(pol, fielded, kit, cfg, rovers, seed_list),
                      "walker": _tally(pol, walker, wkit, wcfg, rovers, seed_list)})
        print("[seeds] seed %s fielded %s walker %s" % (row["seed"], raced[-1]["fielded"]["detect_rate"], raced[-1]["walker"]["detect_rate"]), flush=True)
    return {"loop": loop, "stackelberg": mixed, "learned": raced, "seeds_raced": seeds}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--patrol-out", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--expected-seeds", help="Require exactly these comma-separated training seeds")
    ap.add_argument("--site", default="")
    ap.add_argument("--seeds", type=int, default=4)
    ap.add_argument("--rovers", type=int, default=3)
    ap.add_argument("--sensors", default="camera,radar,lidar,mics")
    a = ap.parse_args()
    rows, median = collect(a.patrol_out, expected_seeds=a.expected_seeds)
    if not rows:
        raise SystemExit("[seeds] no training seed produced a policy")
    body = {"label": "SIM", "seeds": [{k: v for k, v in r.items() if k != "policy"} for r in rows],
            "median_seed": median["seed"], "median_detect_rate": median.get("detect_rate"),
            "perception": "SIM detection probabilities from the sensor table. The detector does not run on frames inside a patrol episode.",
            "note": "The checkpoint that continues is the median training seed, not the best. Rates above are that seed's procedural headline. The held-out block, when present, races every seed against the loop and the mixed-strategy patrol."}
    if a.site:
        body["heldout"] = race(rows, a.site, a.out, a.seeds, a.rovers, a.sensors)
    os.makedirs(a.out, exist_ok=True)
    with open(os.path.join(a.out, "seeds.json"), "w", encoding="utf-8") as handle:
        json.dump(body, handle)
    print(json.dumps({"seeds": len(rows), "median_seed": median["seed"]}))


if __name__ == "__main__":
    main()
