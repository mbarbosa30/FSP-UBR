#!/usr/bin/env python3
"""Turn real robot logs into a FIELD dataset: frames + unlabelled COCO + per-frame provenance + a labelling task.

    python gym/ingest_robot.py ~/rover-logs --out ~/fsp-field/rovers-2026-12 --camera-profile ugv-a --fps 2 --min-motion 3
    python gym/ingest_robot.py run1.mcap run2.bag clip.mp4 --out ~/fsp-field/x --topic /front/color/image_raw --robot-id r1

Inputs (files or folders, searched recursively):
  * ROS 2 bags: a bag folder (metadata.yaml + .db3 or .mcap), or a bare .mcap file
  * ROS 1 bags: .bag
  * video: .mp4 .mkv .mov .avi, with an optional sidecar <video>.camera.json
      {"robot_id": "...", "session": "...", "camera_profile": "ugv-a", "start_time": "2026-12-01T10:00:00Z",
       "camera_info": {"width": 672, "height": 376, "K": [fx, 0, cx, 0, fy, cy, 0, 0, 1]}, "h_m": null, "pitch_deg": null}
Bags are read with the pure-Python `rosbags` package (pip install rosbags; no ROS install). Bare .mcap files fall back
to `mcap` + `mcap-ros2-support` when rosbags is missing. Video uses OpenCV, else an ffmpeg pipe.

Camera topic: --topic, else the `real` section of gym/camera_profiles.json (or the git-ignored camera_profiles.local.json)
for --camera-profile, else the only image topic in the log. camera_info and TF (/tf_static, /tf) are used when the log
has them: image size, intrinsics, horizontal field of view, and lens height and pitch above the base frame. A value the
log does not carry stays null with the note "unknown, ask the robot owner"; nothing is guessed.

Sampling: --fps keeps at most that many frames per second of log time; --min-motion drops a frame whose mean absolute
grey-level change from the last kept frame (64x36 thumbnail, 0..255) is below the threshold. Both can be combined.

Writes into --out (re-running with more logs appends; a log already ingested, same SHA-256, is skipped):
  all/<clip>_<n>.jpg, all/_annotations.coco.json (images, no boxes), all/_manifest.jsonl (one line per frame: source
  file SHA-256, topic, timestamp, frame index, robot id, session, camera profile and camera values with their source),
  all/_conditions.json (camera profile and height bin, for eval_detector.py), labelling/label_studio_tasks.json and
  labelling/label_studio_config.xml (CVAT: import all/ as images, then labelling/prelabels.coco.json as COCO 1.0),
  dataset_card.json (source FIELD; permission.owner/consent/retention are null and must be filled before training),
  fsp-manifest-ingest.json (+ .sig with a key), ingest.link.json, and one entry in the ~/.fsp/chain.jsonl hash chain.
--prelabel <checkpoint> adds model boxes as labelling/prelabels.coco.json and as Label Studio predictions. They are
tagged prelabel (never ground truth) and are never written into all/_annotations.coco.json.

Next: label in CVAT or Label Studio, export COCO, then  python gym/dedup.py --data <out> --labels <export.json> --split
Everything stays on this machine. Nothing here talks to the network.
"""
import argparse, datetime, glob, hashlib, io, json, math, os, re, shutil, socket, subprocess, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import cameras, provenance

VIDEO_EXT = (".mp4", ".mkv", ".mov", ".avi", ".webm")
IMAGE_TYPES = ("sensor_msgs/msg/Image", "sensor_msgs/msg/CompressedImage")
DEFAULT_CLASSES = ["person", "vehicle", "robot", "clutter", "animal", "anomaly", "fence_damage"]
ASK = "unknown, ask the robot owner"


def slug(s):
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")[:40] or "clip"


def iso_ns(t_ns):
    if t_ns is None:
        return None
    return datetime.datetime.fromtimestamp(t_ns / 1e9, datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%fZ")


def sha_of_source(path):
    """SHA-256 of a log: the file, or for a bag folder the hash of its files' hashes in name order."""
    if os.path.isdir(path):
        h = hashlib.sha256()
        for f in sorted(glob.glob(os.path.join(path, "*"))):
            if os.path.isfile(f):
                h.update(os.path.basename(f).encode() + b"\0" + provenance.sha256_file(f).encode())
        return h.hexdigest()
    return provenance.sha256_file(path)


def size_of(path):
    return sum(os.path.getsize(f) for f in glob.glob(os.path.join(path, "*")) if os.path.isfile(f)) if os.path.isdir(path) else os.path.getsize(path)


def find_sources(paths):
    """-> [(kind, path)] with kind in rosbag2, ros1, mcap, video; folders are searched recursively."""
    out, seen = [], set()
    def add(k, p):
        p = os.path.abspath(p)
        if p not in seen:
            seen.add(p); out.append((k, p))
    for p in paths:
        p = os.path.expanduser(p)
        if os.path.isfile(p):
            low = p.lower()
            if os.path.exists(os.path.join(os.path.dirname(p), "metadata.yaml")) and low.endswith((".db3", ".mcap")):
                add("rosbag2", os.path.dirname(p))
            elif low.endswith(".bag"):
                add("ros1", p)
            elif low.endswith(".mcap"):
                add("mcap", p)
            elif low.endswith(VIDEO_EXT):
                add("video", p)
            elif low.endswith(".db3"):
                raise SystemExit(f"{p}: a .db3 bag needs its metadata.yaml next to it (pass the bag folder)")
            continue
        if not os.path.isdir(p):
            raise SystemExit(f"{p}: no such file or folder")
        for root, dirs, files in os.walk(p):
            dirs.sort(); files.sort()
            if "metadata.yaml" in files and any(f.endswith((".db3", ".mcap")) for f in files):
                add("rosbag2", root); dirs[:] = []; continue
            for f in files:
                fp, low = os.path.join(root, f), f.lower()
                if low.endswith(".bag"):
                    add("ros1", fp)
                elif low.endswith(".mcap"):
                    add("mcap", fp)
                elif low.endswith(VIDEO_EXT):
                    add("video", fp)
    return out


# ------------------------------------------------------------------ camera profiles (real section)
def real_profile(name):
    prof = {}
    for path in (cameras.PROFILES_FILE, os.path.join(HERE, "camera_profiles.local.json")):
        if os.path.exists(path):
            r = (json.load(open(path)).get("real") or {}).get("profiles", {})
            if name in r:
                prof.update({k: v for k, v in r[name].items() if v is not None or k not in prof})
    return prof


# ------------------------------------------------------------------ image decoding
def to_rgb(msg, msgtype):
    """sensor_msgs Image / CompressedImage -> HxWx3 uint8 RGB numpy array, or None for depth or unknown encodings."""
    import numpy as np
    data = msg.data if isinstance(msg.data, (bytes, bytearray)) else bytes(memoryview(msg.data))
    if msgtype.endswith("CompressedImage"):
        from PIL import Image
        try:
            return np.asarray(Image.open(io.BytesIO(data)).convert("RGB"))
        except Exception:
            return None
    enc, h, w, step = str(msg.encoding).lower(), int(msg.height), int(msg.width), int(msg.step)
    buf = np.frombuffer(data, dtype=np.uint8)
    ch = {"rgb8": 3, "bgr8": 3, "rgba8": 4, "bgra8": 4, "mono8": 1, "8uc1": 1, "8uc3": 3}.get(enc)
    if ch is None:
        if enc in ("yuv422", "uyvy", "yuyv", "yuv422_yuy2"):
            import cv2
            a = buf[: h * step].reshape(h, step)[:, : w * 2].reshape(h, w, 2)
            return cv2.cvtColor(a, cv2.COLOR_YUV2RGB_UYVY if enc in ("yuv422", "uyvy") else cv2.COLOR_YUV2RGB_YUY2)
        return None   # 16UC1 / 32FC1 depth and anything else: not a colour frame
    a = buf[: h * step].reshape(h, step)[:, : w * ch].reshape(h, w, ch) if ch > 1 else buf[: h * step].reshape(h, step)[:, :w]
    if ch == 1:
        return np.repeat(a[:, :, None], 3, axis=2)
    if enc.startswith("bgr") or enc == "8uc3":
        a = a[:, :, 2::-1] if ch == 3 else a[:, :, [2, 1, 0]]
    return np.ascontiguousarray(a[:, :, :3])


def thumb(rgb):
    import numpy as np
    from PIL import Image
    return np.asarray(Image.fromarray(rgb).convert("L").resize((64, 36), Image.BILINEAR), dtype=np.float32)


class Sampler:
    def __init__(self, fps=0.0, min_motion=0.0):
        self.dt = 1.0 / fps if fps and fps > 0 else 0.0
        self.min_motion, self.last_t, self.last_th = min_motion, None, None

    def due(self, t_s):   # cheap test before decoding
        return self.last_t is None or not self.dt or t_s - self.last_t >= self.dt - 1e-6

    def keep(self, t_s, rgb):
        """-> (keep, motion)."""
        import numpy as np
        motion = None
        if self.min_motion > 0:
            th = thumb(rgb)
            if self.last_th is not None:
                motion = float(np.abs(th - self.last_th).mean())
                if motion < self.min_motion:
                    return False, motion
            self.last_th = th
        self.last_t = t_s
        return True, motion


# ------------------------------------------------------------------ TF and camera_info
def quat_rot(q, v):
    x, y, z, w = q; vx, vy, vz = v
    tx, ty, tz = 2 * (y * vz - z * vy), 2 * (z * vx - x * vz), 2 * (x * vy - y * vx)
    return (vx + w * tx + (y * tz - z * ty), vy + w * ty + (z * tx - x * tz), vz + w * tz + (x * ty - y * tx))


def quat_mul(a, b):
    ax, ay, az, aw = a; bx, by, bz, bw = b
    return (aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx, aw * bz + ax * by - ay * bx + az * bw, aw * bw - ax * bx - ay * by - az * bz)


def camera_from_tf(tf, cam_frame, base_frames=("base_footprint", "base_link")):
    """Lens height and pitch from TF edges {child: (parent, (tx,ty,tz), (qx,qy,qz,qw))}, or {} when there is no path.
    Walks from the camera frame to the TF root and measures against the first of base_frames found on the way up
    (base_footprint is the ground; base_link is not)."""
    if not cam_frame or cam_frame not in tf:
        return {}
    pos, rot, f, chain, at = (0.0, 0.0, 0.0), (0.0, 0.0, 0.0, 1.0), cam_frame, [cam_frame], {}
    while f in tf and len(chain) < 32:
        parent, t, q = tf[f]
        pos = tuple(a + b for a, b in zip(quat_rot(q, pos), t)); rot = quat_mul(q, rot); f = parent; chain.append(f)
        at[f] = (pos, rot)
    base = next((b for b in base_frames if b in at), None)
    if not base:
        return {"tf_chain": chain, "tf_note": f"no path from {cam_frame} to {' or '.join(base_frames)} in the log"}
    pos, rot = at[base]; chain = chain[: chain.index(base) + 1]
    axis = quat_rot(rot, (0.0, 0.0, 1.0) if "optical" in cam_frame else (1.0, 0.0, 0.0))   # optical frames look along +z, ROS bodies along +x
    out = {"tf_chain": chain, "base_frame": base, "pitch_deg": round(math.degrees(math.asin(max(-1.0, min(1.0, axis[2])))), 2)}
    if base == "base_footprint":
        out["h_m"] = round(pos[2], 3)
    else:
        out["h_above_base_link_m"] = round(pos[2], 3)
        out["tf_note"] = "height is above base_link, not the ground: add the base_link height (ask the robot owner)"
    return out


def tf_edges(msg, edges):
    for tr in getattr(msg, "transforms", []) or []:
        child = str(tr.child_frame_id).lstrip("/"); parent = str(tr.header.frame_id).lstrip("/")
        t, q = tr.transform.translation, tr.transform.rotation
        edges.setdefault(child, (parent, (float(t.x), float(t.y), float(t.z)), (float(q.x), float(q.y), float(q.z), float(q.w))))


def info_of(msg):
    K = list(getattr(msg, "k", None) if getattr(msg, "k", None) is not None else getattr(msg, "K", []))
    w, h = int(msg.width), int(msg.height)
    fx = float(K[0]) if K else 0.0
    return {"width": w, "height": h, "K": [round(float(v), 4) for v in K], "distortion_model": str(getattr(msg, "distortion_model", "")) or None,
            "frame_id": str(msg.header.frame_id).lstrip("/") or None, "hfov_deg": round(math.degrees(2 * math.atan(w / (2 * fx))), 2) if fx > 0 and w else None}


# ------------------------------------------------------------------ readers
def open_bag(kind, path):
    """-> (connections [(topic, msgtype, count)], iterator of (topic, msgtype, t_ns, msg)). Uses rosbags; mcap lib fallback."""
    try:
        from pathlib import Path
        from rosbags.highlevel import AnyReader
        from rosbags.typesys import Stores, get_typestore
    except ImportError:
        if kind == "mcap":
            return open_mcap(path)
        raise SystemExit("reading bags needs the pure-Python rosbags package:  ~/fsp-gym/bin/pip install rosbags")
    reader = AnyReader([Path(path)], default_typestore=get_typestore(Stores.ROS2_HUMBLE))
    reader.open()
    cons = [(c.topic, c.msgtype, c.msgcount) for c in reader.connections]

    def it(topics):
        try:
            sel = [c for c in reader.connections if c.topic in topics]
            for con, t, raw in reader.messages(connections=sel):
                yield con.topic, con.msgtype, t, reader.deserialize(raw, con.msgtype)
        finally:
            reader.close()
    return cons, it


def open_mcap(path):
    try:
        from mcap.reader import make_reader
        from mcap_ros2.decoder import DecoderFactory
    except ImportError:
        raise SystemExit("reading .mcap needs rosbags (pip install rosbags) or mcap + mcap-ros2-support")
    f = open(path, "rb"); r = make_reader(f, decoder_factories=[DecoderFactory()])
    summ = r.get_summary(); cons = []
    if summ:
        counts = (summ.statistics.channel_message_counts if summ.statistics else {}) or {}
        for cid, ch in summ.channels.items():
            sc = summ.schemas.get(ch.schema_id)
            name = sc.name if sc else ""
            cons.append((ch.topic, name if "/msg/" in name else name.replace("/", "/msg/", 1), counts.get(cid, 0)))

    def it(topics):
        try:
            for sc, ch, m, dec in r.iter_decoded_messages(topics=list(topics)):
                name = sc.name if "/msg/" in sc.name else sc.name.replace("/", "/msg/", 1)
                yield ch.topic, name, m.log_time, dec
        finally:
            f.close()
    return cons, it


def video_frames(path):
    """-> (fps, width, height, iterator of (index, rgb))."""
    try:
        import cv2
        cap = cv2.VideoCapture(path)
        if not cap.isOpened():
            raise RuntimeError("opencv could not open it")
        fps = cap.get(cv2.CAP_PROP_FPS) or 0.0; w, h = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH)), int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))

        def it():
            i = 0
            try:
                while True:
                    ok, bgr = cap.read()
                    if not ok:
                        break
                    yield i, bgr[:, :, ::-1].copy(); i += 1
            finally:
                cap.release()
        return fps, w, h, it()
    except ImportError:
        pass
    import numpy as np
    pr = json.loads(subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height,avg_frame_rate", "-of", "json", path],
                                   capture_output=True, text=True, check=True).stdout)["streams"][0]
    w, h = int(pr["width"]), int(pr["height"]); n, d = (pr.get("avg_frame_rate") or "0/1").split("/"); fps = float(n) / float(d) if float(d) else 0.0
    proc = subprocess.Popen(["ffmpeg", "-v", "error", "-i", path, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], stdout=subprocess.PIPE)

    def it():
        i = 0
        try:
            while True:
                b = proc.stdout.read(w * h * 3)
                if len(b) < w * h * 3:
                    break
                yield i, np.frombuffer(b, np.uint8).reshape(h, w, 3); i += 1
        finally:
            proc.stdout.close(); proc.wait()
    return fps, w, h, it()


def sidecar(path, given=None):
    for c in ([given] if given else []) + [os.path.splitext(path)[0] + ".camera.json", path + ".camera.json", os.path.splitext(path)[0] + ".json"]:
        if c and os.path.exists(c):
            return json.load(open(c)), c
    return {}, None


def parse_iso(s):
    if not s:
        return None
    try:
        return int(datetime.datetime.fromisoformat(str(s).replace("Z", "+00:00")).timestamp() * 1e9)
    except ValueError:
        return None


# ------------------------------------------------------------------ main
def camera_record(profile, info, tf_cam, side, prof, frame_wh=None, frame_id=None):
    """The camera of one clip with the source of every value. Never guessed: missing values stay null."""
    cam, status = {"profile": profile}, {}
    def put(k, v, src):
        cam[k] = v; status[k] = src if v is not None else ASK
    for i, k in enumerate(("width", "height")):
        v, src_ = (info or {}).get(k), "camera_info"
        if v is None:
            v, src_ = (side.get("camera_info") or {}).get(k), "sidecar"
        if v is None and frame_wh:
            v, src_ = frame_wh[i], "decoded frame size"
        put(k, v, src_)
    K = (info or {}).get("K") or (side.get("camera_info") or {}).get("K")
    cam["K"] = K or None
    hf = (info or {}).get("hfov_deg")
    if hf is None and K and cam.get("width") and float(K[0]) > 0:
        hf = round(math.degrees(2 * math.atan(cam["width"] / (2 * float(K[0])))), 2)
    if hf is None and side.get("hfov_deg") is not None:
        put("hfov", side["hfov_deg"], "sidecar")
    elif hf is None and prof.get("hfov_deg") is not None:
        put("hfov", prof["hfov_deg"], "camera profile (owner-confirmed)")
    else:
        put("hfov", hf, "camera_info K")
    for key, tfk, sk in (("cam_h", "h_m", "h_m"), ("pitch_deg", "pitch_deg", "pitch_deg")):
        if tf_cam.get(tfk) is not None:
            put(key, tf_cam[tfk], "TF in the log (" + " <- ".join(tf_cam.get("tf_chain", [])) + ")")
        elif side.get(sk) is not None:
            put(key, side[sk], "sidecar")
        elif prof.get(sk) is not None:
            put(key, prof[sk], "camera profile (owner-confirmed)")
        else:
            put(key, None, None)
    if tf_cam.get("tf_note"):
        status["tf"] = tf_cam["tf_note"]
    cam["frame_id"] = (info or {}).get("frame_id") or frame_id
    cam["hbin"] = cameras.height_bin(cam.get("cam_h"))
    cam["status"] = status
    return cam


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("src", nargs="+", help="bags, .mcap, videos, or folders of them")
    ap.add_argument("--out", required=True)
    ap.add_argument("--camera-profile", default=None, help="name in the 'real' section of camera_profiles.json (ugv-a, ugv-b, video)")
    ap.add_argument("--topic", default=None, help="image topic (overrides the profile)")
    ap.add_argument("--info-topic", default=None, help="camera_info topic (default: <image topic namespace>/camera_info)")
    ap.add_argument("--fps", type=float, default=2.0, help="keep at most this many frames per second of log time (0 = every frame)")
    ap.add_argument("--min-motion", type=float, default=0.0, help="drop frames that changed less than this (mean grey level 0..255) since the last kept one")
    ap.add_argument("--max-frames", type=int, default=0, help="stop each log after this many kept frames (0 = no limit)")
    ap.add_argument("--robot-id", default=None); ap.add_argument("--session", default=None, help="session id; default: one session per log")
    ap.add_argument("--camera-json", default=None, help="sidecar for video files (default: <video>.camera.json)")
    ap.add_argument("--classes", default=",".join(DEFAULT_CLASSES), help="label classes, comma separated (the detector's classes)")
    ap.add_argument("--quality", type=int, default=95, help="JPEG quality of the written frames")
    ap.add_argument("--prelabel", default=None, help="checkpoint (.pth or run folder) for model pre-labels, tagged prelabel")
    ap.add_argument("--prelabel-size", default="small"); ap.add_argument("--prelabel-conf", type=float, default=0.3)
    ap.add_argument("--name", default=None, help="dataset name for the card (default: the --out folder name)")
    a = ap.parse_args()

    out = os.path.abspath(os.path.expanduser(a.out)); alld = os.path.join(out, "all"); labd = os.path.join(out, "labelling")
    os.makedirs(alld, exist_ok=True); os.makedirs(labd, exist_ok=True)
    classes = [c.strip() for c in a.classes.split(",") if c.strip()]
    prof = real_profile(a.camera_profile) if a.camera_profile else {}
    man_path = os.path.join(alld, "_manifest.jsonl")
    manifest = [json.loads(l) for l in open(man_path)] if os.path.exists(man_path) else []
    card_path = os.path.join(out, "dataset_card.json")
    old_card = json.load(open(card_path)) if os.path.exists(card_path) else {}
    sources = {s["sha256"]: s for s in (old_card.get("provenance") or {}).get("sources", [])}
    from PIL import Image

    found = find_sources(a.src)
    if not found:
        raise SystemExit("no bags, .mcap or video files found in " + ", ".join(a.src))
    for kind, path in found:
        print(f"[ingest] {kind}: {path}")
        sha = sha_of_source(path)
        if sha in sources:
            print(f"[ingest]   already ingested ({sha[:12]}), skipped"); continue
        clip = f"{slug(os.path.splitext(os.path.basename(path.rstrip('/')))[0])}-{sha[:8]}"
        side, side_path = sidecar(path, a.camera_json) if kind == "video" else ({}, None)
        robot = a.robot_id or side.get("robot_id"); session = a.session or side.get("session") or clip
        profile = a.camera_profile or side.get("camera_profile")
        src = {"file": os.path.basename(path.rstrip("/")), "kind": kind, "sha256": sha, "bytes": size_of(path), "clip": clip, "session": session,
               "robot_id": robot, "camera_profile": profile, "frames_seen": 0, "frames_kept": 0}
        sampler, kept, rows = Sampler(a.fps, a.min_motion), 0, []
        info, tfe, tf_cam, cam = None, {}, {}, None
        cam_frame_ref = [None]

        def emit(rgb, t_ns, idx, motion, topic):
            nonlocal kept, cam
            if cam is None:
                cam = camera_record(profile, info, tf_cam, side, prof, (int(rgb.shape[1]), int(rgb.shape[0])), cam_frame_ref[0])
            fn = f"{clip}_{kept:06d}.jpg"
            buf = io.BytesIO(); Image.fromarray(rgb).save(buf, "JPEG", quality=a.quality)
            data = buf.getvalue()
            with open(os.path.join(alld, fn), "wb") as f:
                f.write(data)
            rows.append({"file": fn, "sha256": hashlib.sha256(data).hexdigest(), "width": int(rgb.shape[1]), "height": int(rgb.shape[0]),
                         "source": "field", "label": "FIELD", "clip": clip, "session": session, "source_file": src["file"], "source_sha256": sha,
                         "source_kind": kind, "topic": topic, "t_ns": t_ns, "t_iso": iso_ns(t_ns), "frame_index": idx, "robot_id": robot,
                         "camera_profile": profile, "camera": cam, "motion": None if motion is None else round(motion, 2), "label_state": "unlabelled"})
            kept += 1

        if kind == "video":
            fps, w, h, frames = video_frames(path)
            t0 = parse_iso(side.get("start_time"))
            src.update({"fps": round(fps, 3), "size": f"{w}x{h}", "sidecar": os.path.basename(side_path) if side_path else None})
            if not side_path:
                print(f"[ingest]   no sidecar camera json: camera values stay null ({ASK})")
            for idx, rgb in frames:
                src["frames_seen"] += 1
                t_s = idx / fps if fps else float(idx)
                if not sampler.due(t_s):
                    continue
                ok, mo = sampler.keep(t_s, rgb)
                if ok:
                    emit(rgb, (t0 + int(t_s * 1e9)) if t0 is not None else None, idx, mo, None)
                    if a.max_frames and kept >= a.max_frames:
                        break
            src["video_time"] = "frame index / fps" + (" + sidecar start_time" if t0 is not None else " (no wall clock: no start_time in the sidecar)")
        else:
            cons, it = open_bag(kind, path)
            imgs = [c for c in cons if c[1] in IMAGE_TYPES]
            topic = a.topic or prof.get("image_topic")
            if not topic:
                if len({c[0] for c in imgs}) != 1:
                    raise SystemExit(f"{path}: {len(imgs)} image topics; choose one with --topic or a camera profile: " + ", ".join(f"{t} ({m.split('/')[-1]}, {n})" for t, m, n in imgs))
                topic = imgs[0][0]
            if topic not in {c[0] for c in cons}:
                raise SystemExit(f"{path}: no topic {topic}; image topics here: " + ", ".join(c[0] for c in imgs))
            ns = topic.rsplit("/", 1)[0]
            info_t = a.info_topic or prof.get("camera_info_topic") or next((c[0] for c in cons if c[1].endswith("CameraInfo") and c[0].startswith(ns + "/")), None)
            tf_ts = [c[0] for c in cons if c[1].endswith("TFMessage")]
            src.update({"topic": topic, "camera_info_topic": info_t, "tf_topics": tf_ts})
            # pass 1: camera_info and TF (small topics), so the camera is known before the first frame is written
            meta_topics = [t for t in [info_t] + tf_ts if t]
            if meta_topics:
                _, it1 = open_bag(kind, path)
                for tp, mt, t, m in it1(set(meta_topics)):
                    if mt.endswith("CameraInfo") and info is None:
                        info = info_of(m)
                    elif mt.endswith("TFMessage"):
                        tf_edges(m, tfe)
            cam_frame = (info or {}).get("frame_id") or prof.get("frame_id")
            idx = -1
            for tp, mt, t, m in it({topic}):
                idx += 1; src["frames_seen"] += 1
                hdr = getattr(m, "header", None)
                stamp = int(hdr.stamp.sec) * 10 ** 9 + int(hdr.stamp.nanosec) if hdr is not None and int(hdr.stamp.sec) > 0 else int(t)
                if not cam_frame and hdr is not None:
                    cam_frame = str(hdr.frame_id).lstrip("/") or None
                if idx == 0:
                    cam_frame_ref[0] = cam_frame
                    tf_cam = camera_from_tf(tfe, cam_frame, tuple(x for x in [prof.get("base_frame"), "base_footprint", "base_link"] if x))
                if not sampler.due(stamp / 1e9):
                    continue
                rgb = to_rgb(m, mt)
                if rgb is None:
                    continue
                ok, mo = sampler.keep(stamp / 1e9, rgb)
                if ok:
                    emit(rgb, stamp, idx, mo, topic)
                    if a.max_frames and kept >= a.max_frames:
                        break
            src["camera_info"] = bool(info); src["tf"] = bool(tf_cam.get("tf_chain"))
        src["frames_kept"] = kept
        ts = [r["t_ns"] for r in rows if r["t_ns"] is not None]
        src.update({"start": iso_ns(min(ts)) if ts else None, "end": iso_ns(max(ts)) if ts else None, "camera": cam})
        sources[sha] = src; manifest += rows
        print(f"[ingest]   {kept} of {src['frames_seen']} frames kept -> {clip}")

    # unlabelled COCO, conditions, manifest
    cats = [{"id": i, "name": n, "supercategory": "thing"} for i, n in enumerate(classes)]
    coco = {"info": {"description": "FIELD frames, unlabelled", "label": "FIELD"}, "images": [{"id": i + 1, "file_name": r["file"], "width": r["width"], "height": r["height"]} for i, r in enumerate(manifest)],
            "annotations": [], "categories": cats}
    json.dump(coco, open(os.path.join(alld, "_annotations.coco.json"), "w"))
    json.dump({r["file"]: {"profile": r.get("camera_profile") or "unknown", "cam_h": (r.get("camera") or {}).get("cam_h"), "hbin": (r.get("camera") or {}).get("hbin") or "unknown",
                           "clip": r["clip"], "session": r["session"], "robot_id": r.get("robot_id")} for r in manifest}, open(os.path.join(alld, "_conditions.json"), "w"))
    with open(man_path, "w") as f:
        for r in manifest:
            f.write(json.dumps(r) + "\n")

    # labelling task export
    tasks = [{"id": i + 1, "data": {"image": f"/data/local-files/?d=all/{r['file']}"}, "meta": {k: r.get(k) for k in ("clip", "session", "robot_id", "t_iso", "camera_profile", "source_file")}}
             for i, r in enumerate(manifest)]
    if a.prelabel:
        pre = prelabel(a, alld, manifest, classes)
        by_file = {}
        for ann in pre["annotations"]:
            by_file.setdefault(ann["image_id"], []).append(ann)
        for t, im in zip(tasks, pre["images"]):
            res = [{"type": "rectanglelabels", "from_name": "label", "to_name": "image", "original_width": im["width"], "original_height": im["height"], "score": an["score"],
                    "value": {"x": 100 * an["bbox"][0] / im["width"], "y": 100 * an["bbox"][1] / im["height"], "width": 100 * an["bbox"][2] / im["width"],
                              "height": 100 * an["bbox"][3] / im["height"], "rectanglelabels": [classes[an["category_id"]]]}} for an in by_file.get(im["id"], [])]
            t["predictions"] = [{"model_version": "prelabel:" + pre["info"]["checkpoint"], "result": res}]
        json.dump(pre, open(os.path.join(labd, "prelabels.coco.json"), "w"))
    json.dump(tasks, open(os.path.join(labd, "label_studio_tasks.json"), "w"))
    with open(os.path.join(labd, "label_studio_config.xml"), "w") as f:
        f.write('<View>\n  <Image name="image" value="$image"/>\n  <RectangleLabels name="label" toName="image">\n'
                + "".join(f'    <Label value="{c}"/>\n' for c in classes) + "  </RectangleLabels>\n</View>\n")

    # dataset card: FIELD, provenance, permission fields null until the owner's permission is written down
    srcs = list(sources.values())
    perm = dict({"owner": None, "consent": None, "retention": None, "licence": None, "permission_ref": None,
                 "note": "required before training: who owns these frames, what consent covers the people in them, how long they may be kept. Fill from the owner's written permission; never guess."},
                **{k: v for k, v in (old_card.get("permission") or {}).items() if v is not None})
    card = {"schema": "fsp.dataset-card/0.2", "name": a.name or old_card.get("name") or os.path.basename(out), "source": "FIELD", "label": "FIELD",
            "made": old_card.get("made") or datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "updated": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "classes": classes, "images": {"all": len(manifest)}, "labelled": False,
            "provenance": {"sources": srcs, "logs": len(srcs), "frames": len(manifest), "robots": sorted({s["robot_id"] for s in srcs if s.get("robot_id")}),
                           "sessions": sorted({s["session"] for s in srcs}), "camera_profiles": sorted({s["camera_profile"] for s in srcs if s.get("camera_profile")}),
                           "sampling": {"fps": a.fps, "min_motion": a.min_motion, "max_frames": a.max_frames},
                           "manifest_sha256": provenance.sha256_file(man_path), "camera_profiles_sha256": provenance.sha256_file(cameras.PROFILES_FILE),
                           "ingested_on": socket.gethostname()},
            "permission": perm,
            "privacy": {"stays_local": True, "faces_blurred": False, "never_upload": "frames, crops, thumbnails and boxes over images. Only metrics may leave, private, labelled FIELD."}}
    json.dump(card, open(card_path, "w"), indent=1)
    att = provenance.attest(out, "ingest", [os.path.join(alld, "_annotations.coco.json"), man_path, os.path.join(alld, "_conditions.json"), card_path],
                            materials=[{"path": s["file"], "sha256": s["sha256"], "bytes": s["bytes"]} for s in srcs], label="FIELD")
    miss = [k for k in ("owner", "consent", "retention") if perm.get(k) is None]
    print(f"[ingest] {len(manifest)} frames from {len(srcs)} logs in {out} (FIELD, unlabelled; stays on this machine)")
    print(f"[ingest] manifest {att['manifest_sha256'][:16]} " + ("signed with key " + att["key_id"] if att["signed"] else "unsigned (python gym/sign.py keygen to sign)"))
    if miss:
        print(f"[ingest] before training: fill permission.{', permission.'.join(miss)} in {card_path}")
    print(f"[ingest] label: Label Studio tasks {os.path.join(labd, 'label_studio_tasks.json')} (LOCAL_FILES_DOCUMENT_ROOT={out}); CVAT: upload all/*.jpg, import labelling/prelabels.coco.json as COCO 1.0")


def prelabel(a, alld, manifest, classes):
    """Model boxes for the labelling tool, tagged prelabel. Never written as ground truth."""
    import rfdetr
    from PIL import Image
    from eval_detector import find_ckpt
    ck = find_ckpt(a.prelabel)
    Model = getattr(rfdetr, {"nano": "RFDETRNano", "small": "RFDETRSmall", "medium": "RFDETRMedium", "base": "RFDETRBase"}[a.prelabel_size])
    model = Model(pretrain_weights=ck, trust_checkpoint=True)
    imgs, anns = [], []
    for i, r in enumerate(manifest):
        imgs.append({"id": i + 1, "file_name": r["file"], "width": r["width"], "height": r["height"]})
        det = model.predict(Image.open(os.path.join(alld, r["file"])).convert("RGB"), threshold=a.prelabel_conf)
        for b, c, s in zip(det.xyxy, det.class_id, det.confidence):
            c = int(c)
            if 0 <= c < len(classes):
                x0, y0, x1, y1 = (float(v) for v in b)
                anns.append({"id": len(anns) + 1, "image_id": i + 1, "category_id": c, "bbox": [round(x0, 1), round(y0, 1), round(x1 - x0, 1), round(y1 - y0, 1)],
                             "area": round((x1 - x0) * (y1 - y0), 1), "iscrowd": 0, "score": round(float(s), 3), "prelabel": True, "attributes": {"prelabel": True, "score": round(float(s), 3)}})
    print(f"[ingest] {len(anns)} pre-label boxes from {os.path.basename(ck)} (tagged prelabel, not ground truth)")
    return {"info": {"description": "model pre-labels, NOT ground truth", "prelabel": True, "checkpoint": os.path.basename(ck), "checkpoint_sha256": provenance.sha256_file(ck), "conf": a.prelabel_conf},
            "images": imgs, "annotations": anns, "categories": [{"id": i, "name": n} for i, n in enumerate(classes)]}


if __name__ == "__main__":
    main()
