"""Add the images of one COCO folder (train / valid / test) into another, split by split, matching categories by name.

    python3 gym/merge_coco.py <into> <from> [--prefix isaac_]

Used to train on the browser-twin renders and the Isaac real-site renders together. If <from> is confidential (a
CONFIDENTIAL file), <into> becomes confidential too, so every run on it stays private (gym/field.py).
"""
import argparse, json, os, shutil

ap = argparse.ArgumentParser(); ap.add_argument("into"); ap.add_argument("src"); ap.add_argument("--prefix", default="x_")
a = ap.parse_args()
total = {}
for split in ("train", "valid", "test"):
    fi, fs = os.path.join(a.into, split, "_annotations.coco.json"), os.path.join(a.src, split, "_annotations.coco.json")
    if not (os.path.exists(fi) and os.path.exists(fs)):
        continue
    I, S = json.load(open(fi)), json.load(open(fs))
    by_name = {c["name"]: c["id"] for c in I["categories"]}
    cmap = {}
    for c in S["categories"]:
        if c["name"] not in by_name:
            nid = max(by_name.values(), default=-1) + 1; I["categories"].append({**c, "id": nid}); by_name[c["name"]] = nid
        cmap[c["id"]] = by_name[c["name"]]
    i0, a0 = max((x["id"] for x in I["images"]), default=-1) + 1, max((x["id"] for x in I["annotations"]), default=-1) + 1
    imap = {}
    for k, im in enumerate(S["images"]):
        fn = a.prefix + os.path.basename(im["file_name"]); shutil.copyfile(os.path.join(a.src, split, im["file_name"]), os.path.join(a.into, split, fn))
        imap[im["id"]] = i0 + k; I["images"].append({**im, "id": i0 + k, "file_name": fn})
    for k, an in enumerate(S["annotations"]):
        I["annotations"].append({**an, "id": a0 + k, "image_id": imap[an["image_id"]], "category_id": cmap[an["category_id"]]})
    json.dump(I, open(fi, "w")); total[split] = len(S["images"])
if os.path.exists(os.path.join(a.src, "CONFIDENTIAL")):
    shutil.copyfile(os.path.join(a.src, "CONFIDENTIAL"), os.path.join(a.into, "CONFIDENTIAL"))
print(f"[merge] added {total} images from {a.src} into {a.into}" + (" (now confidential)" if os.path.exists(os.path.join(a.into, "CONFIDENTIAL")) else ""))
