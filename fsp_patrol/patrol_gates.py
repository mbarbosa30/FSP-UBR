"""Small pure predicates behind the patrol training loop (train.py), kept here so they can be
tested without torch: when PPO stops early, which policy ships, and how a metric mean handles
episodes with no value at all.

Nothing here trains anything; train.py calls these from the same places the inline code used to
live, with the same thresholds.
"""
import math


def mean_or_none(values, nd=3):
    """Mean of `values` rounded to `nd` decimals, or None when there is nothing to average.

    train.evaluate used to call np.mean on the filtered list directly: when no episode had a value
    (no detections anywhere, so no ttd_median_s; no driving, so no wh_per_km) that was nan, which
    json.dump then wrote out as NaN -- invalid strict JSON in eval.json.
    """
    vs = [float(v) for v in values if v is not None]
    if not vs:
        return None
    return round(sum(vs) / len(vs), nd)


def gained(score, last_gain_score, min_gain):
    """A validation counts as a gain only when it clears the last gain by min_gain (detection share)."""
    return score >= last_gain_score + min_gain


def should_stop_early(it, last_gain_iter, iters, min_iters=100, patience=4, val_every=25):
    """True when PPO should stop at iteration `it`: past the minimum iterations, and no validation
    has gained for `patience` validations in a row (patience * val_every iterations since the last
    gain), with at least one iteration still to save. Defaults are train.py's PATIENCE / MIN_ITERS /
    VAL_EVERY. The clone counts as the last gain at iteration -1, so with no gain at all the first
    possible stop is it = min_iters - 1 (v6: iter 99 of 300)."""
    if it + 1 < min_iters:
        return False
    if it >= iters - 1:
        return False
    return it - last_gain_iter >= patience * val_every


def ships_decision(paired, ok_field=True):
    """Which policy ships, from the site-paired learned-minus-rule difference and whether the
    calibrated-robot (as-fielded) check also passed. The learned policy ships only on a clear gain:
    a positive mean difference whose 95% interval does not dip below -0.01. Anything else -- a 0.0
    difference (v6), a negative mean, an interval reaching below -0.01, no paired result at all, or
    the fielded check failing -- ships the rule. Returns (ships, why) with the wording train.py
    has always written into eval.json."""
    mean = (paired or {}).get("mean") or 0
    lo = ((paired or {}).get("ci95") or [-1])[0]
    if mean > 0 and lo > -0.01 and ok_field:
        return "learned", "the learned policy finds more intruders than the rule on the held-out sites"
    return "rule", ("the learned policy does not clearly beat the rule on the held-out sites: "
                    "the rule ships, the learned policy is kept for the record")
