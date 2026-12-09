"""Clock model and the unified timeline. Ordering is (boot track, mono_s) and never wall time."""
from __future__ import annotations

import statistics
from array import array
from collections import defaultdict

from .common import iso_utc


class ClockMap:
    """Wall time per boot_id, only where a record carries its own ts (post NTP sync) or an incident manifest says clock_set.
    Nothing is extrapolated back to before the first synced sample."""

    def __init__(self):
        self.samples = defaultdict(list)    # boot -> [(mono, wall, basis)]
        self.boots = {}

    def add(self, boot, mono, wall, basis="ts"):
        if boot is not None and mono is not None and wall is not None:
            self.samples[boot].append((mono, wall, basis))

    def finalize(self):
        for boot, rows in self.samples.items():
            offs = [w - m for m, w, _ in rows]
            self.boots[boot] = {"offset_s": statistics.median(offs), "spread_s": max(offs) - min(offs), "n": len(rows),
                                "sync_mono_s": min(m for m, _, _ in rows),
                                "bases": sorted({b for _, _, b in rows})}
        return self.boots

    def wall(self, boot, mono):
        b = self.boots.get(boot)
        if b is None or mono is None or mono < b["sync_mono_s"] - 1e-6:
            return None
        return mono + b["offset_s"]

    def mono_from_wall(self, boot, wall):
        b = self.boots.get(boot)
        return None if b is None else wall - b["offset_s"]

    def boot_start_wall(self, boot):
        b = self.boots.get(boot)
        return None if b is None else b["offset_s"]


class StreamStats:
    """Per (boot, stream): count, span, backwards jumps and gaps, from the mono values in file order."""

    def __init__(self):
        self.vals = defaultdict(lambda: array("d"))
        self.back = defaultdict(int)

    def add(self, boot, stream, mono):
        a = self.vals[(boot, stream)]
        if len(a) and mono < a[-1]:
            self.back[(boot, stream)] += 1
        a.append(mono)

    def summary(self, gap_s=5.0, gap_factor=5.0, max_gaps=25):
        out = {}
        for (boot, stream), a in self.vals.items():
            v = sorted(a)
            n = len(v)
            dts = [b - x for x, b in zip(v, v[1:]) if b > x]
            med = statistics.median(dts) if dts else None
            thr = max(gap_s, gap_factor * med) if med else gap_s
            gaps = [{"from_mono_s": x, "to_mono_s": b, "gap_s": round(b - x, 3)} for x, b in zip(v, v[1:]) if b - x > thr]
            out.setdefault(boot or "unknown", {})[stream] = {
                "n": n, "first_mono_s": v[0], "last_mono_s": v[-1], "median_dt_s": med,
                "gap_threshold_s": thr, "n_gaps": len(gaps), "gaps": gaps[:max_gaps],
                "backwards_jumps_in_file_order": self.back.get((boot, stream), 0)}
        return out


def boot_order(boots_in_first_seen_order, clock: ClockMap):
    """Boots with a known start (from the clock model) first, by start; the rest in the order they were first seen."""
    known = [b for b in boots_in_first_seen_order if clock.boot_start_wall(b) is not None]
    known.sort(key=lambda b: clock.boot_start_wall(b))
    rest = [b for b in boots_in_first_seen_order if b not in known]
    return known + rest, {b: ("wall estimate" if b in known else "first seen (order unknown)") for b in known + rest}


SOURCE_PRIO = {"incident": 0, "events": 1, "status": 2, "runs": 3, "detections": 4, "ring": 5, "video": 6}


def build(entries, order, clock: ClockMap):
    """entries: dicts with boot_id, mono_s (or None), source, file, line, label, wall (own ts or None).
    -> (ordered list, unordered list). Sorted by (boot rank, mono_s, source priority, file, line)."""
    rank = {b: i for i, b in enumerate(order)}
    ordered, unordered = [], []
    for e in entries:
        if e["mono_s"] is None or e["boot_id"] is None:
            unordered.append(e)
        else:
            ordered.append(e)
    ordered.sort(key=lambda e: (rank.get(e["boot_id"], len(rank)), e["mono_s"], SOURCE_PRIO.get(e["source"], 9), e["file"], e["line"] or 0))
    for i, e in enumerate(ordered):
        own = e.get("wall")
        w = own if own is not None else clock.wall(e["boot_id"], e["mono_s"])
        e["order"] = i
        e["wall_utc"] = iso_utc(w)
        e["wall_basis"] = None if w is None else ("own ts" if own is not None else "boot offset from synced ts")
    return ordered, unordered
