"""Local SIM inspection memory. Only submit delivered sensor measurements,
using the SIM time they became available, never scenario labels or review clicks.
Snapshots are private replay state, not registry fsp.engram records.
"""
from __future__ import annotations

import heapq
import math
from numbers import Real
import sys


_SCHEMA = "fsp.sim-site-memory/1"


def _label(name, text):
    if not isinstance(text, str) or len(text) > 128 or not text.strip():
        raise ValueError(f"{name} must be a nonblank label of at most 128 characters")
    return text


def _number(name, value, upper=sys.float_info.max):
    if isinstance(value, bool) or not isinstance(value, Real) or not 0 <= value <= upper:
        raise ValueError(f"invalid {name}")
    return float(value)


class SiteMemory:
    """Keep the newest readings by SIM time, independent of delivery order.

    Expiry limits retrieval, not historical replay. Reads never advance a clock
    or purge history; eviction or reset removes the retained readings.
    """
    MAX_OBSERVATIONS = 1024

    def __init__(self, site_id: str):
        self._site_id = _label("site_id", site_id)
        self._samples = {}  # key -> {(at_s, source): (value, ttl_s)}
        self._timeline = []  # min-heap of (at_s, key, source), one per sample

    def observe(self, key: str, value: float, at_s: float, source: str,
                ttl_s: float = 1800.) -> None:
        """A retry or correction replaces the same (key, time, sensor) reading.
        TTL is relative to that time; a zero TTL immediately retires the reading.
        """
        key = _label("key", key)
        source = _label("source", source)
        at_s = _number("at_s", at_s)
        value = _number("value", value, 1.)
        ttl_s = _number("ttl_s", ttl_s)
        samples = self._samples.setdefault(key, {})
        if (at_s, source) not in samples:
            heapq.heappush(self._timeline, (at_s, key, source))
        samples[at_s, source] = value, ttl_s
        if len(self._timeline) > self.MAX_OBSERVATIONS:
            stamp, old_key, sensor = heapq.heappop(self._timeline)
            del self._samples[old_key][stamp, sensor]
            if not self._samples[old_key]:
                del self._samples[old_key]

    def _active(self, key, now):
        for (stamp, source), (value, ttl) in self._samples.get(key, {}).items():
            if now == stamp and ttl > 0:
                yield source, value, 1.
            elif stamp < now < stamp + ttl:
                # Subtracting age from TTL separately can round a live weight to zero.
                yield source, value, math.fsum((stamp, -now, ttl)) / ttl

    def features(self, key: str, at_s: float) -> tuple[float, float, float]:
        """Freshness-weighted mean, best remaining TTL fraction, n/(n+1) support."""
        rows = list(self._active(_label("key", key), _number("at_s", at_s)))
        if not rows:
            return 0., 0., 0.
        weights = [weight for _, _, weight in rows]
        mean = math.fsum(value * weight for _, value, weight in rows) / math.fsum(weights)
        return mean, max(weights), len(rows) / (len(rows) + 1)

    def summary(self, at_s: float) -> dict:
        """Counts only; do not publish keys, sensor labels or the site identifier."""
        now = _number("at_s", at_s)
        keys, sources = set(), set()
        count = 0
        for key in self._samples:
            for source, _, _ in self._active(key, now):
                keys.add(key)
                sources.add(source)
                count += 1
        return dict(active_keys=len(keys), active_sources=len(sources), active_observations=count)

    def reset(self) -> None:
        self._samples.clear()
        self._timeline.clear()

    def snapshot(self) -> dict:
        """Private JSON-ready replay state including cached history and provenance."""
        rows = []
        for stamp, key, source in sorted(self._timeline):
            value, ttl = self._samples[key][stamp, source]
            rows.append(dict(key=key, at_s=stamp, source=source, value=value, ttl_s=ttl))
        return dict(schema=_SCHEMA, site_id=self._site_id, observations=rows)

    def restore(self, snapshot: dict) -> None:
        """Replace state only after validating a snapshot for this same SIM site."""
        if (not isinstance(snapshot, dict) or snapshot.get("schema") != _SCHEMA
                or snapshot.get("site_id") != self._site_id):
            raise ValueError("wrong snapshot schema or site")
        rows = snapshot.get("observations")
        if not isinstance(rows, list) or len(rows) > self.MAX_OBSERVATIONS:
            raise ValueError("invalid snapshot size")
        restored = SiteMemory(self._site_id)
        for row in rows:
            if not isinstance(row, dict) or row.keys() != {"key", "value", "at_s", "source", "ttl_s"}:
                raise ValueError("invalid snapshot observation")
            restored.observe(**row)
        if len(restored._timeline) != len(rows):
            raise ValueError("duplicate snapshot observation")
        self._samples, self._timeline = restored._samples, restored._timeline
