"""Checks and summarises a field session from a UBR rover (fsp.field-session/2, fieldkit/rover/README.md) and turns it into
training inputs. Runs on the DGX where the sessions arrive (/data/shared/field/incoming/<session>/); reads in place, copies
nothing elsewhere.

  python3 gym/field_session.py /data/shared/field/incoming/ugv-001-3-20261209-213000
  python3 gym/field_session.py --all /data/shared/field/incoming          # every session not yet processed

Writes into <session>/fsp/:
  check.json      manifest verified, files, durations, topic rates and gaps, clock state, what is missing
  nav_obs.jsonl   one row per ~15 m stretch driven: seconds, metres, discharge/charge Wh, command tracking; slip is withheld until calibrated
                  pitch and roll from the IMU, commanded vs actual speed, tags in force (surface, weather): the navigation
                  stage's ground costs, measured (FIELD)
  labels.jsonl    tagged windows (intruder walk-ins, false alarms, misses, stuck) for detection and false-alarm rates
  frames.txt      the command that extracts frames for labelling with gym/ingest_robot.py
Needs: pip install rosbags (pure Python; reads the MCAP bag with the message definitions stored in it).
"""
import argparse, glob, hashlib, json, math, os, re, sys
from collections import defaultdict
from pathlib import Path

import pilot_review


def sha256(p, bs=1 << 20):
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for b in iter(lambda: f.read(bs), b""):
            h.update(b)
    return h.hexdigest()


def verify(S):
    """Verify every declared raw artifact and reject unsafe, missing, modified or undeclared files."""
    from pathlib import Path, PurePosixPath
    root = Path(S).resolve()
    manifest_path = root / "MANIFEST.sha256"
    bad, n, listed = [], 0, set()
    if manifest_path.is_symlink():
        return 0, ["MANIFEST.sha256 must not be a symlink"]
    if not manifest_path.is_file():
        return 0, ["MANIFEST.sha256 missing"]
    for line_no, line in enumerate(manifest_path.read_text(encoding="utf-8").splitlines(), 1):
        if not line.strip():
            continue
        n += 1
        parts = line.split("  ", 1)
        if len(parts) != 2 or not re.fullmatch(r"[a-fA-F0-9]{64}", parts[0]):
            bad.append(f"manifest line {line_no}: malformed SHA-256 entry")
            continue
        digest, rel = parts
        relpath = PurePosixPath(rel)
        if relpath.is_absolute() or not rel or any(part in ("", ".", "..") for part in relpath.parts):
            bad.append(f"manifest line {line_no}: unsafe relative path {rel!r}")
            continue
        if rel in listed:
            bad.append(f"manifest line {line_no}: duplicate path {rel}")
            continue
        listed.add(rel)
        p = root.joinpath(*relpath.parts)
        try:
            resolved = p.resolve(strict=True)
            resolved.relative_to(root)
        except (OSError, ValueError, RuntimeError):
            bad.append(f"{rel}: missing or escapes session directory")
            continue
        if p.is_symlink() or not resolved.is_file():
            bad.append(f"{rel}: not a regular non-symlink file")
            continue
        if sha256(str(resolved)) != digest.lower():
            bad.append(f"{rel}: SHA-256 mismatch")
    if "session.json" not in listed:
        bad.append("session.json is not covered by the manifest")
    controls = {"MANIFEST.sha256", "CLOSED", "ARRIVED", "UPLOADED"}
    for p in root.rglob("*"):
        rel = p.relative_to(root).as_posix()
        if rel.startswith("fsp/") or any(part.startswith(".") for part in PurePosixPath(rel).parts) or rel in controls:
            continue
        if p.is_symlink():
            bad.append(f"{rel}: symlink is not allowed in raw session data")
            continue
        if not p.is_file():
            continue
        if rel not in listed:
            bad.append(f"{rel}: file is not covered by MANIFEST.sha256")
    return n, sorted(set(bad))


def require_arrived_session(S):
    """Only process a closed session whose uploader recorded successful DGX-side hash verification."""
    closed = os.path.join(S, "CLOSED")
    arrived = os.path.join(S, "ARRIVED")
    if os.path.islink(closed) or not os.path.isfile(closed):
        raise ValueError("session is not closed (regular CLOSED marker missing)")
    if os.path.islink(arrived) or not os.path.isfile(arrived):
        raise ValueError("session has not completed DGX arrival verification (regular ARRIVED marker missing)")
    try:
        ses = json.load(open(os.path.join(S, "session.json"), encoding="utf-8"))
    except Exception as e:
        raise ValueError(f"session.json is unreadable: {e}")
    if ses.get("format") != "fsp.field-session/2":
        raise ValueError(f"unsupported field session format: {ses.get('format')!r}")
    n, bad = verify(S)
    if bad:
        raise ValueError(f"session integrity verification failed ({len(bad)} issues): " + "; ".join(bad[:8]))
    return ses, n

def tags_in_force(events):
    """-> list of (t_ns, state dict) changes from surface / weather / light tags; intervals from *_start / *_end."""
    state, changes, windows, open_ = {}, [], [], {}
    for e in events:
        tag, arg, t = e.get("tag"), e.get("arg"), e.get("t_ns")
        if tag in ("surface", "weather", "light"):
            state = {**state, tag: arg}; changes.append((t, dict(state)))
        elif tag.endswith("_start"):
            open_[tag[:-6]] = (t, arg)
        elif tag.endswith("_end") and tag[:-4] in open_:
            t0, a0 = open_.pop(tag[:-4]); windows.append({"kind": tag[:-4], "t0_ns": t0, "t1_ns": t, "arg": a0})
        elif tag in ("false_alarm", "missed", "stuck", "freed", "sync"):
            windows.append({"kind": tag, "t0_ns": t, "t1_ns": t, "arg": arg})
    return changes, windows


def state_at(changes, t):
    s = {}
    for tc, st in changes:
        if tc <= t:
            s = st
    return s


def read_bag(S):
    try:
        from rosbags.highlevel import AnyReader
    except ImportError:
        print("[field] pip install rosbags  (needed to read the bag)"); return None
    from pathlib import Path
    bag = Path(S) / ("spine" if (Path(S) / "spine").exists() else "bag")   # format 2: the continuous spine; format 1 / full: bag
    if not bag.exists():
        return None
    out = defaultdict(list); rates = {}
    with AnyReader([bag]) as r:
        for c in r.connections:
            rates.setdefault(c.topic, {"type": c.msgtype, "n": 0, "t0": None, "t1": None, "max_gap_s": 0.0, "_last": None})
        want = [c for c in r.connections if c.msgtype in ("nav_msgs/msg/Odometry", "sensor_msgs/msg/Imu", "sensor_msgs/msg/BatteryState", "sensor_msgs/msg/JointState",
                                                         "geometry_msgs/msg/Twist", "geometry_msgs/msg/TwistStamped")]
        for c, t, raw in r.messages():
            R = rates[c.topic]; R["n"] += 1; R["t0"] = R["t0"] or t; R["t1"] = t
            if R["_last"] is not None:
                R["max_gap_s"] = max(R["max_gap_s"], (t - R["_last"]) / 1e9)
            R["_last"] = t
            if c not in want:
                continue
            m = r.deserialize(raw, c.msgtype)
            if c.msgtype == "nav_msgs/msg/Odometry":
                p, v = m.pose.pose.position, m.twist.twist.linear; out["odom"].append((t, p.x, p.y, v.x))
            elif c.msgtype == "sensor_msgs/msg/Imu":
                q = m.orientation; out["imu"].append((t, q.x, q.y, q.z, q.w, m.linear_acceleration.z))
            elif c.msgtype == "sensor_msgs/msg/BatteryState":
                if math.isfinite(m.voltage) and m.voltage > 0 and math.isfinite(m.current):
                    out["bat"].append((t, float(m.voltage), float(m.current), float(m.percentage)))
            elif c.msgtype == "sensor_msgs/msg/JointState" and len(m.velocity):
                out["wheels"].append((t, [float(x) for x in m.velocity]))
            elif "Twist" in c.msgtype:
                tw = m.twist if c.msgtype.endswith("Stamped") else m; out["cmd"].append((t, float(tw.linear.x)))
    for R in rates.values():
        R["hz"] = round(R["n"] / max(1e-9, (R["t1"] - R["t0"]) / 1e9), 2) if R["t0"] and R["t1"] and R["t1"] > R["t0"] else None; R.pop("_last", None)
        R["max_gap_s"] = round(R["max_gap_s"], 2)
    return out, rates


def read_ubr_ring(S):
    """UBR's incident-ring segments copied into the session (ubr-ring/*.ndjson.gz): odometry, battery, IMU, as read_bag returns them."""
    import gzip
    out = defaultdict(list); n = 0
    for p in sorted(glob.glob(os.path.join(S, "ubr-ring", "seg-*.ndjson.gz"))):
        try:
            with gzip.open(p, "rt") as f:
                for line in f:
                    try:
                        d = json.loads(line)
                    except Exception:
                        continue
                    if not isinstance(d, dict) or not pilot_review.finite(d.get("t")):
                        continue
                    k, t = d.get("k"), int(d["t"] * 1e9); n += 1
                    if k == "odom" and pilot_review.finite(d.get("x")) and pilot_review.finite(d.get("y")):
                        out["odom"].append((t, d["x"], d["y"], d.get("v")))
                    elif k == "battery":
                        if pilot_review.finite(d.get("v")) and d["v"] > 0 and pilot_review.finite(d.get("a")):
                            out["bat"].append((t, d["v"], d["a"], d.get("pct")))
                    elif k == "imu":   # roll and pitch in radians: as a quaternion for pitch_roll()
                        r_, p_, y_ = d.get("roll", 0), d.get("pitch", 0), d.get("yaw", 0)
                        cr, sr, cp, sp, cy, sy = math.cos(r_ / 2), math.sin(r_ / 2), math.cos(p_ / 2), math.sin(p_ / 2), math.cos(y_ / 2), math.sin(y_ / 2)
                        out["imu"].append((t, sr * cp * cy - cr * sp * sy, cr * sp * cy + sr * cp * sy, cr * cp * sy - sr * sp * cy, cr * cp * cy + sr * sp * sy, d.get("az", 9.81)))
        except (EOFError, OSError):
            continue
    return (out, {"ubr-ring": {"records": n}}) if n else None


def pitch_roll(q):
    x, y, z, w = q
    return math.degrees(math.asin(max(-1, min(1, 2 * (w * y - z * x))))), math.degrees(math.atan2(2 * (w * x + y * z), 1 - 2 * (x * x + y * y)))


def stretches(d, changes, wheel_radius=None, seg_m=15.0):
    """Cuts the drive into ~15 m stretches: time, metres, Wh, mean |pitch|, slip, speed."""
    od = d.get("odom") or []
    if len(od) < 2:
        return []
    bat = d.get("bat") or []; imu = d.get("imu") or []; cmd = d.get("cmd") or []
    def mean_in(seq, t0, t1, f):
        xs = [f(x) for x in seq if t0 <= x[0] <= t1]; return sum(xs) / len(xs) if xs else None
    rows, i0, acc = [], 0, 0.0
    for i in range(1, len(od)):
        acc += math.hypot(od[i][1] - od[i - 1][1], od[i][2] - od[i - 1][2])
        if acc >= seg_m:
            t0, t1 = od[i0][0], od[i][0]; dt = (t1 - t0) / 1e9
            P = [x for x in bat if t0 <= x[0] <= t1]
            wh_discharge = sum(max(0.0, -(a[1] * a[2])) * (b[0] - a[0]) / 3.6e12 for a, b in zip(P, P[1:])) if len(P) > 1 else None
            wh_charge = sum(max(0.0, a[1] * a[2]) * (b[0] - a[0]) / 3.6e12 for a, b in zip(P, P[1:])) if len(P) > 1 else None
            pr = [pitch_roll(x[1:5]) for x in imu if t0 <= x[0] <= t1]
            v_cmd = mean_in(cmd, t0, t1, lambda x: abs(x[1])); v_act = acc / dt if dt > 0 else None
            rows.append({"t0_ns": t0, "t1_ns": t1, "s": round(dt, 2), "m": round(acc, 2),
                         "wh": round(wh_discharge, 4) if wh_discharge is not None else None,
                         "wh_discharge": round(wh_discharge, 4) if wh_discharge is not None else None,
                         "wh_charge": round(wh_charge, 4) if wh_charge is not None else None,
                         "energy_current_convention": "positive=charging; negative=discharging",
                         "pitch_abs_deg": round(sum(abs(p) for p, _ in pr) / len(pr), 2) if pr else None, "roll_abs_deg": round(sum(abs(r) for _, r in pr) / len(pr), 2) if pr else None,
                         "v_cmd": round(v_cmd, 3) if v_cmd is not None else None, "v_act": round(v_act, 3) if v_act is not None else None,
                         "command_tracking_error_mps": round(v_cmd - v_act, 3) if v_cmd is not None and v_act is not None else None,
                         "slip": None, "slip_status": "not measured: calibrated wheel radius, wheel mapping and turn-aware odometry are required",
                         **{"tag_" + k: v for k, v in state_at(changes, t0).items()}, "label": "FIELD"})
            i0, acc = i, 0.0
    return rows


def process(S, force=False):
    # Integrity and verified-arrival checks happen before decoding, labels, replay or hub posting.
    ses, n = require_arrived_session(S)
    out = os.path.join(S, "fsp"); os.makedirs(out, exist_ok=True)
    manifest_sha = sha256(os.path.join(S, "MANIFEST.sha256"))
    check_path = Path(out, "check.json")
    if check_path.exists() and not force and Path(out, "pilot-review.html").is_file() and Path(out, "pilot-review.json").is_file():
        previous = json.loads(check_path.read_text())
        if previous.get("pilot_review_schema") == "fsp.pilot-review/1" and previous.get("source_manifest_sha256") == manifest_sha:
            return
    events = [json.loads(l) for l in open(os.path.join(S, "events.jsonl"))] if os.path.exists(os.path.join(S, "events.jsonl")) else []
    changes, windows = tags_in_force(events)
    got = read_bag(S) if glob.glob(os.path.join(S, "spine", "*.mcap")) + glob.glob(os.path.join(S, "bag", "*.mcap")) else None
    got = got or read_ubr_ring(S); d, rates = got if got else ({}, {})
    if not os.path.exists(os.path.join(S, "events.jsonl")) and os.path.exists(os.path.join(S, "ubr-logs", "events.jsonl")):
        pass
    nav = stretches(d, changes)
    with open(os.path.join(out, "nav_obs.jsonl"), "w") as f:
        for r in nav:
            f.write(json.dumps(r) + "\n")
    with open(os.path.join(out, "labels.jsonl"), "w") as f:
        for w in windows:
            f.write(json.dumps(w) + "\n")
    km = sum(r["m"] for r in nav) / 1000
    clips = [json.loads(l) for l in open(os.path.join(S, "clips.jsonl"))] if os.path.exists(os.path.join(S, "clips.jsonl")) else []
    with open(os.path.join(out, "labels.jsonl"), "a") as f:   # every kept clip is a window to label, with why it was kept
        for c in clips:
            if c.get("kept") and c.get("id"):
                f.write(json.dumps({"kind": "clip", "clip": c["id"], "t0_ns": int(c["t0"] * 1e9), "t1_ns": int(c["t1"] * 1e9), "prio": c["prio"], "reasons": [r["reason"] for r in c["reasons"]]}) + "\n")
    missing = [k for k, ok in {"odometry": bool(d.get("odom")), "imu": bool(d.get("imu")), "battery": bool(d.get("bat")), "commanded speed": bool(d.get("cmd")),
                               "video": bool(glob.glob(S + "/video/*.mkv") + glob.glob(S + "/clips/*/video/*.mkv")), "audio": bool(glob.glob(S + "/audio/*.wav") + glob.glob(S + "/clips/*/audio/*.wav")) or not (ses.get("streams") or {}).get("audio"), "sync tag": any(w["kind"] == "sync" for w in windows)}.items() if not ok]
    check = {"session": os.path.basename(S), "format": ses.get("format"), "robot": ses.get("robot"), "site": ses.get("site"), "started": ses.get("started"), "duration_h": round((ses.get("duration_s") or 0) / 3600, 2),
             "manifest": {"files": n, "bad": []}, "arrival_verified": True,
              "source_manifest_sha256": sha256(os.path.join(S, "MANIFEST.sha256")),
              "clock_sync": {"robot_clocks": ses.get("clocks"), "video_timestamp_basis": ((ses.get("streams") or {}).get("video") or {}).get("timestamps"),
                             "cross_sensor_alignment": "not certified by session arrival; use explicit sync-clap calibration before frame-level claims"},
              "topics": rates, "km": round(km, 3), "stretches": len(nav), "windows": len(windows),
             "walk_ins": sum(1 for w in windows if w["kind"] == "intruder"), "false_alarm_tags": sum(1 for w in windows if w["kind"] == "false_alarm"),
             "clips": {"moments": len(clips), "kept": sum(1 for c in clips if c.get("kept")), "by_reason": {r: sum(1 for c in clips if c["reasons"][0]["reason"] == r) for r in sorted({c["reasons"][0]["reason"] for c in clips})},
                       "random_kept": sum(1 for c in clips if c.get("kept") and c["reasons"][0]["reason"] == "random")},
             "missing": missing, "clocks": ses.get("clocks"), "label": "FIELD", "confidential": True}
    report = pilot_review.make(ses, d, manifest_sha, clips, Path(S))
    pilot_review.write(Path(out), report)
    check["pilot_review_schema"] = report["schema"]
    open(os.path.join(out, "frames.txt"), "w").write(f"python3 gym/ingest_robot.py {S}/clips {S}/video --session {os.path.basename(S)} --fps 1   # frames for labelling\n")
    pkg = os.path.join(os.environ.get("DEPLOY_OUT", "/data/shared/field/models"), "current")
    if not glob.glob(os.path.join(S, "shadow", "logs", "*.jsonl")) and os.path.exists(os.path.join(pkg, "model.onnx")):
        try:   # no shadow ran on the rover: run it here over the uploaded camera clips
            sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); import shadow_replay; shadow_replay.main(S, pkg)
        except Exception as e:
            print(f"[field] shadow replay skipped: {e}")
    try:   # where ours, the robot's own alerts and the operator's tags disagree, and where the simulator's ground was wrong
        sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); import divergence; check["divergence"] = {k: v for k, v in divergence.main(S)["perception"].items() if k not in ("walk_in_rows", "disagreements")}
    except Exception as e:
        print(f"[field] divergence skipped: {e}")
    pilot_review.atomic_write(check_path, json.dumps(check, indent=1))
    print(f"[field] {check['session']}: {check['duration_h']} h, {check['km']} km in {len(nav)} stretches, {check['walk_ins']} walk-ins, manifest verified ({n} files)"
          + (f"; missing: {', '.join(missing)}" if missing else ""))


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0]); ap.add_argument("path"); ap.add_argument("--all", action="store_true"); ap.add_argument("--force", action="store_true")
    ap.add_argument("--post", action="store_true", help="post counts for the status page (private FIELD runs)")
    a = ap.parse_args()
    sessions = (sorted(p for p in glob.glob(os.path.join(a.path, "*"))
                        if os.path.isfile(os.path.join(p, "CLOSED")) and os.path.isfile(os.path.join(p, "ARRIVED")))
                if a.all else [a.path])
    failed_sessions = set()
    for S in sessions:
        try:
            process(S, a.force)
        except Exception as e:
            failed_sessions.add(os.path.abspath(S))
            print(f"[field] {os.path.basename(S)} rejected: {e}")
    if a.post:
        incoming = a.path if a.all else os.path.dirname(os.path.abspath(a.path))
        post_all(incoming, failed_sessions=failed_sessions)
    if failed_sessions:
        raise SystemExit(2)



# ---------------------------------------------------------------- the status page: counts only, posted private (FIELD)
def _hub():
    try:
        sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "runner")); import hj
        return hj.Hub() if os.environ.get("HJ_URL") and os.environ.get("HJ_RUNNER_TOKEN") else None
    except Exception:
        return None


def _upsert(h, rid, name, kind, summary):
    import hj
    try:
        h.start_run(name, kind=kind, run_id=rid, visibility="private", config={"label": "FIELD", "source": "field"}, track=False)
    except Exception:
        pass   # already there: only the summary changes
    hj.Run(h, rid).finish("running" if kind == "rover_status" else "done", summary)


def _publish_v2_session(h, S, check):
    """Publish a private, provenance-linked FIELD world snapshot and clock assessment.

    This is deliberately an aggregate, not a sensor upload. Arrival is not clock
    calibration; operator tags are not independently verified ground truth.
    """
    import datetime
    import hashlib

    manifest_sha = str(check.get("source_manifest_sha256") or "")
    if not re.fullmatch(r"[a-fA-F0-9]{64}", manifest_sha):
        print(f"[field] {os.path.basename(S)}: no valid source manifest hash; v2 publish skipped")
        return
    session_name = os.path.basename(os.path.realpath(S))
    session_digest = hashlib.sha256(session_name.encode()).hexdigest()[:20]
    session_id = "field-" + session_digest
    site_code = str(check.get("site") or "unknown")
    site_ref = hashlib.sha256(("fsp-site:" + site_code).encode()).hexdigest()[:32]
    arrived_at = datetime.datetime.fromtimestamp(
        os.stat(os.path.join(S, "ARRIVED")).st_mtime, datetime.timezone.utc
    ).isoformat(timespec="milliseconds").replace("+00:00", "Z")
    event_at = None
    try:
        started = str(check.get("started") or "")
        parsed = datetime.datetime.fromisoformat(started.replace("Z", "+00:00"))
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=datetime.timezone.utc)
        event_at = parsed.astimezone(datetime.timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
    except (TypeError, ValueError):
        pass

    clips = check.get("clips") or {}
    topics = check.get("topics") or {}
    state = {
        "kind": "field_session_summary",
        "duration_h": check.get("duration_h"),
        "distance_km": check.get("km"),
        "navigation_stretches": int(check.get("stretches") or 0),
        "operator_walk_in_tags": int(check.get("walk_ins") or 0),
        "false_alarm_tags": int(check.get("false_alarm_tags") or 0),
        "label_windows": int(check.get("windows") or 0),
        "clip_moments": int(clips.get("moments") or 0),
        "clips_kept": int(clips.get("kept") or 0),
        "topic_count": len(topics),
        "manifest_files": int((check.get("manifest") or {}).get("files") or 0),
        "manifest_verified": not bool((check.get("manifest") or {}).get("bad")),
        "missing_streams": list(check.get("missing") or [])[:24],
    }
    source_refs = ["session_" + session_digest, "manifest_" + manifest_sha[:24]]
    snapshot = {
        "schema": "fsp.world-state/0.1",
        "snapshot_id": "ws-" + session_digest,
        "site_ref": site_ref,
        "session_id": session_id,
        "observed_at": arrived_at,
        "event_time": event_at,
        "evidence_class": "FIELD",
        "time_alignment": {"status": "unknown", "clock_domain": "mixed-field-session"},
        "frame_id": "session_aggregate",
        "state": state,
        "uncertainty": {
            "clock_alignment": "unknown",
            "spatial_frame_alignment": "not_certified",
            "labels": "operator tags; not independently verified ground truth",
            "missing_streams": state["missing_streams"],
        },
        "provenance": {
            "source_refs": source_refs,
            "method": "verified fsp.field-session/2 aggregate",
            "processor": "gym/field_session.py",
            "source_manifest_sha256": manifest_sha,
        },
        "source_hash": manifest_sha,
        "visibility": "private",
    }
    try:
        h.publish_world_snapshot(snapshot)
    except Exception as e:
        print(f"[field] {session_name}: v2 world publish failed: {e}")

    sync_count = 0
    events_path = os.path.join(S, "events.jsonl")
    if os.path.isfile(events_path):
        with open(events_path, encoding="utf-8") as f:
            for line in f:
                try:
                    sync_count += json.loads(line).get("tag") == "sync"
                except (ValueError, TypeError):
                    continue
    calibration = {
        "schema": "fsp.clock-calibration/0.1",
        "id": "cal-" + session_digest,
        "session_id": session_id,
        "stream_id": "mixed_sensor_streams",
        "clock_domain": "mixed-field-session",
        "method": "sync-clap marker audit; offset fit pending",
        "version": "0.1",
        "status": "candidate" if sync_count >= 2 else "uncalibrated",
        "evidence_class": "FIELD",
        "evidence": {
            "sync_marker_count": int(sync_count),
            "video_timestamp_basis": ((check.get("clock_sync") or {}).get("video_timestamp_basis")),
            "source_manifest_sha256": manifest_sha,
            "arrival_verified": True,
            "calibration_note": "No fitted offset or uncertainty is asserted; this record is not calibrated.",
        },
    }
    try:
        h.publish_clock_calibration(calibration)
    except Exception as e:
        print(f"[field] {session_name}: v2 clock assessment publish failed: {e}")


def post_all(incoming, *, failed_sessions=()):
    h = _hub()
    if not h:
        print("[field] HJ_URL / HJ_RUNNER_TOKEN not set: nothing posted"); return
    import hashlib
    for S in sorted(p for p in glob.glob(os.path.join(incoming, "*")) if os.path.exists(os.path.join(p, "fsp", "check.json"))):
        if os.path.abspath(S) in failed_sessions:
            continue
        try:
            require_arrived_session(S)  # re-check source bytes before publishing even aggregate FIELD status
            c = json.loads(Path(S, "fsp", "check.json").read_text())
            if not isinstance(c, dict):
                raise ValueError("check.json must contain a session report")
        except Exception as e:
            print(f"[field] refusing to post {os.path.basename(S)}: {e}")
            continue
        n = os.path.basename(S)
        size = lambda pat: sum(os.path.getsize(p) for p in glob.glob(os.path.join(S, pat), recursive=True) if os.path.isfile(p))
        streams = {"ring": size("ubr-ring/*"), "spine": size("spine/*"), "video": size("clips/*/video/*") + size("video/*"), "heavy": size("clips/*/heavy/*"),
                   "audio": size("clips/*/audio/*") + size("audio/*"), "logs": size("ubr-logs/*") + size("*.jsonl"), "shadow": size("shadow/**/*")}
        _upsert(h, "run-fs-" + hashlib.sha1(n.encode()).hexdigest()[:8], f"field session {c.get('robot')} {str(c.get('started'))[:16]}", "field_session",
                {"kind": "field_session", "label": "FIELD", "robot": c.get("robot"), "site": c.get("site"), "started": c.get("started"), "hours": c.get("duration_h"),
                 "km": c.get("km"), "stretches": c.get("stretches"), "walk_ins": c.get("walk_ins"), "clips": c.get("clips"), "missing": c.get("missing"),
                 "manifest_ok": not (c.get("manifest") or {}).get("bad"), "streams_bytes": streams, "divergence": c.get("divergence")})
        _publish_v2_session(h, S, c)
    st = os.path.join(os.path.dirname(incoming.rstrip("/")), "status")
    for p in glob.glob(os.path.join(st, "*.json")):
        try:
            r = json.load(open(p))
        except Exception:
            continue
        rb = r.get("robot") or os.path.basename(p)[:-5]
        _upsert(h, "run-rover-" + hashlib.sha1(rb.encode()).hexdigest()[:8], f"rover {rb}", "rover_status", {"kind": "rover_status", "label": "FIELD", **r})
    print("[field] status posted")


if __name__ == "__main__":
    main()
