"""The black-box test-set builder and finalizer, end to end on a made-up video (no robot data)."""
import csv, json, os, re, subprocess, sys, tempfile

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))


def test_cats_match_the_training_category_list():
    src = open(os.path.join(HERE, "..", "gym", "fsp_to_coco.py")).read()
    keep = re.search(r"KEEP = (\{[^}]*\})", src).group(1); extra = re.search(r"CATS = list\(KEEP.values\(\)\) \+ (\[[^\]]*\])", src).group(1)
    sys.path.insert(0, HERE); import testset_finalize as F
    assert F.CATS == list(eval(keep).values()) + eval(extra)


def test_build_label_finalize():
    import cv2
    with tempfile.TemporaryDirectory() as d:
        bb = os.path.join(d, "bb"); os.makedirs(bb); seg = "seg-1796489924948-v.mkv"
        vw = cv2.VideoWriter(os.path.join(bb, seg), cv2.VideoWriter_fourcc(*"MJPG"), 10, (672, 376))
        for k in range(120):
            f = np.full((376, 672, 3), 90, np.uint8); f[100:300, 300:360] = 200; vw.write(f)
        vw.release()
        sc = os.path.join(d, "scores.csv"); fr = os.path.join(d, "frames.csv")
        with open(sc, "w", newline="") as f:
            w = csv.writer(f); w.writerow(["segment", "frame", "conf", "x", "y", "w", "h", "own_tyre"])
            for k in range(0, 120, 7):
                w.writerow([seg, k, 0.8 if k < 40 else 0.4 if k < 80 else 0.15, 300, 100, 60, 200, 0]); w.writerow([seg, k, 0.45, 0, 260, 90, 116, 1])
        with open(fr, "w", newline="") as f:
            w = csv.writer(f); w.writerow(["segment", "frame"]); [w.writerow([seg, k]) for k in range(0, 120, 7)] + [w.writerow([seg, 118])]
        out = os.path.join(d, "ts")
        subprocess.run([sys.executable, os.path.join(HERE, "blackbox_testset.py"), "--blackbox", bb, "--scores", sc, "--frames", fr, "--out", out, "--n", "40", "--gap-s", "0.5"], check=True)
        items = json.load(open(os.path.join(out, "items.json")))["items"]
        assert items and all(os.path.exists(os.path.join(out, "images", it["id"])) for it in items)
        html = open(os.path.join(out, "label.html")).read(); assert "/*ITEMS*/null" not in html and items[0]["id"] in html
        img = cv2.imread(os.path.join(out, "images", items[0]["id"])); assert img[100:150, 300:360].std() < 40   # head region pixelated
        L = {it["id"]: {"done": True, "unsure": False, "people": [], "faces": [[0, 0, 10, 10]],
                        "accepted": [k for k, b in enumerate(it["robot_boxes"]) if not b[5]]} for it in items}
        json.dump({"labels": L}, open(os.path.join(d, "labels.json"), "w"))
        co = os.path.join(d, "coco")
        subprocess.run([sys.executable, os.path.join(HERE, "testset_finalize.py"), out, os.path.join(d, "labels.json"), "--out", co, "--cam-h", "0.15"], check=True)
        C = json.load(open(os.path.join(co, "test", "_annotations.coco.json"))); card = json.load(open(os.path.join(co, "dataset_card.json")))
        B = json.load(open(os.path.join(co, "robot_baseline.json")))
        assert card["source"] == "FIELD" and card["permission"]["owner"] is None and len(C["images"]) == len(items)
        assert B["recall"]["score>=0.3"]["all"]["recall"] > B["recall"]["score>=0.5"]["all"]["recall"]
        assert B["false_boxes_per_frame"]["score>=0.3"]["all"] > 0   # the tyre box at 0.45 counts as a false one
