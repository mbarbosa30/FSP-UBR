"""Private per-minute telemetry inventory for a verified field session."""
import datetime
import json
import math
import os
import tempfile
from pathlib import Path
from statistics import median
from urllib.parse import quote


def finite(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)


def make(session, signals, manifest_sha, clips, root):
    start = session.get("started_ns")
    if not isinstance(start, int):
        parsed = datetime.datetime.fromisoformat(session["started"].replace("Z", "+00:00"))
        if parsed.tzinfo is None:
            raise ValueError("session start requires timezone")
        start = round(parsed.timestamp() * 1e9)
    duration = session.get("duration_s")
    if not finite(duration) or duration < 0:
        duration = None
    windows = {}
    def bucket(second):
        index = int(second // 60)
        return windows.setdefault(index, {"speed": [], "status_speed": [], "volts": [], "power": [], "mem": [], "clips": 0})
    def elapsed(t):
        return (t - start) / 1e9 if finite(t) else -1
    def in_session(t):
        return t >= 0 and (duration is None or t <= duration)
    for t, _, _, speed in signals.get("odom", []):
        s = elapsed(t)
        if in_session(s) and finite(speed):
            bucket(s)["speed"].append(abs(speed))
    for t, voltage, current, _ in signals.get("bat", []):
        s = elapsed(t)
        if in_session(s) and finite(voltage) and voltage > 0 and finite(current):
            bucket(s)["power"].append(-voltage * current)
    status = root / "ubr-logs" / "status.jsonl"
    if status.exists():
        with status.open() as f:
            for line in f:
                try:
                    record = json.loads(line)
                except ValueError:
                    continue
                if not isinstance(record, dict) or not finite(record.get("ts")) or record.get("vehicle_fresh") is False:
                    continue
                s = record["ts"] - start / 1e9
                if in_session(s):
                    if finite(record.get("measured_v_mps")):
                        bucket(s)["status_speed"].append(abs(record["measured_v_mps"]))
                    if finite(record.get("batt_v")) and record["batt_v"] > 0:
                        bucket(s)["volts"].append(record["batt_v"])
    system = root / "system.jsonl"
    if system.exists():
        with system.open() as f:
            for line in f:
                try:
                    record = json.loads(line)
                except ValueError:
                    continue
                if not isinstance(record, dict):
                    continue
                s = elapsed(record.get("t_ns"))
                if in_session(s) and finite(record.get("mem_avail_mb")):
                    bucket(s)["mem"].append(record["mem_avail_mb"])
    moments = []
    for clip in clips:
        if clip.get("kept") and finite(clip.get("t0")):
            s = clip["t0"] - start / 1e9
            if in_session(s):
                bucket(s)["clips"] += 1
                clip_id = clip.get("id")
                if isinstance(clip_id, str) and Path(clip_id).name == clip_id and clip_id not in ("", ".", ".."):
                    videos = (root / "clips" / clip_id / "video").glob("*.mkv")
                    reasons = [r["reason"] for r in clip.get("reasons", []) if isinstance(r, dict) and isinstance(r.get("reason"), str)]
                    moments.append({"start_s": round(s, 1), "reasons": reasons, "videos": [
                        "../" + quote(str(v.relative_to(root))) for v in sorted(videos) if v.is_file()]})
    def mid(values):
        return round(median(values), 3) if values else None
    rows = [{"start_s": k*60, "speed_mps": mid(v["speed"] or v["status_speed"]), "discharge_w": mid(v["power"]),
             "min_memory_mb": min(v["mem"], default=None), "speed_samples": len(v["speed"] or v["status_speed"]),
             "speed_source": "odometry" if v["speed"] else "rover status" if v["status_speed"] else None,
             "voltage_v": mid(v["volts"]), "power_samples": len(v["power"]), "clips": v["clips"]} for k,v in sorted(windows.items())]
    return {"schema": "fsp.pilot-review/1", "source_kind": "verified session", "source_manifest_sha256": manifest_sha,
            "started_ns": str(start), "duration_s": duration, "minutes": rows, "moments": moments}


def atomic_write(target, content):
    with tempfile.NamedTemporaryFile("w", dir=target.parent, delete=False) as f:
        f.write(content)
    os.replace(f.name, target)


def write(directory, report):
    template = Path(__file__).with_name("pilot_review.html").read_text()
    encoded = json.dumps(report, allow_nan=False).replace("<", r"\u003c")
    for name, content in [("pilot-review.json", encoded), ("pilot-review.html", template.replace("__REPORT__", encoded))]:
        atomic_write(directory / name, content)
