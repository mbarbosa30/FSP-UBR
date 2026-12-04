import json, os, subprocess, sys
import numpy as np
import pytest
from PIL import Image

GYM = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
import dedup, label_qa


def scene(seed, noise=0, shift=0):
    r = np.random.default_rng(seed)
    base = (r.random((12, 16, 3)) * 255).astype(np.uint8)
    a = np.asarray(Image.fromarray(base).resize((160, 120), Image.BILINEAR)).astype(np.int16)
    a = np.roll(a, shift, axis=1)
    if noise:
        a = a + np.random.default_rng(seed * 7 + noise).integers(-noise, noise + 1, a.shape)
    return Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))


def make_set(root, clips):
    """clips: {clip: [(scene seed, noise, shift), ...]} -> an ingested-style folder with all/."""
    alld = root / "all"; alld.mkdir(parents=True)
    imgs, man = [], []
    for clip, frames in clips.items():
        for k, (sd, nz, sh) in enumerate(frames):
            fn = f"{clip}_{k:06d}.jpg"; scene(sd, nz, sh).save(alld / fn, quality=95)
            imgs.append({"id": len(imgs) + 1, "file_name": fn, "width": 160, "height": 120})
            man.append({"file": fn, "clip": clip, "session": clip, "camera_profile": "ugv-a", "camera": {"cam_h": 0.19, "hbin": "15-20cm"}})
    json.dump({"images": imgs, "annotations": [], "categories": [{"id": 0, "name": "person"}, {"id": 1, "name": "vehicle"}]}, open(alld / "_annotations.coco.json", "w"))
    with open(alld / "_manifest.jsonl", "w") as f:
        for m in man:
            f.write(json.dumps(m) + "\n")
    json.dump({"source": "FIELD", "label": "FIELD", "permission": {"owner": None}}, open(root / "dataset_card.json", "w"))
    return imgs


def test_hashes_near_and_far():
    import tempfile
    d = tempfile.mkdtemp()
    scene(1).save(f"{d}/a.png"); scene(1, noise=4).save(f"{d}/b.png"); scene(2).save(f"{d}/c.png")
    for fn in (dedup.phash, dedup.dhash):
        a, b, c = fn(f"{d}/a.png"), fn(f"{d}/b.png"), fn(f"{d}/c.png")
        assert bin(a ^ b).count("1") <= 6 < bin(a ^ c).count("1")


def test_hamming_pairs_matches_brute_force():
    r = np.random.default_rng(0)
    hs = [int(x) for x in r.integers(0, 2 ** 63, 700, dtype=np.int64)] + [5, 7, 2 ** 40 + 5]
    got = set(dedup.hamming_pairs(hs, 3))
    want = {(i, j) for i in range(len(hs)) for j in range(i + 1, len(hs)) if bin(hs[i] ^ hs[j]).count("1") <= 3}
    assert got == want and (700, 701) in got


def test_clusters_within_and_across_clips_and_split_integrity(tmp_path):
    clips = {"a": [(1, 0, 0), (1, 3, 0), (1, 5, 0), (9, 0, 0)],     # three near-copies inside clip a
             "b": [(1, 2, 0), (11, 0, 0)],                          # b shares a near-copy with a: a and b must share a split
             **{f"c{i}": [(100 + i, 0, 0), (200 + i, 0, 0)] for i in range(8)}}
    make_set(tmp_path, clips)
    labels = {"images": [{"id": 1, "file_name": "all/a_000002.jpg", "width": 160, "height": 120}],
              "annotations": [{"id": 1, "image_id": 1, "category_id": 0, "bbox": [10, 10, 30, 40]}], "categories": [{"id": 0, "name": "person"}, {"id": 1, "name": "vehicle"}]}
    json.dump(labels, open(tmp_path / "labels.json", "w"))
    r = subprocess.run([sys.executable, os.path.join(GYM, "dedup.py"), "--data", str(tmp_path), "--labels", str(tmp_path / "labels.json"), "--split", "60,20,20"], capture_output=True, text=True)
    assert r.returncode == 0, r.stdout + r.stderr
    rep = json.load(open(tmp_path / "_dedup_report.json"))
    big = [c for c in rep["cluster_list"] if c["size"] == 4]
    assert len(big) == 1 and big[0]["across_clips"] and big[0]["clips"] == ["a", "b"]
    assert rep["dropped"] == 3 and "a_000002.jpg" not in rep["dropped_files"]   # the labelled frame is the one kept
    where = {}
    for s in ("train", "valid", "test"):
        for m in (json.loads(l) for l in open(tmp_path / s / "_manifest.jsonl")):
            where.setdefault(m["clip"], set()).add(s)
    assert all(len(v) == 1 for v in where.values())                       # a clip never spans two splits
    assert where["a"] == where["b"]                                       # clips joined by a near-copy share a split
    assert sum(json.load(open(tmp_path / s / "_annotations.coco.json"))["annotations"].__len__() for s in ("train", "valid", "test")) == 1
    assert all(json.load(open(tmp_path / s / "_annotations.coco.json"))["images"] for s in ("train", "valid", "test"))
    assert (tmp_path / "fsp-manifest-split.json").exists()
    card = json.load(open(tmp_path / "dataset_card.json")); assert card["source"] == "FIELD" and card["dedup"]["dropped"] == 3


def test_dedup_refuses_prelabels_as_ground_truth(tmp_path):
    make_set(tmp_path, {"a": [(1, 0, 0)]})
    json.dump({"images": [{"id": 1, "file_name": "a_000000.jpg"}], "annotations": [{"id": 1, "image_id": 1, "category_id": 0, "bbox": [1, 1, 5, 5], "prelabel": True}],
               "categories": [{"id": 0, "name": "person"}]}, open(tmp_path / "l.json", "w"))
    r = subprocess.run([sys.executable, os.path.join(GYM, "dedup.py"), "--data", str(tmp_path), "--labels", str(tmp_path / "l.json"), "--split"], capture_output=True, text=True)
    assert r.returncode != 0 and "prelabel" in (r.stdout + r.stderr)


def test_check_reports_cross_split_leaks(tmp_path):
    for s, seeds in (("train", [1, 2]), ("valid", [3]), ("test", [1, 4])):
        (tmp_path / s).mkdir()
        ims = []
        for k, sd in enumerate(seeds):
            scene(sd, 2).save(tmp_path / s / f"{s}{k}.png"); ims.append({"id": k + 1, "file_name": f"{s}{k}.png", "width": 160, "height": 120})
        json.dump({"images": ims, "annotations": [], "categories": []}, open(tmp_path / s / "_annotations.coco.json", "w"))
    rep = dedup.check(str(tmp_path), 6, "phash")
    assert rep["cross_split_clusters"] == 1 and sorted(rep["leaks"][0]["files"]) == ["test/test0.png", "train/train0.png"]


# ------------------------------------------------------------------ label QA
def coco(anns, n_img=4, cats=("person", "vehicle")):
    return {"images": [{"id": i + 1, "file_name": f"f{i}.jpg", "width": 100, "height": 80} for i in range(n_img)],
            "annotations": [dict(id=k + 1, **a) for k, a in enumerate(anns)], "categories": [{"id": i, "name": c} for i, c in enumerate(cats)]}


def test_label_qa_checks():
    c = coco([{"image_id": 1, "category_id": 0, "bbox": [10, 10, 30, 30]},
              {"image_id": 1, "category_id": 0, "bbox": [11, 10, 30, 30]},        # duplicate of the first (IoU > 0.9)
              {"image_id": 2, "category_id": 1, "bbox": [90, 70, 30, 30]},        # out of bounds
              {"image_id": 2, "category_id": 1, "bbox": [5, 5, 4, 20]},           # tiny
              {"image_id": 3, "category_id": 2, "bbox": [5, 5, 20, 20]},          # class id not in categories
              {"image_id": 3, "category_id": 0, "bbox": [5, 5, 0, 20]},           # degenerate
              {"image_id": 9, "category_id": 0, "bbox": [5, 5, 20, 20]}], n_img=5, cats=("person", "vehicle"))
    r = label_qa.check(c, classes=["person", "vehicle"], min_px=12)
    n = r["counts"]
    assert n["duplicate_box"] == 1 and n["out_of_bounds"] == 1 and n["tiny_box"] == 1 and n["class_not_in_classmap"] == 1
    assert n["degenerate_box"] == 1 and n["annotation_without_image"] == 1
    assert r["empty_frames"] == 2 and r["empty_ratio"] == 0.4 and r["per_class"]["person"] == 3
    rep = {"splits": {"x": r}}
    assert label_qa.verdict(rep) == "FAIL"


def test_label_qa_prelabel_in_ground_truth_fails():
    c = coco([{"image_id": 1, "category_id": 0, "bbox": [10, 10, 30, 30], "prelabel": True}])
    r = label_qa.check(c, classes=["person", "vehicle"])
    assert r["counts"]["prelabel_in_ground_truth"] == 1 and label_qa.verdict({"splits": {"x": r}}) == "FAIL"


def test_label_qa_clean_set_passes_and_agreement():
    a = coco([{"image_id": 1, "category_id": 0, "bbox": [10, 10, 30, 30]}, {"image_id": 2, "category_id": 1, "bbox": [40, 20, 30, 30]},
              {"image_id": 3, "category_id": 0, "bbox": [50, 40, 20, 20]}, {"image_id": 4, "category_id": 0, "bbox": [5, 5, 20, 20]}])
    b = coco([{"image_id": 1, "category_id": 0, "bbox": [12, 11, 30, 30]}, {"image_id": 2, "category_id": 0, "bbox": [40, 20, 30, 30]},   # wrong class
              {"image_id": 4, "category_id": 0, "bbox": [5, 5, 20, 20]}])
    r = label_qa.check(a, classes=["person", "vehicle"])
    assert label_qa.verdict({"splits": {"x": r}}) == "PASS"
    ag = label_qa.agreement(a, b)
    assert ag["frames_compared"] == 4 and ag["matched"] == 2 and ag["only_first"] == 2 and ag["only_second"] == 1
    assert ag["f1"] == round(4 / 7, 4) and ag["per_class"]["vehicle"]["f1"] == 0.0


def test_label_qa_cli_writes_reports(tmp_path):
    (tmp_path / "test").mkdir()
    json.dump(coco([{"image_id": 1, "category_id": 0, "bbox": [10, 10, 30, 30]}]), open(tmp_path / "test" / "_annotations.coco.json", "w"))
    r = subprocess.run([sys.executable, os.path.join(GYM, "label_qa.py"), "--coco", str(tmp_path), "--classmap", ""], capture_output=True, text=True)
    assert (tmp_path / "label_qa.json").exists() and (tmp_path / "label_qa.md").exists()
    assert r.returncode == 1   # images missing on disk: FAIL
    assert json.load(open(tmp_path / "label_qa.json"))["splits"]["test"]["counts"]["image_file_missing"] == 4
