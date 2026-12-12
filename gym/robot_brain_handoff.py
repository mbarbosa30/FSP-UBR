"""Pack a signed ONNX handoff for robot-brain. We do not build or load the engine.

robot-brain owns the GPU on the Orin Nano (JetPack 7.2, ROS 2 Jazzy). It builds
the FP16 TensorRT engine from the ONNX and loads it. This script refuses an
engine file and does not mention a sidecar. Nothing here runs on the rover.
"""
import json
import os
import shutil
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

DEVICE = {
    "jetson_model": "Orin Nano 8 GB",
    "jetpack": "7.2",
    "ros_version": "jazzy",
    "detector": "RF-DETR small 640, 10 classes",
    "engine": "FP16 TensorRT, built by robot-brain on the device",
    "incumbent_engine": "models/rfdetr_s640_10class_v5_fp16.plan",
    "owner": "robot-brain",
    "sidecar": False,
}

LETTER = """This directory is for robot-brain. robot-brain builds the FP16 TensorRT engine from the ONNX and loads it. This repository does not run on the rover and does not install a sidecar.

Device: Orin Nano 8 GB, JetPack 7.2, ROS 2 Jazzy. The incumbent engine is models/rfdetr_s640_10class_v5_fp16.plan. The navigation stack and the latency budget are still open. Waypoints, if a later pack has them, are a model robot-brain loads. There are no motor commands in this handoff.
"""


def prepare(pack_dir, out_dir):
    if not os.path.isdir(pack_dir):
        raise SystemExit("pack directory not found")
    engines = []
    for root, dirs, files in os.walk(pack_dir):
        for name in files:
            if name.endswith(".engine") or name.endswith(".plan"):
                engines.append(os.path.join(root, name))
    if engines:
        raise SystemExit("refusing a pack that already contains an engine or a plan: " + engines[0])
    if os.path.exists(out_dir):
        raise SystemExit("refusing to overwrite " + out_dir)
    os.makedirs(out_dir)
    copied = []
    for root, dirs, files in os.walk(pack_dir):
        rel_root = os.path.relpath(root, pack_dir)
        for name in files:
            src = os.path.join(root, name)
            rel = name if rel_root == "." else os.path.join(rel_root, name)
            dest = os.path.join(out_dir, rel)
            os.makedirs(os.path.dirname(dest), exist_ok=True)
            shutil.copy2(src, dest)
            copied.append(rel)
    with open(os.path.join(out_dir, "HANDOFF.txt"), "w") as fh:
        fh.write(LETTER)
    with open(os.path.join(out_dir, "device.json"), "w") as fh:
        json.dump(DEVICE, fh, indent=1, sort_keys=True)
        fh.write("\n")
    onnx = [name for name in copied if name.endswith(".onnx")]
    return {"copied": sorted(copied), "onnx": onnx, "sidecar": False, "engine_built_here": False}


def main():
    import argparse
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--pack", required=True)
    ap.add_argument("--out", required=True)
    args = ap.parse_args()
    print(json.dumps(prepare(args.pack, args.out)))


if __name__ == "__main__":
    main()
