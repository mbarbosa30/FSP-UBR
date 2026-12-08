import json
import os
import sys
from pathlib import Path

GYM = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(GYM))
from merge_coco import merge


def _make(root, prefix, label="SIM"):
    (root / "dataset_card.json").write_text(json.dumps({
        "schema": "fsp.dataset-card/0.1", "dataset_id": prefix, "label": label,
        "source": "synthetic" if label == "SIM" else "FIELD",
        "permission": {"owner": "owner", "consent": "written", "retention": "30d"} if label == "FIELD" else {}
    }))
    if label == "FIELD":
        (root / "CONFIDENTIAL").write_text("private")
    for split in ("train", "valid", "test"):
        d = root / split
        d.mkdir()
        fn = f"{prefix}-{split}.jpg"
        pix = (prefix + split).encode()
        (d / fn).write_bytes(pix)
        coco = {"images": [{"id": 1, "file_name": fn, "width": 10, "height": 10}],
                "annotations": [{"id": 1, "image_id": 1, "category_id": 0, "bbox": [1, 1, 2, 2]}],
                "categories": [{"id": 0, "name": "person"}]}
        (d / "_annotations.coco.json").write_text(json.dumps(coco))
        (d / "_conditions.json").write_text(json.dumps({fn: {"site": prefix, "weather": "clear"}}))
        (d / "_distances.json").write_text(json.dumps({"1": 4.5}))
        row = {"file": fn, "sha256": __import__("hashlib").sha256(pix).hexdigest(),
               "conditions": {"site": prefix, "seed": 1}, "camera": {"profile": "cam-a"}}
        (d / "_manifest.jsonl").write_text(json.dumps(row) + "\n")


def test_merge_preserves_manifest_conditions_distances_and_category_remap(tmp_path):
    dest, src = tmp_path / "dest", tmp_path / "src"
    dest.mkdir(); src.mkdir()
    _make(dest, "base")
    _make(src, "extra")
    out = merge(str(dest), str(src), "extra_")
    assert out["test"]["images"] == 2
    coco = json.loads((dest / "test" / "_annotations.coco.json").read_text())
    assert len(coco["images"]) == 2 and len(coco["annotations"]) == 2
    assert (dest / "test" / "extra_extra-test.jpg").exists()
    manifest = [json.loads(x) for x in (dest / "test" / "_manifest.jsonl").read_text().splitlines()]
    assert len(manifest) == 2 and any(x.get("merged_from") == "extra" for x in manifest)
    cond = json.loads((dest / "test" / "_conditions.json").read_text())
    dist = json.loads((dest / "test" / "_distances.json").read_text())
    assert "extra_extra-test.jpg" in cond
    assert len(dist) == 2


def test_merge_propagates_field_privacy_and_permission(tmp_path):
    dest, src = tmp_path / "dest", tmp_path / "src"
    dest.mkdir(); src.mkdir()
    _make(dest, "base")
    _make(src, "field", label="FIELD")
    merge(str(dest), str(src), "field_")
    card = json.loads((dest / "dataset_card.json").read_text())
    assert card["label"] == "FIELD"
    assert (dest / "CONFIDENTIAL").exists()
    assert card["permission"]["owner"] == "owner"


def test_merge_refuses_missing_manifest(tmp_path):
    dest, src = tmp_path / "dest", tmp_path / "src"
    dest.mkdir(); src.mkdir()
    _make(dest, "base")
    _make(src, "extra")
    (src / "test" / "_manifest.jsonl").unlink()
    import pytest
    with pytest.raises(SystemExit, match="manifest"):
        merge(str(dest), str(src), "extra_")
