"""Build a FIELD detector test set from a robot's black-box video: pick frames, blur heads, hand them to a person to label.

    python3 fieldkit/blackbox_testset.py --blackbox <folder of seg-<start ms>-v.mkv> \
        --scores scores.csv,low_scores.csv --frames frames.csv --out field-testset [--n 600]

Runs where the video is (the laptop, or the data owner's machine). Nothing leaves it: the output is a folder of JPEGs, an
items.json and label.html, a labelling page that opens from disk in any browser. Then fieldkit/testset_finalize.py turns
the labels into a FIELD COCO folder for gym/eval_detector.py (FIELD: scores stay private, no frame is ever posted).

Inputs: the --scores CSVs hold the robot's own person boxes (segment, frame, conf, x, y, w, h, own_tyre), as written by
the person-score replay; --frames lists every sampled frame (segment, frame, ...). Frame times are segment start +
frame index / --fps.

Frames are drawn in strata so the set tests what matters, spread over time (at least --gap-s apart within a stratum):
  hi      the robot scored a person 0.5 or more         lo      0.10-0.29 only (mostly far or hidden people)
  mid     0.30-0.49                                      tyre    only the robot's own tyre scored
  none    nothing scored 0.10 or more (empty scenes, missed people, the dark room)

Privacy: before anyone labels, the head of every box the robot drew (0.10 and up, the tyre excepted) is pixelated: the
top 30% of the box, widened by 20%. Faces the robot never boxed stay visible to the labeller, who marks them (F); the
finalize step pixelates those too before the test set exists.
"""
import argparse, csv, json, os, random
from collections import defaultdict

import numpy as np

STRATA = (("hi", 0.25), ("mid", 0.2), ("lo", 0.2), ("tyre", 0.08), ("none", 0.27))


def read_boxes(paths):
    B = defaultdict(list)
    for p in paths:
        for r in csv.DictReader(open(p)):
            B[(r["segment"], int(r["frame"]))].append({"conf": float(r["conf"]), "x": int(float(r["x"])), "y": int(float(r["y"])), "w": int(float(r["w"])),
                                                       "h": int(float(r["h"])), "own_tyre": int(float(r.get("own_tyre") or 0))})
    for k in B:   # the same box can be in two CSVs
        B[k] = [dict(t) for t in {tuple(sorted(b.items())) for b in B[k]}]
    return B


def stratum(boxes):
    real = [b["conf"] for b in boxes if not b["own_tyre"]]
    if real and max(real) >= 0.5:
        return "hi"
    if real and max(real) >= 0.3:
        return "mid"
    if real and max(real) >= 0.1:
        return "lo"
    if any(b["own_tyre"] and b["conf"] >= 0.3 for b in boxes):
        return "tyre"
    return "none"


def seg_start_s(seg):
    return int(seg.split("-")[1]) / 1000.0


def spread(cands, n, gap_s, rng):
    """Up to n candidates, evenly over time, at least gap_s apart."""
    cands = sorted(cands, key=lambda c: c["t"]); out, last = [], -1e18
    for c in cands:
        if c["t"] - last >= gap_s:
            out.append(c); last = c["t"]
    if len(out) > n:
        idx = np.linspace(0, len(out) - 1, n).round().astype(int); out = [out[i] for i in sorted(set(idx))]
    return out


def pixelate(img, x0, y0, x1, y1, cell=6):
    import cv2
    H, W = img.shape[:2]; x0, y0, x1, y1 = max(0, int(x0)), max(0, int(y0)), min(W, int(x1)), min(H, int(y1))
    if x1 - x0 < 2 or y1 - y0 < 2:
        return
    roi = img[y0:y1, x0:x1]; small = cv2.resize(roi, (max(1, (x1 - x0) // cell), max(1, (y1 - y0) // cell)), interpolation=cv2.INTER_AREA)
    img[y0:y1, x0:x1] = cv2.GaussianBlur(cv2.resize(small, (x1 - x0, y1 - y0), interpolation=cv2.INTER_NEAREST), (0, 0), 2)


def blur_heads(img, boxes):
    n = 0
    for b in boxes:
        if b["own_tyre"] or b["conf"] < 0.1:
            continue
        dx = 0.2 * b["w"] / 2; pixelate(img, b["x"] - dx, b["y"] - 0.05 * b["h"], b["x"] + b["w"] + dx, b["y"] + 0.30 * b["h"]); n += 1
    return n


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--blackbox", required=True); ap.add_argument("--scores", required=True, help="comma-separated CSVs of the robot's boxes")
    ap.add_argument("--frames", required=True, help="CSV of every sampled frame (segment, frame)"); ap.add_argument("--out", required=True)
    ap.add_argument("--n", type=int, default=600); ap.add_argument("--gap-s", type=float, default=1.5); ap.add_argument("--fps", type=float, default=10.0)
    ap.add_argument("--dark-luma", type=float, default=35.0, help="mean luma below this tags a frame dark"); ap.add_argument("--seed", type=int, default=0)
    a = ap.parse_args(); rng = random.Random(a.seed)
    import cv2
    B = read_boxes(a.scores.split(","))
    frames = {(r["segment"], int(r["frame"])) for r in csv.DictReader(open(a.frames))} | set(B)
    by = defaultdict(list)
    for seg, fr in frames:
        if os.path.exists(os.path.join(a.blackbox, seg)):
            bx = B.get((seg, fr), []); by[stratum(bx)].append({"segment": seg, "frame": fr, "t": seg_start_s(seg) + fr / a.fps, "boxes": bx})
    pick = []
    for s, share in STRATA:
        got = spread(by[s], int(round(a.n * share)), a.gap_s, rng)
        for c in got:
            c["stratum"] = s
        pick += got
        print(f"[testset] {s:5s} {len(got):4d} of {len(by[s])} candidates")
    os.makedirs(os.path.join(a.out, "images"), exist_ok=True)
    want = defaultdict(dict)
    for c in pick:
        want[c["segment"]][c["frame"]] = c
    items, k, blurred = [], 0, 0
    for seg in sorted(want):
        cap = cv2.VideoCapture(os.path.join(a.blackbox, seg)); i, need = 0, want[seg]; last = max(need)
        while i <= last:
            if not cap.grab():
                break
            if i in need:
                ok, img = cap.retrieve()
                if ok:
                    c = need[i]; blurred += blur_heads(img, c["boxes"])
                    fn = f"img_{k:04d}.jpg"; cv2.imwrite(os.path.join(a.out, "images", fn), img, [cv2.IMWRITE_JPEG_QUALITY, 95]); k += 1
                    luma = float(cv2.cvtColor(img, cv2.COLOR_BGR2GRAY).mean())
                    items.append({"id": fn, "segment": seg, "frame": i, "t": round(c["t"], 2), "stratum": c["stratum"], "luma": round(luma, 1),
                                  "scene": "dark" if luma < a.dark_luma else "lit", "w": int(img.shape[1]), "h": int(img.shape[0]),
                                  "robot_boxes": [[b["x"], b["y"], b["w"], b["h"], round(b["conf"], 2), b["own_tyre"]] for b in sorted(c["boxes"], key=lambda b: -b["conf"])]})
            i += 1
        cap.release()
    items.sort(key=lambda it: it["t"])
    json.dump({"schema": "fsp.field-testset-items/0.1", "fps": a.fps, "items": items, "heads_pixelated": blurred,
               "note": "robot_boxes are the robot detector's own boxes [x, y, w, h, score, own_tyre], shown as suggestions only"},
              open(os.path.join(a.out, "items.json"), "w"))
    tpl = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "label.html")).read()
    open(os.path.join(a.out, "label.html"), "w").write(tpl.replace("/*ITEMS*/null", json.dumps(items)))
    print(f"[testset] {len(items)} frames written to {a.out}/images, {blurred} heads pixelated; open {a.out}/label.html to label")


if __name__ == "__main__":
    main()
