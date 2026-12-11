#!/usr/bin/env python3
"""Patrol strategy study: the six new tests, on their own, without waiting for (or touching) a full run.

  1 cost vs efficiency vs capacity vs performance   Wh/km, Wh per detection, detections per rover-hour, Pareto front
  2 much larger areas                                 1x, 4x and ~9x the site area with 3 to 9 rovers
  3 sharper, unexpected terrain                       rough and very rough ground, routes blocked without warning
  4 random exploration ("set them free")              random moves, randomized coverage, information gain, and a
                                                      watching attacker that shows what unpredictability buys
  5 more telemetry (effort per detection)             energy, detours, stuck time and the policy's own doubt
  6 several patrol strategies                         eight strategies on the same sites and intruders

    python3 fsp_patrol/study.py [--policy policy.pt] [--out ~/fsp-study] [--sites 40]

With HJ_URL and HJ_RUNNER_TOKEN set it posts one public run ("patrol strategy study", label SIM) that names the full run in
progress (~/fsp-full/current), so that run's page shows the results at once. The learned policy is the newest one it finds:
tonight's best-so-far checkpoint (policy_best.pt) if the patrol stage is training, else the last finished one. Read only:
it never writes into a full run's folder. Parallel on all CPU cores but one (ZOO_WORKERS to change).
"""
import argparse, glob, json, os, sys, time

HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
import env as E
import zoo as Z

try:
    sys.path.insert(0, os.path.join(HERE, "..", "runner")); import hj
except Exception:
    hj = None


def find_policy():
    home = os.path.expanduser("~/fsp-full")
    cands = glob.glob(os.path.join(home, "current", "patrol*", "policy_best.pt")) + glob.glob(os.path.join(home, "current", "patrol*", "policy.pt")) \
        + glob.glob(os.path.join(home, "*", "patrol*", "policy.pt")) + glob.glob(os.path.expanduser("~/fsp-patrol*/policy.pt"))
    cands = [c for c in cands if os.path.getsize(c) > 0]
    return max(cands, key=os.path.getmtime) if cands else None


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--policy", default=None); ap.add_argument("--out", default=os.path.expanduser("~/fsp-study"))
    ap.add_argument("--sites", type=int, default=40); ap.add_argument("--attack-sites", type=int, default=12); ap.add_argument("--size-sites", type=int, default=8)
    ap.add_argument("--terrain-sites", type=int, default=16); ap.add_argument("--rovers", type=int, default=3)
    ap.add_argument("--pipeline", default=None, help="full-run id to show the results on (default: the one in ~/fsp-full/current)")
    ap.add_argument("--sizes", default="48x3,96x3,96x6,144x6,144x9"); ap.add_argument("--no-learned", action="store_true")
    a = ap.parse_args(); os.makedirs(a.out, exist_ok=True); t0 = time.time()
    learned, pol_note, kit = None, "no learned policy (rule and the other strategies only)", ["camera", "radar", "lidar"]
    pth = None if a.no_learned else (a.policy or find_policy())
    if pth:
        import torch
        sd = torch.load(pth, map_location="cpu"); nf = sd["pi.0.weight"].shape[1]
        if nf - E.BODY_NF in (E.Patrol.NF, E.Patrol.NF + 1, E.Patrol.NF + E.AUDIO_NF, E.Patrol.NF + E.AUDIO_NF + 1):
            os.environ["FSP_BODY"] = "1"; nf -= E.BODY_NF
        if nf in (E.Patrol.NF + 1, E.Patrol.NF + E.AUDIO_NF + 1):   # trained as a residual policy: the rule's pick is its last input
            E.PRIOR = True; nf -= 1
        if nf == E.Patrol.NF + E.AUDIO_NF:   # trained listening: the same ears in the study
            E.AUDIO_DEFAULT = {"listen": True}; kit = kit + ["mics"]
        elif nf != E.Patrol.NF:
            print(f"[study] {pth}: {nf} input features, this code expects {E.Patrol.NF} or {E.Patrol.NF + E.AUDIO_NF}; skipping the learned policy")
            sd = None
        if sd is not None:
            learned = Z.Learned(sd, seed=11, audio=E.AUDIO_DEFAULT)
            pol_note = f"{os.path.basename(os.path.dirname(pth))}/{os.path.basename(pth)}, saved {time.strftime('%Y-%m-%d %H:%M', time.localtime(os.path.getmtime(pth)))}"
    print(f"[study] learned policy: {pol_note}; kit {kit}", flush=True)
    sizes = tuple(tuple(int(v) for v in x.split("x")) for x in a.sizes.split(",") if x.strip())
    zoo = Z.run_zoo(kit, rovers=a.rovers, learned=learned, sites=range(300, 300 + a.sites), attack_sites=range(400, 400 + a.attack_sites),
                    sizes=sizes, size_sites=range(500, 500 + a.size_sites), terrain_sites=range(600, 600 + a.terrain_sites))
    zoo["policy"] = pol_note
    cert = Z.certificate(zoo, "learned" if learned is not None else "rule")
    for nm, h in zoo["headline"].items():
        ad = zoo["attacker"][nm]
        print(f"[study] {nm:11s} detect {h['detect_rate']} coverage {h['coverage']} attack windows {ad['exploitability']} route bits {ad['route_entropy_bits']} "
              f"Wh/det {h['wh_per_detection']} vs rule {(h.get('vs_rule') or {}).get('verdict', '-')}", flush=True)
    for r in zoo["terrain"]:
        if r["strategy"] in ("rule", "learned"):
            print(f"[study] terrain {r['terrain']} {r['strategy']:8s} detect {r['detect_rate']} stuck/6h {r['stuck_per_6h']} detours/6h {r['detours_per_6h']} Wh/det {r['wh_per_detection']}", flush=True)
    out = {"label": "SIM", "assumed_parameters": True, "zoo": zoo, "certificate": cert, "minutes": round((time.time() - t0) / 60, 1)}
    json.dump(out, open(os.path.join(a.out, "study.json"), "w"), indent=1)
    print(f"[study] done in {out['minutes']} min; written {os.path.join(a.out, 'study.json')}", flush=True)
    if hj and os.environ.get("HJ_URL") and os.environ.get("HJ_RUNNER_TOKEN"):
        pipe = a.pipeline
        try:
            pipe = pipe or json.load(open(os.path.expanduser("~/fsp-full/current/pipeline.json"))).get("run_id")
        except Exception:
            pass
        try:
            hub = hj.Hub(); rid = hub.start_run("patrol strategy study (six new tests)", kind="train", visibility="public", suite_id="fsp/patrol-sim", track=False,
                                               config={"recipe": "study", "source": "synthetic", "pipeline_run": pipe, "policy": pol_note, "kit": kit, "rovers": a.rovers, "assumed_parameters": True})
            run = rid   # start_run returns a Run; track=False leaves the pipeline's own current-run pointer alone
            run.finish("done", {"label": "SIM", "source": "synthetic", "kind": "study", "zoo": zoo, "certificate": cert, "pipeline_run": pipe})
            print(f"[study] posted {getattr(run, 'id', rid)}" + (f", shown on {pipe}" if pipe else ""), flush=True)
        except Exception as e:
            print("[study] posting failed:", e)


if __name__ == "__main__":
    main()
