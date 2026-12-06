#!/usr/bin/env python3
"""Accuracy parity of an exported detector: the PyTorch checkpoint, its ONNX export and its TensorRT FP16 engine scored
by compare.py on the SAME test frames with the shared scorer. An export that is fast but scores lower is caught here,
before anyone builds an engine for the robot. INT8 must pass the same check on real frames before it is used.

    python3 gym/parity.py --run <detector run> --data <coco folder> [--res 640] [--limit 400]

Writes <run>/export/parity.json: mAP50, recall and false alarms per backend, and the difference to PyTorch with a verdict
(within PARITY_TOL mAP50 = pass). Label DGX: the engine is the DGX's; the robot's own engine needs the same check there.
"""
import argparse, json, os, subprocess, sys

HERE = os.path.dirname(os.path.abspath(__file__))
TOL = float(os.environ.get("PARITY_TOL", "0.01"))


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--run", required=True); ap.add_argument("--data", required=True); ap.add_argument("--res", type=int, default=640)
    ap.add_argument("--limit", type=int, default=400); ap.add_argument("--split", default="test")
    a = ap.parse_args()
    run = os.path.abspath(os.path.expanduser(a.run)); ex = os.path.join(run, "export"); cmap = os.path.join(HERE, "classmaps", "ours-7.yaml")
    models = [f"pytorch={run}:{cmap}"]
    for name, f in (("onnx", f"model-{a.res}.onnx"), ("trt_fp16", f"model-{a.res}.fp16.engine")):
        if os.path.exists(os.path.join(ex, f)):
            models.append(f"{name}={os.path.join(ex, f)}:{cmap}")
    if len(models) < 2:
        print("[parity] nothing exported to check"); return
    out = os.path.join(ex, "parity")
    cmd = [sys.executable, os.path.join(HERE, "compare.py"), "--data", a.data, "--split", a.split, "--limit", str(a.limit), "--out", out]
    for m in models:
        cmd += ["--model", m]
    r = subprocess.run(cmd)
    cj = os.path.join(out, "compare.json")
    if r.returncode or not os.path.exists(cj):
        json.dump({"label": "DGX", "error": "compare.py failed; see the log"}, open(os.path.join(ex, "parity.json"), "w")); sys.exit(1)
    c = json.load(open(cj)); rows = {m["name"]: m for m in c.get("models", [])}
    base = ((rows.get("pytorch") or {}).get("common") or {}).get("map50")
    res = {"label": "DGX", "test_set_sha256": c.get("test_set_sha256"), "images": c.get("images"), "input": a.res, "tolerance_map50": TOL, "backends": {}}
    for name, m in rows.items():
        s = m.get("common") or {}
        d = None if base is None or s.get("map50") is None else round(s["map50"] - base, 4)
        res["backends"][name] = {"map50": s.get("map50"), "recall": s.get("recall"), "recall_ci95": s.get("ci95"), "false_alarms_per_image": s.get("false_alarms_per_image"),
                                 "delta_map50_vs_pytorch": d, "verdict": None if name == "pytorch" or d is None else ("pass" if d >= -TOL else "FAIL: the export loses accuracy")}
    json.dump(res, open(os.path.join(ex, "parity.json"), "w"), indent=1)
    print("[parity] " + " · ".join(f"{k} mAP50 {v['map50']} ({v['verdict'] or 'reference'})" for k, v in res["backends"].items()))


if __name__ == "__main__":
    main()
