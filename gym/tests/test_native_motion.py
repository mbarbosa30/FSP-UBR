import hashlib
import json

import numpy as np
import pytest

import native_motion as motion


def fixture(tmp_path):
    recordings = []
    for split in motion.SPLITS:
        t = np.arange(0, 40, 0.25)
        series = tmp_path / f"{split}.json"
        series.write_text(json.dumps({
            "schema": "fsp.native-series/0.1",
            "boots": {split: {"odom": {"t": t.tolist(), "x": (t * 0.8).tolist(), "y": np.zeros_like(t).tolist()}}},
        }))
        recordings.append({"split": split, "site": "test", "route": split, "boot": split,
                           "series": series.name, "sha256": hashlib.sha256(series.read_bytes()).hexdigest()})
    return {"schema": "fsp.native-motion-split/1", "recordings": recordings}


def test_native_motion_validates_split_and_file_identity(tmp_path):
    path = tmp_path / "split.json"
    manifest = fixture(tmp_path)
    path.write_text(json.dumps(manifest))
    partitions = motion.load_recordings(path)
    assert np.allclose(partitions["test"][0]["target"], 2.4)
    manifest["recordings"][1]["route"] = "train"
    path.write_text(json.dumps(manifest))
    with pytest.raises(ValueError, match="route cannot cross"):
        motion.load_recordings(path)
    manifest["recordings"][1]["route"] = "valid"
    manifest["recordings"][1]["sha256"] = "0" * 64
    path.write_text(json.dumps(manifest))
    with pytest.raises(ValueError, match="fingerprint mismatch"):
        motion.load_recordings(path)


def test_native_motion_fits_and_scores_unseen_route(tmp_path):
    pytest.importorskip("torch")
    path = tmp_path / "split.json"
    path.write_text(json.dumps(fixture(tmp_path)))
    result = motion.fit(motion.load_recordings(path), tmp_path, epochs=3, seed=42)
    assert result["mean_test_boot_mae_m"]["persistence"] < 1e-5
    assert len(result["validation_mae_by_epoch_m"]) == 3
    assert len(result["checkpoint_sha256"]) == 64
