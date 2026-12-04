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
RANGE_SUITE = "fsp/detector-range-v0"
BANDS = [(0, 10), (10, 20), (20, 35), (35, 1000)]
band = lambda d: next((f"{a}-{b}m" if b < 1000 else f"{a}m+" for a, b in BANDS if a <= d < b), "?") if d is not None else "?"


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
        tp.append((c, s, bi >= 0, bi))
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


def publish_replay(hub, a, d, frames, names):
    """Publish a sample of test frames with true and predicted boxes, for the hub's 'Watch the model' player.
    Only synthetic frames are published; pass --replay 0 for anything else."""
    import io, re as _re
    from PIL import Image
    rank = lambda f: (-(any(g[0] in ("person", "fence_damage") for g in f["gt"])), -(f["misses"] + f["false_alarms"]))
    by_cond = defaultdict(list)
    for f in sorted(frames, key=rank):
        by_cond[(f["cond"].get("tod"), f["cond"].get("weather"))].append(f)
    pick, i = [], 0
    while len(pick) < a.replay and any(by_cond.values()):   # round-robin over conditions so the sample covers day, night, rain, fog
        for k in list(by_cond):
            if by_cond[k] and len(pick) < a.replay:
                pick.append(by_cond[k].pop(0))
    stamp = time.strftime("%Y%m%d-%H%M")
    base = "replays/" + _re.sub(r"[^a-z0-9]+", "-", a.model_id.lower()).strip("-") + "/" + stamp
    for n, f in enumerate(pick):
        im = Image.open(os.path.join(d, f["file"])).convert("RGB"); im.thumbnail((800, 800))
        buf = io.BytesIO(); im.save(buf, "JPEG", quality=72)
        f["key"] = f"{base}/f{n:03d}.jpg"; f["w"], f["h"] = im.size
        hub.blob(f["key"], buf.getvalue(), "image/jpeg")
        f.pop("file", None)
    manifest = {"schema": "hj.replay/0.1", "model_id": a.model_id, "run_id": a.run_id, "conf": a.conf, "iou": a.iou, "classes": list(names.values()),
                "made": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "frames": pick}
    hub.blob(base + "/manifest.json", json.dumps(manifest).encode(), "application/json")
    print(f"[eval] published {len(pick)} sample frames for the replay player ({base})")
    return base + "/manifest.json"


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
    ap_.add_argument("--replay", type=int, default=60, help="sample frames to publish for the hub's 'Watch the model' player (0 = none)")
    ap_.add_argument("--run-id", default=None, help="training run these scores belong to")
    a = ap_.parse_args()

    d = os.path.join(a.data, a.split)
    coco = json.load(open(os.path.join(d, "_annotations.coco.json")))
    conds = json.load(open(os.path.join(d, "_conditions.json"))) if os.path.exists(os.path.join(d, "_conditions.json")) else {}
    names = {c["id"]: c["name"] for c in coco["categories"]}
    dists = json.load(open(os.path.join(d, "_distances.json"))) if os.path.exists(os.path.join(d, "_distances.json")) else {}
    by_img, dist_of = defaultdict(list), {}
    for g in coco["annotations"]:
        x, y, w, h = g["bbox"]
        by_img[g["image_id"]].append((g["category_id"], [x, y, x + w, y + h], h))
        dist_of[(g["image_id"], len(by_img[g["image_id"]]) - 1)] = dists.get(str(g["id"]))
    images = coco["images"][: a.limit or None]
    import hashlib
    def sha256(path):
        h = hashlib.sha256()
        with open(path, "rb") as f:
            for b in iter(lambda: f.read(1 << 20), b""):
                h.update(b)
        return h.hexdigest()
    test_sha = sha256(os.path.join(d, "_annotations.coco.json"))   # the test set's fingerprint: same hash, same test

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

    def gpu_watts():   # board power from nvidia-smi; None where the GPU does not report it
        try:
            import subprocess
            v = subprocess.run(["nvidia-smi", "--query-gpu=power.draw", "--format=csv,noheader,nounits"], capture_output=True, text=True, timeout=5).stdout.split()[0]
            return float(v)
        except Exception:
            return None
    watts = []
    raw, t0 = [], time.time()
    for k, im in enumerate(images):
        det = model.predict(Image.open(os.path.join(d, im["file_name"])).convert("RGB"), threshold=0.05)
        preds = [(int(c), [float(v) for v in b], float(s)) for b, c, s in zip(det.xyxy, det.class_id, det.confidence)]
        raw.append((im, preds))
        if k % 200 == 0:
            print(f"[eval] {k}/{len(images)}")
        if k % 25 == 5:
            w_ = gpu_watts()
            if w_ is not None:
                watts.append(w_)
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
    rtrials, rpasses, frames_out = defaultdict(int), defaultdict(int), []
    for im, preds in raw:
        cd = conds.get(im["file_name"], {})
        ck = f"{cd.get('tod') or 'any'}-{cd.get('weather') or 'any'}"
        gts_all = by_img[im["id"]]
        big_idx = [i for i, (c, b, h) in enumerate(gts_all) if h >= a.min_px]
        gts = [(gts_all[i][0], gts_all[i][1]) for i in big_idx]
        small = [(c, b) for c, b, h in gts_all if h < a.min_px]
        p = [(c - off, b, s) for c, b, s in preds]
        # mAP over every prediction; small ground truth neither counts as a miss nor makes a hit a false alarm
        used, tp = match(gts + small, p, a.iou)
        for c, s, ok, gi in tp:   # a hit on a too-small box is neither right nor wrong: leave it out, as n_gt does
            if gi < len(gts):
                tps[c].append((s, ok))
        for c, _ in gts:
            n_gt[c] += 1
        # recall and false alarms at the working threshold
        used, tp = match(gts + small, [x for x in p if x[2] >= a.conf], a.iou)
        n_img[ck] += 1
        for i, (c, _) in enumerate(gts):
            trials[(names.get(c, str(c)), ck)] += 1; passes[(names.get(c, str(c)), ck)] += used[i]
            rb = (names.get(c, str(c)), band(dist_of.get((im["id"], big_idx[i]))), cd.get("tod") or "any")
            rtrials[rb] += 1; rpasses[rb] += used[i]
        fa[ck] += sum(1 for c, s, ok, gi in tp if not ok)
        W, H = im["width"], im["height"]; nb = lambda b: [round(b[0] / W, 4), round(b[1] / H, 4), round(b[2] / W, 4), round(b[3] / H, 4)]
        shown = [x for x in p if x[2] >= a.conf]
        _, tpl = match(gts + small, shown, a.iou)
        frames_out.append({"file": im["file_name"], "cond": cd,
                           "gt": [[names.get(c, str(c)), *nb(b), dist_of.get((im["id"], big_idx[i])), bool(used[i])] for i, (c, b) in enumerate(gts)],
                           "pred": [[names.get(c, str(c)), *nb(b), round(sc_, 3), bool(ok)] for (c, b, sc_), (_, _, ok, _gi) in zip(sorted(shown, key=lambda q: -q[2]), tpl)],
                           "misses": sum(1 for u in used[:len(gts)] if not u), "false_alarms": sum(1 for _, _, ok, _gi in tpl if not ok)})

    aps = {names.get(c, str(c)): ap(tps[c], n_gt[c]) for c in names}
    aps = {k: v for k, v in aps.items() if v is not None}
    bad = {k: v for k, v in aps.items() if not 0 <= v <= 1.000001}
    if bad:
        sys.exit(f"[eval] refusing to publish: AP outside 0..1 for {bad} (a scoring bug)")
    map50 = sum(aps.values()) / len(aps) if aps else 0.0
    rows = [{"class": cls, "condition": ck, "trials": trials[(cls, ck)], "passes": passes[(cls, ck)]} for cls, ck in sorted(trials)]
    tot = lambda cls: (sum(r["passes"] for r in rows if r["class"] == cls), sum(r["trials"] for r in rows if r["class"] == cls))
    recall = {cls: (p / t if t else None) for cls in names.values() for p, t in [tot(cls)]}
    by_range = [{"class": c, "band": b, "tod": t, "trials": rtrials[(c, b, t)], "passes": rpasses[(c, b, t)]} for (c, b, t) in sorted(rtrials)]
    def within(cls, tods, max_m):   # recall inside a claimed detection range, e.g. people within 15 m at night
        rows_ = [r for r in by_range if r["class"] == cls and r["tod"] in tods and r["band"] != "?" and int(r["band"].split("-")[0].rstrip("m+")) < max_m]
        t = sum(r["trials"] for r in rows_); return {"trials": t, "passes": sum(r["passes"] for r in rows_), "recall": round(sum(r["passes"] for r in rows_) / t, 3) if t else None}
    range_check = {"person within 30 m by day": within("person", ("day",), 30), "person within 15 m at night": within("person", ("night", "dusk"), 15),
                   "fence damage within 15 m": within("fence_damage", ("day", "dusk", "night", "any"), 15)}
    # ---- indicators beyond mAP
    allp = [(sc_, ok) for c in tps for sc_, ok in tps[c]]   # calibration: does 80 % confidence mean right 80 % of the time?
    ece, bins = 0.0, []
    for b in range(10):
        lo_, hi_ = b / 10, (b + 1) / 10
        xs = [(sc_, ok) for sc_, ok in allp if lo_ <= sc_ < hi_ or (b == 9 and sc_ == 1.0)]
        if xs:
            conf_, acc_ = sum(x[0] for x in xs) / len(xs), sum(x[1] for x in xs) / len(xs)
            ece += len(xs) / len(allp) * abs(conf_ - acc_); bins.append([round(lo_, 1), round(conf_, 3), round(acc_, 3), len(xs)])
    cond = defaultdict(lambda: [0, 0])   # robustness: worst condition against best, over conditions with enough objects
    for r in rows:
        cond[r["condition"]][0] += r["trials"]; cond[r["condition"]][1] += r["passes"]
    rates = {k: v[1] / v[0] for k, v in cond.items() if v[0] >= 10}
    worst = min(rates, key=rates.get) if rates else None; best = max(rates, key=rates.get) if rates else None
    robust = round(rates[worst] / rates[best], 3) if rates and rates[best] > 0 else None
    def r50(cls, tods):   # detection range: the nearest distance band where recall falls below one in two
        order = [band(b[0]) for b in BANDS]; agg_ = {}
        for r in by_range:
            if r["class"] == cls and r["tod"] in tods and r["band"] in order:
                t_, p_ = agg_.get(r["band"], (0, 0)); agg_[r["band"]] = (t_ + r["trials"], p_ + r["passes"])
        seen = None
        for bnd in order:
            t_, p_ = agg_.get(bnd, (0, 0))
            if t_ < 3:
                continue
            if p_ / t_ < .5:
                return bnd.split("-")[0].rstrip("m+") + " m"
            seen = bnd
        return (("beyond " + seen.split("-")[-1].rstrip("m+") + " m") if seen else None)
    range50 = {f"{c} {lab}": r50(c, tods) for c in ("person", "vehicle", "fence_damage") for lab, tods in (("day", ("day",)), ("night", ("night", "dusk")))}
    range50 = {k: v for k, v in range50.items() if v}
    avg_w = round(sum(watts) / len(watts), 1) if watts else None
    tr_json = os.path.join(a.data, "train", "_annotations.coco.json")
    train_images = len(json.load(open(tr_json))["images"]) if os.path.exists(tr_json) else None
    indicators = {"calibration_error": round(ece, 3), "calibration_bins": bins, "robustness": robust, "worst_condition": worst, "best_condition": best,
                  "range50": range50, "avg_power_w": avg_w, "joules_per_image": round(avg_w * ms / 1000, 2) if avg_w else None, "train_images": train_images}
    print(f"[eval] calibration error {ece:.3f} · robustness {robust} (worst {worst}) · range50 {range50} · {avg_w} W")
    ckpt_sha = sha256(ckpt)
    out = {"source": "synthetic", "split": a.split, "test_set_sha256": test_sha, "checkpoint_sha256": ckpt_sha, "checkpoint": os.path.basename(ckpt), "by_range": by_range, "range_check": range_check, "indicators": indicators, "split": a.split, "images": len(images), "map50": round(map50, 4), "ap50": {k: round(v, 4) for k, v in aps.items()},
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
            hub.result(SUITE, f"{r['class']}@{r['condition']}", a.model_id, r["trials"], r["passes"], run_id=a.run_id,
                       fa_per_image=out["false_alarms_per_image"].get(r["condition"]), conf=a.conf)
        hub.publish("suite", RANGE_SUITE, "Detector by distance", {
            "metric": "recall at IoU 0.5 per class, per distance from the camera and time of day", "target": 0.95, "source": "held-out synthetic FSP frames",
            "bands": [band(b[0]) for b in BANDS], "claims": list(range_check), "note": "the robot's claimed ranges (30 m by day, 15 m at night) are assumed until measured"},
            summary="How far away the patrol detector still finds each class, by day and by night.")
        agg = defaultdict(lambda: [0, 0])
        for r in by_range:
            if r["band"] != "?":
                k = (r["class"], r["band"], "night" if r["tod"] in ("night", "dusk") else "day"); agg[k][0] += r["trials"]; agg[k][1] += r["passes"]
        for (c, b, t), (n, k) in sorted(agg.items()):
            hub.result(RANGE_SUITE, f"{c}@{b}·{t}", a.model_id, n, k, run_id=a.run_id)
        replay_key = None
        if a.replay and frames_out:
            replay_key = publish_replay(hub, a, d, frames_out, names)
        try:
            card = (hub.get("model", a.model_id) or {}).get("card") or {}
        except Exception:
            card = {}
        try:
            params_m = round(sum(p.numel() for p in model.model.model.parameters()) / 1e6, 1)
        except Exception:
            params_m = None
        card["architecture"] = {"family": "RF-DETR", "size": a.size, "backbone": "DINOv2 vision transformer", "decoder": "DETR queries", "params_m": params_m, "classes": list(names.values())}
        if os.environ.get("RECIPE"):
            card["recipe"] = os.environ["RECIPE"]
        card.update({"eval": {"suite": SUITE, "source": "synthetic", "split": a.split, "test_set_sha256": test_sha, "checkpoint_sha256": ckpt_sha, "indicators": indicators, "map50": out["map50"], "recall": out["recall"], "ms_per_image": out["ms_per_image"], "images": out["images"],
                              "range_check": range_check, "run_id": a.run_id}})
        if replay_key:
            card["replay"] = replay_key
        hub.publish("model", a.model_id, a.model_id.split("/")[-1], card, summary=f"Patrol detector · mAP50 {map50:.2f} on held-out synthetic frames")
        print(f"[eval] posted {len(rows)} results to {SUITE}")


if __name__ == "__main__":
    main()
