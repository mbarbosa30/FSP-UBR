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
"""
from collections import defaultdict

SCORER_VERSION = 2   # 1 = the scorers as they were before 4 Dec evening (separate copies in eval_detector.py and compare.py)
EPS = 1e-9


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
    rows = [(c, s, ok) for c, s, ok, gi in match(big + small, p, iou_thr) if gi < nb]   # gi == -1 (no match) is a false positive
    work = match(big + small, [x for x in p if x[2] >= conf], iou_thr)
    hit = {gi for _, _, ok, gi in work if ok and gi < nb}
    return {"big_idx": big_idx, "big": big, "ap": rows, "work": work, "used": [i in hit for i in range(nb)],
            "fa": sum(1 for _, _, ok, _ in work if not ok)}


class Acc:
    """Adds up score_image() results for any group of images (all, a condition, a camera profile, a class subset)."""

    def __init__(self):
        self.tps, self.n_gt, self.hit, self.fa, self.images = defaultdict(list), defaultdict(int), defaultdict(int), 0, 0

    def add(self, r):
        self.images += 1
        for c, s, ok in r["ap"]:
            self.tps[c].append((s, ok))
        for (c, _), u in zip(r["big"], r["used"]):
            self.n_gt[c] += 1; self.hit[c] += u
        self.fa += r["fa"]
        return self

    def aps(self, classes):
        """{class: AP or None} for the given classes; raises ScoreError on an impossible value."""
        out = {c: ap(self.tps[c], self.n_gt[c]) for c in classes}
        check_unit(out)
        return out

    def map50(self, classes):
        v = [x for x in self.aps(classes).values() if x is not None]
        return sum(v) / len(v) if v else None
