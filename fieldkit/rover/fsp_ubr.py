"""UBR's own recorders on the rover, found and reused (never written to, never restarted).

On UGV-001-3 (5 Dec 2026 copy) the robot already keeps:
  black box    seg-<start ms>-v.mkv: the left camera eye, 672x376, 10 fps, H.264, one-minute segments (~0.4 GB an hour)
  incident ring seg-<n>-<ms>.ndjson.gz: 30 s segments, one JSON object per line keyed by "k": odom, imu, wheels, battery
               (V, A, %, 5 Hz), obstacle (cliff and proximity), points and ring (lidar), vstatus, diag, sys, power, journal
               (~20 MB an hour); a run.json beside it; about 10 minutes deep
  link logs    events.jsonl (every alert: motion with the VLM label, person, tilt, failed orders), runs.jsonl (orders),
               status.jsonl (1 Hz: state, pose, measured speed, tilt, battery V), turns-*.jsonl
The FSP recorder copies from these instead of recording the same streams again: no ffmpeg (the robot has none), no second
camera reader, no extra ROS subscribers, almost no CPU or memory.

  python3 fsp_ubr.py discover          -> JSON of the paths found (env FSP_UBR_BLACKBOX / _RING / _LOGS override)
  python3 fsp_ubr.py ringcopy <session> -> runs until <session>/.stopping: copies each closed ring segment into ubr-ring/
  python3 fsp_ubr.py logslice <session> -> copies the link-log lines of the session window into ubr-logs/
"""
import glob, gzip, json, os, re, shutil, sys, time

E = os.environ.get
BLACKBOX_SEGMENT = re.compile(r"seg-([0-9]+)(?:-av|-v)?\.mkv")


def _find(patterns, roots):
    hits = []
    for r in roots:
        for p in patterns:
            hits += glob.glob(os.path.join(r, p), recursive=True, include_hidden=True)
    return hits


def discover():
    roots = [E("FSP_UBR_ROOT")] if E("FSP_UBR_ROOT") else sorted(set(glob.glob("/home/*/")) | {os.path.expanduser("~/")})
    deep = ["*/" * depth for depth in range(1, 6)]
    out = {}
    bb = E("FSP_UBR_BLACKBOX") or None
    if not bb:   # the folder with the most one-minute segments that is not inside an incident
        c = {}
        for p in _find([prefix + "seg-*.mkv" for prefix in deep], roots):
            if not BLACKBOX_SEGMENT.fullmatch(os.path.basename(p)) or not os.path.isfile(p):
                continue
            d = os.path.dirname(p)
            if "/incident" not in d:
                c[d] = c.get(d, 0) + 1
        bb = max(c, key=c.get) if c else None
    out["blackbox"] = bb
    ring = E("FSP_UBR_RING") or None
    if not ring:   # the live ring: seg-*.ndjson.gz beside a run.json, not a saved incident
        for p in _find([prefix + "run.json" for prefix in deep], roots):
            d = os.path.dirname(p)
            if glob.glob(os.path.join(d, "seg-*.ndjson.gz")):
                ring = d; break
    out["ring"] = ring
    logs = E("FSP_UBR_LOGS") or None
    if not logs:
        for p in _find([prefix + "events.jsonl" for prefix in deep], roots):
            d = os.path.dirname(p)
            if os.path.exists(os.path.join(d, "status.jsonl")):
                logs = d; break
    out["logs"] = logs
    return out


def bb_segments(bb, t0, t1, seg_s=60.0):
    """Black-box segments overlapping [t0, t1], by the start time in their names (ms)."""
    out = []
    for p in glob.glob(os.path.join(bb, "seg-*.mkv")):
        match = BLACKBOX_SEGMENT.fullmatch(os.path.basename(p))
        if not match or not os.path.isfile(p):
            continue
        s = int(match[1]) / 1000.0
        if s <= t1 and s + seg_s >= t0:
            out.append(p)
    return sorted(out)


def ringcopy(S):
    ring = discover()["ring"]
    if not ring:
        print("[ubr] no incident ring found: the spine falls back to the FSP bag"); return
    dst = os.path.join(S, "ubr-ring"); os.makedirs(dst, exist_ok=True)
    seen = set(os.listdir(dst)); shutil.copy2(os.path.join(ring, "run.json"), os.path.join(dst, "run.json")) if os.path.exists(os.path.join(ring, "run.json")) else None
    while not os.path.exists(os.path.join(S, ".stopping")):
        segs = sorted(glob.glob(os.path.join(ring, "seg-*.ndjson.gz")))
        for p in segs[:-1]:   # the newest is still being written
            b = os.path.basename(p)
            if b not in seen:
                try:
                    shutil.copy2(p, os.path.join(dst, b)); seen.add(b)
                except FileNotFoundError:
                    pass   # rotated away between listing and copying
        time.sleep(10)
    time.sleep(32)   # the last segment closes within 30 s
    for p in sorted(glob.glob(os.path.join(ring, "seg-*.ndjson.gz"))):
        b = os.path.basename(p)
        if b not in seen:
            shutil.copy2(p, os.path.join(dst, b))


def logslice(S):
    logs = discover()["logs"]
    if not logs:
        return
    s = json.load(open(os.path.join(S, "session.json"))); t0 = s["started_ns"] / 1e9 - 60; t1 = time.time() + 1
    dst = os.path.join(S, "ubr-logs"); os.makedirs(dst, exist_ok=True)
    for p in [os.path.join(logs, f) for f in ("events.jsonl", "runs.jsonl", "status.jsonl")] + glob.glob(os.path.join(logs, "turns-*.jsonl")):
        if not os.path.exists(p):
            continue
        with open(p, errors="ignore") as f, open(os.path.join(dst, os.path.basename(p)), "a") as o:
            for line in f:
                try:
                    ts = json.loads(line).get("ts")
                except Exception:
                    continue
                if isinstance(ts, (int, float)) and t0 <= ts <= t1:
                    o.write(line if line.endswith("\n") else line + "\n")
    for p in glob.glob(os.path.join(dst, "*")):
        if os.path.getsize(p) == 0:
            os.remove(p)


def last_battery(ring):
    """The newest battery record from the live ring: (V, A, %) or None. A positive current means charging."""
    for p in sorted(glob.glob(os.path.join(ring, "seg-*.ndjson.gz")))[-2:][::-1]:
        last = None
        try:
            with gzip.open(p, "rt") as f:
                for line in f:
                    if '"k":"battery"' in line or '"k": "battery"' in line:
                        last = line
        except (EOFError, OSError):
            pass   # the open segment: read what is there
        if last:
            try:
                d = json.loads(last); return d.get("v"), d.get("a"), d.get("pct")
            except Exception:
                pass
    return None


if __name__ == "__main__":
    c = sys.argv[1]
    if c == "discover":
        print(json.dumps(discover()))
    elif c == "ringcopy":
        ringcopy(sys.argv[2])
    elif c == "logslice":
        logslice(sys.argv[2])
