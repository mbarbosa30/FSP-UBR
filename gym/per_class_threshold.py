"""Per-class threshold check for a detector eval.json: is a weak class a threshold problem, a ranking
problem, or too little ground truth to tell?

    python gym/per_class_threshold.py --eval ~/fsp-v6/run/eval.json [--classes fence_damage,dog,handbag] [--out report.json]

A class can look weak at the working confidence for three different reasons, and each wants a different fix:

  threshold  the model ranks the class fine (its PR curve reaches good recall) but the global working
             confidence sits above the class's useful scores: lowering the confidence for this class
             recovers recall at acceptable precision. Fix: a per-class threshold, not more data.
  ranking    the curve never reaches usable recall at any threshold: true boxes are not ranked above false
             positives at all. Lowering the threshold only adds false alarms. Fix: data (more, or more
             varied, boxes of this class) or a model change — not a threshold.
  too_few_gt fewer than 10 ground-truth boxes in the test split: AP and recall are noise, and the verdict is
             "collect more test boxes first", whatever the numbers say.

Inputs: the eval's `pr_curve.by_class` (always present in recent evals, but subsampled to at most 41 rows,
so the answer from it is coarse) or, preferably, `per_image_scores` (every prediction that feeds AP, exact).
The tool uses the exact scores when they are present and their per-class AP reproduces the eval's own ap50
within 0.02; otherwise it falls back to the coarse curve and says so. The class-id -> name mapping for the
exact scores is recovered from the order of `pr_curve.by_class` (eval_detector builds both from the same
`names` dict, in class-id order) and cross-checked by that AP agreement.
"""
import argparse, json, math, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import detscore as DS

MIN_GT = 10            # below this, AP/recall are noise: the verdict is "too few ground truth"
F1_GAIN = 0.10         # best-F1 minus working-confidence F1 above this, with a lower threshold, is a threshold problem
MAX_RECALL_RANKING = 0.5   # the curve never reaches this recall at any threshold: a ranking problem


def _curve_rows(tps, n_gt):
    """(score, is_tp) sorted by score desc -> [(score, recall, precision, f1)] at every cutoff."""
    rows = []
    tp = fp = 0
    for s, ok in sorted(tps, key=lambda x: -x[0]):
        tp += bool(ok); fp += (not ok)
        r = tp / n_gt if n_gt else 0.0
        p = tp / (tp + fp) if tp + fp else 0.0
        rows.append((float(s), round(r, 4), round(p, 4), round(2 * p * r / (p + r), 4) if p + r else 0.0))
    return rows


def _from_exact(ev):
    """{class name: (tps, n_gt)} from per_image_scores, or None when the mapping cannot be established."""
    per = ev.get("per_image_scores")
    curves = (ev.get("pr_curve") or {}).get("by_class") or {}
    if not per or not curves:
        return None
    names = list(curves)   # class-id order, same dict eval_detector built both structures from
    pool = {}
    for row in per:
        for k, v in (row.get("tps") or {}).items():
            pool.setdefault(int(k), []).extend((float(s), int(ok)) for s, ok in v)
        for k, v in (row.get("n_gt") or {}).items():
            pool.setdefault(int(k), [])
    # n_gt per id is not stored pooled; recover it from the curve's final recall is impossible, so use the
    # eval's own per-class recall denominator instead: recompute AP and demand agreement with ap50.
    out = {}
    ids = sorted(pool)
    if len(ids) > len(names):
        return None
    ap50 = ev.get("ap50") or {}
    for i in ids:
        tps = pool[i]
        # n_gt is not stored pooled: recover it from the coarse curve's final recall (= tp / n_gt), then
        # demand the recomputed AP agrees with the eval's own ap50 — that agreement is what proves the
        # class-id -> name mapping is right. A class with no true positive anywhere cannot be recovered
        # this way and falls back to the coarse curve.
        name = names[i]
        curve = curves.get(name) or []
        max_rec = curve[-1][0] if curve else 0.0
        n_tp = sum(1 for _, ok in tps if ok)
        if not max_rec or not n_tp:
            continue
        n_gt = int(round(n_tp / max_rec))
        if n_gt < n_tp:
            return None
        try:
            ap = DS.ap(list(tps), n_gt)
        except DS.ScoreError:
            return None
        if ap50.get(name) is not None and abs(ap - ap50[name]) > 0.02:
            return None   # the mapping does not reproduce the eval: fall back to the coarse curve
        out[name] = (tps, n_gt)
    return out or None


def _from_coarse(ev):
    """{class name: (rows, n_gt)} from pr_curve.by_class. n_gt is not stored in the curve, so it is recovered
    from the eval's per-class recall and the curve's max recall is reported as a lower bound only."""
    curves = (ev.get("pr_curve") or {}).get("by_class") or {}
    ap50 = ev.get("ap50") or {}
    rec = ev.get("recall") or {}
    out = {}
    for name, rows in curves.items():
        if not rows:
            continue
        # The curve's last row is the max recall reached; with n_gt unknown, F1/precision at each row are
        # already in the curve, so only the threshold and the best-F1 row are needed from it.
        out[name] = rows
    return out


def analyse(ev, classes=None):
    conf = ev.get("conf")
    ap50 = ev.get("ap50") or {}
    rec = ev.get("recall") or {}
    exact = _from_exact(ev)
    source = "per_image_scores (exact)" if exact else "pr_curve.by_class (coarse, at most 41 rows)"
    out = {"eval": {"map50": ev.get("map50"), "images": ev.get("images"), "conf": conf, "test_set_sha256": ev.get("test_set_sha256"),
                    "source": source, "label": ev.get("label")},
           "classes": {}}
    want = classes or sorted(set(ap50) | set(rec) | set((ev.get("pr_curve") or {}).get("by_class") or {}))
    for name in want:
        if exact and name in exact:
            tps, n_gt = exact[name]
            rows = _curve_rows(tps, n_gt)
            entry = {"n_gt": n_gt, "ap50": ap50.get(name), "recall_at_conf": rec.get(name), "exact": True}
        else:
            rows = [tuple(r) for r in (_from_coarse(ev).get(name) or [])]
            if not rows:
                out["classes"][name] = {"verdict": "no_data", "note": "no pr_curve and no per-image scores for this class in this eval"}
                continue
            # Normalise the stored [recall, precision, score] rows to (score, recall, precision, f1), the shape
            # _verdict expects. n_gt is not stored in the curve, so it stays unknown and max recall is a lower
            # bound (the curve is subsampled to at most 41 rows).
            rows = [(r[2], r[0], r[1], round(2 * r[0] * r[1] / (r[0] + r[1]), 4) if r[0] + r[1] else 0.0) for r in rows]
            entry = {"n_gt": None, "ap50": ap50.get(name), "recall_at_conf": rec.get(name), "exact": False,
                     "note": "coarse curve only: n_gt unknown, max recall is a lower bound (the curve is subsampled)"}
            best = max(rows, key=lambda r: (r[3], r[1]))
            at = [r for r in rows if r[0] >= (conf if conf is not None else 0.0)]
            entry.update(_verdict(name, rows, best, lambda r: r[3], at, conf, None))
            out["classes"][name] = entry
            continue
        best = max(rows, key=lambda r: (r[3], r[1]))
        at = [r for r in rows if r[0] >= (conf if conf is not None else 0.0)]
        f1 = lambda r: r[3]
        entry.update(_verdict(name, rows, best, f1, at, conf, n_gt))
        out["classes"][name] = entry
    return out


def _verdict(name, rows, best, f1, at, conf, n_gt):
    """rows: [(score, recall, precision, f1)] highest score first. best: the best-F1 row. at: rows with score >= conf."""
    max_recall = rows[-1][1] if rows else 0.0
    best_f1 = f1(best)
    if at:
        at_conf = at[-1]; f1_conf, rec_conf, prec_conf = f1(at_conf), at_conf[1], at_conf[2]
    else:
        f1_conf, rec_conf, prec_conf = 0.0, 0.0, None
    entry = {"max_recall_any_threshold": round(max_recall, 4), "best_f1": round(best_f1, 4), "best_f1_threshold": best[0],
             "best_f1_recall": best[1], "best_f1_precision": best[2], "f1_at_working_conf": round(f1_conf, 4),
             "recall_at_working_conf": round(rec_conf, 4), "precision_at_working_conf": prec_conf}
    if n_gt is not None and n_gt < MIN_GT:
        entry["verdict"] = "too_few_gt"
        entry["note"] = f"only {n_gt} ground-truth boxes: AP {entry.get('ap50')} and recall are noise; collect more test boxes before judging this class"
    elif max_recall < MAX_RECALL_RANKING:
        entry["verdict"] = "ranking"
        entry["note"] = (f"even at the lowest threshold the model only finds {max_recall:.2f} of this class: true boxes are "
                         "not ranked above false positives. Lowering the threshold only adds false alarms; this needs data or a model change, not a threshold")
    elif best[0] < (conf if conf is not None else 0.0) and best_f1 >= f1_conf + F1_GAIN:
        entry["verdict"] = "threshold"
        entry["note"] = (f"a per-class threshold near {best[0]} lifts F1 from {f1_conf:.2f} to {best_f1:.2f} "
                         f"(recall {rec_conf:.2f} -> {best[1]:.2f} at precision {best[2]:.2f}); the global working confidence {conf} is too high for this class")
    elif f1_conf >= best_f1 - 0.05:
        entry["verdict"] = "ok"
        entry["note"] = "the working confidence is already near this class's best operating point; the weakness is the ranking itself, not the threshold"
    else:
        entry["verdict"] = "mixed"
        entry["note"] = (f"best F1 {best_f1:.2f} at threshold {best[0]} beats the working-confidence F1 {f1_conf:.2f}, "
                         "but not by lowering the threshold alone — check the curve and the class's confusion before changing anything")
    return entry


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--eval", required=True, help="detector eval.json (gym/eval_detector.py output)")
    ap.add_argument("--classes", default=None, help="comma-separated class names (default: every class in the eval)")
    ap.add_argument("--out", default=None)
    a = ap.parse_args()
    ev = json.load(open(os.path.expanduser(a.eval)))
    rep = analyse(ev, [c.strip() for c in a.classes.split(",")] if a.classes else None)
    for name, e in rep["classes"].items():
        print(f"{name}: {e['verdict']}  AP50 {e.get('ap50')}  n_gt {e.get('n_gt')}  "
              f"F1@{rep['eval']['conf']} {e.get('f1_at_working_conf')} (recall {e.get('recall_at_working_conf')})  "
              f"best F1 {e.get('best_f1')} @ {e.get('best_f1_threshold')}  max recall {e.get('max_recall_any_threshold')}")
        print(f"    {e.get('note', '')}")
    if a.out:
        json.dump(rep, open(a.out, "w"), indent=1); print("->", a.out)


if __name__ == "__main__":
    main()
