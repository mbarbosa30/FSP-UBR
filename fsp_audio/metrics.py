"""Event-level scoring for SELD outputs, with exact intervals.

  * an event is a run of active 100 ms frames for one class (gaps of one frame are bridged);
  * a predicted event matches a true one of the same class when they overlap (one frame of slack each side), one-to-one;
  * recall and precision get Clopper-Pearson 95 % intervals; false alarms per hour on background-only audio get the
    exact Poisson (Garwood) interval from gym/rates.py;
  * direction error of a matched event: the median, over the frames where both are active, of the absolute angle
    between predicted and true azimuth (degrees, wrapped to 0..180).
"""
import math, os, sys

import numpy as np

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "gym"))
from rates import poisson_ci  # noqa: E402

SNR_BINS = [(-30, 0), (0, 10), (10, 20), (20, 40)]
RANGE_BINS = [(0, 10), (10, 30), (30, 60), (60, 10000)]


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
    if not n:
        return [None, None]
    def solve(f):
        lo, hi = 0.0, 1.0
        for _ in range(60):
            mid = (lo + hi) / 2
            lo, hi = (mid, hi) if f(mid) else (lo, mid)
        return (lo + hi) / 2
    lo = 0.0 if k == 0 else solve(lambda p: 1 - _binom_cdf(k - 1, n, p) < alpha / 2)
    hi = 1.0 if k == n else solve(lambda p: _binom_cdf(k, n, p) > alpha / 2)
    return [round(lo, 4), round(hi, 4)]


def angdiff(a, b):
    return np.abs((np.asarray(a) - np.asarray(b) + 180.0) % 360.0 - 180.0)


def segments(active, gap=1):
    """bool (T,) -> [(start, end)] inclusive, bridging gaps of up to `gap` frames."""
    out, s, last = [], None, None
    for t, a in enumerate(active):
        if a:
            if s is None:
                s = t
            elif t - last > gap + 1:
                out.append((s, last)); s = t
            last = t
    if s is not None:
        out.append((s, last))
    return out


# An alarm, as a rover would raise it: activity must last at least ALARM_MIN_FRAMES label frames, and blips closer than
# ALARM_GAP frames merge into one. Applied to every decoded prediction, so recall and false alarms count the same events.
# 1 / 0 reproduces the old frame-by-frame decoding (full runs before 7 Dec).
ALARM_MIN_FRAMES = int(os.environ.get("ALARM_MIN_FRAMES", "3"))
ALARM_GAP = int(os.environ.get("ALARM_GAP", "3"))


def _alarm_filter(col):
    if ALARM_MIN_FRAMES <= 1 and ALARM_GAP <= 0:
        return col
    out = np.zeros_like(col)
    for s0, e0 in segments(col, gap=max(1, ALARM_GAP)):
        if e0 - s0 + 1 >= ALARM_MIN_FRAMES:
            out[s0:e0 + 1] = True
    return out


def decode(acc, thr):
    """ACCDOA (T, C, 2) -> active (T, C) bool (alarm-filtered), azimuth (T, C) degrees."""
    norm = np.linalg.norm(acc, axis=-1); act = norm > thr
    if ALARM_MIN_FRAMES > 1 or ALARM_GAP > 0:
        act = np.stack([_alarm_filter(act[:, c]) for c in range(act.shape[1])], 1) if act.ndim == 2 else _alarm_filter(act)
    return act, np.degrees(np.arctan2(acc[..., 1], acc[..., 0])) % 360.0


def match_clip(pred_act, pred_az, true_act, true_az, slack=1):
    """-> per class: list of (matched?, doa_err or None, true segment) for true events, and the count of unmatched
    predicted events. Greedy by overlap."""
    C = true_act.shape[1]; res = {}
    for c in range(C):
        P = segments(pred_act[:, c]); G = segments(true_act[:, c]); used = set(); rows = []
        for g in G:
            best, bo = None, 0
            for k, p in enumerate(P):
                if k in used:
                    continue
                ov = min(g[1], p[1] + slack) - max(g[0], p[0] - slack) + 1
                if ov > bo:
                    best, bo = k, ov
            if best is None:
                rows.append((False, None, g)); continue
            used.add(best); p = P[best]
            fr = [t for t in range(max(g[0], p[0]), min(g[1], p[1]) + 1) if true_act[t, c] and pred_act[t, c]]
            err = float(np.median(angdiff(pred_az[fr, c], true_az[fr, c]))) if fr else None
            rows.append((True, err, g))
        res[c] = {"true": rows, "fp": len(P) - len(used)}
    return res


def _bin(v, bins):
    for lo, hi in bins:
        if lo <= v < hi:
            return f"{lo}..{hi}" if hi < 1000 else f">={lo}"
    return None


def event_meta(manifest, c_name, seg, hop=0.1):
    """The manifest event behind a true segment (same class, overlapping span) -> its snr, range, scenario."""
    t0, t1 = seg[0] * hop, (seg[1] + 1) * hop
    for e in manifest.get("events", []):
        if e["cls"] == c_name and e["onset_s"] < t1 and e["offset_s"] > t0:
            return e
    return {}


def summarize(clips, classes, hours_bg, bg_counts, bg_counts_by_class=None):
    """clips: [(manifest, match_clip result)] over event clips. bg_counts: predicted events on background-only audio."""
    per = {}; doa_rows = []
    for ci, c in enumerate(classes):
        tp = fn = fp = 0
        for man, res in clips:
            r = res[ci]; fp += r["fp"]
            for ok, err, g in r["true"]:
                e = event_meta(man, c, g)
                if ok:
                    tp += 1
                    if err is not None:
                        doa_rows.append({"cls": c, "err": err, "snr": e.get("snr_db"), "range": e.get("range_m"), "scenario": e.get("scenario")})
                else:
                    fn += 1
        prec = tp / (tp + fp) if tp + fp else None; rec = tp / (tp + fn) if tp + fn else None
        per[c] = {"tp": tp, "fn": fn, "fp": fp, "n": tp + fn, "recall": None if rec is None else round(rec, 4), "recall_ci95": clopper_pearson(tp, tp + fn),
                  "precision": None if prec is None else round(prec, 4), "precision_ci95": clopper_pearson(tp, tp + fp),
                  "f1": round(2 * prec * rec / (prec + rec), 4) if prec and rec else 0.0}
    k = sum(v["tp"] for v in per.values()); n = sum(v["n"] for v in per.values())
    pooled = {"recall": round(k / n, 4) if n else None, "recall_ci95": clopper_pearson(k, n), "n": n,
              "macro_f1": round(float(np.mean([v["f1"] for v in per.values() if v["n"]])), 4) if n else None}
    out = {"per_class": per, "pooled": pooled, "doa": doa_summary(doa_rows)}
    rate, lo, hi = poisson_ci(bg_counts, hours_bg)
    out["false_alarms"] = {"count": int(bg_counts), "hours": round(hours_bg, 4), "per_hour": rate, "per_hour_ci95": [lo, hi],
                           "by_class": {c: dict(zip(("per_hour", "lo", "hi"), poisson_ci(v, hours_bg)), count=int(v)) for c, v in (bg_counts_by_class or {}).items()}}
    return out


def doa_summary(rows):
    if not rows:
        return {"n": 0}
    e = np.array([r["err"] for r in rows])
    out = {"n": len(rows), "median_deg": round(float(np.median(e)), 2), "p90_deg": round(float(np.percentile(e, 90)), 2), "by_snr_db": {}, "by_range_m": {}, "by_class": {}}
    for key, bins, field in (("by_snr_db", SNR_BINS, "snr"), ("by_range_m", RANGE_BINS, "range")):
        for lo, hi in bins:
            sel = np.array([r[field] is not None and lo <= r[field] < hi for r in rows])
            if sel.any():
                out[key][_bin(lo, bins)] = {"n": int(sel.sum()), "median_deg": round(float(np.median(e[sel])), 2), "p90_deg": round(float(np.percentile(e[sel], 90)), 2)}
    for c in sorted({r["cls"] for r in rows}):
        sel = np.array([r["cls"] == c for r in rows])
        out["by_class"][c] = {"n": int(sel.sum()), "median_deg": round(float(np.median(e[sel])), 2), "p90_deg": round(float(np.percentile(e[sel], 90)), 2)}
    return out


def recall_by(clips, classes, field, bins):
    """Pooled event recall by SNR or range bin (field 'snr_db' or 'range_m'), with intervals."""
    agg = {}
    for man, res in clips:
        for ci, c in enumerate(classes):
            for ok, _, g in res[ci]["true"]:
                v = event_meta(man, c, g).get(field)
                b = _bin(v, bins) if v is not None else None
                if b:
                    a = agg.setdefault(b, [0, 0]); a[0] += int(ok); a[1] += 1
    return {b: {"recall": round(k / n, 4), "ci95": clopper_pearson(k, n), "n": n} for b, (k, n) in agg.items()}
