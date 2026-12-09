"""Regression tests: cross-split near-duplicates must be decontaminated at build time, with the test split
byte-identical, or the strict dataset audit fails with "near-duplicate image clusters occur across multiple
splits" -- the second v7 failure."""
import hashlib
import json
import os
import sys
from pathlib import Path

import numpy as np
from PIL import Image

GYM = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(GYM))
import decontaminate
from dataset_audit import audit_dataset
from detscore import test_set_fingerprint as _test_set_fingerprint


def _scene(seed):
    r = np.random.default_rng(seed)
    base = (r.random((12, 16, 3)) * 255).astype(np.uint8)
    return Image.fromarray(np.asarray(Image.fromarray(base).resize((160, 120), Image.BILINEAR)).astype(np.uint8))


def _split(root, split, files):
    """files: [(file_name, scene_seed, site, seed)] -- identical scene seeds give identical pixels."""
    d = root / split
    d.mkdir(parents=True)
    images, anns, rows, conds = [], [], [], {}
    for i, (fn, scene_seed, site, seed) in enumerate(files):
        _scene(scene_seed).save(d / fn)
        images.append({"id": i + 1, "file_name": fn, "width": 160, "height": 120})
        anns.append({"id": i + 1, "image_id": i + 1, "category_id": 0, "bbox": [5, 5, 20, 20]})
        rows.append({"file": fn, "sha256": hashlib.sha256((d / fn).read_bytes()).hexdigest(),
                     "capture": f"fsp-dataset-{site}-seed{seed}-ugv-a.zip",
                     "camera": {"profile": "ugv-a"},
                     "conditions": {"site": site, "seed": seed, "tod": "day", "weather": "clear"}})
        conds[fn] = {"site": site, "seed": seed, "tod": "day", "weather": "clear", "profile": "ugv-a"}
    json.dump({"images": images, "annotations": anns, "categories": [{"id": 0, "name": "person"}]},
              open(d / "_annotations.coco.json", "w"))
    with open(d / "_manifest.jsonl", "w") as f:
        f.writelines(json.dumps(r) + "\n" for r in rows)
    json.dump(conds, open(d / "_conditions.json", "w"))
    json.dump({}, open(d / "_distances.json", "w"))


def _dataset(root):
    # train A duplicates test A (same patrol moment, different seed/split); valid B duplicates train B;
    # train C duplicates train B within the split (intentional, must survive).
    _split(root, "train", [("train-a.png", 1, "port", 8), ("train-b.png", 2, "port", 9), ("train-c.png", 2, "port", 9)])
    _split(root, "valid", [("valid-b.png", 2, "port", 10), ("valid-e.png", 4, "port", 13)])
    _split(root, "test", [("test-a.png", 1, "port", 11), ("test-d.png", 3, "port", 12)])
    json.dump({"source": "synthetic", "label": "SIM", "split_rule": "sha1(site|seed|scenario)",
               "images": {"train": 3, "valid": 1, "test": 2}},
              open(root / "dataset_card.json", "w"))


def test_decontaminate_drops_train_copy_of_test_and_valid_copy_of_train(tmp_path):
    _dataset(tmp_path)
    fp_before = _test_set_fingerprint(str(tmp_path / "test"))
    test_bytes = (tmp_path / "test" / "test-a.png").read_bytes()
    rep = decontaminate.decontaminate(str(tmp_path))
    assert rep["cross_split_clusters"] == 2
    assert rep["dropped"] == {"train": ["train-a.png"], "valid": ["valid-b.png"]}
    assert rep["test_fingerprint_unchanged"] is True
    assert _test_set_fingerprint(str(tmp_path / "test")) == fp_before
    assert (tmp_path / "test" / "test-a.png").read_bytes() == test_bytes   # test split untouched
    assert not (tmp_path / "train" / "train-a.png").exists()
    assert not (tmp_path / "valid" / "valid-b.png").exists()
    assert (tmp_path / "train" / "train-b.png").exists() and (tmp_path / "train" / "train-c.png").exists()
    train = json.load(open(tmp_path / "train" / "_annotations.coco.json"))
    assert sorted(im["file_name"] for im in train["images"]) == ["train-b.png", "train-c.png"]
    assert len(train["annotations"]) == 2
    man = [json.loads(x)["file"] for x in open(tmp_path / "train" / "_manifest.jsonl")]
    assert "train-a.png" not in man and "train-b.png" in man
    conds = json.load(open(tmp_path / "train" / "_conditions.json"))
    assert "train-a.png" not in conds and "train-b.png" in conds
    card = json.load(open(tmp_path / "dataset_card.json"))
    assert card["images"] == {"train": 2, "valid": 1, "test": 2}
    assert card["decontamination"]["dropped"] == {"train": ["train-a.png"], "valid": ["valid-b.png"]}
    assert (tmp_path / "_decontamination.json").exists()
    # The strict audit now passes the near-duplicate gate on the decontaminated set.
    r = audit_dataset(str(tmp_path), require_manifest=True, near_dup=True)
    assert r["ok"] is True, r["errors"]
    # Idempotent: a second run drops nothing.
    rep2 = decontaminate.decontaminate(str(tmp_path))
    assert rep2["cross_split_clusters"] == 0 and rep2["dropped"] == {}


def test_decontaminate_keeps_within_split_duplicates(tmp_path):
    _dataset(tmp_path)
    decontaminate.decontaminate(str(tmp_path))
    train = json.load(open(tmp_path / "train" / "_annotations.coco.json"))
    assert sorted(im["file_name"] for im in train["images"]) == ["train-b.png", "train-c.png"]


def test_decontaminate_removes_duplicates_after_cluster_200(tmp_path, monkeypatch):
    count = 201
    for split in ("train", "test"):
        files = [(f"{split}-{i}.png", i, "port", i) for i in range(count)]
        _split(tmp_path, split, files)

    # Control the clusters the hash stage returns while exercising the real checker and cleanup.
    clusters = [{"cluster": i, "files": [f"train/train-{i}.png", f"test/test-{i}.png"]} for i in range(count)]
    monkeypatch.setattr(decontaminate.dedup, "clusters", lambda *args: ([], clusters))
    fingerprint_before = _test_set_fingerprint(str(tmp_path / "test"))
    report = decontaminate.decontaminate(str(tmp_path))

    assert report["cross_split_clusters"] == count
    assert len(report["dropped"]["train"]) == count
    assert "train-200.png" in report["dropped"]["train"]
    assert report["images_after"]["train"]["images"] == 0
    assert _test_set_fingerprint(str(tmp_path / "test")) == fingerprint_before
