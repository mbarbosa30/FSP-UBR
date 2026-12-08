"""The shadow sidecar: read frames, run our detector next to the reference, log both, record clips on triggers.

    python -m edge.shadow --config edge/config.example.yaml --source demo.mp4 --state-dir /tmp/edge --gen-keys

What it will never do (design doc, ADR-1), and how that is enforced:
  * publish to a control, command or alert path: there is no publisher in this package. The rosbridge client can only send
    `subscribe` and `unsubscribe` (tests assert it); the MJPEG client only does a GET.
  * take the robot's resources: `nice 19`, `max_fps`, a `gpu_duty` share of wall time, a one-thread detector and a GPU memory cap.
  * run when told to stop: the kill switch is a file; the loop checks it before every frame, and SIGTERM/SIGINT stop it too.
  * hide itself: `status.json` says role=shadow and publishes=0 every few seconds.
Its only outputs are files under its own state folder.
"""
from __future__ import annotations

import argparse
import collections
import json
import os
import signal
import sys
import time
from typing import Callable, Optional

from . import __version__, config as C, sign
from .common import atomic_write, utc_compact
from .detectors import build_detector, build_reference
from .recorder import Recorder
from .sources import RosbridgeAux, Source, build_source
from .store import Store
from .triggers import apply_cooldown, evaluate, frame_features


class RotatingJsonl:
    def __init__(self, dir: str, max_mb: float, keep: int, prefix: str = "shadow"):
        self.dir, self.max, self.keep, self.prefix = os.path.abspath(os.path.expanduser(dir)), max_mb * 1024 * 1024, keep, prefix
        os.makedirs(self.dir, exist_ok=True)
        self.f, self.n = None, 0
        self._open()

    def _open(self):
        if self.f:
            self.f.close()
        self.path = os.path.join(self.dir, f"{self.prefix}-{utc_compact(time.time())}-{time.monotonic_ns() % 10**6:06d}.jsonl")
        self.f, self.n = open(self.path, "a", buffering=1), 0
        files = sorted(x for x in os.listdir(self.dir) if x.startswith(self.prefix) and x.endswith(".jsonl"))
        for old in files[:-self.keep]:
            os.remove(os.path.join(self.dir, old))

    def write(self, obj: dict) -> None:
        line = json.dumps(obj, separators=(",", ":")) + "\n"
        if self.n + len(line) > self.max:
            self._open()
        self.f.write(line)
        self.n += len(line)

    def close(self):
        if self.f:
            self.f.close()


class Shadow:
    def __init__(self, cfg: dict, source: Source, detector, reference, recorder: Recorder, aux=None, uploader=None,
                 clock: Callable[[], float] = time.time, perf: Callable[[], float] = time.perf_counter):
        self.cfg, self.source, self.det, self.ref, self.rec, self.aux, self.up = cfg, source, detector, reference, recorder, aux, uploader
        self.clock, self.perf = clock, perf
        s = cfg["shadow"]
        self.kill = os.path.expanduser(s["kill_switch_file"])
        self.status_file = os.path.expanduser(s["status_file"])
        self.min_dt = 1.0 / s["max_fps"] if s["max_fps"] else 0.0
        self.duty = max(0.01, min(1.0, s["gpu_duty"]))
        self.log = RotatingJsonl(s["log_dir"], s["log_max_mb"], s["log_keep"])
        self.stop_requested = False
        self.stats = {"frames_seen": 0, "frames_processed": 0, "events": 0, "triggers": collections.Counter(), "dropped_by_budget": 0}
        self.lat: collections.deque = collections.deque(maxlen=200)
        self._last_t = None
        self._next_allowed_t = None
        self._cool: dict = {}
        self._enq = 0
        self._t_start = clock()
        self._status_at = 0.0
        self._flag_path = os.path.expanduser(cfg["triggers"]["operator_flag"]["file"])
        self._static_ctx = dict(cfg["source"].get("context") or {})

    def request_stop(self, *_):
        self.stop_requested = True

    def _flag(self) -> Optional[dict]:
        """The operator flag is a file; reading it consumes it. Its content (a note) goes into the event."""
        try:
            txt = open(self._flag_path).read().strip()
        except OSError:
            return None
        try:
            os.remove(self._flag_path)
        except OSError:
            pass
        return {"note": txt[:200]}

    def _status(self, final: bool = False, reason: str = "") -> None:
        now = self.clock()
        wall = max(1e-6, now - self._t_start)
        lat = sorted(self.lat)
        s = {"role": "shadow", "publishes": 0, "version": __version__, "release_version": os.environ.get("FSP_RELEASE_VERSION"),
            "model_sha256": os.environ.get("FSP_MODEL_SHA256"), "pid": os.getpid(), "updated": now, "started": self._t_start,
             "running": not final, "stop_reason": reason or None, "robot_id": self.cfg["robot_id"], "label": self.cfg["label"],
             "frames_seen": self.stats["frames_seen"], "frames_processed": self.stats["frames_processed"],
             "fps": round(self.stats["frames_processed"] / wall, 3),
             "p95_latency_ms": round(lat[int(0.95 * (len(lat) - 1))] * 1000, 1) if lat else None,
             "restarts": int(os.environ.get("EDGE_RESTARTS", "0")), "events": self.stats["events"],
             "triggers": dict(self.stats["triggers"]), "ring_bytes": self.rec.ring.bytes,
             "rate_limited": self.rec.dropped_rate_limited, "detector": getattr(self.det, "name", "?"),
             "reference": getattr(self.ref, "name", "?")}
        atomic_write(self.status_file, json.dumps(s, indent=1).encode(), 0o644)

    def process(self, frame) -> None:
        """One frame through the whole pipeline. Separate from run() so tests can drive it."""
        self.stats["frames_seen"] += 1
        if self.aux:
            for ch, t, msg in self.aux.drain():
                self.rec.push_msg(ch, t, msg)
        self.rec.push_frame(frame)                                    # every frame is recorded; only some are detected
        if self._last_t is not None and frame.t - self._last_t < self.min_dt * 0.9:
            return
        if self._next_allowed_t is not None and frame.t < self._next_allowed_t:
            self.stats["dropped_by_budget"] += 1                      # the GPU duty budget: skip, never queue up
            return
        t0 = self.perf()
        own = self.det.detect(frame)
        ref = self.ref.get(frame, own)
        dt = self.perf() - t0
        self._last_t = frame.t
        self._next_allowed_t = frame.t + dt * (1.0 / self.duty - 1.0)
        self.lat.append(dt)
        ctx = {**self._static_ctx, **frame.meta, **(self.aux.context() if self.aux else {})}
        meta = {**frame_features(frame.image()), "context": ctx}
        rec = {"seq": frame.seq, "t": round(frame.t, 3), "own": own, "ref": ref, "meta": meta,
               "latency_ms": round(dt * 1000, 2)}
        self.log.write(rec)
        self.stats["frames_processed"] += 1
        self.rec.push_msg("/detections/own", frame.t, {"seq": frame.seq, "dets": own})
        if ref is not None:
            self.rec.push_msg("/detections/ref", frame.t, {"seq": frame.seq, "dets": ref})
        trig = evaluate(rec, self.cfg["triggers"], self._flag())
        trig, self._cool = apply_cooldown(trig, self._cool, frame.t, self.cfg["triggers"])
        for t in trig:
            self.stats["triggers"][t["kind"]] += 1
        self.rec.trigger(trig, frame.t)
        self._after_events()

    def _after_events(self) -> None:
        """Count and queue every event that closed since the last call (idempotent)."""
        for eid in self.rec.events[self._enq:]:
            self.stats["events"] += 1
            if self.up:
                self.up.enqueue_event(eid)
        self._enq = len(self.rec.events)

    def run(self) -> dict:
        s = self.cfg["shadow"]
        reason = "source ended"
        try:
            for frame in self.source.frames():
                if os.path.exists(self.kill):
                    reason = "kill switch"
                    break
                if self.stop_requested:
                    reason = "signal"
                    break
                self.process(frame)
                self._after_events()
                if self.clock() - self._status_at >= s["status_every_s"]:
                    self._status_at = self.clock()
                    self._status()
                if s["max_frames"] and self.stats["frames_seen"] >= s["max_frames"]:
                    reason = "max frames"
                    break
        finally:
            self.rec.flush()
            self._after_events()
            self.source.close()
            self._status(final=True, reason=reason)
            self.log.close()
        return {"reason": reason, **{k: (dict(v) if isinstance(v, collections.Counter) else v) for k, v in self.stats.items()},
                "events_written": list(self.rec.events), "log": self.log.path}


def rebase_state(cfg: dict, state_dir: str, keys: bool = False) -> dict:
    """Point every `edge-state/...` path at `state_dir` (so a demo or a test never writes outside one folder).
    With `keys`, or when `<state_dir>/keys` already exists, the signing and store keys live there too (demos only)."""
    state_dir = os.path.abspath(state_dir)

    def fix(v):
        if isinstance(v, str) and v.startswith("edge-state/"):
            return os.path.join(state_dir, v[len("edge-state/"):])
        if isinstance(v, dict):
            return {k: fix(x) for k, x in v.items()}
        return v
    out = fix(cfg)
    if keys or os.path.isdir(os.path.join(state_dir, "keys")):
        out["signing"]["key_dir"] = os.path.join(state_dir, "keys")
        out["store"]["key_file"] = os.path.join(state_dir, "keys", "store.key")
    return out


def build(cfg: dict, ws_factory=None, source: Optional[Source] = None, uploader: bool = True) -> Shadow:
    sg = cfg["signing"]
    ks = sign.KeyStore(sg["key_dir"])
    if not ks.exists() and sg["generate_if_missing"]:
        ks.generate()
    if not ks.exists() and sg["required"]:
        raise SystemExit(f"no signing key in {ks.dir}: provision one, or pass --gen-keys for a demo. "
                         "Refusing to start without signing (signing.required).")
    chain = sign.Chain(os.path.join(os.path.dirname(os.path.expanduser(cfg["store"]["dir"])), "chain.jsonl"))
    st = cfg["store"]
    store = Store(st["dir"], st["key_file"], st["retention_days"], st["max_mb"], st["chunk_kb"], st["generate_key_if_missing"], chain)
    aux = None
    a = cfg["aux"]
    ref_spec = cfg["reference"]
    if a["rosbridge_url"]:
        aux = RosbridgeAux(a["rosbridge_url"], a["odom_topic"], a["camera_info_topic"], a["events_topic"],
                           ref_spec["topic"] if ref_spec["kind"] == "topic" else None, ws_factory).start()
    det = build_detector(cfg["detector"])
    ref = build_reference(ref_spec, aux, cfg["detector"])
    rec = Recorder(cfg, store, ks if ks.exists() else None, chain, cfg["robot_id"], cfg["label"], cfg["camera_info"],
                   sg["required"], retention_days=st["retention_days"])
    up = None
    if uploader:
        from .uploader import Uploader
        up = Uploader(cfg, store)
    return Shadow(cfg, source or build_source(cfg, ws_factory), det, ref, rec, aux, up)


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(prog="python -m edge.shadow", description=__doc__.split("\n")[0])
    ap.add_argument("--config", help="YAML (see edge/config.example.yaml)")
    ap.add_argument("--source", help="synthetic | a video file | http(s)://.../clean | ws://host:9090 (rosbridge image topic)")
    ap.add_argument("--reference-jsonl", help="reference detections to compare with (JSON lines)")
    ap.add_argument("--state-dir", help="put every edge-state/ path here")
    ap.add_argument("--max-frames", type=int)
    ap.add_argument("--realtime", action="store_true", help="pace a video or synthetic source at its frame rate")
    ap.add_argument("--rosbridge", help="ws://host:9090: read odometry and events from the simulator's ROS 2 bridge")
    ap.add_argument("--gen-keys", action="store_true", help="demo only: create the signing and store keys if missing")
    ap.add_argument("--label", choices=["SIM", "FIELD"])
    a = ap.parse_args(argv)
    cfg = C.load(a.config)
    if a.source:
        s = cfg["source"]
        if a.source == "synthetic":
            s["kind"] = "synthetic"
        elif a.source.startswith(("http://", "https://")):
            s.update(kind="mjpeg", url=a.source)
        elif a.source.startswith("ws://") or a.source.startswith("wss://"):
            s.update(kind="rosbridge", url=a.source)
        else:
            s.update(kind="video", path=a.source)
    if a.reference_jsonl:
        cfg["reference"].update(kind="jsonl", path=a.reference_jsonl)
    if a.max_frames:
        cfg["shadow"]["max_frames"] = a.max_frames
    if a.realtime:
        cfg["source"]["realtime"] = True
    if a.rosbridge:
        cfg["aux"]["rosbridge_url"] = a.rosbridge
    if a.gen_keys:
        cfg["signing"]["generate_if_missing"] = True
        cfg["store"]["generate_key_if_missing"] = True
    if a.label:
        cfg["label"] = a.label
    if a.state_dir:
        cfg = rebase_state(cfg, a.state_dir, keys=a.gen_keys)      # a demo keeps its keys in its own folder, not in ~
    try:
        os.nice(int(cfg["shadow"]["nice"]))
    except (OSError, AttributeError):
        pass
    sh = build(cfg)
    signal.signal(signal.SIGTERM, sh.request_stop)
    signal.signal(signal.SIGINT, sh.request_stop)
    res = sh.run()
    print(json.dumps(res, indent=1, default=str))
    return 0


if __name__ == "__main__":
    sys.exit(main())
