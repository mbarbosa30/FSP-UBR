"""Synthetic frames for tests and the demo: a gray yard with coloured boxes. No model, no assets.

Colour -> class: red upright person, red wide person_lying, blue vehicle, green animal, magenta anomaly,
yellow fence_damage, cyan robot. `StubDetector` (detectors.py) finds these by colour, so the whole sidecar can run
end to end on a laptop. This is a test fixture, not a perception model and not a measurement of anything.
"""
from __future__ import annotations

import argparse
import shutil
import subprocess
import sys

COLORS = {"person": (220, 40, 40), "vehicle": (40, 60, 220), "animal": (50, 200, 60), "anomaly": (210, 50, 200),
          "fence_damage": (220, 200, 40), "robot": (40, 200, 210)}

# (start_s, end_s, what, night). `person_lying` is a wide red box. Default scenario is 60 s.
DEFAULT_SCENARIO = [
    (10, 20, "person", False),
    (20, 30, "vehicle", False),
    (30, 36, "person_lying", False),
    (36, 50, "person", True),
    (50, 60, "anomaly", False),
]


def render(seq: int, fps: float = 5.0, size=(320, 240), scenario=None, seed: int = 7):
    import numpy as np
    w, h = size
    t = seq / fps
    rng = np.random.default_rng(seed * 100003 + seq)
    img = np.full((h, w, 3), 118, np.uint8)
    img[: h // 3] = (150, 170, 190)                       # sky band
    img = np.clip(img.astype(np.int16) + rng.integers(-6, 7, img.shape), 0, 255).astype(np.uint8)
    night = False
    for (a, b, what, nt) in (scenario or DEFAULT_SCENARIO):
        if a <= t < b:
            night = night or nt
            u = (t - a) / max(1e-6, b - a)
            x = int(20 + u * (w - 100))
            if what == "person_lying":
                bw, bh, color = 70, 26, COLORS["person"]
                y = h - 60
            elif what == "person":
                bw, bh, color = 26, 64, COLORS["person"]
                y = h - 100
            elif what == "vehicle":
                bw, bh, color = 80, 40, COLORS["vehicle"]
                y = h - 80
            else:
                bw, bh, color = 40, 40, COLORS.get(what, COLORS["anomaly"])
                y = h - 90
            img[y:y + bh, x:x + bw] = color
    if night:
        img = (img.astype(np.float32) * 0.35).astype(np.uint8)
    return img


def frames(n: int, fps: float = 5.0, size=(320, 240), scenario=None):
    for i in range(n):
        yield render(i, fps, size, scenario)


def write_video(path: str, seconds: float = 60.0, fps: float = 5.0, size=(320, 240), scenario=None) -> str:
    """Encode the scenario to a video file with ffmpeg (a dependency of the demo only)."""
    if not shutil.which("ffmpeg"):
        raise SystemExit("ffmpeg not found: install it, or run the demo with --source synthetic")
    w, h = size
    cmd = ["ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{w}x{h}", "-r", str(fps), "-i", "-",
           "-an", "-pix_fmt", "yuv420p", "-c:v", "libx264", "-crf", "18", path]
    p = subprocess.Popen(cmd, stdin=subprocess.PIPE)
    for im in frames(int(seconds * fps), fps, size, scenario):
        p.stdin.write(im.tobytes())
    p.stdin.close()
    if p.wait():
        raise SystemExit("ffmpeg failed")
    return path


def main():
    ap = argparse.ArgumentParser(description="write a synthetic demo video")
    ap.add_argument("--out", default="edge-state/demo.mp4")
    ap.add_argument("--seconds", type=float, default=60)
    ap.add_argument("--fps", type=float, default=5)
    a = ap.parse_args()
    import os
    os.makedirs(os.path.dirname(a.out) or ".", exist_ok=True)
    print(write_video(a.out, a.seconds, a.fps))


if __name__ == "__main__":
    sys.exit(main())
