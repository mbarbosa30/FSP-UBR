"""Session bookkeeping for the FSP field recorder: open (session.json), event (a tag), watch (system samples, disk and
time guards), close (end time, file list, MANIFEST.sha256, CLOSED). Standard library only: runs on the rover's Python."""
import argparse, glob, hashlib, json, os, platform, shutil, socket, subprocess, sys, time

FORMAT = "fsp.field-session/2"   # 2: continuous spine + clips of the heavy streams (mode clips); mode full = every stream continuous


def now_ns():
    return time.time_ns()


def iso(t_ns=None):
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime((t_ns or now_ns()) / 1e9))


def sh(cmd):
    try:
        return subprocess.run(cmd, shell=True, capture_output=True, text=True, timeout=5).stdout.strip()
    except Exception:
        return ""


def read(p, d=None):
    try:
        return json.load(open(p))
    except Exception:
        return d


def write(p, obj):
    tmp = p + ".tmp"; json.dump(obj, open(tmp, "w"), indent=1); os.replace(tmp, p)


def clocks():
    """How far the robot's clock can be trusted: NTP/PTP sync state, so audio, video and ROS can be aligned later."""
    return {"timedatectl": sh("timedatectl show -p NTPSynchronized -p TimeUSec --value | tr '\\n' ' '"), "chrony": sh("chronyc tracking 2>/dev/null | grep -E 'System time|Leap status' | tr -s ' '")}


def versions():
    return {"os": sh(". /etc/os-release && echo $PRETTY_NAME"), "l4t": sh("cat /etc/nv_tegra_release 2>/dev/null | head -1"), "kernel": platform.release(),
            "ros_distro": os.environ.get("ROS_DISTRO"), "ros_domain_id": os.environ.get("ROS_DOMAIN_ID"), "python": platform.python_version(),
            "recorder": open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "VERSION")).read().strip() if os.path.exists(os.path.join(os.path.dirname(os.path.abspath(__file__)), "VERSION")) else "dev"}


def cmd_open(a):
    s = {"format": FORMAT, "robot": a.robot, "host": socket.gethostname(), "site": a.site or None, "note": a.note or None,
         "started": iso(), "started_ns": now_ns(), "ended": None, "split_s": a.split,
         "mode": a.mode, "ring": {"segment_s": float(os.environ.get("FSP_RING_SEG_S", "10")), "ring_s": float(os.environ.get("FSP_RING_S", "90")), "pre_s": float(os.environ.get("FSP_CLIP_PRE_S", "20")),
                                   "post_s": float(os.environ.get("FSP_CLIP_POST_S", "10")), "budget_gb_per_h": float(os.environ.get("FSP_CLIP_GB_PER_H", "1.5")), "random_min": float(os.environ.get("FSP_RANDOM_MIN", "10"))} if a.mode != "full" else None,
         "streams": {"spine" if a.mode != "full" else "bag": {"storage": "mcap", "compression": "zstd_fast", "topics": a.topics.split() if a.topics else []},
                     "heavy": {"storage": "mcap", "compression": "none", "topics": a.heavy.split() if a.heavy else [], "saved": "as clips"} if a.heavy else None,
                     "video": {"source": a.mjpeg or None, "codec": "mjpeg (stream copy)", "container": "mkv", "timestamps": "wall clock at arrival (the feed carries none; frames lag capture by about 0.4 s, UBR measurement)"} if a.mjpeg else None,
                     "audio": {"device": a.audio, "channels": a.audio_ch, "rate_hz": a.audio_rate, "format": "S16_LE wav", "segment_names": "UTC start time"} if a.audio else None},
         "ubr_sources": (json.loads(a.ubr) if a.ubr else None),
         "clocks": clocks(), "versions": versions(),
         "confidential": True, "retention": "deleted from the rover after a verified upload plus FSP_KEEP_DAYS, never kept more than 30 days"}
    write(os.path.join(a.dir, "session.json"), s)


def cmd_event(a):
    with open(os.path.join(a.dir, "events.jsonl"), "a") as f:
        f.write(json.dumps({"t_ns": now_ns(), "t": iso(), "tag": a.tag, "arg": " ".join(a.arg) or None}) + "\n")


def gpu_load():
    for p in glob.glob("/sys/devices/platform/*gpu*/load") + glob.glob("/sys/devices/platform/bus@0/*.gpu/load") + glob.glob("/sys/devices/gpu.0/load"):
        try:
            return int(open(p).read()) / 10.0
        except Exception:
            pass
    return None


def temps():
    out = {}
    for z in glob.glob("/sys/class/thermal/thermal_zone*"):
        try:
            out[open(z + "/type").read().strip()] = int(open(z + "/temp").read()) / 1000.0
        except Exception:
            pass
    return out


def cmd_watch(a):
    """Every 10 s: a system sample; closes the session when the disk runs low or the session is too long."""
    S = a.dir; t0 = time.time(); log = open(os.path.join(S, "system.jsonl"), "a")
    while not os.path.exists(os.path.join(S, ".stopping")):
        du = shutil.disk_usage(S); free = du.free / 1e9
        mem = {k: int(v.split()[0]) for k, v in (l.split(":", 1) for l in open("/proc/meminfo")) if k in ("MemTotal", "MemAvailable")}
        log.write(json.dumps({"t_ns": now_ns(), "load1": os.getloadavg()[0], "gpu_pct": gpu_load(), "mem_avail_mb": mem.get("MemAvailable", 0) // 1024,
                              "disk_free_gb": round(free, 2), "temps_c": temps(), "bytes": sum(os.path.getsize(p) for p in glob.glob(S + "/**/*", recursive=True) if os.path.isfile(p))}) + "\n"); log.flush()
        why = "disk below %s GB" % a.min_free_gb if free < a.min_free_gb else "longer than %s h" % a.max_hours if time.time() - t0 > a.max_hours * 3600 else None
        if why:
            subprocess.Popen([a.stop, "stop", "auto: " + why], start_new_session=True); return
        time.sleep(10)


def sha256(p, bs=1 << 20):
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for b in iter(lambda: f.read(bs), b""):
            h.update(b)
    return h.hexdigest()


def cmd_close(a):
    S = a.dir; s = read(os.path.join(S, "session.json"), {}) or {}
    s["ended"] = iso(); s["ended_ns"] = now_ns(); s["duration_s"] = round((s["ended_ns"] - s.get("started_ns", s["ended_ns"])) / 1e9, 1)
    files = sorted(p for p in glob.glob(S + "/**/*", recursive=True) if os.path.isfile(p) and not os.path.basename(p).startswith(".")
                   and os.path.basename(p) not in ("MANIFEST.sha256", "CLOSED", "UPLOADED", "session.json"))
    bag_meta = os.path.join(S, "bag", "metadata.yaml")
    clips = [json.loads(l) for l in open(os.path.join(S, "clips.jsonl"))] if os.path.exists(os.path.join(S, "clips.jsonl")) else []
    s["clips"] = {"moments": len(clips), "kept": sum(1 for c in clips if c.get("kept")), "by_reason": {r: sum(1 for c in clips if c["reasons"][0]["reason"] == r) for r in sorted({c["reasons"][0]["reason"] for c in clips})},
                  "bytes": sum(c.get("bytes", 0) for c in clips)}
    s["files"] = {"bag": len(glob.glob(S + "/bag/*.mcap")) + len(glob.glob(S + "/spine/*.mcap")), "video": len(glob.glob(S + "/video/*.mkv")) + len(glob.glob(S + "/clips/*/video/*.mkv")),
                  "audio": len(glob.glob(S + "/audio/*.wav")) + len(glob.glob(S + "/clips/*/audio/*.wav")),
                  "bytes": sum(os.path.getsize(p) for p in files), "bag_metadata": os.path.exists(bag_meta)}
    s["tags"] = sum(1 for _ in open(os.path.join(S, "events.jsonl"))) if os.path.exists(os.path.join(S, "events.jsonl")) else 0
    errs = {k: open(os.path.join(S, f".{k}.log")).read()[-600:] for k in ("bag", "heavy", "video", "audio", "watch", "clipper", "ring") if os.path.exists(os.path.join(S, f".{k}.log")) and os.path.getsize(os.path.join(S, f".{k}.log"))}
    if errs:
        s["recorder_logs_tail"] = errs
    write(os.path.join(S, "session.json"), s)
    with open(os.path.join(S, "MANIFEST.sha256"), "w") as m:
        for p in files + [os.path.join(S, "session.json")]:
            m.write(f"{sha256(p)}  {os.path.relpath(p, S)}\n")
    open(os.path.join(S, "CLOSED"), "w").write(iso() + "\n")
    print(f"[fsp-record] {s['clips']['kept']} of {s['clips']['moments']} moments kept as clips {s['clips']['by_reason']}; {s['files']['bag']} bag files, {s['files']['video']} video, {s['files']['audio']} audio, {s['tags']} tags, {s['files']['bytes'] / 1e9:.2f} GB, {s['duration_s'] / 3600:.2f} h")


def main():
    ap = argparse.ArgumentParser(); sub = ap.add_subparsers(dest="cmd", required=True)
    o = sub.add_parser("open"); o.add_argument("dir"); o.add_argument("--robot"); o.add_argument("--site", default=""); o.add_argument("--note", default="")
    o.add_argument("--topics", default=""); o.add_argument("--heavy", default=""); o.add_argument("--mode", default="clips"); o.add_argument("--split", type=int, default=300); o.add_argument("--mjpeg", default="")
    o.add_argument("--audio", default=""); o.add_argument("--audio-ch", type=int, default=6); o.add_argument("--audio-rate", type=int, default=16000); o.add_argument("--ubr", default="")
    e = sub.add_parser("event"); e.add_argument("dir"); e.add_argument("tag"); e.add_argument("arg", nargs="*")
    w = sub.add_parser("watch"); w.add_argument("dir"); w.add_argument("--min-free-gb", type=float, default=6); w.add_argument("--max-hours", type=float, default=8); w.add_argument("--stop", required=True)
    c = sub.add_parser("close"); c.add_argument("dir")
    a = ap.parse_args(); {"open": cmd_open, "event": cmd_event, "watch": cmd_watch, "close": cmd_close}[a.cmd](a)


if __name__ == "__main__":
    main()
