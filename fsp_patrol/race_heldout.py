"""Race a finished policy against the loop on a site that was not in training. No training.

Two bodies, same seeds: the fielded tracked kit (the field file's central values, when one
is given) and the walking platform. The walker is not a training body. Aggregate rates only.
"""
import argparse
import json
import os

import torch

import env as E
import patrol_gates as PG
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


def _hours(race, rovers):
    learned = (race.get("learned") or {}).get(rovers) or (race.get("learned") or {}).get(str(rovers)) or {}
    loop = (race.get("ubr_loop") or {}).get(rovers) or (race.get("ubr_loop") or {}).get(str(rovers)) or {}
    lo = (learned.get("ci95_clopper") or [None])[0]
    return PG.competence_hours(lo, loop.get("detect_rate"))


def _pair(pols, site, kit, cfg, rovers, seed):
    learned = E.run(E.Patrol(site, rovers, seed=seed, sensors=kit, cfg=cfg), pols["learned"])[1]
    loop = E.run(E.Patrol(site, rovers, seed=seed, sensors=kit, cfg=cfg), pols["ubr_loop"])[1]
    return learned, loop


def _aggregate(rows):
    k = sum(int(s["detected"]) for s in rows)
    n = sum(int(s["intruders"]) for s in rows)
    return {"detect_rate": round(k / n, 3) if n else None, "detected": k, "intruders": n,
            "ci95_clopper": TW.clopper_pearson(k, n)}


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
    ap.add_argument("--train-site", default=os.environ.get("FSP_SITE", ""))
    ap.add_argument("--worlds", type=int, default=int(os.environ.get("WORLDS", "0")))
    ap.add_argument("--redteam", action="store_true")
    ap.add_argument("--red-seeds", type=int, default=4)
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
    cam = ["camera"]
    wcfg, wkit, wnotes = walker()
    fcfg = fielded_cfg(a.field)
    cells = {
        "heldout_fielded": {"kit": kit, "field": bool(a.field and os.path.isfile(a.field)), "platform": "tracked",
                            "race": _race(pols, site, kit, fcfg, a.rovers, a.seeds)},
        "heldout_camera": {"kit": cam, "platform": "tracked",
                           "race": _race(pols, site, cam, fcfg, a.rovers, a.seeds)},
        "heldout_walker": {"kit": wkit, "field": False, "platform": "go2", "assumed": True, "notes": wnotes,
                           "race": _race(pols, site, wkit, wcfg, a.rovers, a.seeds)},
    }
    train_site = TW.load(a.train_site) if a.train_site else None
    if train_site:
        ts = train_site[0]
        cells["train_fielded"] = {"kit": kit, "race": _race(pols, ts, kit, fcfg, a.rovers, a.seeds)}
        cells["train_camera"] = {"kit": cam, "race": _race(pols, ts, cam, fcfg, a.rovers, a.seeds)}
        cells["train_walker"] = {"kit": wkit, "platform": "go2", "assumed": True,
                                 "race": _race(pols, ts, wkit, wcfg, a.rovers, a.seeds)}
    competence = {}
    for name, row in cells.items():
        row["verdict"] = TW.verdict(row["race"])
        competence[name] = _hours(row["race"], a.rovers)
    worlds = None
    if a.worlds > 0:
        worlds = {}
        for label, bkit, bcfg in (("fielded", kit, fcfg), ("walker", wkit, wcfg)):
            L, R = [], []
            for s in range(a.worlds):
                ground = ("sand", "mud", "snow", None)[s % 4]
                season = "winter" if ground == "snow" else None
                world = E.Site(9300 + s, cfg=bcfg, layout="v2", terrain=s % 3, ground=ground, season=season)
                learned, loop = _pair(pols, world, bkit, bcfg, a.rovers, 9300 + s)
                L.append(learned); R.append(loop)
            lg, lp = _aggregate(L), _aggregate(R)
            worlds[label] = {"learned": lg, "ubr_loop": lp,
                             "competence_hours": PG.competence_hours((lg.get("ci95_clopper") or [None])[0], lp.get("detect_rate"))}
    red = None
    if a.redteam:
        import scenarios as SC
        rows = []
        for family in ("gap_wait", "charge_window", "decoy_burst", "blind_side", "crawl", "vehicle", "drone", "comms_strike"):
            found_l = found_r = n_l = n_r = 0
            for s in range(a.red_seeds):
                env_l = SC.build(family, 9400 + s, a.rovers, kit)
                env_r = SC.build(family, 9400 + s, a.rovers, kit)
                sl = E.run(env_l, pols["learned"])[1]
                sr = E.run(env_r, pols["ubr_loop"])[1]
                found_l += int(sl["detected"]); n_l += int(sl["intruders"])
                found_r += int(sr["detected"]); n_r += int(sr["intruders"])
            rows.append({"strategy": family,
                         "learned": round(found_l / n_l, 3) if n_l else None,
                         "loop": round(found_r / n_r, 3) if n_r else None})
        red = {"rows": rows, "gate": PG.redteam_gate(rows), "label": "SIM"}
    os.makedirs(a.out, exist_ok=True)
    body = {"label": "SIM", "paired_seeds": True, "trained_on_site": False, "policies": list(pols),
            "rovers": a.rovers, "seeds": a.seeds, "bodies": cells, "competence_hours": competence,
            "worlds": worlds, "redteam": red,
            "interval": "Clopper-Pearson on detections over intruders, same seeds for the learned policy and the loop",
            "note": "competence_hours is 0 when the learned interval already clears the loop, and null when this sample has not. Nothing here trains on the held-out site."}
    with open(os.path.join(a.out, "race.json"), "w") as f:
        json.dump(body, f, indent=1)
    if red:
        with open(os.path.join(a.out, "redteam.json"), "w") as f:
            json.dump(red, f, indent=1)
    if worlds:
        with open(os.path.join(a.out, "worlds.json"), "w") as f:
            json.dump({"label": "SIM", "worlds": a.worlds, "bodies": worlds}, f, indent=1)
    brief = {name: competence[name] for name in competence}
    if red:
        brief["redteam_pass"] = red["gate"]["pass"]
        brief["redteam_worst"] = red["gate"]["worst"]
    print(json.dumps(brief))


if __name__ == "__main__":
    main()
