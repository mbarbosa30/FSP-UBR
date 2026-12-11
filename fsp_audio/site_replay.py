"""Offline SIM only: replay procedural four-mic episodes through a frozen SELDNet on CPU."""
import argparse
import hashlib
import io
import json
import math
from pathlib import Path
from tempfile import NamedTemporaryFile


DURATION_S = 5
TIER = "offline_sim_frozen_model"


def _json(obj):
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), allow_nan=False)


def _sha(data):
    return hashlib.sha256(data).hexdigest()


def _write(path, text):
    with NamedTemporaryFile("w", dir=path.parent, delete=False, encoding="utf-8") as f:
        f.write(text)
    Path(f.name).replace(path)


def _load(checkpoint):
    import torch
    from fsp_audio import features, model, scenarios

    # Hash the exact byte stream loaded, including the saved normalization statistics.
    data = Path(checkpoint).read_bytes()
    state = torch.load(io.BytesIO(data), map_location="cpu", weights_only=True)
    if not isinstance(state, dict) or state.get("classes") != scenarios.CLASSES:
        raise ValueError("expected best.pt with classes in scenarios.CLASSES order")
    stats = torch.tensor([state["mean"], state["std"]], dtype=torch.float32)
    if (stats.shape != (2, features.N_FEAT) or not torch.isfinite(stats).all()
            or not (stats[1] > 0).all()):
        raise ValueError("expected finite per-feature mean and positive std")
    net = model.SELDNet(n_classes=len(scenarios.CLASSES)).float()
    net.load_state_dict(state["model"], strict=True)
    net.eval().requires_grad_(False)
    return (net, stats[0, :, None, None], stats[1, :, None, None]), _sha(data)


def _predict(audio, frozen, threshold):
    """Only samples, frozen model/statistics and experimental threshold cross this boundary."""
    import numpy as np
    import torch
    from fsp_audio import features, metrics, scenarios, scenes

    net, mean, std = frozen
    with torch.inference_mode():
        # Match the float16 feature storage and float32 inference in data.py / train.py.
        x = torch.from_numpy(features.features(audio).astype(np.float16)).float()
        acc = net(((x - mean) / std)[None])[0].numpy()
    expected = (round(DURATION_S / scenes.HOP_S), len(scenarios.CLASSES), 2)
    if acc.shape != expected or not np.isfinite(acc).all():
        raise ValueError("invalid SELDNet ACCDOA output")
    active, az = metrics.decode(acc, threshold)
    scores = np.linalg.norm(acc, axis=-1)
    return [{"t_s": round((i + 0.5) * scenes.HOP_S, 6), "scores": scores[i].tolist(),
             "azimuth_deg": az[i].tolist(), "active": active[i].tolist()}
            for i in range(len(acc))]


def _frames(cache, audio, frozen, config, episode):
    # No scene manifests or labels in the cache key or cache payload.
    key = _sha(_json([config, episode]).encode())
    path = cache / (key + ".json")
    if path.is_file():
        try:
            entry = json.loads(path.read_text())
            frames = entry["frames"]
            if entry["sha256"] == _sha(_json([key, frames]).encode()):
                return key, frames, True
        except (KeyError, TypeError, ValueError):
            pass  # Incomplete or damaged cache: recompute from the rendered waveform.
    frames = _predict(audio, frozen, config["threshold"])
    _write(path, _json({"frames": frames, "sha256": _sha(_json([key, frames]).encode())}))
    return key, frames, False


def replay(checkpoint, out, *, threshold, seed=7, episodes=2):
    if not math.isfinite(threshold) or not 0 < threshold <= math.sqrt(2):
        raise ValueError("supply an experimental ACCDOA threshold in (0, sqrt(2)]")
    if seed < 0 or episodes < 1:
        raise ValueError("seed must be nonnegative and episodes positive")

    import numpy as np
    import torch
    from fsp_audio import array, features, metrics, model, scenarios, scenes, sources

    # array.geometry treats a same-named local file as an override. Use only the preset.
    if Path(array.DEFAULT_GEOMETRY).exists():
        raise ValueError("a local file shadows the built-in array geometry")
    frozen, checkpoint_sha = _load(checkpoint)
    modules = (model, features, metrics, array, scenarios, scenes, sources)
    source_files = [Path(__file__), *(Path(m.__file__) for m in modules)]
    config = {
        "schema": "fsp.audio-site-replay/0.1", "label": "SIM", "tier": TIER,
        "checkpoint_sha256": checkpoint_sha, "classes": scenarios.CLASSES,
        "threshold": threshold, "threshold_role": "experiment_only",
        "alarm_min_frames": metrics.ALARM_MIN_FRAMES, "alarm_gap": metrics.ALARM_GAP,
        "generator": scenes.GENERATOR_VERSION, "engine": "freefield", "source": "procedural",
        "geometry": array.DEFAULT_GEOMETRY, "sample_rate_hz": array.FS, "duration_s": DURATION_S,
        "frame_hop_s": scenes.HOP_S, "features": "logmel+gcc-phat/f16->f32/checkpoint-normalized",
        "device": "cpu", "numpy": np.__version__, "torch": str(torch.__version__),
        "source_sha256": {p.name: _sha(p.read_bytes()) for p in source_files},
    }
    out = Path(out)
    cache = out / "cache"
    cache.mkdir(parents=True, exist_ok=True)
    predictions, labels, keys = [], [], []
    hits = 0
    for i in range(episodes):
        kind = "event" if i % 2 == 0 else "background"
        audio, manifest, truth = scenes.make_clip(
            seed + i, DURATION_S, kind, engine="freefield", geometry=array.DEFAULT_GEOMETRY,
            bank=None, p_real=0.0, noise_bank=None, noise_share=0.0)
        episode = {"seed": seed + i, "kind": kind, "shape": list(audio.shape),
                   "dtype": audio.dtype.str, "audio_sha256": _sha(audio.tobytes())}
        key, frames, hit = _frames(cache, audio, frozen, config, episode)
        keys.append(key)
        hits += int(hit)
        common = {"episode_id": f"sim-{seed + i}-{episode['audio_sha256'][:12]}", "label": "SIM", "tier": TIER,
                  "audio_sha256": episode["audio_sha256"], "classes": scenarios.CLASSES}
        predictions.append(_json({**common, "fingerprint": key, "checkpoint_sha256": checkpoint_sha,
                                  "threshold": threshold, "threshold_role": config["threshold_role"],
                                  "frames": frames}))
        labels.append(_json({**common, "manifest": manifest, "active": truth["active"].tolist(),
                             "azimuth_deg": truth["azimuth_deg"].tolist()}))

    run = {"config": config, "seed": seed, "episodes": episodes, "cache_hits": hits,
           "episode_fingerprints": keys,
           "limitations": "Procedural SIM only; no field validation, site synchronisation, "
                          "online trainer integration or threshold calibration."}
    _write(out / "predictions.jsonl", "\n".join(predictions) + "\n")
    _write(out / "labels.jsonl", "\n".join(labels) + "\n")
    _write(out / "run.json", json.dumps(run, indent=2, allow_nan=False) + "\n")
    return run


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--checkpoint", type=Path, required=True, help="local fsp_audio best.pt")
    parser.add_argument("--threshold", type=float, required=True, help="experiment only, not installed")
    parser.add_argument("--out", type=Path, required=True, help="dedicated replay output directory")
    parser.add_argument("--seed", type=int, default=7)
    parser.add_argument("--episodes", type=int, default=2, help="alternating event/background clips")
    args = parser.parse_args(argv)
    try:
        run = replay(**vars(args))
    except (OSError, ValueError, KeyError, RuntimeError) as exc:
        parser.error(str(exc))
    print(f"Offline SIM: {run['episodes']} episodes ({run['cache_hits']} cached) -> {args.out}")


if __name__ == "__main__":
    main()
