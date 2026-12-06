#!/usr/bin/env python3
"""One fixed synthetic validation frame, scored by each epoch's checkpoint, for the hub's "epoch by epoch" filmstrip (SIM only).

train_detector.py calls pick() once (posts samples/<run>/f.jpg, puts samples_key in the run config), then sample() every
SAMPLE_EVERY epochs (default 2; SAMPLES=0 turns it off) and re-posts samples/<run>/index.json in hj.replay/0.1 box format:
{schema, label, frames: [{epoch, key, w, h, gt, pred, false_alarms, checkpoint}]}. The prediction runs in a separate low-priority
CPU process (CUDA hidden) with a time limit, so it never takes GPU memory from training and a failure only skips that sample.
Never used for FIELD data: train_detector.py only calls it for SIM runs, and pick() refuses a FIELD dataset card too.
"""
import glob, io, json, os, subprocess, sys

HERE = os.path.dirname(os.path.abspath(__file__))
CONF, IOU, MIN_PX = 0.35, 0.5, 12   # same defaults as eval_detector.py


def _coco(data):
    return json.load(open(os.path.join(data, "valid", "_annotations.coco.json")))


def pick(data):
    """The validation frame with the most boxes tall enough to count (ties: first file name). -> (file_name, jpeg bytes, w, h)."""
    import field
    from PIL import Image
    if field.label_of(data) != "SIM":
        raise ValueError("epoch samples are SIM only")
    c = _coco(data); n = {}
    for g in c["annotations"]:
        n[g["image_id"]] = n.get(g["image_id"], 0) + (g["bbox"][3] >= MIN_PX)
    im = min(c["images"], key=lambda i: (-n.get(i["id"], 0), i["file_name"]))
    pil = Image.open(os.path.join(data, "valid", im["file_name"])).convert("RGB"); pil.thumbnail((800, 800))
    buf = io.BytesIO(); pil.save(buf, "JPEG", quality=72)
    return im["file_name"], buf.getvalue(), pil.size[0], pil.size[1]


def latest_ckpt(out):
    fs = [f for p in ("*.pth", "*.ckpt") for f in glob.glob(os.path.join(out, p))]
    return max(fs, key=os.path.getmtime) if fs else None


def score(data, file_name, ckpt, size="small"):
    """In the child process: run ckpt on the frame -> {gt, pred, false_alarms} with boxes normalised to the frame (hj.replay/0.1)."""
    import rfdetr_load
    from detscore import score_image
    from PIL import Image
    c = _coco(data); names = {k["id"]: k["name"] for k in c["categories"]}
    im = next(i for i in c["images"] if i["file_name"] == file_name)
    gts = [(g["category_id"], [g["bbox"][0], g["bbox"][1], g["bbox"][0] + g["bbox"][2], g["bbox"][1] + g["bbox"][3]], g["bbox"][3]) for g in c["annotations"] if g["image_id"] == im["id"]]
    predict, _ = rfdetr_load.load(ckpt, size=size, num_classes=len(names), optimize=False, quiet=True)
    d = predict(Image.open(os.path.join(data, "valid", file_name)).convert("RGB"), threshold=0.05)
    raw = [(int(k), [float(v) for v in b], float(s)) for b, k, s in zip(d.xyxy, d.class_id, d.confidence)]
    off = max((0, 1, -1), key=lambda o: sum(score_image(gts, [(k - o, b, s) for k, b, s in raw], CONF, IOU, MIN_PX)["used"]))   # same id-shift fix as eval
    p = [(k - off, b, s) for k, b, s in raw]; r = score_image(gts, p, CONF, IOU, MIN_PX)
    W, H = im["width"], im["height"]; nb = lambda b: [round(b[0] / W, 4), round(b[1] / H, 4), round(b[2] / W, 4), round(b[3] / H, 4)]
    shown = sorted((x for x in p if x[2] >= CONF), key=lambda q: -q[2])
    return {"gt": [[names.get(k, str(k)), *nb(b), None, bool(r["used"][i])] for i, (k, b) in enumerate(r["big"])],
            "pred": [[names.get(k, str(k)), *nb(b), round(s, 3), bool(ok)] for (k, b, s), (_, _, ok, _g) in zip(shown, r["work"])],
            "false_alarms": r["fa"], "checkpoint": os.path.basename(ckpt)}


def sample(data, file_name, ckpt, size="small", timeout=240):
    """From the trainer: score() in a nice'd CPU-only child. -> dict, or None (a skipped sample never stops training)."""
    env = {**os.environ, "CUDA_VISIBLE_DEVICES": "", "PYTHONPATH": HERE + os.pathsep + os.environ.get("PYTHONPATH", "")}
    try:
        p = subprocess.run(["nice", "-n", "15", sys.executable, os.path.join(HERE, "epoch_sample.py"), data, file_name, ckpt, size],
                           capture_output=True, text=True, timeout=timeout, env=env)
        return json.loads(p.stdout.strip().splitlines()[-1]) if p.returncode == 0 else None
    except Exception:
        return None


if __name__ == "__main__":
    sys.path.insert(0, HERE)
    print(json.dumps(score(*sys.argv[1:5])))
