"""Build a shadow package from one explicitly selected, independently evaluated detector run.

Checkpoint selection belongs to training/validation, never repeated peeking at the sealed acceptance test.
This command validates the chosen run's complete test-set parity and packages only that run.
"""
import argparse, hashlib, json, os, shutil, subprocess, sys, time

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


def release_gate(run_dir, ev, size):
    """Require fresh scorer evidence and full-test-set ONNX parity for this exact input size."""
    from detscore import SCORER_VERSION
    scorer = (ev.get("scorer") or {}).get("version")
    if scorer != SCORER_VERSION:
        return False, f"eval scorer v{scorer!r} is not current v{SCORER_VERSION}"
    if ev.get("label") != "SIM" or ev.get("source") == "field":
        return False, "only SIM detector packages may enter the public shadow-package path"
    if ev.get("test_set_fingerprint") != "labels+pixels" or not ev.get("test_set_sha256"):
        return False, "eval lacks a labels+pixels test-set fingerprint"
    if not isinstance(ev.get("images"), int) or ev["images"] <= 0:
        return False, "eval lacks a positive full test image count"
    parity = load(os.path.join(run_dir, "export", "parity.json"))
    if not parity:
        return False, "export/parity.json is missing"
    if parity.get("schema") != "fsp.parity/0.3" or parity.get("verdict") != "PASS" or parity.get("complete") is not True:
        return False, "parity report is not a complete fsp.parity/0.3 PASS"
    if parity.get("full_test_set") is not True:
        return False, "parity did not compare the full test split; sampled parity is diagnostic only"
    if parity.get("images_compared") != parity.get("test_images_total") or parity.get("test_images_total") != ev.get("images"):
        return False, "parity image coverage does not match the complete eval test split"
    if parity.get("scorer_version") != SCORER_VERSION or parity.get("test_set_sha256") != ev.get("test_set_sha256"):
        return False, "parity scorer/test-set fingerprint does not match eval.json"
    if parity.get("input") != size:
        return False, f"parity input {parity.get('input')} does not match package input {size}"
    if "onnx" not in (parity.get("required_backends") or []) or (parity.get("backends", {}).get("onnx") or {}).get("verdict") != "pass":
        return False, "the required ONNX backend did not pass"
    return True, parity


def thresholds(ev, budget=5):
    """Per class: the score threshold that keeps false positives at or under budget per 1,000 frames."""
    out = {}
    for cls, rows in ((ev.get("operating_points") or {}).get("by_class") or {}).items():
        r = (rows or {}).get(str(budget)) if isinstance(rows, dict) else None
        if r and r.get("threshold") is not None:
            out[cls] = {"threshold": round(r["threshold"], 4), "recall": r.get("recall"), "ci95": r.get("ci95"), "n": r.get("n_gt", r.get("n")), "fp_per_1k_frames": budget}
    return out


def find_parent_eval(run_dir):
    """The parent scored on this candidate's test split.

    The parent is the init run. Its re-score on this split is
    fixed-baseline-<that folder> or baseline-<that folder>. The last
    baseline-* by name is not used: a leftover from another model has
    no person recall, and the gate then refuses every package.
    The init run's own eval.json counts only when it is the same test split.
    """
    run_dir = os.path.abspath(run_dir)
    cand = load(os.path.join(run_dir, "eval.json")) or {}
    want = cand.get("test_set_sha256")
    cfg = load(os.path.join(run_dir, "config.json")) or {}
    init = cfg.get("init")
    parent_dir = None
    if isinstance(init, str) and init not in ("", "coco"):
        try:
            import rfdetr_load
            parent_dir = rfdetr_load.run_folder_of(init)
        except Exception:
            parent_dir = None
        if not parent_dir:
            parent_dir = init if os.path.isdir(init) else os.path.dirname(init)
    paths = []
    names = []
    if parent_dir:
        names.append(os.path.basename(os.path.normpath(parent_dir)))
    if isinstance(init, str) and init not in ("", "coco"):
        names.append(os.path.basename(os.path.normpath(init)))
    seen = set()
    for name in names:
        if not name or name in seen:
            continue
        seen.add(name)
        for prefix in ("fixed-baseline-", "baseline-"):
            paths.append(os.path.join(run_dir, prefix + name, "eval.json"))
    if parent_dir:
        paths.append(os.path.join(parent_dir, "eval.json"))
    for path in paths:
        ev = load(path)
        if not ev:
            continue
        got = ev.get("test_set_sha256")
        if want and got and got != want:
            continue
        return ev, path
    return None, None


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--run", required=True, help="the single run selected using validation/development data")
    ap.add_argument("--runs", default=None, help=argparse.SUPPRESS)  # legacy compatibility; never used for test-score selection
    ap.add_argument("--size", type=int, default=int(os.environ.get("DEPLOY_SIZE", 768)), help="input size on the robot (a multiple of 32)")
    ap.add_argument("--out", default=os.environ.get("DEPLOY_OUT", "/data/shared/field/models")); a = ap.parse_args()
    if a.runs:
        print("[deploy] note: --runs is deprecated and ignored; only --run is packaged")
    ev = load(os.path.join(a.run, "eval.json"))
    if not ev:
        sys.exit("[deploy] selected run has no eval.json: nothing scored, nothing to ship")
    from recall_gate import recall_gate
    parent_ev, parent_path = find_parent_eval(a.run)
    gate = recall_gate(ev, parent_ev)
    if parent_path:
        gate["parent"] = os.path.basename(os.path.dirname(parent_path))
    pool = os.environ.get("PERSON_FREE_POOL", "")
    if pool and os.path.isfile(pool):
        try:
            counted = json.load(open(pool))
            gate["person_free_frames"] = int(counted.get("coco_person_free") or 0) + int(counted.get("extra_never_trained") or 0)
            gate["paired"] = False
            gate["pool_note"] = "Manifest only. The parent comparison stays two rates until both checkpoints are scored on these frames."
        except (OSError, ValueError):
            pass
    json.dump(gate, open(os.path.join(a.run, "recall_gate.json"), "w"), indent=1)
    if not gate["pass"]:
        sys.exit("[deploy] REFUSED: person recall at 1 and 5 false positives per 1,000 did not hold against the parent "
                 f"({gate['reason']}). The field package stays on the parent. {gate['budgets']}")
    ok, parity = release_gate(a.run, ev, a.size)
    if not ok:
        sys.exit(f"[deploy] REFUSED: {parity}")
    pick, pev = a.run, ev
    why = "explicitly selected candidate; model selection must use train/validation/development data, not this sealed acceptance score"
    print(f"[deploy] selected {os.path.basename(pick)}: {why}")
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
            "not_measured": ["speed on the Jetson (robot-brain builds and loads the engine; this repo does not measure it)", "any field accuracy (measured from labelled native clips)"]}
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
    json.dump({"package": d, "model_sha256": sh, "source_run": os.path.basename(pick), "why": why, "map50": pev.get("map50")}, open(os.path.join(pick, "deploy.json"), "w"), indent=1)
    print(f"[deploy] package {d} (current); test mAP50 {pev.get('map50')} on {pev.get('images')} held-out images; {len(th)} class thresholds")


if __name__ == "__main__":
    main()
