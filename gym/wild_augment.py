"""Wild training frames: add degraded copies of a share of the training images, so the detector learns from frames that
look like a real rover camera in bad conditions, not only clean renders.

    python gym/wild_augment.py <coco dir> [--frac 0.5] [--seed 7]

Each chosen train image gets one copy with one or two of: motion blur (the rover drives and shakes), defocus, a heavily
compressed stream, low light with sensor noise, a low-resolution sensor, an exposure swing, fog, raindrops on the lens,
dusk glare. Strengths are drawn from ranges (all assumed: the clip signature measures the real camera's blur and shake,
and these ranges should cover it). Boxes are unchanged: no geometric warps. Only the train split changes; validation and
test stay clean, so tonight's validation curve and the test score stay comparable with earlier runs, and the weather
condition scores on the test frames measure what the wild copies bought. Writes wild.json beside the splits.

Provenance: every wild copy gets a _manifest.jsonl row and a _conditions.json entry, copied from its source frame.
The row keeps the source's site/seed/scenario/capture/camera/conditions (so the audit's scene_key() returns the
source scene: a wild copy is train-only, it cannot leak a scene across splits), sets sha256 to the hash of the new
wild JPEG (a wild copy is new pixels, not a hard link: copying the source hash would fail the audit's pixel check),
and records the wild provenance (source file, ops applied). This is the same pattern as repeat_factor() in
fsp_to_coco.py, except the hash is of the new file. A second run is a no-op: if wild copies already exist in the
train COCO, only missing manifest/conditions rows are repaired, never duplicated.
"""
import argparse, hashlib, io, json, math, os, re, sys

import numpy as np
from PIL import Image, ImageFilter

RANGES = {"motion_blur_px": (3, 15), "defocus_sigma": (0.6, 2.2), "jpeg_q": (18, 60), "low_light_gain": (0.22, 0.55), "noise_sd": (3, 12),
          "lines": (300, 540), "exposure": (0.6, 1.5), "fog": (0.15, 0.55), "drops": (6, 28), "glare": (0.25, 0.7)}
OPS = ["motion_blur", "defocus", "jpeg", "low_light", "lines", "exposure", "fog", "rain", "glare"]


def motion_blur(im, r):
    w, _ = im.size; L = max(3, int(round(r.uniform(*RANGES["motion_blur_px"]) * w / 640))); a = np.asarray(im).astype(np.float32)
    ang = r.uniform(0, np.pi); dy, dx = np.sin(ang), np.cos(ang); out = np.zeros_like(a)
    for k in range(L):   # average of shifted copies along a random direction: shake and driving, not only sideways
        t = k - (L - 1) / 2; out += np.roll(a, (int(round(t * dy)), int(round(t * dx))), (0, 1))
    return Image.fromarray(np.clip(out / L, 0, 255).astype(np.uint8))


def defocus(im, r): return im.filter(ImageFilter.GaussianBlur(r.uniform(*RANGES["defocus_sigma"])))


def jpeg(im, r):
    b = io.BytesIO(); im.save(b, "JPEG", quality=int(r.uniform(*RANGES["jpeg_q"]))); b.seek(0); return Image.open(b).convert("RGB")


def low_light(im, r):
    g = r.uniform(*RANGES["low_light_gain"]); a = np.asarray(im).astype(np.float32) * g + r.normal(0, r.uniform(*RANGES["noise_sd"]), (im.size[1], im.size[0], 3))
    return Image.fromarray(np.clip(a / g * 0.75, 0, 255).astype(np.uint8))


def lines(im, r):
    w, h = im.size; n = int(r.uniform(*RANGES["lines"]))
    return im if h <= n else im.resize((max(1, round(w * n / h)), n), Image.BILINEAR).resize((w, h), Image.BILINEAR)


def exposure(im, r):
    a = np.asarray(im).astype(np.float32) * r.uniform(*RANGES["exposure"]); return Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))


def fog(im, r):
    a = np.asarray(im).astype(np.float32); h = a.shape[0]; v = r.uniform(*RANGES["fog"]) * np.linspace(1.0, 0.35, h)[:, None, None]
    return Image.fromarray(np.clip(a * (1 - v) + 205.0 * v, 0, 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(1.0))


def rain(im, r):
    w, h = im.size; bl = im.filter(ImageFilter.GaussianBlur(max(3, w // 90))); yy, xx = np.mgrid[0:h, 0:w]; m = np.zeros((h, w), np.float32)
    for _ in range(int(r.uniform(*RANGES["drops"]))):
        cx, cy, rad = r.uniform(0, w), r.uniform(0, h), r.uniform(w * 0.012, w * 0.05)
        m = np.maximum(m, np.clip(1 - ((xx - cx) ** 2 + (yy - cy) ** 2) / rad ** 2, 0, 1))
    return Image.composite(bl, im, Image.fromarray((np.sqrt(m) * 255).astype(np.uint8)))


def glare(im, r):
    a = np.asarray(im).astype(np.float32); h, w = a.shape[:2]; cx, cy = r.uniform(0, w), r.uniform(0, 0.4 * h)
    yy, xx = np.mgrid[0:h, 0:w]; d = np.sqrt((xx - cx) ** 2 + (yy - cy) ** 2) / max(w, h); g = r.uniform(*RANGES["glare"]) * np.exp(-(d / 0.35) ** 2)[..., None]
    return Image.fromarray(np.clip(a * (1 - 0.6 * g) + np.array([255, 220, 170], np.float32) * g, 0, 255).astype(np.uint8))


FN = {"motion_blur": motion_blur, "defocus": defocus, "jpeg": jpeg, "low_light": low_light, "lines": lines, "exposure": exposure, "fog": fog, "rain": rain, "glare": glare}


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def _read_manifest(path):
    rows = []
    if os.path.exists(path):
        with open(path, encoding="utf-8") as f:
            rows = [json.loads(x) for x in f if x.strip()]
    return rows


def _row_for(manifest, src_fn):
    """Manifest row for a source frame, falling back to the base frame of a repeat-factor copy."""
    if src_fn in manifest:
        return manifest[src_fn]
    base = re.sub(r"__rep\d+(?=\.[^.]+$)", "", src_fn)
    return manifest.get(base)


def _cond_for(conds, src_fn):
    if src_fn in conds:
        return conds[src_fn]
    base = re.sub(r"__rep\d+(?=\.[^.]+$)", "", src_fn)
    return conds.get(base)


def _wild_row(manifest, conds, wild_fn, src_fn, ops, wild_path):
    """Provenance row for one wild copy: the source row (same scene identity), the new file's own hash, wild provenance."""
    row = _row_for(manifest, src_fn)
    new = dict(row) if row else {}
    new["file"] = wild_fn
    new["sha256"] = sha256_file(wild_path)
    new["wild"] = {"source": src_fn, "ops": list(ops)}
    if "conditions" not in new:
        c = _cond_for(conds, src_fn)
        if c is not None:
            new["conditions"] = c
    return new


def _write_manifest_and_conds(tr, manifest_rows, conds):
    with open(os.path.join(tr, "_manifest.jsonl"), "w", encoding="utf-8") as f:
        f.writelines(json.dumps(x) + "\n" for x in manifest_rows)
    with open(os.path.join(tr, "_conditions.json"), "w", encoding="utf-8") as f:
        json.dump(conds, f)


def _repair_provenance(tr, J):
    """Wild copies already in the train COCO (an earlier run, or one that crashed after writing COCO) but missing
    manifest/conditions rows: add only the missing rows, never duplicate one, never re-render."""
    man_path = os.path.join(tr, "_manifest.jsonl")
    rows = _read_manifest(man_path)
    manifest = {(r.get("file") or r.get("file_name")): r for r in rows}
    cond_path = os.path.join(tr, "_conditions.json")
    conds = json.load(open(cond_path)) if os.path.exists(cond_path) else {}
    by_stem = {os.path.splitext(im["file_name"])[0]: im["file_name"] for im in J["images"]
               if not str(im.get("file_name", "")).startswith("wild_")}
    added, fixed = 0, 0
    for im in J["images"]:
        fn = str(im.get("file_name", ""))
        if not fn.startswith("wild_"):
            continue
        src = im.get("wild_source")
        if not src:   # legacy wild copies carry no source pointer: recover it from the file name
            stem = re.sub(r"^wild_\d+_", "", os.path.splitext(fn)[0])
            src = by_stem.get(stem)
        if not src:
            print(f"[wild] WARNING: cannot find the source frame of {fn}; its provenance row was not written")
            continue
        ops = im.get("wild") or []
        path = os.path.join(tr, fn)
        row = manifest.get(fn)
        if row is None and os.path.isfile(path):
            rows.append(_wild_row(manifest, conds, fn, src, ops, path)); manifest[fn] = rows[-1]; added += 1
        elif row is not None and os.path.isfile(path) and row.get("sha256") != sha256_file(path):
            row["sha256"] = sha256_file(path); fixed += 1
        if fn not in conds:
            c = _cond_for(conds, src)
            if c is not None:
                conds[fn] = c
    if added or fixed:
        _write_manifest_and_conds(tr, rows, conds)
    print(f"[wild] already augmented, provenance repaired: {added} manifest rows added, {fixed} hashes fixed")
    return added, fixed


def _field_op_weights(sig_path):
    """Only allowlisted scalar aggregates may leave this reader. Weights are a SIM heuristic, not measurements."""
    w = {op: 1.0 for op in OPS}
    status, sig, file_digest = "not_supplied", {}, None
    if sig_path:
        try:
            with open(sig_path, "rb") as f:
                body = f.read()
            file_digest = hashlib.sha256(body).hexdigest()
            parsed = json.loads(body)
            if isinstance(parsed, dict) and parsed.get("schema") in (None, "fsp.clip-signature/0.1"):
                sig, status = parsed, "read"
            else:
                status = "unsupported"
        except (OSError, ValueError):
            status = "unreadable"

    features = {}
    def aggregate(name, paths, maximum=None):
        for path in paths:
            value = sig
            for key in path.split("."):
                if not isinstance(value, dict) or key not in value:
                    break
                value = value[key]
            else:
                if type(value) in (float, int) and 0 <= value <= (sys.float_info.max if maximum is None else maximum) and math.isfinite(value):
                    features[name] = {"status": "measured", "key": path, "value": value, "applied": False}
                    return value
                features[name] = {"status": "invalid", "key": path, "value": None, "applied": False}
                return None
        features[name] = {"status": "missing", "value": None, "applied": False}
        return None

    # Native 0.1 paths take precedence (including true zero). Unversioned inputs also used the nested aliases.
    legacy = "schema" not in sig
    blur = aggregate("blur_share", ["blur_share"] + (["sharpness.blur_share"] if legacy else []), 1)
    shake = aggregate("pitch_rms_deg", ["shake_rms_deg.pitch"] + (["shake.pitch_rms_deg"] if legacy else []))
    # Neither ground_crush nor ground_level measures the share of dark frames. Do not substitute either.
    dark = aggregate("dark_share", ["brightness.dark_share"], 1)
    if (blur is not None and blur > 0.15) or (shake is not None and shake > 2.0):
        weight = 1.5
        if blur is not None:
            weight += 4 * blur
            features["blur_share"]["applied"] = True
        if shake is not None:
            weight += 0.2 * shake
            features["pitch_rms_deg"]["applied"] = True
        w["motion_blur"] = round(min(4.0, weight), 2)
    if blur is not None and blur > 0.15:
        w["defocus"] = round(min(3.0, 1.2 + blur * 3.0), 2)
    if dark is not None and dark > 0.15:
        features["dark_share"]["applied"] = True
        w["low_light"] = round(min(3.5, 1.2 + dark * 3.5), 2)
        w["exposure"] = round(min(2.5, 1.1 + dark * 2.0), 2)
    return w, {"status": status, "schema": sig.get("schema"), "signature_sha256": file_digest, "features": features}


def strip_wild(coco):
    """Remove wild_* training copies so augmentation can be rebuilt. Validation and test are not opened."""
    tr = os.path.join(coco, "train"); jf = os.path.join(tr, "_annotations.coco.json"); J = json.load(open(jf))
    drop = [im for im in J["images"] if str(im.get("file_name", "")).startswith("wild_")]
    drop_ids = {im["id"] for im in drop}; names = {im["file_name"] for im in drop}
    for im in drop:
        p = os.path.join(tr, im["file_name"])
        if os.path.isfile(p): os.remove(p)
    J["images"] = [im for im in J["images"] if im["id"] not in drop_ids]
    J["annotations"] = [an for an in J["annotations"] if an.get("image_id") not in drop_ids]
    json.dump(J, open(jf, "w"))
    rows = [r for r in _read_manifest(os.path.join(tr, "_manifest.jsonl")) if (r.get("file") or r.get("file_name")) not in names]
    cond_path = os.path.join(tr, "_conditions.json"); conds = json.load(open(cond_path)) if os.path.exists(cond_path) else {}
    for name in names: conds.pop(name, None)
    _write_manifest_and_conds(tr, rows, conds)
    report = os.path.join(coco, "wild.json")
    if os.path.exists(report): os.remove(report)
    print(f"[wild] removed {len(drop)} wild copies; validation and test were not touched", flush=True)
    return len(drop)


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("coco"); ap.add_argument("--frac", type=float, default=0.5); ap.add_argument("--seed", type=int, default=7)
    ap.add_argument("--strip", action="store_true", help="remove wild copies from train so they can be rebuilt; test is untouched")
    ap.add_argument("--field-sig", default="", help="optional clip signature; infer sampling weights from available aggregates")
    ap.add_argument("--flat-weights", action="store_true", help="keep every degradation at weight 1.0; the signature is recorded and not applied")
    a = ap.parse_args(argv)
    if a.strip:
        strip_wild(a.coco); return 0
    tr = os.path.join(a.coco, "train"); jf = os.path.join(tr, "_annotations.coco.json"); J = json.load(open(jf))
    if any(str(im.get("file_name", "")).startswith("wild_") for im in J["images"]):
        _repair_provenance(tr, J); return
    op_weights, summary = _field_op_weights(a.field_sig)
    if a.flat_weights:
        op_weights = {k: 1.0 for k in op_weights}
        summary = {**summary, "flat_weights": True, "note": "ablation: signature recorded, sampling weights forced to 1.0"}
    weighted = any(v != 1.0 for v in op_weights.values())
    probs = None  # numpy's uniform p vector uses a DIFFERENT RNG path from the original unweighted sampler
    if weighted:
        probs = np.array([op_weights[o] for o in OPS], dtype=np.float64); probs /= probs.sum()
    if a.field_sig:
        print(f"[wild] field aggregates: {summary}; sampling weights: {op_weights}", flush=True)
    r = np.random.default_rng(a.seed); seen = {}; uniq = []
    for im in J["images"]:   # one copy per distinct file, not per repeat (repeat-factor sampling lists some files several times)
        if im["file_name"] not in seen:
            seen[im["file_name"]] = im; uniq.append(im)
    # Real-photo and previous wild copies are not sources. Wild runs before the real-photo merge on a fresh build;
    # a reused dataset already contains both, and copying them would change the recipe.
    uniq = [im for im in uniq if not str(im.get("file_name", "")).startswith(("wild_", "real_", "isaac_"))]
    pick = [im for im in uniq if r.random() < a.frac]
    by_img = {}
    for an in J["annotations"]:
        by_img.setdefault(an["image_id"], []).append(an)
    man_path = os.path.join(tr, "_manifest.jsonl")
    rows = _read_manifest(man_path)
    manifest = {(row.get("file") or row.get("file_name")): row for row in rows}
    cond_path = os.path.join(tr, "_conditions.json")
    conds = json.load(open(cond_path)) if os.path.exists(cond_path) else {}
    nid = max(im["id"] for im in J["images"]) + 1; aid = max((an["id"] for an in J["annotations"]), default=0) + 1; counts = {k: 0 for k in OPS}
    for k_, im in enumerate(pick):
        ops = list(r.choice(OPS, size=int(r.integers(1, 3)), replace=False, p=probs)); src = Image.open(os.path.join(tr, im["file_name"])).convert("RGB"); out = src
        for op in ops:
            out = FN[op](out, r); counts[op] += 1
        fn = f"wild_{im['id']}_{os.path.basename(im['file_name'])}"; fn = os.path.splitext(fn)[0] + ".jpg"
        wpath = os.path.join(tr, fn)
        out.save(wpath, "JPEG", quality=92)
        J["images"].append({**im, "id": nid, "file_name": fn, "wild": ops, "wild_source": im["file_name"]})
        for an in by_img.get(im["id"], []):
            J["annotations"].append({**an, "id": aid, "image_id": nid}); aid += 1
        # Provenance for the new frame, same pattern as repeat_factor(): copy the source manifest row and the
        # source conditions entry, but hash the new JPEG (a wild copy is new pixels, not a hard link).
        if fn not in manifest:
            row = _wild_row(manifest, conds, fn, im["file_name"], ops, wpath)
            rows.append(row); manifest[fn] = row
        if fn not in conds:
            c = _cond_for(conds, im["file_name"])
            if c is not None:
                conds[fn] = c
        nid += 1
        if k_ % 500 == 0:
            print(f"[wild] {k_}/{len(pick)}", flush=True)
    json.dump(J, open(jf, "w"))
    _write_manifest_and_conds(tr, rows, conds)
    info = {"schema": "fsp.wild-augment/0.2", "label": "SIM", "train_images_before": len(uniq), "wild_copies": len(pick), "frac": a.frac, "seed": a.seed,
            "ops_applied": counts, "op_weights": op_weights, "field_sig_calibrated": False, "field_sig_applied": weighted, "field_sig_summary": summary,
            "op_weight_sources": {k: "inferred from measured aggregates" if v != 1.0 else "assumed uniform default" for k, v in op_weights.items()},
            "ranges": RANGES, "split_changed": "train only (validation and test stay clean)", "assumed": True,
            "manifest_rows_added": len(pick), "conditions_entries_added": len(pick)}
    json.dump(info, open(os.path.join(a.coco, "wild.json"), "w"), indent=1)
    print(f"[wild] {len(pick)} wild copies added to {len(uniq)} train images: {counts}", flush=True)


if __name__ == "__main__":
    sys.exit(main())
