#!/usr/bin/env python3
"""COCO 2017 rehearsal subset for the v6 candidate, in the 10-class list (gym/v6_classes.py).

    python gym/v6_coco.py build --out ~/fsp-v6/coco-sub --eval-out ~/fsp-v6/coco-val --train-images 2700
    python gym/v6_coco.py plan  --out ... --train-images 2700            # numbers only, downloads no image

Why rehearsal: fine-tuning on synthetic frames alone lets the detector forget what real people, bags, dogs and vehicles look
like. A slice of real public photos keeps those classes anchored. COCO has no person_lying, box or object class: those three
are learned from synthetic frames only (and, later, approved field clips), and the card says so.

Splits, all by COCO image id, never shared:
  train2017  -> <out>/train   rehearsal images mixed into training
  train2017  -> <out>/valid   a separate holdout used for validation during training
  val2017    -> <eval-out>/test   the COCO val slice: scored once, never trained on, never used for model selection
The pretrained RF-DETR weights saw COCO train2017, so val2017 is the honest real-photo check; it says nothing about UBR's site.

Selection is deterministic: classes are served rarest first, round robin, each time taking the next image (by a seeded hash) that
holds the class, until the target count is reached. An image with a crowd region of one of our classes is skipped (its boxes
cannot be labelled). Boxes under --min-px on a side are dropped. Every image gets a manifest row (source, COCO id, licence, URL,
SHA-256) so the dataset audit and the merge keep per-frame provenance. COCO annotations are CC BY 4.0; the photos carry their
own Flickr licences (the row records it) and are used locally, never redistributed.

Offline: set --images-dir to a folder holding train2017/ and val2017/, and --annotations-dir to the one with instances_*.json.
"""
import argparse, concurrent.futures as cf, hashlib, json, os, shutil, sys, time, urllib.request, zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import v6_classes as vc

ANN_ZIP = "http://images.cocodataset.org/annotations/annotations_trainval2017.zip"
IMG_URL = "http://images.cocodataset.org/{split}/{file}"
SPLITS = ("train", "valid", "test")


def h(seed, key):
    return int(hashlib.sha1(f"{seed}|{key}".encode()).hexdigest()[:12], 16)


def index_instances(inst, min_px=6):
    """-> {image_id: {file, width, height, license, coco_url, anns: [(class, [x,y,w,h])], crowd: bool}} for images holding our classes."""
    cat = {c["id"]: vc.COCO_TO_CLASS.get(c["name"]) for c in inst["categories"]}
    imgs = {i["id"]: i for i in inst["images"]}
    out = {}
    for a in inst["annotations"]:
        cls = cat.get(a["category_id"])
        if cls is None:
            continue
        im = imgs[a["image_id"]]
        e = out.setdefault(a["image_id"], {"file": im["file_name"], "width": im["width"], "height": im["height"], "license": im.get("license"),
                                           "coco_url": im.get("coco_url"), "anns": [], "crowd": False})
        if a.get("iscrowd"):
            e["crowd"] = True
            continue
        x, y, w, hh = a["bbox"]
        if min(w, hh) >= min_px:
            e["anns"].append((cls, [round(x, 1), round(y, 1), round(w, 1), round(hh, 1)]))
    return {k: v for k, v in out.items() if v["anns"] and not v["crowd"]}


def pick(idx, n, seed, exclude=()):
    """n image ids, rarest class first, round robin, deterministic. Fewer when the pool runs out."""
    pool = {k: v for k, v in idx.items() if k not in set(exclude)}
    by_class = {c: [] for c in vc.COCO_TO_CLASS.values()}
    for k, v in pool.items():
        for c in {c for c, _ in v["anns"]}:
            by_class[c].append(k)
    for c in by_class:
        by_class[c].sort(key=lambda k: h(seed, k))
    order = sorted(by_class, key=lambda c: (len(by_class[c]), c))
    ptr, chosen, seen = {c: 0 for c in order}, [], set()
    while len(chosen) < n:
        moved = False
        for c in order:
            lst = by_class[c]
            while ptr[c] < len(lst) and lst[ptr[c]] in seen:
                ptr[c] += 1
            if ptr[c] < len(lst):
                k = lst[ptr[c]]; ptr[c] += 1; seen.add(k); chosen.append(k); moved = True
                if len(chosen) >= n:
                    break
        if not moved:
            break
    return chosen


def class_counts(idx, ids):
    imgs, boxes = {}, {}
    for k in ids:
        for c, _ in idx[k]["anns"]:
            boxes[c] = boxes.get(c, 0) + 1
        for c in {c for c, _ in idx[k]["anns"]}:
            imgs[c] = imgs.get(c, 0) + 1
    return {"images": imgs, "boxes": boxes}


def sha256_file(p):
    d = hashlib.sha256()
    with open(p, "rb") as f:
        for b in iter(lambda: f.read(1 << 20), b""):
            d.update(b)
    return d.hexdigest()


def fetch(split, file, dst, images_dir=None, retries=3):
    if images_dir and os.path.isfile(os.path.join(images_dir, split, file)):
        shutil.copyfile(os.path.join(images_dir, split, file), dst + ".tmp"); os.replace(dst + ".tmp", dst); return
    last = None
    for k in range(retries):
        try:
            with urllib.request.urlopen(IMG_URL.format(split=split, file=file), timeout=60) as r, open(dst + ".tmp", "wb") as f:
                shutil.copyfileobj(r, f)
            os.replace(dst + ".tmp", dst); return
        except Exception as e:   # network hiccup: retry, then fail loudly
            last = e; time.sleep(2 * (k + 1))
    raise SystemExit(f"[coco] could not fetch {split}/{file}: {last}")


def write_split(root, split, coco_split, idx, ids, images_dir, workers=8):
    d = os.path.join(root, split); os.makedirs(d, exist_ok=True)
    cats = [{"id": i, "name": n, "supercategory": "thing"} for i, n in enumerate(vc.CLASSES)]
    images, anns, rows, aid = [], [], [], 1
    todo = []
    for n, k in enumerate(ids, 1):
        e = idx[k]; fn = f"{k:012d}.jpg"; todo.append((fn, e["file"]))
    with cf.ThreadPoolExecutor(workers) as ex:
        list(ex.map(lambda t: fetch(coco_split, t[1], os.path.join(d, t[0]), images_dir) if not os.path.isfile(os.path.join(d, t[0])) else None, todo))
    for n, k in enumerate(ids, 1):
        e = idx[k]; fn = f"{k:012d}.jpg"; p = os.path.join(d, fn)
        images.append({"id": n, "file_name": fn, "width": e["width"], "height": e["height"]})
        for c, (x, y, w, hh) in e["anns"]:
            anns.append({"id": aid, "image_id": n, "category_id": vc.CLASSES.index(c), "bbox": [x, y, w, hh], "area": round(w * hh, 1), "iscrowd": 0}); aid += 1
        rows.append({"file": fn, "sha256": sha256_file(p), "source": "coco2017", "session": f"coco2017/{k}", "coco_split": coco_split, "coco_image_id": k,
                     "coco_file": e["file"], "coco_url": e["coco_url"], "flickr_license_id": e["license"], "width": e["width"], "height": e["height"],
                     "label_note": "boxes of the 7 covered classes only; other COCO classes are unlabelled here"})
    json.dump({"images": images, "annotations": anns, "categories": cats}, open(os.path.join(d, "_annotations.coco.json"), "w"))
    with open(os.path.join(d, "_manifest.jsonl"), "w") as f:
        f.writelines(json.dumps(r, sort_keys=True) + "\n" for r in rows)
    json.dump({}, open(os.path.join(d, "_conditions.json"), "w")); json.dump({}, open(os.path.join(d, "_distances.json"), "w"))
    return {"images": len(images), "boxes": len(anns)}


def card(kind, counts, seed, extra=None):
    return {"schema": "fsp.dataset-card/0.1", "source": "public-photos", "dataset_id": f"coco2017-{kind}", "label": "REAL public photos (COCO 2017); no UBR data, not field data",
            "made": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "classes": vc.CLASSES, "covered_classes": sorted(set(vc.COCO_TO_CLASS.values())),
            "not_in_coco": vc.COCO_UNCOVERED, "selection": {"seed": seed, "rule": "rarest class first, round robin, seeded hash order; crowd images skipped"},
            "licence": "annotations CC BY 4.0; photos carry per-image Flickr licences (flickr_license_id per manifest row); local use only, not redistributed",
            "counts": counts, **(extra or {})}


def load_instances(ann_dir, name, download):
    p = os.path.join(ann_dir, name)
    if not os.path.isfile(p):
        if not download:
            raise SystemExit(f"[coco] {p} not found and --no-download set")
        z = os.path.join(ann_dir, "annotations_trainval2017.zip")
        if not os.path.isfile(z):
            print(f"[coco] downloading COCO 2017 annotations (about 0.25 GB) -> {z}")
            with urllib.request.urlopen(ANN_ZIP, timeout=120) as r, open(z + ".tmp", "wb") as f:
                shutil.copyfileobj(r, f)
            os.replace(z + ".tmp", z)
        with zipfile.ZipFile(z) as zz:
            for m in ("annotations/instances_train2017.json", "annotations/instances_val2017.json"):
                t = os.path.join(ann_dir, os.path.basename(m))
                if not os.path.isfile(t):
                    with zz.open(m) as src, open(t + ".tmp", "wb") as dst:
                        shutil.copyfileobj(src, dst)
                    os.replace(t + ".tmp", t)
    return json.load(open(p))


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("cmd", choices=["build", "plan"])
    ap.add_argument("--out", required=True, help="rehearsal dataset root (train/, valid/, empty test/)")
    ap.add_argument("--eval-out", default=None, help="COCO val slice dataset root (test/ only); default <out>-val")
    ap.add_argument("--train-images", type=int, required=True, help="rehearsal images (set from the synthetic train size and the mix share)")
    ap.add_argument("--valid-images", type=int, default=300)
    ap.add_argument("--eval-images", type=int, default=700)
    ap.add_argument("--seed", type=int, default=6)
    ap.add_argument("--min-px", type=int, default=6)
    ap.add_argument("--annotations-dir", default=None, help="folder with instances_train2017.json and instances_val2017.json (default <out>/../coco-annotations)")
    ap.add_argument("--images-dir", default=None, help="local COCO images (train2017/, val2017/); else downloaded one by one")
    ap.add_argument("--no-download", action="store_true")
    ap.add_argument("--workers", type=int, default=8)
    a = ap.parse_args()
    out = os.path.abspath(os.path.expanduser(a.out)); ev = os.path.abspath(os.path.expanduser(a.eval_out or out + "-val"))
    ann_dir = os.path.abspath(os.path.expanduser(a.annotations_dir or os.path.join(os.path.dirname(out), "coco-annotations")))
    os.makedirs(ann_dir, exist_ok=True)
    tr = index_instances(load_instances(ann_dir, "instances_train2017.json", not a.no_download), a.min_px)
    va = index_instances(load_instances(ann_dir, "instances_val2017.json", not a.no_download), a.min_px)
    valid_ids = pick(tr, a.valid_images, a.seed + 1)
    train_ids = pick(tr, a.train_images, a.seed, exclude=valid_ids)
    eval_ids = pick(va, a.eval_images, a.seed + 2)
    assert not set(train_ids) & set(valid_ids), "rehearsal and validation must be disjoint"
    plan = {"train": class_counts(tr, train_ids), "valid": class_counts(tr, valid_ids), "eval_val2017": class_counts(va, eval_ids),
            "images": {"train": len(train_ids), "valid": len(valid_ids), "eval": len(eval_ids)}}
    print(json.dumps(plan, indent=1))
    if a.cmd == "plan":
        return
    os.makedirs(out, exist_ok=True); os.makedirs(ev, exist_ok=True)
    counts = {"train": write_split(out, "train", "train2017", tr, train_ids, a.images_dir, a.workers),
              "valid": write_split(out, "valid", "train2017", tr, valid_ids, a.images_dir, a.workers), "test": write_split(out, "test", "train2017", tr, [], a.images_dir)}
    json.dump(card("rehearsal", counts, a.seed, {"class_counts": plan}), open(os.path.join(out, "dataset_card.json"), "w"), indent=1)
    ecounts = {s: write_split(ev, s, "val2017", va, eval_ids if s == "test" else [], a.images_dir, a.workers) for s in SPLITS}
    json.dump(card("val-slice", ecounts, a.seed, {"class_counts": plan["eval_val2017"], "use": "scored once after training; never trained on, never used to pick a checkpoint"}),
              open(os.path.join(ev, "dataset_card.json"), "w"), indent=1)
    print(f"[coco] rehearsal {out}: {counts}\n[coco] val slice {ev}: {ecounts['test']}")


if __name__ == "__main__":
    main()
