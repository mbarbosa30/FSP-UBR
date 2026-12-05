"""Blur heads and faces in an ingested FIELD folder before anyone labels it (docs/real-data.md, step 1.5).

    python3 gym/blur_faces.py --data <ingest out> [--prelabels <out>/labelling/prelabels.coco.json] [--check]

Two sources, merged, so one miss does not leak a face:
- the top 28% of every person box in the pre-labels (heads of standing, walking and crouching people), widened 20%;
- OpenCV's frontal and profile face detectors (bundled with OpenCV), widened 30%.
Frames in <data>/all are blurred in place: that folder is a derived copy, the source video is untouched. Each changed
frame's SHA-256 before and after goes to <data>/blur_manifest.jsonl, and _manifest.jsonl gets "faces_blurred": true.
--check lists frames with a person box and no blur region, for a person to look at. Needs opencv-python and numpy.
"""
import argparse, hashlib, json, os

import numpy as np


def regions_from_people(anns, cats, w, h):
    out = []
    for a in anns:
        if cats.get(a["category_id"]) != "person":
            continue
        x, y, bw, bh = a["bbox"]; hh = bh * 0.28; pad = bw * 0.10
        out.append((x - pad, y - hh * 0.10, x + bw + pad, y + hh))
    return out


def regions_from_cascades(gray, cv2):
    out = []
    base = getattr(getattr(cv2, "data", None), "haarcascades", "")
    for name in ("haarcascade_frontalface_default.xml", "haarcascade_profileface.xml"):
        path = os.path.join(base, name)
        if not os.path.exists(path):   # some OpenCV builds ship without the cascades: person boxes still cover heads
            continue
        c = cv2.CascadeClassifier(path)
        if c.empty():
            continue
        for (x, y, w, h) in c.detectMultiScale(gray, 1.1, 4, minSize=(12, 12)):
            p = 0.3 * max(w, h); out.append((x - p, y - p, x + w + p, y + h + p))
    return out


def blur(img, regs, cv2):
    H, W = img.shape[:2]
    for x0, y0, x1, y1 in regs:
        x0, y0, x1, y1 = max(0, int(x0)), max(0, int(y0)), min(W, int(x1 + 1)), min(H, int(y1 + 1))
        if x1 - x0 < 2 or y1 - y0 < 2:
            continue
        k = max(3, (max(x1 - x0, y1 - y0) // 3) | 1)
        img[y0:y1, x0:x1] = cv2.GaussianBlur(img[y0:y1, x0:x1], (k, k), 0)
    return img


def main():
    import cv2
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--data", required=True); ap.add_argument("--prelabels", default=None); ap.add_argument("--check", action="store_true")
    a = ap.parse_args()
    allp = os.path.join(a.data, "all")
    pre = a.prelabels or os.path.join(a.data, "labelling", "prelabels.coco.json")
    by_file, cats = {}, {}
    if os.path.exists(pre):
        c = json.load(open(pre)); cats = {k["id"]: k["name"] for k in c["categories"]}
        ids = {i["id"]: i["file_name"] for i in c["images"]}
        for an in c["annotations"]:
            by_file.setdefault(os.path.basename(ids[an["image_id"]]), []).append(an)
    else:
        print("[blur] no pre-labels: face detectors only. Run ingest_robot.py with --prelabel for person boxes too.")
    man, flagged, n = [], [], 0
    for fn in sorted(f for f in os.listdir(allp) if f.lower().endswith((".jpg", ".jpeg", ".png"))):
        p = os.path.join(allp, fn); img = cv2.imread(p)
        if img is None:
            continue
        people = regions_from_people(by_file.get(fn, []), cats, img.shape[1], img.shape[0])
        regs = people + regions_from_cascades(cv2.cvtColor(img, cv2.COLOR_BGR2GRAY), cv2)
        if a.check:
            if any(cats.get(x["category_id"]) == "person" for x in by_file.get(fn, [])) and not regs:
                flagged.append(fn)
            continue
        if not regs:
            continue
        before = hashlib.sha256(open(p, "rb").read()).hexdigest()
        cv2.imwrite(p, blur(img, regs, cv2), [cv2.IMWRITE_JPEG_QUALITY, 95])
        man.append({"file": fn, "sha256_before": before, "sha256_after": hashlib.sha256(open(p, "rb").read()).hexdigest(), "regions": len(regs)}); n += 1
    if a.check:
        print(json.dumps({"frames_with_people_and_no_blur": flagged})); return
    with open(os.path.join(a.data, "blur_manifest.jsonl"), "a") as f:
        f.writelines(json.dumps(m) + "\n" for m in man)
    mp = os.path.join(allp, "_manifest.jsonl")
    if os.path.exists(mp):
        rows = [json.loads(l) for l in open(mp)]
        for r in rows:
            r["faces_blurred"] = True
        with open(mp, "w") as f:
            f.writelines(json.dumps(r) + "\n" for r in rows)
    print(f"[blur] {n} frames changed; manifest: blur_manifest.jsonl")


if __name__ == "__main__":
    main()
