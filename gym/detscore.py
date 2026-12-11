"""The one detection scorer. eval_detector.py (hub scores) and compare.py (model comparison) both import this file, so
the same predictions on the same ground truth always give the same number.

Rules (all of them live here, nowhere else):
  * a prediction counts as a hit when it has the same class as a ground-truth box and IoU >= iou_thr; greedy by score,
    each ground-truth box is used once
  * ground truth shorter than min_px is "too small to call": it is neither a miss nor a way to hit. A prediction that
    lands on it is dropped from the AP list and is not a false alarm. It is never added to the number of ground-truth
    boxes, so it can never push AP above 1 (the 4 Dec bug: hits on small boxes were counted as true positives while the
    small boxes were left out of n_gt, which gave mAP50 1.19 on one run)
  * AP is all-point interpolated, per class; mAP is the mean over the classes that have ground truth
  * recall and false alarms use one working threshold (conf); AP uses every prediction the caller passes in

Guard: ap() raises ScoreError when a class has more true positives than ground-truth boxes, or when the result is outside
0..1. A scorer that can produce such a number is broken, and a broken number must never reach the hub or a report.

Per-image scores: Acc.add() keeps one compact row per image (the predictions that feed AP, grouped by class, plus the
ground-truth count per class), so bootstrap_map50() can resample images and put a 95% interval on mAP50. eval_detector.py
stores those rows with each score as `per_image_scores`, plus the interval as `map50_ci95`. An eval without them (posted
before this change) has no mAP50 interval, and the hub says so instead of inventing one.
"""
import math
import random
from collections import defaultdict

SCORER_VERSION = 3   # 1 = the scorers as they were before 4 Dec evening (separate copies in eval_detector.py and compare.py)
# Version 3 still: the bootstrap interval and per-class calibration bins added in Dec 2026 change no AP value, so they
# do not bump the version; a score is "pending rescore" only when its AP math predates v3.
EPS = 1e-9
BOOTSTRAP_N = 2000
BOOTSTRAP_SEED = 20261208


class ScoreError(ValueError):
    pass


def iou(a, b):
    ix = max(0.0, min(a[2], b[2]) - max(a[0], b[0])); iy = max(0.0, min(a[3], b[3]) - max(a[1], b[1]))
    inter = ix * iy
    u = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter
    return inter / u if u > 0 else 0.0


def match(gts, preds, thr):
    """gts [(cls, box)], preds [(cls, box, score)] -> [(cls, score, is_tp, gt_index)] greedy by score, same class only."""
    used, out = [False] * len(gts), []
    for c, b, s in sorted(preds, key=lambda p: -p[2]):
        best, bi = thr, -1
        for i, (gc, gb) in enumerate(gts):
            if not used[i] and gc == c:
                v = iou(b, gb)
                if v >= best:
                    best, bi = v, i
        if bi >= 0:
            used[bi] = True
        out.append((c, s, bi >= 0, bi))
    return out


def ap(tps, n_gt):
    """tps [(score, is_tp)], n_gt ground-truth boxes -> all-point interpolated AP, None when there is no ground truth."""
    if n_gt == 0:
        return None
    n_tp = sum(1 for _, ok in tps if ok)
    if n_tp > n_gt:
        raise ScoreError(f"{n_tp} true positives for {n_gt} ground-truth boxes: hits were counted against boxes that are not in n_gt")
    tp = fp = 0; prec, rec = [], []
    for _, ok in sorted(tps, key=lambda x: -x[0]):
        tp += ok; fp += not ok; prec.append(tp / (tp + fp)); rec.append(tp / n_gt)
    for i in range(len(prec) - 2, -1, -1):
        prec[i] = max(prec[i], prec[i + 1])
    area, last = 0.0, 0.0
    for p, r in zip(prec, rec):
        area += p * (r - last); last = r
    if not (-EPS <= area <= 1 + EPS) or area != area:
        raise ScoreError(f"AP {area} is outside 0..1")
    return min(1.0, max(0.0, area))


def pr_curve(tps, n_gt, points=41):
    """tps [(score, is_tp)], n_gt -> raw (not interpolated) precision/recall curve for the hub's chart, at most `points` rows
    [recall, precision, score], highest score first, evenly spaced over the ranked predictions (the last row is always kept).
    None when there is no ground truth. Same inputs as ap(), so the curve and the AP describe the same predictions."""
    if n_gt == 0:
        return None
    rows, tp, fp = [], 0, 0
    for s, ok in sorted(tps, key=lambda x: -x[0]):
        tp += ok; fp += not ok
        rows.append([round(tp / n_gt, 4), round(tp / (tp + fp), 4), round(float(s), 4)])
    if len(rows) > points:
        step = (len(rows) - 1) / (points - 1)
        rows = [rows[round(i * step)] for i in range(points)]
    return rows


def calibration_bins(tps, n_bins=10):
    """(expected calibration error, bins) for one list of (score, is_tp) predictions.

    Bins are tenths of stated confidence; each bin is [bin_low, mean_confidence, observed_accuracy, n_predictions].
    The same binning eval_detector.py used inline for the overall curve, so the overall curve and the per-class curves
    built from this helper describe the same predictions. Empty bins are dropped; no predictions -> (0.0, [])."""
    tps = list(tps)
    if not tps:
        return 0.0, []
    ece, bins = 0.0, []
    for b in range(n_bins):
        lo_, hi_ = b / n_bins, (b + 1) / n_bins
        xs = [(sc_, ok) for sc_, ok in tps if lo_ <= sc_ < hi_ or (b == n_bins - 1 and sc_ == 1.0)]
        if xs:
            conf_, acc_ = sum(x[0] for x in xs) / len(xs), sum(x[1] for x in xs) / len(xs)
            ece += len(xs) / len(tps) * abs(conf_ - acc_)
            bins.append([round(lo_, 1), round(conf_, 3), round(acc_, 3), len(xs)])
    return ece, bins


def bootstrap_map50(per_image, classes, n_boot=BOOTSTRAP_N, seed=BOOTSTRAP_SEED):
    """95% interval for mAP50 by per-image bootstrap.

    per_image  one compact row per scored image: {"tps": {class: [[score, 0/1], ...]}, "n_gt": {class: count}}
               (what Acc.add() keeps, and what eval_detector.py stores as `per_image_scores`)
    classes    class names to average over (a class with no ground truth in a resample is left out of that mean)
    Each resample draws len(per_image) images with replacement, pools their predictions per class, recomputes AP per
    class with ap() and takes the mean — the same AP the headline mAP50 is, so the interval is about that number, not
    about a per-image AP (which would be 0/1 on most images and mean something else). Deterministic: one fixed seed.
    -> {"lo", "hi", "median", "n_boot", "seed", "method"} (2.5th / 97.5th percentiles, linearly interpolated), or None
    when there are no images or no class has ground truth. Resampling can never break the AP guard: each image's true
    positives are bounded by its own ground-truth count, so the pooled count is too.
    """
    rows = list(per_image or [])
    classes = [c for c in classes if any((r.get("n_gt") or {}).get(c, 0) for r in rows)]
    if not rows or not classes:
        return None
    rng = random.Random(seed)
    n = len(rows)
    vals = []
    for _ in range(n_boot):
        tps = {c: [] for c in classes}
        n_gt = {c: 0 for c in classes}
        for r in (rows[rng.randrange(n)] for _ in range(n)):
            for c, xs in (r.get("tps") or {}).items():
                if c in tps:
                    tps[c].extend((s, bool(ok)) for s, ok in xs)
            for c, k in (r.get("n_gt") or {}).items():
                if c in n_gt:
                    n_gt[c] += k
        have = [ap(tps[c], n_gt[c]) for c in classes]
        have = [v for v in have if v is not None]
        if have:
            vals.append(sum(have) / len(have))
    if not vals:
        return None
    vals.sort()

    def pct(p):
        x = p * (len(vals) - 1)
        lo, hi = int(x), min(len(vals) - 1, int(x) + 1)
        return vals[lo] + (vals[hi] - vals[lo]) * (x - lo)
    return {"lo": round(pct(0.025), 4), "hi": round(pct(0.975), 4), "median": round(pct(0.5), 4),
            "n_boot": n_boot, "seed": seed,
            "method": "per-image bootstrap: resample images with replacement, recompute per-class AP and their mean"}


def check_unit(values, what="AP"):
    """Raise ScoreError for any value outside 0..1 (used on finished reports, a second line of defence)."""
    bad = {k: v for k, v in values.items() if v is not None and not (-EPS <= v <= 1 + EPS)}
    if bad:
        raise ScoreError(f"{what} outside 0..1: {bad} (a scoring bug)")


def score_image(gts, preds, conf, iou_thr=0.5, min_px=12, classes=None):
    """One image. gts [(cls, box, height_px)], preds [(cls, box, score)] (every prediction, low scores included).
    classes: keep only these classes on both sides (None = all).
    Returns a dict:
      big_idx   indexes into gts of the ground truth that counts (height >= min_px)
      big       [(cls, box)] those boxes
      ap        [(cls, score, is_tp)] one row per prediction that is not on a too-small box (feeds AP)
      work      [(cls, score, is_tp, gt_index_in_big_plus_small)] at the working threshold, sorted by score
      used      one bool per entry of big: was it found at the working threshold
      fa        false alarms at the working threshold
    """
    keep = (lambda c: True) if classes is None else (lambda c: c in classes)
    big_idx = [i for i, (c, b, h) in enumerate(gts) if h >= min_px and keep(c)]
    big = [(gts[i][0], gts[i][1]) for i in big_idx]
    small = [(c, b) for c, b, h in gts if h < min_px and keep(c)]
    p = [x for x in preds if keep(x[0])]
    nb = len(big)

    def match_with_small_ignored(candidates):
        valid = match(big, candidates, iou_thr)
        ordered = sorted(candidates, key=lambda x: -x[2])
        out = []
        for (pc, pb, ps), (_, _, is_tp, gi) in zip(ordered, valid):
            if is_tp:
                out.append((pc, ps, True, gi))
            elif any(pc == gc and iou(pb, gb) >= iou_thr for gc, gb in small):
                continue
            else:
                out.append((pc, ps, False, -1))
        return out

    rows = [(pc, ps, ok) for pc, ps, ok, _ in match_with_small_ignored(p)]
    work = match_with_small_ignored([x for x in p if x[2] >= conf])
    hit = {gi for _, _, ok, gi in work if ok}
    return {"big_idx": big_idx, "big": big, "ap": rows, "work": work, "used": [i in hit for i in range(nb)],
            "fa": sum(1 for _, _, ok, _ in work if not ok)}


class Acc:
    """Adds up score_image() results for any group of images (all, a condition, a camera profile, a class subset).

    Also keeps one compact row per image (predictions that feed AP, grouped by class, plus the ground-truth count per
    class) in `per_image`, so bootstrap_map50() can put an interval on the mAP of exactly these images."""

    def __init__(self):
        self.tps, self.n_gt, self.hit, self.fa, self.images = defaultdict(list), defaultdict(int), defaultdict(int), 0, 0
        self.per_image = []

    def add(self, r):
        self.images += 1
        for c, s, ok in r["ap"]:
            self.tps[c].append((s, ok))
        for (c, _), u in zip(r["big"], r["used"]):
            self.n_gt[c] += 1; self.hit[c] += u
        self.fa += r["fa"]
        pi_tps, pi_ngt = defaultdict(list), defaultdict(int)
        for c, s, ok in r["ap"]:
            pi_tps[c].append([round(float(s), 3), 1 if ok else 0])
        for c, _ in r["big"]:
            pi_ngt[c] += 1
        self.per_image.append({"tps": dict(pi_tps), "n_gt": dict(pi_ngt)})
        return self

    def bootstrap_map50(self, classes, n_boot=BOOTSTRAP_N, seed=BOOTSTRAP_SEED):
        """95% bootstrap interval for this accumulator's mAP50 (see bootstrap_map50); None when it cannot be computed."""
        return bootstrap_map50(self.per_image, classes, n_boot=n_boot, seed=seed)

    def aps(self, classes):
        """{class: AP or None} for the given classes; raises ScoreError on an impossible value."""
        out = {c: ap(self.tps[c], self.n_gt[c]) for c in classes}
        check_unit(out)
        return out

    def map50(self, classes):
        v = [x for x in self.aps(classes).values() if x is not None]
        return sum(v) / len(v) if v else None


# ------------------------------------------------------------------ operating points (SIM): recall at a fixed false-alarm budget
FP_PER_1K = (1, 5, 10)


def operating_points(tps, n_gt, neg_scores, n_neg, budgets=FP_PER_1K, ci=None, floor=0.05):
    """Recall at a fixed false-positive rate on negative frames, for one class.

    tps         [(score, is_tp)] every prediction of this class that feeds AP (score_image()["ap"] rows, all images)
    n_gt        ground-truth boxes of this class that count (height >= min_px)
    neg_scores  scores of every prediction of this class on frames with NO ground truth of this class (any size)
    n_neg       number of those negative frames
    budgets     false positives per 1,000 negative frames
    ci          optional (k, n) -> (lo, hi), e.g. Clopper-Pearson, for the recall interval
    floor       the lowest score the predictions were kept at (nothing below it can be counted)

    For each budget B: allowed = floor(B * n_neg / 1000) false positives. The threshold is the lowest score that keeps the
    count of negative-frame predictions at or under `allowed` (just above the (allowed+1)-th highest negative score), and
    recall is the share of ground truth matched by a prediction at or above it. Matching is greedy by score, so the hits
    above a threshold are the same whether or not lower predictions exist. -> {"1": {...}, "5": {...}, "10": {...}}.
    A small n_neg means a coarse budget: with 200 negative frames, 1 per 1,000 allows zero false positives.
    """
    neg = sorted((s for s in neg_scores if s >= floor), reverse=True)
    out = {}
    for b in budgets:
        allowed = int(math.floor(b * n_neg / 1000.0 + 1e-9)) if n_neg else 0
        if not n_neg:
            out[str(b)] = {"threshold": None, "recall": None, "note": "no negative frames for this class"}
            continue
        if allowed >= len(neg):
            thr, limited = floor, True   # the budget is never reached: every kept prediction is allowed
        else:
            thr, limited = neg[allowed] + 1e-6, False
        fp = sum(1 for s in neg if s >= thr)
        k = sum(1 for s, ok in tps if ok and s >= thr)
        row = {"threshold": min(1.0, thr), "fp": fp, "neg_frames": n_neg, "fp_per_1k": round(1000.0 * fp / n_neg, 2),
               "allowed_fp": allowed, "tp": k, "n_gt": n_gt, "recall": round(k / n_gt, 4) if n_gt else None,
               "budget_not_reached": limited}
        if allowed == 0:
            row["resolution"] = "zero_fp_only"
        if ci and n_gt:
            row["ci95"] = list(ci(k, n_gt))
        out[str(b)] = row
    return out


def test_set_fingerprint(d):
    """(sha256, kind) of a COCO split folder: labels and pixels (the per-frame SHA-256 manifest of fsp_to_coco.py) when
    _manifest.jsonl is there, else labels only. eval_detector.py and compare.py both key "the same test set" on it."""
    import hashlib, os
    ann, man = os.path.join(d, "_annotations.coco.json"), os.path.join(d, "_manifest.jsonl")
    if os.path.exists(man):
        hh = hashlib.sha256()
        for pth in (ann, man):
            with open(pth, "rb") as f:
                hh.update(hashlib.sha256(f.read()).digest())
        return hh.hexdigest(), "labels+pixels"
    with open(ann, "rb") as f:
        return hashlib.sha256(f.read()).hexdigest(), "labels only (no _manifest.jsonl)"


def require_pinned_test(split_dir, pin_path):
    """Refuse unless this test split is the one frozen in pin_path. A different split makes scores incomparable."""
    import json
    with open(pin_path, encoding="utf-8") as f:
        pin = json.load(f)
    sha, kind = test_set_fingerprint(split_dir)
    want, want_kind = pin.get("sha256"), pin.get("kind")
    if sha != want or kind != want_kind:
        raise SystemExit(f"[pinned-test] REFUSED: this test split is {sha} ({kind}); "
                         f"the frozen split is {want} ({want_kind}). Scores on a different split are not comparable.")
    return sha
