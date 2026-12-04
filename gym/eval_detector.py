"""Score a trained detector on held-out FSP frames, by class and by condition (time of day x weather).

    python eval_detector.py --data ~/fsp-coco --ckpt runs/det-b/checkpoint_best_total.pth --size nano

Reads <data>/test (or --split) with _annotations.coco.json and _conditions.json (written by fsp_to_coco.py), runs the
model on every image, matches predictions to ground truth (same class, IoU >= 0.5, greedy by confidence) and reports:

  * recall per class per condition, as passes / trials, so the hub can put Clopper-Pearson intervals on it
  * false alarms per image per condition
  * mAP50 over the split (class-aware, all-point interpolation)

  * by camera: mAP50 and recall per camera profile and per lens-height bin (from fsp_to_coco.py's _conditions.json),
    each recall with a Clopper-Pearson 95 % interval, so a bin with few objects shows how little it proves

Every number is labelled SIM (held-out rendered frames) or FIELD (a real robot dataset: its dataset_card.json says
source FIELD, see gym/field.py). A FIELD score publishes nothing by default; --post-field sends the metrics only, as a
private FIELD eval, never frames or a replay, and never updates a public model card. eval.json is hashed, chained and
signed (gym/provenance.py) and the attestation goes with the posted score. The input resolution is the training run's
(<run>/config.json) unless --resolution says otherwise. Train and score at the deploy input size (640 for a robot
that feeds the detector 640x640 frames) when the score is meant to predict that robot.

Writes <out>/eval.json. With HJ_URL and HJ_RUNNER_TOKEN set it also posts one hub result per (class, condition) to the
suite fsp/detector-conditions-v0, publishes that suite's card, and updates the model card with the headline numbers.
Nothing but counts leaves the machine.
"""
import argparse, glob, json, math, os, sys, time
from collections import defaultdict

SUITE = "fsp/detector-conditions-v0"
CAMERA_SUITE = "fsp/detector-camera-v0"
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


def _binom_cdf(k, n, p):
    if p <= 0:
        return 1.0
    if p >= 1:
        return 0.0 if k < n else 1.0
    lp, lq, t = math.log(p), math.log1p(-p), 0.0
    for i in range(0, k + 1):
        t += math.exp(math.lgamma(n + 1) - math.lgamma(i + 1) - math.lgamma(n - i + 1) + i * lp + (n - i) * lq)
    return min(1.0, t)


def clopper_pearson(k, n, alpha=0.05):
    """Exact two-sided interval for k passes out of n trials (no scipy needed)."""
    if n == 0:
        return (None, None)
    def solve(f):
        lo, hi = 0.0, 1.0
        for _ in range(60):
            mid = (lo + hi) / 2
            lo, hi = (mid, hi) if f(mid) else (lo, mid)
        return (lo + hi) / 2
    lo = 0.0 if k == 0 else solve(lambda p: 1 - _binom_cdf(k - 1, n, p) < alpha / 2)
    hi = 1.0 if k == n else solve(lambda p: _binom_cdf(k, n, p) > alpha / 2)
    return (round(lo, 4), round(hi, 4))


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
    ap_.add_argument("--resolution", type=int, default=0, help="input size; 0 = the run's config.json, else the model's default")
    ap_.add_argument("--no-publish", action="store_true", help="write eval.json only, post nothing (for a baseline on another model's test set)")
    ap_.add_argument("--post-field", action="store_true", help="FIELD data only: post the metrics as a private FIELD eval (no frames, no public card)")
    a = ap_.parse_args()
    import field
    label, source = field.label_of(a.data), field.source_of(a.data)
    if label == "FIELD":
        a.replay = 0   # real frames never leave the machine
        if not a.post_field:
            a.no_publish = True
        print("[eval] FIELD dataset: scores stay local" + (" except a private FIELD metrics post" if a.post_field else "") + "; no frames are posted")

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
    run_cfg = {}
    for cand in (os.path.join(a.ckpt, "config.json") if os.path.isdir(a.ckpt) else None, os.path.join(os.path.dirname(ckpt), "config.json")):
        if cand and os.path.exists(cand):
            run_cfg = json.load(open(cand)); break
    if run_cfg.get("size") and run_cfg["size"] != a.size:
        print(f"[eval] the run was trained as {run_cfg['size']}, not {a.size}; using {run_cfg['size']}")
        a.size = run_cfg["size"]; Model = getattr(rfdetr, {"nano": "RFDETRNano", "small": "RFDETRSmall", "medium": "RFDETRMedium", "base": "RFDETRBase"}[a.size])
    res = a.resolution or run_cfg.get("resolution") or 0
    kw = {"resolution": res} if res else {}
    try:
        model = Model(pretrain_weights=ckpt, trust_checkpoint=True, num_classes=len(names), **kw)
    except TypeError:
        model = Model(pretrain_weights=ckpt, trust_checkpoint=True, **kw)
    try:
        res = int(model.model_config.resolution)
    except Exception:
        res = res or None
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
    cam_tps, cam_ngt, cam_tr, cam_pa, cam_img = defaultdict(list), defaultdict(int), defaultdict(int), defaultdict(int), defaultdict(int)
    cam_keys = lambda cd: [("profile", cd.get("profile") or "unknown"), ("hbin", cd.get("hbin") or "unknown"),
                           ("profile_hbin", f"{cd.get('profile') or 'unknown'}|{cd.get('hbin') or 'unknown'}")]   # joint cell, for the hub's heatmap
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
                for ck_ in cam_keys(cd):
                    cam_tps[(ck_, c)].append((s, ok))
        for c, _ in gts:
            n_gt[c] += 1
            for ck_ in cam_keys(cd):
                cam_ngt[(ck_, c)] += 1
        for ck_ in cam_keys(cd):
            cam_img[ck_] += 1
        # recall and false alarms at the working threshold
        used, tp = match(gts + small, [x for x in p if x[2] >= a.conf], a.iou)
        n_img[ck] += 1
        for i, (c, _) in enumerate(gts):
            trials[(names.get(c, str(c)), ck)] += 1; passes[(names.get(c, str(c)), ck)] += used[i]
            rb = (names.get(c, str(c)), band(dist_of.get((im["id"], big_idx[i]))), cd.get("tod") or "any")
            rtrials[rb] += 1; rpasses[rb] += used[i]
            for ck_ in cam_keys(cd):
                cam_tr[(ck_, names.get(c, str(c)))] += 1; cam_pa[(ck_, names.get(c, str(c)))] += used[i]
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
    by_camera = {"profile": {}, "hbin": {}, "profile_hbin": {}}   # mAP50 and recall with exact 95 % intervals per camera profile and lens-height bin
    for key in sorted(cam_img):
        kind, val = key
        aps_ = {names.get(c, str(c)): ap(cam_tps[(key, c)], cam_ngt[(key, c)]) for c in names}
        aps_ = {k: round(v, 4) for k, v in aps_.items() if v is not None}
        rec_ = {}
        for cls in names.values():
            n_, k_ = cam_tr[(key, cls)], cam_pa[(key, cls)]
            if n_:
                lo_, hi_ = clopper_pearson(k_, n_)
                rec_[cls] = {"trials": n_, "passes": k_, "recall": round(k_ / n_, 4), "ci95": [lo_, hi_]}
        n_all, k_all = sum(r["trials"] for r in rec_.values()), sum(r["passes"] for r in rec_.values())
        by_camera[kind][val] = {"images": cam_img[key], "map50": round(sum(aps_.values()) / len(aps_), 4) if aps_ else None, "ap50": aps_,
                                "recall_all": {"trials": n_all, "passes": k_all, "recall": round(k_all / n_all, 4) if n_all else None, "ci95": list(clopper_pearson(k_all, n_all))},
                                "recall": rec_}
    for kind in ("profile", "hbin"):
        for val, v in by_camera[kind].items():
            r_ = v["recall_all"]
            print(f"[eval] {kind} {val:>14}: {v['images']:5d} images · mAP50 {v['map50'] if v['map50'] is not None else '-'} · recall {r_['recall']} (95% CI {r_['ci95'][0]}-{r_['ci95'][1]}, n={r_['trials']}) {label}")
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
    try:
        params_m = round(sum(p.numel() for p in model.model.model.parameters()) / 1e6, 1)
    except Exception:
        params_m = None
    out = {"source": source, "label": label, "family": "RF-DETR", "params_m": params_m, "model_id": a.model_id, "size": a.size, "resolution": res, "min_px": a.min_px, "by_camera": by_camera,
           "recall_ci95": {cls: list(clopper_pearson(*tot(cls))) for cls in names.values() if tot(cls)[1]}, "split": a.split, "test_set_sha256": test_sha, "checkpoint_sha256": ckpt_sha, "checkpoint": os.path.basename(ckpt), "by_range": by_range, "range_check": range_check, "indicators": indicators, "split": a.split, "images": len(images), "map50": round(map50, 4), "ap50": {k: round(v, 4) for k, v in aps.items()},
           "conf": a.conf, "iou": a.iou, "ms_per_image": round(ms, 1), "recall": {k: (round(v, 4) if v is not None else None) for k, v in recall.items()},
           "false_alarms_per_image": {ck: round(fa[ck] / n_img[ck], 3) for ck in n_img}, "rows": rows}
    od = a.out or os.path.dirname(ckpt)
    os.makedirs(od, exist_ok=True)
    json.dump(out, open(os.path.join(od, "eval.json"), "w"), indent=1)
    print(f"[eval] mAP50 {map50:.3f} · " + " · ".join(f"{k} {v:.2f}" for k, v in recall.items() if v is not None))
    print(f"[eval] wrote {os.path.join(od, 'eval.json')}")
    try:   # hash, chain and sign eval.json with what it was computed from
        import provenance
        out["attestation"] = provenance.attest(od, "eval", [os.path.join(od, "eval.json")],
                                               [{"path": os.path.basename(ckpt), "sha256": ckpt_sha, "bytes": os.path.getsize(ckpt)}, os.path.join(d, "_annotations.coco.json")], label=label)
    except Exception as e:
        print(f"[eval] provenance skipped: {e}")

    if os.environ.get("HJ_URL") and os.environ.get("HJ_RUNNER_TOKEN") and not a.no_publish:
        sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "runner"))
        from hj import Hub
        hub = Hub(source=label)
        replay_key = publish_replay(hub, a, d, frames_out, names) if a.replay and frames_out else None
        publish_hub(hub, out, a.model_id, a.run_id, replay_key=replay_key)


def publish_hub(hub, out, model_id, run_id=None, replay_key=None, recipe=None, results=True):
    """Post one eval.json to the hub: suite results per (class, condition), per distance and per camera, the model card's
    headline, and the whole eval as evals/<run_id>/<test-set-sha>.json for the run page and the comparison view.
    Used by this script and by post_run.py (backfill). Only counts and scores leave the machine.
    A FIELD eval is posted as the private eval blob only: no suite rows, no model card, no frames."""
    if str(out.get("label", "")).upper() == "FIELD" or out.get("source") == "field":
        hub.field = True
        if run_id:
            hub.post_eval(run_id, out, role="final")
            print(f"[eval] posted the FIELD metrics to run {run_id} (private; no frames)")
        else:
            print("[eval] FIELD eval not posted: no --run-id to attach it to")
        return
    names = {i: c for i, c in enumerate(list(out.get("recall") or {}) or list(out.get("ap50") or {}))}
    conf, res = out.get("conf"), out.get("resolution")
    rows, by_range, by_camera = out.get("rows") or [], out.get("by_range") or [], out.get("by_camera") or {}
    if results:
        hub.publish("suite", SUITE, "Detector by condition", {
            "metric": "recall at IoU 0.5 per class, per time of day x weather", "target": 0.95, "source": "held-out synthetic FSP frames",
            "classes": list(names.values()), "conditions": sorted(out.get("false_alarms_per_image") or {}), "conf": conf, "min_px": out.get("min_px"),
            "note": "synthetic only until real field frames are added; field numbers decide deployment"},
            summary="How often the patrol detector finds each class in each light and weather, with confidence intervals.")
        for r in rows:
            hub.result(SUITE, f"{r['class']}@{r['condition']}", model_id, r["trials"], r["passes"], run_id=run_id,
                       fa_per_image=(out.get("false_alarms_per_image") or {}).get(r["condition"]), conf=conf)
        hub.publish("suite", RANGE_SUITE, "Detector by distance", {
            "metric": "recall at IoU 0.5 per class, per distance from the camera and time of day", "target": 0.95, "source": "held-out synthetic FSP frames",
            "bands": [band(b[0]) for b in BANDS], "claims": list(out.get("range_check") or {}), "note": "the robot's claimed ranges (30 m by day, 15 m at night) are assumed until measured"},
            summary="How far away the patrol detector still finds each class, by day and by night.")
        agg = defaultdict(lambda: [0, 0])
        for r in by_range:
            if r["band"] != "?":
                k = (r["class"], r["band"], "night" if r["tod"] in ("night", "dusk") else "day"); agg[k][0] += r["trials"]; agg[k][1] += r["passes"]
        for (c, b, t), (n, k) in sorted(agg.items()):
            hub.result(RANGE_SUITE, f"{c}@{b}·{t}", model_id, n, k, run_id=run_id)
        if any(v for v in (by_camera.get("hbin") or {}).values()):
            hub.publish("suite", CAMERA_SUITE, "Detector by camera", {
                "metric": "recall at IoU 0.5 per class, per camera profile and per lens-height bin, with Clopper-Pearson 95 % intervals",
                "target": 0.95, "source": "held-out synthetic FSP frames (SIM)", "conf": conf, "resolution": res,
                "profiles": sorted(by_camera.get("profile") or {}), "height_bins": sorted(by_camera.get("hbin") or {}),
                "note": "camera heights, pitch and field of view are sampled from ranges in gym/camera_profiles.json; none is a measurement"},
                summary="How the patrol detector holds up when the camera sits lower or higher, from 10 to 60 cm.")
            for kind in ("profile", "hbin"):
                for val, v in (by_camera.get(kind) or {}).items():
                    for cls, r_ in v["recall"].items():
                        hub.result(CAMERA_SUITE, f"{cls}@{kind}:{val}", model_id, r_["trials"], r_["passes"], run_id=run_id, conf=conf, map50=v["map50"])
    try:
        card = (hub.get("model", model_id) or {}).get("card") or {}
    except Exception:
        card = {}
    card["architecture"] = {"family": "RF-DETR", "size": out.get("size"), "backbone": "DINOv2 vision transformer", "decoder": "DETR queries",
                            "params_m": out.get("params_m") or (card.get("architecture") or {}).get("params_m"), "input_px": res, "classes": list(names.values())}
    if recipe or os.environ.get("RECIPE"):
        card["recipe"] = recipe or os.environ["RECIPE"]
    card.update({"eval": {"suite": SUITE, "source": "synthetic", "split": out.get("split"), "test_set_sha256": out.get("test_set_sha256"), "checkpoint_sha256": out.get("checkpoint_sha256"),
                          "indicators": out.get("indicators"), "map50": out.get("map50"), "recall": out.get("recall"), "ms_per_image": out.get("ms_per_image"), "images": out.get("images"),
                          "range_check": out.get("range_check"), "run_id": run_id, "resolution": res, "size": out.get("size"), "label": "SIM",
                          "attestation": {k: (out.get("attestation") or {}).get(k) for k in ("signed", "key_id", "manifest_sha256")} if out.get("attestation") else None,
                          "by_camera": {k: {v_: {"map50": x["map50"], "recall": x["recall_all"]["recall"], "ci95": x["recall_all"]["ci95"], "images": x["images"]} for v_, x in d_.items()}
                                        for k, d_ in by_camera.items() if k in ("profile", "hbin")}}})
    if replay_key:
        card["replay"] = replay_key
    hub.publish("model", model_id, model_id.split("/")[-1], card, summary=f"Patrol detector · mAP50 {out.get('map50', 0):.2f} on held-out synthetic frames (SIM)")
    if run_id:
        hub.post_eval(run_id, out, role="final")
    print(f"[eval] posted {len(rows) if results else 0} results to {SUITE}" + (f" and the full eval to run {run_id}" if run_id else ""))


if __name__ == "__main__":
    main()
