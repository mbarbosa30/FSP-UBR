"""Frame sources and read-only side channels. Nothing in this file can publish: the rosbridge client below has no
publish or advertise method, and a test asserts the only operations it ever sends are subscribe and unsubscribe.

  SyntheticSource   built-in scenario (tests, demo)
  VideoSource       any file ffmpeg reads; frames come out as the original JPEG-encoded stills
  MjpegSource       an HTTP(S) multipart MJPEG stream. On a UBR rover read `/clean` (no boxes burned in), never `/stream`
                    (robot-brain shared/rover/brain/camera/preview.py:8-9, scripts/label_stream.py:12)
  RosbridgeImageSource  sensor_msgs/CompressedImage over a rosbridge websocket (the simulator's ROS 2 bridge)
  RosbridgeAux      odometry, camera_info and event topics for the clips
"""
from __future__ import annotations

import base64
import collections
import json
import shutil
import ssl
import subprocess
import threading
import time
import urllib.request
from typing import Callable, Iterator, Optional

from .common import Frame, to_jpeg

SOI, EOI = b"\xff\xd8", b"\xff\xd9"


def split_jpegs(chunks: Iterator[bytes]) -> Iterator[bytes]:
    """Cut a byte stream of concatenated or multipart-wrapped JPEGs into frames (boundary text is ignored)."""
    buf = b""
    for c in chunks:
        buf += c
        while True:
            s = buf.find(SOI)
            if s < 0:
                buf = buf[-1:] if buf else b""
                break
            e = buf.find(EOI, s + 2)
            if e < 0:
                buf = buf[s:]
                break
            yield buf[s:e + 2]
            buf = buf[e + 2:]


class Source:
    def frames(self) -> Iterator[Frame]:  # pragma: no cover
        raise NotImplementedError

    def close(self) -> None:
        pass


class SyntheticSource(Source):
    def __init__(self, fps: float = 5.0, seconds: float = 60.0, base_time: Optional[float] = None, realtime: bool = False,
                 context: Optional[dict] = None, size=(320, 240), scenario=None):
        self.fps, self.n, self.size, self.scenario = fps, int(seconds * fps), size, scenario
        self.base = time.time() if base_time is None else base_time
        self.realtime, self.context = realtime, context or {}

    def frames(self):
        from . import synth
        t0 = time.monotonic()
        for i in range(self.n):
            if self.realtime:
                lag = i / self.fps - (time.monotonic() - t0)
                if lag > 0:
                    time.sleep(lag)
            yield Frame(i, self.base + i / self.fps, to_jpeg(synth.render(i, self.fps, self.size, self.scenario)),
                        dict(self.context))


class VideoSource(Source):
    def __init__(self, path: str, fps: Optional[float] = None, base_time: Optional[float] = None, realtime: bool = False,
                 context: Optional[dict] = None):
        if not shutil.which("ffmpeg"):
            raise SystemExit("ffmpeg not found: needed to read video files (apt install ffmpeg)")
        self.path, self.base, self.realtime, self.context = path, time.time() if base_time is None else base_time, realtime, context or {}
        self.fps = fps or self._probe_fps() or 5.0
        self._p: Optional[subprocess.Popen] = None

    def _probe_fps(self) -> Optional[float]:
        if not shutil.which("ffprobe"):
            return None
        try:
            out = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=r_frame_rate",
                                  "-of", "csv=p=0", self.path], capture_output=True, text=True, timeout=20).stdout.strip()
            a, _, b = out.partition("/")
            return float(a) / float(b or 1)
        except Exception:
            return None

    def frames(self):
        cmd = ["ffmpeg", "-v", "error", "-i", self.path, "-an", "-f", "image2pipe", "-c:v", "mjpeg", "-q:v", "3", "-"]
        self._p = subprocess.Popen(cmd, stdout=subprocess.PIPE)
        t0 = time.monotonic()
        try:
            for i, jpg in enumerate(split_jpegs(iter(lambda: self._p.stdout.read(65536), b""))):
                if self.realtime:
                    lag = i / self.fps - (time.monotonic() - t0)
                    if lag > 0:
                        time.sleep(lag)
                yield Frame(i, self.base + i / self.fps, jpg, dict(self.context))
        finally:
            self.close()

    def close(self):
        if self._p and self._p.poll() is None:
            self._p.kill()
        if self._p:
            self._p.wait()


class MjpegSource(Source):
    def __init__(self, url: str, verify_tls: bool = True, timeout: float = 10.0, context: Optional[dict] = None,
                 clock: Callable[[], float] = time.time):
        self.url, self.timeout, self.context, self.clock = url, timeout, context or {}, clock
        self.ctx = None
        if url.startswith("https") and not verify_tls:
            self.ctx = ssl.create_default_context()
            self.ctx.check_hostname = False
            self.ctx.verify_mode = ssl.CERT_NONE
        self._resp = None

    def frames(self):
        """Reconnect on transient disconnects; frame timestamps are receive times, not camera capture times."""
        sequence, failures = 0, 0
        while failures < 5:
            req = urllib.request.Request(self.url, headers={"User-Agent": "fsp-edge-shadow/0.1"})
            try:
                self._resp = urllib.request.urlopen(req, timeout=self.timeout, context=self.ctx)
                clean_eof = True
                for jpg in split_jpegs(iter(lambda: self._resp.read(16384), b"")):
                    received = self.clock()
                    yield Frame(sequence, received, jpg, {**self.context, "timestamp_source": "arrival",
                                "received_at": received, "source_sequence": sequence, "reconnect_count": failures})
                    sequence += 1
            except (OSError, TimeoutError, urllib.error.URLError):
                failures += 1
                clean_eof = False
            finally:
                self.close()
            if clean_eof:
                return  # the stream ended cleanly (server closed it); do not re-request the same frames
            if failures < 5:
                time.sleep(min(8.0, 0.5 * (2 ** (failures - 1))))

    def close(self):
        if self._resp:
            try:
                self._resp.close()
            except Exception:
                pass


# ------------------------------------------------------------------ rosbridge (subscribe only)
class RosbridgeClient:
    """A minimal rosbridge v2 client that can only subscribe. `ws_factory(url)` returns an object with send/recv/close
    (websocket-client's WebSocket), injected in tests."""

    ALLOWED_OPS = ("subscribe", "unsubscribe")

    def __init__(self, url: str, ws_factory: Optional[Callable] = None, timeout: float = 5.0):
        if ws_factory is None:
            import websocket  # pip install websocket-client
            ws_factory = lambda u: websocket.create_connection(u, timeout=timeout)  # noqa: E731
        self.ws = ws_factory(url)

    def subscribe(self, topic: str, type_: Optional[str] = None, throttle_ms: int = 0) -> None:
        msg = {"op": "subscribe", "topic": topic, "queue_length": 1, "throttle_rate": throttle_ms}
        if type_:
            msg["type"] = type_
        self.ws.send(json.dumps(msg))

    def messages(self) -> Iterator[tuple]:
        while True:
            raw = self.ws.recv()
            if raw in (None, ""):
                return
            try:
                m = json.loads(raw)
            except ValueError:
                continue
            if m.get("op") == "publish":      # a message FROM the robot or simulator, delivered to us
                yield m["topic"], m.get("msg", {})

    def close(self) -> None:
        try:
            self.ws.close()
        except Exception:
            pass


class RosbridgeImageSource(Source):
    """Frames from a CompressedImage topic. The FSP simulator's bridge does not publish images yet
    (docs/integration-spec.md lists scan, imu, odom, fix, tf and diagnostics), so today this needs a robot or a bag player."""

    def __init__(self, url: str, topic: str, ws_factory: Optional[Callable] = None, context: Optional[dict] = None):
        self.cli, self.topic, self.context = RosbridgeClient(url, ws_factory), topic, context or {}

    def frames(self):
        self.cli.subscribe(self.topic, "sensor_msgs/CompressedImage")
        i = 0
        for topic, msg in self.cli.messages():
            if topic != self.topic or "data" not in msg:
                continue
            st = msg.get("header", {}).get("stamp", {})
            t = st.get("sec", 0) + st.get("nanosec", st.get("nsec", 0)) / 1e9 if st else time.time()
            yield Frame(i, t or time.time(), base64.b64decode(msg["data"]), dict(self.context))
            i += 1

    def close(self):
        self.cli.close()


class RosbridgeAux:
    """Odometry, camera_info and events, read on a background thread. `drain()` hands the new odometry messages to the
    ring buffer; `context()` gives the latest event hints (weather); `camera_info()` the latest camera_info."""

    def __init__(self, url: str, odom_topic: Optional[str] = None, camera_info_topic: Optional[str] = None,
                 events_topic: Optional[str] = None, detections_topic: Optional[str] = None,
                 ws_factory: Optional[Callable] = None):
        self.cli = RosbridgeClient(url, ws_factory)
        self.topics = {"odom": odom_topic, "camera_info": camera_info_topic, "events": events_topic, "dets": detections_topic}
        self._q = collections.deque(maxlen=2000)
        self._ctx: dict = {}
        self._ci: Optional[dict] = None
        self._dets: collections.deque = collections.deque(maxlen=50)
        self._th: Optional[threading.Thread] = None

    def start(self) -> "RosbridgeAux":
        types = {"odom": "nav_msgs/Odometry", "camera_info": "sensor_msgs/CameraInfo", "events": "std_msgs/String",
                 "dets": "std_msgs/String"}
        for k, topic in self.topics.items():
            if topic:
                self.cli.subscribe(topic, types[k])
        self._th = threading.Thread(target=self._run, daemon=True)
        self._th.start()
        return self

    def _run(self):
        by_topic = {v: k for k, v in self.topics.items() if v}
        try:
            for topic, msg in self.cli.messages():
                self.handle(by_topic.get(topic), msg)
        except Exception:
            pass

    def handle(self, kind: Optional[str], msg: dict) -> None:
        now = time.time()
        if kind == "odom":
            self._q.append(("/odom", now, msg))
        elif kind == "camera_info":
            self._ci = msg
        elif kind == "events":
            try:
                self._ctx.update(json.loads(msg.get("data", "{}")))
            except ValueError:
                pass
        elif kind == "dets":
            try:
                self._dets.append((now, json.loads(msg.get("data", "{}"))))
            except ValueError:
                pass

    def drain(self) -> list:
        out = []
        while self._q:
            out.append(self._q.popleft())
        return out

    def context(self) -> dict:
        return dict(self._ctx)

    def camera_info(self) -> Optional[dict]:
        return self._ci

    def detections(self) -> list:
        return list(self._dets)

    def close(self):
        self.cli.close()


def build_source(cfg: dict, ws_factory: Optional[Callable] = None) -> Source:
    s = cfg["source"]
    kind = s["kind"]
    ctx = s.get("context") or {}
    if kind == "synthetic":
        return SyntheticSource(s["fps"] or 5.0, 60.0, s["base_time"], s["realtime"], ctx)
    if kind == "video":
        return VideoSource(s["path"], s["fps"], s["base_time"], s["realtime"], ctx)
    if kind == "mjpeg":
        return MjpegSource(s["url"], s["verify_tls"], context=ctx)
    if kind == "rosbridge":
        return RosbridgeImageSource(s["url"], s["topic"], ws_factory, ctx)
    raise ValueError(f"unknown source kind {kind}")
