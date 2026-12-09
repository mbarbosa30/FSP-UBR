"""Walk the date folder, classify each file, hash it. Read-only."""
from __future__ import annotations

import json
import os
import re
import time

from .common import human_bytes, sha256_file, log

PATTERNS = [
    ("video", re.compile(r"^seg-(\d+)(?:-(?:av|v|open))?\.mkv$")),
    ("ring", re.compile(r"^seg-.*\.ndjson(?:\.gz)?$")),
    ("detections", re.compile(r"^detections[^/]*\.jsonl(?:\.\d+)?(?:\.gz)?$")),
    ("events", re.compile(r"^events[^/]*\.jsonl(?:\.\d+)?(?:\.gz)?$")),
    ("status", re.compile(r"^status[^/]*\.jsonl(?:\.\d+)?(?:\.gz)?$")),
    ("runs", re.compile(r"^runs[^/]*\.jsonl(?:\.\d+)?(?:\.gz)?$")),
    ("bundle", re.compile(r"^.*\.tar$")),
]
PARTIAL_SUFFIX = (".part", ".partial", ".tmp", ".crdownload")


def classify(name: str):
    for kind, rx in PATTERNS:
        if rx.match(name):
            return kind
    if name.endswith(".mkv"):
        return "video"
    return "other"


def seg_id(name: str):
    m = re.match(r"^seg-(\d+)", name)
    return m.group(1) if m else None


def scan(root: str, hash_cache_path=None, recent_s: float = 120.0, no_hash=False):
    """-> list of dicts, sorted by relative path. Hashes are cached by (size, mtime_ns) so a re-run does not re-read the videos."""
    cache = {}
    if hash_cache_path and os.path.exists(hash_cache_path):
        try:
            cache = json.load(open(hash_cache_path))
        except (OSError, ValueError):
            cache = {}
    now = time.time()
    out = []
    for d, dirs, files in os.walk(root):
        dirs[:] = sorted(x for x in dirs if not x.startswith("."))
        for f in sorted(files):
            p = os.path.join(d, f)
            rel = os.path.relpath(p, root)
            try:
                st = os.stat(p)
            except OSError:
                continue
            kind = "partial" if f.endswith(PARTIAL_SUFFIX) else classify(f)
            ent = {"path": rel, "abs": p, "kind": kind, "bytes": st.st_size, "mtime": st.st_mtime, "sha256": None, "flags": []}
            if f.startswith("."):
                ent["flags"].append("hidden file")
            if f.endswith("-open.mkv"):
                ent["flags"].append("segment name says open (may be unfinished)")
            if now - st.st_mtime < recent_s:
                ent["flags"].append(f"modified in the last {int(recent_s)} s (still being written?)")
            if st.st_size == 0:
                ent["flags"].append("empty file")
            key = f"{rel}|{st.st_size}|{st.st_mtime_ns}"
            if not no_hash:
                if key in cache:
                    ent["sha256"] = cache[key]
                else:
                    try:
                        ent["sha256"] = sha256_file(p)
                        cache[key] = ent["sha256"]
                    except OSError as e:
                        ent["flags"].append("unreadable: " + type(e).__name__)
            out.append(ent)
    if hash_cache_path and not no_hash:
        os.makedirs(os.path.dirname(os.path.abspath(hash_cache_path)), exist_ok=True)
        with open(hash_cache_path, "w") as fh:
            json.dump(cache, fh)
    out.sort(key=lambda e: e["path"])
    log.info("inventory: %d files, %s", len(out), human_bytes(sum(e["bytes"] for e in out)))
    return out


def seg_number_gaps(files, kind):
    """Missing numbers in a run of segment counters. Only meaningful when the numbers look like a small counter."""
    nums = sorted({int(seg_id(os.path.basename(f["path"]))) for f in files if f["kind"] == kind and seg_id(os.path.basename(f["path"]))})
    if len(nums) < 2 or nums[-1] > 10_000_000:   # epoch-like numbers are not a counter
        return []
    missing = []
    for a, b in zip(nums, nums[1:]):
        if b - a > 1:
            missing.append([a + 1, b - 1])
    return missing
