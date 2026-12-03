"""Score a trained detector on held-out FSP frames, by class and by condition (time of day x weather).

    python eval_detector.py --data ~/fsp-coco --ckpt runs/det-b/checkpoint_best_total.pth --size nano

Reads <data>/test (or --split) with _annotations.coco.json and _conditions.json (written by fsp_to_coco.py), runs the
model on every image, matches predictions to ground truth (same class, IoU >= 0.5, greedy by confidence) and reports:

  * recall per class per condition, as passes / trials, so the hub can put Clopper-Pearson intervals on it
  * false alarms per image per condition
  * mAP50 over the split (class-aware, all-point interpolation)

Writes <out>/eval.json. With HJ_URL and HJ_RUNNER_TOKEN set it also posts one hub result per (class, condition) to the
suite fsp/detector-conditions-v0, publishes that suite's card, and updates the model card with the headline numbers.
Nothing but counts leaves the machine.
"""
import argparse, glob, json, os, sys, time
from collections import defaultdict

SUITE = "fsp/detector-conditions-v0"


def iou(a, b):
    ix = max(0.0, min(a[2], b[2]) - max(a[0], b[0])); iy = max(0.0, min(a[3], b[3]) - max(a[1], b[1]))
    inter = ix * iy
    u = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter
    return inter / u if u > 0 else 0.0


def match(gts, preds, thr_iou):
    """gts: [(cls, box)], preds: [(cls, box, conf)] -> (matched gt flags, per-pred tp flags)."""
    used, tp = [False] * len(gts), []
    for c, b, s in sorted(preds, key=lambda p: -p[2]):
        best, bi = thr_iou, -1
        for i, (gc, gb) in enumerate(gts):
            if not used[i] and gc == c:
                v = iou(b, gb)
                if v >= best:
                    best, bi = v, i
        if bi >= 0:
            used[bi] = True
        tp.append((c, s, bi >= 0))
    return used, tp


def ap(tps, n_gt):
    if n_gt == 0:
        return None
    tps = sorted(tps, key=lambda x: -x[0]); tp = fp = 0; prec, rec = [], []
    for _, ok in tps:
        tp += ok; fp += not ok; prec.append(tp / (tp + fp)); rec.append(tp / n_gt)
    for i in range(len(prec) - 2, -1, -1):
        prec[i] = max(prec[i], prec[i + 1])
    area, last = 0.0, 0.0
    for p, r in zip(prec, rec):
        area += p * (r - last); last = r
    return area


def find_ckpt(path):
    if os.path.isfile(path):
        return path
    for pat in ("checkpoint_best_total.pth", "checkpoint_best_ema.pth", "checkpoint_best_regular.pth", "*best*.pth", "*best*.ckpt", "checkpoint*.pth", "*.ckpt"):
        hits = sorted(glob.glob(os.path.join(path, "**", pat), recursive=True), key=os.path.getmtime)
        if hits:
            return hits[-1]
    sys.exit(f"no checkpoint found under {path}")


def main():
    ap_ = argparse.ArgumentParser()
    ap_.add_argument("--data", required=True, help="COCO folder from fsp_to_coco.py")
    ap_.add_argument("--split", default="test")
    ap_.add_argument("--ckpt", required=True, help="checkpoint file, or the run folder to search")
    ap_.add_argument("--size", default="nano", choices=["nano", "small", "medium", "base"])
    ap_.add_argument("--conf", type=float, default=0.35, help="score threshold for recall and false alarms")
    ap_.add_argument("--iou", type=float, default=0.5)
    ap_.add_argument("--min-px", type=int, default=12, help="ignore ground truth shorter than this (too small to call)")
    ap_.add_argument("--model-id", default="hj/patrol-det")
    ap_.add_argument("--out", default=None)
    ap_.add_argument("--limit", type=int, default=0, help="score only the first N images (smoke test)")
    a = ap_.parse_args()

    d = os.path.join(a.data, a.split)
    coco = json.load(open(os.path.join(d, "_annotations.coco.json")))
    conds = json.load(open(os.path.join(d, "_conditions.json"))) if os.path.exists(os.path.join(d, "_conditions.json")) else {}
    names = {c["id"]: c["name"] for c in coco["categories"]}
    by_img = defaultdict(list)
    for g in coco["annotations"]:
        x, y, w, h = g["bbox"]
        by_img[g["image_id"]].append((g["category_id"], [x, y, x + w, y + h], h))
    images = coco["images"][: a.limit or None]

    import rfdetr
    from PIL import Image
    ckpt = find_ckpt(a.ckpt)
    Model = getattr(rfdetr, {"nano": "RFDETRNano", "small": "RFDETRSmall", "medium": "RFDETRMedium", "base": "RFDETRBase"}[a.size])
    try:
        model = Model(pretrain_weights=ckpt, trust_checkpoint=True, num_classes=len(names))
    except TypeError:
        model = Model(pretrain_weights=ckpt, trust_checkpoint=True)
    try:
        model.optimize_for_inference()
    except Exception:
        pass
    print(f"[eval] {len(images)} images from {d} · checkpoint {ckpt}")

    raw, t0 = [], time.time()
    for k, im in enumerate(images):
        det = model.predict(Image.open(os.path.join(d, im["file_name"])).convert("RGB"), threshold=0.05)
        preds = [(int(c), [float(v) for v in b], float(s)) for b, c, s in zip(det.xyxy, det.class_id, det.confidence)]
        raw.append((im, preds))
        if k % 200 == 0:
            print(f"[eval] {k}/{len(images)}")
    ms = (time.time() - t0) / max(1, len(images)) * 1000

    # class ids: RF-DETR keeps the dataset's category ids, but some versions shift them by one; take the shift that agrees best
    def agree(off):
        n = 0
        for im, preds in raw:
            gts = [(c, b) for c, b, _ in by_img[im["id"]]]
            u, _ = match(gts, [(c - off, b, s) for c, b, s in preds if s >= a.conf], a.iou)
            n += sum(u)
        return n
    off = max((0, 1, -1), key=agree)
    if off:
        print(f"[eval] predicted class ids are shifted by {off} from the dataset's; corrected")

    trials, passes, fa, n_img, tps, n_gt = defaultdict(int), defaultdict(int), defaultdict(int), defaultdict(int), defaultdict(list), defaultdict(int)
    for im, preds in raw:
        cd = conds.get(im["file_name"], {})
        ck = f"{cd.get('tod') or 'any'}-{cd.get('weather') or 'any'}"
        gts_all = by_img[im["id"]]
        gts = [(c, b) for c, b, h in gts_all if h >= a.min_px]
        small = [(c, b) for c, b, h in gts_all if h < a.min_px]
        p = [(c - off, b, s) for c, b, s in preds]
        # mAP over every prediction; small ground truth neither counts as a miss nor makes a hit a false alarm
        used, tp = match(gts + small, p, a.iou)
        for c, s, ok in tp:
            tps[c].append((s, ok))
        for c, _ in gts:
            n_gt[c] += 1
        # recall and false alarms at the working threshold
        used, tp = match(gts + small, [x for x in p if x[2] >= a.conf], a.iou)
        n_img[ck] += 1
        for i, (c, _) in enumerate(gts):
            trials[(names.get(c, str(c)), ck)] += 1; passes[(names.get(c, str(c)), ck)] += used[i]
        fa[ck] += sum(1 for c, s, ok in tp if not ok)

    aps = {names.get(c, str(c)): ap(tps[c], n_gt[c]) for c in names}
    aps = {k: v for k, v in aps.items() if v is not None}
    map50 = sum(aps.values()) / len(aps) if aps else 0.0
    rows = [{"class": cls, "condition": ck, "trials": trials[(cls, ck)], "passes": passes[(cls, ck)]} for cls, ck in sorted(trials)]
    tot = lambda cls: (sum(r["passes"] for r in rows if r["class"] == cls), sum(r["trials"] for r in rows if r["class"] == cls))
    recall = {cls: (p / t if t else None) for cls in names.values() for p, t in [tot(cls)]}
    out = {"checkpoint": os.path.basename(ckpt), "split": a.split, "images": len(images), "map50": round(map50, 4), "ap50": {k: round(v, 4) for k, v in aps.items()},
           "conf": a.conf, "iou": a.iou, "ms_per_image": round(ms, 1), "recall": {k: (round(v, 4) if v is not None else None) for k, v in recall.items()},
           "false_alarms_per_image": {ck: round(fa[ck] / n_img[ck], 3) for ck in n_img}, "rows": rows}
    od = a.out or os.path.dirname(ckpt)
    os.makedirs(od, exist_ok=True)
    json.dump(out, open(os.path.join(od, "eval.json"), "w"), indent=1)
    print(f"[eval] mAP50 {map50:.3f} · " + " · ".join(f"{k} {v:.2f}" for k, v in recall.items() if v is not None))
    print(f"[eval] wrote {os.path.join(od, 'eval.json')}")

    if os.environ.get("HJ_URL") and os.environ.get("HJ_RUNNER_TOKEN"):
        sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "runner"))
        from hj import Hub
        hub = Hub()
        hub.publish("suite", SUITE, "Detector by condition", {
            "metric": "recall at IoU 0.5 per class, per time of day x weather", "target": 0.95, "source": "held-out synthetic FSP frames",
            "classes": list(names.values()), "conditions": sorted(n_img), "conf": a.conf, "min_px": a.min_px,
            "note": "synthetic only until real field frames are added; field numbers decide deployment"},
            summary="How often the patrol detector finds each class in each light and weather, with confidence intervals.")
        for r in rows:
            hub.result(SUITE, f"{r['class']}@{r['condition']}", a.model_id, r["trials"], r["passes"],
                       fa_per_image=out["false_alarms_per_image"].get(r["condition"]), conf=a.conf)
        try:
            card = (hub.get("model", a.model_id) or {}).get("card") or {}
        except Exception:
            card = {}
        card.update({"eval": {"suite": SUITE, "map50": out["map50"], "recall": out["recall"], "ms_per_image": out["ms_per_image"], "images": out["images"]}})
        hub.publish("model", a.model_id, a.model_id.split("/")[-1], card, summary=f"Patrol detector · mAP50 {map50:.2f} on held-out synthetic frames")
        print(f"[eval] posted {len(rows)} results to {SUITE}")


if __name__ == "__main__":
    main()
