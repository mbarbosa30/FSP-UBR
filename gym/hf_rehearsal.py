#!/usr/bin/env python3
"""Build a provenance-complete 7-class FSP real-photo rehearsal dataset from Hugging Face + COCO 2017.

    python gym/hf_rehearsal.py --out ~/fsp-real-rehearsal \
        --visdrone-train 1000 --visdrone-valid 120 \
        --coco-src ~/fsp-v6/work/coco-sub --coco-train 1400 --coco-valid 150

Sources (publicly licensed real outdoor photos, zero FIELD or private data):
  1. Hugging Face `Voxel51/VisDrone2019-DET` (CC-BY-SA-3.0):
       - `pedestrians`, `people` (seated, crouched, distant small outdoor people) -> `person`
       - `car`, `van`, `truck`, `bus`, `motor` -> `vehicle`
     Split by original VisDrone split (`train` -> train, `val` -> valid) AND checked by capture sequence
     prefix so frames from the same video sequence never cross splits.
  2. Local COCO 2017 rehearsal (`--coco-src`, e.g. `~/fsp-v6/work/coco-sub`, CC BY 4.0 annotations):
       - `person` -> `person`
       - `car`, `truck`, `bus`, `motorcycle` -> `vehicle`
       - `dog`, `cat`, `bird`, `horse`, `sheep`, `cow`, `bear` -> `animal`
       - `backpack`, `handbag`, `suitcase` -> `clutter`

The `test` split is intentionally empty so `gym/merge_coco.py` leaves the frozen synthetic test set untouched
for apples-to-apples comparisons, while real-photo generalization is scored separately on held-out val splits.
Every image gets a per-file SHA-256 and provenance row in `_manifest.jsonl` so `gym/dataset_audit.py --strict` passes.
"""
import argparse
import concurrent.futures as cf
import hashlib
import json
import os
import shutil
import sys
import time
from collections import Counter

CATS = ["person", "vehicle", "robot", "clutter", "animal", "anomaly", "fence_damage"]
CAT_ID = {name: idx for idx, name in enumerate(CATS)}

VISDRONE_REPO = "Voxel51/VisDrone2019-DET"
VISDRONE_MAP = {
    "pedestrians": "person",
    "people": "person",
    "car": "vehicle",
    "van": "vehicle",
    "truck": "vehicle",
    "bus": "vehicle",
    "motor": "vehicle",
}

COCO_TO_FSP7 = {
    "person": "person",
    "car": "vehicle",
    "truck": "vehicle",
    "bus": "vehicle",
    "motorcycle": "vehicle",
    "dog": "animal",
    "cat": "animal",
    "bird": "animal",
    "horse": "animal",
    "sheep": "animal",
    "cow": "animal",
    "bear": "animal",
    "backpack": "clutter",
    "handbag": "clutter",
    "suitcase": "clutter",
}


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def stable_rank(seed, key):
    return int(hashlib.sha1(f"{seed}|{key}".encode()).hexdigest()[:12], 16)


def visdrone_seq(filepath):
    base = os.path.basename(filepath)
    parts = base.split("_")
    return f"visdrone:{parts[0]}_{parts[1]}" if len(parts) >= 2 else f"visdrone:{base}"


def init_split(root, split):
    d = os.path.join(root, split)
    os.makedirs(d, exist_ok=True)
    return {
        "dir": d,
        "images": [],
        "annotations": [],
        "manifest": [],
        "conditions": {},
        "distances": {},
        "next_img": 1,
        "next_ann": 1,
    }


def add_record(state, src_path, filename, width, height, boxes, manifest_row, cond_row):
    dst_path = os.path.join(state["dir"], filename)
    if not os.path.isfile(dst_path):
        tmp = dst_path + ".tmp"
        shutil.copyfile(src_path, tmp)
        os.replace(tmp, dst_path)
    digest = sha256_file(dst_path)
    img_id = state["next_img"]
    state["next_img"] += 1
    state["images"].append({"id": img_id, "file_name": filename, "width": int(width), "height": int(height)})
    for cls_name, (x, y, w, h) in boxes:
        ann_id = state["next_ann"]
        state["next_ann"] += 1
        state["annotations"].append({
            "id": ann_id,
            "image_id": img_id,
            "category_id": CAT_ID[cls_name],
            "bbox": [round(float(x), 1), round(float(y), 1), round(float(w), 1), round(float(h), 1)],
            "area": round(float(w * h), 1),
            "iscrowd": 0,
        })
    row = dict(manifest_row)
    row["file"] = filename
    row["sha256"] = digest
    state["manifest"].append(row)
    state["conditions"][filename] = cond_row


def collect_visdrone(splits_state, n_train, n_valid, seed=42, workers=8, min_px=8):
    if n_train <= 0 and n_valid <= 0:
        return {"train": 0, "valid": 0}
    from huggingface_hub import hf_hub_download

    print(f"[hf-rehearsal] loading {VISDRONE_REPO} samples.json from Hugging Face Hub...", flush=True)
    samples_path = hf_hub_download(VISDRONE_REPO, "samples.json", repo_type="dataset")
    raw = json.load(open(samples_path, encoding="utf-8"))
    samples = raw.get("samples", raw) if isinstance(raw, dict) else raw

    by_split = {"train": [], "valid": []}
    for s in samples:
        tags = set(s.get("tags") or [])
        target = "train" if "train" in tags else "valid" if "val" in tags else None
        if not target:
            continue
        meta = s.get("metadata") or {}
        w, h = int(meta.get("width") or 0), int(meta.get("height") or 0)
        if w <= 0 or h <= 0:
            continue
        dets = ((s.get("ground_truth") or {}).get("detections") or [])
        boxes = []
        has_people = False
        for det in dets:
            lbl = det.get("label")
            mapped = VISDRONE_MAP.get(lbl)
            if not mapped:
                continue
            bb = det.get("bounding_box") or []
            if len(bb) != 4:
                continue
            bx, by, bw, bh = bb[0] * w, bb[1] * h, bb[2] * w, bb[3] * h
            bx = max(0.0, min(float(w - 1), bx))
            by = max(0.0, min(float(h - 1), by))
            bw = max(0.0, min(float(w) - bx, bw))
            bh = max(0.0, min(float(h) - by, bh))
            if min(bw, bh) >= min_px:
                boxes.append((mapped, (bx, by, bw, bh)))
                if lbl == "people":
                    has_people = True
        if not boxes:
            continue
        fp = s.get("filepath") or ""
        if not fp:
            continue
        by_split[target].append((has_people, fp, w, h, boxes))

    # Ensure zero capture-sequence overlap between train and valid
    train_seqs = {visdrone_seq(item[1]) for item in by_split["train"]}
    by_split["valid"] = [item for item in by_split["valid"] if visdrone_seq(item[1]) not in train_seqs]

    # Prefer images with VisDrone `people` (seated/crouched/non-standing outdoor humans) first, then deterministic shuffle
    for sp in ("train", "valid"):
        by_split[sp].sort(key=lambda item: (0 if item[0] else 1, stable_rank(seed, item[1])))

    chosen = {
        "train": by_split["train"][:n_train],
        "valid": by_split["valid"][:n_valid],
    }

    def fetch_one(rel_path):
        for attempt in range(3):
            try:
                return rel_path, hf_hub_download(VISDRONE_REPO, rel_path, repo_type="dataset")
            except Exception as e:
                if attempt == 2:
                    print(f"[hf-rehearsal] warn: skipped {rel_path}: {e}", flush=True)
                    return rel_path, None
                time.sleep(1.5 * (attempt + 1))

    counts = {"train": 0, "valid": 0}
    for sp in ("train", "valid"):
        items = chosen[sp]
        if not items:
            continue
        print(f"[hf-rehearsal] downloading {len(items)} VisDrone {sp} frames ({workers} workers)...", flush=True)
        paths = {}
        with cf.ThreadPoolExecutor(max_workers=workers) as ex:
            for done_i, (rel, local_p) in enumerate(ex.map(fetch_one, [it[1] for it in items]), 1):
                if local_p:
                    paths[rel] = local_p
                if done_i % 200 == 0 or done_i == len(items):
                    print(f"[hf-rehearsal] VisDrone {sp}: {done_i}/{len(items)} fetched", flush=True)
        for _hp, rel, w, h, boxes in items:
            local_p = paths.get(rel)
            if not local_p:
                continue
            fn = "vd_" + os.path.basename(rel)
            seq = visdrone_seq(rel)
            cond = {"profile": "real-visdrone", "tod": "real", "weather": "real", "site": "visdrone"}
            man = {
                "source": f"hf:{VISDRONE_REPO}",
                "license": "CC-BY-SA-3.0",
                "session": seq,
                "camera": {"profile": "real-visdrone"},
                "conditions": cond,
                "origin_path": rel,
            }
            add_record(splits_state[sp], local_p, fn, w, h, boxes, man, cond)
            counts[sp] += 1
    return counts


def collect_coco_local(splits_state, coco_src, n_train, n_valid, seed=42, min_px=8):
    counts = {"train": 0, "valid": 0}
    if not coco_src or not os.path.isdir(coco_src) or (n_train <= 0 and n_valid <= 0):
        return counts
    targets = {"train": n_train, "valid": n_valid}
    for sp in ("train", "valid"):
        limit = targets[sp]
        if limit <= 0:
            continue
        sd = os.path.join(coco_src, sp)
        ann_p = os.path.join(sd, "_annotations.coco.json")
        if not os.path.isfile(ann_p):
            continue
        data = json.load(open(ann_p, encoding="utf-8"))
        cats = {c["id"]: c["name"] for c in data.get("categories", [])}
        by_img = {}
        for ann in data.get("annotations", []):
            mapped = COCO_TO_FSP7.get(cats.get(ann.get("category_id")))
            if not mapped:
                continue
            x, y, w, h = ann["bbox"]
            if min(w, h) >= min_px:
                by_img.setdefault(ann["image_id"], []).append((mapped, (x, y, w, h)))
        imgs = [im for im in data.get("images", []) if im["id"] in by_img]
        imgs.sort(key=lambda im: stable_rank(seed, im["file_name"]))
        picked = imgs[:limit]
        for im in picked:
            src_p = os.path.join(sd, im["file_name"])
            if not os.path.isfile(src_p):
                continue
            fn = "c17_" + os.path.basename(im["file_name"])
            cond = {"profile": "real-coco2017", "tod": "real", "weather": "real", "site": "coco2017"}
            man = {
                "source": "coco2017",
                "license": "CC-BY-4.0-annotations",
                "session": f"coco2017:{os.path.splitext(os.path.basename(im['file_name']))[0]}",
                "camera": {"profile": "real-coco2017"},
                "conditions": cond,
            }
            add_record(splits_state[sp], src_p, fn, im["width"], im["height"], by_img[im["id"]], man, cond)
            counts[sp] += 1
        print(f"[hf-rehearsal] COCO 2017 {sp}: {counts[sp]} images mapped to FSP-7", flush=True)
    return counts


def finalize_split(state):
    cats_rows = [{"id": idx, "name": name, "supercategory": "fsp"} for idx, name in enumerate(CATS)]
    coco = {"categories": cats_rows, "images": state["images"], "annotations": state["annotations"]}
    d = state["dir"]
    with open(os.path.join(d, "_annotations.coco.json"), "w", encoding="utf-8") as f:
        json.dump(coco, f)
    with open(os.path.join(d, "_conditions.json"), "w", encoding="utf-8") as f:
        json.dump(state["conditions"], f)
    with open(os.path.join(d, "_distances.json"), "w", encoding="utf-8") as f:
        json.dump(state["distances"], f)
    with open(os.path.join(d, "_manifest.jsonl"), "w", encoding="utf-8") as f:
        for row in state["manifest"]:
            f.write(json.dumps(row, sort_keys=True) + "\n")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--out", required=True, help="output provenance-complete 7-class rehearsal COCO directory")
    ap.add_argument("--visdrone-train", type=int, default=1000)
    ap.add_argument("--visdrone-valid", type=int, default=120)
    ap.add_argument("--coco-src", default=os.path.expanduser("~/fsp-v6/work/coco-sub"))
    ap.add_argument("--coco-train", type=int, default=1400)
    ap.add_argument("--coco-valid", type=int, default=150)
    ap.add_argument("--workers", type=int, default=8)
    ap.add_argument("--seed", type=int, default=42)
    a = ap.parse_args()

    out = os.path.abspath(os.path.expanduser(a.out))
    if os.path.exists(out):
        shutil.rmtree(out)
    os.makedirs(out, exist_ok=True)

    splits = {sp: init_split(out, sp) for sp in ("train", "valid", "test")}
    vd_counts = collect_visdrone(splits, a.visdrone_train, a.visdrone_valid, seed=a.seed, workers=a.workers)
    coco_counts = collect_coco_local(splits, os.path.expanduser(a.coco_src), a.coco_train, a.coco_valid, seed=a.seed)

    box_counts = Counter()
    for sp in ("train", "valid", "test"):
        finalize_split(splits[sp])
        for ann in splits[sp]["annotations"]:
            box_counts[CATS[ann["category_id"]]] += 1

    card = {
        "schema": "fsp.dataset-card/0.1",
        "dataset_id": "fsp/real-rehearsal-hf-coco-v1",
        "name": "Real outdoor public rehearsal (HF VisDrone2019-DET + COCO 2017)",
        "label": "REAL-PUBLIC",
        "source": "public-real",
        "sources": [
            {"repo": f"hf:{VISDRONE_REPO}", "license": "CC-BY-SA-3.0", "images": vd_counts},
            {"repo": "coco2017", "license": "CC-BY-4.0-annotations", "images": coco_counts},
        ],
        "classes": CATS,
        "images": {sp: len(splits[sp]["images"]) for sp in ("train", "valid", "test")},
        "boxes": dict(box_counts),
    }
    with open(os.path.join(out, "dataset_card.json"), "w", encoding="utf-8") as f:
        json.dump(card, f, indent=1)
    print("[hf-rehearsal] done:", json.dumps({"images": card["images"], "boxes": card["boxes"]}))


if __name__ == "__main__":
    main()
