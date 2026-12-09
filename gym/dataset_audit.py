#!/usr/bin/env python3
"""Audit a COCO dataset before training: provenance completeness, pixel hashes, label integrity and split leakage.

    python gym/dataset_audit.py --data ~/fsp-coco --strict

This is a gate, not a score. It never silently repairs a dataset. It reports exact counts and emits
_dataset_audit.json; strict mode exits non-zero on missing provenance or any detected leakage.
"""
import argparse
import hashlib
import json
import math
import os
import re
from collections import Counter, defaultdict


SPLITS = ("train", "valid", "test")


def read_json(path, default=None):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except FileNotFoundError:
        return default


def read_manifest(path):
    out = {}
    if not os.path.exists(path):
        return out
    with open(path, encoding="utf-8") as f:
        for line_no, line in enumerate(f, 1):
            if line.strip():
                row = json.loads(line)
                name = row.get("file") or row.get("file_name")
                if not name:
                    raise ValueError(f"{path}:{line_no}: manifest row has no file/file_name")
                if name in out:
                    raise ValueError(f"{path}:{line_no}: duplicate manifest entry for {name}")
                out[name] = row
    return out


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def scene_key(row):
    cond = row.get("conditions") if isinstance(row.get("conditions"), dict) else {}
    site = row.get("site", cond.get("site"))
    seed = row.get("seed", cond.get("seed"))
    scenario = row.get("scenario", cond.get("scenario", row.get("scenario_id", "default")))
    if site is not None and seed is not None:
        return f"scene:{site}|{seed}|{scenario}"
    session = row.get("session") or row.get("clip") or row.get("capture")
    return f"sequence:{session}" if session else None


def audit_dataset(root, require_manifest=True, near_dup=False):
    """Manifest provenance is always required: without it a scene or pixel leak is unverifiable, and the audit must
    not report ok: True on a dataset it could not check. require_manifest stays a parameter so existing callers
    (tests) keep working, but the CLI always passes True. near_dup runs gym/dedup.py's pHash check for near-copies
    that cross splits (exact pixel hashes alone miss re-rendered or re-encoded near-copies)."""
    root = os.path.abspath(os.path.expanduser(root))
    errors, warnings = [], []
    card = read_json(os.path.join(root, "dataset_card.json"), {}) or {}
    pixel_to_splits = defaultdict(set)
    scene_to_splits = defaultdict(set)
    class_counts = {s: Counter() for s in SPLITS}
    condition_counts = {s: Counter() for s in SPLITS}
    profile_counts = {s: Counter() for s in SPLITS}
    reports = {}
    image_total = 0

    for split in SPLITS:
        d = os.path.join(root, split)
        ann_path = os.path.join(d, "_annotations.coco.json")
        coco = read_json(ann_path)
        if not coco:
            errors.append(f"{split}: missing or unreadable _annotations.coco.json")
            continue
        images = coco.get("images") or []
        anns = coco.get("annotations") or []
        category_rows = coco.get("categories") or []
        category_ids = [repr(c.get("id")) for c in category_rows]
        if len(category_ids) != len(set(category_ids)):
            errors.append(f"{split}: duplicate category IDs")
        image_ids = [repr(im.get("id")) for im in images]
        if len(image_ids) != len(set(image_ids)):
            errors.append(f"{split}: duplicate image IDs")
        annotation_ids = [repr(ann.get("id")) for ann in anns]
        if len(annotation_ids) != len(set(annotation_ids)):
            errors.append(f"{split}: duplicate annotation IDs")
        valid_image_ids = set(image_ids)
        categories = {c["id"]: c.get("name", str(c["id"])) for c in category_rows if "id" in c}
        by_image = defaultdict(list)
        for ann in anns:
            if repr(ann.get("image_id")) not in valid_image_ids:
                errors.append(f"{split}: annotation {ann.get('id')} refers to missing image {ann.get('image_id')}")
            by_image[ann.get("image_id")].append(ann)
            by_image[ann.get("image_id")].append(ann)
            cat = categories.get(ann.get("category_id"))
            if cat is None:
                errors.append(f"{split}: annotation {ann.get('id')} refers to unknown category {ann.get('category_id')}")
                continue
            class_counts[split][cat] += 1

        manifest_path = os.path.join(d, "_manifest.jsonl")
        try:
            manifest = read_manifest(manifest_path)
        except Exception as e:
            errors.append(f"{split}: manifest parse error: {e}")
            manifest = {}
        if require_manifest and not manifest:
            errors.append(f"{split}: missing _manifest.jsonl; pixel/scene provenance cannot be verified")
        conds = read_json(os.path.join(d, "_conditions.json"), {}) or {}
        distances = read_json(os.path.join(d, "_distances.json"), {}) or {}
        seen_names = set()
        missing_manifest = 0
        split_scenes = set()
        for im in images:
            fn = im.get("file_name")
            if not fn or fn in seen_names:
                errors.append(f"{split}: missing or duplicate image filename {fn!r}")
                continue
            seen_names.add(fn)
            path = os.path.join(d, fn)
            if not os.path.isfile(path):
                errors.append(f"{split}: image file missing: {fn}")
                continue
            row = manifest.get(fn)
            if row is None:
                # Repeat-factor copies are the same train frame with a deterministic suffix.
                base = re.sub(r"__rep\d+(?=\.[^.]+$)", "", fn)
                row = manifest.get(base)
            if row is None:
                missing_manifest += 1
                row = {}
            digest = sha256_file(path)
            if row.get("sha256") and row["sha256"] != digest:
                errors.append(f"{split}: pixel hash mismatch for {fn}")
            pixel_to_splits[digest].add(split)
            scene = scene_key(row)
            if scene:
                scene_to_splits[scene].add(split)
                split_scenes.add(scene)
            elif require_manifest:
                errors.append(f"{split}: {fn} has no site/seed or session/clip/capture identity in its manifest")
            c = row.get("conditions") if isinstance(row.get("conditions"), dict) else {}
            prof = (row.get("camera") or {}).get("profile") or conds.get(fn, {}).get("profile") or "unknown"
            profile_counts[split][prof] += 1
            condition_counts[split][f"{c.get('tod', conds.get(fn, {}).get('tod', 'unknown'))}/{c.get('weather', conds.get(fn, {}).get('weather', 'unknown'))}"] += 1
            w, h = im.get("width"), im.get("height")
            if not isinstance(w, int) or not isinstance(h, int) or w <= 0 or h <= 0:
                errors.append(f"{split}: invalid dimensions for {fn}")
            for ann in by_image.get(im.get("id"), []):
                bbox = ann.get("bbox")
                if not isinstance(bbox, list) or len(bbox) != 4:
                    errors.append(f"{split}: invalid bbox in annotation {ann.get('id')}")
                    continue
                x, y, bw, bh = bbox
                if (not all(isinstance(v, (int, float)) and math.isfinite(float(v)) for v in bbox)
                        or bw <= 0 or bh <= 0 or x < 0 or y < 0
                        or (w and x + bw > w + 1) or (h and y + bh > h + 1)):
                    errors.append(f"{split}: out-of-bounds or non-positive bbox in annotation {ann.get('id')}")
            image_total += 1
        if missing_manifest and require_manifest:
            errors.append(f"{split}: {missing_manifest} images have no provenance row")
        if not images:
            warnings.append(f"{split}: contains no images")
        if not coco.get("categories"):
            errors.append(f"{split}: no categories defined")
        reports[split] = {
            "images": len(images), "annotations": len(anns), "unique_scenes": len(split_scenes),
            "classes": dict(class_counts[split]), "camera_profiles": dict(profile_counts[split]),
            "conditions": dict(condition_counts[split]), "manifest_rows": len(manifest),
            "images_without_manifest": missing_manifest
        }

    duplicate_pixels = {k: sorted(v) for k, v in pixel_to_splits.items() if len(v) > 1}
    leaking_scenes = {k: sorted(v) for k, v in scene_to_splits.items() if len(v) > 1}
    if duplicate_pixels:
        errors.append(f"{len(duplicate_pixels)} exact image byte hashes occur across multiple splits")
    if leaking_scenes:
        errors.append(f"{len(leaking_scenes)} scene/session identities occur across multiple splits")
    near_dup_cross, near_dup_clusters = 0, 0
    if near_dup:
        try:
            import dedup
            rep = dedup.check(root, 6, "phash")
            near_dup_clusters, near_dup_cross = rep["clusters"], rep["cross_split_clusters"]
            if near_dup_cross:
                errors.append(f"{near_dup_cross} near-duplicate image clusters (pHash, distance <= 6) occur across multiple splits")
        except Exception as e:
            warnings.append(f"near-duplicate check could not run: {type(e).__name__}: {e}")
    if not card:
        warnings.append("dataset_card.json is missing; dataset-level provenance is incomplete")
    if card and "capture name" in str(card.get("split_rule", "")).lower():
        errors.append("dataset card declares the legacy capture-filename split rule")

    try:
        from detscore import test_set_fingerprint
        test_sha, fingerprint_kind = test_set_fingerprint(os.path.join(root, "test"))
    except Exception as e:
        test_sha, fingerprint_kind = None, f"unavailable: {type(e).__name__}: {e}"
        warnings.append("could not compute the shared scorer test-set fingerprint")

    return {
        "schema": "fsp.dataset-audit/0.1", "root_name": os.path.basename(root), "label": card.get("label") or card.get("source") or "unknown",
        "made": __import__("datetime").datetime.now(__import__("datetime").timezone.utc).isoformat(),
        "images_total": image_total, "splits": reports, "test_set_sha256": test_sha, "test_fingerprint": fingerprint_kind,
        "cross_split_duplicate_pixel_hashes": len(duplicate_pixels), "cross_split_scene_leaks": len(leaking_scenes),
        "near_duplicate_check": "run (pHash, distance <= 6)" if near_dup else "not run: pass --strict, or run gym/dedup.py --check",
        "near_duplicate_clusters": near_dup_clusters, "cross_split_near_duplicate_clusters": near_dup_cross,
        "errors": errors, "warnings": warnings, "ok": not errors,
        "details": {"duplicate_pixels": list(duplicate_pixels.items())[:100], "scene_leaks": list(leaking_scenes.items())[:100]}
    }



def enforce_strict_gate(report, root):
    """Turn unverifiable provenance/checks into hard failures for release-gating audits."""
    root = os.path.abspath(os.path.expanduser(root))
    errors = report["errors"]
    warnings = report["warnings"]

    # A requested pHash check is mandatory in strict mode. A crash is not a successful check.
    for warning in list(warnings):
        if warning.startswith("near-duplicate check could not run") or warning.startswith("dataset_card.json is missing"):
            errors.append("strict gate: " + warning)
            warnings.remove(warning)
    if report.get("near_duplicate_check", "").startswith("not run"):
        errors.append("strict gate: near-duplicate pHash check was not executed")
    if report.get("test_set_sha256") is None:
        errors.append("strict gate: test-set fingerprint is unavailable")
    if not os.path.isfile(os.path.join(root, "dataset_card.json")):
        errors.append("strict gate: dataset_card.json is required")

    hash_missing = 0
    empty_splits = []
    for split in SPLITS:
        d = os.path.join(root, split)
        coco = read_json(os.path.join(d, "_annotations.coco.json"), {}) or {}
        images = coco.get("images") or []
        if not images:
            empty_splits.append(split)
            errors.append(f"strict gate: {split} split is empty")
        try:
            manifest = read_manifest(os.path.join(d, "_manifest.jsonl"))
        except Exception as e:
            errors.append(f"strict gate: {split} manifest cannot be read: {type(e).__name__}: {e}")
            manifest = {}
        for im in images:
            fn = im.get("file_name")
            row = manifest.get(fn)
            if row is None and fn:
                base = re.sub(r"__rep\d+(?=\.[^.]+$)", "", fn)
                row = manifest.get(base)
            digest = (row or {}).get("sha256")
            if not isinstance(digest, str) or not re.fullmatch(r"[a-fA-F0-9]{64}", digest):
                hash_missing += 1
    if hash_missing:
        errors.append(f"strict gate: {hash_missing} images lack a valid manifest pixel SHA-256")

    report["strict_gate"] = {
        "enabled": True,
        "passed": not errors,
        "pHash_required": True,
        "test_fingerprint_required": True,
        "dataset_card_required": True,
        "pixel_sha256_required_for_every_image": True,
        "non_empty_splits_required": True,
        "images_missing_pixel_sha256": hash_missing,
        "empty_splits": empty_splits,
    }
    report["ok"] = not errors
    return report


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--data", required=True)
    ap.add_argument("--out", default=None)
    ap.add_argument("--strict", action="store_true", help="gate mode: manifest provenance is always required, and the near-duplicate (pHash) check runs too")
    a = ap.parse_args()
    report = audit_dataset(a.data, require_manifest=True, near_dup=a.strict)
    if a.strict:
        report = enforce_strict_gate(report, a.data)
    out = a.out or os.path.join(os.path.abspath(os.path.expanduser(a.data)), "_dataset_audit.json")
    with open(out, "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2)
    for s, d in report["splits"].items():
        print(f"[audit] {s}: {d['images']} images · {d['annotations']} boxes · {d['unique_scenes']} scenes · profiles {d['camera_profiles']}")
    print(f"[audit] test set {str(report['test_set_sha256'])[:16]} ({report['test_fingerprint']})")
    for e in report["errors"]:
        print(f"[audit] ERROR: {e}")
    for w in report["warnings"]:
        print(f"[audit] WARNING: {w}")
    print(f"[audit] {'PASS' if report['ok'] else 'FAIL'} · report {out}")
    raise SystemExit(0 if report["ok"] else 1)


if __name__ == "__main__":
    main()
