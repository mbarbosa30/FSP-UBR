"""Review-clip planning and cutting, plus frame sampling for the labelling set.
Windows come from incident bundles, alert events and detection bursts, all on (boot_id, mono_s)."""
from __future__ import annotations

import os
import re
from collections import defaultdict

from .common import sha256_file, safe_name, log
from . import media

DEFAULTS = {"alert_pre_s": 10.0, "alert_post_s": 5.0, "burst_gap_s": 2.0, "burst_min_lines": 3, "burst_pad_s": 3.0,
            "max_window_s": 60.0, "join_gap_s": 2.0, "max_clips": 200, "frame_fps": 1.0, "max_frames_per_window": 20,
            "max_frames": 600, "peak_frames_per_burst": 3}


def burst_windows(dets, o):
    """dets: parsed detection dicts. A burst is a run of lines with at least one box and no gap above burst_gap_s."""
    per = defaultdict(list)
    for d in dets:
        t = d["frame_t"] if d["frame_t"] is not None else d["mono_s"]
        if d["boot_id"] is not None and t is not None and d["boxes"]:
            per[d["boot_id"]].append((t, d))
    wins = []
    for boot, rows in per.items():
        rows.sort(key=lambda r: r[0])
        cur = [rows[0]]
        groups = []
        for r in rows[1:]:
            if r[0] - cur[-1][0] <= o["burst_gap_s"]:
                cur.append(r)
            else:
                groups.append(cur)
                cur = [r]
        groups.append(cur)
        for g in groups:
            if len(g) < o["burst_min_lines"]:
                continue
            peak = sorted(g, key=lambda r: -max((b["conf"] or 0.0) for b in r[1]["boxes"]))[:o["peak_frames_per_burst"]]
            s, e = g[0][0] - o["burst_pad_s"], g[-1][0] + o["burst_pad_s"]
            t = s
            while t < e:   # split long bursts so one review clip stays short
                te = min(e, t + o["max_window_s"])
                pk = [p[0] for p in peak if t <= p[0] <= te]
                wins.append({"boot_id": boot, "start": t, "end": te, "reasons": [{"type": "detection_burst", "lines": len(g)}], "peaks": pk})
                t = te
    return wins


def event_windows(incidents, alert_events, o):
    wins = []
    for inc in incidents:
        m = inc["manifest"]
        if m and m["boot_id"] and m["uptime_s_at_trigger"] is not None:
            u = m["uptime_s_at_trigger"]
            wins.append({"boot_id": m["boot_id"], "start": u - m["pre_s"], "end": u + m["post_s"],
                         "reasons": [{"type": "incident", "bundle": inc["path"], "trigger_mono_s": u}], "peaks": [u]})
    for a in alert_events:
        if a["boot_id"] and a["mono_s"] is not None:
            wins.append({"boot_id": a["boot_id"], "start": a["mono_s"] - o["alert_pre_s"], "end": a["mono_s"] + o["alert_post_s"],
                         "reasons": [{"type": "alert_event", "file": a["file"], "line": a["line"]}], "peaks": [a["mono_s"]]})
    return wins


def merge(wins, o):
    per = defaultdict(list)
    for w in wins:
        per[w["boot_id"]].append(w)
    out = []
    for boot, ws in per.items():
        ws.sort(key=lambda w: w["start"])
        cur = None
        for w in ws:
            if cur and w["start"] <= cur["end"] + o["join_gap_s"] and (max(cur["end"], w["end"]) - cur["start"]) <= o["max_window_s"]:
                cur["end"] = max(cur["end"], w["end"])
                cur["reasons"] += w["reasons"]
                cur["peaks"] += w["peaks"]
            else:
                cur = {"boot_id": boot, "start": w["start"], "end": w["end"], "reasons": list(w["reasons"]), "peaks": list(w["peaks"])}
                out.append(cur)
    for i, w in enumerate(sorted(out, key=lambda w: (w["boot_id"], w["start"]))):
        w["id"] = f"w{i:04d}"
    return sorted(out, key=lambda w: w["id"])


def resolve_anchors(videos, clock, boot_spans, ring_first):
    """videos: dicts with path, id, probe. Sets v['anchor'] = dict(boot_id, start_mono_s, end_mono_s, basis, confidence) or reason.
    Strategies in order: container tag with mono (strong), epoch-ms in the file name via the boot's clock offset (medium),
    the ring segment with the same counter (weak). All three are ASSUMPTIONS to confirm on real files."""
    def boots_containing(mono):
        return [b for b, (lo, hi) in boot_spans.items() if lo - 120 <= mono <= hi + 120]
    for v in videos:
        pr = v.get("probe") or {}
        tags = pr.get("tags") or {}
        start = boot = basis = conf = None
        note = ""
        for k, val in tags.items():
            if "mono" in k:
                try:
                    start = float(val)
                    basis, conf = f"container tag {k}", "strong"
                except (TypeError, ValueError):
                    pass
        if start is not None:
            tb = next((tags[k] for k in tags if "boot" in k), None)
            cands = [str(tb)] if tb else boots_containing(start)
            boot = cands[0] if len(cands) == 1 else None
            if boot is None:
                note = "mono tag present but boot_id ambiguous"
                start = None
        if start is None and v["id"] and len(v["id"]) >= 12:   # 13-digit epoch milliseconds
            wall = int(v["id"]) / 1000.0
            cands = []
            for b in clock.boots:
                m = clock.mono_from_wall(b, wall)
                lo, hi = boot_spans.get(b, (None, None))
                if lo is not None and lo - 120 <= m <= hi + 120:
                    cands.append((b, m))
            if len(cands) == 1:
                boot, start = cands[0]
                basis, conf = "file name epoch ms through the boot clock offset", "medium"
            else:
                note = f"file name epoch ms matches {len(cands)} boots"
        if start is None and v["id"] in ring_first:
            boot, start = ring_first[v["id"]]
            if boot is not None:
                basis, conf = "ring segment with the same counter (first mono_s)", "weak"
        dur = pr.get("duration_s")
        if start is None:
            v["anchor"] = {"resolved": False, "reason": note or "no anchor strategy matched (no mono tag, no epoch name, no ring sibling)"}
        else:
            v["anchor"] = {"resolved": True, "boot_id": boot, "start_mono_s": start,
                           "end_mono_s": (start + dur) if dur else None, "basis": basis, "confidence": conf}
    by_boot = defaultdict(list)
    for v in videos:
        if v["anchor"]["resolved"]:
            by_boot[v["anchor"]["boot_id"]].append(v)
    for boot, vs in by_boot.items():
        vs.sort(key=lambda v: v["anchor"]["start_mono_s"])
        for a, b in zip(vs, vs[1:]):
            if a["anchor"]["end_mono_s"] is None:
                a["anchor"]["end_mono_s"] = b["anchor"]["start_mono_s"]
                a["anchor"]["end_note"] = "taken from the next segment start (no duration)"
        if vs and vs[-1]["anchor"]["end_mono_s"] is None:
            hi = boot_spans.get(boot, (None, None))[1]
            vs[-1]["anchor"]["end_mono_s"] = hi
            vs[-1]["anchor"]["end_note"] = "taken from the last record of the boot (no duration)"
    return videos


def plan(windows, videos, o):
    """Pieces per window: the part of each anchored segment that overlaps it."""
    pieces, unresolved = [], []
    for w in windows:
        got = 0
        for v in videos:
            a = v["anchor"]
            if not a["resolved"] or a["boot_id"] != w["boot_id"] or a["end_mono_s"] is None:
                continue
            s, e = max(w["start"], a["start_mono_s"]), min(w["end"], a["end_mono_s"])
            if e - s < 0.2:
                continue
            got += 1
            pieces.append({"window": w["id"], "boot_id": w["boot_id"], "video": v["path"], "video_sha256": v.get("sha256"),
                           "offset_s": round(s - a["start_mono_s"], 3), "dur_s": round(e - s, 3), "start_mono_s": s, "end_mono_s": e,
                           "anchor_basis": a["basis"], "anchor_confidence": a["confidence"],
                           "reasons": [r["type"] for r in w["reasons"]], "peaks": [p for p in w["peaks"] if s <= p <= e]})
        if not got:
            unresolved.append({"window": w["id"], "boot_id": w["boot_id"], "start_mono_s": w["start"], "end_mono_s": w["end"],
                               "reasons": [r["type"] for r in w["reasons"]],
                               "why": "no anchored video segment overlaps this window"})
    return pieces, unresolved


def cut(pieces, out_dir, o, base_dir, keep_audio=False):
    """Cut each piece with ffmpeg. Returns the pieces with a 'clip' dict. Stops at max_clips; the rest stay listed as not cut."""
    os.makedirs(out_dir, exist_ok=True)
    n = 0
    for p in pieces:
        if n >= o["max_clips"]:
            p["clip"] = {"status": "skipped", "why": f"max_clips={o['max_clips']} reached"}
            continue
        name = f"clip-{safe_name(p['boot_id'], 12)}-{p['start_mono_s']:010.1f}-{p['window']}.mp4"
        dst = os.path.join(out_dir, name)
        ok, note = media.cut_clip(os.path.join(base_dir, p["video"]), p["offset_s"], p["dur_s"], dst, keep_audio=keep_audio)
        if ok and os.path.exists(dst):
            p["clip"] = {"status": "ok", "file": name, "bytes": os.path.getsize(dst), "sha256": sha256_file(dst), "audio": bool(keep_audio)}
            n += 1
        else:
            p["clip"] = {"status": "failed", "why": note}
    return pieces


def frame_jobs(pieces, o):
    """Frame times for the labelling set. Peak and trigger frames first, then regular 1 fps samples spread evenly over what is left."""
    jobs, per_win, total = [], defaultdict(int), 0
    step = 1.0 / o["frame_fps"]
    for p in pieces:
        peaks = sorted(set(round(x, 2) for x in p["peaks"]))
        regular, t = [], p["start_mono_s"]
        while t < p["end_mono_s"]:
            regular.append(round(t, 2))
            t += step
        regular = [t for t in regular if all(abs(t - x) >= 0.1 for x in peaks)]
        room = max(0, o["max_frames_per_window"] - len(peaks[:o["max_frames_per_window"]]))
        if len(regular) > room:
            regular = [regular[int(i * len(regular) / room)] for i in range(room)] if room else []
        for t in sorted(peaks[:o["max_frames_per_window"]] + regular):
            if per_win[p["window"]] >= o["max_frames_per_window"] or total >= o["max_frames"]:
                break
            per_win[p["window"]] += 1
            total += 1
            jobs.append({"video": p["video"], "video_sha256": p["video_sha256"], "boot_id": p["boot_id"], "mono_s": t,
                         "offset_s": round(t - (p["start_mono_s"] - p["offset_s"]), 3), "window": p["window"],
                         "reasons": p["reasons"], "anchor_basis": p["anchor_basis"], "anchor_confidence": p["anchor_confidence"],
                         "is_peak": t in peaks})
    return jobs
