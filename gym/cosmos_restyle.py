"""Restyle rendered training frames with NVIDIA Cosmos Transfer 2.5 (image to image, edge control), keeping their boxes.

The renders have exact labels but look synthetic; real dusk and night look different (sensor noise, sodium and LED light,
wet grass, haze). Cosmos redraws each frame in a realistic look while the edge map holds every outline in place, so the
COCO boxes still fit. The test is never "does it look real": a detector trained with and without these frames is scored
on the real UGV-001-3 field frames, and only that decides whether restyled frames stay in the recipe.

    # 1. once per machine: is Cosmos installed and does one frame work? (writes ~/fsp-cosmos/probe/)
    python3 gym/cosmos_restyle.py --probe --cosmos ~/cosmos-transfer2.5 --data ~/fsp-data/coco
    # 2. restyle a share of the training frames into a new COCO folder (same images, boxes and splits; train restyled)
    python3 gym/cosmos_restyle.py --cosmos ~/cosmos-transfer2.5 --data ~/fsp-data/coco --out ~/fsp-data/coco-cosmos --share 0.25

Needs the cosmos-transfer2.5 checkout with its checkpoints (its docs/setup.md). NVIDIA lists x86-64 Linux and about 65 GB
of GPU memory for the 2B model; run the probe before relying on it on a DGX Spark (ARM64, 128 GB unified memory).
Nothing leaves the machine.
"""
import argparse
import json
import os
import random
import shutil
import subprocess
import sys
import time

PROMPTS = {   # one per light condition in the renders; worded as camera footage, not art
    "day": "Security camera footage from a small ground robot at knee height, overcast daylight, dry grass and gravel along a perimeter fence, realistic sensor noise and lens softness.",
    "dusk": "Security camera footage from a small ground robot at knee height at dusk in Lisbon, low warm light, long shadows, sodium street lamps starting, dry grass and a chain-link fence, realistic sensor noise.",
    "night": "Night security camera footage from a small ground robot at knee height, dark scene lit by distant sodium and LED lamps, strong sensor noise, motion blur, a chain-link fence and grass, realistic low light.",
}


def tod_of(img):
    """The render's light condition from the COCO image record (fsp_to_coco.py writes it), else day."""
    for k in ("tod", "time_of_day"):
        if img.get(k):
            return str(img[k]).lower()
    ex = img.get("conditions") or img.get("extra") or img.get("meta") or {}
    return str(ex.get("tod", "day")).lower()


def run_one(cosmos, src, dst_dir, prompt, seed, name, timeout_s):
    """Restyle one image; returns the output path or raises."""
    os.makedirs(dst_dir, exist_ok=True)
    spec = {"name": name, "prompt": prompt, "video_path": os.path.abspath(src), "max_frames": 1, "num_video_frames_per_chunk": 1,
            "seed": int(seed), "edge": {}}
    spec_path = os.path.join(dst_dir, name + ".json"); json.dump(spec, open(spec_path, "w"), indent=1)
    out_dir = os.path.join(dst_dir, name)
    t0 = time.time()
    r = subprocess.run([sys.executable, "examples/inference.py", "-i", spec_path, "-o", out_dir], cwd=cosmos, capture_output=True, text=True, timeout=timeout_s)
    if r.returncode != 0:
        raise RuntimeError(f"cosmos failed ({r.returncode}): {r.stderr[-1500:]}")
    outs = [os.path.join(dp, f) for dp, _, fs in os.walk(out_dir) for f in fs if f.lower().endswith((".jpg", ".jpeg", ".png"))]
    if not outs:   # some versions write a one-frame mp4: take its first frame
        vids = [os.path.join(dp, f) for dp, _, fs in os.walk(out_dir) for f in fs if f.lower().endswith(".mp4")]
        if not vids:
            raise RuntimeError(f"cosmos wrote no image or video in {out_dir}")
        png = os.path.join(out_dir, "frame.png")
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", vids[0], "-frames:v", "1", png], check=True); outs = [png]
    return outs[0], time.time() - t0


def resize_like(path, ref):
    """Cosmos may change the resolution; boxes are in the original's pixels, so the output is resized back to it."""
    from PIL import Image
    a, b = Image.open(path), Image.open(ref)
    if a.size != b.size:
        a = a.convert("RGB").resize(b.size, Image.LANCZOS)
    a.convert("RGB").save(path if path.lower().endswith((".jpg", ".jpeg")) else path, quality=92)
    return path


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--cosmos", required=True, help="cosmos-transfer2.5 checkout with checkpoints")
    ap.add_argument("--data", required=True, help="COCO folder with train/ valid/ test/ (from fsp_to_coco.py)")
    ap.add_argument("--out", default=None, help="new COCO folder (default <data>-cosmos)")
    ap.add_argument("--share", type=float, default=0.25, help="share of training images to restyle (the rest stay as rendered)")
    ap.add_argument("--only", default="dusk,night", help="light conditions to restyle (comma list; dusk and night are where the gap is)")
    ap.add_argument("--max", type=int, default=0, help="cap on images restyled (0 = no cap)")
    ap.add_argument("--probe", action="store_true", help="restyle one frame and report time and size; writes nothing else")
    ap.add_argument("--timeout", type=int, default=1800, help="seconds per image before giving up")
    ap.add_argument("--seed", type=int, default=0)
    a = ap.parse_args()
    if not os.path.exists(os.path.join(a.cosmos, "examples", "inference.py")):
        sys.exit(f"[cosmos] no examples/inference.py in {a.cosmos}: clone cosmos-transfer2.5 and follow its docs/setup.md")
    ann = json.load(open(os.path.join(a.data, "train", "_annotations.coco.json")))
    only = set(x.strip() for x in a.only.split(",") if x.strip())
    pool = [im for im in ann["images"] if tod_of(im) in only] or ann["images"]
    rng = random.Random(a.seed)
    if a.probe:
        im = rng.choice(pool); src = os.path.join(a.data, "train", im["file_name"]); d = os.path.expanduser("~/fsp-cosmos/probe")
        out, dt = run_one(a.cosmos, src, d, PROMPTS.get(tod_of(im), PROMPTS["dusk"]), a.seed, "probe", a.timeout)
        resize_like(out, src)
        print(json.dumps({"ok": True, "input": src, "output": out, "seconds": round(dt, 1), "light": tod_of(im)}))
        print(f"[cosmos] one frame took {dt:.0f} s; {len(pool)} candidate frames would take about {dt * len(pool) * a.share / 3600:.1f} h at --share {a.share}")
        return
    out_root = a.out or a.data.rstrip("/") + "-cosmos"
    if os.path.exists(out_root):
        sys.exit(f"[cosmos] {out_root} exists; remove it or pick another --out")
    shutil.copytree(a.data, out_root)   # same splits and boxes; restyled images replace their originals in train/ only
    pick = rng.sample(pool, k=min(len(pool), max(1, int(len(ann["images"]) * a.share))))
    if a.max:
        pick = pick[: a.max]
    done, fail, t0 = [], 0, time.time()
    work = os.path.join(out_root, "_cosmos_work")
    for k, im in enumerate(pick):
        src = os.path.join(a.data, "train", im["file_name"]); dst = os.path.join(out_root, "train", im["file_name"])
        try:
            out, dt = run_one(a.cosmos, src, work, PROMPTS.get(tod_of(im), PROMPTS["dusk"]), a.seed + k, f"im{im['id']}", a.timeout)
            shutil.copyfile(resize_like(out, src), dst); done.append(im["id"])
        except Exception as e:
            fail += 1; print(f"[cosmos] image {im['id']} kept as rendered: {e}", flush=True)
        if (k + 1) % 10 == 0:
            el = time.time() - t0; print(f"[cosmos] {k + 1}/{len(pick)} in {el / 60:.0f} min (about {el / (k + 1) * (len(pick) - k - 1) / 3600:.1f} h left)", flush=True)
    shutil.rmtree(work, ignore_errors=True)
    card = {"kind": "cosmos_restyle", "model": "Cosmos-Transfer2.5 image to image, edge control", "source": os.path.abspath(a.data),
            "restyled_train_ids": done, "failed": fail, "share": a.share, "only": sorted(only), "prompts": PROMPTS, "seed": a.seed,
            "label": "SIM (restyled renders: boxes from the render, look from Cosmos)", "hours": round((time.time() - t0) / 3600, 2)}
    json.dump(card, open(os.path.join(out_root, "cosmos_card.json"), "w"), indent=1)
    print(f"[cosmos] restyled {len(done)} training images ({fail} kept as rendered) -> {out_root}")


if __name__ == "__main__":
    main()
