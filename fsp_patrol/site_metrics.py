"""v18 industrial inspection SIM evaluator. Qualification thresholds are ASSUMED.

Each site seed gets one night per family. The trainer controls the number of
seeds. All latencies are seconds from event onset, including page delivery.
"""
import math
import random


_FAMILY_KEYS = {"drone_watch": "lte", "fence_walker": "fence", "comms_stress": "down",
                "subghz": "subghz", "two_at_once": "two"}
_REQUIRED = {family: 1 for family in _FAMILY_KEYS}
_REQUIRED.update(two_at_once=2, noise_only=0)
_EVENTS_PER_SITE = sum(_REQUIRED.values())


def _nonnegative(x):
    return type(x) in (int, float) and math.isfinite(x) and x >= 0


def _by_site(rows):
    if not isinstance(rows, (list, tuple)):
        raise ValueError("expected a list of episodes")
    sites = {}
    for row in rows:
        if not isinstance(row, dict) or type(row.get("seed")) is not int:
            raise ValueError("expected an episode with an integer seed")
        site = sites.setdefault(row["seed"], {})
        family = row.get("family")
        if not isinstance(family, str) or family not in _REQUIRED or family in site:
            raise ValueError("unknown or duplicate family for seed %s" % row["seed"])
        for key in ("eyes", "pages"):
            times = row.get(key)
            if not isinstance(times, list) or len(times) != _REQUIRED[family]:
                raise ValueError("wrong number of %s for %s" % (key, family))
            if any(t is not None and not _nonnegative(t) for t in times):
                raise ValueError("invalid %s latency" % key)
        for key in ("false_pages", "busy", "decisions", "agree_hand"):
            if type(row.get(key)) is not int or row[key] < 0:
                raise ValueError("invalid count: " + key)
        if row["agree_hand"] > row["decisions"]:
            raise ValueError("agreement exceeds decisions")
        floors = row.get("eyes_floor")
        if floors is not None:
            if not isinstance(floors, list) or len(floors) != len(row["eyes"]):
                raise ValueError("eyes floor does not match the events")
            if any(t is not None and not _nonnegative(t) for t in floors):
                raise ValueError("invalid eyes floor")
        if not _nonnegative(row.get("hours")) or not row["hours"] or not _nonnegative(row.get("cost")):
            raise ValueError("expected positive hours and nonnegative cost")
        site[family] = row
    return sites


def _complete(sites):
    return bool(sites) and all(site.keys() == _REQUIRED.keys() for site in sites.values())


def _counts(row):
    hits = reviews = 0
    for eye, page in zip(row["eyes"], row["pages"]):
        if eye is not None and eye <= 30:
            hits += 1
            reviews += int(page is not None and eye <= page <= 60)
    return hits, reviews, int(hits == 2)


def _ratio(n, d):
    if not d:
        return None
    value = n / d
    if not math.isfinite(value):
        raise ValueError("non-finite rate")
    return value


def _report(sites):
    rows = [row for site in sites.values() for row in site.values()]
    empty = [row for row in rows if row["family"] == "noise_only"]
    mixed = [row for row in rows if row["family"] != "noise_only"]
    eyes = [eye for row in mixed for eye in row["eyes"]]
    hits = dict.fromkeys(_FAMILY_KEYS, 0)
    events = dict.fromkeys(_FAMILY_KEYS, 0)
    reviewed = dict.fromkeys(_FAMILY_KEYS, 0)
    both = 0
    for row in mixed:
        family = row["family"]
        seen, pages, pair = _counts(row)
        events[family] += len(row["eyes"])
        hits[family] += seen
        reviewed[family] += pages
        both += pair

    def false_rate(nights):
        # Unmatched pages are already counted. A queue entry isn't a delivery.
        return _ratio(sum(r["false_pages"] for r in nights), math.fsum(r["hours"] for r in nights))

    result = {key: _ratio(hits[f], events[f]) for f, key in _FAMILY_KEYS.items()}
    result.update(
        sites=len(sites), events=len(eyes), busy=sum(r["busy"] for r in rows),
        eyes15=_ratio(sum(t is not None and t <= 15 for t in eyes), len(eyes)),
        eyes30=_ratio(sum(hits.values()), len(eyes)),
        eyes60=_ratio(sum(t is not None and t <= 60 for t in eyes), len(eyes)),
        review=_ratio(sum(reviewed.values()), len(eyes)),
        both=_ratio(both, events["two_at_once"] // 2),
        quiet=_ratio(sum(r["false_pages"] == 0 for r in empty), len(empty)),
        false_per_h=false_rate(empty), mixed_false_per_h=false_rate(mixed),
        agree=_ratio(sum(r["agree_hand"] for r in rows), sum(r["decisions"] for r in rows)),
        cost_per_h=_ratio(math.fsum(r["cost"] for r in rows), math.fsum(r["hours"] for r in rows)),
    )
    # The 30 s gate counts only events a camera could have reached in 30 s.
    # Rows without a floor keep the unconditional gate.
    possible_hits = possible_reviews = possible_n = 0
    lags = []
    floors_present = bool(mixed) and all(isinstance(r.get("eyes_floor"), list) for r in mixed)
    if floors_present:
        for row in mixed:
            for eye, page, floor in zip(row["eyes"], row["pages"], row["eyes_floor"]):
                if floor is None or floor > 30:
                    continue
                possible_n += 1
                if eye is not None and eye <= 30:
                    possible_hits += 1
                    possible_reviews += int(page is not None and eye <= page <= 60)
                if eye is not None:
                    lags.append(eye - floor)
        for row in mixed:
            for eye, floor in zip(row["eyes"], row["eyes_floor"]):
                if floor is not None and eye is not None and floor > 30:
                    lags.append(eye - floor)
    review_gate = _ratio(possible_reviews, possible_n) if floors_present else result["review"]
    result["eyes30_possible"] = _ratio(possible_hits, possible_n) if floors_present else None
    result["review_possible"] = review_gate if floors_present else None
    result["possible_events"] = possible_n if floors_present else None
    result["eyes_lag_s"] = None if not lags else sum(lags) / len(lags)
    result["qualified"] = (
        _complete(sites) and result["quiet"] >= 0.90 and result["false_per_h"] <= 0.1
        and result["mixed_false_per_h"] <= 0.1 and review_gate is not None and review_gate >= 0.5
        and (all(reviewed.values()) if not floors_present else possible_reviews > 0)
    )
    return result


def summarize(rows):
    """Pool events, hours and decisions separately. Undefined shares are None.

    Incomplete panels cannot qualify. Malformed or duplicate episodes invalidate
    the whole report rather than silently shrinking its denominators.
    """
    try:
        return _report(_by_site(rows))
    except (ValueError, OverflowError) as exc:
        return dict(_report({}), error=str(exc))


def paired(rows, baseline):
    """Candidate minus baseline: mean and percentile 95% CI for each metric.

    Require identical complete panels; never silently intersect two samples.
    Resample entire site seeds together across families, events and both arms.
    """
    candidate, reference = _by_site(rows), _by_site(baseline)
    if not _complete(candidate) or not _complete(reference) or candidate.keys() != reference.keys():
        raise ValueError("paired comparison requires identical seeds and all families per seed")

    def totals(triples):
        return tuple(sum(column) for column in zip(*triples))

    differences = []
    for seed in sorted(candidate):
        a = totals(_counts(row) for row in candidate[seed].values())
        b = totals(_counts(row) for row in reference[seed].values())
        differences.append(tuple(x - y for x, y in zip(a, b)))

    # Each complete site contributes six events, but only one overlap night.
    n = len(differences)
    rng = random.Random(18)
    draws = [totals(rng.choices(differences, k=n)) for _ in range(2000)]
    result = {}
    for i, key in enumerate(("eyes30", "review", "both")):
        denominator = n if key == "both" else n * _EVENTS_PER_SITE
        mean = sum(d[i] for d in differences) / denominator
        samples = sorted(draw[i] / denominator for draw in draws)
        trim = len(samples) // 40
        result[key] = {"mean": mean, "ci95": [samples[trim], samples[-trim - 1]], "sites": n}
    return result
