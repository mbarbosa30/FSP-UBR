"""Bounded SIM capture-time grouping; no location, class or world identifiers.

Captures land in the same group when they fall inside 20 ms. Sound travels about 7 m in that
window (343 m/s). Two bearings can still cross. A time-difference fix across posts is no finer
than that window, and this clock does not claim one.
"""
import math


class ObservationClock:
    def __init__(self, tolerance_s=.020, retention_s=10.):
        if not (math.isfinite(retention_s) and 0 <= tolerance_s < retention_s):
            raise ValueError("invalid clock tolerances")
        self.tolerance_s = tolerance_s
        self.retention_s = retention_s
        self._groups = {}
        self._latest = 0.

    def group(self, captured, received, sender):
        if (not math.isfinite(captured) or not math.isfinite(received)
                or captured < 0 or captured > received or type(sender) is not int or sender < 0):
            return None
        self._latest = max(self._latest, received)
        cutoff = self._latest - self.retention_s
        self._groups = {k: v for k,v in self._groups.items() if k >= cutoff}
        if captured < cutoff:
            return None
        # A publisher contributes one capture per cycle. Its metadata may
        # arrive in a separate message. Bound the entire spread, not just the
        # distance to the last record, to avoid chaining distinct cycles.
        possible = []
        for key, times in self._groups.items():
            if times.get(sender) == captured:
                return key
            if sender in times:
                continue
            span = max(captured, max(times.values())) - min(captured, min(times.values()))
            if span <= self.tolerance_s + 1e-12:
                possible.append((abs(key-captured),key))
        key = min(possible)[1] if possible else captured
        if key in self._groups and sender in self._groups[key]:
            return None
        self._groups.setdefault(key,{})[sender] = captured
        return key
