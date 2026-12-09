"""Where the model diverges from what happened, for one field session (run by gym/field_session.py, or alone).

  python3 gym/divergence.py /data/shared/field/incoming/<session>

Three sources, compared on the robot's clock:
  ours     our detector in shadow mode (shadow/logs/*.jsonl), at the package's own thresholds (shadow/card.json)
  theirs   the robot's own alerts (robot_events.jsonl, from UBR's stack)
  truth    the operator's tags: intruder_start/_end windows (someone was there), false_alarm, missed

Perception, per tagged walk-in: found by both, ours only, theirs only, neither, each share with a 95% interval; outside
walk-ins: alerts per hour from each (false-alarm candidates), and every moment where one alerted and the other did not
(with the clip that holds it, when one was kept).
World, per surface tag: what driving measured (pace, Wh per km, slip, from nav_obs.jsonl) against what the simulator
assumes (fsp_patrol/env.py), as a ratio: the simulator's error on that ground.
Writes <session>/fsp/divergence.json. FIELD numbers, private: the hub gets aggregates only.
"""
import glob, json, math, os, sys
from datetime import datetime

HERE = os.path.dirname(os.path.abspath(__file__))
TIME_KEYS = ("t_ns", "t", "ts", "time", "timestamp", "stamp")
ALERT = ("person", "intru", "alert", "human", "people", "detect")


def wilson(k, n, z=1.96):
    if not n:
        return None
    p = k / n; d = 1 + z * z / n; c = p + z * z / (2 * n); h = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n))
    return [round((c - h) / d, 4), round((c + h) / d, 4)]


def t_of(e):
    for k in TIME_KEYS:
        v = e.get(k)
        if isinstance(v, (int, float)):
            return v / 1e9 if v > 1e14 else v / 1e3 if v > 1e11 else float(v)
        if isinstance(v, str):
            try:
                return datetime.fromisoformat(v.replace("Z", "+00:00")).timestamp()
            except Exception:
                pass
    return None


def jl(p):
    out = []
    for f in sorted(glob.glob(p)):
        for line in open(f, errors="ignore"):
            try:
                out.append(json.loads(line))
            except Exception:
                pass
    return out


def clusters(ts, gap=10.0):
    """Detections within `gap` s of each other are one sighting."""
    out = []
    for t in sorted(ts):
        if out and t - out[-1][1] <= gap:
            out[-1][1] = t
        else:
            out.append([t, t])
    return out


def surfaces_assumed():
    sys.path.insert(0, os.path.join(HERE, "..", "fsp_patrol"))
    try:
        import env as E
        return {k: {"pace_s_per_m": 1 / v[0], "wh_per_km": (v[1] + E.CFG["idle_w"]) / v[0] / 3.6, "stuck_per_100m": v[2]} for k, v in E.CFG["surfaces"].items()}
    except Exception:
        return {}


def main(S):
    shadow = os.path.join(S, "shadow") if glob.glob(os.path.join(S, "shadow", "logs", "*.jsonl")) else os.path.join(S, "fsp", "shadow")
    card = json.load(open(os.path.join(shadow, "card.json"))) if os.path.exists(os.path.join(shadow, "card.json")) else {}
    thr = {k: v["threshold"] for k, v in (card.get("thresholds_at_5_fp_per_1k") or {}).items()}
    ours = [(r["t"], d) for r in jl(os.path.join(shadow, "logs", "*.jsonl")) for d in (r.get("own") or []) if d.get("label") == "person" and d.get("score", 0) >= thr.get("person", 0.5)]
    frames = jl(os.path.join(shadow, "logs", "*.jsonl"))
    theirs_all = [(t_of(e), e) for e in jl(os.path.join(S, "robot_events.jsonl"))]
    ub = os.path.join(S, "ubr-logs", "events.jsonl")
    if os.path.exists(ub):   # UBR's link log: {"ts", "alert": {"alert": motion|person|tilt|..., "level", "label"}}
        theirs_all = [(t_of(e), e) for e in jl(ub) if isinstance(e.get("alert"), dict) and e["alert"].get("level") != "clear" and e["alert"].get("alert") != "link"]
        theirs = [t for t, e in theirs_all if t and (e["alert"].get("alert") == "person" or (e["alert"].get("label") not in (None, "nothing")))]
        their_nothing = sum(1 for t, e in theirs_all if e["alert"].get("label") == "nothing")
    else:
        theirs = [t for t, e in theirs_all if t and any(a in json.dumps(e).lower() for a in ALERT)]; their_nothing = None
    tags = jl(os.path.join(S, "events.jsonl")); walk, opn = [], {}
    for e in tags:
        tg, t = e.get("tag", ""), e.get("t_ns", 0) / 1e9
        if tg == "intruder_start":
            opn["i"] = (t, e.get("arg"))
        elif tg == "intruder_end" and "i" in opn:
            t0, arg = opn.pop("i"); walk.append({"t0": t0, "t1": t, "arg": arg})
    clips = jl(os.path.join(S, "clips.jsonl"))
    def clip_at(t):
        c = next((c for c in clips if c.get("kept") and c["t0"] <= t <= c["t1"]), None); return c.get("id") if c else None
    pad = 10.0
    rows = []
    for w in walk:
        o = any(w["t0"] - 2 <= t <= w["t1"] + 2 for t, _ in ours); th = any(w["t0"] - pad <= t <= w["t1"] + pad for t in theirs)
        rows.append({**w, "ours": o, "theirs": th, "clip": clip_at((w["t0"] + w["t1"]) / 2)})
    n = len(rows); k = lambda f: sum(1 for r in rows if f(r))
    inside = lambda t: any(w["t0"] - pad <= t <= w["t1"] + pad for w in walk)
    o_out = [c for c in clusters([t for t, _ in ours]) if not inside(c[0])]; t_out = [t for t in theirs if not inside(t)]
    hours = max(1e-9, (max([r["t"] for r in frames] or [0]) - min([r["t"] for r in frames] or [0])) / 3600) if frames else None
    disagree = [{"t": round(c[0], 2), "who": "ours only", "clip": clip_at(c[0])} for c in o_out if not any(abs(t - c[0]) <= pad for t in t_out)] + \
               [{"t": round(t, 2), "who": "theirs only", "clip": clip_at(t)} for t in t_out if not any(abs(c[0] - t) <= pad for c in o_out)]
    latencies = (frame.get("latency_ms") for frame in frames)
    lat = sorted(value for value in latencies if type(value) in (int, float) and math.isfinite(value) and value >= 0)
    perception = {"walk_ins": n, "both": k(lambda r: r["ours"] and r["theirs"]), "ours_only": k(lambda r: r["ours"] and not r["theirs"]),
                  "theirs_only": k(lambda r: r["theirs"] and not r["ours"]), "neither": k(lambda r: not r["ours"] and not r["theirs"]),
                  "ours_found": {"k": k(lambda r: r["ours"]), "n": n, "ci95": wilson(k(lambda r: r["ours"]), n)},
                  "theirs_found": {"k": k(lambda r: r["theirs"]), "n": n, "ci95": wilson(k(lambda r: r["theirs"]), n)},
                  "outside_walk_ins": {"hours_watched": round(hours, 2) if hours else None, "ours_sightings": len(o_out), "theirs_alerts": len(t_out),
                                       "ours_per_h": round(len(o_out) / hours, 2) if hours else None, "theirs_per_h": round(len(t_out) / hours, 2) if hours else None,
                                       "note": "outside tagged walk-ins: candidates for false alarms, or people nobody tagged; the clips decide"},
                  "disagreements": sorted(disagree, key=lambda x: x["t"])[:200], "walk_in_rows": rows,
                  "shadow": {"frames": len(frames), "p50_ms": lat[len(lat) // 2] if lat else None, "p95_ms": lat[int(.95 * (len(lat) - 1))] if lat else None,
                             "model": (card.get("model_sha256") or "")[:8], "threshold_person": thr.get("person")},
                  "their_alerts_labelled_nothing": their_nothing,
                  "robot_event_kinds": sorted({str((e.get("alert") or {}).get("alert") if isinstance(e.get("alert"), dict) else e.get("type") or e.get("kind") or e.get("event") or "?") for _, e in theirs_all})[:30]}
    # world: measured per surface against the simulator's assumption
    nav = jl(os.path.join(S, "fsp", "nav_obs.jsonl")); A = surfaces_assumed(); world = {}
    for sfc in sorted({r.get("tag_surface") for r in nav if r.get("tag_surface")}):
        R = [r for r in nav if r.get("tag_surface") == sfc]; m = sum(r["m"] for r in R); s = sum(r["s"] for r in R)
        wh = [r["wh"] for r in R if r.get("wh") is not None]; sl = [r["slip"] for r in R if r.get("slip") is not None]; a = A.get(sfc)
        world[sfc] = {"stretches": len(R), "km": round(m / 1000, 3), "pace_s_per_m": round(s / m, 3) if m else None, "wh_per_km": round(sum(wh) / (m / 1000), 1) if wh and m else None,
                      "slip_mean": round(sum(sl) / len(sl), 3) if sl else None, "assumed": a,
                      "pace_ratio": round((s / m) / a["pace_s_per_m"], 2) if a and m else None,
                      "wh_ratio": round((sum(wh) / (m / 1000)) / a["wh_per_km"], 2) if a and wh and m else None}
    out = {"session": os.path.basename(S), "label": "FIELD", "perception": perception, "world": world,
           "read": "ratio 1.0 = the simulator was right on that ground; 1.5 = reality is 50% slower or costlier than it assumes; slip is omitted until calibrated"}
    os.makedirs(os.path.join(S, "fsp"), exist_ok=True); json.dump(out, open(os.path.join(S, "fsp", "divergence.json"), "w"), indent=1)
    P = perception
    print(f"[divergence] {out['session']}: {n} walk-ins: both {P['both']}, ours only {P['ours_only']}, theirs only {P['theirs_only']}, neither {P['neither']}; "
          f"outside walk-ins ours {P['outside_walk_ins']['ours_sightings']} sightings, theirs {P['outside_walk_ins']['theirs_alerts']} alerts; {len(disagree)} disagreements"
          + ("; ground: " + ", ".join(f"{k} pace x{v['pace_ratio']}" for k, v in world.items() if v.get("pace_ratio")) if world else ""))
    return out


if __name__ == "__main__":
    main(sys.argv[1])
