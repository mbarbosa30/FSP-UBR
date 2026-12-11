"""Ship a detector only when person recall holds against the parent.

The patrol consumes person recall at 1 and at 5 false positives per 1,000 frames.
mAP50 can move the other way, which is what v11 did (0.794 against 0.802, person
recall 0.468 against 0.674). A missing recall stays missing. It is not a zero,
and it is not a pass.
"""


def person_point(ev, budget):
    row = (((ev or {}).get("operating_points") or {}).get("by_class") or {}).get("person") or {}
    point = row.get(str(budget)) or {}
    return point if isinstance(point, dict) else {}


def person_recall(ev, budget):
    rec = person_point(ev, budget).get("recall")
    if isinstance(rec, bool) or not isinstance(rec, (int, float)):
        return None
    return float(rec)


def budgets_collapsed(ev, budgets=(1, 5)):
    """True when every budget allows zero false positives, so they are one threshold, not two tests.

    With 125 person-free frames, one false positive is already 8 per 1,000. The 1-per-1,000 and
    5-per-1,000 budgets then both sit on the zero-false-positive point and read the same recall.
    A point that does not say allowed_fp is left as its own budget: older cards are not rewritten.
    """
    points = [person_point(ev, b) for b in budgets]
    if len(points) < 2 or any("allowed_fp" not in p for p in points):
        return False
    return all(p.get("allowed_fp") == 0 for p in points)


def recall_gate(candidate, parent, budgets=(1, 5)):
    """True only when every comparable budget holds. No comparison is a refusal.

    Collapsed budgets are compared once. A drop on that one number still refuses the package.
    The comparison is two rates. It is not a paired test on the same people.
    """
    collapsed = budgets_collapsed(candidate, budgets) and budgets_collapsed(parent, budgets)
    use = budgets[:1] if collapsed else budgets
    rows, drops, compared = [], [], 0
    for budget in use:
        got, was = person_recall(candidate, budget), person_recall(parent, budget)
        if got is None or was is None:
            rows.append({"budget": str(budget), "candidate": got, "parent": was, "verdict": "not_compared"})
            continue
        compared += 1
        drop = got < was
        if drop:
            drops.append(str(budget))
        neg = person_point(candidate, budget).get("neg_frames")
        resolves = isinstance(neg, int) and not isinstance(neg, bool) and neg >= 1000
        rows.append({"budget": str(budget), "candidate": got, "parent": was, "delta": round(got - was, 4),
                     "verdict": "drop" if drop else "held",
                     "neg_frames": neg,
                     "budget_resolved": resolves if isinstance(neg, int) and not isinstance(neg, bool) else None,
                     "allowed_fp": person_point(candidate, budget).get("allowed_fp")})
    note = None
    if collapsed:
        note = "1 per 1,000 and 5 per 1,000 are the same zero-false-positive point on this negative set, so they are compared once."
    if any(row.get("budget_resolved") is False for row in rows):
        extra = "The negative set has fewer than 1,000 person-free frames, so 1 false positive per 1,000 is not resolved. The package still stays on the parent."
        note = extra if not note else note + " " + extra
    if compared == 0:
        return {"pass": False, "reason": "no_parent_recall", "budgets": rows, "collapsed_budgets": collapsed,
                "paired": False, "note": note}
    return {"pass": not drops, "reason": "person_recall_drop" if drops else "person_recall_held", "budgets": rows,
            "collapsed_budgets": collapsed, "paired": False, "note": note}
