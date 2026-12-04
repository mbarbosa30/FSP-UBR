"""Event recorder: a time-based ring buffer, and an MCAP clip with pre and post roll when a trigger fires.

Frames go into the ring as they arrive (original JPEG bytes, no re-encoding), together with our detections, the reference's
detections and any odometry the aux channel brings. A trigger opens an event: the ring's last `pre_s` seconds are copied,
frames and messages keep being added until `post_s` after the last trigger (at most `max_event_s` after the first), then the
event is closed: MCAP written, hashed, manifest signed, chain entry appended, clip encrypted into the store.

Time is the frames' own timestamps, so replaying a video gives the same clips as a live run.

MCAP channels (JSON messages): /camera/compressed (foxglove.CompressedImage), /camera_info (sensor_msgs/CameraInfo),
/odom (nav_msgs/Odometry, as given), /detections/own and /detections/ref (fsp.edge.Detections), /event (fsp.edge.Trigger).
Foxglove Studio opens the file directly.
"""
from __future__ import annotations

import base64
import collections
import json
import os
import time
from typing import Callable, Deque, Dict, List, Optional

from . import __version__
from .common import Frame, atomic_write, canonical, sha256_file, utc_compact, utc_iso

JSON_SCHEMAS = {
    "foxglove.CompressedImage": {"type": "object", "properties": {
        "timestamp": {"type": "object", "properties": {"sec": {"type": "integer"}, "nsec": {"type": "integer"}}},
        "frame_id": {"type": "string"}, "data": {"type": "string", "contentEncoding": "base64"}, "format": {"type": "string"}}},
    "sensor_msgs/CameraInfo": {"type": "object", "properties": {
        "frame_id": {"type": "string"}, "width": {"type": "integer"}, "height": {"type": "integer"},
        "K": {"type": "array", "items": {"type": "number"}}, "known": {"type": "boolean"}}},
    "nav_msgs/Odometry": {"type": "object"},
    "fsp.edge.Detections": {"type": "object", "properties": {"seq": {"type": "integer"}, "dets": {"type": "array"}}},
    "fsp.edge.Trigger": {"type": "object", "properties": {"kind": {"type": "string"}, "priority": {"type": "integer"}, "detail": {"type": "object"}}},
}
CHANNELS = {"/camera/compressed": "foxglove.CompressedImage", "/camera_info": "sensor_msgs/CameraInfo", "/odom": "nav_msgs/Odometry",
            "/detections/own": "fsp.edge.Detections", "/detections/ref": "fsp.edge.Detections", "/event": "fsp.edge.Trigger"}


class Ring:
    """Items are (channel, t, payload, size). Eviction keeps the last `span_s` seconds before the newest item, and at most `max_bytes`."""

    def __init__(self, span_s: float, max_bytes: int):
        self.span, self.max_bytes, self.items, self.bytes = span_s, max_bytes, collections.deque(), 0

    def add(self, ch: str, t: float, payload, size: int) -> None:
        self.items.append((ch, t, payload, size))
        self.bytes += size
        while self.items and (self.items[0][1] < t - self.span or self.bytes > self.max_bytes):
            self.bytes -= self.items.popleft()[3]

    def snapshot(self, t_from: float) -> list:
        return [i for i in self.items if i[1] >= t_from]


class Open:
    def __init__(self, t: float, items: list, triggers: List[dict], pre: float, post: float, max_event: float):
        self.t0, self.items, self.triggers = t, items, [{**x, "t": t} for x in triggers]
        self.start, self.end, self.hard_end = t - pre, t + post, t + max_event


class Recorder:
    def __init__(self, cfg: dict, store, keystore=None, chain=None, robot_id: str = "unset", label: str = "SIM",
                 camera_info: Optional[dict] = None, sign_required: bool = True, clock: Callable[[], float] = time.time,
                 retention_days: float = 30):
        r = cfg["recorder"]
        self.pre, self.post, self.max_event = r["pre_s"], r["post_s"], r["max_event_s"]
        self.max_per_hour = r["max_events_per_hour"]
        self.work = os.path.abspath(os.path.expanduser(r["dir"]))
        os.makedirs(self.work, exist_ok=True)
        self.ring = Ring(self.pre + 1.0, int(r["ring_max_mb"] * 1024 * 1024))
        self.store, self.keystore, self.chain = store, keystore, chain
        self.robot_id, self.label, self.sign_required, self.clock = robot_id, label, sign_required, clock
        self.retention_days = retention_days
        ci = camera_info or {}
        self.camera_info = {"frame_id": ci.get("frame_id", "camera"), "width": ci.get("width", 0), "height": ci.get("height", 0),
                            "K": [ci.get("fx", 0.0), 0, ci.get("cx", 0.0), 0, ci.get("fy", 0.0), ci.get("cy", 0.0), 0, 0, 1],
                            "known": bool(ci.get("width"))}
        self.open: Optional[Open] = None
        self.opened_at: Deque[float] = collections.deque()
        self.events: List[str] = []
        self.dropped_rate_limited = 0
        self._n = 0

    # ---- feeding
    def push_frame(self, frame: Frame) -> None:
        self._add("/camera/compressed", frame.t, {"timestamp": {"sec": int(frame.t), "nsec": int((frame.t % 1) * 1e9)},
                                                  "frame_id": self.camera_info["frame_id"],
                                                  "data": base64.b64encode(frame.jpeg).decode(), "format": "jpeg"}, len(frame.jpeg))
        self._maybe_close(frame.t)

    def push_msg(self, channel: str, t: float, msg: dict) -> None:
        self._add(channel, t, msg, len(json.dumps(msg)))

    def _add(self, ch, t, payload, size):
        self.ring.add(ch, t, payload, size)
        if self.open and t <= self.open.end:
            self.open.items.append((ch, t, payload, size))

    def _maybe_close(self, t: float) -> None:
        if self.open and t > self.open.end:
            self.close_event()

    # ---- triggers
    def trigger(self, triggers: List[dict], t: float) -> Optional[str]:
        """Open an event or extend the open one. Returns 'opened', 'extended', 'rate_limited' or None (nothing to do)."""
        if not triggers:
            return None
        if self.open:
            self.open.triggers += [{**x, "t": t} for x in triggers]
            self.open.end = min(max(self.open.end, t + self.post), self.open.hard_end)
            for x in triggers:
                self.push_msg("/event", t, {"kind": x["kind"], "priority": x["priority"], "detail": x["detail"]})
            return "extended"
        while self.opened_at and t - self.opened_at[0] > 3600:
            self.opened_at.popleft()
        if len(self.opened_at) >= self.max_per_hour and min(x["priority"] for x in triggers) > 0:
            self.dropped_rate_limited += 1          # an operator flag (priority 0) is never rate limited
            return "rate_limited"
        self.opened_at.append(t)
        self.open = Open(t, self.ring.snapshot(t - self.pre), triggers, self.pre, self.post, self.max_event)
        for x in triggers:
            self.push_msg("/event", t, {"kind": x["kind"], "priority": x["priority"], "detail": x["detail"]})
        return "opened"

    # ---- closing
    def close_event(self) -> Optional[str]:
        ev = self.open
        if not ev:
            return None
        self.open = None
        self._n += 1
        kind = min(ev.triggers, key=lambda x: x["priority"])["kind"]
        event_id = f"{utc_compact(ev.t0)}-{self._n:04d}-{kind}"
        items = sorted((i for i in ev.items if ev.start <= i[1] <= ev.end), key=lambda i: i[1])
        mcap_name = f"{event_id}.mcap"
        mcap_path = os.path.join(self.work, mcap_name)
        counts = self._write_mcap(mcap_path, items, ev)
        files = [{"name": mcap_name, "sha256": sha256_file(mcap_path), "bytes": os.path.getsize(mcap_path)}]
        head = self.chain.head() if self.chain else None
        manifest = {
            "schema": "fsp.edge.event/0.1", "event_id": event_id, "robot_id": self.robot_id, "label": self.label,
            "created": utc_iso(self.clock()),
            "trigger_t": ev.t0, "window": {"start": ev.start, "end": ev.end, "pre_s": self.pre, "post_s": self.post},
            "triggers": ev.triggers, "priority": min(x["priority"] for x in ev.triggers), "kind": kind,
            "counts": counts, "camera_info_known": self.camera_info["known"], "files": files,
            "retention_until": utc_iso(self.clock() + self.retention_days * 86400),
            "software": {"edge": __version__}, "chain_prev": head,
        }
        mpath = os.path.join(self.work, f"{event_id}.event.json")
        atomic_write(mpath, json.dumps(manifest, indent=1, sort_keys=True).encode(), 0o600)
        sig_path, signed, key_id = None, False, None
        seed = self.keystore.seed() if self.keystore else None
        if seed is not None:
            from . import sign
            s = sign.sign_file(mpath, seed, mpath + ".sig")
            sig_path, signed, key_id = mpath + ".sig", True, s["key_id"]
        elif self.sign_required:
            raise RuntimeError("signing is required but no key is available; refusing to write an unsigned event")
        if self.chain:
            self.chain.append("edge.event", sha256_file(mpath), event_id, self.label,
                              {"signed": signed, **({"key_id": key_id} if key_id else {})})
        self.store.put_event(event_id, [mcap_path], mpath, sig_path)
        self.events.append(event_id)
        return event_id

    def flush(self) -> Optional[str]:
        return self.close_event()

    def _write_mcap(self, path: str, items: list, ev: Open) -> Dict[str, int]:
        from mcap.writer import Writer
        counts: Dict[str, int] = collections.Counter()
        with open(path, "wb") as f:
            w = Writer(f)
            w.start(profile="", library=f"fsp-edge/{__version__}")
            cid = {}
            for ch, schema in CHANNELS.items():
                sid = w.register_schema(name=schema, encoding="jsonschema", data=json.dumps(JSON_SCHEMAS[schema]).encode())
                cid[ch] = w.register_channel(topic=ch, message_encoding="json", schema_id=sid)
            t0 = int(ev.start * 1e9)
            w.add_message(cid["/camera_info"], log_time=t0, publish_time=t0, data=json.dumps(self.camera_info).encode())
            counts["/camera_info"] += 1
            for ch, t, payload, _ in items:
                if ch not in cid:                      # an aux topic we have no schema for: keep it, as an odom-like object
                    sid = w.register_schema(name="json/object", encoding="jsonschema", data=b'{"type":"object"}')
                    cid[ch] = w.register_channel(topic=ch, message_encoding="json", schema_id=sid)
                ns = int(t * 1e9)
                w.add_message(cid[ch], log_time=ns, publish_time=ns, data=json.dumps(payload).encode())
                counts[ch] += 1
            w.finish()
        return dict(counts)
