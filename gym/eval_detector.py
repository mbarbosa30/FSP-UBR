"""Score a trained detector on held-out FSP frames, by class and by condition (time of day x weather).

    python eval_detector.py --data ~/fsp-coco --ckpt runs/det-b/checkpoint_best_total.pth --size nano

Reads <data>/test (or --split) with _annotations.coco.json and _conditions.json (written by fsp_to_coco.py), runs the
model on every image, matches predictions to ground truth (same class, IoU >= 0.5, greedy by confidence) and reports:

  * recall per class per condition, as passes / trials, so the hub can put Clopper-Pearson intervals on it
  * false alarms per image per condition
  * mAP50 over the split (class-aware, all-point interpolation)

  * by camera: mAP50 and recall per camera profile and per lens-height bin (from fsp_to_coco.py's _conditions.json),
    each recall with a Clopper-Pearson 95 % interval, so a bin with few objects shows how little it proves

Every number is labelled SIM (held-out rendered frames), REAL-PUBLIC (local public-photo evaluation), or FIELD (a real robot dataset: its dataset_card.json says
source FIELD, see gym/field.py). A FIELD score publishes nothing by default; --post-field sends the metrics only, as a
private FIELD eval, never frames or a replay, and never updates a public model card. eval.json is hashed, chained and
signed (gym/provenance.py) and the attestation goes with the posted score. The input resolution is the training run's
(<run>/config.json) unless --resolution says otherwise. Train and score at the deploy input size (640 for a robot
that feeds the detector 640x640 frames) when the score is meant to predict that robot.

Writes <out>/eval.json. With HJ_URL and HJ_RUNNER_TOKEN set it also posts one hub result per (class, condition) to the
suite fsp/detector-conditions-v0, publishes that suite's card, and updates the model card with the headline numbers.
Nothing but counts leaves the machine.
"""
import argparse, glob, json, math, os, platform, statistics, subprocess, sys, time
import quiet; quiet.apply()  # before torch/rfdetr: hide their warnings; VERBOSE=1 keeps them
import argparse, glob, json, math, os, sys, time
from collections import defaultdict

SUITE = "fsp/detector-conditions-v0"
CAMERA_SUITE = "fsp/detector-camera-v0"
RANGE_SUITE = "fsp/detector-range-v0"
BANDS = [(0, 10), (10, 20), (20, 35), (35, 1000)]
band = lambda d: next((f"{a}-{b}m" if b < 1000 else f"{a}m+" for a, b in BANDS if a <= d < b), "?") if d is not None else "?"


def clip_of(file_name, cond):
    """Frames that share a site and a seed are one clip. A trailing frame index is not a new clip."""
    site, seed = (cond or {}).get("site"), (cond or {}).get("seed")
    if site is not None and seed is not None:
        return "%s:%s" % (site, seed)
    stem = os.path.splitext(os.path.basename(file_name or ""))[0]
    head, sep, tail = stem.rpartition("_")
    return head if sep and tail.isdigit() else stem


from detscore import iou, match, ap, pr_curve, score_image, operating_points, calibration_bins, bootstrap_map50, FP_PER_1K, SCORER_VERSION, ScoreError, check_unit   # one scorer for eval_detector and compare (see detscore.py)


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


def publish_replay(hub, a, d, frames, names):
    """Publish a sample of test frames with true and predicted boxes, for the hub's 'Watch the model' player.
    Only synthetic, non-confidential frames may be published."""
    import field
    eligible = field.replayable_files(d)
    if eligible is not None:
        frames = [f for f in frames if f.get("file") in eligible]
    if not frames or getattr(hub, "field", False):
        return None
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


from rfdetr_load import find_ckpt   # same checkpoint choice as compare.py (best_total, then best_ema, then best_regular)


def px_curve(tr, pa, sm):
    """Recall of people by their pixel height at the detector's input, and the Hill curve through it, pf = 1 / (1 + (px50 / px)^hill),
    fitted by weighted least squares on a grid. The sim's camera model (fsp_patrol/env.py camera_px) takes exactly these two
    numbers: this measures them on the test set instead of assuming them (SIM frames: the field may differ)."""
    import numpy as np
    bins = [{"px": round(sm[k] / tr[k], 1), "trials": tr[k], "found": pa[k], "recall": round(pa[k] / tr[k], 3)} for k in sorted(tr) if tr[k]]
    if sum(b["trials"] for b in bins) < 50 or len(bins) < 3:
        return None
    best = None
    for p50 in np.arange(8.0, 300.0, 1.0):
        for h in np.arange(0.6, 6.01, 0.1):
            e = sum(b["trials"] * (b["recall"] - 1.0 / (1.0 + (p50 / b["px"]) ** h)) ** 2 for b in bins)
            if best is None or e < best[0]:
                best = (e, p50, h)
    return {"bins": bins, "px50": float(best[1]), "hill": round(float(best[2]), 2), "people": sum(b["trials"] for b in bins),
            "how": "person recall at the working threshold by height in input pixels; Hill curve fitted, weighted by people per bin", "label": "SIM"}



def runtime_profile(model, linfo):
    """Record the exact host/runtime identity behind HOST latency; unknown fields stay null."""
    import importlib.metadata
    torch_version = cuda_version = cudnn_version = gpu_name = driver = param_dtype = device = None
    gpu_memory_gb = compute_capability = None
    try:
        import torch
        torch_version = str(torch.__version__)
        cuda_version = str(torch.version.cuda) if torch.version.cuda else None
        try:
            cudnn_version = torch.backends.cudnn.version()
        except Exception:
            pass
        for obj in (model, getattr(model, "model", None), getattr(getattr(model, "model", None), "model", None)):
            try:
                p = next(obj.parameters())
                param_dtype = str(p.dtype).replace("torch.", "")
                device = str(p.device)
                break
            except Exception:
                continue
        if torch.cuda.is_available():
            idx = torch.cuda.current_device()
            gpu_name = torch.cuda.get_device_name(idx)
            props = torch.cuda.get_device_properties(idx)
            gpu_memory_gb = round(props.total_memory / (1024 ** 3), 2)
            compute_capability = f"{props.major}.{props.minor}"
            try:
                driver = subprocess.run(
                    ["nvidia-smi", "--query-gpu=driver_version", "--format=csv,noheader"],
                    capture_output=True, text=True, timeout=3
                ).stdout.strip().splitlines()[0]
            except Exception:
                pass
    except Exception:
        pass
    cpu_model = platform.processor() or None
    if not cpu_model:
        try:
            for line in open("/proc/cpuinfo", encoding="utf-8"):
                if line.lower().startswith(("model name", "hardware")):
                    cpu_model = line.split(":", 1)[-1].strip()
                    break
        except Exception:
            pass
    try:
        rfdetr_version = importlib.metadata.version("rfdetr")
    except Exception:
        try:
            import rfdetr
            rfdetr_version = getattr(rfdetr, "__version__", None)
        except Exception:
            rfdetr_version = None
    backend_label = f"RF-DETR PyTorch · {linfo.get('loader') or 'loader unknown'} · {linfo.get('mode') or 'mode unknown'}"
    backend = "|".join((backend_label, f"torch={torch_version or 'unknown'}", f"rfdetr={rfdetr_version or 'unknown'}"))
    hardware_label = gpu_name or cpu_model or platform.machine() or "unknown host"
    hardware_id = "|".join((platform.machine() or "unknown-arch", cpu_model or "unknown-cpu",
                            gpu_name or "cpu-only", driver or "unknown-driver", cuda_version or "no-cuda",
                            compute_capability or "no-compute-capability"))
    return {
        "hardware_id": hardware_id if hardware_label != "unknown host" else None,
        "hardware_label": hardware_label,
        "backend": backend,
        "backend_label": backend_label,
        "precision": param_dtype,
        "precision_scope": "model parameter dtype; optimized kernel/accumulator precision is not independently asserted",
        "batch_size": 1,
        "device": device,
        "torch_version": torch_version,
        "cuda_version": cuda_version,
        "cudnn_version": cudnn_version,
        "rfdetr_version": rfdetr_version,
        "gpu_memory_gb": gpu_memory_gb,
        "gpu_compute_capability": compute_capability,
        "gpu_driver": driver,
        "cpu_model": cpu_model,
    }


def percentile(values, q):
    if not values:
        return None
    xs = sorted(values)
    return xs[round((len(xs) - 1) * q)]


def synchronize_runtime(profile):
    if not str(profile.get("device") or "").startswith("cuda"):
        return
    try:
        import torch
        torch.cuda.synchronize()
    except Exception:
        pass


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
    ap_.add_argument("--no-optimize", action="store_true", help="plain model.predict (the default is rfdetr's optimized inference path with a clean fallback; only latency differs)")
    ap_.add_argument("--no-publish", action="store_true", help="write eval.json only, post nothing (for a baseline on another model's test set)")
    ap_.add_argument("--corrupt", default=os.environ.get("CORRUPT", ""), help="score again under fog,rain,glare (lens and weather corruptions, SIM) on a sample of the same test images")
    ap_.add_argument("--corrupt-n", type=int, default=int(os.environ.get("CORRUPT_N", "300")), help="test images per corruption (spread evenly over the split)")
    ap_.add_argument("--post-field", action="store_true", help="FIELD data only: post the metrics as a private FIELD eval (no frames, no public card)")
    a = ap_.parse_args()
    import field
    d = os.path.join(a.data, a.split)
    labels = {field.label_of(a.data), field.label_of(d)}
    label = "FIELD" if "FIELD" in labels else "REAL-PUBLIC" if "REAL-PUBLIC" in labels else "SIM"
    source = {"FIELD": "field", "REAL-PUBLIC": "public-real", "SIM": "synthetic"}[label]
    secret = field.confidential(a.data) or field.confidential(d)
    if secret:   # --post-field authorizes private FIELD metrics only, not a public SIM card
        a.replay = 0
        if label != "FIELD" or not a.post_field:
            a.no_publish = True
        print("[eval] confidential dataset: no frames, no replay, no public card")
    if label == "REAL-PUBLIC":
        a.replay = 0
        a.no_publish = True
        print("[eval] REAL-PUBLIC photos: local metrics only; no replay or synthetic suite post")
    if label == "FIELD":
        a.replay = 0   # real frames never leave the machine
        if not a.post_field:
            a.no_publish = True
        print("[eval] FIELD dataset: scores stay local" + (" except a private FIELD metrics post" if a.post_field else "") + "; no frames are posted")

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
    # the test set's fingerprint: same hash, same test. It covers the labels AND the pixels (detscore.test_set_fingerprint),
    # so a changed camera look or lens is a new test set even when the boxes are identical.
    from detscore import test_set_fingerprint
    test_sha, test_fp = test_set_fingerprint(d)
    print(f"[eval] test set {test_sha[:12]} ({test_fp})")

    from PIL import Image
    import rfdetr_load
    ckpt = find_ckpt(a.ckpt)
    predict, linfo = rfdetr_load.load(ckpt, size=a.size, num_classes=len(names), resolution=a.resolution, optimize=not a.no_optimize,
                                      probe=Image.open(os.path.join(d, images[0]["file_name"])).convert("RGB") if images else None)
    a.size, res, model = linfo["size"], linfo["resolution"], linfo["model"]
    runtime = runtime_profile(model, linfo)
    print(f"[eval] input {res}x{res} ({linfo['resolution_source']}) · loaded by {linfo['loader']} · inference mode: {linfo['mode']}")
    print(f"[eval] runtime {runtime['hardware_label']} · {runtime['backend_label']} · parameter dtype {runtime['precision'] or 'unknown'}")
    if linfo["resolution_source"].startswith("class default"):
        print("[eval] WARNING: the input size is a guess; if the model was trained at another size this score is wrong")
    print(f"[eval] {len(images)} images from {d} · checkpoint {ckpt}")

    def gpu_watts():   # board power from nvidia-smi; None where the GPU does not report it
        try:
            import subprocess
            v = subprocess.run(["nvidia-smi", "--query-gpu=power.draw", "--format=csv,noheader,nounits"], capture_output=True, text=True, timeout=5).stdout.split()[0]
            return float(v)
        except Exception:
            return None
    watts = []
    raw, spent, latency_samples = [], 0.0, []
    for _ in range(3 if images else 0):   # warm-up (compile, cuda graphs, cache) so it does not count in the latency
        synchronize_runtime(runtime)
        predict(Image.open(os.path.join(d, images[0]["file_name"])).convert("RGB"), threshold=0.05)
        synchronize_runtime(runtime)
    for k, im in enumerate(images):
        pil = Image.open(os.path.join(d, im["file_name"])).convert("RGB")
        synchronize_runtime(runtime)
        t0 = time.perf_counter()
        det = predict(pil, threshold=0.05)
        synchronize_runtime(runtime)
        elapsed = time.perf_counter() - t0
        spent += elapsed
        latency_samples.append(elapsed * 1000.0)
        preds = [(int(c), [float(v) for v in b], float(s)) for b, c, s in zip(det.xyxy, det.class_id, det.confidence)]
        raw.append((im, preds))
        if k % 200 == 0:
            print(f"[eval] {k}/{len(images)}")
        if k % 25 == 5:
            w_ = gpu_watts()
            if w_ is not None:
                watts.append(w_)
    ms = spent / max(1, len(images)) * 1000   # mean HOST latency of the model call only (not image decoding)
    latency_p50_ms, latency_p95_ms = percentile(latency_samples, 0.50), percentile(latency_samples, 0.95)
    runtime.update({"latency_metric": "p95", "gpu_power_mean_w": round(statistics.mean(watts), 2) if watts else None,
                    "gpu_power_p95_w": round(percentile(watts, 0.95), 2) if watts else None,
                    "gpu_power_samples": len(watts)})

    # class ids: RF-DETR keeps the dataset's category ids, but some versions shift them by one; take the shift that agrees best
    def agree(off):
        n = 0
        for im, preds in raw:
            r = score_image(by_img[im["id"]], [(c - off, b, s) for c, b, s in preds], a.conf, a.iou, a.min_px)
            n += sum(r["used"])
        return n
    off = max((0, 1, -1), key=agree)
    if off:
        print(f"[eval] predicted class ids are shifted by {off} from the dataset's; corrected")

    trials, passes, fa, n_img, tps, n_gt = defaultdict(int), defaultdict(int), defaultdict(int), defaultdict(int), defaultdict(list), defaultdict(int)
    per_image_scores = []   # one compact row per image (predictions that feed AP + ground-truth counts, by class):
    # the bootstrap interval for mAP50 is computed from these and stored with the score, so the hub can draw it.
    rtrials, rpasses, frames_out = defaultdict(int), defaultdict(int), []
    PX_EDGES = [16, 20, 25, 32, 40, 50, 64, 80, 100, 128, 160, 200, 260, 10 ** 6]; px_tr, px_pa, px_sum = defaultdict(int), defaultdict(int), defaultdict(float)
    cam_tps, cam_ngt, cam_tr, cam_pa, cam_img = defaultdict(list), defaultdict(int), defaultdict(int), defaultdict(int), defaultdict(int)
    neg_scores, n_neg = defaultdict(list), defaultdict(int)   # operating points: predictions on frames without that class
    tps_tod, ngt_tod = defaultdict(list), defaultdict(int)       # the same threshold, recall split by time of day (feeds the patrol sim)
    person_boxes = []   # one ground-truth person box: clip, light, range band, best match score at the working threshold
    cam_keys = lambda cd: [("profile", cd.get("profile") or "unknown"), ("hbin", cd.get("hbin") or "unknown"),
                           ("profile_hbin", f"{cd.get('profile') or 'unknown'}|{cd.get('hbin') or 'unknown'}")]   # joint cell, for the hub's heatmap
    for im, preds in raw:
        cd = conds.get(im["file_name"], {})
        ck = f"{cd.get('tod') or 'any'}-{cd.get('weather') or 'any'}"
        p = [(c - off, b, s) for c, b, s in preds]
        # the shared scorer (detscore.py): small ground truth neither counts as a miss nor makes a hit a false alarm
        r = score_image(by_img[im["id"]], p, a.conf, a.iou, a.min_px)
        big_idx, gts, used = r["big_idx"], r["big"], r["used"]
        present = {g[0] for g in by_img[im["id"]]}   # any size: a frame with even a tiny box of a class is not a negative for it
        for c in names:
            if c not in present:
                n_neg[c] += 1
        for c, _b, s in p:
            if c not in present:
                neg_scores[c].append(s)
        for c, s, ok in r["ap"]:
            tps[c].append((s, ok)); tps_tod[(c, cd.get("tod") or "any")].append((s, ok))
            for ck_ in cam_keys(cd):
                cam_tps[(ck_, c)].append((s, ok))
        for c, _ in gts:
            n_gt[c] += 1; ngt_tod[(c, cd.get("tod") or "any")] += 1
            for ck_ in cam_keys(cd):
                cam_ngt[(ck_, c)] += 1
        for ck_ in cam_keys(cd):
            cam_img[ck_] += 1
        n_img[ck] += 1
        best = {}
        for cls, score, ok, gi in r["work"]:
            if ok and gi >= 0:
                best[gi] = max(best.get(gi, 0.0), float(score))
        for i, (c, _) in enumerate(gts):
            trials[(names.get(c, str(c)), ck)] += 1; passes[(names.get(c, str(c)), ck)] += used[i]
            rb = (names.get(c, str(c)), band(dist_of.get((im["id"], big_idx[i]))), cd.get("tod") or "any")
            rtrials[rb] += 1; rpasses[rb] += used[i]
            if names.get(c) == "person":
                person_boxes.append({"clip": clip_of(im["file_name"], cd), "tod": cd.get("tod") or "any",
                                     "band": rb[1], "score": best.get(i), "pose": cd.get("pose"), "occlusion": cd.get("occlusion")})
            if names.get(c) == "person" and res:   # the person's height in pixels at the detector's input (square resize)
                hpx = by_img[im["id"]][big_idx[i]][2] * float(res) / float(im["height"] or res)
                pxb = next((e for e in PX_EDGES if hpx < e), PX_EDGES[-1]); px_tr[pxb] += 1; px_pa[pxb] += used[i]; px_sum[pxb] += hpx
            for ck_ in cam_keys(cd):
                cam_tr[(ck_, names.get(c, str(c)))] += 1; cam_pa[(ck_, names.get(c, str(c)))] += used[i]
        fa[ck] += r["fa"]
        pi_tps, pi_ngt = defaultdict(list), defaultdict(int)   # this image's rows for the mAP50 bootstrap (see detscore)
        for c, s, ok in r["ap"]:
            pi_tps[names.get(c, str(c))].append([round(float(s), 3), 1 if ok else 0])
        for c, _ in r["big"]:
            pi_ngt[names.get(c, str(c))] += 1
        per_image_scores.append({"tps": dict(pi_tps), "n_gt": dict(pi_ngt)})
        W, H = im["width"], im["height"]; nb = lambda b: [round(b[0] / W, 4), round(b[1] / H, 4), round(b[2] / W, 4), round(b[3] / H, 4)]
        shown = sorted((x for x in p if x[2] >= a.conf), key=lambda q: -q[2])   # r["work"] is in this same order
        frames_out.append({"file": im["file_name"], "cond": cd,
                           "gt": [[names.get(c, str(c)), *nb(b), dist_of.get((im["id"], big_idx[i])), bool(used[i])] for i, (c, b) in enumerate(gts)],
                           "pred": [[names.get(c, str(c)), *nb(b), round(sc_, 3), bool(ok)] for (c, b, sc_), (_, _, ok, _gi) in zip(shown, r["work"])],
                           "misses": sum(1 for u in used if not u), "false_alarms": r["fa"]})

    try:   # ap() raises ScoreError for AP outside 0..1 or more hits than ground truth: never publish that
        aps = {names.get(c, str(c)): ap(tps[c], n_gt[c]) for c in names}
        aps = {k: v for k, v in aps.items() if v is not None}
        check_unit(aps)
    except ScoreError as e:
        sys.exit(f"[eval] refusing to publish: {e}")
    if not aps and label == "REAL-PUBLIC":
        sys.exit("[eval] REAL-PUBLIC split has no scorable ground truth; mAP is undefined")
    map50 = sum(aps.values()) / len(aps) if aps else 0.0
    boot = bootstrap_map50(per_image_scores, list(names.values()))   # 95% interval for mAP50, stored with the score
    map50_ci95 = [boot["lo"], boot["hi"]] if boot else None
    if boot:
        print(f"[eval] mAP50 {map50:.3f} (95% bootstrap CI {boot['lo']:.3f}-{boot['hi']:.3f}, {boot['n_boot']} resamples of {len(per_image_scores)} images)")
    op_points = {"label": label, "budgets_fp_per_1k_frames": list(FP_PER_1K),
                 "metric": "recall at IoU 0.5 when the threshold is set so false positives on frames without that class stay at or under the budget",
                 "by_class": {names.get(c, str(c)): operating_points(tps[c], n_gt[c], neg_scores[c], n_neg[c], ci=clopper_pearson) for c in names if n_gt[c] or neg_scores[c]}}
    tods = sorted({t for (_c, t) in ngt_tod})
    for c in names:
        v = op_points["by_class"].get(names.get(c, str(c)))
        for b, row in (v or {}).items():
            if row.get("threshold") is None:
                continue
            row["by_tod"] = {}
            for t in tods:
                n_ = ngt_tod[(c, t)]
                if n_:
                    k_ = sum(1 for sc_, ok in tps_tod[(c, t)] if ok and sc_ >= row["threshold"])
                    row["by_tod"][t] = {"tp": k_, "n_gt": n_, "recall": round(k_ / n_, 4), "ci95": list(clopper_pearson(k_, n_)), "interval": "instances"}
            if names.get(c) == "person":
                thr = row["threshold"]
                by_clip, by_band = defaultdict(lambda: defaultdict(lambda: [0, 0, {}])), defaultdict(lambda: defaultdict(lambda: [0, 0, {}]))
                for box in person_boxes:
                    hit = box["score"] is not None and box["score"] >= thr
                    for slot in (by_clip[box["tod"]][box["clip"]], by_band[(box["band"], box["tod"])][box["clip"]]):
                        slot[0] += int(hit); slot[1] += 1
                        if box.get("pose"):
                            slot[2]["pose"] = box["pose"]
                        if box.get("occlusion"):
                            slot[2]["occlusion"] = box["occlusion"]
                for t, clips in by_clip.items():
                    if t in row["by_tod"]:
                        row["by_tod"][t]["clips"] = [{"clip": name, "passes": k, "trials": n, **meta} for name, (k, n, meta) in sorted(clips.items())]
                        row["by_tod"][t]["clip_n"] = len(clips)
                row["by_range_at_threshold"] = [
                    {"class": "person", "band": b, "tod": t,
                     "passes": sum(k for k, _n, _m in clips.values()), "trials": sum(_n for k, _n, _m in clips.values()),
                     "clips": [{"clip": name, "passes": k, "trials": n, **meta} for name, (k, n, meta) in sorted(clips.items())]}
                    for (b, t), clips in sorted(by_band.items())]
    for cls_, v in op_points["by_class"].items():
        r1 = v.get("1") or {}
        if r1.get("recall") is not None:
            print(f"[eval] {cls_:>13}: recall {r1['recall']:.3f} at <= 1 FP per 1,000 negative frames (threshold {r1['threshold']}, {r1['neg_frames']} negative frames) {label}")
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
    person_px = px_curve(px_tr, px_pa, px_sum)
    if person_px:
        person_px["label"] = label
        print(f"[eval] person found at the working threshold by pixel height: half at {person_px['px50']} px (Hill slope {person_px['hill']}), {person_px['people']} people", flush=True)
    def within(cls, tods, max_m):   # recall inside a claimed detection range, e.g. people within 15 m at night
        rows_ = [r for r in by_range if r["class"] == cls and r["tod"] in tods and r["band"] != "?" and int(r["band"].split("-")[0].rstrip("m+")) < max_m]
        t = sum(r["trials"] for r in rows_); return {"trials": t, "passes": sum(r["passes"] for r in rows_), "recall": round(sum(r["passes"] for r in rows_) / t, 3) if t else None}
    range_check = {"person within 30 m by day": within("person", ("day",), 30), "person within 15 m at night": within("person", ("night", "dusk"), 15),
                   "fence damage within 15 m": within("fence_damage", ("day", "dusk", "night", "any"), 15)}
    # ---- indicators beyond mAP
    allp = [(sc_, ok) for c in tps for sc_, ok in tps[c]]   # calibration: does 80 % confidence mean right 80 % of the time?
    ece, bins = calibration_bins(allp)   # overall curve (detscore.calibration_bins); per class below, same binning
    cal_by_class = {}
    for c in names:
        xs = tps[c]
        if xs:
            e_, b_ = calibration_bins(xs)
            cal_by_class[names.get(c, str(c))] = {"ece": round(e_, 3), "bins": b_}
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
    indicators = {"calibration_error": round(ece, 3), "calibration_bins": bins, "calibration_by_class": cal_by_class, "robustness": robust, "worst_condition": worst, "best_condition": best,
                  "range50": range50, "avg_power_w": avg_w, "joules_per_image": round(avg_w * ms / 1000, 2) if avg_w else None, "train_images": train_images}
    print(f"[eval] calibration error {ece:.3f} · robustness {robust} (worst {worst}) · range50 {range50} · {avg_w} W")
    ckpt_sha = sha256(ckpt)
    try:
        params_m = round(sum(p.numel() for p in model.model.model.parameters()) / 1e6, 1)
    except Exception:
        params_m = None
    corruptions = None
    if a.corrupt and label == "SIM" and raw:   # the same test images, corrupted: a separate condition on the same test-set hash
        import corrupt as CR
        sub = raw[::max(1, len(raw) // max(1, a.corrupt_n))][:a.corrupt_n]

        def score_set(pairs):
            tp_, ng_, ps_, tr_ = defaultdict(list), defaultdict(int), defaultdict(int), defaultdict(int)
            for im, preds in pairs:
                r = score_image(by_img[im["id"]], [(c - off, b, s_) for c, b, s_ in preds], a.conf, a.iou, a.min_px)
                for c, s_, ok in r["ap"]:
                    tp_[c].append((s_, ok))
                for i, (c, _) in enumerate(r["big"]):
                    ng_[c] += 1; tr_[c] += 1; ps_[c] += r["used"][i]
            aps_ = {names.get(c, str(c)): ap(tp_[c], ng_[c]) for c in names}; aps_ = {k: round(v, 4) for k, v in aps_.items() if v is not None}
            return {"map50": round(sum(aps_.values()) / len(aps_), 4) if aps_ else None, "ap50": aps_,
                    "recall": {names.get(c, str(c)): round(ps_[c] / tr_[c], 4) for c in names if tr_[c]},
                    "recall_ci95": {names.get(c, str(c)): list(clopper_pearson(ps_[c], tr_[c])) for c in names if tr_[c]}}
        corruptions = {"label": "SIM", "images": len(sub), "test_set_sha256": test_sha, "strength": dict(CR.STRENGTH),
                       "note": "image-space fog, lens raindrops and dusk glare on the same held-out test images; strengths assumed",
                       "clean": score_set(sub), "by": {}}
        for nm in [x.strip() for x in a.corrupt.split(",") if x.strip() in CR.NAMES]:
            pairs = []
            for im, _p in sub:
                det = predict(CR.apply(nm, Image.open(os.path.join(d, im["file_name"])), im["id"]), threshold=0.05)
                pairs.append((im, [(int(c), [float(v) for v in b], float(s_)) for b, c, s_ in zip(det.xyxy, det.class_id, det.confidence)]))
            corruptions["by"][nm] = score_set(pairs)
            print(f"[eval] {nm}: mAP50 {corruptions['by'][nm]['map50']} vs clean {corruptions['clean']['map50']} on the same {len(sub)} images (SIM)")
    out = {"source": source, "label": label, "confidential": secret, "class_offset": off, "family": "RF-DETR", "params_m": params_m, "model_id": a.model_id, "size": a.size, "resolution": res, "min_px": a.min_px,
           "scorer": {"version": SCORER_VERSION, "module": "gym/detscore.py"},
           "inference": {**runtime, "resolution": res, "resolution_source": linfo["resolution_source"], "loader": linfo["loader"], "mode": linfo["mode"], "latency_label": "HOST (the machine that ran the eval, not the robot computer)",
                         "checkpoint_file": os.path.basename(ckpt), "checkpoint_mtime": time.strftime("%Y-%m-%dT%H:%M:%S", time.localtime(os.path.getmtime(ckpt)))}, "by_camera": by_camera,
           "recall_ci95": {cls: list(clopper_pearson(*tot(cls))) for cls in names.values() if tot(cls)[1]}, "split": a.split, "test_set_sha256": test_sha, "test_set_fingerprint": test_fp, "checkpoint_sha256": ckpt_sha, "checkpoint": os.path.basename(ckpt), "by_range": by_range, "person_px": person_px, "range_check": range_check, "indicators": indicators, "split": a.split, "images": len(images), "map50": round(map50, 4), "ap50": {k: round(v, 4) for k, v in aps.items()},
           "conf": a.conf, "iou": a.iou, "ms_per_image": round(ms, 1), "latency_p50_ms": round(latency_p50_ms, 2) if latency_p50_ms is not None else None, "latency_p95_ms": round(latency_p95_ms, 2) if latency_p95_ms is not None else None, "latency_metric": "p95", "recall": {k: (round(v, 4) if v is not None else None) for k, v in recall.items()},
           "map50_ci95": map50_ci95, "map50_bootstrap": boot, "per_image_scores": per_image_scores,
           "false_alarms_per_image": {ck: round(fa[ck] / n_img[ck], 3) for ck in n_img}, "operating_points": op_points, "rows": rows,
           "pr_curve": {"label": label, "iou": 0.5, "columns": ["recall", "precision", "score"], "note": "raw precision/recall over every prediction that feeds AP, highest score first; at most 41 rows per class",
                        "by_class": {names.get(c, str(c)): pr_curve(tps[c], n_gt[c]) for c in names if n_gt[c]}},
           **({"corruptions": corruptions} if corruptions else {})}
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


def card_eval(out, run_id):
    """The model card's eval block for one eval.json (headline numbers, per camera, scorer version and input size)."""
    by_camera = out.get("by_camera") or {}
    return {"suite": SUITE, "source": "synthetic", "split": out.get("split"), "test_set_sha256": out.get("test_set_sha256"), "test_set_fingerprint": out.get("test_set_fingerprint"), "checkpoint_sha256": out.get("checkpoint_sha256"),
            "indicators": out.get("indicators"), "map50": out.get("map50"), "map50_ci95": out.get("map50_ci95"), "recall": out.get("recall"),
            "ms_per_image": out.get("ms_per_image"), "latency_p50_ms": out.get("latency_p50_ms"), "latency_p95_ms": out.get("latency_p95_ms"),
            "latency_metric": out.get("latency_metric"), "images": out.get("images"),
            "range_check": out.get("range_check"), "run_id": run_id, "resolution": out.get("resolution"), "size": out.get("size"), "label": "SIM",
            "scorer_version": (out.get("scorer") or {}).get("version"), "inference": out.get("inference"),   # None when the eval predates the shared scorer: unknown, never silently "v1"
            "attestation": {k: (out.get("attestation") or {}).get(k) for k in ("signed", "key_id", "manifest_sha256")} if out.get("attestation") else None,
            "by_camera": {k: {v_: {"map50": x["map50"], "recall": x["recall_all"]["recall"], "ci95": x["recall_all"]["ci95"], "images": x["images"]} for v_, x in d_.items()}
                          for k, d_ in by_camera.items() if k in ("profile", "hbin")}}


def publish_hub(hub, out, model_id, run_id=None, replay_key=None, recipe=None, results=True):
    """Post one eval.json to the hub: suite results per (class, condition), per distance and per camera, the model card's
    headline, and the whole eval as evals/<run_id>/<test-set-sha>.json for the run page and the comparison view.
    Used by this script and by post_run.py (backfill). Only counts and scores leave the machine.
    A FIELD eval is posted as the private eval blob only: no suite rows, no model card, no frames."""
    import field
    if not field.is_field_card(out) and (field.is_public_photo_card(out) or out.get("confidential")):
        print("[eval] local-only evaluation; no hub publication")
        return
    if field.is_field_card(out):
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
    new_eval = card_eval(out, run_id)
    prev_eval = card.get("eval") or {}
    same_set = bool(prev_eval.get("test_set_sha256") and new_eval.get("test_set_sha256")
                    and prev_eval.get("test_set_sha256") == new_eval.get("test_set_sha256"))
    prev_res = (card.get("architecture") or {}).get("input_px") or prev_eval.get("resolution")
    force_card = os.environ.get("FORCE_PUBLISH_CARD") == "1"
    # Guard flagship model cards: on the same frozen test set, do not let a lower-resolution
    # or lower-mAP50 benchmark silently overwrite the headline evaluation. Store it under eval_variants.
    downgrade = (not force_card and same_set and prev_eval.get("map50") is not None
                 and new_eval.get("map50") is not None and new_eval["map50"] < prev_eval["map50"]
                 and (prev_res is None or res is None or int(res) <= int(prev_res)))
    variants = dict(card.get("eval_variants") or {})
    if res is not None:
        variants[f"{res}px"] = {"run_id": run_id, "map50": out.get("map50"), "map50_ci95": out.get("map50_ci95"),
                                "ms_per_image": out.get("ms_per_image"), "test_set_sha256": out.get("test_set_sha256")}
    card["eval_variants"] = variants
    if downgrade:
        print(f"[eval] preserving flagship card {model_id} (mAP50 {prev_eval.get('map50'):.4f} @ {prev_res}px) over secondary {res}px run ({new_eval.get('map50'):.4f}); stored in eval_variants")
        hub.publish("model", model_id, model_id.split("/")[-1], card,
                    summary=f"Patrol detector · mAP50 {prev_eval.get('map50', 0):.2f} on held-out synthetic frames (SIM)")
    else:
        card["architecture"] = {"family": "RF-DETR", "size": out.get("size"), "backbone": "DINOv2 vision transformer", "decoder": "DETR queries",
                                "params_m": out.get("params_m") or (card.get("architecture") or {}).get("params_m"), "input_px": res, "classes": list(names.values())}
        if recipe or os.environ.get("RECIPE"):
            card["recipe"] = recipe or os.environ["RECIPE"]
        card.update({"eval": new_eval})
        if replay_key:
            card["replay"] = replay_key
        hub.publish("model", model_id, model_id.split("/")[-1], card, summary=f"Patrol detector · mAP50 {out.get('map50', 0):.2f} on held-out synthetic frames (SIM)")
    if run_id:
        hub.post_eval(run_id, out, role="final")
    print(f"[eval] posted {len(rows) if results else 0} results to {SUITE}" + (f" and the full eval to run {run_id}" if run_id else ""))


if __name__ == "__main__":
    main()
