"""The question a patrol ear has to answer.

A classification score (macro F1, one threshold that maximises it, every class including
dog bark and drone) is a different question. The patrol installs the threshold that keeps
validation false alarms within one per hour, and it needs each intrusion on its own:
fence, cutting, footsteps, voice, glass, impact. Bearing error belongs to the cues that
threshold still hears.

This module stays free of numpy so the question can be checked without the training stack.
"""

PATROL_BUDGET_PER_H = 1.0

QUESTION = ("How often each intrusion is heard, and how far the bearing is off, "
            "at the threshold that keeps validation false alarms within 1 per hour.")

NOT_THE_PATROL_EAR = ("Macro F1, the per-class scores, and the false-alarm count at the "
                      "classification threshold are a different question. The patrol installs this block.")


def threshold_for_budget(fa_per_h, budget=PATROL_BUDGET_PER_H):
    """Lowest threshold whose false-alarm rate fits the budget.

    When none fit, the highest threshold (the quietest setting) and met=False.
    An empty map returns (None, False).
    """
    if not fa_per_h:
        return None, False
    ok = [t for t, rate in fa_per_h.items() if rate is not None and rate <= budget]
    if ok:
        return min(ok), True
    return max(fa_per_h), False


def patrol_hearing(summary, point, intrusion_classes, budget=PATROL_BUDGET_PER_H):
    """Per-intrusion recall and bearing at the budget threshold. `summary` is metrics.summarize
    at that same threshold. `point` is the intrusion-cue operating point for the budget."""
    point = point or {}
    base = {"question": QUESTION, "label": "SIM", "budget_per_h": budget, "not_the_patrol_ear": NOT_THE_PATROL_EAR}
    if point.get("threshold") is None:
        return {**base, "threshold": None, "by_class": {},
                "note": "No threshold keeps validation false alarms within 1 per hour."}
    doa = (summary.get("doa") or {}).get("by_class") or {}
    by = {}
    for c in intrusion_classes:
        row = (summary.get("per_class") or {}).get(c) or {}
        d = doa.get(c) or {}
        by[c] = {"recall": row.get("recall"), "recall_ci95": row.get("recall_ci95"), "n": row.get("n"),
                 "direction_median_deg": d.get("median_deg"), "direction_n": d.get("n") or 0}
    heard = summary.get("doa") or {}
    return {**base, "threshold": point.get("threshold"), "resolvable": point.get("resolvable"),
            "pooled_recall": point.get("recall"), "pooled_recall_ci95": point.get("recall_ci95"), "pooled_n": point.get("n"),
            "sim_background_false_alarms_per_h": point.get("test_false_alarms_per_h"),
            "sim_background_false_alarms_per_h_ci95": point.get("test_false_alarms_per_h_ci95"),
            "direction_median_deg": heard.get("median_deg"), "direction_n": heard.get("n") or 0,
            "by_class": by}
