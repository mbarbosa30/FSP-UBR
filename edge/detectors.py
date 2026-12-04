"""Detectors: our model (ONNX through onnxruntime, or a colour stub) and the reference whose output we compare with.

Boxes leave this module normalised (0..1), as `{"label", "score", "box"}` dicts.

The ONNX decoders follow gym/compare.py (`decode_rfdetr_head`, `decode_yolo_head`) so a model scores the same here and in the
gym. A TensorRT plan is the next backend (it is built per JetPack and TensorRT version, see the design doc, ADR-8); it is
not implemented here because it cannot be tested on a laptop.
"""
from __future__ import annotations

import json
import os
import time
from typing import List, Optional

import numpy as np

from .common import Frame, det

MAX_DET = 100
_MEAN = np.array([0.485, 0.456, 0.406], np.float32)
_STD = np.array([0.229, 0.224, 0.225], np.float32)


# ------------------------------------------------------------------ stub (finds the synthetic colours)
def _classify(rgb: np.ndarray) -> dict:
    """label -> boolean mask, by chroma ratio so a darkened (night) frame still classifies."""
    f = rgb.astype(np.float32)
    mx = f.max(axis=2)
    ok = mx >= 22
    n = f / np.maximum(mx[..., None], 1)
    r, g, b = n[..., 0], n[..., 1], n[..., 2]
    return {
        "person": ok & (r >= .85) & (g <= .35) & (b <= .35),
        "vehicle": ok & (b >= .85) & (r <= .35) & (g <= .5),
        "animal": ok & (g >= .85) & (r <= .4) & (b <= .4),
        "anomaly": ok & (r >= .8) & (b >= .75) & (g <= .35),
        "fence_damage": ok & (r >= .85) & (g >= .8) & (b <= .35),
        "robot": ok & (g >= .85) & (b >= .85) & (r <= .35),
    }


class StubDetector:
    """Deterministic, model-free. One box per colour. For tests and the demo only: it measures nothing about a real model."""
    name = "stub"

    def __init__(self, labels=None, drop=(), rename=None, **_):
        self.drop, self.rename = set(drop or ()), dict(rename or {})

    def detect(self, frame: Frame) -> List[dict]:
        img = frame.image()
        h, w = img.shape[:2]
        luma = float(img.mean())
        night_factor = min(1.0, max(0.5, luma / 80.0))
        out = []
        for label, m in _classify(img).items():
            if int(m.sum()) < 40:
                continue
            ys, xs = np.nonzero(m)
            x1, x2, y1, y2 = xs.min(), xs.max() + 1, ys.min(), ys.max() + 1
            fill = float(m[y1:y2, x1:x2].mean())
            score = (0.4 + 0.55 * fill) * night_factor
            lab = label
            if label == "person" and (x2 - x1) > 1.2 * (y2 - y1):
                lab = "person_lying"
            if lab in self.drop:
                continue
            lab = self.rename.get(lab, lab)
            out.append(det(lab, score, (x1 / w, y1 / h, x2 / w, y2 / h)))
        return sorted(out, key=lambda d: -d["score"])


# ------------------------------------------------------------------ ONNX
def _resize(rgb: np.ndarray, w: int, h: int) -> np.ndarray:
    from PIL import Image
    return np.asarray(Image.fromarray(rgb).resize((w, h), Image.BILINEAR))


def blob_squash(rgb: np.ndarray, size: int) -> np.ndarray:
    t = _resize(rgb, size, size).astype(np.float32) / 255.0
    t = (t - _MEAN) / _STD
    return np.ascontiguousarray(t.transpose(2, 0, 1)[None], dtype=np.float32)


def blob_letterbox(rgb: np.ndarray, size: int):
    h, w = rgb.shape[:2]
    r = min(size / w, size / h)
    nw, nh = int(round(w * r)), int(round(h * r))
    px, py = (size - nw) // 2, (size - nh) // 2
    canvas = np.full((size, size, 3), 114, np.uint8)
    canvas[py:py + nh, px:px + nw] = _resize(rgb, nw, nh)
    return np.ascontiguousarray(canvas.astype(np.float32).transpose(2, 0, 1)[None] / 255.0), r, px, py


def decode_rfdetr(dets, logits, labels: List[str], min_score: float) -> List[dict]:
    dets, logits = np.asarray(dets, np.float32), np.asarray(logits, np.float32)
    dets = dets[0] if dets.ndim == 3 else dets
    logits = logits[0] if logits.ndim == 3 else logits
    used = min(len(labels), logits.shape[1])
    p = 1.0 / (1.0 + np.exp(-logits[:, :used]))
    flat = p.ravel()
    idx = np.argsort(-flat, kind="stable")[:MAX_DET]
    out = []
    for i in idx:
        s = float(flat[i])
        if s < min_score:
            break
        q, c = divmod(int(i), used)
        cx, cy, bw, bh = dets[q]
        box = [max(0.0, cx - bw / 2), max(0.0, cy - bh / 2), min(1.0, cx + bw / 2), min(1.0, cy + bh / 2)]
        out.append(det(labels[c], s, box))
    return out


def decode_nms_free(rows, labels: List[str], size: int, scale: float, px: float, py: float, w: int, h: int,
                    min_score: float) -> List[dict]:
    rows = np.asarray(rows, np.float32)
    rows = rows[0] if rows.ndim == 3 else rows
    out = []
    for r in rows:
        if r[4] < min_score:
            continue
        x1, y1, x2, y2 = (r[0] - px) / scale, (r[1] - py) / scale, (r[2] - px) / scale, (r[3] - py) / scale
        c = int(r[5])
        if 0 <= c < len(labels):
            out.append(det(labels[c], r[4], (max(0, x1 / w), max(0, y1 / h), min(1, x2 / w), min(1, y2 / h))))
    return out


class OnnxDetector:
    name = "onnx"

    def __init__(self, model: str, decoder: str = "rfdetr", labels: Optional[List[str]] = None, input_size: int = 640,
                 score_floor: float = 0.05, providers=("CPUExecutionProvider",), intra_op_threads: int = 1,
                 gpu_mem_limit_mb: int = 0, **_):
        import onnxruntime as ort
        so = ort.SessionOptions()
        so.intra_op_num_threads = int(intra_op_threads)    # a shadow job must not take every core
        so.inter_op_num_threads = 1
        prov = []
        for p in providers:
            if p not in ort.get_available_providers():
                continue
            if p == "CUDAExecutionProvider" and gpu_mem_limit_mb:
                prov.append((p, {"gpu_mem_limit": int(gpu_mem_limit_mb) * 1024 * 1024}))   # the GPU memory budget
            else:
                prov.append(p)
        if not prov:
            prov = ["CPUExecutionProvider"]
        self.s = ort.InferenceSession(model, sess_options=so, providers=prov)
        i = self.s.get_inputs()[0]
        self.inp, self.fp16 = i.name, "float16" in i.type
        hw = [d for d in i.shape[2:] if isinstance(d, int)]
        self.size = hw[0] if hw else int(input_size)
        self.outs = [o.name for o in self.s.get_outputs()]
        self.decoder, self.labels, self.floor = decoder, list(labels or []), float(score_floor)
        self.provider = self.s.get_providers()[0]

    def detect(self, frame: Frame) -> List[dict]:
        rgb = frame.image()
        h, w = rgb.shape[:2]
        if self.decoder == "rfdetr":
            blob = blob_squash(rgb, self.size)
        else:
            blob, scale, px, py = blob_letterbox(rgb, self.size)
        outs = self.s.run(self.outs, {self.inp: blob.astype(np.float16) if self.fp16 else blob})
        named = dict(zip(self.outs, [np.asarray(o, np.float32) for o in outs]))
        if self.decoder == "rfdetr":
            if "dets" in named and "labels" in named:
                d, l = named["dets"], named["labels"]
            else:
                d, l = list(named.values())[:2]
            return decode_rfdetr(d, l, self.labels, self.floor)
        return decode_nms_free(list(named.values())[0], self.labels, self.size, scale, px, py, w, h, self.floor)


# ------------------------------------------------------------------ the reference (what we compare against)
class Reference:
    """Reference detections for a frame, or None when there are none for it."""
    name = "none"

    def get(self, frame: Frame, own: Optional[List[dict]] = None) -> Optional[List[dict]]:
        return None


class JsonlReference(Reference):
    """A file of `{"seq": n, "dets": [...]}` or `{"t": epoch, "dets": [...]}` lines (for example UBR's detector output logged
    next to the same video). Boxes are normalised xyxy like ours."""
    name = "jsonl"

    def __init__(self, path: str, match: str = "seq", max_dt_s: float = 0.5, **_):
        self.rows = [json.loads(l) for l in open(path) if l.strip()]
        self.match, self.max_dt = match, max_dt_s
        self.by_seq = {r["seq"]: r["dets"] for r in self.rows if "seq" in r}
        self.times = sorted((r["t"], r["dets"]) for r in self.rows if "t" in r)

    def get(self, frame, own=None):
        if self.match == "seq":
            return self.by_seq.get(frame.seq)
        best = min(self.times, key=lambda x: abs(x[0] - frame.t), default=None)
        return best[1] if best and abs(best[0] - frame.t) <= self.max_dt else None


class DetectorReference(Reference):
    """A second model plays the reference (UBR's detector exported to ONNX, or the previous release of ours)."""
    name = "model"

    def __init__(self, detector):
        self.d = detector

    def get(self, frame, own=None):
        return self.d.detect(frame)


class TopicReference(Reference):
    """Detections the robot publishes as JSON in a std_msgs/String, read through RosbridgeAux. The topic UBR uses, if any,
    is an open question (docs/edge-shadow-ota.md); this only reads it."""
    name = "topic"

    def __init__(self, aux, max_dt_s: float = 0.5):
        self.aux, self.max_dt = aux, max_dt_s

    def get(self, frame, own=None):
        best = None
        for t, msg in self.aux.detections():
            if best is None or abs(t - frame.t) < abs(best[0] - frame.t):
                best = (t, msg)
        return best[1].get("dets") if best and abs(best[0] - frame.t) <= self.max_dt else None


def build_detector(spec: dict):
    kind = spec.get("kind", "stub")
    if kind == "stub":
        return StubDetector(drop=spec.get("stub_drop"), rename=spec.get("stub_rename"))
    if kind == "onnx":
        if not spec.get("model") or not os.path.exists(spec["model"]):
            raise FileNotFoundError(f"detector model not found: {spec.get('model')}")
        return OnnxDetector(**{k: v for k, v in spec.items() if k != "kind"} | {"model": spec["model"]})
    raise ValueError(f"unknown detector kind {kind}")


def build_reference(spec: dict, aux=None, detector_defaults: Optional[dict] = None) -> Reference:
    kind = spec.get("kind", "none")
    if kind == "none":
        return Reference()
    if kind == "jsonl":
        return JsonlReference(spec["path"], spec.get("match", "seq"), spec.get("max_dt_s", 0.5))
    if kind == "stub":
        return DetectorReference(StubDetector(drop=spec.get("stub_drop"), rename=spec.get("stub_rename")))
    if kind == "onnx":
        base = dict(detector_defaults or {})
        base.update({k: v for k, v in spec.items() if v is not None and k not in ("kind", "path", "match", "max_dt_s", "topic", "stub_drop", "stub_rename")})
        base["kind"] = "onnx"
        return DetectorReference(build_detector(base))
    if kind == "topic":
        if aux is None:
            raise ValueError("reference.kind topic needs aux.rosbridge_url and reference.topic")
        return TopicReference(aux, spec.get("max_dt_s", 0.5))
    raise ValueError(f"unknown reference kind {kind}")
