#!/usr/bin/env python3
"""Quality checks for COCO detection labels, before they are trusted for training or scoring.

    python gym/label_qa.py --coco ~/fsp-field/rovers                      # every split folder under it
    python gym/label_qa.py --coco export.coco.json --images ~/fsp-field/rovers/all
    python gym/label_qa.py --coco a.coco.json --second b.coco.json        # two labellers on the same frames: agreement

Checks: boxes outside the image, zero or negative size, tiny boxes (shorter side < --min-px), classes not in the class
map, duplicate boxes (same class, IoU > --dup-iou), annotations pointing at missing images, image files missing on
disk, pre-label boxes that slipped into ground truth, the empty-frame ratio, and per-class counts. With --second, the
frames both files label are matched box to box (same class, IoU >= --iou, greedy) and agreement is reported as F1 per
class and overall. Writes <out>/label_qa.json and label_qa.md (default: next to the labels). Exit code 1 on FAIL.
"""
import argparse, json, os, sys
from collections import Counter, defaultdict

HERE = os.path.dirname(os.path.abspath(__file__))
DEFAULT_CLASSMAP = os.path.join(HERE, "classmaps", "ours-7.yaml")


def iou(a, b):
    ax1, ay1, bx1, by1 = a[0] + a[2], a[1] + a[3], b[0] + b[2], b[1] + b[3]
    ix, iy = max(0.0, min(ax1, bx1) - max(a[0], b[0])), max(0.0, min(ay1, by1) - max(a[1], b[1]))
    inter = ix * iy; u = a[2] * a[3] + b[2] * b[3] - inter
    return inter / u if u > 0 else 0.0


def classmap_classes(path):
    if not path:
        return None
    try:
        import yaml
        cm = yaml.safe_load(open(path))
        vals = {v for v in (cm.get("map") or {}).values() if v}
        return sorted(vals) if vals else list(cm.get("model_classes") or [])
    except ImportError:   # tiny fallback: the 'map:' block of our own class maps
        out, inmap = [], False
        for line in open(path):
            if line.startswith("map:"):
                inmap = True; continue
            if inmap and line.startswith("  ") and ":" in line:
                v = line.split(":", 1)[1].strip()
                if v and v != "null":
                    out.append(v)
            elif inmap and not line.startswith(" "):
                inmap = False
        return sorted(set(out))


def load(path):
    """-> list of (name, coco dict, image dir)."""
    if os.path.isdir(path):
        out = []
        for s in ("train", "valid", "test", "all", "."):
            p = os.path.join(path, s, "_annotations.coco.json")
            if os.path.exists(p):
                out.append((s if s != "." else os.path.basename(os.path.abspath(path)), json.load(open(p)), os.path.join(path, s)))
        return out
    return [(os.path.basename(path), json.load(open(path)), os.path.dirname(os.path.abspath(path)))]


def check(coco, img_dir=None, classes=None, min_px=12, dup_iou=0.9, tol=1.0):
    cats = {c["id"]: c["name"] for c in coco.get("categories", [])}
    imgs = {im["id"]: im for im in coco.get("images", [])}
    issues = defaultdict(list); per_class = Counter(); by_img = defaultdict(list)
    for x in coco.get("annotations", []):
        im = imgs.get(x["image_id"]); name = cats.get(x.get("category_id"), f"id{x.get('category_id')}")
        ref = {"ann": x.get("id"), "image": im["file_name"] if im else x["image_id"], "class": name, "bbox": x.get("bbox")}
        if im is None:
            issues["annotation_without_image"].append(ref); continue
        per_class[name] += 1
        if x.get("prelabel") or (x.get("attributes") or {}).get("prelabel"):
            issues["prelabel_in_ground_truth"].append(ref)
        if classes is not None and name not in classes:
            issues["class_not_in_classmap"].append(ref)
        bx, by, bw, bh = (float(v) for v in x["bbox"])
        if bw <= 0 or bh <= 0:
            issues["degenerate_box"].append(ref); continue
        if bx < -tol or by < -tol or bx + bw > im["width"] + tol or by + bh > im["height"] + tol:
            issues["out_of_bounds"].append(ref)
        if min(bw, bh) < min_px:
            issues["tiny_box"].append(ref)
        by_img[x["image_id"]].append((name, [bx, by, bw, bh], x.get("id")))
    for iid, bs in by_img.items():
        for i in range(len(bs)):
            for j in range(i + 1, len(bs)):
                if bs[i][0] == bs[j][0] and iou(bs[i][1], bs[j][1]) > dup_iou:
                    issues["duplicate_box"].append({"image": imgs[iid]["file_name"], "class": bs[i][0], "anns": [bs[i][2], bs[j][2]]})
    if img_dir:
        for im in imgs.values():
            if not os.path.exists(os.path.join(img_dir, im["file_name"])) and not os.path.exists(os.path.join(img_dir, os.path.basename(im["file_name"]))):
                issues["image_file_missing"].append({"image": im["file_name"]})
    n_img = len(imgs); empty = sum(1 for i in imgs if i not in by_img)
    return {"images": n_img, "boxes": sum(per_class.values()), "empty_frames": empty, "empty_ratio": round(empty / n_img, 4) if n_img else None,
            "per_class": dict(per_class.most_common()), "counts": {k: len(v) for k, v in issues.items()}, "examples": {k: v[:20] for k, v in issues.items()}}


def agreement(a, b, iou_thr=0.5):
    """F1 between two labellings of the same frames (matched by file name), per class and overall."""
    def index(c):
        cats = {x["id"]: x["name"] for x in c["categories"]}; im = {x["id"]: os.path.basename(x["file_name"]) for x in c["images"]}
        out = defaultdict(list)
        for x in c["annotations"]:
            out[im.get(x["image_id"])].append((cats.get(x["category_id"]), [float(v) for v in x["bbox"]]))
        return out, set(im.values())
    A, fa = index(a); B, fb = index(b)
    both = sorted(fa & fb)
    tp, fp, fn = Counter(), Counter(), Counter()
    for f in both:
        used = [False] * len(B[f])
        for c, box in A[f]:
            best, bj = iou_thr, -1
            for j, (c2, box2) in enumerate(B[f]):
                if not used[j] and c2 == c:
                    v = iou(box, box2)
                    if v >= best:
                        best, bj = v, j
            if bj >= 0:
                used[bj] = True; tp[c] += 1
            else:
                fn[c] += 1
        for j, (c2, _) in enumerate(B[f]):
            if not used[j]:
                fp[c2] += 1
    f1 = lambda t, p, n: round(2 * t / (2 * t + p + n), 4) if (t + p + n) else None
    classes = sorted(set(tp) | set(fp) | set(fn))
    T, P, N = sum(tp.values()), sum(fp.values()), sum(fn.values())
    return {"frames_compared": len(both), "iou": iou_thr, "f1": f1(T, P, N), "matched": T, "only_first": N, "only_second": P,
            "per_class": {c: {"f1": f1(tp[c], fp[c], fn[c]), "matched": tp[c], "only_first": fn[c], "only_second": fp[c]} for c in classes}}


SEVERITY = {"prelabel_in_ground_truth": "FAIL", "annotation_without_image": "FAIL", "degenerate_box": "FAIL", "class_not_in_classmap": "FAIL",
            "image_file_missing": "FAIL", "out_of_bounds": "WARN", "duplicate_box": "WARN", "tiny_box": "INFO"}


def verdict(rep):
    v = "PASS"
    for part in rep["splits"].values():
        for k, n in part["counts"].items():
            if n and SEVERITY.get(k) == "FAIL":
                return "FAIL"
            if n and SEVERITY.get(k) == "WARN":
                v = "WARN"
        if part["empty_ratio"] is not None and part["empty_ratio"] > 0.6 and part["boxes"]:
            v = "WARN" if v == "PASS" else v
    ag = rep.get("agreement")
    if ag and ag["f1"] is not None and ag["f1"] < 0.8:
        v = "WARN" if v == "PASS" else v
    return v


def markdown(rep):
    L = [f"# Label QA: {rep['verdict']}", "", f"- labels: {rep['labels']} ({rep.get('label', 'SIM')})", f"- class map: {rep['classmap'] or 'none'}; tiny = shorter side < {rep['min_px']} px; duplicate = same class, IoU > {rep['dup_iou']}", ""]
    for s, p in rep["splits"].items():
        L += [f"## {s}", "", f"{p['images']} images, {p['boxes']} boxes, {p['empty_frames']} empty frames ({p['empty_ratio']})", "",
              "| class | boxes |", "|---|---|"] + [f"| {c} | {n} |" for c, n in p["per_class"].items()] + [""]
        if p["counts"]:
            L += ["| check | count | severity |", "|---|---|---|"] + [f"| {k} | {n} | {SEVERITY.get(k, 'INFO')} |" for k, n in sorted(p["counts"].items())] + [""]
    ag = rep.get("agreement")
    if ag:
        L += ["## Labeller agreement", "", f"{ag['frames_compared']} frames in both files, IoU {ag['iou']}: F1 {ag['f1']} ({ag['matched']} matched, {ag['only_first']} only in the first, {ag['only_second']} only in the second)", "",
              "| class | F1 | matched | only first | only second |", "|---|---|---|---|---|"] + [f"| {c} | {v['f1']} | {v['matched']} | {v['only_first']} | {v['only_second']} |" for c, v in ag["per_class"].items()] + [""]
    return "\n".join(L)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--coco", required=True, help="COCO json, or a dataset folder with train/ valid/ test/ (or all/)")
    ap.add_argument("--images", help="folder with the image files (default: next to the json)")
    ap.add_argument("--classmap", default=DEFAULT_CLASSMAP, help="class map yaml; its map targets are the allowed classes ('' = no check)")
    ap.add_argument("--second", help="a second labelling of (some of) the same frames, for agreement")
    ap.add_argument("--min-px", type=int, default=12); ap.add_argument("--dup-iou", type=float, default=0.9); ap.add_argument("--iou", type=float, default=0.5)
    ap.add_argument("--out", help="folder for label_qa.json / .md")
    a = ap.parse_args()
    sys.path.insert(0, HERE)
    import field
    classes = classmap_classes(a.classmap) if a.classmap else None
    parts = load(a.coco)
    if not parts:
        raise SystemExit(f"no _annotations.coco.json under {a.coco}")
    rep = {"schema": "fsp.label-qa/0.1", "labels": os.path.basename(os.path.abspath(a.coco)), "label": field.label_of(a.coco if os.path.isdir(a.coco) else os.path.dirname(os.path.abspath(a.coco))),
           "classmap": os.path.basename(a.classmap) if a.classmap else None, "min_px": a.min_px, "dup_iou": a.dup_iou,
           "splits": {name: check(c, a.images or d, classes, a.min_px, a.dup_iou) for name, c, d in parts}}
    if a.second:
        rep["agreement"] = agreement(parts[0][1], json.load(open(a.second)), a.iou)
    rep["verdict"] = verdict(rep)
    od = a.out or (a.coco if os.path.isdir(a.coco) else os.path.dirname(os.path.abspath(a.coco)))
    os.makedirs(od, exist_ok=True)
    json.dump(rep, open(os.path.join(od, "label_qa.json"), "w"), indent=1)
    open(os.path.join(od, "label_qa.md"), "w").write(markdown(rep))
    print(markdown(rep))
    print(f"[qa] {rep['verdict']} -> {os.path.join(od, 'label_qa.json')}")
    sys.exit(1 if rep["verdict"] == "FAIL" else 0)


if __name__ == "__main__":
    main()
