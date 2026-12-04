"""Shared types and small helpers. No third-party imports except Pillow and numpy, both lazy."""
from __future__ import annotations

import datetime
import hashlib
import io
import json
import os
import time
from dataclasses import dataclass, field
from typing import Any, Optional


def utc_iso(t: Optional[float] = None) -> str:
    t = time.time() if t is None else t
    return datetime.datetime.fromtimestamp(t, datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def utc_compact(t: float) -> str:
    return datetime.datetime.fromtimestamp(t, datetime.timezone.utc).strftime("%Y%m%dT%H%M%SZ")


def canonical(obj: Any) -> bytes:
    """Same canonical JSON as gym/provenance.py, so chains and manifests are compatible."""
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()


def sha256_bytes(b: bytes) -> str:
    return hashlib.sha256(b).hexdigest()


def sha256_file(path: str, chunk: int = 1 << 20) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for b in iter(lambda: f.read(chunk), b""):
            h.update(b)
    return h.hexdigest()


def atomic_write(path: str, data: bytes, mode: int = 0o600) -> None:
    """Write then rename, so a power cut never leaves a half file under the final name."""
    d = os.path.dirname(os.path.abspath(path))
    os.makedirs(d, exist_ok=True)
    tmp = f"{path}.tmp{os.getpid()}"
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, mode)
    with os.fdopen(fd, "wb") as f:
        f.write(data)
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp, path)


@dataclass
class Frame:
    """One camera frame. `jpeg` is the original bytes, so clips never re-encode (and never lose quality)."""
    seq: int
    t: float                     # capture time, epoch seconds (the source's clock; replay uses media time + base)
    jpeg: bytes
    meta: dict = field(default_factory=dict)   # source hints: {"weather": "rain"}, {"camera_info": {...}}
    _img: Any = field(default=None, repr=False, compare=False)

    def image(self):
        """RGB uint8 array (H, W, 3). Decoded once, lazily."""
        if self._img is None:
            import numpy as np
            from PIL import Image
            self._img = np.asarray(Image.open(io.BytesIO(self.jpeg)).convert("RGB"))
        return self._img

    @property
    def size(self):
        h, w = self.image().shape[:2]
        return w, h


def to_jpeg(rgb, quality: int = 85) -> bytes:
    from PIL import Image
    buf = io.BytesIO()
    Image.fromarray(rgb).save(buf, format="JPEG", quality=quality)
    return buf.getvalue()


def det(label: str, score: float, box, **extra) -> dict:
    """A detection: normalised xyxy box (0..1), so logs do not depend on the model's input size."""
    return {"label": label, "score": round(float(score), 4), "box": [round(float(v), 4) for v in box], **extra}


def iou(a, b) -> float:
    ix1, iy1, ix2, iy2 = max(a[0], b[0]), max(a[1], b[1]), min(a[2], b[2]), min(a[3], b[3])
    inter = max(0.0, ix2 - ix1) * max(0.0, iy2 - iy1)
    ua = max(0.0, a[2] - a[0]) * max(0.0, a[3] - a[1]) + max(0.0, b[2] - b[0]) * max(0.0, b[3] - b[1]) - inter
    return inter / ua if ua > 0 else 0.0
