"""Prepare a new, strictly audited SIM-only development dataset. Never edit the source."""
import argparse
import json
import os
from pathlib import Path
import shutil
import tempfile

import dataset_audit
import decontaminate
from run_lineage import file_hash, tree_hash


CLASSES = ["person", "vehicle", "robot", "clutter", "animal", "anomaly", "fence_damage"]
SIDECARS = ("_annotations.coco.json", "_manifest.jsonl", "_conditions.json", "_distances.json")


def inventory(data):
    """Copy only the public input contract, no arbitrary files or indirect references."""
    data = Path(data)
    card = data/"dataset_card.json"
    if data.is_symlink() or card.is_symlink() or not card.is_file():
        raise ValueError("a direct SIM dataset with its card is required")
    info = json.loads(card.read_text())
    if (info.get("source") not in ("synthetic", "sim") or info.get("confidential", False) is not False
            or not str(info.get("label", "")).startswith("SIM") or info.get("classes") != CLASSES):
        raise ValueError("expected the public seven-class synthetic dataset contract")
    files = [card]
    for split in dataset_audit.SPLITS:
        folder = data/split
        if folder.is_symlink():
            raise ValueError("linked split directory")
        for name in SIDECARS:
            p = folder/name
            if p.is_symlink() or (name in SIDECARS[:2] and not p.is_file()):
                raise ValueError("missing or linked "+split+"/"+name)
            if p.is_file():
                files.append(p)
        coco = json.loads((folder/SIDECARS[0]).read_text())
        if [(c["id"], c["name"]) for c in coco["categories"]] != list(enumerate(CLASSES)):
            raise ValueError("unexpected category mapping in "+split)
        for image in coco["images"]:
            name = image["file_name"]
            if not name or Path(name).name != name or Path(name).suffix.lower() not in (".jpg",".jpeg",".png",".webp"):
                raise ValueError("unrecognized image reference")
            path = folder/name
            if path.is_symlink() or not path.is_file():
                raise ValueError("missing or linked SIM image")
            files.append(path)
    return files


def prepare(source, destination):
    source, destination = Path(source), Path(destination)
    if destination.exists() or destination.is_symlink() or source.resolve() in destination.resolve().parents:
        raise ValueError("choose a new output directory outside the source dataset")
    files = inventory(source)
    before = tree_hash(source, files)
    destination.parent.mkdir(parents=True, exist_ok=True)
    required = sum(p.stat().st_size for p in files)
    if shutil.disk_usage(destination.parent).free < required + 1024**3:
        raise ValueError("not enough working space for the isolated copy")
    with tempfile.TemporaryDirectory(prefix=".wide-data-", dir=destination.parent) as temp:
        work = Path(temp)/"dataset"
        for p in files:
            copy = work/p.relative_to(source)
            copy.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(p, copy)
        if tree_hash(work, inventory(work)) != before:
            raise ValueError("source changed during preparation")
        changes = decontaminate.decontaminate(str(work))
        audit = dataset_audit.enforce_strict_gate(
            dataset_audit.audit_dataset(str(work), require_manifest=True, near_dup=True), str(work))
        if (not audit["ok"] or not audit["test_set_sha256"] or not changes["test_fingerprint_unchanged"]
                or changes["test_fingerprint_before"] != audit["test_set_sha256"]):
            raise ValueError("strict audit or frozen test verification failed on the copy")
        if any(file_hash(p) != file_hash(work/p.relative_to(source)) for p in files if p.parent == source/"test"):
            raise ValueError("test split changed")
        receipt = dict(source=before, prepared=tree_hash(work, inventory(work)), label="SIM",
                       removed={s:len(v) for s,v in changes["dropped"].items()},
                       images=audit["images_total"], test_set_sha256=audit["test_set_sha256"])
        (work/"wide-input.json").write_text(json.dumps(receipt, sort_keys=True))
        if destination.exists():
            raise ValueError("output already exists")
        work.rename(destination)
    return receipt


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    os.umask(0o077)
    print(json.dumps(prepare(args.source, args.out)))
