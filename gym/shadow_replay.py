"""Shadow mode on the DGX: our packaged detector over the camera clips a rover uploaded, for rovers with no memory to spare
(UGV-001-3 runs a 4 GB vision model; about 1.5 GB is free). Same log format as the on-robot shadow, so gym/divergence.py
reads either. Black-box segments are named seg-<start ms>-v.mkv and play at 10 fps: frame time = start + index / 10.

  python3 gym/shadow_replay.py <session> [--package /data/shared/field/models/current] [--fps 2]
"""
import argparse, glob, json, os, sys

HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, os.path.join(HERE, ".."))


def main(S, pkg, fps=2.0):
    import cv2
    from edge.detectors import OnnxDetector
    from edge.common import Frame
    card = json.load(open(os.path.join(pkg, "card.json")))
    det = OnnxDetector(os.path.join(pkg, "model.onnx"), decoder=card.get("decoder", "rfdetr"), labels=card["labels"], input_size=card.get("input_size", 512),
                       providers=["CUDAExecutionProvider", "CPUExecutionProvider"], intra_op_threads=4)
    out = os.path.join(S, "fsp", "shadow", "logs"); os.makedirs(out, exist_ok=True); json.dump(card, open(os.path.join(S, "fsp", "shadow", "card.json"), "w"), indent=1)
    done, n = set(), 0
    with open(os.path.join(out, "replay.jsonl.tmp"), "w") as f:
        for v in sorted(glob.glob(os.path.join(S, "clips", "*", "video", "*.mkv")) + glob.glob(os.path.join(S, "video", "*.mkv"))):
            b = os.path.basename(v)
            if b in done:
                continue   # the same black-box minute can sit in two clips
            done.add(b)
            try:
                t0 = int(os.path.splitext(b)[0].split("-")[1]) / 1000.0; rate = 10.0
            except Exception:
                t0, rate = os.path.getmtime(v) - 60, None
            cap = cv2.VideoCapture(v); src_fps = rate or cap.get(cv2.CAP_PROP_FPS) or 10.0; step = max(1, int(round(src_fps / fps))); i = 0
            while True:
                ok, img = cap.read()
                if not ok:
                    break
                if i % step == 0:
                    ok2, jpg = cv2.imencode(".jpg", img)
                    fr = Frame(seq=n, t=t0 + i / src_fps, jpeg=jpg.tobytes())
                    dets = det.detect(fr); n += 1
                    f.write(json.dumps({"seq": fr.seq, "t": round(fr.t, 3), "own": dets, "ref": None, "meta": {"source": b, "frame": i}, "latency_ms": None}) + "\n")
                i += 1
            cap.release()
    os.replace(os.path.join(out, "replay.jsonl.tmp"), os.path.join(out, "replay.jsonl"))
    print(f"[shadow-replay] {n} frames scored from {len(done)} video files -> {out}/replay.jsonl")


if __name__ == "__main__":
    ap = argparse.ArgumentParser(); ap.add_argument("session"); ap.add_argument("--package", default=os.environ.get("DEPLOY_OUT", "/data/shared/field/models") + "/current")
    ap.add_argument("--fps", type=float, default=2.0); a = ap.parse_args(); main(a.session, a.package, a.fps)
