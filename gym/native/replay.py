"""Post-patrol replay: one self-contained HTML file per boot (session), built from the ingest output folder.
No network calls, all data inlined, odom frame only (no GPS, no basemap). Labels: FIELD real, SIM simulated, ASSUMED a guess."""
from __future__ import annotations

import base64
import json
import math
import os
import re
import subprocess
from collections import Counter, defaultdict

from . import simbridge
from .classes import CLASSES
from .common import iso_utc, log, safe_name, write_json, atomic_write
from .replay_page import PAGE

MAX_ODOM_POINTS = 6000
MAX_DET_ROWS = 30000
STOP_V, STOP_MIN_S, ODOM_GAP_S = 0.05, 5.0, 2.0


def _load_json(path, default=None):
    try:
        return json.load(open(path))
    except (OSError, ValueError):
        return default


def _jsonl(path):
    out = []
    try:
        for line in open(path):
            line = line.strip()
            if line:
                try:
                    out.append(json.loads(line))
                except ValueError:
                    pass
    except OSError:
        pass
    return out


def _stride(rows, n):
    if len(rows) <= n:
        return rows
    k = math.ceil(len(rows) / n)
    return rows[::k]


# ---------------------------------------------------------------- real track statistics (FIELD, derived from odom)
def derived_speed(t, x, y, win=1.0):
    """Speed from positions about win seconds apart (m/s); across a gap in the data, the average over the gap. The ring's own
    speed field, if any, is shown separately."""
    out, k = [], 0
    for i in range(len(t)):
        if i == 0:
            out.append(0.0)
            continue
        while k + 1 < i and t[i] - t[k + 1] >= win:
            k += 1
        j = k if t[i] - t[k] >= win else i - 1
        dt = t[i] - t[j]
        out.append(round(math.dist((x[i], y[i]), (x[j], y[j])) / dt, 3) if dt > 1e-3 else out[-1])
    return out


def track_stats(t, x, y, v):
    n = len(t)
    if n < 2:
        return None
    steps = [math.dist((x[i], y[i]), (x[i - 1], y[i - 1])) for i in range(1, n)]
    dts = [t[i] - t[i - 1] for i in range(1, n)]
    jumps = sum(1 for s, d in zip(steps, dts) if d > 0 and s / d > 10.0)
    dist = sum(steps)
    dur = t[-1] - t[0]
    stops, cur = [], None
    gaps = [[round(t[i - 1], 2), round(t[i], 2)] for i in range(1, n) if t[i] - t[i - 1] > ODOM_GAP_S]
    for i in range(n):
        if cur and t[i] - t[i - 1] > ODOM_GAP_S:      # a hole in the odom is not a stop
            stops.append(cur)
            cur = None
        if v[i] < STOP_V:
            cur = cur or [t[i], t[i]]
            cur[1] = t[i]
        elif cur:
            stops.append(cur)
            cur = None
    if cur:
        stops.append(cur)
    stops = [s for s in stops if s[1] - s[0] >= STOP_MIN_S]
    stopped = sum(s[1] - s[0] for s in stops)
    moving = [vv for vv in v if vv >= STOP_V]
    lap = None
    far, run = 0.0, 0.0
    for i in range(1, n):
        run += steps[i - 1]
        far = max(far, math.dist((x[i], y[i]), (x[0], y[0])))
        if far >= 20.0 and math.dist((x[i], y[i]), (x[0], y[0])) < 10.0:
            lap = {"lap_s": t[i] - t[0], "lap_length_m": run, "at_t": t[i]}
            break
    return {"distance_m": dist, "duration_s": dur, "mean_speed_mps": dist / dur if dur > 0 else None,
            "mean_moving_speed_mps": (sum(moving) / len(moving)) if moving else None, "max_speed_mps": max(v) if v else None,
            "stops": [[round(a, 2), round(b, 2)] for a, b in stops], "stop_count": len(stops), "odom_gaps": gaps, "stopped_s": stopped,
            "stopped_share": stopped / dur if dur > 0 else None, "jumps_over_10mps": jumps, "lap": lap,
            "lap_s": lap["lap_s"] if lap else None, "lap_length_m": lap["lap_length_m"] if lap else None,
            "bbox_m": [min(x), min(y), max(x), max(y)]}


def energy_stats(bat):
    if not bat or len(bat["t"]) < 2:
        return None
    t, v, a, w = bat["t"], bat["v"], bat["a"], bat.get("w") or [None] * len(bat["t"])
    wh, dur = 0.0, 0.0
    for i in range(1, len(t)):
        p = w[i] if w[i] is not None else (v[i] * a[i] if v[i] is not None and a[i] is not None else None)
        if p is None:
            continue
        dt = t[i] - t[i - 1]
        wh += p * dt / 3600.0
        dur += dt
    vs = [q for q in v if q is not None]
    return {"wh_signed": wh if dur else None, "seconds_with_power": dur, "mean_w": (wh * 3600 / dur) if dur else None,
            "v_first": vs[0] if vs else None, "v_last": vs[-1] if vs else None, "v_min": min(vs) if vs else None,
            "note": "energy is the integral of V times A (or W); positive current is ASSUMED to be discharge"}


# ---------------------------------------------------------------- detections
def det_bursts(dets, odom_pos, gap_s=2.0, min_lines=3):
    rows = [d for d in dets if d[1]]
    out, cur = [], []
    for d in rows:
        if cur and d[0] - cur[-1][0] > gap_s:
            out.append(cur)
            cur = []
        cur.append(d)
    if cur:
        out.append(cur)
    res = []
    for g in out:
        if len(g) < min_lines:
            continue
        c = Counter(b[0] for d in g for b in d[1])
        mid = (g[0][0] + g[-1][0]) / 2
        pos = odom_pos(mid)
        res.append({"t0": g[0][0], "t1": g[-1][0], "lines": len(g), "counts": {str(k): v for k, v in c.items()},
                    "cls": c.most_common(1)[0][0], "x": pos[0] if pos else None, "y": pos[1] if pos else None})
    return res


def make_pos(t, x, y):
    import bisect
    def pos(q):
        if not t or q < t[0] - 2 or q > t[-1] + 2:
            return None
        i = bisect.bisect_left(t, q)
        if i <= 0:
            return (x[0], y[0])
        if i >= len(t):
            return (x[-1], y[-1])
        f = (q - t[i - 1]) / (t[i] - t[i - 1]) if t[i] > t[i - 1] else 0
        return (round(x[i - 1] + (x[i] - x[i - 1]) * f, 3), round(y[i - 1] + (y[i] - y[i - 1]) * f, 3))
    return pos


# ---------------------------------------------------------------- inlined media
def _b64(path):
    return base64.b64encode(open(path, "rb").read()).decode()


def _thumb(path, width=360):
    """JPEG bytes, scaled with ffmpeg when it is there (video frames are full size), else the original when it is small."""
    from . import media
    try:
        size = os.path.getsize(path)
    except OSError:
        return None
    if media.have("ffmpeg"):
        try:
            r = subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-i", path, "-vf", f"scale='min({width},iw)':-2", "-q:v", "6",
                                "-f", "image2pipe", "-vcodec", "mjpeg", "-"], capture_output=True, timeout=60)
            if r.returncode == 0 and r.stdout[:2] == b"\xff\xd8":
                return r.stdout
        except (subprocess.SubprocessError, OSError):
            pass
    return open(path, "rb").read() if size <= 80_000 else None


def build_images(out_dir, boot, frames, max_images):
    mine = [f for f in frames if f.get("boot_id") == boot and f.get("file_name") and f.get("mono_s") is not None]
    prio = lambda f: (0 if f["source_kind"] == "alert_jpeg" else (1 if "peak_confidence" in (f.get("reasons") or []) else 2), f["mono_s"])
    chosen = sorted(mine, key=prio)
    keep = chosen[:max_images // 2] + _stride(chosen[max_images // 2:], max_images - min(len(chosen), max_images // 2))
    out = []
    for f in sorted({f["image_id"]: f for f in keep}.values(), key=lambda f: f["mono_s"]):
        data = _thumb(os.path.join(out_dir, "labelset", "images", f["file_name"]))
        if not data:
            continue
        out.append({"t": f["mono_s"], "kind": f["source_kind"], "basis": f.get("mono_basis"), "approx": str(f.get("mono_basis", "")).startswith("APPROXIMATE"),
                    "reasons": f.get("reasons") or [], "sha8": (f.get("image_sha256") or "")[:8], "uri": "data:image/jpeg;base64," + base64.b64encode(data).decode(),
                    "src_sha8": (f.get("source_sha256") or "")[:8]})
    return out


def build_clips(out_dir, boot, plan, budget_bytes):
    out, used = [], 0
    pieces = [p for p in (plan or {}).get("pieces", []) if p.get("boot_id") == boot and p.get("clip", {}).get("status") == "ok"]
    pieces.sort(key=lambda p: (0 if "incident" in p["reasons"] else 1, p["start_mono_s"]))
    for p in pieces:
        c = p["clip"]
        path = os.path.join(out_dir, "clips", c["file"])
        ent = {"start": p["start_mono_s"], "end": p["end_mono_s"], "name": c["file"], "reasons": p["reasons"], "bytes": c["bytes"],
               "anchor": p["anchor_basis"], "confidence": p["anchor_confidence"], "uri": None, "rel": "../clips/" + c["file"]}
        if used + c["bytes"] <= budget_bytes and os.path.exists(path):
            ent["uri"] = "data:video/mp4;base64," + _b64(path)
            used += c["bytes"]
        out.append(ent)
    out.sort(key=lambda e: e["start"])
    return out


# ---------------------------------------------------------------- one boot
def build_boot(out_dir, boot, ctx, sim_dir, seeds, max_images, max_inline_bytes, kit):
    rep, series, tl, plan, frames = ctx["rep"], ctx["series"], ctx["timeline"], ctx["plan"], ctx["frames"]
    sb = series["boots"].get(boot) or {}
    od = sb.get("odom")
    if not od or len(od["t"]) < 2:
        return None
    t, x, y = od["t"], od["x"], od["y"]
    v = derived_speed(t, x, y)
    stats = track_stats(t, x, y, v)
    x0, y0 = x[0], y[0]   # the odom origin of this boot is arbitrary; shift to the first sample so nothing absolute is shown
    xs, ys = [round(a - x0, 3) for a in x], [round(b - y0, 3) for b in y]
    pos = make_pos(t, xs, ys)
    keep = list(range(0, len(t), math.ceil(len(t) / MAX_ODOM_POINTS))) if len(t) > MAX_ODOM_POINTS else list(range(len(t)))
    odom = {"t": [t[i] for i in keep], "x": [xs[i] for i in keep], "y": [ys[i] for i in keep], "v": [v[i] for i in keep],
            "v_reported": [od["v"][i] for i in keep] if any(q is not None for q in od["v"]) else None}
    dets = _stride(sb.get("detections") or [], MAX_DET_ROWS)
    bursts = det_bursts(sb.get("detections") or [], pos)
    cls_used = Counter(b[0] for d in (sb.get("detections") or []) for b in d[1])
    ev = [e for e in tl if e["boot_id"] == boot and e["source"] in ("events", "incident") and e["mono_s"] is not None]
    events = [{"t": e["mono_s"], "label": e.get("label"), "alert": "[alert]" in (e.get("label") or ""), "kind": e["source"]} for e in ev][:1500]
    incidents = []
    for inc in rep["incidents"]:
        m = inc.get("manifest") or {}
        if m.get("boot_id") == boot and m.get("uptime_s_at_trigger") is not None:
            incidents.append({"t": m["uptime_s_at_trigger"], "pre": m["pre_s"], "post": m["post_s"], "jpegs": inc["jpegs"], "clock_set": m.get("clock_set"),
                              "window_from": m.get("window_from")})
    bat, pwr = sb.get("battery"), sb.get("power")
    energy = energy_stats(bat) or energy_stats(pwr)
    clock = (rep["boots"].get(boot) or {}).get("clock")
    real_track = [(a, b - 0, c) for a, b, c in zip(t, xs, ys)]
    fence_poly = simbridge.standin_fence(list(zip(xs, ys)))
    fpts, fence_m = simbridge.fence_points(fence_poly)
    cov_real = simbridge.real_coverage(_stride(real_track, 4000), fpts)
    alerts_real = sum(1 for e in events if e["alert"]) + len(incidents)
    sim, sim_note = None, None
    if stats and sim_dir:
        try:
            sim = simbridge.run_sim(real_track, sim_dir, stats["duration_s"], seeds=seeds, kit=kit)
            # the sim ran in the shifted-by-odom-origin frame already (track given in shifted coordinates)
        except ImportError as e:
            sim_note = f"numpy is not available here ({e}); plain-arithmetic estimate used"
        except Exception as e:   # the replay must still be made
            sim_note = f"sim run failed: {type(e).__name__}: {str(e)[:120]}; plain-arithmetic estimate used"
            log.warning(sim_note)
    elif stats:
        sim_note = "no fsp_patrol folder found (looked at --sim-dir, FSP_PATROL_DIR and the usual DGX paths); plain-arithmetic estimate used"
    if sim is None and stats:
        sim = simbridge.estimate(stats, cov_real, fence_m)
    compare = _compare(stats, energy, cov_real, alerts_real, len(bursts), sim)
    meta = {"date": ctx["date"], "boot_id": boot, "synthetic": rep.get("synthetic_fixture", False), "classes": CLASSES,
            "t0": t[0], "t1": t[-1], "wall_offset_s": clock["offset_s"] if clock else None, "sync_mono_s": clock["sync_mono_s"] if clock else None,
            "clock_spread_s": clock["spread_s"] if clock else None, "origin_note": "odom frame, origin shifted to this boot's first odom sample",
            "keys_used": ctx["series"].get("keys_used"), "tool": rep["tool_version"], "frames_seen": len(frames)}
    data = {"meta": meta, "odom": odom, "battery": bat, "power": pwr, "events": events, "incidents": incidents, "bursts": bursts,
            "dets": dets, "images": build_images(out_dir, boot, frames, max_images), "clips": build_clips(out_dir, boot, plan, max_inline_bytes),
            "stats": stats, "energy": energy, "coverage_real": cov_real, "fence_m": fence_m,
            "fence_polygon": [[round(a, 1), round(b, 1)] for a, b in fence_poly], "sim": _shift_sim(sim, x0, y0), "sim_note": sim_note,
            "compare": compare, "det_classes_used": {str(k): n for k, n in cls_used.items()}}
    return data


def _shift_sim(sim, x0, y0):
    """The sim ran on odom coordinates that were already shifted to the first sample, so nothing to undo."""
    return sim


def _num(v, nd=1, unit=""):
    return "n/a" if v is None else f"{v:.{nd}f}{unit}"


def _compare(st, en, cov_real, alerts_real, n_bursts, sim):
    """Rows: metric, FIELD value, SIM value, comparable?, note."""
    if not st or not sim:
        return []
    kind = sim["kind"]
    hours = st["duration_s"] / 3600.0
    rows = []
    sim_lap = sim.get("lap_s_median") if kind == "sim" else sim.get("lap_s")
    rows.append(["Lap time", _num(st["lap_s"], 0, " s") if st["lap_s"] else "no lap closed in this run", _num(sim_lap, 0, " s"),
                 "yes" if st["lap_s"] and sim_lap else "partly",
                 "FIELD lap = first return to within 10 m of the start after 20 m away. SIM lap = one pass of the snapped route at the sim's assumed ground speed."])
    rl = sim.get("route_len_m")
    rows.append(["Route length", _num(st["lap_length_m"] or st["distance_m"], 0, " m") + ("" if st["lap_length_m"] else " (whole run)"),
                 _num(rl, 0, " m") if rl else _num(st["distance_m"], 0, " m (the real distance, not a sim route)"),
                 "yes" if rl else "n/a", "SIM route is the real track snapped to a 15 m node graph, so it differs by the snapping error."])
    rows.append(["Mean moving speed", _num(st["mean_moving_speed_mps"], 2, " m/s"), _num(sim.get("speed_mps") or (rl / sim_lap if rl and sim_lap else None), 2, " m/s"),
                 "yes", "SIM speed comes from the assumed surface table (paving 0.8 m/s). The real surface is not in odom."])
    sim_stop = (sim["standing_share"] if kind == "sim" else None)
    rows.append(["Stops", f"{st['stop_count']} stops, {_num(100 * (st['stopped_share'] or 0), 1, '% of time')}",
                 (f"{sim.get('stuck_in_run'):.2f} stuck events, {100 * (sim_stop or 0):.1f}% standing" if kind == "sim" else "not modelled"),
                 "partly", "A real stop is speed under 0.05 m/s for 5 s or more. The sim only stops when stuck, charging or told to wait."])
    if en and en.get("wh_signed") is not None and st["distance_m"] > 20:
        rows.append(["Energy per km", _num(abs(en["wh_signed"]) / (st["distance_m"] / 1000), 1, " Wh/km"),
                     _num(sim.get("wh_per_km"), 1, " Wh/km") if kind == "sim" else "n/a", "partly",
                     "FIELD from the integral of V times A, sign ASSUMED. SIM from its assumed power table on uniform ground."])
    else:
        rows.append(["Energy per km", "no battery V and A in the ring", _num(sim.get("wh_per_km"), 1, " Wh/km") if kind == "sim" else "n/a", "no", ""])
    if kind == "sim":
        exp = (sim["false_alerts_per_h"] + sim["detected_per_h"]) * hours
        rows.append(["Alerts in this run", f"{alerts_real} alert events and incidents in {st['duration_s']:.0f} s",
                     f"about {exp:.1f} expected in the same time: {sim['false_alerts_per_h']:.2f} raw false alerts per hour + {sim['detected_per_h']:.2f} detections per hour "
                     f"(rates over {sim['rates_horizon_s'] / 3600:.0f} h x {sim['seeds']} seeds)",
                     "partly", "FIELD counts what the brain logged as alerts. SIM counts its own sensor false alarms and intruder detections on the stand-in fence. A short run gives a very noisy FIELD rate."])
    else:
        exp = (sim["raw_alarms_per_h_per_rover"] * hours) + sim["detected_expected"]
        rows.append(["Alerts in this run", f"{alerts_real} in {st['duration_s']:.0f} s",
                     f"about {exp:.1f} expected ({sim['raw_alarms_per_h_per_rover']:.2f} raw false alarms per hour + expected detections)", "partly",
                     "SIM-ESTIMATE: arithmetic on the sim's assumed rates, no simulation."])
    rows.append(["Coverage of the stand-in fence", _num(None if cov_real is None else 100 * cov_real, 0, "% fresh"),
                 _num(None if sim.get("coverage_fresh") is None else 100 * sim["coverage_fresh"], 0, "% fresh"), "yes",
                 "Fresh = watched in the last 15 min, sight range 30 m with no line of sight. The stand-in fence is the route's hull grown by 20 m (ASSUMED): a real fence is not in odom."])
    rows.append(["Detection bursts seen", f"{n_bursts} bursts of 3 or more detector lines", "n/a", "no", "The sim has no camera frames, so it has no counterpart to a detector line."])
    return rows


# ---------------------------------------------------------------- page
def render(data) -> str:
    blob = json.dumps(data, separators=(",", ":"), allow_nan=False, default=float).replace("</", "<\\/")
    title = f"S01 replay, boot {data['meta']['boot_id']}, {data['meta']['date']}"
    return PAGE.replace("__TITLE__", title).replace("__DATA__", blob)


def build_all(out_dir, sim_dir="auto", seeds=30, max_images=80, max_inline_mb=25.0, boot=None, kit=("camera", "radar", "lidar")):
    """Read an ingest output folder and write replay/replay-<boot>.html for every boot with an odom path. -> list of paths."""
    out_dir = os.path.abspath(os.path.expanduser(out_dir))
    rep = _load_json(os.path.join(out_dir, "ingest_report.json"))
    series = _load_json(os.path.join(out_dir, "series.json"))
    if not rep or not series:
        raise SystemExit(f"{out_dir} is not an ingest output folder (ingest_report.json and series.json are needed)")
    ctx = {"rep": rep, "series": series, "timeline": _jsonl(os.path.join(out_dir, "timeline.jsonl")), "plan": _load_json(os.path.join(out_dir, "clip_plan.json"), {}),
           "frames": _jsonl(os.path.join(out_dir, "labelset", "frames.jsonl")), "date": rep.get("date_folder")}
    sd = None if sim_dir in (None, "none") else simbridge.find_sim_dir(sim_dir)
    log.info("replay: simulator folder %s", sd or "not used")
    made = []
    boots = [boot] if boot else sorted(series["boots"], key=lambda b: (series["boots"][b].get("odom") or {"t": [1e18]})["t"][0])
    for b in boots:
        data = build_boot(out_dir, b, ctx, sd, seeds, max_images, int(max_inline_mb * 1e6), kit)
        if data is None:
            log.info("replay: boot %s has no odom path, skipped", b)
            continue
        path = os.path.join(out_dir, "replay", f"replay-{safe_name(b, 40)}.html")
        atomic_write(path, render(data))
        made.append(path)
        log.info("replay: wrote %s (%.1f MB)", path, os.path.getsize(path) / 1e6)
    return made
