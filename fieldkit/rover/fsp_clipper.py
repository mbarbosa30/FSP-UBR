"""The clipper: keeps the heavy streams (camera, lidar/radar point clouds, microphones) as a short ring of 10-second segments
in RAM, and saves to disk only the moments worth learning from. Runs beside the continuous "spine" bag (motion, energy,
state, tf, health: small, always recorded at full rate).

A moment becomes a clip [t - pre, t + post] with a reason and a priority:
  1.00 tag            an operator tag (fsp-tag): walk-ins, misses, false alarms, stucks are the scarcest labels
  0.95 uncertain      a detection whose score sits in the uncertain band (FSP_UNCERTAIN, default 0.25 to 0.60)
  0.90 robot_event    the robot's own alert or event (gcslink events.jsonl, or FSP_EVENTS_TOPIC)
  0.80 detection      any detection on FSP_DETECTIONS_TOPIC (vision_msgs/Detection2DArray), at most one clip per 20 s
  0.80 stall          commanded to move, not moving, for 2 s (stuck, wheel slip, an obstacle the map lacks)
  0.70 jolt / tilt    vertical acceleration spike, or pitch or roll beyond 15 degrees (rough ground, kerbs, holes)
  0.60 sound          a sound well above the running noise floor (only with microphones)
  0.50 comms          the upload host stops answering (the link drops: where and why)
  0.40 battery        a fast voltage sag, or crossing 30 % and 15 %
  0.30 random         one unconditioned clip every FSP_RANDOM_MIN minutes (jittered): the base rate, so later statistics
                      are not biased toward what the triggers chose
A disk budget (FSP_CLIP_GB_PER_H) is spent by priority: when the hour's budget is used up, only clips above a rising bar
are kept. With no ROS Python (rclpy) the clipper still works from tags, robot events, sound and the random sampler.
"""
import argparse, glob, json, math, os, random, shutil, signal, subprocess, sys, threading, time

PRIO = {"tag": 1.0, "uncertain": 0.95, "robot_event": 0.9, "detection": 0.8, "stall": 0.8, "jolt": 0.7, "tilt": 0.7, "sound": 0.6, "comms": 0.5, "battery": 0.4, "random": 0.3}
E = os.environ.get
SEG = float(E("FSP_RING_SEG_S", "10")); RING = float(E("FSP_RING_S", "90")); PRE = float(E("FSP_CLIP_PRE_S", "20")); POST = float(E("FSP_CLIP_POST_S", "10"))
BUDGET = float(E("FSP_CLIP_GB_PER_H", "1.5")) * 1e9; RAND_MIN = float(E("FSP_RANDOM_MIN", "10"))
UNC = [float(x) for x in E("FSP_UNCERTAIN", "0.25,0.60").split(",")]


def now():
    return time.time()


class Clipper:
    def __init__(self, S, ring, blackbox=None):
        self.S, self.ring, self.bb = S, ring, blackbox or None; self.clips = os.path.join(S, "clips"); os.makedirs(self.clips, exist_ok=True)
        self.pending = []; self.lock = threading.Lock(); self.last = {}; self.spent = []   # (t, bytes) of the last hour
        self.index = open(os.path.join(S, "clips.jsonl"), "a"); self.stop = False; self.state = {}

    # -------- triggers
    def fire(self, reason, detail=None, t=None, cool=20.0):
        t = t or now()
        if t - self.last.get(reason, 0) < cool:   # one clip per reason per cool-down
            return
        self.last[reason] = t; p = PRIO.get(reason, 0.5)
        with self.lock:
            for w in self.pending:   # merge into an open window: the clip keeps every reason, the highest priority
                if w["t0"] <= t <= w["t1"] + PRE:
                    w["t1"] = max(w["t1"], t + POST); w["reasons"].append({"reason": reason, "t": t, "detail": detail}); w["prio"] = max(w["prio"], p); return
            self.pending.append({"t0": t - PRE, "t1": t + POST, "prio": p, "reasons": [{"reason": reason, "t": t, "detail": detail}]})

    # -------- budget: the hour's bytes, spent by priority
    def admit(self, prio, size):
        h = now() - 3600; self.spent = [x for x in self.spent if x[0] > h]; used = sum(b for _, b in self.spent)
        bar = min(0.99, used / BUDGET) if BUDGET > 0 else 0   # an empty budget keeps everything; a full one keeps only tags
        return prio >= bar or prio >= 1.0

    # -------- ring: segments of every heavy stream, newest last
    def segments(self, t0, t1):
        out = []
        for p in glob.glob(os.path.join(self.ring, "*", "*")):
            if p.endswith((".tmp", ".yaml")) or os.path.basename(p).startswith("."):
                continue
            try:
                end = os.path.getmtime(p)
            except FileNotFoundError:
                continue
            if end >= t0 and end - SEG - 2 <= t1:
                out.append(p)
        return out

    def promote(self):
        with self.lock:
            wait = SEG + 1 + (62 if self.bb else 0)   # a black-box segment closes a minute after it starts
            ready = [w for w in self.pending if now() > w["t1"] + wait]; self.pending = [w for w in self.pending if w not in ready]
        for w in ready:
            segs = [p for p in self.segments(w["t0"], w["t1"]) if now() - os.path.getmtime(p) > 1.0]   # closed segments only
            if self.bb:
                import fsp_ubr
                segs += [p for p in fsp_ubr.bb_segments(self.bb, w["t0"], w["t1"]) if now() - os.path.getmtime(p) > 2.0]
            size = sum(os.path.getsize(p) for p in segs)
            keep = self.admit(w["prio"], size)
            rec = {"t0": round(w["t0"], 3), "t1": round(w["t1"], 3), "prio": w["prio"], "reasons": w["reasons"], "bytes": size if keep else 0, "kept": keep}
            if keep and segs:
                cid = time.strftime("%Y%m%dT%H%M%SZ", time.gmtime(w["t0"] + PRE)) + "-" + w["reasons"][0]["reason"]; d = os.path.join(self.clips, cid); rec["id"] = cid
                for p in segs:
                    kind = "video" if (self.bb and p.startswith(self.bb)) else os.path.basename(os.path.dirname(p)); os.makedirs(os.path.join(d, kind), exist_ok=True)
                    shutil.copy2(p, os.path.join(d, kind, os.path.basename(p)))
                meta = os.path.join(self.ring, "heavy", "metadata.yaml")
                if os.path.exists(meta) and os.path.isdir(os.path.join(d, "heavy")):
                    shutil.copy2(meta, os.path.join(d, "heavy", "metadata.yaml"))
                json.dump(rec, open(os.path.join(d, "clip.json"), "w"), indent=1); self.spent.append((now(), size))
            self.index.write(json.dumps(rec) + "\n"); self.index.flush()   # dropped moments are logged too: what was not kept is known

    def trim(self):
        keep_from = now() - RING
        with self.lock:
            if self.pending:
                keep_from = min(keep_from, min(w["t0"] for w in self.pending) - SEG)
        for p in glob.glob(os.path.join(self.ring, "*", "*")):
            if p.endswith(".yaml"):
                continue
            try:
                if os.path.getmtime(p) < keep_from:
                    os.remove(p)
            except FileNotFoundError:
                pass

    # -------- sources that need no ROS
    def tail(self, path, handle):
        pos = os.path.getsize(path) if os.path.exists(path) else 0
        while not self.stop:
            if os.path.exists(path) and os.path.getsize(path) > pos:
                with open(path) as f:
                    f.seek(pos); data = f.read(); pos = f.tell()
                for line in data.splitlines():
                    try:
                        handle(json.loads(line))
                    except Exception:
                        pass
            time.sleep(0.5)

    def on_tag(self, e):
        if e.get("tag") not in ("session_start", "session_stop"):
            self.fire("tag", {"tag": e.get("tag"), "arg": e.get("arg")}, cool=0)

    def on_robot_event(self, e):
        a = e.get("alert") if isinstance(e.get("alert"), dict) else None
        if a is not None:
            if a.get("level") == "clear" or a.get("alert") == "link":
                return
            self.fire("robot_event", {"alert": a.get("alert"), "label": a.get("label"), "level": a.get("level"), "area_pct": a.get("area_pct")}, t=e.get("ts"), cool=5); return
        sc = next((e[k] for k in ("score", "confidence", "conf", "p") if isinstance(e.get(k), (int, float))), None)
        if sc is not None and UNC[0] <= sc <= UNC[1]:
            self.fire("uncertain", {"source": "robot_event", "score": sc, "event": {k: e[k] for k in list(e)[:8]}}, cool=5)
        else:
            self.fire("robot_event", {k: e[k] for k in list(e)[:8]}, cool=5)

    def shadow(self):
        """Our detector's log (fsp-shadow): moments it is unsure about, and what it finds, become clips."""
        d = os.path.join(self.S, "shadow", "logs"); f = None; path = None
        while not self.stop:
            files = sorted(glob.glob(os.path.join(d, "*.jsonl")))
            if files and files[-1] != path:
                path = files[-1]; f = open(path); 
            line = f.readline() if f else ""
            if not line:
                time.sleep(0.5); continue
            try:
                rec = json.loads(line)
            except Exception:
                continue
            for x in rec.get("own") or []:
                s, lab = x.get("score", 0), x.get("label")
                if UNC[0] <= s <= UNC[1]:
                    self.fire("uncertain", {"source": "shadow", "class": lab, "score": s}, t=rec.get("t"), cool=8)
                elif s > UNC[1] and lab in ("person", "vehicle", "animal", "anomaly", "fence_damage"):
                    self.fire("detection", {"source": "shadow", "class": lab, "score": s}, t=rec.get("t"), cool=20)

    def ubr_status(self, logs, ring, power_file):
        """UBR's 1 Hz status: tilt, and stalls (moving or turning, but not moving); the ring's battery current says charging."""
        path = os.path.join(logs, "status.jsonl"); pos = os.path.getsize(path) if os.path.exists(path) else 0; stall = None; last_pw = 0
        import fsp_ubr
        while not self.stop:
            if os.path.exists(path) and os.path.getsize(path) < pos:
                pos = 0   # rotated
            if os.path.exists(path) and os.path.getsize(path) > pos:
                with open(path) as f:
                    f.seek(pos); data = f.read(); pos = f.tell()
                for line in data.splitlines():
                    try:
                        d = json.loads(line)
                    except Exception:
                        continue
                    t = d.get("ts") or now()
                    if (d.get("tilt_deg") or 0) > 15:
                        self.fire("tilt", {"tilt_deg": d.get("tilt_deg"), "pitch": d.get("pitch_deg"), "roll": d.get("roll_deg")}, t=t, cool=30)
                    if d.get("state") in ("moving", "turning") and abs(d.get("measured_v_mps") or 0) < 0.02 and abs(d.get("measured_w_rad_s") or 0) < 0.05:
                        stall = stall or t
                        if t - stall > 3:
                            self.fire("stall", {"state": d.get("state"), "v": d.get("measured_v_mps")}, t=t, cool=30)
                    else:
                        stall = None
            if ring and now() - last_pw > 15:
                last_pw = now(); b = fsp_ubr.last_battery(ring)
                if b and power_file:
                    v, a, pct = b
                    try:
                        open(power_file, "w").write(json.dumps({"t": now(), "charging": (a or 0) > 0.2, "pct": pct, "v": v, "a": a, "source": "ubr ring"}))
                    except Exception:
                        pass
            time.sleep(1)

    def random_sampler(self):
        nxt = now() + random.uniform(0.2, 1.0) * RAND_MIN * 60
        while not self.stop:
            if now() >= nxt:
                self.fire("random", None, cool=0); nxt = now() + random.uniform(0.5, 1.5) * RAND_MIN * 60
            time.sleep(1)

    def sound(self):
        """Onsets in the microphone ring: RMS of each closed segment against a running noise floor (median of the last 30)."""
        import wave, array
        seen, hist = set(), []
        while not self.stop:
            for p in sorted(glob.glob(os.path.join(self.ring, "audio", "*.wav")))[:-1]:
                if p in seen:
                    continue
                seen.add(p)
                try:
                    w = wave.open(p); ch = w.getnchannels(); x = array.array("h", w.readframes(w.getnframes())); w.close()
                    blk = 1600 * ch; rms = [math.sqrt(sum(v * v for v in x[i:i + blk:ch]) / max(1, len(x[i:i + blk:ch]))) for i in range(0, len(x), blk)]
                    if not rms:
                        continue
                    floor = sorted(hist)[len(hist) // 2] if len(hist) >= 5 else None; peak = max(rms); hist = (hist + [sorted(rms)[len(rms) // 2]])[-30:]
                    if floor and peak > 6 * floor and peak > 300:
                        self.fire("sound", {"peak_rms": round(peak), "floor_rms": round(floor)}, t=os.path.getmtime(p) - SEG + rms.index(peak) * 0.1)
                except Exception:
                    pass
            time.sleep(2)

    def comms(self, host):
        up = True
        while not self.stop:
            import socket
            try:
                socket.create_connection((host, int(E("FSP_UPLOAD_PORT", "22"))), 3).close(); ok = True
            except Exception:
                ok = False
            if up and not ok:
                self.fire("comms", {"host": host, "lost": True})
            up = ok; time.sleep(15)

    def loop(self):
        while not self.stop:
            self.promote(); self.trim(); time.sleep(1)


def ros_triggers(C, power_file):
    """Motion, tilt, battery and detection triggers from ROS 2 (rclpy). Subscribes only."""
    try:
        import rclpy
        from rclpy.node import Node
        from rclpy.qos import qos_profile_sensor_data
    except ImportError:
        print("[clipper] rclpy not available: no motion, tilt, battery or detection triggers"); return
    from nav_msgs.msg import Odometry
    from sensor_msgs.msg import Imu, BatteryState
    from geometry_msgs.msg import Twist, TwistStamped
    rclpy.init(); n = Node("fsp_clipper"); st = {"cmd": 0.0, "cmd_t": 0, "v": 0.0, "stall_since": None, "pct": None, "volt": []}
    topics = dict(n.get_topic_names_and_types())
    def first(kind):
        return [t for t, ty in topics.items() if kind in ty]
    def on_cmd(m):
        tw = m.twist if hasattr(m, "twist") else m; st["cmd"] = abs(tw.linear.x) + 0.3 * abs(tw.angular.z); st["cmd_t"] = now()
    def on_odom(m):
        v = m.twist.twist.linear; st["v"] = math.hypot(v.x, v.y) + 0.3 * abs(m.twist.twist.angular.z)
        moving_cmd = st["cmd"] > 0.15 and now() - st["cmd_t"] < 1.0
        if moving_cmd and st["v"] < 0.03:
            st["stall_since"] = st["stall_since"] or now()
            if now() - st["stall_since"] > 2.0:
                C.fire("stall", {"cmd": round(st["cmd"], 2), "v": round(st["v"], 3)}, cool=30)
        else:
            st["stall_since"] = None
    def on_imu(m):
        az = m.linear_acceleration.z; q = m.orientation
        pitch = math.degrees(math.asin(max(-1, min(1, 2 * (q.w * q.y - q.z * q.x))))); roll = math.degrees(math.atan2(2 * (q.w * q.x + q.y * q.z), 1 - 2 * (q.x * q.x + q.y * q.y)))
        if abs(abs(az) - 9.81) > 4.0:
            C.fire("jolt", {"acc_z": round(az, 2)}, cool=15)
        if (q.w or q.x or q.y or q.z) and (abs(pitch) > 15 or abs(roll) > 15):
            C.fire("tilt", {"pitch": round(pitch, 1), "roll": round(roll, 1)}, cool=30)
    def on_bat(m):
        charging = m.power_supply_status in (1, 4)   # CHARGING, FULL
        try:
            open(power_file, "w").write(json.dumps({"t": now(), "charging": charging, "pct": m.percentage, "v": m.voltage}))
        except Exception:
            pass
        p = m.percentage if m.percentage == m.percentage else None
        if p is not None and st["pct"] is not None:
            for th in (0.30, 0.15):
                if st["pct"] > th >= p:
                    C.fire("battery", {"crossed": th, "v": m.voltage}, cool=0)
        st["pct"] = p; st["volt"] = (st["volt"] + [(now(), m.voltage)])[-50:]
        old = [v for t, v in st["volt"] if now() - t > 3]
        if old and m.voltage == m.voltage and old[-1] - m.voltage > 1.0:   # about 1 V sag: UBR sees these on bumps
            C.fire("battery", {"sag_v": round(old[-1] - m.voltage, 2)}, cool=60)
    for t in first("geometry_msgs/msg/Twist"):
        n.create_subscription(Twist, t, on_cmd, 10)
    for t in first("geometry_msgs/msg/TwistStamped"):
        n.create_subscription(TwistStamped, t, on_cmd, 10)
    for t in first("nav_msgs/msg/Odometry")[:1]:
        n.create_subscription(Odometry, t, on_odom, qos_profile_sensor_data)
    for t in first("sensor_msgs/msg/Imu")[:1]:
        n.create_subscription(Imu, t, on_imu, qos_profile_sensor_data)
    for t in first("sensor_msgs/msg/BatteryState")[:1]:
        n.create_subscription(BatteryState, t, on_bat, 10)
    det = E("FSP_DETECTIONS_TOPIC")
    if det:
        try:
            from vision_msgs.msg import Detection2DArray
            def on_det(m):
                for d in m.detections:
                    for h in d.results:
                        s = h.hypothesis.score; c = h.hypothesis.class_id
                        if UNC[0] <= s <= UNC[1]:
                            C.fire("uncertain", {"class": c, "score": round(s, 3)}, cool=8)
                        elif s > UNC[1]:
                            C.fire("detection", {"class": c, "score": round(s, 3)}, cool=20)
            n.create_subscription(Detection2DArray, det, on_det, 10)
        except ImportError:
            print("[clipper] vision_msgs missing: no detection triggers")
    print(f"[clipper] ROS triggers on: {[t for t in topics if any(k in topics[t][0] for k in ('Odometry', 'Imu', 'BatteryState', 'Twist'))] + ([det] if det else [])}")
    while rclpy.ok() and not C.stop:
        rclpy.spin_once(n, timeout_sec=0.5)


def main():
    ap = argparse.ArgumentParser(); ap.add_argument("session"); ap.add_argument("--ring", required=True); ap.add_argument("--robot-events", default="")
    ap.add_argument("--ping", default=""); ap.add_argument("--power-file", default="")
    ap.add_argument("--blackbox", default=""); ap.add_argument("--ubr-ring", default=""); ap.add_argument("--ubr-logs", default=""); a = ap.parse_args()
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    C = Clipper(a.session, a.ring, a.blackbox)
    def bye(*_):
        C.stop = True
    signal.signal(signal.SIGTERM, bye); signal.signal(signal.SIGINT, bye)
    th = [threading.Thread(target=C.tail, args=(os.path.join(a.session, "events.jsonl"), C.on_tag), daemon=True), threading.Thread(target=C.random_sampler, daemon=True)]
    if a.robot_events:
        th.append(threading.Thread(target=C.tail, args=(a.robot_events, C.on_robot_event), daemon=True))
    if os.path.isdir(os.path.join(a.ring, "audio")):
        th.append(threading.Thread(target=C.sound, daemon=True))
    if a.ping:
        th.append(threading.Thread(target=C.comms, args=(a.ping,), daemon=True))
    th.append(threading.Thread(target=C.shadow, daemon=True))
    if a.ubr_logs:
        th.append(threading.Thread(target=C.ubr_status, args=(a.ubr_logs, a.ubr_ring, a.power_file), daemon=True))
    if not a.ubr_logs:   # UBR's status log already gives motion, tilt and battery: no extra ROS subscribers on the robot
        th.append(threading.Thread(target=ros_triggers, args=(C, a.power_file), daemon=True))
    for t in th:
        t.start()
    try:
        C.loop()
    finally:   # on stop: the open windows are saved with what the ring holds
        with C.lock:
            for w in C.pending:
                w["t1"] = min(w["t1"], now() - SEG - 2)
        C.promote(); print("[clipper] stopped")


if __name__ == "__main__":
    main()
