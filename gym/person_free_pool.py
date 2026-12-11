"""List person-free frames for the recall gate.

A 1-per-1,000 budget can spend one false positive only when there are at least 1,000 person-free
frames, and the 1 and 5 budgets come apart only with a few thousand. This writes a manifest. It
does not score a model and it does not add the frames to training.

    python person_free_pool.py --coco /path/to/coco --split valid --out pool.json
    python person_free_pool.py --coco /path/to/coco --split test --extra /path/to/disjoint-crops --out pool.json
"""
import argparse
import json
import os


def person_free(ann):
    cats = {c["id"] for c in ann.get("categories", []) if c.get("name") == "person"}
    has = set()
    for box in ann.get("annotations", []):
        if box.get("category_id") in cats:
            has.add(box.get("image_id"))
    names = []
    for im in ann.get("images", []):
        if im.get("id") not in has:
            names.append(im.get("file_name"))
    return names


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--coco", required=True)
    ap.add_argument("--split", default="test")
    ap.add_argument("--also", default="", help="a second split, counted and not trained on")
    ap.add_argument("--extra", default="", help="directory of disjoint crops that were never in training")
    ap.add_argument("--out", required=True)
    a = ap.parse_args()
    ann_path = os.path.join(a.coco, a.split, "_annotations.coco.json")
    ann = json.load(open(ann_path, encoding="utf-8"))
    names = person_free(ann)
    also_n = 0
    if a.also:
        also_ann = json.load(open(os.path.join(a.coco, a.also, "_annotations.coco.json"), encoding="utf-8"))
        also_names = person_free(also_ann)
        also_n = len(also_names)
        names = names + [a.also + "/" + n for n in also_names]
    extra = []
    if a.extra:
        for root, _dirs, files in os.walk(a.extra):
            for name in files:
                if name.lower().endswith((".jpg", ".jpeg", ".png")):
                    extra.append(os.path.relpath(os.path.join(root, name), a.extra))
    body = {"schema": "fsp.person-free-pool/0.1", "label": "SIM", "split": a.split, "also": a.also or None,
            "coco_person_free": len(names), "also_person_free": also_n, "extra_never_trained": len(extra),
            "enough_for_1_per_1000": (len(names) + len(extra)) >= 1000,
            "files": names, "extra_files": extra,
            "note": "Gate frames only. Not a training set. 1 per 1,000 needs at least 1,000 person-free frames."}
    os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)
    with open(a.out, "w", encoding="utf-8") as f:
        json.dump(body, f)
    print(json.dumps({k: body[k] for k in ("coco_person_free", "extra_never_trained", "enough_for_1_per_1000")}))


if __name__ == "__main__":
    main()
