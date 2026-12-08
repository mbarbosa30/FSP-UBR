#!/usr/bin/env python3
"""Decontaminate a built COCO dataset: drop the train/valid copies of a frame that is a near-duplicate of a test
frame (and the valid copies of a train frame), before the strict dataset audit runs.

    python gym/decontaminate.py <coco dir> [--max-dist 6]

Why this step exists: the scene split in gym/fsp_to_coco.py is seed-granular (site|seed|scenario), but what a frame
looks like is not. make_dataset.py renders each (site, seed) from one patrol moment chosen by
``beat = beats[site][seed % len(beats[site])]`` and one camera profile chosen by hash(site|seed), so different seeds
frequently render the *same* patrol moment, from the *same* viewpoint, at the *same* site -- the background, the
fence, the buildings are identical and only the seed-randomised intruders, time of day and weather differ. A 32x32
grey pHash (distance <= 6 of 64 bits, the same check the strict audit runs) calls those frames near-duplicates, and
when the two seeds drew different splits, the same moment straddles train and test. That is a real leak, not a hash
artefact: a test frame whose background the model has already seen in training. Grouping the split by beat instead
would re-freeze the whole test set; this step keeps the test set byte-identical (its fingerprint is checked before
and after) and removes the contamination from the other splits, where it costs a few dozen frames out of thousands.

Rules, in order:
  * The test split is never touched: no test image, annotation, manifest row or conditions entry is ever removed,
    so the shared test-set fingerprint (labels + pixels) is unchanged. A run that drops a test frame is a bug,
    and the script refuses to finish if the fingerprint moved.
  * Within one cross-split cluster, keep the members in the highest-priority split: test, then train, then valid.
    A valid frame duplicating a train frame is contaminated validation, so it goes; the train frame stays.
  * Within one split, nothing is dropped: repeat-factor copies and wild copies in train are intentional duplicates
    of train frames, not leaks. (A wild or repeat copy of a dropped train frame is in the same connected cluster
    as its source, so it is dropped with it.)
  * Every drop is reported: <coco>/_decontamination.json lists the clusters, the kept and dropped files, the
    counts before/after per split and the test fingerprint before/after. The dataset card's image/box counts and
    per-split manifest hashes are updated to match what is actually on disk.

Runs after wild_augment (and after the Isaac merge, when one is used) and before dataset_audit --strict, so the
clusters it sees include wild copies. Idempotent: a second run finds no cross-split cluster and drops nothing.
"""
import argparse
import hashlib
import json
import os
import sys
from collections import Counter

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import dedup

SPLITS = ("train", "valid", "test")
KEEP_PRIORITY = {"test": 0, "train": 1, "valid": 2}   # test frozen; train is the learning set; valid must be unseen
MAX_DIST = 6


def _load_json(path, default=None):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except FileNotFoundError:
        return default


def _write_json(path, obj):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(obj, f)
    os.replace(tmp, path)


def _sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def _test_fingerprint(root):
    try:
        from detscore import test_set_fingerprint
        return test_set_fingerprint(os.path.join(root, "test"))
    except Exception as e:   # pragma: no cover - detscore is always importable in the gym venv
        return None, f"unavailable: {type(e).__name__}: {e}"


def decontaminate(root, max_dist=MAX_DIST, method="phash"):
    """Drop cross-split near-duplicates from train/valid. Returns the report dict (also written to disk)."""
    root = os.path.abspath(os.path.expanduser(root))
    fp_before, fp_kind = _test_fingerprint(root)
    rep = dedup.check(root, max_dist, method)
    leaks = rep["leaks"]
    before = {}
    data = {}
    for split in SPLITS:
        d = os.path.join(root, split)
        coco = _load_json(os.path.join(d, "_annotations.coco.json"))
        if coco is None:
            continue
        data[split] = coco
        before[split] = {"images": len(coco.get("images", [])), "annotations": len(coco.get("annotations", []))}
    dropped = {s: [] for s in SPLITS}   # split -> [{"file", "cluster", "kept_split", "kept_files"}]
    kept = []
    for cluster in leaks:
        by_split = {}
        for f in cluster["files"]:
            s, _, fn = f.partition("/")
            by_split.setdefault(s, []).append(fn)
        keep_split = min(by_split, key=lambda s: KEEP_PRIORITY[s])
        kept.append({"cluster": cluster["cluster"], "kept_split": keep_split, "kept_files": sorted(by_split[keep_split])})
        for s, files in by_split.items():
            if s == keep_split:
                continue
            for fn in files:
                dropped[s].append({"file": fn, "cluster": cluster["cluster"], "kept_split": keep_split,
                                   "kept_files": sorted(by_split[keep_split])})
    if "test" in dropped and dropped["test"]:
        raise SystemExit("[decontaminate] REFUSED: the rule would drop a test frame; the test split is frozen")
    for split, files in dropped.items():
        if not files:
            continue
        d = os.path.join(root, split)
        coco = data[split]
        drop_names = {x["file"] for x in files}
        drop_ids = {im["id"] for im in coco["images"] if im["file_name"] in drop_names}
        drop_ann_ids = {a["id"] for a in coco["annotations"] if a["image_id"] in drop_ids}
        coco["images"] = [im for im in coco["images"] if im["id"] not in drop_ids]
        coco["annotations"] = [a for a in coco["annotations"] if a["image_id"] not in drop_ids]
        _write_json(os.path.join(d, "_annotations.coco.json"), coco)
        for fn in drop_names:
            try:
                os.remove(os.path.join(d, fn))
            except FileNotFoundError:
                pass
        man_path = os.path.join(d, "_manifest.jsonl")
        if os.path.exists(man_path):
            rows = [json.loads(x) for x in open(man_path, encoding="utf-8") if x.strip()]
            rows = [r for r in rows if (r.get("file") or r.get("file_name")) not in drop_names]
            tmp = man_path + ".tmp"
            with open(tmp, "w", encoding="utf-8") as f:
                f.writelines(json.dumps(r) + "\n" for r in rows)
            os.replace(tmp, man_path)
        cond_path = os.path.join(d, "_conditions.json")
        conds = _load_json(cond_path)
        if isinstance(conds, dict):
            for fn in drop_names:
                conds.pop(fn, None)
            _write_json(cond_path, conds)
        dist_path = os.path.join(d, "_distances.json")
        dists = _load_json(dist_path)
        if isinstance(dists, dict):
            for aid in drop_ann_ids:
                dists.pop(str(aid), None)
            _write_json(dist_path, dists)
    after = {}
    boxes = Counter()
    for split in SPLITS:
        d = os.path.join(root, split)
        coco = _load_json(os.path.join(d, "_annotations.coco.json"))
        if coco is None:
            continue
        after[split] = {"images": len(coco.get("images", [])), "annotations": len(coco.get("annotations", []))}
        names = {c["id"]: c["name"] for c in coco.get("categories", [])}
        for a in coco.get("annotations", []):
            boxes[names.get(a.get("category_id"), str(a.get("category_id")))] += 1
    fp_after, _ = _test_fingerprint(root)
    if fp_before is not None and fp_after != fp_before:
        raise SystemExit("[decontaminate] REFUSED: the test-set fingerprint moved; the test split must be untouched")
    report = {"schema": "fsp.decontamination/0.1", "root_name": os.path.basename(root), "hash": method, "max_dist": max_dist,
              "clusters": rep["clusters"], "cross_split_clusters": rep["cross_split_clusters"],
              "images_before": before, "images_after": after,
              "dropped": {s: sorted(x["file"] for x in v) for s, v in dropped.items() if v},
              "dropped_detail": [x for v in dropped.values() for x in v],
              "kept": kept, "test_fingerprint_before": fp_before, "test_fingerprint_after": fp_after,
              "test_fingerprint_kind": fp_kind, "test_fingerprint_unchanged": fp_before == fp_after}
    _write_json(os.path.join(root, "_decontamination.json"), report)
    card_path = os.path.join(root, "dataset_card.json")
    card = _load_json(card_path)
    if card is not None and any(dropped.values()):
        card["images"] = {s: after[s]["images"] for s in after}
        card["boxes"] = dict(boxes)
        card["manifest_sha256"] = {s: _sha256_file(os.path.join(root, s, "_manifest.jsonl")) for s in after
                                   if os.path.exists(os.path.join(root, s, "_manifest.jsonl"))}
        card["decontamination"] = {"hash": method, "max_dist": max_dist, "cross_split_clusters": rep["cross_split_clusters"],
                                   "dropped": report["dropped"], "test_fingerprint_unchanged": report["test_fingerprint_unchanged"]}
        _write_json(card_path, card)
    return report


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("coco"); ap.add_argument("--max-dist", type=int, default=MAX_DIST)
    ap.add_argument("--hash", default="phash", choices=["phash", "dhash"])
    a = ap.parse_args(argv)
    rep = decontaminate(a.coco, a.max_dist, a.hash)
    n = sum(len(v) for v in rep["dropped"].values())
    print(f"[decontaminate] {rep['clusters']} near-duplicate clusters, {rep['cross_split_clusters']} cross a split, "
          f"{n} images dropped {rep['dropped'] or ''} -> {os.path.join(a.coco, '_decontamination.json')}")
    print(f"[decontaminate] test fingerprint unchanged: {rep['test_fingerprint_unchanged']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
