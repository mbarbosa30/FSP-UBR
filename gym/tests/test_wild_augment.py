"""Regression tests: wild_augment.py must write provenance for its wild copies, or the strict dataset audit
fails every wild copy with "has no site/seed or session/clip/capture identity in its manifest" -- the v7 failure."""
import hashlib
import json
import os
import sys
from pathlib import Path

import numpy as np
import pytest
from PIL import Image

GYM = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(GYM))
import wild_augment
from dataset_audit import audit_dataset


def _frame(path, seed):
    r = np.random.default_rng(seed)
    Image.fromarray((r.random((48, 64, 3)) * 255).astype(np.uint8)).save(path)


def _coco(root):
    tr = root / "train"
    tr.mkdir(parents=True)
    images, anns, rows, conds = [], [], [], {}
    # Four base frames plus a repeat-factor copy of the first (the wild picker can choose a __rep file as source).
    names = [("frame-0.png", 1), ("frame-1.png", 2), ("frame-2.png", 3), ("frame-3.png", 4), ("frame-0__rep1.png", 1)]
    for i, (fn, seed) in enumerate(names):
        src = "frame-0.png" if "__rep" in fn else fn
        _frame(tr / fn, seed)
        images.append({"id": i + 1, "file_name": fn, "width": 64, "height": 48})
        anns.append({"id": i + 1, "image_id": i + 1, "category_id": 0, "bbox": [5, 5, 20, 20]})
        rows.append({"file": fn, "sha256": hashlib.sha256((tr / fn).read_bytes()).hexdigest(),
                     "capture": "fsp-dataset-port-seed1-ugv-a.zip", "frame": f"f{i}",
                     "camera": {"profile": "ugv-a"},
                     "conditions": {"site": "port", "seed": 1, "tod": "day", "weather": "clear"}})
        conds[fn] = {"site": "port", "seed": 1, "tod": "day", "weather": "clear", "profile": "ugv-a"}
    json.dump({"images": images, "annotations": anns, "categories": [{"id": 0, "name": "person"}]},
              open(tr / "_annotations.coco.json", "w"))
    with open(tr / "_manifest.jsonl", "w") as f:
        f.writelines(json.dumps(r) + "\n" for r in rows)
    json.dump(conds, open(tr / "_conditions.json", "w"))
    json.dump({}, open(tr / "_distances.json", "w"))
    json.dump({"source": "synthetic", "label": "SIM", "split_rule": "sha1(site|seed|scenario)"},
              open(root / "dataset_card.json", "w"))
    return tr


def _manifest(tr):
    return {(r.get("file") or r.get("file_name")): r for r in
            (json.loads(x) for x in open(tr / "_manifest.jsonl") if x.strip())}


def _wild_images(tr):
    coco = json.load(open(tr / "_annotations.coco.json"))
    return [im for im in coco["images"] if str(im["file_name"]).startswith("wild_")]


def test_wild_copies_get_manifest_rows_with_own_hash_and_source_scene(tmp_path):
    tr = _coco(tmp_path)
    wild_augment.main([str(tmp_path), "--frac", "1.0", "--seed", "7"])
    wild = _wild_images(tr)
    assert len(wild) == 5   # one copy per distinct file, including the __rep copy
    man, conds = _manifest(tr), json.load(open(tr / "_conditions.json"))
    for im in wild:
        fn = im["file_name"]
        assert fn in man, f"no manifest row for wild copy {fn}"
        assert fn in conds, f"no conditions entry for wild copy {fn}"
        row = man[fn]
        assert row["sha256"] == hashlib.sha256((tr / fn).read_bytes()).hexdigest()  # new pixels, own hash
        assert row["conditions"]["site"] == "port" and row["conditions"]["seed"] == 1
        assert row["wild"]["source"] == im["wild_source"] and row["wild"]["ops"] == im["wild"]
        assert conds[fn]["site"] == "port" and conds[fn]["profile"] == "ugv-a"
        assert (tr / fn).is_file()
    # The strict audit's provenance gate passes on the augmented train split.
    r = audit_dataset(str(tmp_path), require_manifest=True)
    assert not [e for e in r["errors"] if "wild_" in e or "no provenance row" in e], r["errors"]


def test_wild_augment_is_idempotent_and_repairs_missing_provenance(tmp_path):
    tr = _coco(tmp_path)
    wild_augment.main([str(tmp_path), "--frac", "1.0", "--seed", "7"])
    n_rows = len(_manifest(tr))
    n_wild = len(_wild_images(tr))
    wild_augment.main([str(tmp_path), "--frac", "1.0", "--seed", "7"])
    assert len(_manifest(tr)) == n_rows and len(_wild_images(tr)) == n_wild   # second run adds nothing
    # Simulate the v7 bug (wild images on disk, no manifest rows): delete the wild rows and conditions,
    # run again, and only the missing provenance comes back.
    rows = [r for r in _manifest(tr).values() if not str(r["file"]).startswith("wild_")]
    with open(tr / "_manifest.jsonl", "w") as f:
        f.writelines(json.dumps(r) + "\n" for r in rows)
    conds = json.load(open(tr / "_conditions.json"))
    conds = {k: v for k, v in conds.items() if not k.startswith("wild_")}
    json.dump(conds, open(tr / "_conditions.json", "w"))
    wild_augment.main([str(tmp_path), "--frac", "1.0", "--seed", "7"])
    assert len(_manifest(tr)) == n_rows and len(_wild_images(tr)) == n_wild
    assert all(str(r["file"]).startswith("wild_") and r.get("wild") for r in _manifest(tr).values()
               if str(r["file"]).startswith("wild_"))
