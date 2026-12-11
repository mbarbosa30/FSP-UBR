"""Train or fine-tune an RF-DETR detector on a COCO dataset, and log the run to huggingJorge.

    python train_detector.py --data ~/fsp-coco --name "det-B synth pre-train" --epochs 30
    python train_detector.py --data <real-coco> --init runs/det-b-synth/checkpoint_best_total.pth --name "det-B real fine-tune"

The A/B comparison: A = real data only; B = synthetic pre-train, then the same real fine-tune. Compare their validation
mAP on the same real validation split. Logging to the hub is optional: it happens only when HJ_URL and HJ_RUNNER_TOKEN
are set, and only numbers are sent. Metrics are always written to <out>/hj_metrics.jsonl as well.

--resolution 640 trains at a 640x640 deploy input size; RF-DETR needs a
multiple of patch size x windows (32 for nano/small/medium). --max-minutes stops training cleanly at a wall-clock cap
(the checkpoints written so far are kept and scored), so a run fits a time budget whatever the machine's speed.
<out>/config.json records size, resolution, data and init, and eval_detector.py reads it to score at the same size.

SIM or FIELD comes from the dataset card (gym/field.py). A FIELD dataset (real robot frames) needs its permission fields
filled in before it is trained on, and its run is always private on the hub (only numbers are sent, never frames).
At the end the best checkpoint, config and any .onnx are hashed, chained and signed (gym/provenance.py, gym/sign.py)
and the attestation rides along in summary.json and the hub summary.
"""
import argparse, hashlib, json, os, platform, random, re, signal, subprocess, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import quiet; quiet.apply()  # before torch/rfdetr: hide their warnings; VERBOSE=1 keeps them
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "runner"))


def seed_everything(seed):
    """Seed Python, NumPy, CPU and CUDA. PyTorch ops may still be nondeterministic on some GPU kernels."""
    os.environ.setdefault("CUBLAS_WORKSPACE_CONFIG", ":4096:8")
    random.seed(seed)
    try:
        import numpy as np
        np.random.seed(seed)
    except Exception:
        pass
    try:
        import torch
        torch.manual_seed(seed)
        if torch.cuda.is_available():
            torch.cuda.manual_seed_all(seed)
        torch.backends.cudnn.benchmark = False
        torch.backends.cudnn.deterministic = True
        try:
            torch.use_deterministic_algorithms(True, warn_only=True)
        except Exception:
            pass
    except Exception as e:
        print(f"[gym] warning: could not seed PyTorch runtime: {e}")


def dataset_fingerprints(data_dir):
    """Record per-split labels+pixels fingerprints and the dataset-card hash."""
    out = {}
    try:
        from detscore import test_set_fingerprint
        for split in ("train", "valid", "test"):
            folder = os.path.join(data_dir, split)
            ann = os.path.join(folder, "_annotations.coco.json")
            if os.path.isfile(ann):
                sha, kind = test_set_fingerprint(folder)
                out[split] = {"sha256": sha, "kind": kind}
    except Exception as e:
        print(f"[gym] warning: dataset fingerprint unavailable: {e}")
    card = os.path.join(data_dir, "dataset_card.json")
    if os.path.isfile(card):
        h = hashlib.sha256()
        with open(card, "rb") as f:
            for block in iter(lambda: f.read(1 << 20), b""):
                h.update(block)
        out["dataset_card_sha256"] = h.hexdigest()
    return out


def previous_best_ref(test_sha=None):
    """{name, val_map50, test_map50, test_set_sha256, label} from the files quickstart.sh wrote (BASELINE_VAL=1), or None.
    Scored by the gym's own scorer (eval_detector.py), so the validation number is close to, not identical with, the
    trainer's per-epoch validation mAP50. The PREV_BEST_* files are only trusted when they carry the CURRENT shared
    scorer version (detscore.SCORER_VERSION): an unchecked env var used to let a stale v1/v2 score stand as the
    reference line. With test_sha given, a test number on a different test set is dropped, not compared."""
    from detscore import SCORER_VERSION
    def load_eval(path):
        try:
            d = json.load(open(path))
            return d if isinstance(d, dict) else None
        except (OSError, ValueError, TypeError):
            return None
    v, t = os.environ.get("PREV_BEST_VAL"), os.environ.get("PREV_BEST_TEST")
    ev, et = (load_eval(v) if v else None), (load_eval(t) if t else None)
    val = ev.get("map50") if ev else None
    test = et.get("map50") if et else None
    if val is None and test is None:
        return None
    for which, e in (("PREV_BEST_VAL", ev), ("PREV_BEST_TEST", et)):
        if e is not None and (e.get("scorer") or {}).get("version") != SCORER_VERSION:
            print(f"[gym] warning: {which} was scored with scorer v{(e.get('scorer') or {}).get('version')!r}, not current v{SCORER_VERSION}: ignoring the previous-best reference (re-score it first)")
            return None
    test_sha_file = et.get("test_set_sha256") if et else None
    test_match = None
    if test is not None and test_sha is not None:
        test_match = test_sha_file == test_sha
        if not test_match:
            print("[gym] warning: PREV_BEST_TEST is on a different test set than this run's data: its test number is dropped, the validation number stays as a reference only")
            test, test_sha_file = None, test_sha_file
    return {"name": os.environ.get("PREV_BEST_NAME") or "previous best", "val_map50": val, "test_map50": test,
            "test_set_sha256": test_sha_file, "test_set_matches_this_run": test_match, "label": "SIM", "scorer": "gym eval_detector",
            "scorer_version": SCORER_VERSION}


# --- plateau stop: pure helpers, no torch, so the rule is unit-testable -------
# v7 (2026-12-08) proved the rule itself fired but the stop did not: the watcher
# logged "[gym] stopping early: validation mAP50 has not beaten 0.944 by 0.005
# in the last 5 epochs" at epoch 7, yet training ran on to epoch 11 and had to
# be killed from the terminal. The watcher trusted a single SIGINT; Lightning
# did not stop on it (its SIGINT handler only asks the trainer to stop
# gracefully, and whatever consumed that request never returned from fit()).
# So the stop below is now verified: SIGINT first, then SIGTERM if training
# is still running after a grace period. The rule's decision is unchanged.

VAL_MAP50_KEYS = ("val/ema_mAP_50", "val/mAP_50", "val/map50")   # EMA first, as the hub shows it


def read_val_map50_series(path):
    """Finished epochs' validation mAP50 from a Lightning metrics.csv, oldest first.

    One value per epoch (the last row wins when an epoch has several rows, e.g.
    train rows interleaved with the validation row). Empty list when the file
    is missing or has no usable validation value.
    """
    import csv
    ep = {}
    try:
        with open(path, newline="") as f:
            for r in csv.DictReader(f):
                e = r.get("epoch")
                for k in VAL_MAP50_KEYS:
                    v = r.get(k)
                    if e not in (None, "") and v not in (None, ""):
                        ep[int(float(e))] = float(v)
                        break
    except (OSError, ValueError):
        return []
    return [ep[k] for k in sorted(ep)]


def plateau_decision(vals, patience, min_delta, min_epochs):
    """Early-stop decision for a validation-mAP50 series. Returns (reason, diag).

    reason is a human-readable string when the run should stop, else None.
    diag always carries the numbers the watcher logs, so a run that keeps
    training says why: {"epochs", "best", "best_epoch" (1-based), "last_window_max",
    "slope" (per-epoch trend over the last 2*patience epochs, or None)}.
    The rule is unchanged from the pre-v7 version: after min_epochs, stop when
    the best of the last `patience` epochs has not beaten the best of all earlier
    epochs by min_delta — unless the recent trend is still upward, in which case
    the run gets another patience window instead of being cut off mid-climb.
    """
    diag = {"epochs": len(vals),
            "best": max(vals) if vals else None,
            "best_epoch": (max(range(len(vals)), key=lambda i: vals[i]) + 1) if vals else None,
            "last_window_max": None, "slope": None}
    if patience <= 0 or len(vals) < max(min_epochs, patience + 1):
        return None, diag
    best_i = max(range(len(vals)), key=lambda i: vals[i])
    early_best = max(vals[: len(vals) - patience])
    diag["last_window_max"] = max(vals[-patience:])
    if diag["last_window_max"] < early_best + min_delta:
        win = vals[-min(len(vals), 2 * patience):]
        n = len(win)
        xs = list(range(n))
        mx = sum(xs) / n
        my = sum(win) / n
        diag["slope"] = sum((x - mx) * (y - my) for x, y in zip(xs, win)) / (sum((x - mx) ** 2 for x in xs) or 1)
        if diag["slope"] > 0:
            return None, diag
        return (f"validation mAP50 has not beaten {early_best:.3f} by {min_delta} in the last {patience} epochs "
                f"(best {vals[best_i]:.3f} at epoch {best_i + 1} of {len(vals)}; recent trend {diag['slope']:+.5f}/epoch)"), diag
    return None, diag


ESCALATE_AFTER_S = 90   # grace for a SIGINT stop to take effect before SIGTERM


def wait_and_escalate(done, kill, timeout_s=ESCALATE_AFTER_S):
    """Wait for training to finish; escalate to SIGTERM if it has not.

    `done` is an event set when model.train() returns or raises; `kill` takes a
    signal number (in production: os.kill(os.getpid(), sig)). Returns True when
    it escalated, False when training finished on its own. Pure except for the
    injected `kill`, so the escalation path itself is unit-testable.
    """
    if done.wait(timeout_s):
        return False
    print(f"[gym] SIGINT did not stop training within {timeout_s:.0f} s; escalating to SIGTERM — "
          "the stop marker and the checkpoints on disk are the record", flush=True)
    kill(signal.SIGTERM)
    return True


def liveness_payload(last_epoch, last_metrics, last_map50, epochs_total):
    """(epoch, progress, metrics, log_tail) for a time-based liveness beat.

    The watcher calls this every poll whether or not a new epoch finished, so
    the hub stays Live through a ~6 min epoch instead of flipping Stalled after
    300 s of silence (run-eec1c50b: per-epoch beats only, parent and child both
    read stalled between epochs). Before the first finished epoch it is
    liveness-only — no numbers are claimed; afterwards it re-sends the last
    finished epoch's numbers, labelled as the epoch now in progress, never as a
    new epoch. Pure and torch-free, so the cadence is unit-testable.
    """
    if last_epoch is None:
        return None, None, None, "training — first epoch in progress (no finished epoch yet)"
    progress = (last_epoch + 1) / max(1, epochs_total) if epochs_total else None
    tail = f"epoch {last_epoch + 1} in progress"
    if last_map50 is not None:
        tail += f" — last finished epoch {last_epoch}: map50 {last_map50:.4f}"
    return last_epoch, progress, last_metrics, tail



def runtime_environment(model=None, rfdetr_module=None):
    """Capture hardware/software identity without storing hostnames or local filesystem paths."""
    out = {"python": platform.python_version(), "platform": platform.platform(), "machine": platform.machine()}
    cpu = platform.processor() or None
    if not cpu:
        try:
            for line in open("/proc/cpuinfo", encoding="utf-8"):
                if line.lower().startswith(("model name", "hardware")):
                    cpu = line.split(":", 1)[-1].strip()
                    break
        except Exception:
            pass
    out["cpu_model"] = cpu
    try:
        import torch
        out.update({"torch": str(torch.__version__), "cuda_runtime": str(torch.version.cuda) if torch.version.cuda else None,
                    "cudnn": torch.backends.cudnn.version() if hasattr(torch.backends, "cudnn") else None,
                    "default_dtype": str(torch.get_default_dtype()).replace("torch.", "")})
        if torch.cuda.is_available():
            idx = torch.cuda.current_device()
            props = torch.cuda.get_device_properties(idx)
            out.update({"gpu_name": torch.cuda.get_device_name(idx),
                        "gpu_memory_gb": round(props.total_memory / (1024 ** 3), 2),
                        "gpu_compute_capability": f"{props.major}.{props.minor}"})
            try:
                out["gpu_driver"] = subprocess.run(
                    ["nvidia-smi", "--query-gpu=driver_version", "--format=csv,noheader"],
                    capture_output=True, text=True, timeout=3
                ).stdout.strip().splitlines()[0]
            except Exception:
                out["gpu_driver"] = None
        if model is not None:
            for obj in (model, getattr(model, "model", None), getattr(getattr(model, "model", None), "model", None)):
                try:
                    p = next(obj.parameters())
                    out["model_parameter_dtype"] = str(p.dtype).replace("torch.", "")
                    out["model_device"] = str(p.device)
                    break
                except Exception:
                    continue
    except Exception as e:
        out["torch_probe"] = f"unavailable: {type(e).__name__}"
    try:
        import importlib.metadata
        out["rfdetr"] = importlib.metadata.version("rfdetr")
    except Exception:
        out["rfdetr"] = getattr(rfdetr_module, "__version__", None) if rfdetr_module is not None else None
    return out


def serializable_model_config(model):
    """Keep scalar/list/dict architecture settings; never serialize model objects or tensors."""
    cfg = getattr(model, "model_config", None)
    if cfg is None:
        return None
    try:
        import dataclasses
        raw = dataclasses.asdict(cfg) if dataclasses.is_dataclass(cfg) else vars(cfg)
    except Exception:
        return None
    def clean(v, depth=0):
        if depth > 4:
            return None
        if v is None or isinstance(v, (str, int, float, bool)):
            return v
        if isinstance(v, dict):
            return {str(k): clean(x, depth + 1) for k, x in v.items()
                    if isinstance(x, (str, int, float, bool, list, tuple, dict)) or x is None}
        if isinstance(v, (list, tuple)):
            return [clean(x, depth + 1) for x in v if isinstance(x, (str, int, float, bool, list, tuple, dict)) or x is None]
        return None
    return clean(raw)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", required=True, help="COCO folder with train/ valid/ (test/)")
    ap.add_argument("--name", default="detector run")
    ap.add_argument("--size", default="nano", choices=["nano", "small", "medium", "base"])
    ap.add_argument("--init", default=None, help="checkpoint to start from (fine-tune)")
    ap.add_argument("--epochs", type=int, default=30)
    ap.add_argument("--batch", type=int, default=8)
    ap.add_argument("--accum", type=int, default=2)
    ap.add_argument("--lr", type=float, default=1e-4)
    ap.add_argument("--resolution", type=int, default=0, help="square input size, e.g. 640 (0 = the model's default)")
    ap.add_argument("--max-minutes", type=float, default=0, help="stop training after this many minutes (0 = no cap)")
    ap.add_argument("--patience", type=int, default=int(os.environ.get("PATIENCE", 5)), help="stop when validation mAP50 has not beaten its best by --min-delta for this many epochs (0 = never)")
    ap.add_argument("--min-delta", type=float, default=float(os.environ.get("MIN_DELTA", 0.005)))
    ap.add_argument("--min-epochs", type=int, default=int(os.environ.get("MIN_EPOCHS", 6)))
    ap.add_argument("--out", default=None)
    ap.add_argument("--model-id", default="hj/patrol-det")
    ap.add_argument("--dataset-id", default="fsp/patrol-synth-v1")
    ap.add_argument("--public", action="store_true", help="make the run visible without sign-in")
    ap.add_argument("--seed", type=int, default=int(os.environ.get("SEED", "42")), help="seed Python, NumPy and PyTorch before model and loader creation")
    a = ap.parse_args()
    seed_everything(a.seed)
    import field
    label, source = field.label_of(a.data), field.source_of(a.data)
    if label == "FIELD":
        field.require_permission(a.data, "train on")
        if a.public:
            print("[gym] FIELD dataset: the run stays private on the hub (--public ignored)")
        a.public = False
    SECRET = field.confidential(a.data)
    if SECRET:   # a confidential site: private run, and no sample frames on the hub
        a.public = False; print("[gym] confidential dataset: the run stays private and no frames are posted")
    slug = re.sub(r"[^a-z0-9]+", "-", a.name.lower()).strip("-")
    out = a.out or os.path.join("runs", slug)
    os.makedirs(out, exist_ok=True)

    import rfdetr
    cls = {"nano": "RFDETRNano", "small": "RFDETRSmall", "medium": "RFDETRMedium", "base": "RFDETRBase"}[a.size]
    Model = getattr(rfdetr, cls)
    parent_run = None   # the hub run of the checkpoint we start from, for the model's lineage
    if a.init and os.path.isdir(a.init):
        from eval_detector import find_ckpt
        init_dir = a.init
        a.init = find_ckpt(a.init); print(f"[gym] starting from {a.init}")
    else:
        init_dir = os.path.dirname(a.init) if a.init else None
    if init_dir:
        try:
            parent_run = json.load(open(os.path.join(init_dir, "summary.json"))).get("run_id")
        except Exception:
            parent_run = None
    kw = {"resolution": a.resolution} if a.resolution else {}
    try:
        model = Model(pretrain_weights=a.init, trust_checkpoint=True, **kw) if a.init else Model(**kw)
    except TypeError:
        print("[gym] this rfdetr version takes no resolution in the constructor; passing it to train() instead")
        model = Model(pretrain_weights=a.init, trust_checkpoint=True) if a.init else Model()
    try:
        res = int(model.model_config.resolution)
    except Exception:
        res = a.resolution or None
    if a.resolution and res != a.resolution:
        print(f"[gym] warning: requested --resolution {a.resolution} but the model reports {res}: summary.json records both (resolution_requested vs resolution); eval_detector.py scores at the recorded resolution")
    print(f"[gym] RF-DETR {a.size} at {res}x{res} input")
    environment = runtime_environment(model, rfdetr)
    model_config = serializable_model_config(model)
    try:
        params_m = round(sum(p.numel() for p in model.model.model.parameters()) / 1e6, 1)
    except Exception:
        params_m = None
    split_counts = {}
    for sp in ("train", "valid", "test"):
        try:
            split_counts[sp] = len(json.load(open(os.path.join(a.data, sp, "_annotations.coco.json")))["images"])
        except Exception:
            pass
    fingerprints = dataset_fingerprints(a.data)
    prev_best = previous_best_ref((fingerprints.get("test") or {}).get("sha256"))   # the earlier best model, scored before training: a reference line on the live curve
    architecture = {"id": f"rfdetr.{a.size}", "family": "RF-DETR", "variant": a.size,
                    "model_class": cls, "params_m": params_m, "input_px": res,
                    "decoder": "DETR query decoder", "runtime": "PyTorch", "model_config": model_config}
    training_spec = {"epochs_requested": a.epochs, "batch_size": a.batch, "gradient_accumulation": a.accum,
                     "effective_batch_size": a.batch * a.accum, "learning_rate": a.lr,
                     "optimizer": "RF-DETR library default; resolved optimizer settings are not exposed by the wrapper",
                     "scheduler": "RF-DETR library default; resolved scheduler settings are not exposed by the wrapper",
                     "precision": "RF-DETR library default; effective autocast precision is not exposed by the wrapper",
                     "optimizer_settings_verified": False, "seed": a.seed,
                     "determinism": "seeded; GPU kernels may remain nondeterministic",
                     "early_stopping": {"patience": a.patience, "min_delta": a.min_delta, "min_epochs": a.min_epochs},
                     "time_limit_minutes": a.max_minutes}
    experiment = {"schema": "fsp.training-experiment/0.2", "architecture": architecture,
                  "training": training_spec, "dataset_fingerprints": fingerprints, "environment": environment,
                  "environment": environment,
                  "code": {"rfdetr": getattr(rfdetr, "__version__", None), "python": platform.python_version(),
                           "platform": platform.platform()}}
    json.dump({"name": a.name, "model_id": a.model_id, "dataset_id": a.dataset_id, "parent_run": parent_run, "params_m": params_m, "images": split_counts,
               "size": a.size, "resolution": res, "epochs": a.epochs, "batch": a.batch, "grad_accum": a.accum, "lr": a.lr,
               "seed": a.seed, "architecture": architecture, "training": training_spec, "dataset_fingerprints": fingerprints,
                "environment": environment,
               "experiment": experiment,
               "data": os.path.abspath(a.data), "init": os.path.abspath(a.init) if a.init else "coco", "max_minutes": a.max_minutes,
               "dataset_card": os.path.join(os.path.abspath(a.data), "dataset_card.json") if os.path.exists(os.path.join(a.data, "dataset_card.json")) else None,
               "rfdetr": getattr(rfdetr, "__version__", None), "source": source, "label": label, **({"previous_best": prev_best} if prev_best else {})}, open(os.path.join(out, "config.json"), "w"), indent=1)

    run = smp = hb = None
    PIPE_DIR = os.environ.get("FSP_PIPELINE")   # full run: forward each beat to the parent pipeline run too (gym/pipeline.py)
    _pipe = {"mod": None}

    def forward_parent(stage, frac, metrics, log_tail, epoch=None):
        # The parent pipeline run gets no heartbeat between stage boundaries, so a
        # healthy multi-hour train stage read Stalled on the hub while this child
        # trained. Forward the same beat, throttled to 60 s inside pipeline.py;
        # never raises, never blocks training.
        if not PIPE_DIR:
            return
        try:
            if _pipe["mod"] is None:
                import pipeline as _p
                _pipe["mod"] = _p
            _pipe["mod"].forward_heartbeat(PIPE_DIR, stage, frac, metrics=metrics, log_tail=log_tail, epoch=epoch)
        except Exception as e:
            print(f"[gym] parent heartbeat skipped: {e}")
    if os.environ.get("HJ_URL") and os.environ.get("HJ_RUNNER_TOKEN"):
        from hj import Hub, Heartbeat
        hub = Hub()
        cfg = {"size": a.size, "resolution": res, "max_minutes": a.max_minutes, "epochs": a.epochs, "batch": a.batch, "grad_accum": a.accum, "lr": a.lr, "init": os.path.basename(a.init) if a.init else "coco",
               "family": "RF-DETR", "architecture_id": architecture["id"], "architecture": architecture,
               "training": training_spec, "dataset_fingerprints": fingerprints, "environment": environment, "experiment": experiment, "seed": a.seed,
               "params_m": params_m, "images": split_counts, "parent_run": parent_run, "source": source, "label": label,
               **({"previous_best": prev_best} if prev_best else {})}
        import uuid
        run_id = "run-" + uuid.uuid4().hex[:8]
        smp = None   # one fixed SIM validation frame, re-scored every SAMPLE_EVERY epochs for the hub filmstrip (gym/epoch_sample.py)
        if label == "SIM" and os.environ.get("SAMPLES", "1") != "0":
            try:
                if SECRET:
                    raise RuntimeError('confidential dataset: no sample frames')
                import epoch_sample
                f_, jpg, w_, h_ = epoch_sample.pick(a.data)
                smp = {"file": f_, "jpg": jpg, "w": w_, "h": h_, "key": f"samples/{run_id}/f.jpg", "index": f"samples/{run_id}/index.json", "frames": [], "every": max(1, int(os.environ.get("SAMPLE_EVERY", "2")))}
                cfg["samples_key"] = smp["index"]
            except Exception as e:
                print(f"[gym] epoch samples off: {e}")
        run = hub.start_run(a.name, kind="train", run_id=run_id, model_id=a.model_id, dataset_id=a.dataset_id, config=cfg, visibility="public" if a.public else "private", source=label,
                            **({"parent_id": parent_run} if parent_run else {}))
        print(f"[gym] logging to huggingJorge as {run.id}")
        hb = Heartbeat(hub, run.id)   # live liveness: epoch/mAP heartbeat, throttled to 60 s
        if smp:
            try:
                hub.blob(smp["key"], smp.pop("jpg"), "image/jpeg")
            except Exception as e:
                print(f"[gym] epoch samples off: {e}"); smp = None
        if os.environ.get("FSP_PIPELINE"):   # a full run (gym/fsp_full.sh) links this run to its scorecard as soon as it starts
            try:
                import pipeline; pipeline.link(os.environ["FSP_PIPELINE"], "detector_run", run.id, detector_out=out)
            except Exception as e:
                print(f"[gym] pipeline link skipped: {e}")

    log = open(os.path.join(out, "hj_metrics.jsonl"), "a")
    best = {"map50": 0.0, "map": 0.0}
    t0 = time.time()
    # Last finished epoch's numbers, for the time-based liveness beat below: the
    # hub must hear from this run every minute, not only when an epoch finishes.
    last_beat = {"epoch": None, "metrics": None, "map50": None, "progress": None, "frac": None}

    # RF-DETR (PyTorch Lightning) writes <out>/metrics.csv; a small thread forwards each finished epoch.
    import csv, threading
    sent, stop = set(), threading.Event()

    def forward():
        path = os.path.join(out, "metrics.csv")
        rows = []
        if os.path.exists(path):
            with open(path, newline="") as f:
                rows = list(csv.DictReader(f))
        by_epoch = {}
        for r in rows:
            ep = r.get("epoch")
            if ep in (None, ""):
                continue
            d = by_epoch.setdefault(int(float(ep)), {})
            for k, v in r.items():
                try:
                    if v not in (None, "") and k not in ("epoch", "step"):
                        d[k] = float(v)
                except ValueError:
                    pass
        done_epochs = sorted(by_epoch)[:-1] if not stop.is_set() else sorted(by_epoch)   # the last one may still be filling
        for ep in done_epochs:
            if ep in sent:
                continue
            d = by_epoch[ep]
            vals = {k: v for k, v in d.items() if "/" in k and ("loss" in k or "mAP" in k or "AP" in k or "lr" in k)}   # per-class AP too, when the trainer logs it
            m50 = d.get("val/ema_mAP_50", d.get("val/mAP_50"))
            m = d.get("val/ema_mAP_50_95", d.get("val/mAP_50_95"))
            if m50 is not None and m50 != m50:
                print(f"[gym] epoch {ep}: map50 nan, not counted", flush=True)
                continue
            if m50 is not None:
                vals["val/map50"] = m50; best["map50"] = max(best["map50"], m50)
            if m is not None:
                vals["val/map"] = m; best["map"] = max(best["map"], m)
            loss = next((v for k, v in d.items() if k.startswith("train/loss")), None)
            if loss is not None:
                vals["train/loss"] = loss
            vals["time/epoch_min"] = (time.time() - t0) / 60 / (ep + 1)   # running average since the start, as before
            now = time.time()
            vals["time/elapsed_min"] = (now - t0) / 60
            log.write(json.dumps({"epoch": ep, "t": now, **vals}) + "\n"); log.flush()
            if run:
                key = ("val/map50", "val/map", "train/loss", "time/epoch_min", "time/elapsed_min")   # headline keys first: the hub keeps 64 per epoch
                run.log(ep, dict(([(k, vals[k]) for k in key if k in vals] + [(k, v) for k, v in vals.items() if k not in key])[:60]))
            if hb:   # live heartbeat (throttled to 60 s): epoch, mAP50, loss, best mAP50 — the hub derives running/stalled from this
                hb.beat(stage="train", epoch=ep, progress=(ep + 1) / max(1, a.epochs) if a.epochs else None,
                        metrics={k: vals[k] for k in ("val/map50", "val/map", "train/loss") if vals.get(k) is not None} | {"best_map50": best["map50"]},
                        log_tail=f"epoch {ep}: map50 {vals.get('val/map50', float('nan')):.4f} loss {vals.get('train/loss', float('nan')):.4f}")
            # The parent pipeline run shows this training live: same epoch, metrics
            # and log line, with progress as the pipeline's share of the whole night.
            forward_parent("train", (ep + 1) / max(1, a.epochs) if a.epochs else None,
                           metrics={k: vals[k] for k in ("val/map50", "val/map", "train/loss") if vals.get(k) is not None} | {"best_map50": best["map50"]},
                           log_tail=f"epoch {ep}: map50 {vals.get('val/map50', float('nan')):.4f} loss {vals.get('train/loss', float('nan')):.4f}", epoch=ep)
            # Remember this epoch for the time-based liveness beat: between
            # finished epochs the watcher re-sends these numbers, labelled as
            # the epoch now in progress, so the run stays Live.
            last_beat.update({"epoch": ep,
                              "metrics": {k: vals[k] for k in ("val/map50", "val/map", "train/loss") if vals.get(k) is not None} | {"best_map50": best["map50"]},
                              "map50": vals.get("val/map50"),
                              "progress": (ep + 1) / max(1, a.epochs) if a.epochs else None,
                              "frac": (ep + 1) / max(1, a.epochs) if a.epochs else None})
            sent.add(ep)
            if smp and (ep + 1) % smp["every"] == 0:
                smp_q.put(ep)
            vloss = vals.get("val/loss")
            vloss_s = f" val_loss {vloss:.4f}" if vloss is not None else ""
            print(f"[gym] epoch {ep}: map50 {vals.get('val/map50', float('nan')):.4f} loss {vals.get('train/loss', float('nan')):.4f}{vloss_s}")

    import queue
    smp_q = queue.Queue()

    def sampler():   # its own thread: a slow or failed sample never delays the metrics or the training
        while True:
            got = [smp_q.get()]
            while not smp_q.empty():
                got.append(smp_q.get())   # behind: jump to the newest epoch
            eps = [x for x in got if x is not None]
            ep = eps[-1] if eps else None
            if ep is not None and not any(f["epoch"] == ep for f in smp["frames"]):
                sample_one(ep)
            if None in got:
                return

    def sample_one(ep):
        try:
            ck = epoch_sample.latest_ckpt(out)
            r = epoch_sample.sample(a.data, smp["file"], ck, a.size) if ck else None
            if r:
                smp["frames"].append({"epoch": ep, "key": smp["key"], "w": smp["w"], "h": smp["h"], **r})
                hub.blob(smp["index"], json.dumps({"schema": "hj.replay/0.1", "label": "SIM", "run_id": run.id, "conf": epoch_sample.CONF, "iou": epoch_sample.IOU, "frames": smp["frames"]}).encode(), "application/json")
        except Exception as e:
            print(f"[gym] epoch sample skipped: {e}")
    smp_thread = None
    if smp:
        smp_thread = threading.Thread(target=sampler, daemon=True); smp_thread.start()

    capped = {"hit": False, "why": None}
    halt_lock = threading.Lock()
    train_done = threading.Event()   # set in the finally below, when model.train() returns or raises

    def plateau():
        """(reason, diag) from metrics.csv via the testable module-level rule."""
        return plateau_decision(read_val_map50_series(os.path.join(out, "metrics.csv")),
                                a.patience, a.min_delta, a.min_epochs)

    def halt(why):
        """Stop training, and verify the stop actually happened.

        SIGINT first (the old behaviour: Lightning is asked to stop gracefully
        and the finally block below then writes summary.json). But v7 proved a
        SIGINT can be swallowed — the watcher logged the stop at epoch 7 and
        training ran on to epoch 11 — so a watchdog escalates to SIGTERM if
        model.train() has still not returned after ESCALATE_AFTER_S. SIGTERM
        kills the process outright, so no summary.json is written in that path:
        the stop marker below and the per-epoch best checkpoint on disk are the
        record instead. (Deliberately no SIGTERM handler that raises: it would
        route through the finally block's sampler join, which can take up to
        300 s, and an operator's SIGTERM must stop the run promptly.)
        """
        with halt_lock:
            if capped["hit"]:
                return
            capped["hit"], capped["why"] = True, why
        try:
            json.dump({"stopped_by": why, "at_unix": round(time.time())},
                      open(os.path.join(out, "stopped_by.json"), "w"))
        except Exception as e:
            print(f"[gym] could not write stopped_by.json: {e}")
        print(f"[gym] stopping early: {why}; keeping the best checkpoint", flush=True)
        os.kill(os.getpid(), signal.SIGINT)
        threading.Thread(target=wait_and_escalate,
                         args=(train_done, lambda sig: os.kill(os.getpid(), sig)),
                         daemon=True).start()

    def time_beat():
        """Liveness between finished epochs, on the watcher's 30 s poll.

        Heartbeat.beat() and forward_heartbeat() each throttle to 60 s
        internally, so this posts at most once a minute and never blocks
        training. Never raises: hb.beat() and forward_parent() both swallow
        hub failures by design."""
        ep, prog, metrics, tail = liveness_payload(last_beat["epoch"], last_beat["metrics"], last_beat["map50"], a.epochs)
        if hb:
            hb.beat(stage="train", epoch=ep, progress=prog, metrics=metrics, log_tail=tail)
        forward_parent("train", last_beat["frac"], metrics=metrics, log_tail=tail, epoch=ep)

    def watch():
        while not stop.wait(30):
            try:
                forward()
                time_beat()   # ~6 min epochs vs the hub's 300 s staleness rule: beat on time, not only on epoch end
                if os.path.exists(os.path.join(out, "STOP")):
                    halt("STOP file found in the run folder")
                why, diag = plateau()
                if diag["epochs"]:
                    slope = f"{diag['slope']:+.5f}/epoch" if diag["slope"] is not None else "n/a"
                    last5 = f"{diag['last_window_max']:.3f}" if diag["last_window_max"] is not None else "n/a"
                    print(f"[gym] plateau check: {diag['epochs']} epochs, best {diag['best']:.3f} at epoch {diag['best_epoch']}, "
                          f"last {a.patience} max {last5}, trend {slope} -> {'stop' if why else 'continue'}", flush=True)
                if why:
                    halt(why)
            except Exception as e:
                print(f"[gym] metrics watcher: {e}")

    threading.Thread(target=watch, daemon=True).start()
    time_beat()   # first liveness beat at training start, not after the first epoch (~6 min in)
    if a.max_minutes:
        def cap():
            if not stop.wait(a.max_minutes * 60):
                halt(f"time cap of {a.max_minutes:.0f} min")
        threading.Thread(target=cap, daemon=True).start()
    ok = False
    try:
        tkw = {"resolution": a.resolution} if a.resolution and res != a.resolution else {}
        model.train(dataset_dir=a.data, epochs=a.epochs, batch_size=a.batch, grad_accum_steps=a.accum, lr=a.lr, output_dir=out, compute_val_loss=True, **tkw)
        ok = True
    except (KeyboardInterrupt, SystemExit):   # Lightning turns the cap's Ctrl-C into a clean shutdown and sys.exit(1)
        ok = capped["hit"]
        if not ok:
            raise
    finally:
        train_done.set()   # the SIGINT watchdog in halt(): training has returned
        stop.set()
        try:
            forward()
        except Exception:
            pass
        if smp_thread:   # the last epoch too, then let the sampler finish (bounded: one CPU sample at most)
            if sent:
                smp_q.put(max(sent))
            smp_q.put(None); smp_thread.join(timeout=300)
        hours = (time.time() - t0) / 3600
        summary = {"ok": ok, "stopped_by": capped["why"], "started_unix": round(t0), "best_val_map50": round(best["map50"], 4), "best_val_map": round(best["map"], 4), "best_map50": round(best["map50"], 4), "split": "valid", "source": source, "label": label, "gpu_hours": round(hours, 2),
                   "resolution": res, "resolution_requested": a.resolution or None,
                   "best_map50_source": "trainer val/ema_mAP_50 on the valid split, NOT the gym scorer: score the best checkpoint with gym/eval_detector.py for a comparable test number (best_map50 is kept under this name for old readers only)",
                   "best_map50_is_gym_scorer": False,
                   "epochs_done": len(sent), "time_capped": capped["hit"],
                   "seed": a.seed, "architecture_id": architecture["id"], "architecture": architecture,
                   "training": training_spec, "dataset_fingerprints": fingerprints, "environment": environment,
                   "scorer_version": __import__("detscore").SCORER_VERSION}   # best_map50 kept for old readers
        try:   # content hashes, hash chain and (with ~/.fsp/signing.key) a signature; never stops a run
            import glob as _glob, provenance
            from eval_detector import find_ckpt
            best_ck = find_ckpt(out) if _glob.glob(os.path.join(out, "*.pth")) else None
            prods = [p for p in [best_ck, os.path.join(out, "config.json")] + sorted(_glob.glob(os.path.join(out, "*.onnx"))) if p]
            # only artefacts that exist are attested: provenance.attest refuses a manifest that omits a named file,
            # and dataset_card.json is optional (a folder built without fsp_to_coco.py has none).
            mats = [p for p in [os.path.join(a.data, sp, "_annotations.coco.json") for sp in ("train", "valid")] + [os.path.join(a.data, "dataset_card.json")] if os.path.exists(p)]
            summary["attestation"] = provenance.attest(out, "train", prods, mats, label=label)
            print(f"[gym] artefacts hashed{' and signed' if summary['attestation']['signed'] else ''}: manifest {summary['attestation']['manifest_sha256'][:16]}")
        except Exception as e:
            print(f"[gym] provenance skipped: {e}")
        json.dump({**summary, "run_id": run.id if run else None}, open(os.path.join(out, "summary.json"), "w"), indent=1)
        if run:
            run.finish("done" if ok else "failed", summary)
        print(f"[gym] {'done' if ok else 'stopped'}: {summary} · checkpoints in {out}")


if __name__ == "__main__":
    main()
