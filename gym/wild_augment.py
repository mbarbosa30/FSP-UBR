"""Wild training frames: add degraded copies of a share of the training images, so the detector learns from frames that
look like a real rover camera in bad conditions, not only clean renders.

    python gym/wild_augment.py <coco dir> [--frac 0.5] [--seed 7]

Each chosen train image gets one copy with one or two of: motion blur (the rover drives and shakes), defocus, a heavily
compressed stream, low light with sensor noise, a low-resolution sensor, an exposure swing, fog, raindrops on the lens,
dusk glare. Strengths are drawn from ranges (all assumed: the clip signature measures the real camera's blur and shake,
and these ranges should cover it). Boxes are unchanged: no geometric warps. Only the train split changes; validation and
test stay clean, so tonight's validation curve and the test score stay comparable with earlier runs, and the weather
condition scores on the test frames measure what the wild copies bought. Writes wild.json beside the splits.
"""
import argparse, io, json, os, sys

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


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("coco"); ap.add_argument("--frac", type=float, default=0.5); ap.add_argument("--seed", type=int, default=7)
    a = ap.parse_args()
    tr = os.path.join(a.coco, "train"); jf = os.path.join(tr, "_annotations.coco.json"); J = json.load(open(jf))
    if any(str(im.get("file_name", "")).startswith("wild_") for im in J["images"]):
        print("[wild] already augmented, skipping"); return
    r = np.random.default_rng(a.seed); seen = {}; uniq = []
    for im in J["images"]:   # one copy per distinct file, not per repeat (repeat-factor sampling lists some files several times)
        if im["file_name"] not in seen:
            seen[im["file_name"]] = im; uniq.append(im)
    pick = [im for im in uniq if r.random() < a.frac]
    by_img = {}
    for an in J["annotations"]:
        by_img.setdefault(an["image_id"], []).append(an)
    nid = max(im["id"] for im in J["images"]) + 1; aid = max((an["id"] for an in J["annotations"]), default=0) + 1; counts = {k: 0 for k in OPS}
    for k_, im in enumerate(pick):
        ops = list(r.choice(OPS, size=int(r.integers(1, 3)), replace=False)); src = Image.open(os.path.join(tr, im["file_name"])).convert("RGB"); out = src
        for op in ops:
            out = FN[op](out, r); counts[op] += 1
        fn = f"wild_{im['id']}_{os.path.basename(im['file_name'])}"; fn = os.path.splitext(fn)[0] + ".jpg"
        out.save(os.path.join(tr, fn), "JPEG", quality=92)
        J["images"].append({**im, "id": nid, "file_name": fn, "wild": ops})
        for an in by_img.get(im["id"], []):
            J["annotations"].append({**an, "id": aid, "image_id": nid}); aid += 1
        nid += 1
        if k_ % 500 == 0:
            print(f"[wild] {k_}/{len(pick)}", flush=True)
    json.dump(J, open(jf, "w"))
    info = {"schema": "fsp.wild-augment/0.1", "label": "SIM", "train_images_before": len(uniq), "wild_copies": len(pick), "frac": a.frac, "seed": a.seed,
            "ops_applied": counts, "ranges": RANGES, "split_changed": "train only (validation and test stay clean)", "assumed": True}
    json.dump(info, open(os.path.join(a.coco, "wild.json"), "w"), indent=1)
    print(f"[wild] {len(pick)} wild copies added to {len(uniq)} train images: {counts}", flush=True)


if __name__ == "__main__":
    sys.exit(main())
