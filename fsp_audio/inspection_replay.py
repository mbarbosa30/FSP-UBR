"""Offline SIM evaluation only: pair frozen vehicle audio and image evidence on one clock."""
import argparse
from collections import Counter
import hashlib
import io
import json
import math
from pathlib import Path
import re
import time
import wave

from fsp_audio import scenarios, site_replay


SCHEMA = "fsp.inspection-pair/0.1"
TIER = "offline_sim_evaluation_only"
FS, MICS, HOP_MS = 16000, 4, 100
WINDOW_MS = site_replay.DURATION_S * 1000
TICKS = range(HOP_MS // 2, WINDOW_MS, HOP_MS)
VEHICLE_LABELS = {"ours-7": ("vehicle",), "det10": ("car", "truck")}


def _sha(data):
    return hashlib.sha256(data).hexdigest()


def _json(obj):
    return json.dumps(obj, allow_nan=False, sort_keys=True, separators=(",", ":")) + "\n"


def _unique(pairs):
    obj = dict(pairs)
    if len(obj) != len(pairs):
        raise ValueError("duplicate manifest key")
    return obj


def _keys(obj, fields):
    if not isinstance(obj, dict) or set(obj) != set(fields.split()):
        raise ValueError(f"expected exactly: {fields}")


def _timestamp(obj, key, expected):
    if type(obj[key]) is not int or obj[key] != expected:
        raise ValueError(f"expected {key}={expected} on the exact SIM clock (no drift)")


def _media(root, item, scene, filename):
    if item["scene_id"] != scene:
        raise ValueError("mismatched scene_id")
    path = root / filename
    if item["file"] != filename or path.is_symlink() or not path.is_file():
        raise ValueError(f"expected local generated file {filename}")
    data = path.read_bytes()
    if _sha(data) != item["sha256"]:
        raise ValueError(f"sha256 mismatch: {filename}")
    return data


def _inputs(manifest):
    """Validate the entire pair before loading either model. Consume the bytes we hashed."""
    raw = manifest.read_bytes()
    doc = json.loads(raw.decode("utf-8"), object_pairs_hook=_unique)
    _keys(doc, "schema label source split task clock scene_id audio frames")
    if (doc["schema"], doc["label"], doc["source"], doc["split"], doc["clock"]) != (
            SCHEMA, "SIM", "generated", "evaluation", "sim_ms"):
        raise ValueError("only generated SIM evaluation pairs on the sim_ms clock are supported")
    if doc["task"] != "vehicle":
        raise ValueError("the only supported inspection task is vehicle")
    scene = doc["scene_id"]
    if not isinstance(scene, str) or not re.fullmatch(r"sim-[0-9a-f]{16}", scene):
        raise ValueError("expected opaque sim- scene_id with 16 lowercase hex digits")
    audio = doc["audio"]
    _keys(audio, "scene_id start_ms end_ms geometry file sha256")
    _timestamp(audio, "start_ms", 0)
    _timestamp(audio, "end_ms", WINDOW_MS)
    if audio["geometry"] != "xvf3800":
        raise ValueError("expected xvf3800 mic order")
    wav = _media(manifest.parent, audio, scene, scene + ".wav")
    n = FS * site_replay.DURATION_S
    try:
        with wave.open(io.BytesIO(wav), "rb") as f:
            if (f.getframerate(), f.getnchannels(), f.getsampwidth(), f.getnframes(),
                    f.getcomptype()) != (FS, MICS, 2, n, "NONE"):
                raise ValueError("expected 5 s 16 kHz four-mic PCM16 WAV")
            pcm = f.readframes(n + 1)
    except (wave.Error, EOFError) as exc:
        raise ValueError("invalid SIM WAV") from exc
    if len(pcm) != n * MICS * 2:
        raise ValueError("incomplete SIM WAV")
    if not isinstance(doc["frames"], list) or len(doc["frames"]) != len(TICKS):
        raise ValueError(f"expected {len(TICKS)} paired frames")
    images = []
    for frame, t in zip(doc["frames"], TICKS):
        _keys(frame, "scene_id t_ms file sha256")
        _timestamp(frame, "t_ms", t)
        png = _media(manifest.parent, frame, scene, f"{scene}-{t:04d}.png")
        if not png.startswith(b"\x89PNG\r\n\x1a\n"):
            raise ValueError("expected generated PNG")
        images.append(png)
    return scene, _sha(raw), pcm, images


def generate(out, seed=7):
    """Smoke fixture: one service vehicle pass in a humming yard; both renders share its interval."""
    import numpy as np
    from PIL import Image
    from edge import synth
    from fsp_audio import array, scenes, sources

    if seed < 0:
        raise ValueError("seed must be nonnegative")
    rng = np.random.default_rng(seed)
    scene = "sim-" + _sha(f"yard-v1:{seed}".encode())[:16]
    start = int(rng.integers(5, 16)) * HOP_MS
    end = start + 3000
    scenario = [(start / 1000, end / 1000, "vehicle", False)]
    n, a, b = (ms * FS // 1000 for ms in (WINDOW_MS, start, end))
    samples = .001 * sources.bed_hum(rng, n, FS)[:, None] + rng.normal(0, .0001, (n, MICS))
    mics = np.asarray(array.GEOMETRIES["xvf3800"]) + [0., 0., .3]
    # Image left to right corresponds to decreasing array y. This is not camera calibration.
    pos = np.linspace([8., 4., .7], [8., -4., .7], b - a, endpoint=False)
    engine = sources.vehicle(rng, b - a, FS)
    samples[a:b] += .08 * scenes.render_point(engine, FS, pos, mics, ground_R=.5)[:b - a]

    out = Path(out)
    out.mkdir(parents=True, exist_ok=False)

    def save(name, data):
        (out / name).write_bytes(data)
        return {"scene_id": scene, "file": name, "sha256": _sha(data)}

    buf = io.BytesIO()
    with wave.open(buf, "wb") as f:
        f.setparams((MICS, 2, FS, n, "NONE", "not compressed"))
        f.writeframes(np.clip(samples * 32768, -32768, 32767).astype("<i2").tobytes())
    audio = save(scene + ".wav", buf.getvalue())
    audio.update(start_ms=0, end_ms=WINDOW_MS, geometry="xvf3800")
    frames = []
    for t in TICKS:
        rgb = synth.render(t // 50, fps=20, scenario=scenario, seed=seed)
        buf = io.BytesIO()
        Image.fromarray(rgb).save(buf, format="PNG")
        frames.append(dict(save(f"{scene}-{t:04d}.png", buf.getvalue()), t_ms=t))
    doc = {"schema": SCHEMA, "label": "SIM", "source": "generated", "split": "evaluation",
           "task": "vehicle", "clock": "sim_ms", "scene_id": scene, "audio": audio, "frames": frames}
    raw = _json(doc).encode()
    (out / "manifest.json").write_bytes(raw)
    # Generation truth is deliberately not referenced from the replay manifest.
    (out / "labels.json").write_text(_json({
        "label": "SIM", "scene_id": scene, "manifest_sha256": _sha(raw), "seed": seed,
        "generator": "yard-v1", "vehicle_start_ms": start, "vehicle_end_ms": end}))
    return out / "manifest.json"


def _models(checkpoint, detector, classmap, unused_last_logit, threshold, min_score):
    """Bind only model parameters and preprocessing. No scene, paths to media, or truth."""
    import numpy as np
    import onnxruntime
    import PIL
    from PIL import Image
    import torch
    import yaml
    from edge import common, detectors
    from fsp_audio import features, metrics, model, scenes

    root = Path(__file__).resolve().parents[1]
    mapping = (root / "gym" / "classmaps" / (classmap + ".yaml")).read_bytes()
    labels = yaml.safe_load(mapping)["model_classes"]
    if ("drone" in labels or len(set(labels)) != len(labels)
            or not set(VEHICLE_LABELS[classmap]).issubset(labels)):
        raise ValueError("unsupported detector class map")
    frozen, checkpoint_sha = site_replay._load(checkpoint)
    graph = Path(detector).read_bytes()
    net = detectors.OnnxDetector(graph, decoder="rfdetr", labels=labels, score_floor=min_score,
                                 providers=("CPUExecutionProvider",))
    inputs = net.s.get_inputs()
    outputs = {o.name: o.shape for o in net.s.get_outputs()}
    width = len(labels) + int(unused_last_logit)
    if (len(inputs) != 1 or inputs[0].shape != [1, 3, net.size, net.size]
            or set(outputs) != {"dets", "labels"} or len(outputs["dets"]) != 3
            or outputs["dets"][0] != 1 or outputs["dets"][-1] != 4
            or outputs["labels"] != [1, outputs["dets"][1], width]):
        raise ValueError("expected fixed batch-one RF-DETR dets/labels matching the declared class map")

    def hear(pcm):
        samples = np.frombuffer(pcm, "<i2").reshape(-1, MICS).astype(np.float32) / 32768.
        return site_replay._predict(samples, frozen, threshold)

    def see(png):
        with Image.open(io.BytesIO(png), formats=["PNG"]) as image:
            if image.mode != "RGB" or image.is_animated:
                raise ValueError("expected a single RGB PNG")
            rgb = np.asarray(image)
        return net.detect(common.Frame(0, 0., b"", _img=rgb))

    modules = (site_replay, scenarios, model, features, metrics, scenes, common, detectors)
    provenance = {
        "audio": {"model": "SELDNet", "checkpoint_sha256": checkpoint_sha, "device": "cpu",
                  "vehicle_channel": scenarios.CLASSES.index("vehicle"), "torch": str(torch.__version__),
                  "alarm_min_frames": metrics.ALARM_MIN_FRAMES, "alarm_gap": metrics.ALARM_GAP},
        "vision": {"model": "RF-DETR", "onnx_sha256": _sha(graph), "provider": net.provider,
                   "size": net.size, "classmap_sha256": _sha(mapping), "classes": labels,
                   "onnxruntime": onnxruntime.__version__, "pillow": PIL.__version__},
        "numpy": np.__version__, "source_sha256": {
            m.__name__: _sha(Path(m.__file__).read_bytes()) for m in modules},
        "replay_sha256": _sha(Path(__file__).read_bytes()),
    }
    return hear, see, provenance


def _visual_score(detections, classes, wanted):
    best = None
    for d in detections:
        label, score = d["label"], d["score"]
        if label not in classes or label == "drone":
            raise ValueError("unsupported detector label")
        if not math.isfinite(score) or not 0 <= score <= 1:
            raise ValueError("invalid detector score")
        if label in wanted and (best is None or score > best):
            best = score
    return best


def _timed(fn, arg):
    start = time.perf_counter_ns()
    result = fn(arg)
    return result, (time.perf_counter_ns() - start + 999999) // 1000000


def replay(manifest, checkpoint, detector, out, *, classmap, threshold, min_score,
           unused_last_logit=False):
    if classmap not in VEHICLE_LABELS:
        raise ValueError("unsupported detector class map")
    if not 0 < threshold <= math.sqrt(2) or not 0 < min_score <= 1:
        raise ValueError("expected threshold in (0, sqrt(2)] and min-score in (0, 1]")
    out = Path(out)
    if out.exists():
        raise ValueError("choose a new replay output directory")
    scene, manifest_sha, pcm, images = _inputs(Path(manifest))
    hear, see, models = _models(checkpoint, detector, classmap, unused_last_logit, threshold, min_score)
    config = {"label": "SIM", "tier": TIER, "scene_id": scene, "manifest_sha256": manifest_sha,
              "task": "vehicle", "classmap": classmap, "unused_last_logit": unused_last_logit,
              "threshold": threshold, "min_score": min_score, "threshold_role": "experiment_only",
              "models": models}
    fingerprint = _sha(_json(config).encode())
    # One simulated CPU worker in input-ready order. Slow camera frames can delay the audio job.
    rows, ready = [], 0
    for t, png in zip(TICKS, images):
        detections, elapsed = _timed(see, png)
        ready = max(t, ready) + elapsed
        score = _visual_score(detections, models["vision"]["classes"], VEHICLE_LABELS[classmap])
        rows.append({"scene_id": scene, "label": "SIM", "tier": TIER, "fingerprint": fingerprint,
                     "t_ms": t, "vision_inference_ms": elapsed, "vision_available_ms": ready,
                     "vision_score": score, "vision_active": score is not None and score >= min_score})

    start = max(WINDOW_MS, ready)
    predictions, elapsed = _timed(hear, pcm)
    available = start + elapsed
    if len(predictions) != len(TICKS):
        raise ValueError("missing SELDNet frames")
    k = scenarios.CLASSES.index("vehicle")
    for row, frame in zip(rows, predictions):
        if frame["t_s"] != row["t_ms"] / 1000:
            raise ValueError("SELDNet frame clock mismatch")
        audio, vision = frame["active"][k], row["vision_active"]
        decision = ("both" if vision else "audio_only") if audio else ("vision_only" if vision else "neither")
        row.update(audio_score=frame["scores"][k], audio_active=audio, audio_available_ms=available,
                   available_ms=max(available, row["vision_available_ms"]), decision=decision)

    payload = "".join(_json(row) for row in rows).encode()
    run = {"schema": "fsp.inspection-replay/0.1", "config": config, "fingerprint": fingerprint,
           "decisions_sha256": _sha(payload), "counts": dict(Counter(r["decision"] for r in rows)),
           "timing": {"clock": "sim_ms", "schedule": "serial_host_cpu", "audio_window_end_ms": WINDOW_MS,
                      "audio_start_ms": start, "audio_inference_ms": elapsed, "audio_available_ms": available},
           "limitations": "Generated SIM only. Evidence agreement, not identity, accuracy or live latency."}
    out.mkdir(parents=True, exist_ok=False)
    (out / "decisions.jsonl").write_bytes(payload)
    (out / "run.json").write_text(json.dumps(run, indent=2, allow_nan=False) + "\n")
    return run


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    gen = commands.add_parser("generate", help="make a symbolic yard smoke fixture, not an accuracy set")
    gen.add_argument("--out", required=True, type=Path, help="new SIM fixture directory")
    gen.add_argument("--seed", type=int, default=7)
    run = commands.add_parser("replay", help="run both local frozen models on a generated SIM pair")
    run.add_argument("--manifest", required=True, type=Path)
    run.add_argument("--checkpoint", required=True, type=Path, help="trusted local fsp_audio best.pt")
    run.add_argument("--detector", required=True, type=Path, help="self-contained local RF-DETR ONNX")
    run.add_argument("--classmap", required=True, choices=VEHICLE_LABELS, help="verified zero-based output order")
    run.add_argument("--unused-last-logit", action="store_true", help="export has one verified unused final channel")
    run.add_argument("--threshold", required=True, type=float, help="experimental ACCDOA threshold")
    run.add_argument("--min-score", required=True, type=float, help="experimental detector score floor")
    run.add_argument("--out", required=True, type=Path, help="new evaluation output directory")
    args = vars(parser.parse_args(argv))
    try:
        if args.pop("command") == "generate":
            print(f"Generated SIM smoke fixture: {generate(**args)}")
        else:
            result = replay(**args)
            print(f"Offline SIM vehicle evidence: {result['counts']} -> {args['out']}")
    except (ImportError, OSError, ValueError, RuntimeError, KeyError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
