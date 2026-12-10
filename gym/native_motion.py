"""Private, offline temporal motion replay over verified UBR native-series exports."""
import argparse
import hashlib
import io
import json
import os
from collections import defaultdict, deque
from pathlib import Path

import numpy as np

from lap_benchmark import write

HISTORY_SECONDS = 4
HORIZON_SECONDS = 3
MAX_GAP_SECONDS = 1.5
SPLITS = ("train", "valid", "test")


def load_recordings(manifest):
    document = json.loads(manifest.read_text())
    if document.get("schema") != "fsp.native-motion-split/1":
        raise ValueError("expected fsp.native-motion-split/1")
    partitions = {key: [] for key in SPLITS}
    groups = defaultdict(set)
    boot_ids = set()
    for entry in document["recordings"]:
        split, site, route, boot = (entry[key] for key in ("split", "site", "route", "boot"))
        if split not in partitions or not all(isinstance(value, str) and value for value in (site, route, boot)):
            raise ValueError("every recording requires a split, site, route and native boot ID")
        groups[(site, route)].add(split)
        if len(groups[(site, route)]) > 1 or boot in boot_ids:
            raise ValueError("a route cannot cross partitions and a boot can only appear once")
        boot_ids.add(boot)
        body = (manifest.parent / entry["series"]).read_bytes()
        if hashlib.sha256(body).hexdigest() != entry["sha256"]:
            raise ValueError("native series fingerprint mismatch")
        series = json.loads(body)
        if series.get("schema") != "fsp.native-series/0.1":
            raise ValueError("unsupported native odometry format")
        motion = examples(series["boots"][boot]["odom"])
        if not len(motion["target"]):
            raise ValueError("native boot has no complete motion windows")
        partitions[split].append(motion)
    if not all(partitions.values()):
        raise ValueError("independent routes are required for train, validation and test")
    return partitions


def examples(odom):
    t = np.asarray(odom["t"], dtype=float)
    xy = np.column_stack((odom["x"], odom["y"])).astype(float)
    if len(t) != len(xy) or not np.isfinite(t).all() or not np.isfinite(xy).all() or np.any(np.diff(t) <= 0):
        raise ValueError("native odometry must be finite and strictly ordered within one boot")
    features, targets, feature_times = [], [], []
    gaps = np.flatnonzero(np.diff(t) > MAX_GAP_SECONDS) + 1
    for segment in np.split(np.arange(len(t)), gaps):
        if len(segment) < 2:
            continue
        stamps, positions = t[segment], xy[segment]
        ticks = np.arange(np.ceil(stamps[0]), np.floor(stamps[-1]) + 1)
        # Each feature uses only observations at or before its grid time. Targets use
        # the same measurement contract, after the prediction horizon has elapsed.
        inds = np.searchsorted(stamps, ticks, side="right") - 1
        observed = positions[inds]
        delta = np.diff(observed, axis=0)
        speed = np.linalg.norm(delta, axis=1)
        for i in range(HISTORY_SECONDS, len(ticks) - HORIZON_SECONDS, HORIZON_SECONDS):
            start = i - HISTORY_SECONDS
            history = delta[start:i]
            previous = np.vstack((history[:1], history[:-1]))
            turn = np.arctan2(
                previous[:, 0] * history[:, 1] - previous[:, 1] * history[:, 0],
                np.sum(previous * history, axis=1),
            )
            features.append(np.column_stack((speed[start:i], turn, (ticks - stamps[inds])[start + 1:i + 1])))
            targets.append(float(speed[i:i + HORIZON_SECONDS].sum()))
            feature_times.append(ticks[start + 1:i + 1])
    return {"features": np.asarray(features, dtype=np.float32), "target": np.asarray(targets, dtype=np.float32),
            "feature_times": np.asarray(feature_times, dtype=np.float64)}


def fit(partitions, out, *, epochs, seed):
    import torch

    torch.manual_seed(seed)
    torch.set_num_threads(1)
    nn = torch.nn

    def tensors(split):
        x = torch.from_numpy(np.concatenate([m["features"] for m in partitions[split]]))
        y = torch.from_numpy(np.concatenate([m["target"] for m in partitions[split]]))
        return x, y

    class MotionNet(nn.Module):
        def __init__(self):
            super().__init__()
            self.encoder = nn.GRU(3, 32, batch_first=True)
            self.distance = nn.Sequential(nn.Linear(32, 1), nn.Softplus())

        def forward(self, history):
            _, state = self.encoder(history)
            return self.distance(state[-1]).squeeze(-1)

    train_x, train_y = tensors("train")
    valid_x, valid_y = tensors("valid")
    model = MotionNet()
    parameters = tuple(model.parameters())
    best = None
    curve = []
    for _ in range(epochs):
        model.train()
        for batch in torch.randperm(len(train_x)).split(128):
            model.zero_grad(set_to_none=True)
            loss = nn.functional.smooth_l1_loss(model(train_x[batch]), train_y[batch])
            loss.backward()
            # A small CPU baseline needs no compiled optimizer state.
            with torch.no_grad():
                for parameter in parameters:
                    parameter.add_(parameter.grad, alpha=-0.05)
        model.eval()
        with torch.no_grad():
            validation = float((model(valid_x) - valid_y).abs().mean())
        curve.append(validation)
        if best is None or validation < best[0]:
            best = (validation, {key: value.clone() for key, value in model.state_dict().items()})
    model.load_state_dict(best[1])
    per_boot = []
    for motion in partitions["test"]:
        x, target = motion["features"], motion["target"]
        persistence = x[:, -1, 0] * HORIZON_SECONDS
        with torch.no_grad():
            neural = model(torch.from_numpy(x)).numpy()
        memory = deque(maxlen=32)
        corrected = []
        for estimate, actual in zip(neural, target):
            corrected.append(max(0.0, estimate + (float(np.median(memory)) if memory else 0.0)))
            # The next window begins after this target interval has elapsed.
            memory.append(float(actual - estimate))
        per_boot.append({key: float(np.mean(np.abs(prediction - target))) for key, prediction in (
            ("persistence", persistence), ("neural", neural), ("neural_with_recent_residuals", corrected),
        )})
    checkpoint = io.BytesIO()
    torch.save({"weights": best[1], "seed": seed, "history_s": HISTORY_SECONDS, "horizon_s": HORIZON_SECONDS}, checkpoint)
    checkpoint_path = out / "motion.pt"
    with checkpoint_path.open("xb") as file:
        file.write(checkpoint.getbuffer())
    return {
        "schema": "fsp.native-motion-replay/1",
        "visibility": "private",
        "horizon_s": HORIZON_SECONDS,
        "seed": seed,
        "windows": {split: sum(len(m["target"]) for m in records) for split, records in partitions.items()},
        "validation_mae_by_epoch_m": curve,
        "per_test_boot_mae_m": per_boot,
        "mean_test_boot_mae_m": {key: float(np.mean([m[key] for m in per_boot])) for key in per_boot[0]},
        "checkpoint_sha256": hashlib.sha256(checkpoint_path.read_bytes()).hexdigest(),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--split", required=True, type=Path)
    parser.add_argument("--out", required=True, type=Path, help="new private output directory")
    parser.add_argument("--epochs", type=int, default=20)
    parser.add_argument("--seed", type=int, default=42)
    args = parser.parse_args()
    if args.epochs < 1:
        parser.error("--epochs must be positive")
    try:
        frozen_split = args.split.read_bytes()
        partitions = load_recordings(args.split)
        if frozen_split != args.split.read_bytes():
            raise ValueError("split manifest changed during validation")
        os.umask(0o077)
        args.out.mkdir(mode=0o700, parents=True, exist_ok=False)
        scorecard = fit(partitions, args.out, epochs=args.epochs, seed=args.seed)
        scorecard["split_sha256"] = hashlib.sha256(frozen_split).hexdigest()
        write(args.out / "scorecard.json", scorecard)
    except (OSError, ValueError, KeyError, TypeError) as error:
        parser.exit(2, f"Native motion replay blocked: {error}\n")


if __name__ == "__main__":
    main()
