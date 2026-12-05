"""Rates over time for unlabelled footage: exact Poisson intervals and persistence alerts. Standard library only.

    from rates import poisson_ci, alerts
    lo, hi = poisson_ci(3, 0.5)        # 3 events in 0.5 h -> 95% interval on the hourly rate
    ev = alerts([0, 1, 1, 1, 0, 0], k=3, n=5)   # one alert: frames 1..3 fire inside a 5-frame window

A frame-level count is autocorrelated (one object stays in view for many frames), so a Poisson interval on frames is too
narrow. Alerts (k of n consecutive frames) are closer to independent events, and an alert is what an operator sees.
"""
import math


def _pois_cdf(x, mu):
    """P(X <= x) for X ~ Poisson(mu)."""
    if mu <= 0:
        return 1.0
    if x < 0:
        return 0.0
    t = math.exp(-mu) if mu < 700 else 0.0
    if t == 0.0:   # large mu: sum in log space
        lt, s = -mu, -math.inf
        for i in range(0, x + 1):
            if i:
                lt += math.log(mu) - math.log(i)
            s = lt if s == -math.inf else max(s, lt) + math.log1p(math.exp(-abs(s - lt)))
        return min(1.0, math.exp(s))
    s = t
    for i in range(1, x + 1):
        t *= mu / i; s += t
    return min(1.0, s)


def poisson_mean_ci(x, alpha=0.05):
    """Exact (Garwood) two-sided interval for the mean of a Poisson count x."""
    def solve(f, lo, hi):
        for _ in range(100):
            mid = (lo + hi) / 2
            lo, hi = (mid, hi) if f(mid) else (lo, mid)
        return (lo + hi) / 2
    top = max(10.0, x * 3 + 30)
    lo = 0.0 if x == 0 else solve(lambda m: 1 - _pois_cdf(x - 1, m) < alpha / 2, 0.0, top)
    hi = solve(lambda m: _pois_cdf(x, m) > alpha / 2, 0.0, top)
    return lo, hi


def poisson_ci(x, hours, alpha=0.05):
    """-> (rate per hour, lo, hi), rounded to 4 decimals; (None, None, None) without footage."""
    if not hours or hours <= 0:
        return None, None, None
    lo, hi = poisson_mean_ci(int(x), alpha)
    return round(x / hours, 4), round(lo / hours, 4), round(hi / hours, 4)


def alerts(fires, k=3, n=5):
    """fires: one bool per consecutive frame. An alert starts when at least k of the last n frames fire and no alert is
    open; it closes when the window drops below k. -> [(start index, end index)] (end inclusive, the last firing frame)."""
    out, win, open_at, last_fire = [], [], None, None
    for i, f in enumerate(fires):
        win.append(bool(f))
        if len(win) > n:
            win.pop(0)
        if f:
            last_fire = i
        c = sum(win)
        if open_at is None and c >= k:
            first = i - len(win) + 1 + win.index(True)
            open_at = first
        elif open_at is not None and c < k:
            out.append((open_at, last_fire)); open_at = None
    if open_at is not None:
        out.append((open_at, last_fire))
    return out
