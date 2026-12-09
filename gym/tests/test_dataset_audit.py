import json
import os
import sys
from pathlib import Path

GYM = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(GYM))
from dataset_audit import audit_dataset, enforce_strict_gate


def _dataset(root, scenes=(("site-a", 1, "train"), ("site-a", 2, "valid"), ("site-b", 3, "test"))):
    card = {"source": "synthetic", "label": "SIM", "split_rule": "sha1(site|seed|scenario)"}
    (root / "dataset_card.json").write_text(json.dumps(card))
    for split in ("train", "valid", "test"):
        d = root / split
        d.mkdir()
        (d / "_annotations.coco.json").write_text(json.dumps({
            "images": [], "annotations": [], "categories": [{"id": 0, "name": "person"}]
        }))
        (d / "_conditions.json").write_text("{}")
        (d / "_distances.json").write_text("{}")
        (d / "_manifest.jsonl").write_text("")
    for i, (site, seed, split) in enumerate(scenes):
        d = root / split
        fn = f"frame-{i}.png"
        # PNG signature and a minimally valid IHDR are enough for hashing; dimensions live in COCO.
        pix = bytes([i + 1]) * 64
        (d / fn).write_bytes(pix)
        ann = json.loads((d / "_annotations.coco.json").read_text())
        ann["images"].append({"id": i + 1, "file_name": fn, "width": 8, "height": 8})
        ann["annotations"].append({"id": i + 1, "image_id": i + 1, "category_id": 0, "bbox": [1, 1, 3, 3]})
        (d / "_annotations.coco.json").write_text(json.dumps(ann))
        with open(d / "_manifest.jsonl", "a") as f:
            f.write(json.dumps({"file": fn, "sha256": __import__("hashlib").sha256(pix).hexdigest(),
                                "conditions": {"site": site, "seed": seed, "tod": "day", "weather": "clear"},
                                "camera": {"profile": "cam-a"}}) + "\n")


def test_audit_accepts_scene_disjoint_complete_dataset(tmp_path):
    _dataset(tmp_path)
    r = audit_dataset(str(tmp_path), require_manifest=True)
    assert r["ok"] is True
    assert r["cross_split_scene_leaks"] == 0
    assert r["cross_split_duplicate_pixel_hashes"] == 0


def test_audit_rejects_scene_leak_across_splits(tmp_path):
    _dataset(tmp_path, scenes=(("site-a", 1, "train"), ("site-a", 1, "valid"), ("site-b", 3, "test")))
    r = audit_dataset(str(tmp_path), require_manifest=True)
    assert r["ok"] is False
    assert r["cross_split_scene_leaks"] == 1


def test_audit_rejects_exact_pixel_duplicate_across_splits(tmp_path):
    _dataset(tmp_path)
    train = tmp_path / "train" / "frame-0.png"
    valid = tmp_path / "valid" / "frame-1.png"
    valid.write_bytes(train.read_bytes())
    # Keep the manifest hash consistent with the duplicate pixel payload.
    rows = valid.parent / "_manifest.jsonl"
    row = json.loads(rows.read_text().splitlines()[0])
    row["sha256"] = __import__("hashlib").sha256(train.read_bytes()).hexdigest()
    rows.write_text(json.dumps(row) + "\n")
    r = audit_dataset(str(tmp_path), require_manifest=True)
    assert r["cross_split_duplicate_pixel_hashes"] == 1



def test_strict_gate_rejects_missing_pixel_sha256(tmp_path):
    _dataset(tmp_path)
    manifest = tmp_path / "train" / "_manifest.jsonl"
    row = json.loads(manifest.read_text().splitlines()[0])
    row.pop("sha256")
    manifest.write_text(json.dumps(row) + "\n")
    report = audit_dataset(str(tmp_path), require_manifest=True, near_dup=True)
    report = enforce_strict_gate(report, str(tmp_path))
    assert not report["ok"]
    assert report["strict_gate"]["images_missing_pixel_sha256"] == 1


def test_strict_gate_rejects_failed_phash_check(tmp_path, monkeypatch):
    _dataset(tmp_path)
    class BrokenDedup:
        @staticmethod
        def check(*args, **kwargs):
            raise RuntimeError("pHash dependency unavailable")
    monkeypatch.setitem(sys.modules, "dedup", BrokenDedup)
    report = audit_dataset(str(tmp_path), require_manifest=True, near_dup=True)
    report = enforce_strict_gate(report, str(tmp_path))
    assert not report["ok"]
    assert any("near-duplicate check could not run" in e for e in report["errors"])


def test_strict_gate_rejects_empty_split(tmp_path):
    _dataset(tmp_path)
    (tmp_path / "test" / "_annotations.coco.json").write_text(json.dumps({
        "images": [], "annotations": [], "categories": [{"id": 0, "name": "person"}]
    }))
    report = audit_dataset(str(tmp_path), require_manifest=True, near_dup=False)
    report = enforce_strict_gate(report, str(tmp_path))
    assert not report["ok"]
    assert "test" in report["strict_gate"]["empty_splits"]


def test_audit_rejects_nonfinite_bbox_and_orphan_annotation(tmp_path):
    _dataset(tmp_path)
    ann_path = tmp_path / "train" / "_annotations.coco.json"
    coco = json.loads(ann_path.read_text())
    coco["annotations"][0]["bbox"] = [float("nan"), 1, 3, 3]
    coco["annotations"].append({
        "id": 999, "image_id": 999, "category_id": 0, "bbox": [1, 1, 2, 2]
    })
    ann_path.write_text(json.dumps(coco))
    report = audit_dataset(str(tmp_path), require_manifest=True)
    assert not report["ok"]
    assert any("out-of-bounds or non-positive bbox" in e for e in report["errors"])
    assert any("refers to missing image" in e for e in report["errors"])


def test_audit_rejects_duplicate_category_ids(tmp_path):
    _dataset(tmp_path)
    ann_path = tmp_path / "valid" / "_annotations.coco.json"
    coco = json.loads(ann_path.read_text())
    coco["categories"].append({"id": 0, "name": "duplicate"})
    ann_path.write_text(json.dumps(coco))
    report = audit_dataset(str(tmp_path), require_manifest=True)
    assert not report["ok"]
    assert any("duplicate category IDs" in e for e in report["errors"])
