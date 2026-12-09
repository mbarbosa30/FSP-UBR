"""Baseline scoring STUB: the deployed detector's detections.jsonl against human labels, with Clopper-Pearson intervals.

It runs on the COCO skeleton from the ingest after a human filled in annotations and set images[].fsp.reviewed. It does not
claim anything about which model produced the lines: it prints the model_sha256 values it saw, and --expect-model-sha256
turns a mismatch into an error. Counts are per class at one working confidence (ASSUMED, set with --conf) and IoU 0.5.
There is no mAP here on purpose; add the repo's shared scorer when this moves into robot-gym.
"""
from __future__ import annotations

import json
import os

from .classes import CLASSES
from .common import KeyLog, ReadStats, atomic_write, clopper_pearson, rate_ci, write_json
from .parsers import parse_detections


def iou(a, b):
    ix = max(0.0, min(a[2], b[2]) - max(a[0], b[0]))
    iy = max(0.0, min(a[3], b[3]) - max(a[1], b[1]))
    inter = ix * iy
    u = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter
    return inter / u if u > 0 else 0.0


def load_detections(paths):
    dets, stats = [], {}
    for p in paths:
        st = ReadStats()
        dets += [d for d in parse_detections(p, KeyLog(), st)]
        stats[os.path.basename(p)] = st.as_dict()
    return dets, stats


def index_by_boot(dets):
    per = {}
    for d in dets:
        t = d["frame_t"] if d["frame_t"] is not None else d["mono_s"]
        if d["boot_id"] is not None and t is not None:
            per.setdefault(d["boot_id"], []).append((t, d))
    for v in per.values():
        v.sort(key=lambda r: r[0])
    return per


def nearest(per, boot, t, tol):
    import bisect
    rows = per.get(boot)
    if not rows or t is None:
        return None
    ts = [r[0] for r in rows]
    i = bisect.bisect_left(ts, t)
    best = None
    for j in (i - 1, i):
        if 0 <= j < len(rows) and abs(rows[j][0] - t) <= tol and (best is None or abs(rows[j][0] - t) < abs(best[0] - t)):
            best = rows[j]
    return best[1] if best else None


def score(coco, dets, conf=0.30, iou_thr=0.5, tol_s=0.06, missing_as_empty=False, expect_model=None):
    cats = {c["id"]: c["name"] for c in coco.get("categories", [])}
    if [cats[k] for k in sorted(cats)] != CLASSES:
        raise ValueError("category list does not match the 10-class order: " + ", ".join(cats[k] for k in sorted(cats)))
    gts = {}
    for a in coco.get("annotations", []):
        x, y, w, h = a["bbox"]
        gts.setdefault(a["image_id"], []).append((cats[a["category_id"]], [x, y, x + w, y + h]))
    per = index_by_boot(dets)
    models = sorted({d["model_sha256"] for d in dets if d["model_sha256"]})
    if expect_model and models != [expect_model]:
        raise ValueError(f"model_sha256 in detections {models} is not the expected {expect_model}")
    tp = {c: 0 for c in CLASSES}; fn = dict(tp); fp = dict(tp); n_gt = dict(tp); n_pred = dict(tp)
    scored = fa_frames = 0
    skipped = {"not_reviewed": 0, "no_detection_record": 0}
    for im in coco.get("images", []):
        meta = im.get("fsp") or {}
        g = gts.get(im["id"], [])
        if not (meta.get("reviewed") or g):
            skipped["not_reviewed"] += 1
            continue
        d = nearest(per, meta.get("boot_id"), meta.get("mono_s"), tol_s)
        if d is None and not missing_as_empty:
            skipped["no_detection_record"] += 1
            continue
        preds = []
        if d is not None:
            fw, fh = d["frame_size"] or (None, None)
            sx = (im["width"] / fw) if fw and im.get("width") else 1.0
            sy = (im["height"] / fh) if fh and im.get("height") else 1.0
            for b in d["boxes"]:
                if b["cls_name"] and (b["conf"] is None or b["conf"] >= conf):
                    x1, y1, x2, y2 = b["xyxy"]
                    preds.append((b["cls_name"], [x1 * sx, y1 * sy, x2 * sx, y2 * sy], b["conf"] or 0.0))
        scored += 1
        used = [False] * len(g)
        frame_fp = 0
        for c, bx, cf in sorted(preds, key=lambda p: -p[2]):
            n_pred[c] += 1
            best, bi = iou_thr, -1
            for i, (gc, gb) in enumerate(g):
                if not used[i] and gc == c:
                    v = iou(bx, gb)
                    if v >= best:
                        best, bi = v, i
            if bi >= 0:
                used[bi] = True
                tp[c] += 1
            else:
                fp[c] += 1
                frame_fp += 1
        for i, (gc, _) in enumerate(g):
            n_gt[gc] += 1
            if not used[i]:
                fn[gc] += 1
        fa_frames += 1 if frame_fp else 0
    per_class = {}
    for c in CLASSES:
        per_class[c] = {"gt": n_gt[c], "pred": n_pred[c], "tp": tp[c], "fp": fp[c], "fn": fn[c],
                        "recall": rate_ci(tp[c], n_gt[c]), "precision": rate_ci(tp[c], n_pred[c])}
    return {"schema": "fsp.native-baseline-score/0.1", "status": "STUB: counts at one working confidence, no mAP",
            "FIELD": True, "conf": conf, "iou": iou_thr, "match_tol_s": tol_s, "model_sha256_seen": models,
            "images_scored": scored, "images_skipped": skipped, "frames_with_a_false_positive": rate_ci(fa_frames, scored),
            "per_class": per_class}


def text(res) -> str:
    L = [f"baseline score (FIELD, stub): {res['images_scored']} reviewed frames, conf {res['conf']}, IoU {res['iou']}",
         f"skipped: {res['images_skipped']}", f"model_sha256 seen: {', '.join(res['model_sha256_seen']) or 'none'}", ""]
    for c, v in res["per_class"].items():
        if v["gt"] or v["pred"]:
            r = v["recall"]
            ci = f" [{r['ci95'][0]:.2f}, {r['ci95'][1]:.2f}]" if r["ci95"] else ""
            L.append(f"{c:13s} gt {v['gt']:4d}  tp {v['tp']:4d}  fp {v['fp']:4d}  fn {v['fn']:4d}  recall "
                     f"{'n/a' if r['p'] is None else format(r['p'], '.2f')}{ci}")
    f = res["frames_with_a_false_positive"]
    L.append("")
    L.append(f"frames with at least one false positive: {f['k']}/{f['n']}" + (f" [{f['ci95'][0]:.2f}, {f['ci95'][1]:.2f}]" if f["ci95"] else ""))
    L.append("Small counts give wide intervals. Say what the interval is, not just the point.")
    return "\n".join(L) + "\n"


def run(labels_path, det_paths, out_json, **kw):
    coco = json.load(open(labels_path))
    dets, stats = load_detections(det_paths)
    res = score(coco, dets, **kw)
    res["detections_read"] = stats
    write_json(out_json, res)
    atomic_write(os.path.splitext(out_json)[0] + ".txt", text(res))
    return res
