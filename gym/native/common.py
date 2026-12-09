"""Helpers: hashing, tolerant readers, the unknown-key log, time parsing, Clopper-Pearson, JPEG size. Stdlib only."""
from __future__ import annotations

import gzip
import hashlib
import json
import logging
import math
import os
import re
import tempfile
import zlib
from datetime import datetime, timezone

log = logging.getLogger("native")

BOOT_KEYS = ("boot_id", "boot", "bootid")
MONO_KEYS = ("mono_s", "mono", "monotonic_s", "t_mono", "uptime_s", "t")   # "t" is a last resort; the report counts which key was used
WALL_KEYS = ("ts", "wall_ts", "timestamp", "time", "epoch", "wall")
GENERIC_KEYS = set(BOOT_KEYS) | set(MONO_KEYS) | set(WALL_KEYS)


def finite(x) -> bool:
    return isinstance(x, (int, float)) and not isinstance(x, bool) and math.isfinite(x)


def sha256_file(path, chunk: int = 1 << 20) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        while True:
            b = f.read(chunk)
            if not b:
                break
            h.update(b)
    return h.hexdigest()


def sha256_bytes(b: bytes) -> str:
    return hashlib.sha256(b).hexdigest()


def atomic_write(path, text: str) -> None:
    path = str(path)
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=os.path.dirname(os.path.abspath(path)), prefix=".tmp-")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(text)
        os.replace(tmp, path)
    except BaseException:
        if os.path.exists(tmp):
            os.unlink(tmp)
        raise


def write_json(path, obj) -> None:
    atomic_write(path, json.dumps(obj, indent=2, sort_keys=False, default=str) + "\n")


def human_bytes(n) -> str:
    n = float(n)
    for u in ("B", "KB", "MB", "GB", "TB"):
        if n < 1024 or u == "TB":
            return f"{n:.0f} {u}" if u == "B" else f"{n:.1f} {u}"
        n /= 1024


# ---------------------------------------------------------------- tolerant reading
class ReadStats:
    """What a tolerant read saw. Nothing here is fatal: a bad line is counted and skipped."""

    def __init__(self):
        self.lines = 0
        self.records = 0
        self.blank = 0
        self.bad_json = 0
        self.non_dict = 0
        self.truncated = False
        self.error = None
        self.bad_json_lines = []   # first few line numbers only, never the content

    def as_dict(self):
        return {"lines": self.lines, "records": self.records, "blank": self.blank, "bad_json": self.bad_json,
                "non_dict": self.non_dict, "truncated": self.truncated, "error": self.error,
                "bad_json_first_lines": self.bad_json_lines}


def open_binary(path):
    """Plain or gzip, decided by the magic bytes and not by the extension."""
    with open(path, "rb") as f:
        magic = f.read(2)
    return gzip.open(path, "rb") if magic == b"\x1f\x8b" else open(path, "rb")


def iter_jsonl(path, stats: ReadStats):
    """Yield (line_number, dict). Skips blank, broken and non-object lines; a truncated gzip ends the read with stats.truncated."""
    try:
        f = open_binary(path)
    except OSError as e:
        stats.error = f"{type(e).__name__}: {e}"
        return
    with f:
        try:
            for raw in f:
                stats.lines += 1
                line = raw.strip()
                if not line:
                    stats.blank += 1
                    continue
                try:
                    obj = json.loads(line.decode("utf-8", "replace"))
                except ValueError:
                    stats.bad_json += 1
                    if len(stats.bad_json_lines) < 10:
                        stats.bad_json_lines.append(stats.lines)
                    continue
                if not isinstance(obj, dict):
                    stats.non_dict += 1
                    continue
                stats.records += 1
                yield stats.lines, obj
        except (EOFError, OSError, zlib.error) as e:   # truncated or corrupt gzip: keep what we got
            stats.truncated = True
            stats.error = f"{type(e).__name__}: {e}"


def pick(rec: dict, keys):
    for k in keys:
        if k in rec and rec[k] is not None:
            return k, rec[k]
    return None, None


def parse_wall(v):
    """Epoch seconds (float) from an ISO string, epoch seconds or epoch milliseconds. None when it is not a plausible wall time."""
    if v is None or isinstance(v, bool):
        return None
    if isinstance(v, str):
        s = v.strip()
        try:
            v = float(s)
        except ValueError:
            try:
                d = datetime.fromisoformat(s.replace("Z", "+00:00"))
            except ValueError:
                return None
            if d.tzinfo is None:
                d = d.replace(tzinfo=timezone.utc)
            v = d.timestamp()
    if not finite(v):
        return None
    if v > 1e11:    # milliseconds
        v = v / 1000.0
    return float(v) if v > 1e9 else None   # anything earlier than 2001 is a clock that was not set


def iso_utc(epoch):
    if epoch is None:
        return None
    return datetime.fromtimestamp(epoch, tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"


def times_of(rec: dict):
    """-> dict(boot_id, mono_s, wall, mono_key, wall_key). Missing pieces are None; nothing is guessed."""
    _, boot = pick(rec, BOOT_KEYS)
    mk, mono = pick(rec, MONO_KEYS)
    wk, wall = pick(rec, WALL_KEYS)
    return {"boot_id": str(boot) if boot is not None else None, "mono_s": float(mono) if finite(mono) else None,
            "wall": parse_wall(wall), "mono_key": mk if finite(mono) else None, "wall_key": wk}


# ---------------------------------------------------------------- unknown keys
def _example(v):
    if isinstance(v, bool) or v is None:
        return repr(v)
    if isinstance(v, (int, float)):
        return repr(v)
    if isinstance(v, str):
        return f"str(len={len(v)})"           # never keep text from the data in a report
    if isinstance(v, (list, tuple)):
        return f"list(len={len(v)})"
    if isinstance(v, dict):
        return "dict(keys=" + ",".join(sorted(map(str, v))[:6]) + ")"
    return type(v).__name__


class KeyLog:
    """Every key we did not expect, per record kind, with a count. Logged once when first seen."""

    def __init__(self, cap: int = 600):
        self.cap = cap
        self.items = {}
        self.overflow = 0

    def observe(self, kind: str, obj: dict, known, prefix: str = ""):
        for k, v in obj.items():
            if k in known:
                continue
            key = (kind, prefix + str(k))
            ent = self.items.get(key)
            if ent is None:
                if len(self.items) >= self.cap:
                    self.overflow += 1
                    continue
                ent = self.items[key] = {"count": 0, "value_type": type(v).__name__, "example": _example(v)}
                log.warning("unknown key in %s: %s%s (%s)", kind, prefix, k, type(v).__name__)
            ent["count"] += 1

    def note(self, kind: str, what: str, example=None):
        key = (kind, what)
        ent = self.items.get(key)
        if ent is None:
            if len(self.items) >= self.cap:
                self.overflow += 1
                return
            ent = self.items[key] = {"count": 0, "value_type": "note", "example": example}
            log.warning("unexpected in %s: %s", kind, what)
        ent["count"] += 1

    def as_list(self):
        return [{"kind": k, "key": n, **v} for (k, n), v in sorted(self.items.items())]


# ---------------------------------------------------------------- stats
def _log_tail(k, n, p, upper):
    lp, lq = math.log(p), math.log1p(-p)
    rng = range(k, n + 1) if upper else range(0, k + 1)
    terms = [math.lgamma(n + 1) - math.lgamma(i + 1) - math.lgamma(n - i + 1) + i * lp + (n - i) * lq for i in rng]
    m = max(terms)
    return m + math.log(sum(math.exp(t - m) for t in terms))


def clopper_pearson(k: int, n: int, alpha: float = 0.05):
    """Exact two-sided interval for k successes in n trials. (None, None) when n == 0."""
    if n <= 0:
        return None, None
    if not 0 <= k <= n:
        raise ValueError("k must be between 0 and n")
    tgt = math.log(alpha / 2)
    lo = 0.0
    if k > 0:
        a, b = 0.0, 1.0
        for _ in range(60):
            m = (a + b) / 2
            a, b = (m, b) if _log_tail(k, n, m, True) < tgt else (a, m)
        lo = (a + b) / 2
    hi = 1.0
    if k < n:
        a, b = 0.0, 1.0
        for _ in range(60):
            m = (a + b) / 2
            a, b = (a, m) if _log_tail(k, n, m, False) < tgt else (m, b)
        hi = (a + b) / 2
    return lo, hi


def rate_ci(k: int, n: int):
    lo, hi = clopper_pearson(k, n)
    return {"k": k, "n": n, "p": (k / n if n else None), "ci95": [lo, hi] if lo is not None else None}


# ---------------------------------------------------------------- jpeg
_SOF = {0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF}


def jpeg_size(data: bytes):
    """(width, height) from the first SOF marker, or None when it is not a JPEG we can read."""
    if len(data) < 4 or data[:2] != b"\xff\xd8":
        return None
    i, n = 2, len(data)
    while i + 4 <= n:
        if data[i] != 0xFF:
            i += 1
            continue
        while i < n and data[i] == 0xFF:
            i += 1
        if i >= n:
            return None
        m = data[i]
        i += 1
        if m in (0xD8, 0x01) or 0xD0 <= m <= 0xD7:
            continue
        if m == 0xD9 or i + 2 > n:
            return None
        seg = int.from_bytes(data[i:i + 2], "big")
        if m in _SOF:
            if i + 7 > n:
                return None
            h = int.from_bytes(data[i + 3:i + 5], "big")
            w = int.from_bytes(data[i + 5:i + 7], "big")
            return (w, h) if w and h else None
        i += seg
    return None


def safe_name(s: str, limit: int = 60) -> str:
    return re.sub(r"[^A-Za-z0-9._-]+", "_", s)[:limit] or "x"
