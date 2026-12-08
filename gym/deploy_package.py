"""Builds the package the rovers run in shadow mode: the best detector scored on the shared test set (tonight's or an
earlier one, by test mAP50 on the same test images), exported to ONNX at the robot's input size, with its labels, the
thresholds of its operating points, its score card and a TensorRT build script for the Jetson.

  python3 gym/deploy_package.py --run ~/fsp-runs/<tonight's detector> [--runs ~/fsp-runs] [--size 512] [--out /data/shared/field/models]

Writes <out>/<sha8>/ and points <out>/current at it. The rovers pull <out>/current with `fsp-shadow pull`. Nothing here
touches a robot. The package is a shadow: the robot's own stack keeps every decision; ours only watches and logs.
"""
import argparse, glob, hashlib, json, os, shutil, subprocess, sys, time

HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)


def load(p):
    try:
        return json.load(open(p))
    except Exception:
        return None


def sha256(p):
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for b in iter(lambda: f.read(1 << 20), b""):
            h.update(b)
    return h.hexdigest()


def run_dir_of(eval_path):
    d = os.path.dirname(eval_path)
    return os.path.dirname(d) if os.path.basename(d) in ("fixed-eval",) or os.path.basename(d).startswith("baseline-") else d


def release_gate(run_dir, ev, size):
    """Only package models with fresh scorer-v3 evidence and passing ONNX parity for this exact input size/test set."""
    from detscore import SCORER_VERSION
    scorer = (ev.get("scorer") or {}).get("version")
    if scorer != SCORER_VERSION:
        return False, f"eval scorer v{scorer!r} is not current v{SCORER_VERSION}"
    if ev.get("label") != "SIM" or ev.get("source") == "field":
        return False, "only SIM detector packages may enter the public shadow-package path"
    if ev.get("test_set_fingerprint") != "labels+pixels" or not ev.get("test_set_sha256"):
        return False, "eval lacks a labels+pixels test-set fingerprint"
    parity = load(os.path.join(run_dir, "export", "parity.json"))
    if not parity:
        return False, "export/parity.json is missing"
    if parity.get("schema") != "fsp.parity/0.2" or parity.get("verdict") != "PASS" or parity.get("complete") is not True:
        return False, "parity report is not a complete PASS"
    if parity.get("scorer_version") != SCORER_VERSION or parity.get("test_set_sha256") != ev.get("test_set_sha256"):
        return False, "parity scorer/test-set fingerprint does not match eval.json"
    if parity.get("input") != size:
        return False, f"parity input {parity.get('input')} does not match package input {size}"
    if "onnx" not in (parity.get("required_backends") or []) or (parity.get("backends", {}).get("onnx") or {}).get("verdict") != "pass":
        return False, "the required ONNX backend did not pass"
    return True, parity


def thresholds(ev, budget=5):
    """Per class: the score threshold that keeps false positives at or under `budget` per 1,000 frames, with its recall."""
    out = {}
    for cls, rows in ((ev.get("operating_points") or {}).get("by_class") or {}).items():
        r = (rows or {}).get(str(budget)) if isinstance(rows, dict) else None
        if r and r.get("threshold") is not None:
            out[cls] = {"threshold": round(r["threshold"], 4), "recall": r.get("recall"), "ci95": r.get("ci95"), "n": r.get("n_gt", r.get("n")), "fp_per_1k_frames": budget}
    return out


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--run", required=True); ap.add_argument("--runs", default=os.path.expanduser("~/fsp-runs"))
    ap.add_argument("--size", type=int, default=int(os.environ.get("DEPLOY_SIZE", 512)), help="input size on the robot (a multiple of 32)")
    ap.add_argument("--out", default=os.environ.get("DEPLOY_OUT", "/data/shared/field/models")); a = ap.parse_args()
    import pipeline
    ev = load(os.path.join(a.run, "eval.json"))
    if not ev:
        sys.exit("[deploy] tonight's detector has no eval.json: nothing scored, nothing to ship")
    current_ok, current_gate = release_gate(a.run, ev, a.size)
    if not current_ok:
        sys.exit(f"[deploy] REFUSED: {current_gate}")
    prev = pipeline.previous_best(ev, a.runs, size=a.size)
    pick, pev, why = a.run, ev, "tonight's detector"
    if prev and prev[1].get("map50", 0) > ev.get("map50", 0):
        candidate = run_dir_of(prev[0])
        eligible, _ = release_gate(candidate, prev[1], a.size)
        if eligible:
            pick, pev, why = candidate, prev[1], f"an earlier eligible detector scores higher on the identical test images ({prev[1]['map50']:.3f} against tonight's {ev['map50']:.3f})"
        else:
            print("[deploy] earlier top-scoring candidate lacks current scorer-v3 parity evidence; keeping tonight's validated model")
    ok, parity = release_gate(pick, pev, a.size)
    if not ok:
        sys.exit(f"[deploy] REFUSED: {parity}")
    print(f"[deploy] shipping {os.path.basename(pick)}: {why}")
    exp = os.path.join(pick, "export", f"model-{a.size}.onnx")
    if not os.path.exists(exp):
        r = subprocess.run([sys.executable, os.path.join(HERE, "export_detector.py"), "--run", pick, "--sizes", str(a.size)])
        if not os.path.exists(exp):
            sys.exit(f"[deploy] export to ONNX failed (exit {r.returncode}); no package. Install: pip install 'rfdetr[onnx]' onnx onnxsim onnxruntime")
    sh = sha256(exp)
    try:
        os.makedirs(a.out, exist_ok=True); open(os.path.join(a.out, ".w"), "w").close(); os.remove(os.path.join(a.out, ".w"))
    except OSError:
        a.out = os.path.expanduser("~/fsp-field/models"); os.makedirs(a.out, exist_ok=True)
        print(f"[deploy] cannot write the shared folder: package in {a.out} (point FSP_MODELS_SRC on the rovers there)")
    d = os.path.join(a.out, sh[:8]); os.makedirs(d, exist_ok=True)
    shutil.copy2(exp, os.path.join(d, "model.onnx"))
    labels = pev.get("classes") or ["person", "vehicle", "robot", "clutter", "animal", "anomaly", "fence_damage"]
    labels = list(labels.values()) if isinstance(labels, dict) else labels
    th = thresholds(pev)
    parity_sha = sha256(os.path.join(pick, "export", "parity.json"))
    card = {"schema": "fsp.shadow-package/2", "made": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "model_sha256": sh, "parity_sha256": parity_sha,
            "scorer_version": (pev.get("scorer") or {}).get("version"), "input_size": a.size, "decoder": "rfdetr",
            "labels": labels, "source_run": os.path.basename(pick), "why_this_model": why, "checkpoint_sha256": pev.get("checkpoint_sha256"),
            "test": {"label": "SIM", "test_set_sha256": pev.get("test_set_sha256"), "images": pev.get("images"), "map50": pev.get("map50"), "recall_ci95": pev.get("recall_ci95")},
            "thresholds_at_5_fp_per_1k": th, "role": "shadow: watches the same camera stream, logs what it sees, never publishes or commands",
            "not_measured": ["speed on the Jetson (measured by fsp-shadow on the robot)", "any field accuracy (measured from the pilot's walk-ins)"]}
    json.dump(card, open(os.path.join(d, "card.json"), "w"), indent=1)
    json.dump(labels, open(os.path.join(d, "labels.json"), "w"))
    open(os.path.join(d, "build_engine.sh"), "w").write("""#!/bin/bash
# On the Jetson: build a TensorRT FP16 engine from model.onnx (engines are tied to the device and its TensorRT version).
set -e; cd "$(dirname "$0")"; T=$(command -v trtexec || echo /usr/src/tensorrt/bin/trtexec)
[ -x "$T" ] || { echo "trtexec not found (TensorRT is part of JetPack)"; exit 1; }
"$T" --onnx=model.onnx --saveEngine=model.fp16.engine --fp16 --memPoolSize=workspace:1024 > build_engine.log 2>&1 && echo "engine: $(pwd)/model.fp16.engine" || { tail -20 build_engine.log; exit 1; }
""")
    os.chmod(os.path.join(d, "build_engine.sh"), 0o755)
    with open(os.path.join(d, "MANIFEST.sha256"), "w") as m:
        for f in ("model.onnx", "card.json", "labels.json", "build_engine.sh"):
            m.write(f"{sha256(os.path.join(d, f))}  {f}\n")
    cur = os.path.join(a.out, "current"); tmp = cur + ".tmp"
    if os.path.lexists(tmp):
        os.remove(tmp)
    os.symlink(sh[:8], tmp); os.replace(tmp, cur)
    # deploy.json records the package for the run that was actually shipped (pick), not tonight's run: before, it
    # always landed in a.run even when an earlier, better run was picked, so tonight's run claimed a package it did not ship.
    json.dump({"package": d, "model_sha256": sh, "source_run": os.path.basename(pick), "why": why, "map50": pev.get("map50")}, open(os.path.join(pick, "deploy.json"), "w"), indent=1)
    print(f"[deploy] package {d} (current); test mAP50 {pev.get('map50')} on {pev.get('images')} held-out images; {len(th)} class thresholds")


if __name__ == "__main__":
    main()
