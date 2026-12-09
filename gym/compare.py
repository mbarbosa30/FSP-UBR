#!/usr/bin/env python3
"""Compare detectors on the same held-out frames. Every number is labelled SIM (synthetic) or, with --label FIELD or a
FIELD dataset card in --data, FIELD (real robot frames; gym/field_eval.sh). Nothing is posted by this script.

    python compare.py --config compare.models.yaml --out runs/compare-1
    python compare.py --data ~/fsp-coco --model ours=run/checkpoint_best_total.pth:classmaps/ours-7.yaml \\
                      --model ref=/private/ref.onnx:classmaps/local/ref.yaml

Loads N models (.pth RF-DETR checkpoint, .onnx, .plan/.engine TensorRT), runs each on the test split of a COCO folder
made by fsp_to_coco.py, maps every model's classes onto the dataset's classes with a YAML class map, and reports:

  * mAP50 (IoU 0.5, all-point AP) per model: over the classes the model can name ("own") and over the classes every
    compared model can name ("common", the fair headline)
  * AP50 and recall per class, recall at one fixed confidence with a Clopper-Pearson 95% interval, false alarms per image
  * the same split by camera profile and by camera height bin
  * latency on THIS host (labelled HOST; it says nothing about the robot computer)

Output: <out>/compare.json, <out>/compare.md and, with --dump-frames, <out>/frames.json for the private compare viewer in the repo
(side by side replay, loads the file in the browser, nothing is uploaded).

Architectures (per model, `arch`):
  rfdetr  one plain resize ("squash") of the frame to the model's square input, RGB, /255, ImageNet mean/std, outputs
          dets [Q,4] (cx,cy,w,h normalised) and logits [Q,C] (one sigmoid per class, no background slot, top 300).
  yolo    letterbox to a square on grey 114, RGB, /255. Output (N,6) x0,y0,x1,y1,conf,cls in input pixels (NMS free), or
          an (84,N)/(N,84) head with its own NMS.
A TensorRT plan only loads on the GPU architecture and TensorRT version it was built for: a plan built on the robot computer will
not load on a DGX. Run plans on the device that built them, or compare the ONNX export on the DGX.
"""
import argparse, glob, hashlib, io, json, math, os, platform, re, sys, time
from collections import defaultdict
import numpy as np
import quiet; quiet.apply()  # before rfdetr/torch: hide their warnings; VERBOSE=1 keeps them
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from detscore import iou, match, ap as ap_from, score_image, Acc, SCORER_VERSION, ScoreError, check_unit   # the one scorer shared with eval_detector.py
import rfdetr_load
from rfdetr_load import find_ckpt
SCHEMA = "fsp.compare/0.1"
LABEL = "SIM"   # set by main(): SIM for rendered frames, FIELD for real robot frames
MAX_DET = 300
COCO80 = ["person", "bicycle", "car", "motorcycle", "airplane", "bus", "train", "truck", "boat", "traffic light", "fire hydrant",
          "stop sign", "parking meter", "bench", "bird", "cat", "dog", "horse", "sheep", "cow", "elephant", "bear", "zebra", "giraffe",
          "backpack", "umbrella", "handbag", "tie", "suitcase", "frisbee", "skis", "snowboard", "sports ball", "kite", "baseball bat",
          "baseball glove", "skateboard", "surfboard", "tennis racket", "bottle", "wine glass", "cup", "fork", "knife", "spoon", "bowl",
          "banana", "apple", "sandwich", "orange", "broccoli", "carrot", "hot dog", "pizza", "donut", "cake", "chair", "couch",
          "potted plant", "bed", "dining table", "toilet", "tv", "laptop", "mouse", "remote", "keyboard", "cell phone", "microwave",
          "oven", "toaster", "sink", "refrigerator", "book", "clock", "vase", "scissors", "teddy bear", "hair drier", "toothbrush"]


# ------------------------------------------------------------------ small maths

def _log_binom_tail(k, n, p, upper):
    """log P(X >= k) if upper else log P(X <= k), X ~ Binomial(n, p), exact. p is strictly inside (0, 1) in every caller."""
    lp, lq = math.log(p), math.log1p(-p)
    rng = range(k, n + 1) if upper else range(0, k + 1)
    terms = [math.lgamma(n + 1) - math.lgamma(i + 1) - math.lgamma(n - i + 1) + i * lp + (n - i) * lq for i in rng]
    m = max(terms)
    return m + math.log(sum(math.exp(t - m) for t in terms))


def clopper_pearson(k, n, alpha=0.05):
    """Exact two-sided interval for a binomial proportion. (None, None) when n == 0."""
    if n == 0:
        return None, None
    tgt = math.log(alpha / 2)
    lo = 0.0
    if k > 0:   # smallest p with P(X >= k) = alpha/2
        a, b = 0.0, 1.0
        for _ in range(60):
            m = (a + b) / 2
            a, b = (m, b) if _log_binom_tail(k, n, m, True) < tgt else (a, m)
        lo = (a + b) / 2
    hi = 1.0
    if k < n:   # largest p with P(X <= k) = alpha/2
        a, b = 0.0, 1.0
        for _ in range(60):
            m = (a + b) / 2
            a, b = (a, m) if _log_binom_tail(k, n, m, False) < tgt else (m, b)
        hi = (a + b) / 2
    return lo, hi


# ------------------------------------------------------------------ images

try:
    import cv2
except Exception:   # the resize falls back to Pillow; boxes and metrics are unaffected, pixel values differ slightly
    cv2 = None
RESIZE_IMPL = "cv2.INTER_LINEAR" if cv2 else "PIL.BILINEAR"  # YOLO letterbox only\nRFDETR_PREPROCESS = "uint8 RGB -> float32 [0,1] -> bilinear half-pixel resize (antialias=False) -> ImageNet normalize -> NCHW"


def _resize(rgb, w, h):
    if cv2 is not None:
        return cv2.resize(rgb, (w, h), interpolation=cv2.INTER_LINEAR)
    from PIL import Image
    return np.asarray(Image.fromarray(rgb).resize((w, h), Image.BILINEAR))


_MEAN = np.array([0.485, 0.456, 0.406], np.float32)
_STD = np.array([0.229, 0.224, 0.225], np.float32)


def _resize_half_pixel(rgb, w, h):
    """RF-DETR predict() resize: tensorize first, then bilinear half-pixel interpolation, antialias=False.

    This mirrors torchvision Resize on a float tensor. Resizing uint8 PIL/OpenCV pixels first
    changes the input distribution (especially on downscales) and can create false ONNX parity
    failures even when the exported graph is correct.
    """
    src = np.asarray(rgb, dtype=np.float32)
    if src.ndim == 2:
        src = src[:, :, None]
    ih, iw = src.shape[:2]
    if ih <= 0 or iw <= 0 or w <= 0 or h <= 0:
        raise ValueError("resize dimensions must be positive")
    ys = np.clip((np.arange(h, dtype=np.float32) + 0.5) * (ih / h) - 0.5, 0, ih - 1)
    xs = np.clip((np.arange(w, dtype=np.float32) + 0.5) * (iw / w) - 0.5, 0, iw - 1)
    y0 = np.floor(ys).astype(np.intp); y1 = np.minimum(y0 + 1, ih - 1)
    x0 = np.floor(xs).astype(np.intp); x1 = np.minimum(x0 + 1, iw - 1)
    wy = (ys - y0).astype(np.float32)[:, None, None]
    wx = (xs - x0).astype(np.float32)[None, :, None]
    top = src[y0[:, None], x0[None, :]] * (1.0 - wx) + src[y0[:, None], x1[None, :]] * wx
    bottom = src[y1[:, None], x0[None, :]] * (1.0 - wx) + src[y1[:, None], x1[None, :]] * wx
    out = top * (1.0 - wy) + bottom * wy
    return out.astype(np.float32, copy=False)


def blob_squash(rgb, size, norm="imagenet"):
    # RF-DETR ONNX input contract: ToImage -> float32 [0,1] -> bilinear Resize(antialias=False)
    # -> ImageNet normalization -> NCHW. Keep the resize on float pixels, not uint8 OpenCV/PIL.
    t = _resize_half_pixel(rgb, size, size) / 255.0
    if norm == "imagenet":
        t = (t - _MEAN) / _STD
    return np.ascontiguousarray(t.transpose(2, 0, 1)[None], dtype=np.float32)


def blob_letterbox(rgb, size):
    """-> blob, scale, pad_x, pad_y. Aspect kept, grey 114 bars, /255, RGB."""
    h, w = rgb.shape[:2]
    r = min(size / w, size / h)
    nw, nh = int(round(w * r)), int(round(h * r))
    px, py = (size - nw) // 2, (size - nh) // 2
    canvas = np.full((size, size, 3), 114, np.uint8)
    canvas[py:py + nh, px:px + nw] = _resize(rgb, nw, nh)
    return np.ascontiguousarray(canvas.astype(np.float32).transpose(2, 0, 1)[None] / 255.0), r, px, py


# ------------------------------------------------------------------ decoders (all return boxes in ORIGINAL frame pixels)

def decode_rfdetr_head(dets, logits, w, h, min_conf, n_channels_used=None):
    """dets [Q,4] or [1,Q,4] cx,cy,w,h normalised to the (possibly squashed) input; logits [Q,C] or [1,Q,C] raw.
    Top MAX_DET over the flattened (query, class) sigmoid scores. No NMS: the head emits one box per object.
    Channels at or past n_channels_used are dropped: some exports carry an unused trailing slot."""
    dets, logits = np.asarray(dets, np.float32), np.asarray(logits, np.float32)
    if dets.ndim == 3:
        dets = dets[0]
    if logits.ndim == 3:
        logits = logits[0]
    C = logits.shape[1]
    used = C if n_channels_used is None else min(int(n_channels_used), C)
    p = 1.0 / (1.0 + np.exp(-logits[:, :used]))
    flat = p.ravel()
    idx = np.argsort(-flat, kind="stable")[:MAX_DET]
    q, c, s = idx // used, idx % used, flat[idx]
    keep = s >= min_conf
    out = []
    for qi, ci, si in zip(q[keep], c[keep], s[keep]):
        cx, cy, bw, bh = dets[qi]
        out.append((int(ci), [float((cx - bw / 2) * w), float((cy - bh / 2) * h), float((cx + bw / 2) * w), float((cy + bh / 2) * h)], float(si)))
    return out


def _nms(boxes, scores, thr):
    order = np.argsort(-scores); keep = []
    while len(order):
        i = order[0]; keep.append(int(i))
        rest = [j for j in order[1:] if iou(boxes[i], boxes[j]) < thr]
        order = np.array(rest, dtype=int)
    return keep


def decode_yolo_head(out, w, h, scale, px, py, min_conf, n_classes=80):
    out = np.asarray(out, np.float32)
    out = out[0] if out.ndim == 3 else out
    out = out.reshape(-1, out.shape[-1]) if out.ndim == 1 else out
    res = []
    if out.ndim == 2 and out.shape[1] == 6:        # NMS-free rows: x0 y0 x1 y1 conf cls, input pixels
        for r in out:
            if r[4] >= min_conf:
                res.append((int(r[5]), [float((r[0] - px) / scale), float((r[1] - py) / scale), float((r[2] - px) / scale), float((r[3] - py) / scale)], float(r[4])))
        return res
    need = 4 + n_classes
    if out.shape[0] == need:
        out = out.T
    if out.ndim != 2 or out.shape[1] != need:
        raise SystemExit(f"yolo head of shape {out.shape} is neither (N,6) nor (N,{need}); export the ONNX again or set n_classes in the class map")
    boxes, scores = out[:, :4], out[:, 4:need]
    best = scores.argmax(1); cf = scores[np.arange(len(scores)), best]
    k = cf >= min_conf
    boxes, best, cf = boxes[k], best[k], cf[k]
    xy = np.stack([boxes[:, 0] - boxes[:, 2] / 2, boxes[:, 1] - boxes[:, 3] / 2, boxes[:, 0] + boxes[:, 2] / 2, boxes[:, 1] + boxes[:, 3] / 2], 1)
    for i in _nms(xy, cf, 0.5):
        b = xy[i]
        res.append((int(best[i]), [float((b[0] - px) / scale), float((b[1] - py) / scale), float((b[2] - px) / scale), float((b[3] - py) / scale)], float(cf[i])))
    return res


# ------------------------------------------------------------------ runners

class OrtRunner:
    """onnxruntime with the best provider this build has. Order: TensorRT, CUDA, CPU (or --ort-providers). A provider that is
    listed but fails to start (no CUDA 13 libraries, plan build error) is skipped and the next one is tried. `providers`
    is what the session actually runs on, and it is shown in the report. A CPU-only wheel is common on aarch64: then the
    latency of this model is a CPU number and says nothing about a GPU or the robot computer."""
    kind = "onnxruntime"
    wanted = []   # set from --ort-providers
    ALIAS = {"trt": "TensorrtExecutionProvider", "tensorrt": "TensorrtExecutionProvider", "cuda": "CUDAExecutionProvider", "cpu": "CPUExecutionProvider"}

    def __init__(self, path):
        import onnxruntime as ort
        avail = ort.get_available_providers()
        order = [self.ALIAS.get(w.lower(), w) for w in self.wanted] or ["TensorrtExecutionProvider", "CUDAExecutionProvider", "CPUExecutionProvider"]
        order = [p for p in order if p in avail] or ["CPUExecutionProvider"]
        self.s, self.skipped = None, []
        for k, first in enumerate(order):
            try:
                opts = {"trt_engine_cache_enable": True, "trt_engine_cache_path": os.path.expanduser("~/.cache/fsp-ort-trt")} if first == "TensorrtExecutionProvider" else {}
                prov = [(first, opts) if opts else first] + [p for p in order[k + 1:]]
                if "CPUExecutionProvider" not in order[k:]:
                    prov.append("CPUExecutionProvider")
                s = ort.InferenceSession(path, providers=prov)
                if first != "CPUExecutionProvider" and s.get_providers()[0] != first:   # ort quietly fell back
                    self.skipped.append(f"{first}: not used by the session"); continue
                self.s = s
                break
            except Exception as e:
                self.skipped.append(f"{first}: {type(e).__name__}: {str(e)[:100]}")
        if self.s is None:
            raise SystemExit(f"{os.path.basename(path)}: onnxruntime could not start with any of {order}: {self.skipped}")
        if self.skipped:
            print(f"[compare] onnxruntime skipped {self.skipped}")
        i = self.s.get_inputs()[0]
        self.inp, self.shape, self.fp16 = i.name, i.shape, "float16" in i.type
        self.outs = [o.name for o in self.s.get_outputs()]
        self.providers = self.s.get_providers()
        self.device = self.providers[0].replace("ExecutionProvider", "").lower()

    def input_size(self):
        hw = [d for d in self.shape[2:] if isinstance(d, int)]
        return hw[0] if hw else None

    def infer(self, blob):
        o = self.s.run(self.outs, {self.inp: blob.astype(np.float16) if self.fp16 else blob})
        return dict(zip(self.outs, [np.asarray(x, np.float32) for x in o]))


class TrtRunner:
    kind = "tensorrt"

    def __init__(self, path):
        import tensorrt as trt, torch
        self.trt, self.torch = trt, torch
        eng = trt.Runtime(trt.Logger(trt.Logger.WARNING)).deserialize_cuda_engine(open(path, "rb").read())
        if eng is None:
            raise SystemExit(f"{os.path.basename(path)}: TensorRT could not load this plan. A plan only loads on the GPU architecture and "
                             "TensorRT version it was built for (a plan built on the robot computer will not load on a DGX). Use the ONNX export here.")
        self.eng, self.ctx = eng, eng.create_execution_context()
        names = [eng.get_tensor_name(i) for i in range(eng.num_io_tensors)]
        self.inp = [n for n in names if eng.get_tensor_mode(n) == trt.TensorIOMode.INPUT][0]
        self.outs = [n for n in names if n != self.inp]
        self.shape = tuple(eng.get_tensor_shape(self.inp))
        self.stream = torch.cuda.Stream()
        self.device = "cuda:" + torch.cuda.get_device_name(0)
        self._dt = lambda n: torch.from_numpy(np.empty(0, dtype=trt.nptype(eng.get_tensor_dtype(n)))).dtype

    def input_size(self):
        hw = [d for d in self.shape[2:] if d > 0]
        return hw[0] if hw else None

    def infer(self, blob):
        t, torch = self.trt, self.torch
        x = torch.from_numpy(blob).to("cuda", self._dt(self.inp)).contiguous()
        self.ctx.set_input_shape(self.inp, tuple(x.shape))
        self.ctx.set_tensor_address(self.inp, x.data_ptr())
        outs = {n: torch.empty(tuple(self.ctx.get_tensor_shape(n)), dtype=self._dt(n), device="cuda") for n in self.outs}
        for n, o in outs.items():
            self.ctx.set_tensor_address(n, o.data_ptr())
        self.ctx.execute_async_v3(self.stream.cuda_stream)
        self.stream.synchronize()
        return {n: o.float().cpu().numpy() for n, o in outs.items()}


def pick_heads(outs):
    """-> (boxes [Q,4], logits [Q,C]) from an RF-DETR graph. Prefers outputs named dets and labels
    (dets [1,Q,4] cxcywh normalised, labels [1,Q,C] or [1,Q,C+k] logits; a trailing unused channel is dropped by the decoder).
    Falls back to a name match, then to the two-output export order dets, labels."""
    names = list(outs)
    if "dets" in outs and "labels" in outs:
        nb, nl = "dets", "labels"
    else:
        cand_b = [n for n in names if re.search(r"det|box", n, re.I)]
        cand_l = [n for n in names if re.search(r"label|logit|class", n, re.I)]
        if cand_b and cand_l:
            nb, nl = cand_b[0], cand_l[0]
        elif len(names) == 2:
            nb, nl = names[0], names[1]
        else:
            raise SystemExit(f"cannot tell the box and class outputs apart from {names}; name them dets and labels")
    def sq(a):
        a = np.asarray(a)
        return a[0] if a.ndim == 3 and a.shape[0] == 1 else a
    return sq(outs[nb]), sq(outs[nl])



class DetModel:
    """One model: a runner plus an architecture. predict(frame) -> [(model class index, box px, score)] and its time in ms."""

    def __init__(self, name, spec, ap_conf):
        self.name, self.spec, self.ap_conf = name, spec, ap_conf
        raw_path, self.arch = os.path.expanduser(spec["path"]), spec.get("arch", "rfdetr")
        if raw_path not in ("", "-", "dummy") and os.path.isdir(raw_path):
            raw_path = find_ckpt(raw_path)
        self.path = raw_path
        ext = os.path.splitext(self.path)[1].lower()
        self.backend = spec.get("backend") or {".onnx": "onnx", ".pth": "pth", ".ckpt": "pth", ".plan": "trt", ".engine": "trt"}.get(ext)
        if self.backend is None:
            raise SystemExit(f"{name}: cannot tell the backend from {ext!r}; set backend: onnx|pth|trt|dummy, or pass a run folder of .pth checkpoints")
        self.size, self.pth, self.runner, self.device, self.info = spec.get("size"), None, None, "cpu", {}
        if self.backend == "onnx":
            self.runner = OrtRunner(self.path)
        elif self.backend == "trt":
            self.runner = TrtRunner(self.path)
        elif self.backend == "pth":
            self._load_pth()
        elif self.backend != "dummy":
            raise SystemExit(f"{name}: unknown backend {self.backend}")
        if self.runner:
            self.device = self.runner.device
            self.size = self.size or self.runner.input_size() or 640
            self.info = {"resolution": self.size, "resolution_source": "model input shape", "mode": "ort " + "+".join(x.replace("ExecutionProvider", "") for x in getattr(self.runner, "providers", [self.device])),
                         "providers": getattr(self.runner, "providers", None)}
        self.norm = spec.get("norm", "imagenet" if self.arch == "rfdetr" else "none")

    def _load_pth(self):
        """Same loader as eval_detector.py: input size from the spec, else the run's config.json, else what the checkpoint records."""
        self.pth_predict, info = rfdetr_load.load(self.path, size=self.spec.get("rfdetr_size", "small"), num_classes=len(self.spec["_classes"]),
                                                  resolution=int(self.spec.get("resolution") or 0), optimize=not self.spec.get("no_optimize", False),
                                                  probe=self._probe_image())
        self.pth = info.pop("model")
        self.info = {k: v for k, v in info.items() if k != "checkpoint"}
        self.size = self.size or self.info.get("resolution")
        try:
            import torch
            self.device = "cuda:" + torch.cuda.get_device_name(0) if torch.cuda.is_available() else "cpu"
        except Exception:
            pass

    def _probe_image(self):
        try:
            from PIL import Image
            return Image.open(self.spec["_probe"]).convert("RGB") if self.spec.get("_probe") else None
        except Exception:
            return None

    def predict(self, rec, pil):
        """rec carries the ground truth only so the dummy oracle (smoke tests) can read it. Real backends never touch it."""
        w, h = pil.size
        if self.backend == "dummy":
            return self._dummy(rec), 0.0
        rgb = np.asarray(pil)
        t0 = time.perf_counter()
        if self.backend == "pth":
            det = self.pth_predict(pil, threshold=self.ap_conf)
            res = [(int(c), [float(v) for v in b], float(s)) for b, c, s in zip(det.xyxy, det.class_id, det.confidence)]
        elif self.arch == "rfdetr":
            d, l = pick_heads(self.runner.infer(blob_squash(rgb, self.size, self.norm)))
            res = decode_rfdetr_head(d, l, w, h, self.ap_conf, n_channels_used=len(self.spec["_classes"]))
        else:
            blob, r, px, py = blob_letterbox(rgb, self.size)
            outs = self.runner.infer(blob)
            res = decode_yolo_head(outs[self.runner.outs[0]], w, h, r, px, py, self.ap_conf, len(self.spec["_classes"]))
        return res, (time.perf_counter() - t0) * 1000.0

    def _dummy(self, rec):
        """Smoke test only: noisy copies of the ground truth, so the metrics code has something to score. Not a model."""
        d = self.spec.get("dummy", {})
        rng = np.random.default_rng(int(hashlib.sha1((self.name + rec["file"]).encode()).hexdigest()[:8], 16) + int(d.get("seed", 0)))
        inv = self.spec["_canon_to_model"]
        out = []
        for c, b, _ in rec["gts"]:
            if c not in inv or rng.random() > d.get("recall", 0.9):
                continue
            j = rng.normal(0, d.get("jitter_px", 2.0), 4)
            out.append((inv[c] + self.spec.get("_offset", 0), [b[0] + j[0], b[1] + j[1], b[2] + j[2], b[3] + j[3]], float(np.clip(rng.normal(d.get("score", 0.8), 0.1), 0.06, 0.99))))
        for _ in range(int(rng.poisson(d.get("fa_per_image", 0.3)))):
            x, y = rng.uniform(0, rec["w"] - 60), rng.uniform(0, rec["h"] - 60)
            out.append((int(rng.integers(0, len(self.spec["_classes"]))) + self.spec.get("_offset", 0), [x, y, x + 40, y + 50], float(rng.uniform(0.06, 0.5))))
        return out


# ------------------------------------------------------------------ class maps and data

def load_yaml(path):
    import yaml
    return yaml.safe_load(open(os.path.expanduser(path)))


def load_classmap(path, canon):
    cm = load_yaml(path)
    cls = cm.get("model_classes") or []
    bad = [c for c in cls if str(c).upper().startswith("UNKNOWN")]
    if not cls or bad:
        raise SystemExit(f"{path}: the class list is not filled in ({len(bad)} UNKNOWN placeholders). Fill model_classes from the model's own metadata "
                         "or run classmaps/import_classes.py against its deployment profile. Guessing the order would score the wrong class.")
    mp = cm.get("map") or {}
    miss = [c for c in cls if c not in mp]
    if miss:
        raise SystemExit(f"{path}: no entry in map for model classes {miss} (use null to ignore a class)")
    worse = sorted({v for v in mp.values() if v is not None and v not in canon})
    if worse:
        raise SystemExit(f"{path}: map targets {worse} are not dataset classes {canon}")
    return cm


def load_manifest(d):
    """Per-frame provenance from fsp_to_coco.py: file, sha256, camera.{profile,cam_h,hbin,...}, conditions."""
    path = os.path.join(d, "_manifest.jsonl")
    out = {}
    if not os.path.exists(path):
        return out
    with open(path) as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            row = json.loads(line)
            fn = row.get("file") or row.get("file_name")
            if fn:
                out[fn] = row
    return out


def load_split(data, split):
    d = os.path.join(os.path.expanduser(data), split)
    coco = json.load(open(os.path.join(d, "_annotations.coco.json")))
    conds = json.load(open(os.path.join(d, "_conditions.json"))) if os.path.exists(os.path.join(d, "_conditions.json")) else {}
    manifest = load_manifest(d)
    names = {c["id"]: c["name"] for c in coco["categories"]}
    by = defaultdict(list)
    for g in coco["annotations"]:
        x, y, w, h = g["bbox"]
        by[g["image_id"]].append((names[g["category_id"]], [x, y, x + w, y + h], h))
    recs = [{"id": im["id"], "file": im["file_name"], "path": os.path.join(d, im["file_name"]), "w": im["width"], "h": im["height"],
             "gts": by[im["id"]], "cond": conds.get(im["file_name"], {}), "manifest": manifest.get(im["file_name"], {})} for im in coco["images"]]
    from detscore import test_set_fingerprint
    sha = test_set_fingerprint(d)[0]   # labels + pixels, the same key eval_detector.py writes
    return recs, list(names.values()), sha


def camera_meta(rec, extra, profiles):
    """-> (profile, height m, source, hbin or None). Prefer _manifest.jsonl, then _conditions.json, then --meta.
    An already-computed hbin (from fsp_to_coco.py / cameras.height_bin) is kept as-is so bins match eval_detector.py.
    A profile name is never guessed from height for profiles that span a range (ugv-b, sweep)."""
    c = rec["cond"] if isinstance(rec["cond"], dict) else {}
    man = rec.get("manifest") or {}
    cam = man["camera"] if isinstance(man.get("camera"), dict) else {}
    meta = extra.get(rec["file"], {}) if extra else {}
    meta_cam = meta["camera"] if isinstance(meta.get("camera"), dict) else {}
    m = {**c, **cam, **meta, **meta_cam}
    name = m.get("camera_profile") or m.get("profile") or (m.get("camera") if isinstance(m.get("camera"), str) else None)
    h = m.get("cam_h", m.get("h"))
    h = float(h) if isinstance(h, (int, float)) else None
    given_bin = m.get("hbin")
    src = "manifest" if cam else ("conditions" if (c.get("profile") or c.get("cam_h") is not None or c.get("hbin")) else ("meta" if meta else "unknown"))
    if name:
        return str(name), h, src, given_bin
    if h is not None:
        nom = profiles.get("nominal_h") or {}
        unique = {k: v for k, v in nom.items() if v is not None}
        best = min(unique, key=lambda k: abs(unique[k] - h), default=None) if unique else None
        if best is not None and abs(unique[best] - h) <= profiles.get("height_tolerance_m", 0.04):
            ties = [k for k, v in unique.items() if abs(v - unique[best]) < 1e-9]
            if len(ties) == 1:
                return best, h, "from height", given_bin
    return "unassigned", h, src if src != "unknown" else "unknown", given_bin


def hbin(h, edges=None, given=None):
    """Same labels as gym/cameras.height_bin: 10-15cm, 15-20cm, 20-30cm, 30-45cm, 45-61cm."""
    if given:
        return given
    if h is None:
        return "unknown"
    if edges is None:
        try:
            import cameras
            return cameras.height_bin(h)
        except Exception:
            edges = [0.10, 0.15, 0.20, 0.30, 0.45, 0.61]
    for a, b in zip(edges, edges[1:]):
        if a <= h < b:
            return f"{int(round(a * 100))}-{int(round(b * 100))}cm"
    return f"<{int(edges[0] * 100)}cm" if h < edges[0] else f">={int(edges[-1] * 100)}cm"


# ------------------------------------------------------------------ scoring

def to_canon(preds, mp, classes):
    """model-space detections -> canonical-space, dropping unmapped classes."""
    out = []
    for c, b, s in preds:
        if 0 <= c < len(classes):
            t = mp.get(classes[c])
            if t is not None:
                out.append((t, b, s))
    return out


def merged_targets(mp):
    """Canonical classes that two or more model classes map onto (car and truck -> vehicle)."""
    seen, out = {}, set()
    for src, t in mp.items():
        if t is None:
            continue
        if t in seen:
            out.add(t)
        seen[t] = src
    return out


def dedupe(preds, thr, only=None):
    """Two model classes that map to one canonical class would double count one object. Keep the stronger box.
    Only for the canonical classes in `only` (None = all); a one-to-one class is never touched, so a model's own
    duplicate boxes are scored exactly as eval_detector.py scores them."""
    out = []
    for c, b, s in sorted(preds, key=lambda p: -p[2]):
        if (only is None or c in only) and any(c == oc and iou(b, ob) > thr for oc, ob, _ in out):
            continue
        out.append((c, b, s))
    return out


def score(recs, preds_by_id, classes, conf, iou_thr, min_px):
    """One block of metrics over the given records and canonical classes. All counts, no hidden filters.
    Matching, small-box handling and AP come from detscore.py, the same code eval_detector.py runs."""
    acc, n_img = Acc(), len(recs)
    for r in recs:
        acc.add(score_image(r["gts"], preds_by_id[r["id"]], conf, iou_thr, min_px, classes=set(classes)))
    aps = acc.aps(classes)   # raises ScoreError for AP outside 0..1
    have = [v for v in aps.values() if v is not None]
    trials, hit = acc.n_gt, acc.hit
    K, N = sum(hit[c] for c in classes), sum(trials[c] for c in classes)
    lo, hi = clopper_pearson(K, N)
    per = {}
    for c in classes:
        l, u = clopper_pearson(hit[c], trials[c])
        per[c] = {"ap50": r4(aps[c]), "n_gt": trials[c], "recall": r4(hit[c] / trials[c]) if trials[c] else None, "passes": hit[c], "trials": trials[c], "ci95": [r4(l), r4(u)]}
    boot = acc.bootstrap_map50(classes)
    return {"label": LABEL, "images": n_img, "map50": r4(sum(have) / len(have)) if have else None,
            "map50_ci95": [boot["lo"], boot["hi"]] if boot else None, "classes": list(classes),
            "recall": r4(K / N) if N else None, "passes": K, "trials": N, "ci95": [r4(lo), r4(hi)],
            "false_alarms_per_image": r4(acc.fa / n_img) if n_img else None, "by_class": per}


def r4(v):
    return None if v is None else round(float(v), 4)


# ------------------------------------------------------------------ report

def host_info():
    cpu = ""
    try:
        cpu = next(l.split(":", 1)[1].strip() for l in open("/proc/cpuinfo") if l.startswith("model name"))
    except Exception:
        cpu = platform.processor()
    return {"label": "HOST (this machine, not the robot computer)", "platform": platform.platform(), "cpu": cpu, "python": platform.python_version(), "resize": RESIZE_IMPL, "rfdetr_preprocess": RFDETR_PREPROCESS}


def pct(v):
    return "n/a" if v is None else f"{v:.3f}"


def rc(b):
    return "n/a" if b["recall"] is None else f"{b['recall']:.3f} [{pct(b['ci95'][0])}, {pct(b['ci95'][1])}] ({b['passes']}/{b['trials']})"


def markdown(res):
    lab = res.get("label", "SIM")
    L = [f"# Detector comparison: {lab} ({'real robot frames, local only' if lab == 'FIELD' else 'synthetic held-out frames only'})", "",
         f"- test set sha256 `{res['test_set_sha256'][:16]}`, {res['images']} images, IoU {res['iou']}, recall at conf {res['conf']} for every model, GT shorter than {res['min_px']} px ignored",
         (f"- every accuracy number is FIELD: real robot frames scored on this machine. Keep this report private. Latency" if lab == "FIELD" else f"- every accuracy number is SIM. There is no field data in this report. Latency")
         + f" is HOST, measured on {res['host']['cpu'] or res['host']['platform']}, not on the robot computer.",
         f"- common classes (named by every model): {', '.join(res['common_classes']) or 'none'}", ""]
    names = [m["name"] for m in res["models"]]
    L += ["## Headline", "", f"| model | arch / backend | classes it can name | mAP50 {lab} (common) | mAP50 {lab} (own) | recall {lab} @conf [95% CI] | false alarms / img {lab} | latency HOST ms (median, p95) |", "|---|---|---|---|---|---|---|---|"]
    for m in res["models"]:
        lat = m["latency_host_ms"]
        L.append(f"| {m['name']} | {backend_cell(m)} | {', '.join(m['covered'])} | {pct(m['common']['map50'])} | {pct(m['own']['map50'])} | {rc(m['common'])} | {pct(m['common']['false_alarms_per_image'])} | "
                 + (f"{lat['median']:.1f}, {lat['p95']:.1f}" if lat["median"] is not None else "n/a") + " |")
    L += ["", "recall and false alarms in the headline are over the common classes. 'own' is over the classes that model can name, so it is not comparable across models.", ""]
    L += [f"## Per class ({lab})", "", "| class | " + " | ".join(f"{n} AP50 / recall @conf [CI]" for n in names) + " |", "|---|" + "---|" * len(names)]
    allc = sorted({c for m in res["models"] for c in m["own"]["by_class"]})
    for c in allc:
        row = []
        for m in res["models"]:
            b = m["own"]["by_class"].get(c)
            row.append("not mapped" if c not in m["covered"] else f"{pct(b['ap50'])} / {rc(b)}")
        L.append(f"| {c} | " + " | ".join(row) + " |")
    for key, title in (("by_profile", "By camera profile"), ("by_height_bin", "By camera height bin")):
        keys = []
        for m in res["models"]:
            keys += [k for k in m[key] if k not in keys]
        L += ["", f"## {title} ({lab}, common classes)", "", f"| {key[3:]} | images | " + " | ".join(f"{n} mAP50 / recall [CI]" for n in names) + " |", "|---|---|" + "---|" * len(names)]
        for k in keys:
            n_i = next((m[key][k]["images"] for m in res["models"] if k in m[key]), 0)
            L.append(f"| {k} | {n_i} | " + " | ".join((f"{pct(m[key][k]['map50'])} / {rc(m[key][k])}" if k in m[key] else "n/a") for m in res["models"]) + " |")
    for m in res["models"]:
        if "common_at_deployed_conf" in m:
            b = m["common_at_deployed_conf"]
            L += ["", f"{m['name']} at its own deployed thresholds ({lab}, common classes): recall {rc(b)}, false alarms per image {pct(b['false_alarms_per_image'])}"]
    L += ["", "## Notes", ""] + [f"- {n}" for n in res["notes"]]
    return "\n".join(L) + "\n"


def backend_cell(m):
    """arch / backend@input size (device; the inference path that actually ran), so a table shows what produced the latency."""
    i = m.get("inference") or {}
    res = f"@{i['resolution']}" if i.get("resolution") else ""
    mode = i.get("mode")
    return f"{m['arch']} / {m['backend']}{res} ({m['device']}" + (f"; {mode}" if mode and mode != "eager" else "") + ")"


def apply_resolution(specs, resolution):
    """Pin PyTorch to the exported graph's input size for backend parity comparisons.

    ONNX and TensorRT sizes come from their fixed input tensors. A PyTorch checkpoint
    otherwise inherits its training resolution (e.g. 768), which makes a comparison
    against a 512-pixel export invalid even when the graph is correct.
    """
    if not resolution:
        return specs
    for spec in specs:
        backend = spec.get("backend")
        if backend is None:
            raw = str(spec.get("path") or "").split(":", 1)[0]
            ext = os.path.splitext(raw)[1].lower()
            backend = {".onnx": "onnx", ".engine": "trt", ".plan": "trt"}.get(ext, "pth")
        if backend == "pth":
            spec["resolution"] = int(resolution)
    return specs


def parse_models(a):
    specs = []
    if a.config:
        cfg = load_yaml(a.config)
        for k in ("data", "split", "conf", "iou", "min_px", "ap_conf", "dedupe_iou"):
            if k in cfg and getattr(a, k) is None:
                setattr(a, k, cfg[k])
        specs += cfg.get("models", [])
    for m in a.model or []:
        name, rest = m.split("=", 1)
        path, _, cmap = rest.partition(":")
        specs.append({"name": name, "path": path, "classmap": cmap or None})
    if len(specs) < 1:
        sys.exit("give at least one model: --config file.yaml or --model name=path:classmap.yaml")
    return specs


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--config"); ap.add_argument("--model", action="append", help="name=path[:classmap.yaml], repeatable")
    ap.add_argument("--data"); ap.add_argument("--split"); ap.add_argument("--out", default="compare-out")
    ap.add_argument("--resolution", type=int, default=0, help="force PyTorch models to the exported backend input size for parity comparisons")
    ap.add_argument("--conf", type=float, help="one confidence for recall and false alarms, same for every model (default 0.35)")
    ap.add_argument("--iou", type=float); ap.add_argument("--min-px", dest="min_px", type=int); ap.add_argument("--ap-conf", dest="ap_conf", type=float)
    ap.add_argument("--dedupe-iou", dest="dedupe_iou", type=float)
    ap.add_argument("--meta", help="JSON {image file: {camera_profile, cam_h}} when _conditions.json does not carry the camera")
    ap.add_argument("--profiles", default=os.path.join(HERE, "compare_profiles.json"))
    ap.add_argument("--limit", type=int, default=0); ap.add_argument("--warmup", type=int, default=3)
    ap.add_argument("--dump-frames", type=int, default=0, metavar="N", help="write frames.json with N frames for the side by side viewer (0 = none)")
    ap.add_argument("--pick", default="disagree", choices=["disagree", "spread"], help="which frames the viewer gets")
    ap.add_argument("--no-optimize", action="store_true", help="plain model.predict for .pth models instead of rfdetr's optimized inference path (accuracy is the same network either way; only latency differs)")
    ap.add_argument("--ort-providers", default=os.environ.get("ORT_PROVIDERS", ""), help="onnxruntime providers in order, e.g. cuda,cpu (default: tensorrt, cuda, cpu, whichever this build has, with a clean fallback)")
    ap.add_argument("--label", choices=["SIM", "FIELD"], help="label every number (default: FIELD when --data has a FIELD dataset card, else SIM)")
    a = ap.parse_args()
    specs = apply_resolution(parse_models(a), a.resolution)
    OrtRunner.wanted = [x.strip() for x in a.ort_providers.split(",") if x.strip()]
    for sp in specs:
        if a.no_optimize:
            sp["no_optimize"] = True
    for k, v in (("data", None), ("split", "test"), ("conf", 0.35), ("iou", 0.5), ("min_px", 12), ("ap_conf", 0.05), ("dedupe_iou", 0.7)):
        if getattr(a, k) is None:
            setattr(a, k, v)
    if not a.data:
        sys.exit("--data (a COCO folder from fsp_to_coco.py) is required")
    global LABEL
    sys.path.insert(0, HERE)
    import field
    LABEL = a.label or field.label_of(a.data)
    recs, canon, test_sha = load_split(a.data, a.split)
    if a.limit:
        recs = recs[:a.limit]
    profiles = json.load(open(a.profiles))
    extra = json.load(open(a.meta)) if a.meta else {}
    for r in recs:
        r["profile"], r["cam_h"], r["profile_src"], given_bin = camera_meta(r, extra, profiles)
        r["hbin"] = hbin(r["cam_h"], profiles.get("height_bins_m"), given=given_bin)
    from PIL import Image

    models, cmaps = [], {}
    for sp in specs:
        cm = load_classmap(sp["classmap"], canon) if sp.get("classmap") else None
        if cm is None and sp.get("backend") != "dummy":
            sys.exit(f"{sp['name']}: needs a classmap")
        sp["_classes"] = cm["model_classes"]
        sp["_probe"] = recs[0]["path"] if recs else None
        sp["_canon_to_model"] = {}
        for i, c in enumerate(cm["model_classes"]):
            t = cm["map"].get(c)
            if t is not None:
                sp["_canon_to_model"].setdefault(t, i)
        sp.setdefault("arch", cm.get("arch", "rfdetr"))
        sp["_offset"] = cm.get("class_offset", 0) if cm.get("class_offset", 0) != "auto" else 0
        models.append(DetModel(sp["name"], sp, a.ap_conf)); cmaps[sp["name"]] = cm
    covered = {m.name: sorted({t for t in cmaps[m.name]["map"].values() if t is not None} & set(canon), key=canon.index) for m in models}
    common = [c for c in canon if all(c in covered[m.name] for m in models)]

    raw = {m.name: {} for m in models}
    lat = {m.name: [] for m in models}
    print(f"[compare] {len(recs)} images, models: {', '.join(m.name for m in models)}  ({LABEL})")
    for k, r in enumerate(recs):
        pil = Image.open(r["path"]).convert("RGB")
        for m in models:
            if k == 0:
                for _ in range(a.warmup):
                    m.predict(r, pil)
            res, ms = m.predict(r, pil)
            raw[m.name][r["id"]] = res
            lat[m.name].append(ms)
        if k % 100 == 0:
            print(f"[compare] {k}/{len(recs)}")

    # class id shift: RF-DETR style heads may keep the dataset's ids or shift them by one. Chosen by agreement, and reported.
    # The offset is chosen on ALL the images being scored, like eval_detector.py does: choosing it on the first 400
    # and scoring the rest disagreed with eval_detector (0.907 vs 0.856 on 4 Dec) — that is why the rescore guard exists.
    offsets = {}
    for m in models:
        cm = cmaps[m.name]
        if cm.get("class_offset", 0) == "auto":
            def agree(off):
                n = 0
                for r in recs:
                    p = to_canon([(c - off, b, s) for c, b, s in raw[m.name][r["id"]] if s >= a.conf], cm["map"], cm["model_classes"])
                    n += sum(i for _, _, ok, _ in match([(c, b) for c, b, h in r["gts"] if h >= a.min_px], p, a.iou) for i in [ok])
                return n
            offsets[m.name] = max((0, 1, -1), key=agree)
        else:
            offsets[m.name] = int(cm.get("class_offset", 0))
    preds = {}
    for m in models:
        cm, off = cmaps[m.name], offsets[m.name]
        preds[m.name] = {i: dedupe(to_canon([(c - off, b, s) for c, b, s in raw[m.name][i]], cm["map"], cm["model_classes"]), a.dedupe_iou, merged_targets(cm["map"])) for i in raw[m.name]}
        if m.backend == "dummy":
            pass

    prof_names = list(profiles.get("nominal_h", {})) + sorted({r["profile"] for r in recs} - set(profiles.get("nominal_h", {})))
    edges = profiles.get("height_bins_m") or [0.10, 0.15, 0.20, 0.30, 0.45, 0.61]
    bins = [hbin((a + b) / 2, edges) for a, b in zip(edges, edges[1:])] + ["unknown"]
    out_models = []
    for m in models:
        cm = cmaps[m.name]
        cbc = {k: v for k, v in (cm.get("deployed_conf") or {}).items()}
        entry = {"name": m.name, "file": os.path.basename(m.path), "file_sha256": hashlib.sha256(open(m.path, "rb").read()).hexdigest() if os.path.isfile(m.path) else None,
                 "arch": m.arch, "backend": m.backend, "device": m.device, "input_size": m.size, "inference": m.info, "class_offset": offsets[m.name],
                 "class_map_status": cm.get("status", "unspecified"), "covered": covered[m.name], "model_classes": cm["model_classes"]}
        L = [x for x in lat[m.name] if x]
        entry["latency_host_ms"] = {"label": "HOST (not the robot computer)", "device": m.device, "n": len(L), "median": r4(np.median(L)) if L else None, "p95": r4(np.percentile(L, 95)) if L else None,
                                    "includes": "preprocess + inference + decode, batch 1" if L else "n/a"}
        entry["own"] = score(recs, preds[m.name], covered[m.name], a.conf, a.iou, a.min_px)
        entry["common"] = score(recs, preds[m.name], common, a.conf, a.iou, a.min_px)
        if cbc:   # that model's own deployed thresholds, applied per MODEL class before the class map, the others keep the fixed conf
            cls_, off_ = cm["model_classes"], offsets[m.name]
            dep = {i: dedupe(to_canon([(c - off_, b, s) for c, b, s in raw[m.name][i]
                                       if s >= cbc.get(cls_[c - off_] if 0 <= c - off_ < len(cls_) else "", a.conf)], cm["map"], cls_), a.dedupe_iou, merged_targets(cm["map"])) for i in raw[m.name]}
            blk = score(recs, dep, common, 0.0, a.iou, a.min_px)
            blk.update({"map50": None, "conf_by_model_class": cbc, "note": "recall and false alarms with the thresholds the model is deployed with; mAP50 is not defined here"})
            entry["common_at_deployed_conf"] = blk
        entry["by_profile"] = {p: score([r for r in recs if r["profile"] == p], preds[m.name], common, a.conf, a.iou, a.min_px) for p in prof_names if any(r["profile"] == p for r in recs)}
        entry["by_height_bin"] = {b: score([r for r in recs if r["hbin"] == b], preds[m.name], common, a.conf, a.iou, a.min_px) for b in bins if any(r["hbin"] == b for r in recs)}
        out_models.append(entry)
    src_counts = defaultdict(int)
    for r in recs:
        src_counts[r["profile_src"]] += 1
    notes = [f"camera profile of each image: {dict(src_counts)}. 'unknown' images are not in any profile or height row, only in the totals.",
             "mAP50 is all-point interpolated AP at IoU 0.5 over predictions with score >= %.2f; recall and false alarms use conf %.2f for every model." % (a.ap_conf, a.conf),
             f"when two model classes map onto one dataset class (car and truck to vehicle) their boxes are merged and overlapping ones (IoU above {a.dedupe_iou}) collapse to the stronger one; a one-to-one class is never touched.",
             f"scorer: gym/detscore.py v{SCORER_VERSION}, the same code eval_detector.py runs. Small ground truth never counts and can never push AP above 1.",
             "a model is only scored on classes its class map covers. A dataset class it cannot name is not counted as a miss for 'own', and is left out of 'common'.",
             f"RF-DETR ONNX preprocessing: {RFDETR_PREPROCESS}. YOLO letterbox resize: {RESIZE_IMPL}. For .pth, RF-DETR uses its package preprocessing. Input size per model: " + ", ".join(f"{m.name} {m.size or '?'} ({(m.info or {}).get('resolution_source', 'n/a')})" for m in models) + ".",
             "latency is HOST: this machine, batch 1, preprocess + inference + decode. It is not a robot-computer number. Inference path per model: " + ", ".join(f"{m.name} {(m.info or {}).get('mode', 'n/a')}" for m in models) + ".",
             "class maps are proposals until the model owner confirms them." ]
    for m in models:
        if str((m.info or {}).get("resolution_source", "")).startswith("class default"):
            notes.append(f"WARNING: {m.name} runs at the class default input size ({m.size}) because neither a spec resolution, a run config.json nor the checkpoint says otherwise. If it was trained at another size its numbers are too low. Set `resolution:` in the config.")
        if m.backend == "onnx" and (m.info or {}).get("providers") and not any(p != "CPUExecutionProvider" for p in m.info["providers"]):
            notes.append(f"{m.name} ran on the CPU: this onnxruntime build has no GPU provider (a CPU-only wheel; there may be no onnxruntime-gpu wheel for aarch64 with CUDA 13). Its latency is not comparable with the GPU models.")
    if any(m.backend == "dummy" for m in models):
        notes.append("DUMMY ORACLE MODELS ARE IN THIS RUN. They copy the ground truth with noise. These are smoke test numbers, not model results.")
    res = {"schema": SCHEMA, "source": "FIELD (real robot frames, scored locally)" if LABEL == "FIELD" else "SIM (synthetic held-out frames)", "label": LABEL, "made": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "split": a.split, "images": len(recs),
           "scorer": {"version": SCORER_VERSION, "module": "gym/detscore.py"}, "test_set_sha256": test_sha, "conf": a.conf, "iou": a.iou, "min_px": a.min_px, "ap_conf": a.ap_conf, "dataset_classes": canon, "common_classes": common,
           "host": host_info(), "models": out_models, "notes": notes}
    os.makedirs(a.out, exist_ok=True)
    with open(os.path.join(a.out, "compare.json"), "w") as fh:
        json.dump(res, fh, indent=1)
    open(os.path.join(a.out, "compare.md"), "w").write(markdown(res))
    print(markdown(res))
    print(f"[compare] wrote {os.path.join(a.out, 'compare.json')} and compare.md")
    if a.dump_frames:
        dump_frames(a, recs, models, preds, raw, cmaps, offsets, canon, res)


def dump_frames(a, recs, models, preds, raw, cmaps, offsets, canon, res):
    """frames.json for the side by side viewer: thumbnails inline, boxes in original pixels, canonical class names."""
    import base64
    from PIL import Image
    def hits(r, name):
        big = [(c, b) for c, b, h in r["gts"] if h >= a.min_px]
        p = [x for x in preds[name][r["id"]] if x[2] >= a.conf]
        mt = match(big, p, a.iou)
        return sum(1 for _, _, ok, _ in mt if ok), sum(1 for _, _, ok, _ in mt if not ok)
    stats = {r["id"]: [hits(r, m.name) for m in models] for r in recs}
    spread = lambda r: max(x[0] for x in stats[r["id"]]) - min(x[0] for x in stats[r["id"]]) + max(x[1] for x in stats[r["id"]]) - min(x[1] for x in stats[r["id"]])
    order = sorted(recs, key=lambda r: (-spread(r), r["file"])) if a.pick == "disagree" else recs[:: max(1, len(recs) // a.dump_frames)]
    frames = []
    for r in order[:a.dump_frames]:
        im = Image.open(r["path"]).convert("RGB"); sc = min(1.0, 640 / max(im.size)); im2 = im.resize((max(1, round(im.width * sc)), max(1, round(im.height * sc))))
        buf = io.BytesIO(); im2.save(buf, "JPEG", quality=75)
        fr = {"file": r["file"], "seq": re.sub(r"_[^_]*$", "", r["file"]), "w": im.width, "h": im.height, "scale": sc, "profile": r["profile"], "cam_h": r["cam_h"], "cond": r["cond"] if isinstance(r["cond"], dict) else {},
              "img": "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode(),
              "gt": [{"c": c, "b": [round(float(v), 1) for v in b], "small": h < a.min_px} for c, b, h in r["gts"]], "models": {}}
        for m in models:
            cm = cmaps[m.name]
            cls_, off = cm["model_classes"], offsets[m.name]
            lst = []
            for ci, b, sc_ in raw[m.name][r["id"]]:
                k = ci - off
                tgt = cm["map"].get(cls_[k]) if 0 <= k < len(cls_) else None
                if sc_ >= a.conf and tgt is not None:
                    lst.append({"c": tgt, "raw": cls_[k], "b": [round(float(v), 1) for v in b], "s": round(float(sc_), 3)})
            fr["models"][m.name] = lst
        frames.append(fr)
    out = {"schema": "fsp.compare-frames/0.1", "label": LABEL, "conf": a.conf, "iou": a.iou, "classes": canon, "pick": a.pick, "test_set_sha256": res["test_set_sha256"],
           "models": [{"name": m.name, "covered": res["models"][i]["covered"]} for i, m in enumerate(models)], "frames": frames}
    p = os.path.join(a.out, "frames.json")
    with open(p, "w") as fh:
        json.dump(out, fh)
    print(f"[compare] wrote {p} ({len(frames)} frames, {os.path.getsize(p) // 1024} KB). Open the private compare viewer from the repo and load it; keep the file private.")


if __name__ == "__main__":
    main()
