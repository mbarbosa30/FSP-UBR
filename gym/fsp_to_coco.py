"""Turn FSP dataset zips into a COCO detection dataset (the layout RF-DETR trains on).

    python fsp_to_coco.py ~/fsp-data ~/fsp-coco

Writes train/, valid/, test/ (about 80/10/10 %, split by capture so frames of one scene never straddle splits), each
with the images and _annotations.coco.json. Classes: person, vehicle, robot, clutter, animal, anomaly, fence_damage (a planted
change of kind fence_cut). Boxes are the tight visible boxes; things less than 15 % visible or smaller than 4 px are dropped.
Each split also gets _conditions.json (image file -> site, seed, time of day, weather) so eval_detector.py can score by condition.
"""
import hashlib, io, json, os, sys, zipfile

KEEP = {6: "person", 5: "vehicle", 7: "robot", 12: "clutter", 13: "animal", 14: "anomaly"}
CATS = list(KEEP.values()) + ["fence_damage"]


def split_of(name, site=None, test_site=None):
    if test_site:   # hold one whole site out: the test then asks "does it work somewhere it has never seen?"
        if site == test_site:
            return "test"
        return "train" if int(hashlib.sha1(name.encode()).hexdigest()[:8], 16) % 100 < 88 else "valid"
    h = int(hashlib.sha1(name.encode()).hexdigest()[:8], 16) % 100
    return "train" if h < 80 else "valid" if h < 90 else "test"


def png_size(b):
    return int.from_bytes(b[16:20], "big"), int.from_bytes(b[20:24], "big")


def main(src, dst, min_vis=0.15, min_px=4, test_site=None):
    zips = sorted(os.path.join(src, f) for f in os.listdir(src) if f.endswith(".zip"))
    if not zips:
        sys.exit(f"no .zip files in {src}")
    coco = {s: {"images": [], "annotations": [], "categories": [{"id": i, "name": n, "supercategory": "thing"} for i, n in enumerate(CATS)]} for s in ("train", "valid", "test")}
    for s in coco:
        os.makedirs(os.path.join(dst, s), exist_ok=True)
    ann_id, counts, conds, dist = 1, {n: 0 for n in CATS}, {s: {} for s in coco}, {s: {} for s in coco}
    for zp in zips:
        stem = os.path.basename(zp)[:-4]
        with zipfile.ZipFile(zp) as z:
            frames = sorted({n.rsplit("/", 2)[-2] for n in z.namelist() if n.endswith("/boxes.json")})
            root = z.namelist()[0].split("/")[0]
            try:
                sc = json.loads(z.read(f"{root}/scenario.json"))
            except KeyError:
                sc = {}
            cond = {"site": sc.get("site"), "seed": sc.get("seed"), **{k: (sc.get("conditions") or {}).get(k) for k in ("tod", "weather")}}
            s = split_of(stem, sc.get("site"), test_site)
            for fr in frames:
                base = f"{root}/frames/{fr}/"
                rgb = z.read(base + "rgb.png")
                boxes = json.loads(z.read(base + "boxes.json"))["boxes"]
                w, h = png_size(rgb)
                img_id = len(coco[s]["images"]) + 1
                fn = f"{stem}_{fr}.png"
                with open(os.path.join(dst, s, fn), "wb") as f:
                    f.write(rgb)
                coco[s]["images"].append({"id": img_id, "file_name": fn, "width": w, "height": h})
                conds[s][fn] = cond
                for b in boxes:
                    if b["class_id"] not in KEEP or (b.get("visibility") is not None and b["visibility"] < min_vis):
                        continue
                    x0, y0, x1, y1 = b["box2d"]
                    x0, y0, x1, y1 = max(0, x0), max(0, y0), min(w, x1), min(h, y1)
                    if x1 - x0 < min_px or y1 - y0 < min_px:
                        continue
                    name = "fence_damage" if b.get("change") == "fence_cut" else KEEP[b["class_id"]]
                    coco[s]["annotations"].append({"id": ann_id, "image_id": img_id, "category_id": CATS.index(name), "bbox": [x0, y0, x1 - x0, y1 - y0],
                                                   "area": (x1 - x0) * (y1 - y0), "iscrowd": 0})
                    if b.get("distance_m") is not None:
                        dist[s][ann_id] = round(float(b["distance_m"]), 1)
                    ann_id += 1
                    counts[name] += 1
    for s, d in coco.items():
        with open(os.path.join(dst, s, "_annotations.coco.json"), "w") as f:
            json.dump(d, f)
        with open(os.path.join(dst, s, "_conditions.json"), "w") as f:
            json.dump(conds[s], f)
        with open(os.path.join(dst, s, "_distances.json"), "w") as f:   # annotation id -> metres from the camera
            json.dump(dist[s], f)
    print({s: len(d["images"]) for s, d in coco.items()}, counts)
    return counts


if __name__ == "__main__":
    import argparse
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("src"); ap.add_argument("dst")
    ap.add_argument("--test-site", default=None, help="put every capture of this site in test, none in train (unseen-site test)")
    a = ap.parse_args()
    main(a.src, a.dst, test_site=a.test_site)
