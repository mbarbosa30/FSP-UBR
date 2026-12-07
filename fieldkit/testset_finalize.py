"""Turn labelled black-box frames into a FIELD COCO test set, and score the robot's own detector on it.

    python3 fieldkit/testset_finalize.py field-testset labels.json --out field-coco [--camera-profile field-wvga --cam-h 0.15]

Reads field-testset/items.json and images/ (fieldkit/blackbox_testset.py) and the labels.json saved from label.html.
Frames marked unsure, or never marked done, are left out. Faces the labeller marked are pixelated in the copy.

Writes, all on this machine:
  <out>/test/            the frames, _annotations.coco.json (class person, same category list as gym/fsp_to_coco.py),
                         _conditions.json (scene lit/dark, camera profile and height)
  <out>/dataset_card.json  source FIELD, test only: training permission fields stay null (gym/field.py refuses to train)
  <out>/robot_baseline.json  the robot's detector, scored from its own boxes: recall at 0.3 and 0.5 by stratum, scene and
                         person height in pixels, false boxes per frame, and a refit of the pixel-height curve
                         (px50, hill: the camera_px of a field calibration file)

Then, on the machine with our detector (the data owner's DGX):
  python3 gym/eval_detector.py --data <out> --ckpt <run> --no-publish
(the card marks it FIELD: no frame is posted, the score stays private.)
"""
import argparse, json, math, os, shutil
from collections import defaultdict

import numpy as np

# the same order as gym/fsp_to_coco.py CATS (test_field_testset.py checks it), so category ids match the trained model's
CATS = ["person", "vehicle", "robot", "clutter", "animal", "anomaly", "fence_damage"]
H_BINS = [(0, 40), (40, 70), (70, 100), (100, 130), (130, 170), (170, 230), (230, 10000)]


def iou(a, b):
    ax1, ay1, bx1, by1 = a[0] + a[2], a[1] + a[3], b[0] + b[2], b[1] + b[3]
    iw, ih = max(0, min(ax1, bx1) - max(a[0], b[0])), max(0, min(ay1, by1) - max(a[1], b[1]))
    i = iw * ih; u = a[2] * a[3] + b[2] * b[3] - i
    return i / u if u > 0 else 0.0


def match(gt, pred, thr, iou_min=0.5):
    """Greedy by score. Returns (hit flags per gt, number of unmatched predictions at or above thr)."""
    P = sorted([p for p in pred if p[4] >= thr], key=lambda p: -p[4]); hit = [False] * len(gt); fp = 0
    for p in P:
        best, bi = iou_min, -1
        for k, g in enumerate(gt):
            if not hit[k]:
                v = iou(g, p)
                if v >= best:
                    best, bi = v, k
        if bi >= 0:
            hit[bi] = True
        else:
            fp += 1
    return hit, fp


def hbin(h):
    return next(f"{a}-{b}px" if b < 10000 else f"{a}px+" for a, b in H_BINS if a <= h < b)


def wilson(k, n):
    if not n:
        return None
    p, z = k / n, 1.96; d = 1 + z * z / n; c = (p + z * z / (2 * n)) / d; w = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
    return [round(max(0, c - w), 3), round(min(1, c + w), 3)]


def fit_curve(pairs):
    """Least squares for pf = 1 / (1 + (px50 / px) ** hill) on (person px height, detected 0/1) pairs, by grid search."""
    if len(pairs) < 20:
        return None
    px = np.array([p for p, _ in pairs], float); y = np.array([d for _, d in pairs], float); best = None
    for p50 in np.arange(30, 260, 2.0):
        for hill in np.arange(1.0, 14.0, 0.5):
            f = 1 / (1 + (p50 / px) ** hill); eps = 1e-6
            ll = float(np.sum(y * np.log(f + eps) + (1 - y) * np.log(1 - f + eps)))
            if best is None or ll > best[0]:
                best = (ll, p50, hill)
    return {"px50": round(best[1], 1), "hill": round(best[2], 1), "n": len(pairs), "note": "per frame, score >= 0.5, IoU >= 0.5; refits camera_px for a field calibration file"}


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("testset"); ap.add_argument("labels"); ap.add_argument("--out", required=True)
    ap.add_argument("--camera-profile", default="field"); ap.add_argument("--cam-h", type=float, default=None, help="camera height above ground, m")
    ap.add_argument("--min-px", type=int, default=12, help="people shorter than this are kept but marked too small to call (as eval_detector does)")
    a = ap.parse_args()
    import cv2
    items = json.load(open(os.path.join(a.testset, "items.json")))["items"]; labels = json.load(open(a.labels)).get("labels", {})
    os.makedirs(os.path.join(a.out, "test"), exist_ok=True)
    coco = {"images": [], "annotations": [], "categories": [{"id": i, "name": n, "supercategory": "thing"} for i, n in enumerate(CATS)]}
    conds, base = {}, defaultdict(lambda: [0, 0]); fps = defaultdict(lambda: [0, 0]); curve = []; kept = skipped = faces = 0; aid = 0
    for it in items:
        r = labels.get(it["id"]) or {}
        if not r.get("done") or r.get("unsure"):
            skipped += 1; continue
        gt = [list(it["robot_boxes"][k][:4]) for k in r.get("accepted", []) if k < len(it["robot_boxes"])] + [list(b) for b in r.get("people", [])]
        img = cv2.imread(os.path.join(a.testset, "images", it["id"]))
        for f in r.get("faces", []):
            x, y, w, h = f; roi = img[max(0, y):y + h, max(0, x):x + w]
            if roi.size:
                small = cv2.resize(roi, (max(1, roi.shape[1] // 6), max(1, roi.shape[0] // 6)), interpolation=cv2.INTER_AREA)
                img[max(0, y):y + h, max(0, x):x + w] = cv2.resize(small, (roi.shape[1], roi.shape[0]), interpolation=cv2.INTER_NEAREST); faces += 1
        cv2.imwrite(os.path.join(a.out, "test", it["id"]), img, [cv2.IMWRITE_JPEG_QUALITY, 95])
        iid = len(coco["images"]); coco["images"].append({"id": iid, "file_name": it["id"], "width": it["w"], "height": it["h"]})
        for g in gt:
            coco["annotations"].append({"id": aid, "image_id": iid, "category_id": 0, "bbox": [float(v) for v in g], "area": float(g[2] * g[3]), "iscrowd": 0}); aid += 1
        conds[it["id"]] = {"tod": it["scene"], "weather": "indoor", "profile": a.camera_profile, "hbin": f"{a.cam_h:.2f}m" if a.cam_h is not None else "unknown",
                           "stratum": it["stratum"], "source": "field"}
        # the robot's detector, from its own boxes (the tyre is a box like any other: a false one)
        pred = [list(b[:5]) for b in it["robot_boxes"]]
        big = [g for g in gt if g[3] >= a.min_px]
        for thr in (0.3, 0.5):
            hit, fp = match(big, pred, thr)
            for keys in (("all",), ("stratum", it["stratum"]), ("scene", it["scene"])):
                k = (thr,) + keys; base[k][0] += sum(hit); base[k][1] += len(big)
            for g, h in zip(big, hit):
                base[(thr, "height", hbin(g[3]))][0] += h; base[(thr, "height", hbin(g[3]))][1] += 1
            fps[(thr, it["scene"])][0] += fp; fps[(thr, it["scene"])][1] += 1; fps[(thr, "all")][0] += fp; fps[(thr, "all")][1] += 1
            if thr == 0.5:
                curve += [(g[3], int(h)) for g, h in zip(big, hit)]
        kept += 1
    json.dump(coco, open(os.path.join(a.out, "test", "_annotations.coco.json"), "w"))
    json.dump(conds, open(os.path.join(a.out, "test", "_conditions.json"), "w"))
    json.dump({"source": "FIELD", "label": "FIELD", "purpose": "test only", "frames": kept, "people": aid, "faces_pixelated_after_labelling": faces,
               "heads_pixelated_before_labelling": True, "permission": {"owner": None, "consent": None, "retention": None},
               "note": "Real robot frames: they never leave the machines of the data owner and the labeller. Training needs the owner's written permission in the fields above."},
              open(os.path.join(a.out, "dataset_card.json"), "w"), indent=1)
    rows = {}
    for (thr, *k), (h, n) in sorted(base.items(), key=lambda kv: str(kv[0])):
        rows.setdefault(f"score>={thr}", {})[":".join(k)] = {"found": h, "people": n, "recall": round(h / n, 3) if n else None, "ci95": wilson(h, n)}
    fa = {f"score>={thr}": {s: round(f / n, 3) for (t, s), (f, n) in fps.items() if t == thr} for thr in (0.3, 0.5)}
    out = {"schema": "fsp.robot-baseline/0.1", "label": "FIELD", "frames": kept, "people": aid, "frames_left_out": skipped,
           "recall": rows, "false_boxes_per_frame": fa, "pixel_curve": fit_curve(curve),
           "note": "The robot's detector scored from the boxes it drew on these frames (sampled at 1.5 Hz, kept at 0.10 and up). People shorter than min_px are not counted."}
    json.dump(out, open(os.path.join(a.out, "robot_baseline.json"), "w"), indent=1)
    print(f"[finalize] {kept} frames, {aid} people, {skipped} left out, {faces} faces pixelated -> {a.out}")
    for thr in (0.3, 0.5):
        r = rows.get(f"score>={thr}", {}).get("all") or {}
        print(f"[finalize] robot detector at {thr}: recall {r.get('recall')} {r.get('ci95')}, false boxes per frame {fa[f'score>={thr}'].get('all')}")
    if out["pixel_curve"]:
        print(f"[finalize] pixel curve: px50 {out['pixel_curve']['px50']}, hill {out['pixel_curve']['hill']} (n={out['pixel_curve']['n']})")


if __name__ == "__main__":
    main()
