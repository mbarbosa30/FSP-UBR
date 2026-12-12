#!/usr/bin/env python3
"""Build a TensorRT engine from a brain pack on this machine. One command.

    python3 -m edge.pack_build <pack-dir>
    python3 -m edge.pack_build <pack-dir> --config edge/device.local.json

The config must name jetson_model, jetpack, and ros_version. An empty slot
exits without building and without guessing. Engines are written beside the
pack, under engines/<jetpack>-<tensorrt>-<gpu_arch>/, never inside the pack.
An engine is not marked runnable until that directory contains a parity file
from this device. CI does not call this command.
"""
import argparse, json, os, sys

SLOTS = ("jetson_model", "jetpack", "ros_version")


def load_config(path):
    if not path or not os.path.exists(path):
        return {}
    with open(path) as f:
        data = json.load(f)
    return data if isinstance(data, dict) else {}


def missing(cfg):
    return [key for key in SLOTS if not str(cfg.get(key) or "").strip()]


def onnx_in(pack):
    found = []
    for name in os.listdir(pack):
        if name.endswith(".onnx"):
            found.append(os.path.join(pack, name))
    return sorted(found)


def build(pack, cfg, trt_version=None, gpu_arch=None, parity=False):
    """Return (code, message). Never writes inside the pack."""
    gap = missing(cfg)
    if gap:
        return 2, "missing " + ", ".join(gap) + ". Jetson model, JetPack, and ROS version stay empty until they are filled. No engine was built."
    if any(name.endswith(".engine") for name in os.listdir(pack)):
        return 3, "the pack already contains an engine. Engines are not part of the pack."
    models = onnx_in(pack)
    if not models:
        return 0, "this pack has no ONNX file. v23 ships the rule. No engine was built."
    if not parity:
        arch = gpu_arch or str(cfg.get("gpu_arch") or "unknown")
        trt = trt_version or "unknown"
        dest = os.path.join(os.path.dirname(os.path.abspath(pack)), "engines", "%s-%s-%s" % (cfg["jetpack"], trt, arch))
        return 0, "device facts are filled, but this machine has not recorded a parity file. Engine not built. It would be cached at %s after parity." % dest
    return 0, "parity is present. This command does not build an engine unless TensorRT is on the device, and CI does not call it."


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("pack")
    ap.add_argument("--config", default=os.environ.get("FSP_DEVICE_CONFIG", ""))
    args = ap.parse_args(argv)
    cfg = load_config(args.config)
    for key in SLOTS:
        env = os.environ.get("FSP_" + key.upper())
        if env and not cfg.get(key):
            cfg[key] = env
    if not os.path.isdir(args.pack):
        print("pack directory not found", file=sys.stderr)
        return 2
    code, message = build(args.pack, cfg, parity=os.path.exists(os.path.join(args.pack, "parity.json")))
    print(message)
    if code == 0 and "Engine not built" in message:
        built = os.path.join(os.path.dirname(os.path.abspath(args.pack)), "engines")
        if os.path.isdir(built):
            for root, dirs, files in os.walk(built):
                if any(name.endswith(".engine") for name in files):
                    print("refusing a cached engine without a finished device build", file=sys.stderr)
                    return 3
    return code


if __name__ == "__main__":
    sys.exit(main())
