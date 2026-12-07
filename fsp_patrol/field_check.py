"""Sim as assumed against sim as fielded: how far the defaults are from a real robot, and which upgrade closes the gap.

    python3 fsp_patrol/field_check.py --field ~/fsp-private/field.json [--sites 25] [--eps 2] [--cell 2.5] [--pipeline run-id]

--field is a private calibration file ({"source": ..., "measured": {...}, "cfg": {...}}, see env.py: FSP_FIELD). Its
numbers come from a robot's own logs and never go into the repo. Every variant runs the ground-station rule on the same
sites and intruder arrivals; vs_fielded is a site-paired bootstrap against the robot as fielded. The upgrades are
ASSUMED effects on the measured camera model (pixels on target), not measurements:

  HD720 full frame   1.9x the pixels on a person (the camera's 720-row mode, the detector run on the whole frame)
  HD1080 tiled       2.9x (1080 rows, the frame cut into detector-sized tiles)
  small-object model the detector reaches half its score at 0.65x the pixel height (a model trained for far people)
  mast               camera at 1 m instead of the robot's own height

--cell 2.5 halves the grid cell: a camera that reaches only a few metres needs a finer site than the default 5 m cells,
where the nearest stop is 5 m from the fence and the next 20 m. Results are posted members-only (calibration numbers are
private); without hub credentials they are only written to --out.
"""
import argparse, copy, json, os, sys, time
from concurrent.futures import ProcessPoolExecutor

HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
import numpy as np
import env as E
import zoo as Z

try:
    sys.path.insert(0, os.path.join(HERE, "..", "runner")); import hj
except Exception:
    hj = None

SCHEMA = "fsp.field-check/0.1"
_F = {}


def variants(cp):
    up = lambda **k: {"camera_px": dict(cp, **k)}
    hd1080, small = cp["f_px"] * 2.87, cp["px50"] * 0.65
    return [("assumed", "Sim as assumed (defaults)", None, ["camera", "radar", "lidar"]),
            ("fielded", "As fielded (field calibration)", {}, ["camera", "lidar"]),
            ("fielded_radar", "As fielded + radar", {}, ["camera", "radar", "lidar"]),
            ("hd720", "+ HD720, detector on the full frame", up(f_px=cp["f_px"] * 1.915), ["camera", "lidar"]),
            ("hd1080", "+ HD1080, tiled detector", up(f_px=hd1080), ["camera", "lidar"]),
            ("small", "+ small-object detector", up(px50=small), ["camera", "lidar"]),
            ("hd1080_small", "+ HD1080 tiled + small-object detector", up(f_px=hd1080, px50=small), ["camera", "lidar"]),
            ("hd1080_small_mast", "+ HD1080 tiled + small-object + 1 m mast", dict(up(f_px=hd1080, px50=small), relief={"eye_m": 1.0}), ["camera", "lidar"]),
            ("speed1", "As fielded, 1 m/s speed cap", {"v_cap": 1.0}, ["camera", "lidar"]),
            ("nolook", "As fielded, no stop to look", {"look_s": 0.0}, ["camera", "lidar"])]


def cfg_for(F, mod, cell):
    c = copy.deepcopy(E.CFG)
    if cell:
        c["cell_m"] = float(cell); c["grid"] = int(round(E.CFG["grid"] * E.CFG["cell_m"] / c["cell_m"]))   # same site size in metres
    if mod is not None:
        E._merge(c, copy.deepcopy(F["cfg"])); E._merge(c, copy.deepcopy(mod))
    return c


def _init(F):
    _F["F"] = F


def _ep(job):
    k, sd, e, cell, terrain = job; F = _F["F"]; _, _, mod, kit = variants(F["cfg"]["camera_px"])[k]
    c = cfg_for(F, mod, cell); site = E.Site(sd, cfg=c, layout="v2", terrain=terrain)
    s = E.run(E.Patrol(site, 3, seed=sd * 10 + e, sensors=kit, cfg=c), Z.policy_for("rule"))[1]
    return k, sd, s


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--field", default=os.environ.get("FSP_FIELD")); ap.add_argument("--sites", type=int, default=25)
    ap.add_argument("--eps", type=int, default=2); ap.add_argument("--cell", type=float, default=2.5); ap.add_argument("--terrain", type=int, default=0)
    ap.add_argument("--out", default=os.path.expanduser("~/fsp-field")); ap.add_argument("--pipeline", default=None)
    a = ap.parse_args()
    if not a.field or not os.path.exists(a.field):
        print("[field] no calibration file (--field or FSP_FIELD): nothing to check"); return
    F = json.load(open(a.field)); V = variants(F["cfg"]["camera_px"]); t0 = time.time(); os.makedirs(a.out, exist_ok=True)
    sites = list(range(700, 700 + a.sites))
    jobs = [(k, sd, e, a.cell, a.terrain) for k in range(len(V)) for sd in sites for e in range(a.eps)]
    n = int(os.environ.get("ZOO_WORKERS", str(max(1, min(16, (os.cpu_count() or 2) - 1)))))
    with ProcessPoolExecutor(n, initializer=_init, initargs=(F,)) as ex:
        R = list(ex.map(_ep, jobs, chunksize=2))
    by = {k: [(sd, s) for kk, sd, s in R if kk == k] for k in range(len(V))}
    pooled = lambda k: [{"detected": sum(s["detected"] for sd_, s in by[k] if sd_ == sd), "intruders": sum(s["intruders"] for sd_, s in by[k] if sd_ == sd)} for sd in sites]
    rows = []
    for k, (key, label, mod, kit) in enumerate(V):
        S = [s for _, s in by[k]]; d = sum(s["detected"] for s in S); n_ = sum(s["intruders"] for s in S)
        ttd = [t for s in S for t in s.get("ttd_s", [])]
        cp = (cfg_for(F, mod, a.cell).get("camera_px") if mod is not None else None)
        rows.append({"key": key, "label": label, "kit": "+".join(kit), "found": round(d / max(n_, 1), 3), "intruders": n_,
                     "ttd_median_s": round(float(np.median(ttd)), 0) if ttd else None, "km_per_shift": round(float(np.mean([s["km"] for s in S])), 1),
                     "fence_unwatched": round(float(np.mean([s["stale_share"] for s in S])), 3),
                     "camera_reach_m": round(E.cam_px_range(cp), 1) if cp else E.CFG["sensors"]["camera"]["range"],
                     "vs_fielded": Z.paired_diff(pooled(k), pooled(1)) if k != 1 else None})
        print(f"[field] {label:44s} found {rows[-1]['found']:6.1%}  reach {rows[-1]['camera_reach_m']:5.1f} m  ttd {rows[-1]['ttd_median_s']}  km {rows[-1]['km_per_shift']}", flush=True)
    fc = cfg_for(F, {}, None); A0 = E.CFG
    params = [   # what the sim assumed against what the field calibration says, one row per parameter it changed
        {"key": "camera_reach_m", "name": "Camera reach for a standing person", "unit": "m", "assumed": A0["sensors"]["camera"]["range"],
         "field": round(E.cam_px_range(fc["camera_px"]), 1) if fc.get("camera_px") else None},
        {"key": "speed_mps", "name": "Driving speed on paving", "unit": "m/s", "assumed": A0["surfaces"]["paving"][0],
         "field": min(A0["surfaces"]["paving"][0], fc.get("v_cap") or 1e9)},
        {"key": "eye_m", "name": "Camera height", "unit": "m", "assumed": A0["relief"]["eye_m"], "field": fc["relief"]["eye_m"]},
        {"key": "look_s", "name": "Stop to look at each point", "unit": "s", "assumed": A0.get("look_s", 0.0), "field": fc.get("look_s", 0.0)},
        {"key": "idle_w", "name": "Power standing", "unit": "W", "assumed": A0["idle_w"], "field": fc["idle_w"]},
        {"key": "drive_w", "name": "Extra power driving on paving", "unit": "W", "assumed": A0["surfaces"]["paving"][1], "field": fc["surfaces"]["paving"][1]},
        {"key": "lidar_m", "name": "Lidar range", "unit": "m", "assumed": A0["sensors"]["lidar"]["range"], "field": fc["sensors"]["lidar"]["range"]}]
    params = [p for p in params if p["field"] is not None and p["field"] != p["assumed"]]
    out = {"schema": SCHEMA, "label": "SIM", "source": F.get("source"), "measured": F.get("measured"), "params": params, "sites": f"{sites[0]}-{sites[-1]}, {a.eps} shifts each, {a.cell} m cells",
           "rows": rows, "minutes": round((time.time() - t0) / 60, 1),
           "note": "As fielded uses the field calibration; the upgrades are assumed effects on its measured camera model. Site-paired bootstrap against as fielded."}
    json.dump(out, open(os.path.join(a.out, "field_check.json"), "w"), indent=1)
    print(f"[field] done in {out['minutes']} min; written {os.path.join(a.out, 'field_check.json')}", flush=True)
    if hj and os.environ.get("HJ_URL") and os.environ.get("HJ_RUNNER_TOKEN"):
        try:
            run = hj.Hub().start_run("sim against the field", kind="train", visibility="private", suite_id="fsp/patrol-sim", track=False,
                                     config={"recipe": "field-check", "source": "synthetic", "pipeline_run_ref": a.pipeline, "sites": a.sites})
            pub = {k: v for k, v in out.items() if k not in ("source", "measured")}   # which robot and how it was measured stay local
            run.finish("done", {"label": "SIM", "source": "synthetic", "kind": "field_check", "field_check": pub})
            print(f"[field] posted {run.id} (members-only)", flush=True)
        except Exception as e:
            print("[field] posting failed:", e)


if __name__ == "__main__":
    main()
