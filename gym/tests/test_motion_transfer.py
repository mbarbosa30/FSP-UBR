import json

import numpy as np
import pytest

from lap_benchmark import digest
from motion_transfer import IMAGE_HEIGHT, IMAGE_WIDTH, align_camera, benchmark, native


def test_causal_match_ignores_future_frames_and_drops_stale_windows():
    ticks = {"feature_times": np.asarray([[1, 2, 3, 4], [4, 5, 6, 7]], dtype=float)}
    times = [0.9, 1.01, 1.9, 2.01, 2.9, 3.01, 3.9, 4.01, 5.01, 6.01, 7.01]
    indices, keep = align_camera(ticks, times)
    assert indices.tolist() == [[0, 2, 4, 6]]
    assert keep.tolist() == [True, False]
    with pytest.raises(ValueError, match="strictly ordered"):
        align_camera(ticks, [0.9, 0.9])


def test_native_manifest_requires_independent_routes_and_verified_assets(tmp_path):
    from PIL import Image

    jpeg = tmp_path / "frame.png"
    Image.new("RGB", (IMAGE_WIDTH, IMAGE_HEIGHT)).save(jpeg)
    manifest = {"schema": "fsp.native-camera-motion-split/1", "recordings": []}
    for split in ("train", "valid", "test"):
        path = tmp_path / f"{split}.json"
        index = tmp_path / f"{split}-frames.json"
        ticks = list(range(15))
        path.write_text(json.dumps({
            "schema": "fsp.native-series/0.1",
            "boots": {split: {"odom": {"t": ticks, "x": ticks, "y": [0] * len(ticks)}}},
        }))
        index.write_text(json.dumps({
            "schema": "fsp.native-aligned-camera/1", "boot": split, "alignment_review": "fixture",
            "frames": [{"mono_s": t, "file": jpeg.name, "sha256": digest(jpeg)} for t in ticks],
        }))
        manifest["recordings"].append({
            "split": split, "site": "fixture", "route": split, "boot": split,
            "series": path.name, "sha256": digest(path), "camera": {"index": index.name, "sha256": digest(index)},
        })
    split_path = tmp_path / "split.json"
    split_path.write_text(json.dumps(manifest))
    partitions = native(split_path)
    assert partitions["test"][0][1]["image"].shape[1:] == (4, IMAGE_HEIGHT, IMAGE_WIDTH, 3)
    assert np.allclose(partitions["test"][0][1]["target"], 3.0)
    manifest["recordings"][1]["route"] = "train"
    split_path.write_text(json.dumps(manifest))
    with pytest.raises(ValueError, match="cannot cross partitions"):
        native(split_path)
    manifest["recordings"][1]["route"] = "valid"
    manifest["recordings"][1]["camera"]["sha256"] = "0" * 64
    split_path.write_text(json.dumps(manifest))
    with pytest.raises(ValueError, match="fingerprint"):
        native(split_path)


def test_comparison_scores_all_four_arms_on_the_same_test_windows():
    pytest.importorskip("torch")
    pose = np.zeros((4, 4, 3), dtype=np.float32)
    pose[:, :, 0] = 1
    pixels = np.zeros((4, 4, IMAGE_HEIGHT, IMAGE_WIDTH, 3), dtype=np.uint8)
    motion = {"odom": pose, "image": pixels, "target": np.full(4, 3, dtype=np.float32)}
    data = {split: [(split, motion)] for split in ("train", "valid", "test")}
    score, models = benchmark(data, epochs=1, seed=42, pretrain=data)
    assert len(models) == 3
    assert score["test_route_count"] == 1
    assert set(score["mean_test_route_mae_m"]) == {
        "last_speed", "odometry_gru", "camera_odometry_scratch", "camera_odometry_pretrained",
    }
    assert score["mean_test_route_mae_m"]["last_speed"] == 0
