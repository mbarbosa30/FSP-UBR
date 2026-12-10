#!/usr/bin/env python3
"""Pair a trained FSP-7 candidate with its recorded initialization on the v6_coco.py val2017 slice.

Standalone, including a v10 run launched with an older fsp_full.sh (after its final SIM eval and compare finish):
    DET=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["paths"]["detector_out"])' "${FULL_DIR:-$HOME/fsp-full/current}/pipeline.json")
    ~/fsp-gym/bin/python gym/real_photo_benchmark.py --run "$DET" --source ~/fsp-v6/work/coco-val

Reads config.json (init, data, frozen train/valid fingerprints) and the final eval's checkpoint
identity, never its scores. Legacy v10 class offsets come from its checkpoint-bound SIM compare.json;
if unavailable, pass --class-offset only when independently established. Both checkpoints do fresh eager inference on the identical frozen slice.
Writes only <run>/real-coco-val/evidence.json, atomically: status, summary, protocol, support,
overlap check, checkpoint and split hashes, per-model aggregate scores, candidate-minus-parent
deltas. The old real-coco-val/eval.json is neither read nor updated. The pipeline's real_photo
stage links paths.real_photo_out to the evidence directory. Exit 0 = paired, 3 = unavailable/skipped, 2 = invalid/failed. A usable single model retains
its own metrics, never a made-up baseline. No images, filenames, paths, raw exception strings,
replays, predictions, site measurements, or network publication are part of the evidence.
"""
import argparse
from collections import Counter, defaultdict
from dataclasses import dataclass
import fcntl
import hashlib
import io
import json
import math
import os
from pathlib import Path
import re
import sys
import tempfile

import detscore
import field

CLASSES = ("person", "vehicle", "robot", "clutter", "animal", "anomaly", "fence_damage")
# v6_coco exported these seven *fine* COCO categories; the other 73 are not annotated.
MAP = {"person": "person", "car": "vehicle", "truck": "vehicle", "backpack": "clutter",
       "handbag": "clutter", "suitcase": "clutter", "dog": "animal"}
COVERED = tuple(c for c in CLASSES if c in MAP.values())
IOUS = tuple(i / 100 for i in range(50, 96, 5))
FLOOR, CONF, MIN_PX = .05, .35, 12


class Invalid(ValueError):
    """Only fixed, path-free messages from this module may enter evidence."""


class Unavailable(Invalid):
    pass


def require(ok, reason):
    if not ok:
        raise Invalid(reason)


def sha(b):
    return hashlib.sha256(b).hexdigest()


def file_sha(p):
    h = hashlib.sha256()
    with p.open("rb") as f:
        for b in iter(lambda: f.read(1 << 20), b""):
            h.update(b)
    return h.hexdigest()


def encoded(value):
    return json.dumps(value, allow_nan=False, sort_keys=True, separators=(",", ":")).encode()


def read(p):
    with p.open(encoding="utf-8") as f:
        return json.load(f)


def unique(rows, key):
    result = {r[key]: r for r in rows}
    require(len(rows) == len(result), "duplicate COCO or manifest identity")
    return result


def safe_file(d, name):
    require(isinstance(name, str) and name not in ("", ".", "..") and Path(name).name == name,
            "expected a flat split with local files")
    p = d / name
    require(p.is_file() and p.resolve().parent == d.resolve(), "missing or external split file")
    return p


def split(d):
    """Use exactly the two byte streams used by train_detector.dataset_fingerprints."""
    require((d / "_annotations.coco.json").is_file() and (d / "_manifest.jsonl").is_file(),
            "required split annotations or SHA-256 manifest missing")
    ann = safe_file(d, "_annotations.coco.json").read_bytes()
    manifest = safe_file(d, "_manifest.jsonl").read_bytes()
    coco = json.loads(ann)
    rows = unique([json.loads(line) for line in manifest.splitlines() if line.strip()], "file")
    images = unique(coco["images"], "file_name")
    require(images and images.keys() == rows.keys(), "empty split or incomplete per-image provenance")
    fp = sha(hashlib.sha256(ann).digest() + hashlib.sha256(manifest).digest())
    return coco, rows, fp


@dataclass
class Sample:
    file: Path
    sha256: str
    coco_id: int
    size: tuple
    gt: list


def heldout(root):
    if not root.exists():
        raise Unavailable("public val2017 slice not installed")
    d = root / "test"
    require(field.label_of(root) == "REAL-PUBLIC" and not private(root) and not private(d),
            "source is not a non-confidential public-photo dataset")
    card = read(root / "dataset_card.json")
    require(card.get("dataset_id") == "coco2017-val-slice", "not the declared COCO val2017 slice")
    coco, manifest, fp = split(d)
    cats = {k: v["name"] for k, v in unique(coco["categories"], "id").items()}
    require(len(set(cats.values())) == len(cats) and set(MAP) <= set(cats.values()),
            "missing or ambiguous COCO category map")
    by_id = unique(coco["images"], "id")
    samples, ids, hashes = {}, set(), set()
    for k, im in by_id.items():
        fn = im["file_name"]
        row = manifest[fn]
        orig = row.get("coco_image_id")
        require(row.get("source") == "coco2017" and row.get("coco_split") == "val2017" and
                type(orig) is int and orig > 0 and fn == f"{orig:012d}.jpg", "invalid original COCO val2017 identity")
        path = safe_file(d, fn)
        digest = file_sha(path)
        require(digest == row.get("sha256"), "held-out image hash mismatch")
        require(orig not in ids and digest not in hashes, "duplicate held-out image")
        size = (im["width"], im["height"])
        require(all(type(v) is int and v > 0 for v in size), "invalid image dimensions")
        samples[k] = Sample(path, digest, orig, size, [])
        ids.add(orig)
        hashes.add(digest)
    support = Counter()
    for ann in unique(coco["annotations"], "id").values():
        cls = MAP.get(cats.get(ann["category_id"]))
        require(cls is not None and not ann.get("iscrowd") and not ann.get("ignore"),
                "unexpected annotated category, crowd, or ignored region in the prepared slice")
        require(ann.get("image_id") in samples, "annotation references unknown held-out image")
        sample = samples[ann["image_id"]]
        x, y, w, h = ann["bbox"]
        require(all(math.isfinite(v) for v in (x, y, w, h)) and x >= 0 and y >= 0 and
                w > 0 and h > 0 and x + w <= sample.size[0] + 1 and y + h <= sample.size[1] + 1,
                "invalid held-out bounding box")
        sample.gt.append((cls, [x, y, x + w, y + h], h))
        if h >= MIN_PX:
            support[cls] += 1
    counts = card["counts"]["test"]
    require(len(samples) == counts["images"] and len(coco["annotations"]) == counts["boxes"],
            "slice does not match the dataset card counts")
    return list(samples.values()), dict(support), fp


def private(d, cfg=None):
    cfg = cfg or {}
    return (field.confidential(d) or field.label_of(d) == "FIELD" or field.is_field_card(cfg)
            or cfg.get("confidential") or cfg.get("visibility") == "private")


def audit_overlap(cfg, samples):
    """Scope: candidate training/selection data, not a claim about all historical pretraining."""
    root = Path(cfg["data"])
    ids, blobs = {s.coco_id for s in samples}, {s.sha256 for s in samples}
    counts = {}
    for sp in ("train", "valid"):
        d = root / sp
        require(not private(d), "private training data excluded from public benchmark evidence")
        coco, rows, fp = split(d)
        require(fp == ((cfg.get("dataset_fingerprints") or {}).get(sp) or {}).get("sha256"),
                "missing or changed training-time train/valid fingerprint")
        require({c["id"]: c["name"] for c in coco["categories"]} == dict(enumerate(CLASSES)) and
                len(coco["categories"]) == len(CLASSES), "training class IDs do not match FSP-7")
        id_hits = hash_hits = 0
        for fn, row in rows.items():
            digest = file_sha(safe_file(d, fn))
            require(digest == row.get("sha256"), "training image hash differs from frozen manifest")
            hash_hits += digest in blobs
            orig = row.get("coco_image_id")
            if row.get("source") == "coco2017" and orig is None:
                # hf_rehearsal keeps the original COCO filename in session; merge renumbers COCO IDs.
                match = re.fullmatch(r"coco2017[:/](\d+)", str(row.get("session", "")))
                require(match, "COCO rehearsal image lacks its original identity")
                orig = int(match[1])
            if orig is not None:
                require(type(orig) is int and orig > 0, "invalid COCO rehearsal identity")
                id_hits += orig in ids
        counts[sp] = {"images": len(rows), "split_sha256": fp, "id_overlap": id_hits, "sha256_overlap": hash_hits}
    return counts


def checkpoint(role, run, cfg):
    if role == "candidate":
        if not (run / "eval.json").is_file():
            raise Unavailable("final candidate eval.json not yet available")
        ev = read(run / "eval.json")
        require(not private(run, ev), "private candidate evidence excluded")
        name, digest = ev.get("checkpoint"), ev.get("checkpoint_sha256")
        require(isinstance(name, str) and Path(name).name == name and isinstance(digest, str)
                and re.fullmatch("[0-9a-f]{64}", digest), "final eval lacks checkpoint identity")
        # Training normally writes directly in the run folder. Some versions nest its checkpoints.
        matches = [p for p in (run.rglob(name) if not (run / name).is_file() else [run / name])
                   if p.is_file() and run in p.resolve().parents and file_sha(p) == digest]
        require(len(matches) == 1, "final evaluated candidate checkpoint missing, changed, or ambiguous")
        return matches[0], digest, ev
    init = cfg.get("init")
    if not init or init == "coco":
        raise Unavailable("no pinned FSP initialization checkpoint (unrecorded or stock pretraining)")
    p = Path(init)
    require(p.is_absolute(), "initialization was not recorded as an exact absolute file")
    if not p.is_file():
        raise Unavailable("recorded initialization checkpoint not available")
    require(run not in p.resolve().parents, "initialization points inside candidate run")
    import rfdetr_load
    parent_root = Path(rfdetr_load.run_folder_of(str(p)) or p.parent)
    parent_cfg = rfdetr_load.run_config(str(p))
    require(not private(parent_root, parent_cfg) and not (parent_cfg.get("data") and private(parent_cfg["data"])),
            "private parent excluded from public benchmark evidence")
    digest = file_sha(p)
    # Quickstart's BASELINE can be unrelated. Only an eval tied to this exact init run/file
    # corroborates the recorded digest; never use its (synthetic) benchmark metrics.
    before = run / ("baseline-" + parent_root.name) / "eval.json"
    ev = read(before) if before.is_file() else {}
    if ev.get("checkpoint") == p.name:
        require(ev.get("checkpoint_sha256") == digest, "initialization bytes differ from the pre-training baseline")
    else:
        ev = {}
    return p, digest, ev


def frozen_offset(run, cfg, identities, requested):
    # There is no trustworthy "no metadata means offset zero" rule across RF-DETR versions.
    # Only use a prior (non-photo) score's mapping, pinned to the same checkpoint and SIM split.
    sim_sha = ((cfg.get("dataset_fingerprints") or {}).get("test") or {}).get("sha256")
    offsets = []
    sources = set()
    def add(value, source):
        require(type(value) is int and value in (-1, 0, 1), "invalid external prediction-ID offset")
        offsets.append(value)
        sources.add(source)
    if requested is not None:
        add(requested, "explicit")
    for _, _, ev in identities.values():
        if (sim_sha and ev.get("label") == "SIM" and ev.get("split") == "test" and ev.get("test_set_sha256") == sim_sha
                and ev.get("class_offset") is not None):
            add(ev["class_offset"], "SIM eval")
    old = run / "compare" / "compare.json"
    if sim_sha and old.is_file():
        cmp = read(old)
        if cmp.get("label") == "SIM" and cmp.get("split") == "test" and cmp.get("test_set_sha256") == sim_sha:
            selected = {digest for _, digest, _ in identities.values()}
            for model in cmp["models"]:
                if model.get("file_sha256") in selected:
                    require(tuple(model.get("model_classes") or ()) == CLASSES and model.get("arch") == "rfdetr",
                            "SIM comparison identifies a different model class map")
                    add(model["class_offset"], "SIM compare")
    if not offsets:
        raise Unavailable("no verified prediction-ID offset; provide an independently established --class-offset")
    require(len(set(offsets)) == 1, "inconsistent output-ID offsets across paired checkpoints")
    return offsets[0], sorted(sources)


def score(path, digest, samples, size, resolution, offset, load):
    from PIL import Image
    predict, info = load(str(path), size=size, num_classes=len(CLASSES), resolution=resolution, optimize=False, quiet=True)
    mc = getattr(info.get("model"), "model_config", None)
    require(info["resolution"] == resolution and getattr(mc, "resolution", None) == resolution and info["mode"] == "eager",
            "could not verify shared resolution and eager inference mode")
    names = getattr(mc, "class_names", None)
    if names:
        if isinstance(names, dict):
            names = [names.get(i + offset, names.get(str(i + offset))) for i in range(len(CLASSES))]
        require(tuple(names) == CLASSES, "checkpoint declares a different class order")
    if getattr(mc, "num_classes", None) is not None:
        # Some RF-DETR versions include a reserved channel. Never reinterpret a stock COCO head as FSP-7.
        require(mc.num_classes in (len(CLASSES), len(CLASSES) + 1), "checkpoint class head is not FSP-7")
    rows = [defaultdict(list) for _ in IOUS]
    counts, hits, predicted = Counter(), Counter(), Counter()
    for sample in samples:
        blob = sample.file.read_bytes()
        require(sha(blob) == sample.sha256, "held-out pixels changed during inference")
        with Image.open(io.BytesIO(blob)) as img:
            require(img.size == sample.size, "image dimensions differ from annotations")
            detections = predict(img.convert("RGB"), threshold=FLOOR)
        require(len(detections.xyxy) == len(detections.class_id) == len(detections.confidence),
                "detector output arrays have different lengths")
        preds = []
        for raw, box, conf in zip(detections.class_id, detections.xyxy, detections.confidence):
            c, box, conf = int(raw) - offset, list(map(float, box)), float(conf)
            require(raw == int(raw) and 0 <= c < len(CLASSES), "detector emitted an ID outside the frozen FSP-7 map")
            require(len(box) == 4 and all(map(math.isfinite, box)) and box[2] >= box[0] and box[3] >= box[1]
                    and 0 <= conf <= 1, "invalid detection coordinates or confidence")
            if conf >= FLOOR:
                predicted[CLASSES[c]] += 1
                preds.append((CLASSES[c], box, conf))
        for i, iou in enumerate(IOUS):
            r = detscore.score_image(sample.gt, preds, CONF, iou, MIN_PX, COVERED)
            for c, s, ok in r["ap"]:
                rows[i][c].append((s, ok))
            if i == 0:
                for (c, _), hit in zip(r["big"], r["used"]):
                    counts[c] += 1
                    hits[c] += hit
    require(file_sha(path) == digest, "checkpoint changed during evaluation")
    aps = [{c: detscore.ap(row[c], counts[c]) for c in COVERED} for row in rows]
    per_iou = [sum(a.values()) / len(COVERED) for a in aps]
    return {"status": "done", "checkpoint_sha256": digest, "map50": per_iou[0],
            "map50_95": sum(per_iou) / len(IOUS), "ap50": aps[0],
            "recall": {c: hits[c] / counts[c] for c in COVERED},
            "predictions_above_floor": {c: predicted[c] for c in CLASSES}, "images": len(samples)}


def failure(e, phase):
    # Exceptions from libraries/files may contain filenames, URLs, credentials or other input.
    return {"status": "skipped" if isinstance(e, Unavailable) else "failed",
            "reason": str(e) if isinstance(e, Invalid) else f"{phase}: {type(e).__name__}"}


def evaluate(report, run, source, requested_offset=None, load=None):
    if not (run / "config.json").is_file():
        raise Unavailable("training config.json unavailable")
    cfg = read(run / "config.json")
    require(isinstance(cfg, dict) and isinstance(cfg.get("data"), str) and Path(cfg["data"]).is_absolute(),
            "run lacks the recorded absolute training dataset location")
    require(not private(run, cfg) and not private(cfg["data"]), "private run excluded from public benchmark evidence")
    samples, support, fp = heldout(source)
    report.update(images=len(samples), support=support, test_set_sha256=fp, scorable_classes=[c for c in COVERED if c in support])
    require(set(support) == set(COVERED), "slice lacks scorable ground truth for one or more of the four covered classes")
    require(fp != ((cfg.get("dataset_fingerprints") or {}).get("test") or {}).get("sha256"),
            "public photographs were already the run's ordinary test split")
    overlap = report["overlap"] = audit_overlap(cfg, samples)
    require(not any(s["id_overlap"] or s["sha256_overlap"] for s in overlap.values()),
            "COCO identity or encoded-image overlap with candidate train/valid")
    resolution = cfg.get("resolution")
    require(type(resolution) is int and resolution > 0 and cfg.get("size") in {"nano", "small", "medium", "base"},
            "candidate input resolution or architecture is unknown")
    resolution = ((resolution + 31) // 32) * 32  # same rule as rfdetr_load
    identities = {}
    for role in ("parent", "candidate"):
        try:
            identities[role] = checkpoint(role, run, cfg)
        except Exception as e:
            report[role] = failure(e, role + " checkpoint")
    if not identities:
        report["status"] = "failed" if any(report[r]["status"] == "failed" for r in ("parent", "candidate")) else "skipped"
        report["summary"] = "REAL-PUBLIC comparison " + report["status"] + ": neither checkpoint available"
        return
    offset, sources = frozen_offset(run, cfg, identities, requested_offset)
    report["offset_evidence"] = sources
    report["protocol"] = {"classes": CLASSES, "source_to_fsp": MAP, "prediction_id_offset": offset,
                          "input_px": resolution, "mode": "eager", "floor": FLOOR, "working_conf": CONF,
                          "min_gt_height_px": MIN_PX, "ious": IOUS, "scorer_version": detscore.SCORER_VERSION,
                          "scorer_sha256": file_sha(Path(detscore.__file__)), "benchmark_sha256": file_sha(Path(__file__)),
                          "loader_sha256": file_sha(Path(__file__).with_name("rfdetr_load.py")),
                          "metric": "FSP all-point AP, not official COCOeval"}
    report["protocol_sha256"] = sha(encoded(report["protocol"]))
    for role, (p, digest, _) in identities.items():
        try:
            if load is None:
                from rfdetr_load import load
            report[role] = score(p, digest, samples, cfg["size"], resolution, offset, load)
            report[role].update(test_set_sha256=fp, protocol_sha256=report["protocol_sha256"])
            report[role]["checkpoint_binding"] = ("final eval SHA-256" if role == "candidate" else
                ("recorded init file + pre-training baseline SHA-256" if identities[role][2] else
                 "recorded init file; SHA-256 measured now, no pre-training digest"))
        except Exception as e:
            report[role] = failure(e, role + " inference")
    a, b = report["candidate"], report["parent"]
    if a["status"] == b["status"] == "done":
        report["delta"] = {m: a[m] - b[m] for m in ("map50", "map50_95")}
        report["delta"]["ap50"] = {c: a["ap50"][c] - b["ap50"][c] for c in COVERED}
        report["delta"]["recall"] = {c: a["recall"][c] - b["recall"][c] for c in COVERED}
        report["status"] = "done"
        report["summary"] = (f"REAL-PUBLIC COCO val2017: {len(samples)} images, 4/7 classes; FSP mAP50 "
                             f"parent {b['map50']:.4f}, candidate {a['map50']:.4f}, delta {report['delta']['map50']:+.4f}; "
                             f"mAP50:95 {b['map50_95']:.4f} -> {a['map50_95']:.4f}; "
                             f"person AP50 {b['ap50']['person']:.4f} -> {a['ap50']['person']:.4f}.")
    else:
        report["status"] = "failed" if "failed" in (a["status"], b["status"]) else "skipped"
        report["summary"] = "REAL-PUBLIC comparison " + report["status"] + ": " + "; ".join(
            role + ": " + report[role].get("reason", "scored") for role in ("parent", "candidate"))


def atomic(path, value):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
        try:
            f.write(encoded(value) + b"\n")
            f.flush()
            os.fsync(f.fileno())
            f.close()
            os.replace(f.name, path)
        finally:
            if os.path.exists(f.name):
                os.unlink(f.name)


def run_benchmark(run, source, offset=None, load=None):
    run = Path(run).expanduser().resolve(strict=True)
    dest = run / "real-coco-val"
    require(not dest.is_symlink(), "external evidence directory refused")
    dest.mkdir(exist_ok=True)
    path = dest / "evidence.json"
    # Lock the directory itself; atomic replacement changes the inode of the JSON file.
    fd = os.open(dest, os.O_RDONLY)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        report = {"schema": "fsp.real-photo-benchmark/1", "label": "REAL-PUBLIC", "source": "public-real",
                  "scope": "Class-selected, crowd-free COCO val2017 slice, not FIELD. Only the listed person, vehicle, dog and bag categories are annotated; other true FSP objects can appear as false positives. Overlap scope: candidate train/valid, not historical pretraining.",
                  "covered_classes": COVERED, "unsupported_classes": [c for c in CLASSES if c not in COVERED],
                  "status": "running", "candidate": None, "parent": None, "delta": None}
        atomic(path, report)   # an interrupted retry is not yesterday's success
        try:
            evaluate(report, run, Path(source).expanduser().resolve(), offset, load)
        except Exception as e:
            report.update(failure(e, "benchmark inputs"))
            report["summary"] = "REAL-PUBLIC comparison " + report["status"] + ": " + report["reason"]
        atomic(path, report)
        return report
    finally:
        os.close(fd)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--run", required=True, help="candidate training run directory")
    parser.add_argument("--source", default="~/fsp-v6/work/coco-val", help="val-slice root produced by v6_coco.py")
    parser.add_argument("--class-offset", type=int, choices=(-1, 0, 1), help="shared RF-DETR ID offset established outside this benchmark")
    args = parser.parse_args(argv)
    try:
        report = run_benchmark(args.run, args.source, args.class_offset)
    except Exception as e:
        print("REAL-PUBLIC evidence not written:", failure(e, "output")["reason"], file=sys.stderr)
        return 2
    print(report["summary"])
    return {"done": 0, "skipped": 3, "failed": 2}[report["status"]]


if __name__ == "__main__":
    sys.exit(main())
