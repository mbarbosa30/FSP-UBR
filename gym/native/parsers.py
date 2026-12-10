"""Tolerant parsers. Every field name here is an ASSUMPTION taken from UBR's description (see docs/native-ingest.md).
A missing or renamed key never raises: the record keeps what it has and the key goes to the unknown-key log."""
from __future__ import annotations

import json
import re
import tarfile

from .classes import class_from, CLASSES
from .common import (BOOT_KEYS, GENERIC_KEYS, MONO_KEYS, WALL_KEYS, KeyLog, ReadStats, finite, iter_jsonl, jpeg_size,
                     sha256_bytes, times_of, pick)

RING_TYPES = ("odom", "imu", "wheels", "battery", "lidar", "power", "sys")
RING_ALIASES = {"odometry": "odom", "wheel": "wheels", "wheel_odom": "wheels", "batt": "battery", "bat": "battery",
                "scan": "lidar", "laserscan": "lidar", "laser": "lidar", "system": "sys", "pwr": "power"}
TYPE_KEYS = ("type", "kind", "stream", "topic", "k")
BOX_CONTAINERS = ("boxes", "detections", "dets", "objects", "boxes_px")
DET_KNOWN = set(GENERIC_KEYS) | {"model_sha256", "frame_size", "self_masked_dropped", "pose", "frame_t", "kind"} | set(BOX_CONTAINERS)
BOX_CLASS_KEYS = ("cls", "class", "class_id", "class_idx", "label", "name", "category", "category_id")
BOX_CONF_KEYS = ("conf", "score", "confidence", "prob")
BOX_KNOWN = set(BOX_CLASS_KEYS) | set(BOX_CONF_KEYS) | {"box", "bbox", "xyxy", "xywh", "x1", "y1", "x2", "y2", "x", "y", "w", "h"}
ALERT_LABEL_KEYS = ("event", "type", "kind", "name")
SHA_RE = re.compile(r"^[a-f0-9]{64}$")


def ring_type(rec: dict):
    k, v = pick(rec, TYPE_KEYS)
    if not isinstance(v, str):
        return None, None
    t = v.strip().lower()
    t = RING_ALIASES.get(t, t)
    return t, k


def parse_ring(path, keylog: KeyLog, stats: ReadStats):
    """Yield dict(boot_id, mono_s, wall, type, line). boot_id is sticky inside a file (a header line may carry it)."""
    cur_boot = None
    for ln, rec in iter_jsonl(path, stats):
        t = times_of(rec)
        if t["boot_id"] is not None:
            cur_boot = t["boot_id"]
        typ, tk = ring_type(rec)
        if typ is None:
            keylog.observe("ring.header_or_untyped", rec, GENERIC_KEYS)
            continue
        if typ not in RING_TYPES:
            keylog.note("ring.type", "unexpected type value: " + typ[:24])
        keylog.observe("ring." + typ, rec, GENERIC_KEYS | set(TYPE_KEYS))
        yield {"boot_id": cur_boot, "mono_s": t["mono_s"], "wall": t["wall"], "type": typ, "line": ln, "mono_key": t["mono_key"], "rec": rec}


def parse_log(path, kind: str, keylog: KeyLog, stats: ReadStats):
    """events / status / runs. Only the time and boot keys are known; every other key is logged."""
    cur_boot = None
    for ln, rec in iter_jsonl(path, stats):
        t = times_of(rec)
        if t["boot_id"] is not None:
            cur_boot = t["boot_id"]
        keylog.observe(kind, rec, GENERIC_KEYS)
        _, lab = pick(rec, ALERT_LABEL_KEYS)
        label = lab[:48] if isinstance(lab, str) else None
        alert = bool((label and "alert" in label.lower()) or rec.get("alert") is True or rec.get("is_alert") is True)
        yield {"boot_id": t["boot_id"] or cur_boot, "mono_s": t["mono_s"], "wall": t["wall"], "line": ln,
               "label": label, "alert": alert, "mono_key": t["mono_key"]}


def _size_of(v):
    if isinstance(v, (list, tuple)) and len(v) >= 2 and finite(v[0]) and finite(v[1]):
        return float(v[0]), float(v[1])
    if isinstance(v, dict):
        w, h = v.get("w", v.get("width")), v.get("h", v.get("height"))
        if finite(w) and finite(h):
            return float(w), float(h)
    if isinstance(v, str):
        m = re.fullmatch(r"\s*(\d+)\s*[xX*,]\s*(\d+)\s*", v)
        if m:
            return float(m[1]), float(m[2])
    return None


def _box_xyxy(b: dict):
    if "xyxy" in b or "box" in b or "bbox" in b:
        v = b.get("xyxy", b.get("box", b.get("bbox")))
        if isinstance(v, (list, tuple)) and len(v) == 4 and all(finite(x) for x in v):
            return [float(x) for x in v]      # ASSUMED x1,y1,x2,y2 in pixels
        return None
    if "xywh" in b:
        v = b["xywh"]
        if isinstance(v, (list, tuple)) and len(v) == 4 and all(finite(x) for x in v):
            return [float(v[0]), float(v[1]), float(v[0]) + float(v[2]), float(v[1]) + float(v[3])]
        return None
    if all(finite(b.get(k)) for k in ("x1", "y1", "x2", "y2")):
        return [float(b[k]) for k in ("x1", "y1", "x2", "y2")]
    if all(finite(b.get(k)) for k in ("x", "y", "w", "h")):
        return [float(b["x"]), float(b["y"]), float(b["x"]) + float(b["w"]), float(b["y"]) + float(b["h"])]
    return None


def parse_boxes(raw, keylog: KeyLog):
    """-> (boxes, problems). A box is dict(cls_idx, cls_name, conf, xyxy). Lists are read as [x1,y1,x2,y2,conf,cls] (ASSUMED)."""
    out, problems = [], {"unknown_class": 0, "bad_box": 0, "inverted_box": 0}
    if not isinstance(raw, list):
        return out, problems
    for b in raw:
        if isinstance(b, (list, tuple)) and len(b) >= 4 and all(finite(x) for x in b[:4]):
            xyxy = [float(x) for x in b[:4]]
            conf = float(b[4]) if len(b) > 4 and finite(b[4]) else None
            ci, cn = class_from(b[5]) if len(b) > 5 else (None, None)
            if len(b) > 6:
                keylog.note("detections.box", "list box longer than 6 items")
        elif isinstance(b, dict):
            keylog.observe("detections.box", b, BOX_KNOWN)
            xyxy = _box_xyxy(b)
            _, cv = pick(b, BOX_CLASS_KEYS)
            ci, cn = class_from(cv)
            _, cf = pick(b, BOX_CONF_KEYS)
            conf = float(cf) if finite(cf) else None
        else:
            problems["bad_box"] += 1
            continue
        if xyxy is None:
            problems["bad_box"] += 1
            continue
        if xyxy[2] < xyxy[0] or xyxy[3] < xyxy[1]:
            problems["inverted_box"] += 1
        if ci is None:
            problems["unknown_class"] += 1
        out.append({"cls_idx": ci, "cls_name": cn, "conf": conf, "xyxy": xyxy})
    return out, problems


def parse_detections(path, keylog: KeyLog, stats: ReadStats):
    """Yield one dict per detections.jsonl line. ts None before NTP sync is normal and stays None."""
    cur_boot = None
    for ln, rec in iter_jsonl(path, stats):
        t = times_of(rec)
        if t["boot_id"] is not None:
            cur_boot = t["boot_id"]
        keylog.observe("detections", rec, DET_KNOWN)
        raw = None
        for k in BOX_CONTAINERS:
            if k in rec:
                raw = rec[k]
                break
        boxes, problems = parse_boxes(raw, keylog)
        ft = rec.get("frame_t")
        sha = rec.get("model_sha256")
        yield {"boot_id": t["boot_id"] or cur_boot, "mono_s": t["mono_s"], "wall": t["wall"], "line": ln,
               "frame_t": float(ft) if finite(ft) else None, "mono_key": t["mono_key"],
               "model_sha256": sha if isinstance(sha, str) and SHA_RE.match(sha) else (sha if isinstance(sha, str) else None),
               "frame_size": _size_of(rec.get("frame_size")), "self_masked_dropped": rec.get("self_masked_dropped"),
               "pose": rec.get("pose"), "boxes": boxes, "has_box_container": raw is not None, "problems": problems}


# ---------------------------------------------------------------- incident bundles
MANIFEST_KNOWN = {"boot_id", "uptime_s_at_trigger", "clock_set", "trigger_epoch", "pre_s", "post_s", "timestamps", "files",
                  "kind", "schema", "synthetic"}
MAX_JSON_BYTES = 8 << 20
MAX_JPEG_BYTES = 16 << 20
JPEG_MAX_W, JPEG_MAX_H = 480, 360
MONO_IN_NAME = re.compile(r"(?<![A-Za-z])(?:mono_?s?|uptime|t)[_-]?(\d+(?:\.\d+)?)", re.I)


def _unsafe(name: str) -> bool:
    return name.startswith("/") or ".." in name.replace("\\", "/").split("/")


def parse_bundle(path, keylog: KeyLog):
    """Read a ubr-rover-incident .tar without extracting anything. -> dict (never raises on content problems)."""
    res = {"ok": False, "problems": [], "manifest": None, "members": [], "jpegs": [], "other_members": [], "synthetic": False}
    try:
        tar = tarfile.open(path, "r:*")
    except (tarfile.TarError, OSError, EOFError) as e:
        res["problems"].append(f"cannot open tar: {type(e).__name__}")
        return res
    with tar:
        try:
            members = [m for m in tar if m.isfile()]
        except (tarfile.TarError, OSError, EOFError) as e:
            res["problems"].append(f"tar listing stopped early: {type(e).__name__}")
            members = []
        seen = set()
        for m in members:
            name = m.name.removeprefix("./")
            if _unsafe(name):
                res["problems"].append("unsafe member name skipped")
                continue
            if name in seen:
                res["problems"].append("duplicate member name: " + name[:60])
            seen.add(name)
            res["members"].append({"name": name, "bytes": m.size})
        by_name = {}
        for m in members:
            by_name.setdefault(m.name.removeprefix("./"), m)
        manifests = sorted((n for n in seen if n.rsplit("/", 1)[-1] == "manifest.json"), key=lambda n: (n.count("/"), n))
        manifest = None
        if not manifests:
            res["problems"].append("no manifest.json")
        else:
            if len(manifests) > 1:
                res["problems"].append(f"{len(manifests)} manifest.json files, using the shallowest")
            m = by_name.get(manifests[0])
            try:
                if m is None or m.size > MAX_JSON_BYTES:
                    raise ValueError("manifest too large or missing")
                manifest = json.loads(tar.extractfile(m).read().decode("utf-8", "replace"))
                if not isinstance(manifest, dict):
                    raise ValueError("manifest is not an object")
            except (ValueError, OSError, tarfile.TarError) as e:
                res["problems"].append("manifest unreadable: " + type(e).__name__)
                manifest = None
        res["manifest_name"] = manifests[0] if manifests else None
        if manifest is not None:
            keylog.observe("bundle.manifest", manifest, MANIFEST_KNOWN)
            ts = manifest.get("timestamps") if isinstance(manifest.get("timestamps"), dict) else {}
            if ts:
                keylog.observe("bundle.manifest.timestamps", ts, MANIFEST_KNOWN)
            def g(k):
                return manifest.get(k, ts.get(k))
            boot, up, cs, ep = g("boot_id"), g("uptime_s_at_trigger"), g("clock_set"), g("trigger_epoch")
            pre, post = g("pre_s"), g("post_s")
            res["synthetic"] = manifest.get("synthetic") is True
            res["manifest"] = {
                "boot_id": str(boot) if boot is not None else None,
                "uptime_s_at_trigger": float(up) if finite(up) else None,
                "clock_set": cs if isinstance(cs, bool) else None,
                "trigger_epoch": float(ep) if finite(ep) else None,
                "pre_s": float(pre) if finite(pre) else 30.0, "post_s": float(post) if finite(post) else 15.0,
                "window_from": "manifest" if finite(pre) and finite(post) else "default pre_s=30 post_s=15",
            }
            listed = manifest.get("files")
            res["manifest_files_listed"] = len(listed) if isinstance(listed, list) else None
            if res["manifest"]["boot_id"] is None or res["manifest"]["uptime_s_at_trigger"] is None:
                res["problems"].append("manifest lacks boot_id or uptime_s_at_trigger")
        for name in sorted(seen):
            low = name.lower()
            m = by_name[name]
            if low.endswith((".jpg", ".jpeg")):
                if m.size > MAX_JPEG_BYTES:
                    res["problems"].append("jpeg too large to read: " + name[:60])
                    continue
                try:
                    data = tar.extractfile(m).read()
                except (OSError, tarfile.TarError, EOFError):
                    res["problems"].append("jpeg unreadable: " + name[:60])
                    continue
                dims = jpeg_size(data)
                mm = MONO_IN_NAME.search(name.rsplit("/", 1)[-1])
                ent = {"name": name, "bytes": len(data), "sha256": sha256_bytes(data), "size": list(dims) if dims else None,
                       "mono_s_from_name": float(mm[1]) if mm else None}
                if dims is None:
                    ent["problem"] = "not a readable JPEG"
                elif dims[0] > JPEG_MAX_W or dims[1] > JPEG_MAX_H:
                    ent["problem"] = f"larger than {JPEG_MAX_W}x{JPEG_MAX_H}"
                res["jpegs"].append(ent)
            elif name != res["manifest_name"]:
                res["other_members"].append({"name": name, "bytes": m.size})
                keylog.note("bundle.member", "member that is not manifest or jpeg: ." + (low.rsplit(".", 1)[-1][:8] if "." in low else "noext"))
    res["ok"] = res["manifest"] is not None
    return res
