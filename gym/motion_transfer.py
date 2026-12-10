"""Public LeRobot motion pretraining and private, offline UBR transfer evaluation."""
import argparse
import hashlib
import json
import os
import shutil
import subprocess
from tempfile import NamedTemporaryFile
from urllib.request import urlopen
from collections import defaultdict
from pathlib import Path

import numpy as np

from lap_benchmark import digest, write
from native_motion import HISTORY_SECONDS, HORIZON_SECONDS, SPLITS, examples

TARTAN_REPO = "apairo-robotics/tartandrive_offroad"
TARTAN_REVISION = "3367154875f237f0d375d45baf9b5b215e35f03c"
CAMERA = "observation.images.front"
IMAGE_WIDTH, IMAGE_HEIGHT = 64, 40
MAX_FRAME_AGE_S = 0.25


def source_file(root, relative):
    path = (root / relative).resolve()
    if not path.is_relative_to(root.resolve()) or not path.is_file():
        raise ValueError(f"missing or out-of-root input: {relative}")
    return path


def checked_file(root, entry, path_key):
    path = source_file(root, entry[path_key])
    if digest(path) != entry["sha256"]:
        raise ValueError(f"input fingerprint does not match: {path.name}")
    return path


def align_camera(motion, timestamps):
    """Match each history tick only to a camera frame at or before that tick."""
    timestamps = np.asarray(timestamps, dtype=np.float64)
    if timestamps.ndim != 1 or len(timestamps) == 0 or not np.isfinite(timestamps).all() or np.any(np.diff(timestamps) <= 0):
        raise ValueError("camera timestamps must be finite and strictly ordered")
    ticks = motion["feature_times"]
    if not len(ticks):
        raise ValueError("no complete odometry windows")
    indices = np.searchsorted(timestamps, ticks, side="right") - 1
    age = ticks - timestamps[np.maximum(indices, 0)]
    available = ((indices >= 0) & (age <= MAX_FRAME_AGE_S)).all(axis=1)
    if not available.any():
        raise ValueError("no motion windows have timely camera history")
    return indices[available], available


def combine(motion, times, read_images):
    indices, available = align_camera(motion, times)
    unique, restore = np.unique(indices, return_inverse=True)
    pixels = read_images(unique)
    images = pixels[restore].reshape(len(indices), HISTORY_SECONDS, IMAGE_HEIGHT, IMAGE_WIDTH, 3)
    return {
        "odom": motion["features"][available],
        "image": images,
        "target": motion["target"][available],
    }


def video_frames(path, indices):
    """Decode exact frame indices without changing input cadence or selecting future frames."""
    first, last = int(indices[0]), int(indices[-1])
    stride = int(indices[1] - indices[0]) if len(indices) > 1 else 1
    if not np.all(np.diff(indices) == stride):
        raise ValueError("the public camera export must provide a regular frame grid")
    filters = f"select='between(n,{first},{last})*eq(mod(n-{first},{stride}),0)',scale={IMAGE_WIDTH}:{IMAGE_HEIGHT}:flags=area"
    result = subprocess.run(
        ["ffmpeg", "-nostdin", "-v", "error", "-threads", "1", "-i", str(path),
         "-filter_threads", "1", "-vf", filters, "-an", "-sn",
         "-fps_mode", "passthrough", "-frames:v", str(len(indices)),
         "-pix_fmt", "rgb24", "-threads:v", "1", "-f", "rawvideo", "pipe:1"],
        capture_output=True,
    )
    if result.returncode:
        reason = result.stderr.decode(errors="replace").strip().splitlines()
        raise ValueError(f"unable to decode {path.name}: {reason[-1] if reason else result.returncode}")
    expected = len(indices) * IMAGE_HEIGHT * IMAGE_WIDTH * 3
    if len(result.stdout) != expected:
        raise ValueError(f"video does not contain every requested frame: {path.name}")
    return np.frombuffer(result.stdout, dtype=np.uint8).reshape(-1, IMAGE_HEIGHT, IMAGE_WIDTH, 3)


def public_tree():
    url = f"https://huggingface.co/api/datasets/{TARTAN_REPO}/tree/{TARTAN_REVISION}?recursive=true"
    with urlopen(url, timeout=30) as response:
        return {entry["path"]: entry for entry in json.load(response) if entry["type"] == "file"}


def fetch_public_file(root, relative, tree):
    entry = tree[relative]
    path = (root / relative).resolve()
    if not path.is_relative_to(root.resolve()):
        raise ValueError(f"unsafe cache path: {relative}")

    def check(file):
        if file.stat().st_size != entry["size"]:
            return False
        if entry.get("lfs"):
            return digest(file) == entry["lfs"]["oid"]
        # The Hub returns a Git blob ID for small metadata files.
        body = file.read_bytes()
        return hashlib.sha1(f"blob {len(body)}\0".encode() + body).hexdigest() == entry["oid"]

    if path.exists() and check(path):
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    url = f"https://huggingface.co/datasets/{TARTAN_REPO}/resolve/{TARTAN_REVISION}/{relative}"
    with urlopen(url, timeout=120) as response, NamedTemporaryFile(dir=path.parent, delete=False) as temp:
        staged = Path(temp.name)
        try:
            shutil.copyfileobj(response, temp)
            temp.flush()
            if not check(staged):
                raise ValueError(f"public download failed checksum verification: {relative}")
            os.replace(staged, path)
        finally:
            staged.unlink(missing_ok=True)


def tartan(root, selections, *, fetch=False):
    import pyarrow.parquet as pq

    tree = public_tree() if fetch else None
    fingerprints = {}

    def local(relative):
        if relative not in fingerprints:
            if tree is not None:
                fetch_public_file(root, relative, tree)
            path = source_file(root, relative)
            fingerprints[relative] = digest(path)
            return path
        return source_file(root, relative)

    info = json.loads(local("meta/info.json").read_text())
    fps = info["fps"]
    if info["codebase_version"] != "v3.0" or info["robot_type"] != "tartandrive" or fps != 10:
        raise ValueError("expected the pinned TartanDrive LeRobot v3 export")
    index = local("meta/episodes/chunk-000/file-000.parquet")
    prefix = f"videos/{CAMERA}"
    fields = ["episode_index", "length", "data/chunk_index", "data/file_index",
              f"{prefix}/chunk_index", f"{prefix}/file_index", f"{prefix}/from_timestamp", f"{prefix}/to_timestamp"]
    episodes = {row["episode_index"]: row for row in pq.read_table(index, columns=fields).to_pylist()}
    selected = [episode for group in selections.values() for episode in group]
    if len(selected) != len(set(selected)) or not all(selections.values()):
        raise ValueError("select distinct recordings for train, validation and test")
    partitions = {key: [] for key in splits(selections)}
    for split, numbers in selections.items():
        for number in numbers:
            row = episodes[number]
            parquet = local(info["data_path"].format(chunk_index=row["data/chunk_index"], file_index=row["data/file_index"]))
            video = local(info["video_path"].format(video_key=CAMERA, chunk_index=row[f"{prefix}/chunk_index"], file_index=row[f"{prefix}/file_index"]))
            rows = pq.read_table(parquet, columns=["frame_index", "timestamp", "observation.state"],
                                 filters=[("episode_index", "=", number)]).to_pylist()
            rows.sort(key=lambda item: item["frame_index"])
            expected = np.arange(row["length"])
            if not np.array_equal([item["frame_index"] for item in rows], expected):
                raise ValueError(f"recording {number} has missing or repeated frames")
            recorded = np.asarray([item["timestamp"] for item in rows])
            times = expected / fps
            if not np.allclose(recorded, times, rtol=0, atol=1e-4):
                raise ValueError(f"unexpected camera cadence in recording {number}")
            x, y = np.asarray([item["observation.state"][:2] for item in rows]).T
            offset = row[f"{prefix}/from_timestamp"] * fps
            duration = (row[f"{prefix}/to_timestamp"] - row[f"{prefix}/from_timestamp"]) * fps
            if abs(offset - round(offset)) > 1e-4 or abs(duration - len(rows)) > 1e-4:
                raise ValueError(f"recording {number} video boundaries disagree with the frame count")
            windows = combine(examples({"t": times, "x": x, "y": y}), times,
                              lambda indices: video_frames(video, indices + round(offset)))
            partitions[split].append((number, windows))
            print(f"TartanDrive {split}, recording {number}: {len(windows['target'])} aligned windows", flush=True)
    return partitions, fingerprints


def native(root_manifest):
    from PIL import Image, ImageOps

    document = json.loads(root_manifest.read_text())
    if document.get("schema") != "fsp.native-camera-motion-split/1":
        raise ValueError("expected fsp.native-camera-motion-split/1")
    partitions = {key: [] for key in SPLITS}
    groups = defaultdict(set)
    boots = set()
    for entry in document["recordings"]:
        split, site, route, boot = (entry[key] for key in ("split", "site", "route", "boot"))
        if split not in partitions or not all(isinstance(value, str) and value for value in (site, route, boot)):
            raise ValueError("every recording requires a split, site, route and native boot ID")
        groups[(site, route)].add(split)
        if len(groups[(site, route)]) > 1 or boot in boots:
            raise ValueError("routes cannot cross partitions and boots cannot repeat")
        boots.add(boot)
        series = json.loads(checked_file(root_manifest.parent, entry, "series").read_text())
        if series.get("schema") != "fsp.native-series/0.1":
            raise ValueError("unsupported native odometry format")
        camera = entry["camera"]
        camera_path = checked_file(root_manifest.parent, camera, "index")
        frames = json.loads(camera_path.read_text())
        if frames.get("schema") != "fsp.native-aligned-camera/1" or frames.get("boot") != boot or not frames.get("alignment_review"):
            raise ValueError("camera index requires the matching boot ID and an alignment review reference")

        def read_images(indices):
            images = []
            for index in indices:
                frame = frames["frames"][index]
                with Image.open(checked_file(camera_path.parent, frame, "file")) as image:
                    images.append(np.asarray(ImageOps.fit(image.convert("RGB"), (IMAGE_WIDTH, IMAGE_HEIGHT))))
            return np.stack(images)

        windows = combine(examples(series["boots"][boot]["odom"]), [r["mono_s"] for r in frames["frames"]], read_images)
        partitions[split].append(((site, route), windows))
    if not all(partitions.values()):
        raise ValueError("independent routes are required for train, validation and test")
    return partitions


def splits(groups):
    if set(groups) != set(SPLITS):
        raise ValueError("expected train, valid and test recording selections")
    return SPLITS


def benchmark(partitions, epochs, seed, *, pretrain=None):
    import torch

    torch.set_num_threads(1)
    nn = torch.nn

    class MotionNet(nn.Module):
        def __init__(self, vision):
            super().__init__()
            self.vision = nn.Sequential(
                nn.Conv2d(3, 8, 5, stride=2, padding=2), nn.ReLU(),
                nn.Conv2d(8, 12, 3, stride=2, padding=1), nn.ReLU(),
                nn.AdaptiveAvgPool2d((2, 3)), nn.Flatten(), nn.Linear(72, 16), nn.ReLU(),
            ) if vision else None
            self.temporal = nn.GRU(19 if vision else 3, 32, batch_first=True)
            self.distance_residual = nn.Linear(32, 1)
            nn.init.zeros_(self.distance_residual.weight)
            nn.init.zeros_(self.distance_residual.bias)

        def forward(self, odom, images):
            persistence = odom[:, -1, 0] * HORIZON_SECONDS
            if self.vision is not None:
                visual = self.vision(images.flatten(0, 1).permute(0, 3, 1, 2).float() / 255)
                odom = torch.cat((odom, visual.reshape(len(odom), HISTORY_SECONDS, 16)), dim=-1)
            _, state = self.temporal(odom)
            return (persistence + self.distance_residual(state[-1]).squeeze(-1)).clamp_min(0)

    def inputs(windows):
        return tuple(torch.from_numpy(windows[k]) for k in ("odom", "image", "target"))

    def fit(groups, vision, initial=None):
        torch.manual_seed(seed)
        model = MotionNet(vision)
        if initial is not None:
            model.load_state_dict(initial)
        train_x, train_i, train_y = inputs({
            k: np.concatenate([w[k] for _, w in groups["train"]]) for k in ("odom", "image", "target")
        })
        validation = defaultdict(list)
        for route, windows in groups["valid"]:
            validation[route].append(inputs(windows))
        parameters = tuple(model.parameters())
        def validate():
            model.eval()
            with torch.no_grad():
                route_errors = [
                    np.mean([(model(x, image) - target).abs().mean().item() for x, image, target in records])
                    for records in validation.values()
                ]
                return float(np.mean(route_errors))

        trace = [validate()]
        best = (trace[0], {key: value.clone() for key, value in model.state_dict().items()})
        for _ in range(epochs):
            model.train()
            for batch in torch.randperm(len(train_x)).split(32):
                model.zero_grad(set_to_none=True)
                loss = nn.functional.smooth_l1_loss(model(train_x[batch], train_i[batch]), train_y[batch])
                if not torch.isfinite(loss):
                    raise ValueError("training loss is not finite")
                loss.backward()
                with torch.no_grad():
                    for parameter in parameters:
                        parameter.add_(parameter.grad.clamp(-1, 1), alpha=-0.01)
            error = validate()
            trace.append(error)
            if error < best[0]:
                best = (error, {key: value.clone() for key, value in model.state_dict().items()})
        model.load_state_dict(best[1])
        return model, trace

    models = {}
    curves = {}
    for name, vision in (("odometry_gru", False), ("camera_odometry_scratch", True)):
        models[name], curves[name] = fit(partitions, vision)
    if pretrain is not None:
        initial, curves["tartan_pretrain"] = fit(pretrain, True)
        models["camera_odometry_pretrained"], curves["camera_odometry_pretrained"] = fit(partitions, True, initial.state_dict())
    route_errors = defaultdict(list)
    window_errors = defaultdict(list)
    with torch.no_grad():
        for route, windows in partitions["test"]:
            x, image, target = inputs(windows)
            errs = {"last_speed": (x[:, -1, 0] * HORIZON_SECONDS - target).abs().numpy()}
            for name, model in models.items():
                errs[name] = (model(x, image) - target).abs().numpy()
            route_errors[route].append({name: float(err.mean()) for name, err in errs.items()})
            window_errors[route].append(errs)
    route_mae = [{name: float(np.mean([row[name] for row in records])) for name in records[0]}
                 for records in route_errors.values()]
    means = {name: float(np.mean([row[name] for row in route_mae])) for name in route_mae[0]}
    differences = {"camera_minus_odometry": means["camera_odometry_scratch"] - means["odometry_gru"]}
    if pretrain is not None:
        differences["pretrained_minus_scratch"] = means["camera_odometry_pretrained"] - means["camera_odometry_scratch"]

    def bootstrap_ci(values, rng_seed, B=2000):
        """95% bootstrap CI of a mean; None when fewer than two values."""
        values = np.asarray(values, dtype=float)
        if len(values) < 2:
            return None
        rng = np.random.default_rng(rng_seed)
        draws = values[rng.integers(0, len(values), (B, len(values)))].mean(1)
        return [float(np.quantile(draws, 0.025)), float(np.quantile(draws, 0.975))]

    # Paired comparisons. Routes are the independent unit, so the route-level
    # interval is primary; the window-level interval is secondary (windows
    # within one route are correlated, so it understates uncertainty).
    pairs = [("camera_odometry_scratch", "odometry_gru"),
             ("odometry_gru", "last_speed"),
             ("camera_odometry_scratch", "last_speed")]
    if pretrain is not None:
        pairs.append(("camera_odometry_pretrained", "camera_odometry_scratch"))
    paired = {}
    for a, b in pairs:
        route_diffs = [row[a] - row[b] for row in route_mae]
        pooled = np.concatenate([np.concatenate([w[a] - w[b] for w in records])
                                 for records in window_errors.values()])
        paired[f"{a}_minus_{b}"] = {
            "route_mean_m": float(np.mean(route_diffs)),
            "route_bootstrap_ci95_m": bootstrap_ci(route_diffs, seed + 1),
            "window_mean_m": float(pooled.mean()),
            "window_bootstrap_ci95_m": bootstrap_ci(pooled, seed + 2),
            "n_routes": len(route_mae),
            "n_windows": int(len(pooled)),
        }
    return {
        "horizon_s": HORIZON_SECONDS, "seed": seed, "epochs": epochs,
        "validation_mae_by_epoch_m": curves,
        "windows": {split: sum(len(w["target"]) for _, w in records) for split, records in partitions.items()},
        "test_route_count": len(route_mae),
        "test_route_mae_m": route_mae,
        "mean_test_route_mae_m": means,
        "paired_mean_differences_m": differences,
        "paired_differences_m": paired,
    }, models


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--tartan", required=True, type=Path, help="local checkout of the pinned public LeRobot snapshot")
    parser.add_argument("--fetch-public", action="store_true", help="download and verify only selected public shards")
    parser.add_argument("--public-train", required=True, type=int, nargs="+")
    parser.add_argument("--public-valid", required=True, type=int, nargs="+")
    parser.add_argument("--public-test", required=True, type=int, nargs="+")
    parser.add_argument("--ubr-split", type=Path, help="reviewed private camera and odometry manifest")
    parser.add_argument("--epochs", type=int, default=5)
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--out", required=True, type=Path, help="new private output directory")
    args = parser.parse_args()
    if args.epochs < 1:
        parser.error("--epochs must be positive")
    try:
        # Validate private evidence before spending time parsing or decoding public videos.
        native_sha = digest(args.ubr_split) if args.ubr_split else None
        target = native(args.ubr_split) if args.ubr_split else None
        if args.ubr_split and digest(args.ubr_split) != native_sha:
            raise ValueError("native split manifest changed during validation")
        groups = dict(zip(SPLITS, (args.public_train, args.public_valid, args.public_test)))
        public, fingerprints = tartan(args.tartan, groups, fetch=args.fetch_public)
        scores, models = benchmark(target or public, args.epochs, args.seed, pretrain=public if target else None)
        scores.update(
            schema="fsp.motion-transfer/1", scope="private-ubr-transfer" if target else "public-source-smoke",
            public_source=TARTAN_REPO, intended_public_revision=TARTAN_REVISION, public_recordings=groups,
            public_files_sha256=fingerprints, public_revision_verified=args.fetch_public,
            ubr_split_sha256=native_sha,
        )
        import torch

        os.umask(0o077)
        args.out.mkdir(mode=0o700, parents=True, exist_ok=False)
        for name, model in models.items():
            path = args.out / f"{name}.pt"
            torch.save(model.state_dict(), path)
            scores.setdefault("checkpoint_sha256", {})[name] = digest(path)
        write(args.out / "scorecard.json", scores)
        print(json.dumps({key: scores[key] for key in ("scope", "windows", "test_route_count", "mean_test_route_mae_m")}, indent=2))
    except (OSError, ValueError, KeyError, TypeError, ImportError, subprocess.CalledProcessError) as error:
        parser.exit(2, f"Motion transfer blocked: {error}\n")


if __name__ == "__main__":
    main()
