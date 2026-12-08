#!/usr/bin/env python3
"""Merge two provenance-complete COCO datasets without dropping their per-image sidecars.

    python gym/merge_coco.py <destination> <source> [--prefix isaac_]

Images, categories, annotations, conditions, distances and _manifest.jsonl are remapped together.
A missing provenance row or source/target filename collision is fatal. FIELD/confidentiality and
permission metadata propagate to the combined dataset. No split is ever reassigned here: a scene identity
(site|seed|scenario, or a session/clip) that would occur in two splits of the merged dataset is fatal too.
Writes are atomic (temp file + rename), including the manifest and the copied images.
"""
import argparse
import hashlib
import json
import os
import re
import shutil
from collections import Counter


SPLITS = ("train", "valid", "test")


def load_json(path, default=None):
    if not os.path.exists(path):
        return default
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def read_manifest(path):
    out = {}
    with open(path, encoding="utf-8") as f:
        for i, line in enumerate(f, 1):
            if line.strip():
                row = json.loads(line)
                name = row.get("file") or row.get("file_name")
                if not name or name in out:
                    raise SystemExit(f"[merge] invalid/duplicate manifest row at {path}:{i}")
                out[name] = row
    return out


def write_json(path, value):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(value, f, indent=1)
    os.replace(tmp, path)


def write_manifest(path, rows):
    """Atomic like write_json: a crash mid-merge must not leave a half-written manifest behind."""
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        for row in rows:
            f.write(json.dumps(row, sort_keys=True) + "\n")
    os.replace(tmp, path)


def _condition_for(row, src_cond):
    """The _conditions.json entry for a merged image, in the same shape as the entries already there
    (site, seed, tod, weather, profile, cam_h, hbin, pitch_deg, hfov, lens, look). Before, a missing source entry
    fell back to the manifest row's bare conditions {site, seed, tod, weather}, silently dropping the camera fields
    the eval and audit code reads from _conditions.json."""
    if isinstance(src_cond, dict) and src_cond:
        return src_cond
    cond = dict(row.get("conditions") or {})
    cam = row.get("camera") or {}
    cond.update({k: cam[k] for k in ("profile", "cam_h", "hbin", "pitch_deg", "hfov", "lens", "look") if k in cam})
    return cond


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def source_label(card):
    return str((card or {}).get("label") or (card or {}).get("source") or "unknown").upper()


def merge(dest, src, prefix):
    dest, src = os.path.abspath(dest), os.path.abspath(src)
    if dest == src or os.path.commonpath([dest, src]) in (dest, src):
        raise SystemExit("[merge] source and destination must be separate, non-nested dataset roots")
    if not re.fullmatch(r"[A-Za-z0-9_.-]{1,48}", prefix) or ".." in prefix:
        raise SystemExit("[merge] --prefix must be a short filename-safe token")

    dest_card = load_json(os.path.join(dest, "dataset_card.json"), {}) or {}
    src_card = load_json(os.path.join(src, "dataset_card.json"), {}) or {}
    if not dest_card or not src_card:
        raise SystemExit("[merge] both datasets must have dataset_card.json before mixing")
    labels = (source_label(dest_card), source_label(src_card))
    field_mix = "FIELD" in labels or "MIXED" in labels
    confidential = any(os.path.exists(os.path.join(p, "CONFIDENTIAL")) for p in (dest, src))
    totals = {}

    # Validate all split inputs and provenance before writing anything.
    prepared = {}
    for split in SPLITS:
        dd, sd = os.path.join(dest, split), os.path.join(src, split)
        di, si = os.path.join(dd, "_annotations.coco.json"), os.path.join(sd, "_annotations.coco.json")
        dm, sm = os.path.join(dd, "_manifest.jsonl"), os.path.join(sd, "_manifest.jsonl")
        if not all(os.path.isfile(p) for p in (di, si, dm, sm)):
            raise SystemExit(f"[merge] {split}: both datasets must contain annotations and per-image _manifest.jsonl")
        D, S = load_json(di), load_json(si)
        dman, sman = read_manifest(dm), read_manifest(sm)
        dnames = {x.get("file_name") for x in D.get("images", [])}
        snames = {x.get("file_name") for x in S.get("images", [])}
        if None in dnames or None in snames or len(dnames) != len(D.get("images", [])) or len(snames) != len(S.get("images", [])):
            raise SystemExit(f"[merge] {split}: duplicate or missing COCO filenames")
        if dnames - set(dman) or snames - set(sman):
            raise SystemExit(f"[merge] {split}: every image must have a manifest row before merge")
        for fn in dnames:
            if not os.path.isfile(os.path.join(dd, fn)):
                raise SystemExit(f"[merge] {split}: destination image is missing: {fn}")
        for fn in snames:
            if not os.path.isfile(os.path.join(sd, fn)):
                raise SystemExit(f"[merge] {split}: source image is missing: {fn}")
        prepared[split] = (D, S, dman, sman)

    # Cross-split scene check on the MERGED result: neither input may put one scene (site|seed|scenario, or a
    # session/clip identity) in two splits, and the merge itself must not create such a leak either (e.g. the source's
    # train scene is the destination's test scene). Before, merge checked filenames only, so a merged dataset could
    # train on its own test scenes. No split is ever reassigned here: a leak is fatal.
    from dataset_audit import scene_key
    scene_to_splits = {}
    for split, (_D, _S, dman, sman) in prepared.items():
        for row in list(dman.values()) + list(sman.values()):
            sc = scene_key(row)
            if sc:
                scene_to_splits.setdefault(sc, set()).add(split)
    leaks = {k: sorted(v) for k, v in scene_to_splits.items() if len(v) > 1}
    if leaks:
        raise SystemExit(f"[merge] {len(leaks)} scene identities occur across multiple splits in the merged dataset: " +
                         ", ".join(f"{k} in {v}" for k, v in list(leaks.items())[:5]))

    for split, (D, S, dman, sman) in prepared.items():
        dd, sd = os.path.join(dest, split), os.path.join(src, split)
        D = json.loads(json.dumps(D))
        d_conditions = load_json(os.path.join(dd, "_conditions.json"), {}) or {}
        s_conditions = load_json(os.path.join(sd, "_conditions.json"), {}) or {}
        d_dist = load_json(os.path.join(dd, "_distances.json"), {}) or {}
        s_dist = load_json(os.path.join(sd, "_distances.json"), {}) or {}

        d_categories = {c["name"]: c["id"] for c in D.get("categories", [])}
        cmap = {}
        next_cat = max(d_categories.values(), default=-1) + 1
        for c in S.get("categories", []):
            if c["name"] not in d_categories:
                D.setdefault("categories", []).append({**c, "id": next_cat})
                d_categories[c["name"]] = next_cat
                next_cat += 1
            cmap[c["id"]] = d_categories[c["name"]]

        next_img = max((x["id"] for x in D.get("images", [])), default=0) + 1
        next_ann = max((x["id"] for x in D.get("annotations", [])), default=0) + 1
        imap, ann_map = {}, {}
        used = {x["file_name"] for x in D.get("images", [])}
        merged_manifest = list(dman.values())

        for im in S.get("images", []):
            old = im["file_name"]
            new = prefix + os.path.basename(old)
            if new in used or "/" in new or "\\" in new:
                raise SystemExit(f"[merge] {split}: prefixed image filename collision: {new}")
            used.add(new)
            old_path = os.path.join(sd, old)
            new_path = os.path.join(dd, new)
            tmp_path = new_path + ".tmp"
            shutil.copyfile(old_path, tmp_path)
            os.replace(tmp_path, new_path)   # atomic: a half-copied image must never stand as the merged file
            digest = sha256(new_path)
            row = dict(sman[old])
            if row.get("sha256") and row["sha256"] != digest:
                raise SystemExit(f"[merge] {split}: source manifest pixel hash mismatch: {old}")
            row["file"] = new
            row["sha256"] = digest
            row["merged_from"] = (src_card.get("dataset_id") or src_card.get("name") or os.path.basename(src))
            imap[im["id"]] = next_img
            D.setdefault("images", []).append({**im, "id": next_img, "file_name": new})
            d_conditions[new] = _condition_for(row, s_conditions.get(old))
            next_img += 1
            merged_manifest.append(row)

        for ann in S.get("annotations", []):
            ann_map[ann["id"]] = next_ann
            D.setdefault("annotations", []).append({**ann, "id": next_ann,
                "image_id": imap[ann["image_id"]], "category_id": cmap[ann["category_id"]]})
            if str(ann["id"]) in s_dist:
                d_dist[str(next_ann)] = s_dist[str(ann["id"])]
            next_ann += 1

        # The manifest is the pixel component of the shared test-set fingerprint; keep every source row.
        write_json(os.path.join(dd, "_annotations.coco.json"), D)
        write_json(os.path.join(dd, "_conditions.json"), d_conditions)
        write_json(os.path.join(dd, "_distances.json"), d_dist)
        write_manifest(os.path.join(dd, "_manifest.jsonl"), merged_manifest)
        totals[split] = {"images": len(D["images"]), "annotations": len(D["annotations"]), "manifest_rows": len(merged_manifest)}

    # Build an auditable merged card without publishing local filesystem paths.
    counts = Counter()
    profiles = Counter()
    sources = []
    for split in SPLITS:
        coco = load_json(os.path.join(dest, split, "_annotations.coco.json"), {}) or {}
        cats = {x["id"]: x["name"] for x in coco.get("categories", [])}
        for ann in coco.get("annotations", []):
            counts[cats.get(ann.get("category_id"), "unknown")] += 1
        for line in open(os.path.join(dest, split, "_manifest.jsonl"), encoding="utf-8"):
            if line.strip():
                row = json.loads(line)
                profiles[(row.get("camera") or {}).get("profile", "unknown")] += 1
    for card in (dest_card, src_card):
        tag = card.get("dataset_id") or card.get("name") or card.get("renderer") or "dataset"
        if tag not in sources:
            sources.append(tag)
    dest_card["schema"] = dest_card.get("schema", "fsp.dataset-card/0.1")
    dest_card["source"] = "mixed"
    dest_card["label"] = "FIELD" if field_mix else dest_card.get("label", "SIM")
    dest_card["merged_sources"] = sources
    dest_card["merged_at"] = __import__("datetime").datetime.now(__import__("datetime").timezone.utc).isoformat()
    dest_card["images"] = {s: totals[s]["images"] for s in SPLITS}
    dest_card["boxes"] = dict(counts)
    dest_card["by_profile"] = {"all": dict(profiles)}
    dest_card["manifest_sha256"] = {
        s: hashlib.sha256(open(os.path.join(dest, s, "_manifest.jsonl"), "rb").read()).hexdigest() for s in SPLITS
    }
    dest_card["merge_provenance"] = {"source_count": len(sources), "prefix": prefix,
        "privacy_inherited": field_mix or confidential, "split_assignment": "preserved from each input; audit before training"}
    if field_mix:
        permission = src_card.get("permission") if source_label(src_card) == "FIELD" else dest_card.get("permission")
        dest_card["permission"] = permission or {}
    write_json(os.path.join(dest, "dataset_card.json"), dest_card)
    if confidential or field_mix:
        with open(os.path.join(dest, "CONFIDENTIAL"), "w") as f:
            f.write("Combined dataset contains confidential or FIELD material. Keep local.\n")
    print(f"[merge] added split-preserving images: {totals}; profiles={dict(profiles)}")
    if field_mix or confidential:
        print("[merge] combined dataset is confidential; all runs must remain private")
    return totals


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("into")
    ap.add_argument("src")
    ap.add_argument("--prefix", default="x_")
    a = ap.parse_args()
    merge(a.into, a.src, a.prefix)


if __name__ == "__main__":
    main()
