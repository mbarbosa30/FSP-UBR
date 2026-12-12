"""Small pure predicates behind the patrol training loop (train.py), kept here so they can be
tested without torch: when PPO stops early, which policy ships, and how a metric mean handles
episodes with no value at all.

Nothing here trains anything; train.py calls these from the same places the inline code used to
live, with the same thresholds.
"""
import math
import random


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


FA_BUDGET_PER_H = 3.0


def found_at_budget(detect_rate, fleet_false_alerts_per_h, budget=FA_BUDGET_PER_H):
    """Finds that count toward the system score: the detect rate, scaled down once the fleet is over the false-alert budget."""
    if detect_rate is None:
        return None
    fa = float(fleet_false_alerts_per_h or 0.0)
    rate = float(detect_rate)
    if budget <= 0 or fa <= budget:
        return rate
    return rate * budget / fa


def median_seed(rows):
    """The middle training seed by find rate. Ties break toward the lower seed. Not the best."""
    usable = [r for r in rows if r.get("detect_rate") is not None]
    ranked = sorted(usable or list(rows), key=lambda r: (r.get("detect_rate") is None, r.get("detect_rate") or 0, r.get("seed") or 0))
    if not ranked:
        return None
    return ranked[len(ranked) // 2]


def stackelberg_draw(seed, rover, n_loop):
    """Start index and direction for one rover on a mixed strategy over the loop.

    A fixed phase is readable. This draw is uniform over starts and over the two directions.
    It is a mixed strategy, not a solved Stackelberg equilibrium.
    """
    if n_loop <= 0:
        return 0, 1
    rng = random.Random(int(seed) + 77021 + int(rover) * 17)
    return rng.randrange(int(n_loop)), (1 if rng.random() < 0.5 else -1)


def take_twin(seed, twin_ready, twin_p=0.3):
    """Whether this episode runs on the training twin.

    Curriculum episodes used to pass a scenario in every slot, so this coin toss never ran
    and the twin was only a race site. The same toss applies inside a scenario slot.
    """
    if not twin_ready or twin_p <= 0:
        return False
    return random.Random(int(seed) + 777).random() < float(twin_p)


def competence_hours(learned_low, loop_rate):
    """Hours of new data before the learned policy clears the loop.

    Zero when the lower end of its interval is already above the loop. None when this sample has not crossed.
    """
    if learned_low is None or loop_rate is None:
        return None
    if float(learned_low) > float(loop_rate):
        return 0.0
    return None


def redteam_gate(rows):
    """The gate is the worst scripted strategy, judged by its interval, not by a point estimate.

    Each row carries the learned detect rate, the loop's rate, and learned_ci, a Clopper-Pearson
    interval on the scripted arrivals only. A strategy is a clear loss when that whole interval
    sits below the loop. The gate holds when no strategy is a clear loss. Overlap is not a win.
    """
    usable = [r for r in rows if r.get("learned") is not None and r.get("loop") is not None and _ci(r.get("learned_ci"))]
    if not usable:
        return {"pass": False, "worst": None, "reason": "no red-team interval", "interval": "Clopper-Pearson on scripted arrivals"}
    def mark(r):
        lo, hi = float(r["learned_ci"][0]), float(r["learned_ci"][1])
        loop = float(r["loop"])
        if hi < loop:
            return "loss"
        if lo > loop:
            return "win"
        return "hold"
    marked = [{"strategy": r.get("strategy"), "verdict": mark(r)} for r in usable]
    losses = [r["strategy"] for r in marked if r["verdict"] == "loss"]
    wins = [r["strategy"] for r in marked if r["verdict"] == "win"]
    holds = [r["strategy"] for r in marked if r["verdict"] == "hold"]
    worst = min(usable, key=lambda r: float(r["learned_ci"][0] if r["learned_ci"][0] is not None else -1))
    return {"pass": not losses, "worst": worst.get("strategy"), "worst_learned": worst["learned"],
            "worst_loop": worst["loop"], "worst_ci": worst["learned_ci"], "clear_losses": losses,
            "wins": wins, "holds": holds, "losses": losses, "verdicts": marked,
            "interval": "Clopper-Pearson on scripted arrivals. Win: the whole interval is above the loop. Loss: the whole interval is below it. Hold: they overlap."}


def _ci(interval):
    return isinstance(interval, (list, tuple)) and len(interval) >= 2


def gained(score, last_gain_score, min_gain):
    """A validation counts as a gain only when it clears the last gain by min_gain (detection share)."""
    return score >= last_gain_score + min_gain


def anchor_schedule(it, iters, beta0, beta1, kl0, kl1, hold=0.2):
    """Tight leash for the first fraction of the run, then a straight line to the loose end.

    The early iterations stay on the clone while the value head settles. Later iterations
    are allowed to pick a different candidate. hold is the fraction of the run that stays tight.
    """
    b0, b1, k0, k1 = float(beta0), float(beta1), float(kl0), float(kl1)
    if iters <= 1:
        return b1, k1
    u = it / (iters - 1)
    if u <= hold:
        return b0, k0
    w = (u - hold) / (1 - hold)
    return b0 + (b1 - b0) * w, k0 + (k1 - k0) * w


def cross_bearing(xy1, deg1, xy2, deg2):
    """Where two bearings meet, in the same coordinates as the rover positions. None if the rays miss."""
    x1, y1 = float(xy1[0]), float(xy1[1])
    x2, y2 = float(xy2[0]), float(xy2[1])
    r1, r2 = math.radians(float(deg1)), math.radians(float(deg2))
    d1x, d1y = math.cos(r1), math.sin(r1)
    d2x, d2y = math.cos(r2), math.sin(r2)
    det = d1x * d2y - d1y * d2x
    if abs(det) < 1e-6:
        return None
    dx, dy = x2 - x1, y2 - y1
    t = (dx * d2y - dy * d2x) / det
    s = (dx * d1y - dy * d1x) / det
    if t < 0 or s < 0:
        return None
    return (x1 + t * d1x, y1 + t * d1y)


def eyes_within_share(latencies, seconds=30):
    """Share of episodes with eyes on by `seconds` after the first sound.

    A missing latency is a miss and stays in the denominator. It is not dropped.
    """
    if not latencies:
        return None
    hit = sum(1 for t in latencies if t is not None and float(t) <= float(seconds))
    return hit / len(latencies)


def moment_report(rows):
    """The site-brain clocks across episodes. A missing clock stays missing."""
    def med(key):
        xs = sorted(r[key] for r in rows if r.get(key) is not None)
        if not xs:
            return None
        return xs[len(xs) // 2]
    return {"n": len(rows), "time_to_detect_s": med("time_to_detect_s"), "time_to_alert_s": med("time_to_alert_s"),
            "time_to_eyes_s": med("time_to_eyes_s"), "cross_bearing_m": med("cross_bearing_m"),
            "heard_parked": sum(1 for r in rows if r.get("heard_parked"))}


def collapsed_below(learned, rule, drop=0.08):
    """The policy has left the loop and landed well under it.

    An earlier run fell from about 0.43 to about 0.25 while the loop held. A drop of `drop`
    below the loop is the tripwire that keeps the clone, which is still the best checkpoint.
    """
    if learned is None or rule is None:
        return False
    return float(learned) < float(rule) - float(drop)


def collapse_stop(it, learned, rule, min_iters, drop=0.08):
    """The collapse tripwire uses the same minimum-iteration floor as a flat curve.

    A 120-iteration run validates at iteration 19. Stopping there left no room to recover.
    """
    if it + 1 < int(min_iters):
        return False
    return collapsed_below(learned, rule, drop)


def validation_schedule(iters, *, val_every=None, min_iters=None, patience=None):
    """Bounded runs get evidence early enough to save time. Explicit overrides still apply."""
    # 120 iterations used to take the long schedule (minimum 100), so a flat curve
    # could not stop before the wall clock. A run of 160 or fewer may stop earlier.
    short = iters <= 160
    interval = val_every if val_every is not None else (max(1, iters // 6) if short else 25)
    minimum = min_iters if min_iters is not None else (max(1, iters // 2) if short else 100)
    checks = patience if patience is not None else (2 if short else 4)
    if min(iters, interval, minimum, checks) < 1:
        raise ValueError("iterations, validation interval, minimum iterations and patience must be positive")
    return {"val_every": interval, "min_iters": minimum, "patience": checks}


# What the listening family is for. The find-rate stays on the card and does not decide these.
LISTENING_QUESTION = {
    "behind_wall": ("audio_led_occluded", "audio_led_out_of_fov"),
    "far_hearing": ("audio_led_beyond_camera",),
    "noisy_night": ("audio_led_night",),
    "multi_source": ("audio_led",),
}


def listening_question_hits(family, episode):
    """How many arrivals this episode answered the family's own question. None for other families."""
    keys = LISTENING_QUESTION.get(family)
    if not keys:
        return None
    return sum(int(episode.get(k) or 0) for k in keys)


def interval_finding(lo, hi, bar, *, low_is_good=True):
    """What an interval shows. Overlap is unresolved. A missing bound is unresolved.

    `low_is_good` is the alert-rate and the route-gap case: the whole interval must sit
    below the bar to clear it, and wholly above it to miss it.
    """
    if lo is None or hi is None:
        return "unresolved"
    if low_is_good:
        if hi < bar or (hi == bar and lo <= bar):
            return "clears"
        if lo > bar:
            return "misses"
        return "unresolved"
    if lo > bar:
        return "clears"
    if hi < bar:
        return "misses"
    return "unresolved"


def _binom_cdf(k, n, p):
    if p <= 0:
        return 1.0
    if p >= 1:
        return 0.0 if k < n else 1.0
    lp, lq, t = math.log(p), math.log1p(-p), 0.0
    for i in range(0, k + 1):
        t += math.exp(math.lgamma(n + 1) - math.lgamma(i + 1) - math.lgamma(n - i + 1) + i * lp + (n - i) * lq)
    return min(1.0, t)


def binomial_interval(k, n, alpha=0.05):
    """Clopper-Pearson interval for k passes out of n. Rounded to 4 decimals, matching the detector eval."""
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


def light_at(t, dusk_from_s, night_from_s, horizon_s=None):
    """Day, dusk, then night. A shift with night switched off stays day. An all-night shift stays night."""
    t = float(t)
    if t >= float(night_from_s):
        return "night"
    if horizon_s is not None and float(night_from_s) > float(horizon_s):
        return "day"
    if float(dusk_from_s) < float(night_from_s) and t >= float(dusk_from_s):
        return "dusk"
    return "day"


def _clip_rows(clips):
    rows = []
    for row in clips or []:
        if isinstance(row, dict):
            k, n = row.get("passes"), row.get("trials")
        else:
            k, n = row[0], row[1]
        if k is None or n is None:
            continue
        k, n = int(k), int(n)
        if n > 0:
            rows.append((k, n))
    return rows


def cluster_interval(clips, alpha=0.05, draws=4000, seed=0):
    """Percentile interval of the mean of per-clip rates. Each clip is one draw.

    Frames inside a clip are correlated, so 14 boxes from 3 clips are not 14 trials.
    One clip cannot bound a rate. Returns (lo, hi) rounded to 4 decimals, or (None, None).
    """
    rows = _clip_rows(clips)
    if len(rows) < 2:
        return (None, None)
    rates = [k / n for k, n in rows]
    rng = random.Random(seed)
    m = len(rates)
    samples = []
    for _ in range(draws):
        samples.append(sum(rates[rng.randrange(m)] for _j in range(m)) / m)
    samples.sort()
    lo = samples[int((alpha / 2) * (draws - 1))]
    hi = samples[int((1 - alpha / 2) * (draws - 1))]
    return (round(lo, 4), round(hi, 4))


def day_camera_line(installed, lo, hi, passes, trials):
    """The line the patrol eval carries when the installed day rate sits outside the measured interval."""
    if lo is None or hi is None:
        return None
    if float(lo) <= float(installed) <= float(hi):
        return None
    return "camera p ASSUMED, contradicted by SIM day %d of %d" % (int(passes), int(trials))


def install_measured(passes, n, assumed, clips=None):
    """Keep an assumed rate only when the clip interval contains it.

    Otherwise install the endpoint nearest the assumption. Without at least two clips the
    instance interval is not used: 5 of 14 across one walk does not rule 0.85 out.
    `passes` and `n` stay in the signature so a caller can log the instance count.
    """
    assumed = float(assumed)
    lo, hi = cluster_interval(clips)
    if lo is None or hi is None:
        return assumed, False
    if lo <= assumed <= hi:
        return assumed, False
    return (lo if assumed < lo else hi), True


def noise_cue_rate(report, threshold):
    """False cues per hour on the held-out noise report, at one frozen threshold. None when that row is absent."""
    if not isinstance(report, dict) or threshold is None:
        return None
    rows = ((report.get("subsets") or {}).get("noise") or {}).get("by_threshold") or {}
    hit = rows.get(str(threshold))
    if hit is None:
        for key, row in rows.items():
            try:
                if abs(float(key) - float(threshold)) < 1e-6:
                    hit = row
                    break
            except (TypeError, ValueError):
                continue
    if not isinstance(hit, dict) or hit.get("per_hour") is None:
        return None
    noise = (report.get("subsets") or {}).get("noise") or {}
    return {"per_hour": float(hit["per_hour"]), "ci95": hit.get("per_hour_ci95"), "hours": noise.get("hours"), "label": "PUBLIC AUDIO"}


def audio_budget_report(requested, selected, point):
    """The validation target is fixed before scoring the held-out background.

    `finding` is what the interval shows: clears, misses, or unresolved.
    `status` is the decision. A siren needs the whole interval under the budget.
    An overlap is unresolved as a finding, and still over_budget as a decision.
    """
    raw_test = point.get("test_false_alarms_per_h")
    ci = point.get("test_false_alarms_per_h_ci95")
    lower = ci[0] if isinstance(ci, (list, tuple)) and len(ci) >= 2 else None
    upper = ci[1] if isinstance(ci, (list, tuple)) and len(ci) >= 2 else None
    if raw_test is None or point.get("resolvable") is False:
        status, finding = "unverified", "unresolved"
    else:
        finding = interval_finding(lower, upper, requested) if upper is not None else ("misses" if raw_test > requested else "clears")
        if upper is not None and upper > requested:
            status = "over_budget"
        elif raw_test > requested:
            status = "over_budget"
        else:
            status = "within_budget"
    return {
        "evidence_class": "SIM",
        "requested_raw_cues_per_h": requested,
        "selected_validation_budget_per_h": selected,
        "validation_resolvable": point.get("resolvable"),
        "validation_raw_cues_per_h": point.get("val_false_alarms_per_h"),
        "heldout_raw_cues_per_h": raw_test,
        "heldout_raw_cues_per_h_ci95": point.get("test_false_alarms_per_h_ci95"),
        "finding": finding,
        "status": status,
    }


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
