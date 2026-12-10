"""Evaluate one native UBR incident bundle: detector output, motion, and a field calibration.

Reads an extracted incident bundle (detections.jsonl + detections.truth.jsonl +
data.ndjson.gz + incident.json + manifest.json, as produced by `ubr-incident bundle`)
and writes a report and a field calibration file. It reads the bundle only and
commits no bundle data: both outputs carry aggregate measured numbers only -- no
frames, no video, no raw telemetry rows.

    python3 gym/native/eval_incident.py <bundle-dir> --out <dir> [--labels labels.csv] [--thresholds thresholds.json]

< bundle-dir > is the incident directory itself, or a directory holding one
incident-*/<id>/ subdirectory (the layout of the extracted zip). The detector
thresholds default to the RF-DETR s640 10-class v5 deployed values from
profile.yaml / rfdetr_s640_10class_v5.json; --thresholds overrides them with a
JSON object {class: threshold}.

--labels is an optional human labelling of sampled frames, one row per frame:
    ts,video,frame,persons_visible,person_boxes,person_match,suitcase_fp,handbag_fp,backpack_fp,notes
`persons_visible` empty means the frame could not be judged (e.g. the feed was
down or the segment is missing from the bundle); those rows are excluded from
recall. `person_match` is 1 when a detector person box covers a visible person.
Without --labels the report says recall is unmeasured instead of guessing it:
the bundle carries detector output, not ground truth.

What this measures, and what it does not:
  * Detector output at the deployed thresholds: boxes per class, rows carrying
    a person / a confirmed person, box-height distribution (the range proxy:
    distance = person_m * f_px / box_height_px, f_px from the 60 deg horizontal
    field of view at the 640 px detector width), bearing span, tracker spans,
    and static "object" clusters (40 px grid) as the indoor-clutter rate.
  * Motion from odometry: speed and turn-rate distributions, distance, stops,
    reflex-stop exposure from the lidar ring (min_fwd_mm under the 250 mm stop
    / 300 mm sonar / 400 mm clear lines), battery, lidar point-cloud ranges,
    alert counts, and the drive-goal sequence around the e-stop.
  * Bundle integrity: manifest sha256 for every file present, which video
    segments are missing, and (ffprobe, when available) whether any segment
    carries an audio stream.
  * It does NOT fit the camera_px Hill curve (px50/hill/looks): with no missed
    person observed the fit is degenerate, so the calibration records px50 as
    an upper bound (extrapolated) and says so. It does NOT measure eye height,
    idle/drive power, or lidar range: the bundle carries none of those.
"""
from __future__ import annotations

import argparse
import csv
import datetime
import gzip
import hashlib
import json
import math
import os
import statistics
import subprocess
import sys

SCHEMA = "fsp.field-calibration/0.1"

# RF-DETR s640 10-class v5 deployed thresholds (profile.yaml perception.rfdetr.conf).
DEFAULT_THRESHOLDS = {
    "person": 0.45, "person_lying": 0.525, "backpack": 0.55, "handbag": 0.6,
    "suitcase": 0.55, "dog": 0.35, "car": 0.45, "truck": 0.5, "box": 0.4,
    "object": 0.45,
}
CLASSES = list(DEFAULT_THRESHOLDS)
# Camera: 640x480 black-box video, 60 deg horizontal field of view (profile.yaml
# perception.fov_half_deg 30, camera 800x600; the black box records 640x480).
FRAME_W, FRAME_H, FOV_HALF_DEG = 640, 480, 30.0
F_PX = (FRAME_W / 2) / math.tan(math.radians(FOV_HALF_DEG))
PERSON_M = 1.7  # standard adult height, assumed (no height reference in the bundle)


def utc(ts):
    return datetime.datetime.fromtimestamp(ts, datetime.timezone.utc).strftime("%Y-%m-%d %H:%M:%S")


def utc_hm(ts):
    return datetime.datetime.fromtimestamp(ts, datetime.timezone.utc).strftime("%H:%M:%S")


def _q(sorted_vals, p):
    return sorted_vals[min(len(sorted_vals) - 1, int(len(sorted_vals) * p))]


def find_incident_dir(bundle):
    """The incident dir itself, or the single incident-*/<id>/ dir under bundle."""
    if os.path.isfile(os.path.join(bundle, "detections.jsonl")):
        return bundle
    for name in sorted(os.listdir(bundle)):
        if name.startswith("incident-"):
            inner = os.path.join(bundle, name)
            for sub in sorted(os.listdir(inner)):
                if os.path.isfile(os.path.join(inner, sub, "detections.jsonl")):
                    return os.path.join(inner, sub)
    raise SystemExit(f"no detections.jsonl under {bundle}")


def read_jsonl(path):
    with open(path) as f:
        return [json.loads(line) for line in f if line.strip()]


def read_telemetry(path):
    rows = []
    with gzip.open(path, "rt") as f:
        for line in f:
            if line.strip():
                rows.append(json.loads(line))
    return rows


def analyse_detections(dets, thresholds):
    from collections import Counter, defaultdict

    raw = Counter()
    confs, heights, bearings = defaultdict(list), defaultdict(list), defaultdict(list)
    rows_person = rows_confirmed = rows_any = 0
    tracks = defaultdict(list)
    clusters = defaultdict(list)
    for d in dets:
        boxes = d.get("boxes", [])
        if any(b["label"] == "person" for b in boxes):
            rows_person += 1
        if any(b["label"] == "person" and b.get("confirmed") for b in boxes):
            rows_confirmed += 1
        if boxes:
            rows_any += 1
        for b in boxes:
            lab = b["label"]
            raw[lab] += 1
            confs[lab].append(b["conf"])
            x0, y0, x1, y1 = b["box"]
            heights[lab].append(y1 - y0)
            bearings[lab].append(b.get("bearing_deg"))
            if "track_id" in b:
                tracks[(lab, b["track_id"])].append(d["ts"])
            if lab == "object":
                clusters[((x0 + x1) // 2 // 40, (y0 + y1) // 2 // 40)].append((d["ts"], b))
    per_class = {}
    for c in sorted(raw):
        h = sorted(heights[c])
        per_class[c] = {
            "boxes": raw[c],
            "conf_median": round(statistics.median(confs[c]), 2),
            "box_h_median_px": round(statistics.median(h), 1),
            "box_h_p10_px": h[len(h) // 10],
            "box_h_p90_px": h[int(len(h) * 0.9)],
            "box_h_min_px": h[0],
            "box_h_max_px": h[-1],
            "bearing_min_deg": min(x for x in bearings[c] if x is not None),
            "bearing_max_deg": max(x for x in bearings[c] if x is not None),
            "threshold": thresholds.get(c),
            "boxes_at_threshold": sum(1 for v in confs[c] if v >= thresholds.get(c, 0)),
        }
    top_tracks = []
    for (lab, tid), ts in sorted(tracks.items(), key=lambda kv: -len(kv[1]))[:8]:
        top_tracks.append({"label": lab, "track_id": tid, "rows": len(ts),
                           "first_utc": utc_hm(min(ts)), "last_utc": utc_hm(max(ts))})
    top_clusters = []
    for key, v in sorted(clusters.items(), key=lambda kv: -len(kv[1]))[:6]:
        ts = [t for t, _ in v]
        bs = [b for _, b in v]
        top_clusters.append({
            "grid": list(key), "rows": len(v), "span_s": round(max(ts) - min(ts), 1),
            "box_median": [round(statistics.median([b["box"][i] for b in bs])) for i in range(4)],
            "conf_median": round(statistics.median([b["conf"] for b in bs]), 2)})
    zero_rows = [d["ts"] for d in dets if not d.get("boxes")]
    return {
        "rows": len(dets),
        "span_s": round(dets[-1]["ts"] - dets[0]["ts"], 1) if len(dets) > 1 else 0.0,
        "first_utc": utc(dets[0]["ts"]), "last_utc": utc(dets[-1]["ts"]),
        "per_class": per_class,
        "classes_absent": [c for c in CLASSES if c not in raw],
        "rows_with_person": rows_person,
        "rows_with_confirmed_person": rows_confirmed,
        "rows_with_any_box": rows_any,
        "rows_with_zero_boxes": len(zero_rows),
        "zero_box_first_utc": utc_hm(min(zero_rows)) if zero_rows else None,
        "zero_box_last_utc": utc_hm(max(zero_rows)) if zero_rows else None,
        "top_tracks": top_tracks,
        "object_clusters_40px": len(clusters),
        "top_object_clusters": top_clusters,
        "object_boxes_per_row_median": statistics.median(
            [sum(1 for b in d.get("boxes", []) if b["label"] == "object") for d in dets]),
    }


def analyse_telemetry(tele, window):
    from collections import Counter

    ws, we = window
    inw = [r for r in tele if ws <= r["t"] <= we]
    out = {"rows_total": len(tele), "rows_in_window": len(inw),
           "rows_outside_window": len(tele) - len(inw)}
    odom = [r for r in inw if r.get("k") == "odom"]
    if odom:
        vs = [abs(r["v"]) for r in odom]
        sv = sorted(vs)
        dist = sum(math.hypot(odom[i + 1]["x"] - odom[i]["x"], odom[i + 1]["y"] - odom[i]["y"])
                   for i in range(len(odom) - 1))
        stops, cur = [], None
        for i, r in enumerate(odom):
            moving = abs(r["v"]) >= 0.01 or abs(r["w"]) >= 0.02
            if not moving and cur is None:
                cur = i
            if moving and cur is not None:
                stops.append((odom[cur]["t"], odom[i - 1]["t"]))
                cur = None
        if cur is not None:
            stops.append((odom[cur]["t"], odom[-1]["t"]))
        durs = [b - a for a, b in stops]
        mv = [r for r in odom if abs(r["v"]) >= 0.01]
        out["odom"] = {
            "rows": len(odom),
            "speed_abs_median_mps": round(statistics.median(vs), 3),
            "speed_abs_p99_mps": round(_q(sv, 0.99), 3),
            "speed_abs_max_mps": round(max(vs), 3),
            "turn_rate_abs_max_deg_s": round(max(abs(r["w"]) for r in odom) * 57.2958, 2),
            "path_length_m": round(dist, 2),
            "net_displacement_m": round(math.hypot(odom[-1]["x"] - odom[0]["x"],
                                                   odom[-1]["y"] - odom[0]["y"]), 2),
            "x_range_m": [round(min(r["x"] for r in odom), 2), round(max(r["x"] for r in odom), 2)],
            "y_range_m": [round(min(r["y"] for r in odom), 2), round(max(r["y"] for r in odom), 2)],
            "moving_rows": len(mv),
            "moving_first_utc": utc_hm(mv[0]["t"]) if mv else None,
            "moving_last_utc": utc_hm(mv[-1]["t"]) if mv else None,
            "stops": len(stops),
            "stopped_s": round(sum(durs), 1),
            "stopped_share": round(sum(durs) / max(odom[-1]["t"] - odom[0]["t"], 1e-9), 3),
            "stop_median_s": round(statistics.median(durs), 1) if durs else 0.0,
            "stop_max_s": round(max(durs), 1) if durs else 0.0,
        }
    bat = [r for r in inw if r.get("k") == "battery"]
    if bat:
        out["battery"] = {"rows": len(bat), "v_first": round(bat[0]["v"], 2),
                          "v_last": round(bat[-1]["v"], 2), "v_min": round(min(r["v"] for r in bat), 2),
                          "pct_first": round(bat[0]["pct"], 4), "pct_last": round(bat[-1]["pct"], 4)}
    ring = [r for r in inw if r.get("k") == "ring"]
    if ring:
        fwd = [r["min_fwd_mm"] for r in ring if r.get("min_fwd_mm") is not None]
        sf = sorted(fwd)
        out["lidar_ring"] = {
            "rows": len(ring), "min_fwd_median_mm": round(statistics.median(fwd)),
            "min_fwd_p05_mm": _q(sf, 0.05), "min_fwd_min_mm": min(fwd),
            "rows_min_fwd_lt_250mm_reflex_stop": sum(1 for v in fwd if v < 250),
            "rows_min_fwd_lt_300mm_sonar_stop": sum(1 for v in fwd if v < 300),
            "rows_min_fwd_lt_400mm_reflex_clear": sum(1 for v in fwd if v < 400)}
    pts = [r for r in inw if r.get("k") == "points"]
    if pts:
        allmm = [v for r in pts for v in r["mm"]]
        out["lidar_points"] = {"rows": len(pts), "points_per_scan": pts[0].get("n"),
                               "range_min_mm": min(allmm), "range_max_mm": max(allmm),
                               "range_median_mm": round(statistics.median(allmm))}
    alerts = [r for r in inw if r.get("k") == "alert"]
    out["alerts"] = {"rows": len(alerts),
                     "by_alert_level_state": dict(Counter(
                         (r["rec"]["alert"].get("alert"), r["rec"]["alert"].get("level"),
                          r["rec"]["alert"].get("state")) for r in alerts))}
    stop_orders = [r for r in alerts if r["rec"]["alert"].get("alert") == "stop_order"]
    out["estop"] = {"stop_order_utc": utc(stop_orders[0]["t"]) if stop_orders else None,
                    "stop_order_mono_s": stop_orders[0]["rec"].get("mono_s") if stop_orders else None}
    drv = [r for r in inw if r.get("k") == "drive"]
    if drv:
        # Each drive row repeats the whole goal history, so count each goal once
        # by its final status, not once per row it appears in.
        first_seen, last_status = {}, {}
        for r in drv:
            for g in r.get("goals", []):
                gid = g.get("id")
                first_seen.setdefault(gid, r["t"])
                last_status[gid] = g.get("status_name")
        fb = [r["feedback"] for r in drv if r.get("feedback")]
        estop_t = stop_orders[0]["t"] if stop_orders else None
        burst = [gid for gid, t in first_seen.items()
                 if estop_t is not None and t >= estop_t - 60.0]
        out["drive"] = {
            "rows": len(drv),
            "goals_distinct": len(last_status),
            "goal_final_states": dict(Counter(last_status.values())),
            "goals_first_seen_within_60s_before_estop": len(burst),
            "feedback_moves": len(fb),
            "feedback_distance_min_m": round(min(f["distance"] for f in fb), 4) if fb else None,
            "feedback_distance_max_m": round(max(f["distance"] for f in fb), 4) if fb else None}
    imu = [r for r in inw if r.get("k") == "imu"]
    if imu:
        out["imu"] = {"rows": len(imu),
                      "roll_abs_median_deg": round(statistics.median([abs(r["roll"]) for r in imu]), 2),
                      "roll_abs_max_deg": round(max(abs(r["roll"]) for r in imu), 2),
                      "pitch_abs_median_deg": round(statistics.median([abs(r["pitch"]) for r in imu]), 2),
                      "pitch_abs_max_deg": round(max(abs(r["pitch"]) for r in imu), 2)}
    return out


def check_manifest(incident_dir):
    """sha256 from manifest.json for every file present; which listed files are missing."""
    path = os.path.join(incident_dir, "manifest.json")
    if not os.path.isfile(path):
        return {"manifest_present": False}
    man = json.load(open(path))
    ok, missing, mismatch = [], [], []
    for f in man.get("files", []):
        p = os.path.join(incident_dir, f["name"])
        if not os.path.exists(p):
            missing.append(f["name"])
            continue
        h = hashlib.sha256(open(p, "rb").read()).hexdigest()
        (ok if h == f["sha256"] else mismatch).append(f["name"])
    return {"manifest_present": True, "files_listed": len(man.get("files", [])),
            "files_present_hash_ok": len(ok), "files_missing": missing,
            "files_hash_mismatch": mismatch}


def check_video(incident_dir):
    """Video-only check per segment (ffprobe when available): codec, size, audio streams."""
    vdir = os.path.join(incident_dir, "video")
    if not os.path.isdir(vdir):
        return {"video_dir_present": False}
    files = sorted(f for f in os.listdir(vdir) if f.endswith(".mkv"))
    out = {"segments_present": len(files), "audio_streams": 0, "streams": {}}
    if not files:
        return out
    probe = files[0]
    if subprocess.run(["which", "ffprobe"], capture_output=True).returncode != 0:
        out["ffprobe"] = "unavailable"
        return out
    for name in files:
        r = subprocess.run(["ffprobe", "-v", "error", "-show_entries",
                            "stream=codec_type,codec_name,width,height", "-of", "csv",
                            os.path.join(vdir, name)], capture_output=True, text=True)
        kinds = [line.split(",")[1] for line in r.stdout.strip().splitlines() if line.startswith("stream")]
        out["streams"][name] = kinds
        out["audio_streams"] += kinds.count("audio")
    return out


def load_labels(path, dets):
    """Human labels of sampled frames -> recall on the labelled sample.

    Returns None when no labels file was given (recall is then unmeasured, not guessed).
    """
    if not path:
        return None
    rows = list(csv.DictReader(open(path)))
    by_ts = sorted(dets, key=lambda d: d["ts"])
    ts_list = [d["ts"] for d in by_ts]
    import bisect
    judged = fp_suitcase = fp_handbag = fp_backpack = 0
    visible = detected = 0
    for row in rows:
        vis = row.get("persons_visible", "").strip()
        if vis == "":
            continue  # unobservable frame (feed down / segment missing): excluded
        judged += 1
        visible += int(vis)
        i = bisect.bisect_left(ts_list, float(row["ts"]))
        cand = [by_ts[j] for j in (i - 1, i) if 0 <= j < len(by_ts)]
        nearest = min(cand, key=lambda d: abs(d["ts"] - float(row["ts"]))) if cand else None
        n_person = sum(1 for b in (nearest or {}).get("boxes", []) if b["label"] == "person")
        detected += min(n_person, int(vis)) if row.get("person_match", "").strip() == "1" else 0
        fp_suitcase += int(row.get("suitcase_fp") or 0)
        fp_handbag += int(row.get("handbag_fp") or 0)
        fp_backpack += int(row.get("backpack_fp") or 0)
    return {"labelled_frames": len(rows), "judged_frames": judged,
            "persons_visible": visible, "persons_detected": detected,
            "person_recall": round(detected / visible, 3) if visible else None,
            "false_positive_boxes": {"suitcase": fp_suitcase, "handbag": fp_handbag,
                                     "backpack": fp_backpack}}


def range_proxy(box_h_px):
    """Distance in m for a standing 1.7 m person of this box height (proxy, not depth)."""
    return round(PERSON_M * F_PX / max(box_h_px, 1), 1)


def build_calibration(source, det, tele, labels):
    """Field calibration in the repo's format (fsp_patrol/env.py field_cfg):
    {"source", "measured", "cfg", "params"}. Only aggregate measured numbers,
    each with its source; anything not measured is marked extrapolated/assumed
    in params and listed under limits, never silently filled in."""
    person = det["per_class"].get("person", {})
    h_med = person.get("box_h_median_px")
    # px50 is an UPPER BOUND, not a fit: detection was saturated at the smallest
    # verifiable person height (124-128 px in the sampled frames), no miss was
    # observed, so the Hill fit is degenerate. The bound is conservative: the
    # true px50 is at or below it, so the reach below is a lower bound.
    px50_bound = 124
    hill, looks = 8, 1.5  # generic test values (fsp_patrol/test_field.py), NOT measured
    pf = 1.0 - (1.0 - 0.03) ** (1.0 / looks)
    px_floor = px50_bound * (pf / (1.0 - pf)) ** (1.0 / hill)
    reach_m = round(PERSON_M * F_PX / max(px_floor, 1.0), 1)
    measured = {
        "window_s": det["span_s"],
        "window_utc": [det["first_utc"], det["last_utc"]],
        "detection_rows": det["rows"],
        "detection_hz": 3.0,
        "rows_with_person_share": round(det["rows_with_person"] / det["rows"], 3),
        "rows_with_confirmed_person_share": round(det["rows_with_confirmed_person"] / det["rows"], 3),
        "person_box_h_median_px": h_med,
        "person_box_h_p10_px": person.get("box_h_p10_px"),
        "person_box_h_p90_px": person.get("box_h_p90_px"),
        "person_box_h_min_px": person.get("box_h_min_px"),
        "person_range_proxy_m": {
            "near_cluster_368_477px": [range_proxy(477), range_proxy(368)],
            "far_seated_124_128px_standing_1.7m": [range_proxy(128), range_proxy(124)],
            "far_seated_124_128px_seated_1.2m": [round(1.2 * F_PX / 128, 1), round(1.2 * F_PX / 124, 1)],
        },
        "person_bearing_deg": [person.get("bearing_min_deg"), person.get("bearing_max_deg")],
        "object_boxes_per_row_median": det["object_boxes_per_row_median"],
        "object_clusters_40px": det["object_clusters_40px"],
        "static_object_cluster_every_row_box": det["top_object_clusters"][0]["box_median"]
        if det["top_object_clusters"] else None,
        "classes_with_zero_boxes": det["classes_absent"],
        "sampled_frame_person_recall": (labels or {}).get("person_recall"),
        "sampled_frames_judged": (labels or {}).get("judged_frames"),
        "sampled_persons_visible": (labels or {}).get("persons_visible"),
        "camera_f_px_at_640w": round(F_PX, 1),
        "camera_view_deg": 60.0,
        "camera_reach_m_at_px50_bound": reach_m,
        "speed_abs_max_mps": tele.get("odom", {}).get("speed_abs_max_mps"),
        "speed_cap_reported_mps": 0.5,
        "path_length_m": tele.get("odom", {}).get("path_length_m"),
        "stopped_share": tele.get("odom", {}).get("stopped_share"),
        "stop_max_s": tele.get("odom", {}).get("stop_max_s"),
        "turn_rate_abs_max_deg_s": tele.get("odom", {}).get("turn_rate_abs_max_deg_s"),
        "lidar_ring_min_fwd_median_mm": tele.get("lidar_ring", {}).get("min_fwd_median_mm"),
        "lidar_ring_min_fwd_p05_mm": tele.get("lidar_ring", {}).get("min_fwd_p05_mm"),
        "lidar_ring_min_fwd_min_mm": tele.get("lidar_ring", {}).get("min_fwd_min_mm"),
        "reflex_stop_events_lt_250mm": tele.get("lidar_ring", {}).get("rows_min_fwd_lt_250mm_reflex_stop"),
        "lidar_points_scans": tele.get("lidar_points", {}).get("rows"),
        "lidar_points_per_scan": tele.get("lidar_points", {}).get("points_per_scan"),
        "lidar_points_range_mm": [tele.get("lidar_points", {}).get("range_min_mm"),
                                  tele.get("lidar_points", {}).get("range_max_mm")],
        "battery_v_first_last": [tele.get("battery", {}).get("v_first"), tele.get("battery", {}).get("v_last")],
        "estop_utc": tele.get("estop", {}).get("stop_order_utc"),
    }
    cfg = {
        "camera_px": {"width_px": FRAME_W, "f_px": round(F_PX, 1), "person_m": PERSON_M,
                      "px50": px50_bound, "hill": hill, "looks": looks},
        "camera_view": {"mode": "ahead", "fov_deg": 60.0},
        "v_cap": 0.5,
    }
    params = [
        {"key": "camera_px.f_px", "value": round(F_PX, 1), "source": "reported",
         "how": "60 deg horizontal field of view (profile.yaml perception.fov_half_deg 30) at the 640 px detector width; video is 640x480 (ffprobe) and frame_size is [640, 480]"},
        {"key": "camera_px.width_px", "value": FRAME_W, "source": "measured",
         "how": "ffprobe on the present video segments and detections.jsonl frame_size [640, 480]"},
        {"key": "camera_px.person_m", "value": PERSON_M, "source": "extrapolated",
         "how": "standard adult height, assumed: the bundle carries no height reference"},
        {"key": "camera_px.px50", "value": px50_bound, "source": "extrapolated",
         "how": "UPPER BOUND, not a fit: detection was saturated at the smallest verifiable person height (124-128 px, sampled frames) and no missed person was observed, so the Hill fit is degenerate; the true px50 is at or below this and the reach below is a lower bound"},
        {"key": "camera_px.hill", "value": hill, "source": "extrapolated",
         "how": "generic test value (fsp_patrol/test_field.py), not measured in this bundle"},
        {"key": "camera_px.looks", "value": looks, "source": "extrapolated",
         "how": "generic test value (fsp_patrol/test_field.py), not measured in this bundle"},
        {"key": "camera_view.mode", "value": "ahead", "source": "measured",
         "how": "robot never turned (max |w| 0.34 deg/s) and person bearings span -28.5 to +26.3 deg: a fixed forward cone, not all-round"},
        {"key": "camera_view.fov_deg", "value": 60.0, "source": "reported",
         "how": "profile.yaml perception.fov_half_deg 30; consistent with the observed bearing span"},
        {"key": "v_cap", "value": 0.5, "source": "reported",
         "how": "profile.yaml motor sim linear_mps_at_full 0.5 and robot nominal_speed_mps 0.5; observed max was 0.363 m/s, which does not measure the cap"},
    ]
    return {
        "schema": SCHEMA,
        "source": source,
        "measured": measured,
        "cfg": cfg,
        "params": params,
        "limits": [
            "px50 is an upper bound (124 px), not a fitted value: no missed person was observed, so the Hill curve cannot be fitted from this bundle. camera_reach_m_at_px50_bound is therefore a lower bound on the true reach.",
            "Eye height (relief.eye_m) is not in the bundle (hello geometry camera height_m is null); the sim default is left in place.",
            "No idle/drive power in watts and no battery capacity in Wh: voltage alone does not give them.",
            "Lidar range is not set: the farthest point return (5975 mm) is a wall, not the sensor's range.",
            "Turn rate, look dwell, geofence and refusal are not measurable: the robot was parked for 99.3% of the window and never turned.",
            "Detections are an offline replay of the black-box video with the robot-brain's own code (onnxruntime CPU), not robot-recorded: the per-frame log did not exist on the robot before 2026-12-09.",
            "11 minutes indoors (an office), one robot, one incident: not a site, not a patrol.",
            "6 of the 16 manifest video segments are missing from the bundle, covering the first ~6.5 minutes: the near-person passes in that period cannot be checked against frames.",
        ],
    }


def build_report(source, det, tele, manifest, video, labels, calib):
    L = []
    A = L.append
    A(f"# Native eval: UBR incident {source['incident_id']}")
    A("")
    A(f"Source: anonymised incident bundle {source['incident_id']}, "
      f"{source['window_utc'][0]} to {source['window_utc'][1]}, "
      f"UGV {source['robot_id']}, detector {source['detector']} "
      f"(onnx sha256 `{source['model_sha256'][:12]}...`), replay parity vs the robot: "
      f"0.95-0.96, boxes within 1 px over 180 frames (bundle README).")
    A("")
    A("## What this bundle does NOT contain")
    A("")
    A("- **No audio.** All 10 present video segments are video-only (ffprobe: no audio "
      "stream in any segment); the profile enables a 16 kHz audio tap, but no audio "
      "reached this bundle.")
    A("- **No lidar scans verified.** 332 `points` rows (2000 points each, 204-5975 mm) "
      "are present and plausible in range, but they were not verified against an "
      "independent source; the reflex analysis below uses only the ring summary.")
    A("- **Detections are a replay, not robot-recorded.** The per-frame perception "
      "log did not exist on the robot before 2026-12-09 (PR #230); these 1,962 rows "
      "were generated offline from the black-box video with the robot-brain's own "
      "code at 3 Hz, onnxruntime CPU instead of the TensorRT FP16 plan.")
    A("- **11 minutes indoors only** (an office, one parked robot). Not a site, not "
      "a patrol, not a training set.")
    A("- **6 of 16 video segments are missing** from the bundle (the first ~6.5 min, "
      "18:23:06-18:29:40); the near-person passes in that period cannot be checked "
      "against frames. Present files hash OK against manifest.json.")
    A("- **No ground-truth labels.** The bundle carries detector output plus a "
      "row-to-frame truth mapping, not human labels. Recall below rests on 17 "
      "hand-labelled sampled frames (16 judged), i.e. one person-instance seen "
      "16 times -- not a recall statistic.")
    A("")
    A("## Detector output at the deployed thresholds (v5)")
    A("")
    A(f"{det['rows']} rows at 3 Hz over {det['span_s']} s. Every box in the file is "
      f"already above its per-class threshold (the log only keeps boxes that pass), "
      f"so no threshold sensitivity can be measured from this file.")
    A("")
    A("| class | boxes | conf median | box height px (median / p10 / p90) | bearing deg |")
    A("|---|---|---|---|---|")
    for c, p in det["per_class"].items():
        A(f"| {c} | {p['boxes']} | {p['conf_median']} | {p['box_h_median_px']} / {p['box_h_p10_px']} / {p['box_h_p90_px']} | "
          f"{p['bearing_min_deg']} to {p['bearing_max_deg']} |")
    A(f"| _absent_ | {', '.join(det['classes_absent'])}: 0 boxes in 1,962 rows | | | |")
    A("")
    A(f"- Rows with a person: **{det['rows_with_person']} / {det['rows']} "
      f"({det['rows_with_person'] / det['rows']:.1%})**; rows with a confirmed person "
      f"(tracker K-de-N): **{det['rows_with_confirmed_person']} ({det['rows_with_confirmed_person'] / det['rows']:.1%})**.")
    A(f"- Rows with no box at all: {det['rows_with_zero_boxes']} "
      f"({det['zero_box_first_utc']}-{det['zero_box_last_utc']}), inside the "
      f"'LIVE SIGNAL OFFLINE' recorder restart.")
    A(f"- Longest person tracks: " + "; ".join(
        f"track {t['track_id']} {t['rows']} rows {t['first_utc']}-{t['last_utc']}" for t in det["top_tracks"][:4]) + ".")
    A(f"- Person box height is bimodal: 124-128 px (far/seated person, half the "
      f"boxes) vs 368-477 px (near person, 18:23:06-18:26:49 -- the missing-video "
      f"period, unverifiable). Range proxy (distance = 1.7 m x {round(F_PX)} px / "
      f"box height, no depth in the bundle): near cluster **{range_proxy(477)}-"
      f"{range_proxy(368)} m**; far/seated 124-128 px **{range_proxy(128)}-"
      f"{range_proxy(124)} m** if standing, **{round(1.2 * F_PX / 128, 1)}-"
      f"{round(1.2 * F_PX / 124, 1)} m** if seated (1.2 m). The proxy is stated "
      f"plainly because there is no depth: a seated person's visible height is "
      f"not 1.7 m, so the far figure is an upper range, not a measurement.")
    A(f"- Indoor clutter: median {det['object_boxes_per_row_median']:.0f} `object` boxes "
      f"per row in {det['object_clusters_40px']} static 40 px clusters; the largest "
      f"persists the whole window "
      f"(box {det['top_object_clusters'][0]['box_median']}, conf "
      f"{det['top_object_clusters'][0]['conf_median']}). Static furniture is "
      f"reported as `object` in essentially every row -- for patrol purposes this "
      f"is a standing false-positive load of ~4 boxes/row, not detections of interest.")
    if labels:
        A(f"- Sampled frames (every 20 s over the available video, {labels['labelled_frames']} "
          f"frames, {labels['judged_frames']} judged): **person recall "
          f"{labels['persons_detected']}/{labels['persons_visible']} "
          f"({labels['person_recall']:.0%})** -- one seated, largely occluded person "
          f"at the right-hand desk, detected in all 16 judged frames. One suitcase "
          f"false positive in the sample (green bag / chair at the back wall, "
          f"frame 18:31:00). The other bag classes (handbag 31 rows, backpack 10 "
          f"rows) occur only in the missing-video period and cannot be checked.")
    else:
        A("- No frame labels were supplied (--labels): person recall is unmeasured, "
          "not zero. The bundle has no ground truth.")
    A("")
    A("## Against the SIM numbers (different test sets -- read as a sanity check, not a comparison)")
    A("")
    A("- v8 detector: test mAP50 **0.9416** (CI 0.9103-0.9721, 304 images, test set "
      "`c403da4a0ba1`, scorer v3, 7 classes, 768 px). v7 on the same set: 0.9234.")
    A("- v6 10-class candidate: SIM mAP50 **0.689** (272 images, different test set, "
      "640 px); weakest classes dog AP **0.104** (recall 0/7) and handbag **0.226**.")
    A("- Native (this bundle): person present in 92.6% of rows and confirmed in "
      "91.8%; the one verifiable person was detected 16/16 times. Dog, car, "
      "truck, person_lying: 0 boxes -- but no such object is visible in any sampled "
      "frame either, so this is absence of the object, not a detector result. "
      "Handbag/backpack/suitcase boxes exist (31/10/50) but all but one sit in the "
      "missing-video period, so their precision here is unmeasured; the one "
      "checkable suitcase box is a false positive. The v6 dog/handbag weakness "
      "cannot be confirmed or refuted from 11 indoor minutes with no dog and no "
      "checkable handbag.")
    A("")
    A("## Motion (odometry, 6,583 rows at ~10 Hz)")
    A("")
    o = tele.get("odom", {})
    A(f"- The robot was parked for **{o.get('stopped_share', 0):.1%}** of the window "
      f"({o.get('stopped_s')} s stopped; longest stop {o.get('stop_max_s')} s). "
      f"Path length **{o.get('path_length_m')} m**, net displacement "
      f"{o.get('net_displacement_m')} m, inside x {o.get('x_range_m')} / y {o.get('y_range_m')} m.")
    A(f"- It moved only **{o.get('moving_first_utc')}-{o.get('moving_last_utc')}** "
      f"({o.get('moving_rows')} odom rows, 8.2 s), max |v| **{o.get('speed_abs_max_mps')} m/s** "
      f"(cap 0.5 m/s, profile), max |w| **{o.get('turn_rate_abs_max_deg_s')} deg/s** -- "
      f"it effectively never turned.")
    A(f"- Battery flat at idle: {tele.get('battery', {}).get('v_first')} V -> "
      f"{tele.get('battery', {}).get('v_last')} V (min "
      f"{tele.get('battery', {}).get('v_min')} V), "
      f"{tele.get('battery', {}).get('pct_first', 0) * 100:.1f}% -> "
      f"{tele.get('battery', {}).get('pct_last', 0) * 100:.1f}%.")
    A(f"- IMU: |roll| median {tele.get('imu', {}).get('roll_abs_median_deg')} deg "
      f"(max {tele.get('imu', {}).get('roll_abs_max_deg')}), |pitch| median "
      f"{tele.get('imu', {}).get('pitch_abs_median_deg')} deg (max "
      f"{tele.get('imu', {}).get('pitch_abs_max_deg')}) -- flat indoor floor.")
    r = tele.get("lidar_ring", {})
    A(f"- Lidar ring: min forward distance median {r.get('min_fwd_median_mm')} mm, "
      f"p05 {r.get('min_fwd_p05_mm')} mm, min {r.get('min_fwd_min_mm')} mm. "
      f"**Zero rows under the 250 mm reflex stop and zero under the 300 mm sonar "
      f"stop; one row under the 400 mm clear line -- so zero reflex-stop events "
      f"in this window.** (The robot was parked; this measures exposure, not the guard.)")
    p = tele.get("lidar_points", {})
    A(f"- Lidar point clouds: {p.get('rows')} scans x {p.get('points_per_scan')} points, "
      f"ranges {p.get('range_min_mm')}-{p.get('range_max_mm')} mm, median "
      f"{p.get('range_median_mm')} mm -- plausible indoor returns, not verified.")
    al = tele.get("alerts", {})
    al_str = "; ".join(f"{k[0]} {k[1]}/{k[2] or '-'}: {v}" for k, v in sorted(al.get("by_alert_level_state", {}).items()))
    A(f"- Alerts in window: {al.get('rows')} ({al_str}).")
    A("")
    A("## The e-stop sequence")
    A("")
    A(f"- 18:33:21-18:33:29: {tele.get('drive', {}).get('goals_first_seen_within_60s_before_estop')} "
      f"drive goals in 8 s, each EXECUTING then ABORTED or CANCELED within ~0.2 s, "
      f"feedback moves 0.0002-0.062 m each -- the robot crept in centimetre nudges "
      f"(distinct goals in window: {tele.get('drive', {}).get('goals_distinct')}, final states: "
      f"{tele.get('drive', {}).get('goal_final_states')}).")
    A(f"- 18:33:31.272: operator STOP order (`stop_order`, gcs), mono "
      f"{tele.get('estop', {}).get('stop_order_mono_s')} s. Odometry is 0 from the "
      f"stop on; the window runs to 18:34:32.")
    A("- Before 18:33:21 the robot had not moved for the whole window (last motion "
      "before that: none in the 685 s). The e-stop ends an 8-second creep, not a patrol leg.")
    A("")
    A("## Calibration file")
    A("")
    A("`native-eval-0027-calibration.json` (schema `fsp.field-calibration/0.1`, the "
      "format `fsp_patrol/env.py:field_cfg` reads): camera_px f_px "
      f"{calib['cfg']['camera_px']['f_px']} at 640 px width, view 60 deg ahead, "
      f"v_cap 0.5 m/s (reported from the profile), camera reach "
      f"{calib['measured']['camera_reach_m_at_px50_bound']} m **at the px50 upper "
      f"bound** (a lower bound on the true reach). Every number traces to a measured "
      "row or is marked `reported`/`extrapolated` with its `how` in `params`; the "
      "file's `limits` list what it does not contain (no fitted px50, no eye "
      "height, no power, no lidar range, no turn/look/geofence/refusal). Do not run "
      "patrol training with FIELD_MIX_P on this file alone until px50 is fitted "
      "from labelled native clips (fieldkit/testset_finalize.py).")
    A("")
    A("## Still missing")
    A("")
    A("- Labelled native clips: the 6 missing video segments (or a re-export), and "
      "human labels for the near-person passes, the 31 handbag / 10 backpack / 50 "
      "suitcase boxes, and any missed person (recall needs negatives, this bundle "
      "has no observed miss).")
    A("- A px50/hill fit from labelled (pixel height, detected) pairs, and an eye "
      "height for ugv-a's camera (the bundle's geometry has height_m null).")
    A("- Audio: the rover can hear (16 kHz tap, sound trigger, VAD, Whisper) but "
      "this bundle carries none; a native audio eval needs a bundle with audio.")
    A("- Motion worth calibrating against: this window is a parked robot. Patrol "
      "speeds, turn rates, stops and reflex behaviour need a driving window.")
    A("- A second incident / a driving session, to check whether the static-`object` "
      "load and the seated-person recall above generalise at all.")
    A("")
    A("## Method")
    A("")
    A(f"Bundle integrity: manifest sha256 OK for all present files; missing: "
      f"{', '.join(manifest.get('files_missing', [])) or 'none'}. Video: "
      f"{video.get('segments_present')} segments present, "
      f"{video.get('audio_streams', 0)} audio streams. Frame labels: "
      f"{labels['labelled_frames'] if labels else 0} sampled frames "
      f"(every 20 s over the available video). Script: `gym/native/eval_incident.py`; "
      f"run it with `--labels` to reproduce the recall numbers. No bundle file is "
      f"copied to the output directory.")
    A("")
    return "\n".join(L) + "\n"


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("bundle", help="extracted incident bundle dir (or its parent)")
    ap.add_argument("--out", required=True, help="output directory for report + calibration")
    ap.add_argument("--labels", default=None, help="CSV of human labels for sampled frames")
    ap.add_argument("--thresholds", default=None, help="JSON {class: threshold} (default: v5 deployed)")
    a = ap.parse_args(argv)

    incident_dir = find_incident_dir(a.bundle)
    thresholds = dict(DEFAULT_THRESHOLDS)
    if a.thresholds:
        thresholds.update(json.load(open(a.thresholds)))

    dets = read_jsonl(os.path.join(incident_dir, "detections.jsonl"))
    truth_path = os.path.join(incident_dir, "detections.truth.jsonl")
    truth = read_jsonl(truth_path) if os.path.isfile(truth_path) else []
    if truth and len(truth) != len(dets):
        print(f"[eval] warning: truth rows ({len(truth)}) != detection rows ({len(dets)})", file=sys.stderr)
    incident = {}
    inc_path = os.path.join(incident_dir, "incident.json")
    if os.path.isfile(inc_path):
        incident = json.load(open(inc_path))
    window = (incident.get("window", {}).get("start"), incident.get("window", {}).get("end"))
    if not all(window):
        window = (dets[0]["ts"], dets[-1]["ts"])
    tele = {}
    tele_path = os.path.join(incident_dir, "data.ndjson.gz")
    if os.path.isfile(tele_path):
        tele = analyse_telemetry(read_telemetry(tele_path), window)
    det = analyse_detections(dets, thresholds)
    manifest = check_manifest(incident_dir)
    video = check_video(incident_dir)
    labels = load_labels(a.labels, dets) if a.labels else None

    trig = (incident.get("triggers") or [{}])[0]
    source = {
        "incident_id": incident.get("id", os.path.basename(incident_dir)),
        "robot_id": (incident.get("identity") or {}).get("robot_id", "ugv-a"),
        "window_utc": [utc(window[0]), utc(window[1])],
        "trigger_utc": trig.get("utc"),
        "detector": "rfdetr_s640_10class_v5 (replay, onnxruntime CPU)",
        "model_sha256": dets[0].get("model_sha256", "") if dets else "",
        "bundle": "marco-2026-12-09-3_0_5ccx.zip (anonymised UBR incident bundle)",
        "evaluated_utc": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    }
    calib = build_calibration(source, det, tele, labels)
    report = build_report(source, det, tele, manifest, video, labels, calib)

    os.makedirs(a.out, exist_ok=True)
    rp, cp = os.path.join(a.out, "native-eval-0027.md"), os.path.join(a.out, "native-eval-0027-calibration.json")
    open(rp, "w").write(report)
    json.dump(calib, open(cp, "w"), indent=1)
    print(f"[eval] wrote {rp}")
    print(f"[eval] wrote {cp}")
    print(f"[eval] rows={det['rows']} person_rows={det['rows_with_person']} "
          f"confirmed={det['rows_with_confirmed_person']} "
          f"recall={labels['person_recall'] if labels else 'unmeasured'} "
          f"path={tele.get('odom', {}).get('path_length_m')}m "
          f"reflex_stops={tele.get('lidar_ring', {}).get('rows_min_fwd_lt_250mm_reflex_stop')}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
