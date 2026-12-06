"""Simulated per-sensor telemetry from the patrol sim, as a versioned stream.

One JSON line per event, per rover, from fsp_patrol/env.py (Patrol(..., telemetry=list)). The first line is a header
with the schema id, the parameters and where each came from. Events:
  move / stay / charge  position (m, site frame), odometry (m), battery (Wh), comms state (lte or lora)
  hit                   a sensor saw a real intruder: sensor, fence segment, range (m); mics add doa_deg (bearing
                        with noise) and true_deg. No audio exists, simulated or stored: the mic array is a bearing model.
  false_alert           a sensor alert with nothing there, attributed to a sensor in proportion to its assumed rate
  slip_caught / stuck   IMU slip guard caught a slip and backed off / the rover got stuck anyway
  stranded              battery empty away from a charger
  (0.2) intruder_arrive / detect / confirm / intruder_leave   every intruder's life, so detection can be recomputed offline
  (0.2) decide          each decision: candidates, choice, battery margin after it, and for a learned policy the chosen
                        probability and the entropy of its choice (the input of an offline "about to break" check)
  (0.2) move            adds wh_pred (energy model) and wh_used (with faults): predicted vs actual energy
  (0.2) hit             adds p, the detection probability the sim used for that look (the sensor's confidence proxy)
  (0.2) end             the episode summary the sim computed, so an offline scorer can be checked against it
Everything is SIM. The detector trains on camera frames only; mics, radar, lidar, IMU, battery and comms here are
behavioural models with assumed numbers until field logs replace them.
"""
import hashlib, json, math, os

import numpy as np

import env as E

SCHEMA = "fsp.patrol-telemetry/0.2"
STREAMS = {   # what each stream is and how it is made; the detector only ever sees "camera"
    "camera": {"type": "RGB synthetic (three.js renders)", "model": "trains and tests the detector; in the patrol sim a hit probability per look (day, night) and a false-alarm rate per hour"},
    "mics": {"type": "audio direction of arrival, synthetic", "model": "bearing to the source plus Gaussian error; no waveform is simulated or stored"},
    "radar": {"type": "event model", "model": "hit probability by range and line of sight; no point cloud or Doppler"},
    "lidar": {"type": "event model", "model": "hit probability by range and line of sight; no point cloud"},
    "imu": {"type": "event model", "model": "slip guard: a share of slips is caught before the rover gets stuck"},
    "odometry": {"type": "graph distance", "model": "metres driven along the route graph, no drift"},
    "battery": {"type": "energy model", "model": "Wh per edge by surface, idle and sensor draw, charging at chargers"},
    "comms": {"type": "2-state model", "model": "LTE with a LoRa fallback; drop and recover probabilities per decision"},
}


def param_sources(sources=None):
    """Every telemetry-relevant parameter with its value and source (assumed unless a caller says otherwise)."""
    src = dict(sources or {}); c = E.CFG; out = {}
    for k in ("camera", "mics", "radar", "lidar"):
        if k in c["sensors"]:
            v = c["sensors"][k]
            out[f"{k}.p_day_night"] = {"value": list(v["p"]), "source": src.get(f"{k}.p_day") or "assumed"}
            out[f"{k}.false_alarms_per_h"] = {"value": v["fa_h"], "source": src.get(f"{k}.fa_h") or "assumed"}
            out[f"{k}.range_m"] = {"value": v["range"], "source": "assumed"}
    out["imu.slip_guard_factor"] = {"value": c["imu_slip_guard"], "source": "assumed"}
    out["battery.capacity_wh"] = {"value": c["battery_wh"], "source": "assumed"}
    for k, v in c["telemetry"].items():
        out[k] = {"value": v, "source": "assumed"}
    return out


def record(policy, sites, rovers, kit, path, sources=None, layout="v2", strategy="learned"):
    """Run one episode per site with telemetry on, write the jsonl stream, return (sha256, events per site)."""
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    head = {"schema": SCHEMA, "label": "SIM", "rovers": rovers, "kit": list(kit) + ["imu", "odometry", "battery", "comms"], "sites": list(sites),
            "streams": STREAMS, "params": param_sources(sources), "layout": layout, "strategy": strategy, "episode_seed": "= site seed", "note": "simulated; the detector trains on camera only; other sensors are behavioural models with assumed numbers"}
    per = {}; head["site_maps"] = {str(sd): site_map(E.Site(sd, layout=layout)) for sd in sites}
    with open(path, "w") as f:
        f.write(json.dumps(head) + "\n")
        for sd in sites:
            tel = []
            env = E.Patrol(E.Site(sd, layout=layout), rovers, seed=sd, sensors=kit, telemetry=tel)
            _, summ = E.run(env, policy)
            tel.append({"t": float(env.t), "r": -1, "ev": "end", "summary": {k: summ[k] for k in ("intruders", "detected", "detect_rate", "ttd_median_s", "wh", "stranded", "stuck", "km")}})
            for e in sorted(tel, key=lambda x: x["t"]):
                f.write(json.dumps({"site": sd, "strategy": strategy, **e}) + "\n")
            per[sd] = tel
    h = hashlib.sha256(open(path, "rb").read()).hexdigest()
    return h, per


def site_map(site):
    """Public geometry of a synthetic site, in grid cells as [x, y]: obstacles (rows of # and .), fence segments,
    key spots, docks."""
    yx = lambda p: [int(p[1]), int(p[0])]
    return {"grid": int(site.G), "cell_m": E.CFG["cell_m"], "obst": ["".join("#" if b else "." for b in row) for row in site.obst],
            "segs": [yx(p) for p in site.segs], "keys": [yx(p) for p in site.keys], "docks": [yx(site.nodes[c]) for c in site.chargers]}


def summarize(per_site, kit, bin_s=1800, horizon_s=None, max_doa=300, max_bat=150, layout="v2"):
    """Small public summary for the hub. Pooled over the recorded sites: per-sensor counts per time bin (real hits and
    false alerts), DoA bearing points with their error, slip/stuck/stranded times. From the first site only: battery per
    rover, odometry, comms share."""
    horizon_s = horizon_s or E.CFG["horizon_s"]; nb = int(math.ceil(horizon_s / bin_s))
    sens = list(kit); sites = list(per_site)
    hits = {k: [0] * nb for k in sens}; fas = {k: [0] * nb for k in sens}
    doa, bat, slips, odo, comm = [], {}, [], {}, {"lte": 0, "lora": 0}
    for n, sd in enumerate(sites):
        for e in per_site[sd]:
            b = min(nb - 1, int(e["t"] // bin_s)); ev = e["ev"]
            if ev == "hit" and e["sensor"] in hits:
                hits[e["sensor"]][b] += 1
                if "doa_deg" in e:
                    err = (e["doa_deg"] - e["true_deg"] + 180) % 360 - 180
                    doa.append([round(e["t"] / 3600, 3), round(e["doa_deg"], 1), round(err, 1)])
            elif ev == "false_alert" and e["sensor"] in fas:
                fas[e["sensor"]][b] += 1
            elif ev in ("slip_caught", "stuck", "stranded"):
                slips.append([round(e["t"] / 3600, 3), e["r"], ev])
            if n == 0 and "bat_wh" in e:
                bat.setdefault(str(e["r"]), []).append([round(e["t"] / 3600, 3), round(e["bat_wh"], 1)])
                odo[str(e["r"])] = round(e["odom_m"] / 1000, 3); comm[e["comms"]] = comm.get(e["comms"], 0) + 1
    thin = lambda xs, n: xs if len(xs) <= n else [xs[int(i * (len(xs) - 1) / (n - 1))] for i in range(n)]
    tot = sum(comm.values()) or 1
    first = per_site[sites[0]] if sites else []
    stale = [[round(e["t"] / 3600, 2), e["stale_min"]] for e in first if e["ev"] == "stale"]
    tracks = {}
    for e in first:
        if e["ev"] == "move":
            tracks.setdefault(str(e["r"]), []).append([round(e["x_m"] / E.CFG["cell_m"], 1), round(e["y_m"] / E.CFG["cell_m"], 1)])
    return {"label": "SIM", "schema": SCHEMA, "sites": sites, "bin_h": bin_s / 3600, "hits_per_bin": hits, "false_alerts_per_bin": fas,
            "doa": thin(doa, max_doa), "doa_sigma_deg_assumed": E.CFG["telemetry"]["doa_sigma_deg"],
            "battery": {r: thin(v, max_bat) for r, v in bat.items()}, "battery_wh": E.CFG["battery_wh"], "slips": slips,
            "odometry_km": odo, "comms_share": {k: round(v / tot, 3) for k, v in comm.items()},
            "map": site_map(E.Site(sites[0], layout=layout)) if sites else None, "stale_min": thin(stale, 40), "tracks": {r: thin(v, 250) for r, v in tracks.items()}}


def score_stream(path):
    """Offline scorer: recompute the headline numbers of each episode from the stream alone, and check them against the
    summary the sim wrote at the end. Also the policy's confidence profile and the energy model's error."""
    per = {}
    with open(path) as f:
        head = json.loads(f.readline())
        for line in f:
            e = json.loads(line); per.setdefault(e["site"], []).append(e)
    out = {"schema": head.get("schema"), "sites": {}, "agree": True}
    P, H, err = [], [], []
    for sd, evs in per.items():
        arr = {e["iid"] for e in evs if e["ev"] == "intruder_arrive"}; det = {e["iid"]: e for e in evs if e["ev"] == "detect" and e["iid"] in arr}
        ttd = sorted(e["ttd_s"] for e in det.values()); wh = sum(e.get("wh_used", 0.0) for e in evs if e["ev"] == "move")
        end = next((e["summary"] for e in evs if e["ev"] == "end"), {})
        P += [e["p"] for e in evs if e["ev"] == "decide" and "p" in e]; H += [e["H_bits"] for e in evs if e["ev"] == "decide" and "H_bits" in e]
        err += [e["wh_used"] - e["wh_pred"] for e in evs if e["ev"] == "move" and "wh_pred" in e]
        rec = {"intruders": len(arr), "detected": len(det), "detect_rate": round(len(det) / len(arr), 3) if arr else None,
               "ttd_median_s": round(float(np.median(ttd)), 0) if ttd else None, "end": end}
        rec["agree"] = rec["intruders"] == end.get("intruders") and rec["detected"] == end.get("detected")
        out["agree"] &= rec["agree"]; out["sites"][str(sd)] = rec
    q = lambda x: [round(float(v), 4) for v in np.quantile(x, [.05, .5, .95])] if x else None
    out["decision_p"] = q(P); out["decision_entropy_bits"] = q(H); out["energy_model_error_wh"] = q(err)
    out["low_confidence_share"] = round(float(np.mean(np.asarray(P) < 0.5)), 3) if P else None
    return out
