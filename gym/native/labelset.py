"""COCO-style labelling skeleton: frames from alert JPEGs and from the blackbox video, 10 classes, no annotations.
Detector output is never copied into the annotations (that would bias the labels); the scorer reads it from detections.jsonl."""
from __future__ import annotations

import os
import tarfile

from . import media
from .classes import CLASSES, coco_categories
from .common import iso_utc, jpeg_size, safe_name, sha256_bytes, sha256_file, write_json, atomic_write, log
import json

VIDEO_FPS_ASSUMED = 10.0


def _read_member(tar_path, name):
    with tarfile.open(tar_path, "r:*") as t:
        for m in t:
            if m.isfile() and m.name.removeprefix("./") == name:
                return t.extractfile(m).read()
    return None


def build(out_dir, input_dir, incidents, file_sha, jobs, clock, boot_rank, synthetic, can_cut, max_frames):
    """-> (coco dict, frames list). Writes labelset/images/*.jpg and labelset/annotations.json + frames.jsonl."""
    img_dir = os.path.join(out_dir, "labelset", "images")
    os.makedirs(img_dir, exist_ok=True)
    frames, by_sha = [], {}

    def add(rec, data):
        sha = sha256_bytes(data)
        dims = jpeg_size(data)
        rec["image_sha256"] = sha
        rec["width"], rec["height"] = (dims if dims else (None, None))
        if sha in by_sha:
            rec["duplicate_of"] = by_sha[sha]
            rec["file_name"] = None
        else:
            by_sha[sha] = rec["source_member"] or rec["source_file"]
            atomic_write_bytes(os.path.join(img_dir, rec["file_name"]), data)
        frames.append(rec)

    for inc in incidents:
        if not inc["ok"]:
            continue
        m = inc["manifest"] or {}
        for j in inc["jpegs"]:
            if j.get("problem") == "not a readable JPEG":
                continue
            data = _read_member(os.path.join(input_dir, inc["path"]), j["name"])
            if data is None or sha256_bytes(data) != j["sha256"]:
                continue
            mono, basis = j.get("mono_s_from_name"), "alert jpeg file name"
            if mono is None:
                mono, basis = m.get("uptime_s_at_trigger"), "APPROXIMATE: bundle trigger uptime_s_at_trigger"
            rec = {"source_kind": "alert_jpeg", "source_file": inc["path"], "source_sha256": file_sha.get(inc["path"]),
                   "source_member": j["name"], "source_member_sha256": j["sha256"], "boot_id": m.get("boot_id"),
                   "mono_s": mono, "mono_basis": basis, "reasons": ["incident"],
                   "oversize_vs_480x360": bool(j.get("problem")), "file_name": f"inc-{safe_name(str(m.get('boot_id')), 12)}-{j['sha256'][:12]}.jpg"}
            rec["wall_utc"] = iso_utc(clock.wall(rec["boot_id"], mono)) if basis == "alert jpeg file name" else None
            add(rec, data)

    n_video = 0
    if can_cut:
        tmp = os.path.join(out_dir, "work")
        os.makedirs(tmp, exist_ok=True)
        for jb in jobs:
            if n_video >= max_frames:
                break
            name = f"vid-{safe_name(str(jb['boot_id']), 12)}-{jb['mono_s']:010.2f}.jpg"
            dst = os.path.join(tmp, name)
            ok, why = media.extract_frame(os.path.join(input_dir, jb["video"]), jb["offset_s"], dst)
            if not ok or not os.path.exists(dst):
                log.warning("frame extraction failed at %s %.2f: %s", jb["boot_id"], jb["mono_s"], why)
                continue
            data = open(dst, "rb").read()
            os.unlink(dst)
            n_video += 1
            rec = {"source_kind": "video_frame", "source_file": jb["video"], "source_sha256": jb["video_sha256"], "source_member": None,
                   "source_member_sha256": None, "boot_id": jb["boot_id"], "mono_s": jb["mono_s"], "mono_basis": "video anchor: " + str(jb["anchor_basis"]),
                   "anchor_confidence": jb["anchor_confidence"], "video_offset_s": jb["offset_s"],
                   "video_frame_index": int(round(jb["offset_s"] * VIDEO_FPS_ASSUMED)), "video_frame_index_assumes_fps": VIDEO_FPS_ASSUMED,
                   "reasons": jb["reasons"] + (["peak_confidence"] if jb["is_peak"] else []), "window": jb["window"],
                   "wall_utc": iso_utc(clock.wall(jb["boot_id"], jb["mono_s"])), "file_name": name}
            add(rec, data)
        try:
            os.rmdir(tmp)
        except OSError:
            pass

    frames.sort(key=lambda f: (boot_rank.get(f["boot_id"], 10**6), f["mono_s"] if f["mono_s"] is not None else 1e18, f["source_kind"]))
    images, kept = [], []
    for f in frames:
        f["image_id"] = None
        if f["file_name"] is None:
            kept.append(f)
            continue
        iid = len(images) + 1
        f["image_id"] = iid
        images.append({"id": iid, "file_name": f["file_name"], "width": f["width"], "height": f["height"],
                       "fsp": {"boot_id": f["boot_id"], "mono_s": f["mono_s"], "mono_basis": f["mono_basis"], "source_kind": f["source_kind"],
                               "source_file": f["source_file"], "image_sha256": f["image_sha256"], "reviewed": False}})
        kept.append(f)
    coco = {"info": {"description": "S01 native rover export: UNLABELLED skeleton for offline labelling",
                     "classes_order_assumed": CLASSES, "synthetic_fixture": bool(synthetic),
                     "note": "annotations is empty on purpose. Set images[].fsp.reviewed=true on every frame a human has fully reviewed, "
                             "including frames with no objects, or the scorer will not count the frame."},
            "licenses": [], "categories": coco_categories(), "images": images, "annotations": []}
    write_json(os.path.join(out_dir, "labelset", "annotations.json"), coco)
    atomic_write(os.path.join(out_dir, "labelset", "frames.jsonl"), "".join(json.dumps(f, default=str) + "\n" for f in kept))
    atomic_write(os.path.join(out_dir, "labelset", "README.txt"),
                 "Frames for offline labelling. Private: do not copy off the DGX.\n"
                 "Classes in order (category id = position + 1): " + ", ".join(CLASSES) + "\n"
                 "annotations.json is a COCO skeleton with no boxes. Boxes are [x, y, width, height] in the pixels of the image file.\n"
                 "Mark fully reviewed frames, empty ones too, with images[].fsp.reviewed = true.\n"
                 "Do not use the detector boxes as labels without review.\n"
                 "frames.jsonl has the provenance of every frame (source file, sha256, boot_id, mono_s).\n")
    return coco, kept


def atomic_write_bytes(path, data: bytes):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "wb") as f:
        f.write(data)
    os.replace(tmp, path)
