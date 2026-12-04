#!/usr/bin/env python3
"""Bring someone else's labelled real frames into a FIELD COCO split in our 7 classes, without touching the original.

    python gym/field_gt.py --src /path/to/yolo-set --split val --classmap gym/classmaps/local/partner.yaml --out ~/fsp-field/partner-eval
    python gym/field_gt.py --src /path/to/coco.json --classmap gym/classmaps/local/partner.yaml --out ~/fsp-field/partner-eval

Formats: YOLO (data.yaml with `names`, images/<split>/ and labels/<split>/*.txt, or flat images/ and labels/), or a COCO
json (the images next to it, or --images). Each class name is renamed to one of our classes through the class map's
`map` (name -> fsp class, or null to drop). A name the map does not list stops the conversion: no class is guessed.
Images are symlinked, not copied. Writes <out>/test/_annotations.coco.json, <out>/test/_manifest.jsonl and a FIELD
dataset_card.json (permission fields null). Everything stays on this machine.
"""
import argparse, glob, json, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
OURS = ["person", "vehicle", "robot", "clutter", "animal", "anomaly", "fence_damage"]
IMG = (".jpg", ".jpeg", ".png", ".bmp")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--src", required=True, help="YOLO folder, or a COCO .json"); ap.add_argument("--split", default="val", help="the YOLO split to convert (val, test, train)")
    ap.add_argument("--images", help="COCO only: the image folder (default: next to the json)")
    ap.add_argument("--classmap", required=True, help="yaml with map: {dataset class name: fsp class or null}")
    ap.add_argument("--out", required=True)
    a = ap.parse_args()
    import yaml
    from PIL import Image
    src = os.path.abspath(os.path.expanduser(a.src))
    if src.endswith(".json"):
        return from_coco(a, src)
    dy = next((p for p in (os.path.join(src, "data.yaml"), os.path.join(src, "dataset.yaml")) if os.path.exists(p)), None)
    meta = yaml.safe_load(open(dy)) if dy else {}
    names = meta.get("names")
    if isinstance(names, dict):
        names = [names[k] for k in sorted(names, key=int)]
    cm = yaml.safe_load(open(os.path.expanduser(a.classmap)))
    names = names or cm.get("model_classes")
    if not names:
        raise SystemExit("no class names: data.yaml has no `names` and the class map no model_classes")
    mp = check_map(cm, names, a.classmap)
    cand = [os.path.join(src, "images", a.split), os.path.join(src, a.split, "images"), os.path.join(src, "images"), src]
    img_dir = next((c for c in cand if os.path.isdir(c) and any(f.lower().endswith(IMG) for f in os.listdir(c))), None)
    if not img_dir:
        raise SystemExit(f"no images under {src} (looked in {', '.join(cand)})")
    lab_dir = img_dir.replace(os.sep + "images", os.sep + "labels") if os.sep + "images" in img_dir else os.path.join(src, "labels")
    out = os.path.join(os.path.abspath(os.path.expanduser(a.out)), "test"); os.makedirs(out, exist_ok=True)
    imgs, anns, man, skipped = [], [], [], 0
    for f in sorted(os.listdir(img_dir)):
        if not f.lower().endswith(IMG):
            continue
        p = os.path.join(img_dir, f); w, h = Image.open(p).size
        dst = os.path.join(out, f)
        if not os.path.exists(dst):
            os.symlink(p, dst)
        iid = len(imgs) + 1; imgs.append({"id": iid, "file_name": f, "width": w, "height": h})
        man.append({"file": f, "source": "field", "label": "FIELD", "clip": f.rsplit("_", 1)[0], "camera": {"profile": "unknown", "cam_h": None, "hbin": "unknown"}})
        lp = os.path.join(lab_dir, os.path.splitext(f)[0] + ".txt")
        if not os.path.exists(lp):
            continue
        for line in open(lp):
            v = line.split()
            if len(v) < 5:
                continue
            c, cx, cy, bw, bh = int(float(v[0])), *(float(x) for x in v[1:5])
            tgt = mp.get(names[c]) if 0 <= c < len(names) else None
            if tgt is None:
                skipped += 1; continue
            anns.append({"id": len(anns) + 1, "image_id": iid, "category_id": OURS.index(tgt), "bbox": [round((cx - bw / 2) * w, 2), round((cy - bh / 2) * h, 2), round(bw * w, 2), round(bh * h, 2)],
                         "area": round(bw * w * bh * h, 2), "iscrowd": 0, "source_class": names[c]})
    write(a, out, imgs, anns, man, skipped, os.path.basename(src), "yolo")


def check_map(cm, names, path):
    mp = cm.get("map") or {}
    miss = [n for n in names if n not in mp]
    if miss:
        raise SystemExit(f"{path}: no map entry for dataset classes {miss} (use null to drop a class)")
    bad = sorted({v for v in mp.values() if v is not None and v not in OURS})
    if bad:
        raise SystemExit(f"{path}: map targets {bad} are not fsp classes {OURS}")
    return mp


def from_coco(a, src):
    import yaml
    c = json.load(open(src)); cm = yaml.safe_load(open(os.path.expanduser(a.classmap)))
    cats = {x["id"]: x["name"] for x in c["categories"]}
    mp = check_map(cm, list(cats.values()), a.classmap)
    img_dir = os.path.abspath(os.path.expanduser(a.images or os.path.dirname(src)))
    out = os.path.join(os.path.abspath(os.path.expanduser(a.out)), "test"); os.makedirs(out, exist_ok=True)
    imgs, anns, man, skipped, keep = [], [], [], 0, {}
    for im in c["images"]:
        f = os.path.basename(im["file_name"]); p = os.path.join(img_dir, im["file_name"])
        if not os.path.exists(p):
            p = os.path.join(img_dir, f)
        dst = os.path.join(out, f)
        if not os.path.exists(dst) and os.path.exists(p):
            os.symlink(p, dst)
        keep[im["id"]] = len(imgs) + 1
        imgs.append({"id": len(imgs) + 1, "file_name": f, "width": im["width"], "height": im["height"]})
        man.append({"file": f, "source": "field", "label": "FIELD", "clip": f.rsplit("_", 1)[0], "camera": {"profile": "unknown", "cam_h": None, "hbin": "unknown"}})
    for x in c["annotations"]:
        tgt = mp.get(cats.get(x["category_id"]))
        if tgt is None or x["image_id"] not in keep:
            skipped += 1; continue
        anns.append({"id": len(anns) + 1, "image_id": keep[x["image_id"]], "category_id": OURS.index(tgt), "bbox": x["bbox"], "area": x.get("area", x["bbox"][2] * x["bbox"][3]),
                     "iscrowd": x.get("iscrowd", 0), "source_class": cats.get(x["category_id"])})
    write(a, out, imgs, anns, man, skipped, os.path.basename(src), "coco")


def write(a, out, imgs, anns, man, skipped, name, fmt):
    json.dump({"images": imgs, "annotations": anns, "categories": [{"id": i, "name": n, "supercategory": "thing"} for i, n in enumerate(OURS)]}, open(os.path.join(out, "_annotations.coco.json"), "w"))
    with open(os.path.join(out, "_manifest.jsonl"), "w") as fh:
        for m in man:
            fh.write(json.dumps(m) + "\n")
    card = {"schema": "fsp.dataset-card/0.2", "name": name, "source": "FIELD", "label": "FIELD", "classes": OURS, "images": {"test": len(imgs)}, "boxes": {"test": len(anns)},
            "labelled": True, "provenance": {"converted_from": fmt, "split": a.split if fmt == "yolo" else None, "class_map": os.path.basename(a.classmap), "dropped_boxes": skipped},
            "permission": {"owner": None, "consent": None, "retention": None, "licence": None, "permission_ref": None}, "privacy": {"stays_local": True}}
    json.dump(card, open(os.path.join(os.path.dirname(out), "dataset_card.json"), "w"), indent=1)
    print(f"[field-gt] {len(imgs)} images, {len(anns)} boxes ({skipped} of unmapped classes dropped) -> {out} (FIELD)")


if __name__ == "__main__":
    main()
