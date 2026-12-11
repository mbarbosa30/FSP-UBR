"""Race a finished policy against the loop on a site that was not in training. No training.

Two bodies, same seeds: the fielded tracked kit (the field file's central values, when one
is given) and the walking platform. The walker is not a training body. Aggregate rates only.
"""
import argparse
import json
import os

import torch

import env as E
import train
import twin as TW


def _width():
    env = E.Patrol(E.Site(1), 1, seed=1, sensors=["camera"])
    return int(env.obs(0).shape[1])


def match_policy(nf):
    """Set body, ears and the residual prior so a patrol observation has width nf."""
    for body in ("1", "0"):
        for audio in ({"listen": True}, None):
            for prior in (True, False):
                os.environ["FSP_BODY"] = body
                E.AUDIO_DEFAULT = audio
                E.PRIOR = prior
                if _width() == nf:
                    return
    raise SystemExit(f"policy input width {nf} matches no patrol observation")


def _copy_cfg():
    import copy
    return copy.deepcopy(E.CFG)


def fielded_cfg(field_path):
    cfg = _copy_cfg()
    if field_path and os.path.isfile(field_path):
        E._merge(cfg, E.field_cfg(json.load(open(field_path))))
    return cfg


def walker():
    import specs
    cfg, kit, _rovers, notes = specs.build({"platform": "go2"}, {})
    return cfg, kit, notes


def _race(pols, site, kit, cfg, rovers, seeds):
    return TW.race(pols, site, kit, rovers=(rovers,), seeds=seeds, cfg=cfg)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--site", required=True)
    ap.add_argument("--policy", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--seeds", type=int, default=12)
    ap.add_argument("--rovers", type=int, default=3)
    ap.add_argument("--kit", default="camera,radar,lidar,mics")
    ap.add_argument("--field", default=os.environ.get("FSP_FIELD", ""))
    ap.add_argument("--detector-eval", default="")
    ap.add_argument("--audio-eval", default="")
    ap.add_argument("--budget", default=os.environ.get("FP_BUDGET", "5"))
    a = ap.parse_args()
    if train.E is not E:
        raise SystemExit("race and trainer do not share the simulator")
    if a.detector_eval:
        train.camera_from_detector(a.detector_eval, a.budget)
    if a.audio_eval:
        train.mics_from_audio(a.audio_eval)
    loaded = TW.load(a.site)
    if not loaded:
        raise SystemExit("site twin did not load")
    site, _n, _kit = loaded
    sd = torch.load(a.policy, map_location="cpu")
    nf = int(sd["pi.0.weight"].shape[1])
    match_policy(nf)
    net = train.Net(nf=nf)
    net.load_state_dict(sd)
    net.eval()
    pol = train.act(net, greedy=False, seed=13)
    pols = {"learned": pol, "ubr_loop": train.E.shielded(train.E.policy_loop)}
    kit = [s for s in a.kit.split(",") if s]
    wcfg, wkit, wnotes = walker()
    bodies = {
        "fielded": {"kit": kit, "field": bool(a.field and os.path.isfile(a.field)), "platform": "tracked",
                    "race": _race(pols, site, kit, fielded_cfg(a.field), a.rovers, a.seeds)},
        "walker": {"kit": wkit, "field": False, "platform": "go2", "assumed": True, "notes": wnotes,
                   "race": _race(pols, site, wkit, wcfg, a.rovers, a.seeds)},
    }
    for row in bodies.values():
        row["verdict"] = TW.verdict(row["race"])
    os.makedirs(a.out, exist_ok=True)
    body = {"label": "SIM", "paired_seeds": True, "trained_on_site": False, "policies": list(pols),
            "rovers": a.rovers, "seeds": a.seeds, "bodies": bodies,
            "interval": "Clopper-Pearson on detections over intruders, same seeds for the learned policy and the loop"}
    with open(os.path.join(a.out, "race.json"), "w") as f:
        json.dump(body, f, indent=1)
    brief = {}
    for name, row in bodies.items():
        brief[name] = {p: {n: {"detect_rate": v["detect_rate"], "ci95_clopper": v.get("ci95_clopper")}
                           for n, v in row["race"][p].items()} for p in row["race"]}
    print(json.dumps(brief))


if __name__ == "__main__":
    main()
