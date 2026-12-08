"""Load an RF-DETR checkpoint the way it was trained, and run it through the optimized inference path when there is one.
Shared by eval_detector.py and compare.py, so both score the same network at the same input size.

Why this exists (4 Dec): compare.py built RFDETRSmall(pretrain_weights=<ckpt>) without a resolution, so a model trained at
640 was scored at the class default of 512, while eval_detector.py read the run's config.json and scored at 640. Same
weights, two input sizes, two numbers. The input size is now decided in one place, in this order:
  1. an explicit value (--resolution, or `resolution:` in the compare config)
  2. <run folder>/config.json (what train_detector.py trained at)
  3. what the checkpoint itself records (RFDETR.from_checkpoint, or model_config / args inside the file)
  4. the class default, with a loud warning
and the result says which one it used (resolution_source), so a report can show it.

Optimized inference: rfdetr 1.12+ has model.inference() that returns an optimized predictor (the "Model is not optimized for
inference" warning asks for it). Older versions had model.optimize_for_inference(). Both are tried, then plain
model.predict(). The mode that actually ran is returned in info["mode"]. Accuracy is the same network either way; this
only changes latency (a compiled path can differ from eager by float rounding).
"""
import glob, json, os, sys, time
import quiet as gym_quiet; gym_quiet.apply()  # before torch/rfdetr: hide their warnings; VERBOSE=1 keeps them
import glob, json, os, sys, time

CKPT_PATTERNS = ("checkpoint_best_total.pth", "checkpoint_best_ema.pth", "checkpoint_best_regular.pth", "*best*.pth", "*best*.ckpt", "checkpoint*.pth", "*.ckpt", "*.pth")
CLASSES = {"nano": "RFDETRNano", "small": "RFDETRSmall", "medium": "RFDETRMedium", "base": "RFDETRBase"}


def find_ckpt(path, fail=sys.exit):
    """A checkpoint file, or the newest file matching the first pattern that has any hit under a run folder.
    Order: checkpoint_best_total (the better of regular and EMA), then best_ema, then best_regular, then anything else.
    The last-epoch file is only used when nothing named best exists."""
    path = os.path.expanduser(path)
    if os.path.isfile(path):
        return path
    if os.path.isdir(path):
        for pat in CKPT_PATTERNS:
            hits = sorted(glob.glob(os.path.join(path, "**", pat), recursive=True), key=os.path.getmtime)
            if hits:
                return hits[-1]
    return fail(f"no checkpoint found under {path}")


def run_folder_of(path):
    """The training run folder a checkpoint belongs to (the one with config.json), or None."""
    p = os.path.abspath(os.path.expanduser(path))
    for d in ([p] if os.path.isdir(p) else []) + [os.path.dirname(p), os.path.dirname(os.path.dirname(p))]:
        if os.path.exists(os.path.join(d, "config.json")):
            return d
    return None


def run_config(path):
    d = run_folder_of(path)
    if not d:
        return {}
    try:
        return json.load(open(os.path.join(d, "config.json")))
    except (OSError, ValueError):
        return {}


def _ckpt_resolution(ckpt):
    """The input size a checkpoint file records, or None. Only used when nothing explicit is known."""
    try:
        import torch
        blob = torch.load(ckpt, map_location="cpu", weights_only=False)
        mc = blob.get("model_config") or {}
        r = mc.get("resolution") if isinstance(mc, dict) else getattr(mc, "resolution", None)
        if r is None:
            a = blob.get("args")
            r = a.get("resolution") if isinstance(a, dict) else getattr(a, "resolution", None)
        return int(r) if r else None
    except Exception:
        return None


def load(ckpt, size="small", num_classes=None, resolution=0, optimize=True, trust=True, quiet=False, probe=None):
    """-> (predict, info). predict(pil, threshold) returns an object with .xyxy .class_id .confidence.
    probe: a PIL image; when given, the optimized path is checked against plain model.predict on it and dropped if they disagree.
    info: {size, resolution, resolution_source, loader, mode, checkpoint, parity}."""
    import rfdetr
    cfg = run_config(ckpt)
    if cfg.get("size") and cfg["size"] != size:
        if not quiet:
            print(f"[rfdetr] the run was trained as {cfg['size']}, not {size}; using {cfg['size']}")
        size = cfg["size"]
    Model = getattr(rfdetr, CLASSES[size])
    res, src = 0, None
    if resolution:
        res, src = int(resolution), "explicit"
    elif cfg.get("resolution"):
        res, src = int(cfg["resolution"]), "run config.json"
    info = {"size": size, "checkpoint": ckpt, "resolution_requested": res or None}
    model, loader = None, None
    kw = {"resolution": res} if res else {}
    from_ckpt = getattr(rfdetr.RFDETR, "from_checkpoint", None) if hasattr(rfdetr, "RFDETR") else getattr(Model, "from_checkpoint", None)
    if from_ckpt is not None:   # restores the architecture and input size the checkpoint was trained with
        try:
            model, loader = from_ckpt(ckpt, trust_checkpoint=trust, **kw), "from_checkpoint"
            if not src:
                src = "checkpoint"
        except Exception as e:
            if not quiet:
                print(f"[rfdetr] from_checkpoint did not work ({type(e).__name__}: {str(e)[:120]}); building {CLASSES[size]} directly")
    if model is None:
        if not res:
            r = _ckpt_resolution(ckpt)
            if r:
                res, src, kw = r, "checkpoint file", {"resolution": r}
        try:
            model = Model(pretrain_weights=ckpt, trust_checkpoint=trust, **({"num_classes": num_classes} if num_classes else {}), **kw)
        except TypeError:
            model = Model(pretrain_weights=ckpt, trust_checkpoint=trust, **kw)
        loader = "constructor"
    try:
        info["resolution"] = int(model.model_config.resolution)
    except Exception:
        info["resolution"] = res or None
    if not src:
        src = "class default (UNVERIFIED: no run config and nothing recorded in the checkpoint)"
        if not quiet:
            print(f"[rfdetr] WARNING: input size of {os.path.basename(ckpt)} is the class default {info['resolution']}; if it was trained at another size the score is wrong. Pass resolution.")
    elif res and info["resolution"] and res != info["resolution"] and not quiet:
        print(f"[rfdetr] WARNING: asked for {res} but the model runs at {info['resolution']}")
    info.update(resolution_source=src, loader=loader, mode="eager")
    # RF-DETR predicts only at sizes divisible by 32 (patch 16 x 2 windows); training accepts multiples of 16. A model trained
    # at such a size (784 in fsp-full-v4/v5) is scored at the next multiple of 32 (800), and says so.
    r0 = info.get("resolution")
    if r0 and r0 % 32:
        r32 = -(-int(r0) // 32) * 32
        try:
            model.model_config.resolution = r32
        except Exception:
            pass
        info.update(resolution=r32, trained_resolution=r0, resolution_source=f"{src}; trained at {r0}, scored at {r32} (predict needs a multiple of 32)")
        if not quiet:
            print(f"[rfdetr] trained at {r0}, which predict refuses (not a multiple of 32): scoring at {r32}")
        _p = model.predict
        def _shaped(img, threshold=0.5, **kw):
            try:
                return _p(img, threshold=threshold, **kw)
            except ValueError as e:
                if "divisible" not in str(e):
                    raise
                return _p(img, threshold=threshold, shape=(r32, r32), **kw)
        model.predict = _shaped
    predict = model.predict
    if optimize:
        predict, info["mode"] = _optimize(model, quiet)
        if probe is not None and info["mode"] != "eager":
            gym_quiet.hush_source_predict(model)   # else source predict logs "not optimized" even though we already compiled
            ok, info["parity"] = _same_output(predict, model.predict, probe)
            if not ok:
                if not quiet:
                    print(f"[rfdetr] the optimized path disagrees with plain predict on the probe image ({info['parity']}); using plain predict")
                predict, info["mode"] = model.predict, "eager (optimized path disagreed)"
    info["model"] = model
    return predict, info


def _optimize(model, quiet=False):
    """Try the optimized predictor, fall back cleanly. Returns (predict, mode)."""
    from PIL import Image
    probe = Image.new("RGB", (64, 64))
    tries = []
    if hasattr(model, "inference"):
        tries += [("inference(compile)", lambda: model.inference(compile=True)), ("inference(eager export)", lambda: model.inference(compile=False))]
    if hasattr(model, "optimize_for_inference"):
        tries.append(("optimize_for_inference", lambda: (model.optimize_for_inference(), model)[1]))
    for mode, make in tries:
        try:
            pred = make()
            pred.predict(probe, threshold=0.99)   # a compiled path fails here, not at build time
            return pred.predict, mode
        except Exception as e:
            if not quiet:
                print(f"[rfdetr] optimized inference ({mode}) unavailable: {type(e).__name__}: {str(e)[:140]}; falling back")
    return model.predict, "eager"


def _same_output(fast, plain, img, thr=0.3, px=4.0):
    """(ok, text): same detections within px pixels, from the optimized and the plain path. Accuracy must not depend on the path."""
    try:
        a, b = fast(img, threshold=thr), plain(img, threshold=thr)
        ka = sorted(zip(map(int, a.class_id), (float(c) for c in a.confidence), (list(map(float, x)) for x in a.xyxy)), key=lambda t: (-t[1], t[0]))
        kb = sorted(zip(map(int, b.class_id), (float(c) for c in b.confidence), (list(map(float, x)) for x in b.xyxy)), key=lambda t: (-t[1], t[0]))
        if abs(len(ka) - len(kb)) > 1:
            return False, f"{len(ka)} against {len(kb)} detections"
        d = max((max(abs(p - q) for p, q in zip(x[2], y[2])) for x, y in zip(ka, kb) if x[0] == y[0]), default=0.0)
        return d <= px, f"{len(ka)} against {len(kb)} detections, largest box difference {d:.2f} px"
    except Exception as e:
        return False, f"could not compare: {type(e).__name__}"


def timed(predict, pil, threshold):
    t0 = time.perf_counter()
    det = predict(pil, threshold=threshold)
    return det, (time.perf_counter() - t0) * 1000.0
