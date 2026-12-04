#!/usr/bin/env python3
"""Near-duplicate frames: find them, drop them, and split a dataset by clip/session so no near-copy crosses splits.

    python gym/dedup.py --data ~/fsp-field/rovers --report                       # clusters only, nothing changes
    python gym/dedup.py --data ~/fsp-field/rovers --labels export.coco.json --split 70,15,15
    python gym/dedup.py --check ~/fsp-data-v3-cams-coco                         # near-copies across existing train/valid/test

Hash: pHash (DCT of a 32x32 grey thumbnail, 64 bits) by default, or dHash (--hash dhash); both in numpy, so no extra
package. Two frames are near-duplicates when their Hamming distance is <= --max-dist (default 6 of 64 bits).
Clusters are connected components of that relation, within a clip and across clips.

--split groups frames by session (or clip when there is no session), merges any groups that share a duplicate cluster,
and assigns whole groups to train/valid/test (seeded, balanced by frame count). A frame is never split from its clip,
and a near-copy never lands in another split. One frame per cluster is kept (the labelled one with most boxes, else
the sharpest); the others are listed in the report. Labels come from --labels (a COCO export from CVAT or Label
Studio, matched by file name) and must not be pre-labels.

Writes <out>/train|valid|test/ (images hard-linked when possible, else copied), each with _annotations.coco.json,
_manifest.jsonl and _conditions.json, plus <out>/_dedup_report.json and a signed fsp-manifest-split.json.
"""
import argparse, hashlib, json, os, shutil, sys
from collections import Counter, defaultdict

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)


# ------------------------------------------------------------------ hashes (numpy only)
def _gray(path, size):
    import numpy as np
    from PIL import Image
    return np.asarray(Image.open(path).convert("L").resize(size, Image.LANCZOS), dtype=np.float64)


def _bits_to_int(bits):
    v = 0
    for b in bits.ravel():
        v = (v << 1) | int(bool(b))
    return v


def dhash(path):
    g = _gray(path, (9, 8))
    return _bits_to_int(g[:, 1:] > g[:, :-1])


_DCT = {}


def phash(path):
    import numpy as np
    n = 32
    if n not in _DCT:
        k = np.arange(n)
        m = np.cos(np.pi * (2 * k[None, :] + 1) * k[:, None] / (2 * n)); m[0] /= np.sqrt(2)
        _DCT[n] = m * np.sqrt(2 / n)
    D = _DCT[n]
    c = D @ _gray(path, (n, n)) @ D.T
    low = c[:8, :8].ravel()
    return _bits_to_int(low > np.median(low[1:]))


def sharpness(path):
    import numpy as np
    g = _gray(path, (160, 120))
    lap = g[1:-1, 1:-1] * 4 - g[:-2, 1:-1] - g[2:, 1:-1] - g[1:-1, :-2] - g[1:-1, 2:]
    return float(lap.var())


def hamming_pairs(hashes, max_dist):
    """All index pairs (i, j), i < j, with Hamming distance <= max_dist. Vectorised in blocks."""
    import numpy as np
    h = np.array(hashes, dtype=np.uint64)
    n = len(h)
    table = np.array([bin(i).count("1") for i in range(256)], dtype=np.uint8)
    def popcount(x):
        if hasattr(np, "bitwise_count"):
            return np.bitwise_count(x)
        return table[x.view(np.uint8).reshape(x.shape + (8,))].sum(-1)
    out = []
    for i in range(0, n, 512):
        blk = h[i:i + 512]
        d = popcount(blk[:, None] ^ h[None, :])
        ii, jj = np.nonzero(d <= max_dist)
        for a, b in zip(ii + i, jj):
            if a < b:
                out.append((int(a), int(b)))
    return out


class DSU:
    def __init__(self, n):
        self.p = list(range(n))

    def find(self, x):
        while self.p[x] != x:
            self.p[x] = self.p[self.p[x]]; x = self.p[x]
        return x

    def union(self, a, b):
        a, b = self.find(a), self.find(b)
        if a != b:
            self.p[max(a, b)] = min(a, b)


# ------------------------------------------------------------------ core
def clusters(frames, max_dist=6, method="phash"):
    """frames: [{'file', 'path', 'clip', ...}] -> (cluster id per frame, list of clusters with >1 member)."""
    fn = phash if method == "phash" else dhash
    hs = [fn(f["path"]) for f in frames]
    for f, h in zip(frames, hs):
        f["hash"] = f"{h:016x}"
    d = DSU(len(frames))
    for a, b in hamming_pairs(hs, max_dist):
        d.union(a, b)
    groups = defaultdict(list)
    for i in range(len(frames)):
        groups[d.find(i)].append(i)
    cid = [0] * len(frames); multi = []
    for k, (root, members) in enumerate(sorted(groups.items())):
        for i in members:
            cid[i] = k
        if len(members) > 1:
            clips = sorted({frames[i].get("clip") for i in members})
            multi.append({"cluster": k, "size": len(members), "clips": clips, "across_clips": len(clips) > 1, "files": [frames[i]["file"] for i in members]})
    return cid, multi


def pick_keep(frames, members, n_boxes):
    return max(members, key=lambda i: (n_boxes.get(frames[i]["file"], -1), frames[i].get("sharpness") or 0.0, -i))


def assign_splits(frames, cid, ratios=(0.7, 0.15, 0.15), seed=0):
    """Whole groups (session or clip, merged through shared clusters) -> 'train' | 'valid' | 'test'."""
    keys = [f.get("session") or f.get("clip") or f["file"] for f in frames]
    names = sorted(set(keys)); idx = {k: i for i, k in enumerate(names)}
    d = DSU(len(names)); first = {}
    for i, c in enumerate(cid):
        if c in first:
            d.union(idx[keys[first[c]]], idx[keys[i]])
        else:
            first[c] = i
    comp = defaultdict(list)
    for i, k in enumerate(keys):
        comp[d.find(idx[k])].append(i)
    order = sorted(comp, key=lambda r: hashlib.sha1(f"{seed}|{names[r]}".encode()).hexdigest())
    order.sort(key=lambda r: -len(comp[r]))   # biggest groups first, then a seeded order
    total = len(frames); want = dict(zip(("train", "valid", "test"), ratios)); have = Counter()
    split_of = {}
    for r in order:   # the split furthest below its target takes the next group (ties: train, valid, test)
        s = max(want, key=lambda s: (want[s] * total - have[s], -list(want).index(s)))
        for i in comp[r]:
            split_of[i] = s
        have[s] += len(comp[r])
    groups = {names[r]: sorted({keys[i] for i in comp[r]}) for r in comp}
    return [split_of[i] for i in range(len(frames))], groups


def load_frames(data):
    """Frames of an ingested dataset (<data>/all with _manifest.jsonl) or of any COCO split folder."""
    alld = os.path.join(data, "all") if os.path.isdir(os.path.join(data, "all")) else data
    man = {}
    mp = os.path.join(alld, "_manifest.jsonl")
    if os.path.exists(mp):
        for l in open(mp):
            if l.strip():
                r = json.loads(l); man[r["file"]] = r
    coco = json.load(open(os.path.join(alld, "_annotations.coco.json")))
    frames = []
    for im in coco["images"]:
        r = dict(man.get(im["file_name"], {}))
        r.update({"file": im["file_name"], "path": os.path.join(alld, im["file_name"]), "width": im["width"], "height": im["height"]})
        r.setdefault("clip", r.get("capture") or im["file_name"].rsplit("_", 1)[0])
        frames.append(r)
    return alld, coco, frames


def check(data, max_dist, method):
    """Near-copies across existing splits of a COCO folder (e.g. a synthetic set): a leak report, nothing changes."""
    frames = []
    for s in ("train", "valid", "test"):
        p = os.path.join(data, s, "_annotations.coco.json")
        if os.path.exists(p):
            for im in json.load(open(p))["images"]:
                frames.append({"file": f"{s}/{im['file_name']}", "path": os.path.join(data, s, im["file_name"]), "clip": s, "split": s})
    cid, multi = clusters(frames, max_dist, method)
    leaks = [c for c in multi if len({f.split("/")[0] for f in c["files"]}) > 1]
    rep = {"data": os.path.basename(os.path.abspath(data)), "images": len(frames), "hash": method, "max_dist": max_dist, "clusters": len(multi),
           "cross_split_clusters": len(leaks), "leaks": leaks[:200]}
    return rep


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--data", help="ingested dataset (folder with all/) or a COCO split folder")
    ap.add_argument("--check", help="COCO folder with train/valid/test: report near-copies that cross splits")
    ap.add_argument("--labels", help="COCO export with the human labels (matched by file name)")
    ap.add_argument("--split", nargs="?", const="70,15,15", default=None, help="train,valid,test percentages (default 70,15,15)")
    ap.add_argument("--out", help="where the split folders go (default: --data)")
    ap.add_argument("--hash", default="phash", choices=["phash", "dhash"]); ap.add_argument("--max-dist", type=int, default=6)
    ap.add_argument("--keep-dups", action="store_true", help="keep every near-duplicate (still grouped into one split)")
    ap.add_argument("--seed", type=int, default=0); ap.add_argument("--report", action="store_true", help="write the report only")
    a = ap.parse_args()
    if a.check:
        rep = check(a.check, a.max_dist, a.hash)
        json.dump(rep, open(os.path.join(a.check, "_dedup_check.json"), "w"), indent=1)
        print(f"[dedup] {rep['images']} images, {rep['clusters']} near-duplicate clusters, {rep['cross_split_clusters']} cross a split -> {a.check}/_dedup_check.json")
        return
    if not a.data:
        ap.error("--data or --check is required")
    import field, provenance
    alld, coco, frames = load_frames(a.data)
    label = field.label_of(a.data)
    labels = json.load(open(a.labels)) if a.labels else None
    if labels:
        pre = [x for x in labels.get("annotations", []) if x.get("prelabel") or (x.get("attributes") or {}).get("prelabel")]
        if pre:
            raise SystemExit(f"[dedup] {a.labels} has {len(pre)} boxes tagged prelabel: those are model guesses, not ground truth. Export the reviewed labels instead.")
    cat_names = {c["id"]: c["name"] for c in (labels or coco)["categories"]}
    lab_img = {im["id"]: im["file_name"] for im in (labels or {}).get("images", [])}
    boxes = defaultdict(list)
    for x in (labels or {}).get("annotations", []):
        fn = os.path.basename(lab_img.get(x["image_id"], ""))
        boxes[fn].append(x)
    for f in frames:
        f["sharpness"] = sharpness(f["path"])
    cid, multi = clusters(frames, a.max_dist, a.hash)
    n_boxes = {k: len(v) for k, v in boxes.items()}
    keep = set(range(len(frames)))
    if not a.keep_dups:
        members = defaultdict(list)
        for i, c in enumerate(cid):
            members[c].append(i)
        for c, m in members.items():
            if len(m) > 1:
                k = pick_keep(frames, m, n_boxes)
                keep -= set(m) - {k}
    within = sum(1 for c in multi if not c["across_clips"])
    rep = {"schema": "fsp.dedup/0.1", "label": label, "hash": a.hash, "max_dist": a.max_dist, "frames": len(frames), "kept": len(keep), "dropped": len(frames) - len(keep),
           "clusters": len(multi), "within_clip_clusters": within, "across_clip_clusters": len(multi) - within,
           "dropped_files": sorted(frames[i]["file"] for i in set(range(len(frames))) - keep), "cluster_list": multi}
    out = os.path.abspath(a.out or a.data)
    if a.split and not a.report:
        r = [float(x) for x in a.split.split(",")]; r = tuple(x / sum(r) for x in r)
        splits, groups = assign_splits(frames, cid, r, a.seed)
        rep["split_rule"] = f"whole sessions/clips, merged through shared near-duplicate clusters, seeded ({a.seed}), target {a.split}"
        rep["split_groups"] = {s: sorted({(frames[i].get("session") or frames[i].get("clip")) for i in range(len(frames)) if splits[i] == s}) for s in ("train", "valid", "test")}
        prods = []
        for s in ("train", "valid", "test"):
            sd = os.path.join(out, s); os.makedirs(sd, exist_ok=True)
            imgs, anns, man, conds = [], [], [], {}
            for i in sorted(i for i in keep if splits[i] == s):
                f = frames[i]; dst = os.path.join(sd, f["file"])
                if not os.path.exists(dst):
                    try:
                        os.link(f["path"], dst)
                    except OSError:
                        shutil.copy2(f["path"], dst)
                iid = len(imgs) + 1
                imgs.append({"id": iid, "file_name": f["file"], "width": f["width"], "height": f["height"]})
                for x in boxes.get(f["file"], []):
                    anns.append({**{k: v for k, v in x.items() if k not in ("id", "image_id", "segmentation")}, "id": len(anns) + 1, "image_id": iid})
                m = {k: v for k, v in f.items() if k not in ("path", "sharpness")}
                m["label_state"] = "labelled" if f["file"] in boxes else ("unlabelled" if not labels else "labelled-empty")
                man.append(m)
                cam = f.get("camera") or {}
                conds[f["file"]] = {"profile": f.get("camera_profile") or cam.get("profile") or "unknown", "cam_h": cam.get("cam_h"), "hbin": cam.get("hbin") or "unknown",
                                    "clip": f.get("clip"), "session": f.get("session")}
            cats = [{"id": k, "name": v, "supercategory": "thing"} for k, v in sorted(cat_names.items())]
            json.dump({"images": imgs, "annotations": anns, "categories": cats}, open(os.path.join(sd, "_annotations.coco.json"), "w"))
            json.dump(conds, open(os.path.join(sd, "_conditions.json"), "w"))
            with open(os.path.join(sd, "_manifest.jsonl"), "w") as fh:
                for m in man:
                    fh.write(json.dumps(m) + "\n")
            rep.setdefault("images", {})[s] = len(imgs); rep.setdefault("boxes", {})[s] = len(anns)
            prods += [os.path.join(sd, "_annotations.coco.json"), os.path.join(sd, "_manifest.jsonl")]
        cp = os.path.join(out, "dataset_card.json")
        if os.path.exists(cp):
            card = json.load(open(cp)); card["images"] = {"all": len(frames), **rep["images"]}; card["boxes"] = rep["boxes"]; card["labelled"] = bool(labels)
            card["split_rule"] = rep["split_rule"]; card["dedup"] = {k: rep[k] for k in ("hash", "max_dist", "clusters", "dropped")}
            json.dump(card, open(cp, "w"), indent=1); prods.append(cp)
        json.dump(rep, open(os.path.join(out, "_dedup_report.json"), "w"), indent=1)
        att = provenance.attest(out, "split", prods + [os.path.join(out, "_dedup_report.json")],
                                materials=[os.path.join(alld, "_manifest.jsonl")] + ([a.labels] if a.labels else []), label=label)
        print(f"[dedup] split {rep['images']} images, {rep['boxes']} boxes by session/clip -> {out} ({label}; manifest {att['manifest_sha256'][:12]}{', signed' if att['signed'] else ''})")
    else:
        os.makedirs(out, exist_ok=True)
        json.dump(rep, open(os.path.join(out, "_dedup_report.json"), "w"), indent=1)
    print(f"[dedup] {rep['frames']} frames, {rep['clusters']} near-duplicate clusters ({rep['within_clip_clusters']} within a clip, {rep['across_clip_clusters']} across clips), "
          f"{rep['dropped']} dropped -> {os.path.join(out, '_dedup_report.json')}")


if __name__ == "__main__":
    main()
