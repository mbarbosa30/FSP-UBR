#!/usr/bin/env python3
"""Gate exported model runtimes against the PyTorch checkpoint on the identical frozen test set.

Default release gate: ONNX must exist, run, share the test-set fingerprint, and remain within
PARITY_TOL mAP50 of PyTorch. TensorRT is evaluated when present but is optional unless requested.
A sampled comparison is useful for diagnostics, but can never qualify a package for release.
"""
import argparse
import json
import os
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
TOL = float(os.environ.get("PARITY_TOL", "0.01"))


def write_json(path, payload):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=".parity-", suffix=".json", dir=os.path.dirname(path))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(payload, f, indent=2)
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)


def fail(path, reason, required, run=None, data=None, res=None):
    report = {"schema": "fsp.parity/0.3", "label": "DGX", "verdict": "FAIL",
              "complete": False, "full_test_set": False, "reason": reason,
              "required_backends": required, "input": res, "backends": {}}
    if run:
        report["run"] = os.path.basename(run)
    if data:
        report["data"] = os.path.basename(data)
    write_json(path, report)
    print(f"[parity] FAIL: {reason}", file=sys.stderr)
    return 2


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--run", required=True)
    ap.add_argument("--data", required=True)
    ap.add_argument("--res", type=int, default=512)
    ap.add_argument("--limit", type=int, default=0, help="diagnostic sample only; sampled runs cannot pass the release gate")
    ap.add_argument("--split", default="test")
    ap.add_argument("--classmap", default=os.path.join(HERE, "classmaps", "ours-7.yaml"), help="class map of the model and the dataset (v6: classmaps/det10.yaml)")
    ap.add_argument("--require-backend", action="append", default=None,
                    choices=["onnx", "trt_fp16"], help="backend that must pass (default: onnx; repeatable)")
    a = ap.parse_args()
    if a.limit < 0:
        ap.error("--limit must be >= 0")
    required = list(dict.fromkeys(a.require_backend or ["onnx"]))
    run = os.path.abspath(os.path.expanduser(a.run))
    data = os.path.abspath(os.path.expanduser(a.data))
    ex = os.path.join(run, "export")
    out = os.path.join(ex, "parity")
    report_path = os.path.join(ex, "parity.json")
    cmap = os.path.abspath(a.classmap)

    try:
        from detscore import test_set_fingerprint, SCORER_VERSION
        expected_sha, fingerprint_kind = test_set_fingerprint(os.path.join(data, a.split))
        with open(os.path.join(data, a.split, "_annotations.coco.json"), encoding="utf-8") as f:
            test_images_total = len(json.load(f).get("images") or [])
    except Exception as e:
        return fail(report_path, f"cannot fingerprint/count {a.split} dataset: {type(e).__name__}: {e}", required, run, data, a.res)
    if test_images_total <= 0:
        return fail(report_path, f"{a.split} split contains no images", required, run, data, a.res)

    if not os.path.isfile(os.path.join(run, "eval.json")):
        return fail(report_path, "run has no eval.json; score the checkpoint before export parity", required, run, data, a.res)
    with open(os.path.join(run, "eval.json"), encoding="utf-8") as f:
        ev = json.load(f)
    ev_scorer = (ev.get("scorer") or {}).get("version")
    if ev_scorer != SCORER_VERSION:
        return fail(report_path, f"eval scorer version {ev_scorer!r} does not match current scorer v{SCORER_VERSION}", required, run, data, a.res)
    if ev.get("test_set_sha256") != expected_sha:
        return fail(report_path, "eval.json and requested dataset do not have the same test-set fingerprint", required, run, data, a.res)

    pytorch_path = f"{run}:{cmap}"
    models = [f"pytorch={pytorch_path}"]
    missing = []
    for name, filename in (("onnx", f"model-{a.res}.onnx"), ("trt_fp16", f"model-{a.res}.fp16.engine")):
        path = os.path.join(ex, filename)
        if os.path.isfile(path) and os.path.getsize(path) > 0:
            models.append(f"{name}={path}:{cmap}")
        elif name in required:
            missing.append(f"{name}: {filename} is missing or empty")
    if missing:
        fail(report_path, "; ".join(missing), required, run, data, a.res)
        return 2

    cmd = [sys.executable, os.path.join(HERE, "compare.py"), "--data", data, "--split", a.split,
           "--limit", str(a.limit), "--resolution", str(a.res), "--out", out]
    for model in models:
        cmd += ["--model", model]
    proc = subprocess.run(cmd, check=False)
    compare_path = os.path.join(out, "compare.json")
    if proc.returncode or not os.path.isfile(compare_path):
        return fail(report_path, f"compare.py failed (exit {proc.returncode}); see {out}", required, run, data, a.res)

    with open(compare_path, encoding="utf-8") as f:
        comparison = json.load(f)
    compare_sha = comparison.get("test_set_sha256")
    if compare_sha != expected_sha:
        return fail(report_path, "compare.py evaluated a different test-set fingerprint", required, run, data, a.res)

    images_compared = comparison.get("images")
    if not isinstance(images_compared, int) or images_compared <= 0:
        return fail(report_path, "compare.py did not report a valid image count", required, run, data, a.res)
    full_test_set = a.limit == 0 and images_compared == test_images_total

    rows = {m.get("name"): m for m in comparison.get("models", [])}
    # A parity score is meaningless if PyTorch and the exported graph saw different
    # input sizes. Fail closed instead of reporting a false model regression.
    mismatched = {}
    for name in ["pytorch"] + required:
        model = rows.get(name) or {}
        size = model.get("input_size") or (model.get("inference") or {}).get("resolution")
        if size != a.res:
            mismatched[name] = size
    if mismatched:
        return fail(report_path, f"backend input resolution mismatch (expected {a.res}): {mismatched}", required, run, data, a.res)
    base = ((rows.get("pytorch") or {}).get("common") or {}).get("map50")
    if base is None:
        return fail(report_path, "PyTorch reference mAP50 is missing; parity cannot be calculated", required, run, data, a.res)

    backends = {}
    for name, model in rows.items():
        score = model.get("common") or {}
        delta = None if score.get("map50") is None else round(score["map50"] - base, 4)
        verdict = "reference" if name == "pytorch" else (
            "pass" if delta is not None and -TOL <= delta <= TOL else "fail"
        )
        backends[name] = {
            "map50": score.get("map50"), "recall": score.get("recall"),
            "recall_ci95": score.get("ci95"),
            "false_alarms_per_image": score.get("false_alarms_per_image"),
            "delta_map50_vs_pytorch": delta, "verdict": verdict
        }

    absent = [name for name in required if name not in backends]
    failing = [name for name in required if name in backends and backends[name]["verdict"] != "pass"]
    cpu_fallback = False
    export_path = os.path.join(run, "export", "export.json")
    if os.path.isfile(export_path):
        try:
            exported = json.load(open(export_path))
            row = ((exported.get("by_input") or {}).get(str(a.res)) or {}).get("onnx") or {}
            providers = row.get("providers") or []
            cpu_fallback = bool(providers) and all(p == "CPUExecutionProvider" for p in providers)
        except (OSError, ValueError):
            cpu_fallback = False
    if cpu_fallback:
        failing = list(failing) + ["onnx-cpu-fallback"]
    backends_pass = not absent and not failing
    complete = backends_pass and full_test_set
    report = {
        "schema": "fsp.parity/0.3", "label": "DGX", "verdict": "PASS" if complete else "FAIL",
        "complete": complete, "full_test_set": full_test_set,
        "required_backends": required, "missing_backends": absent, "failing_backends": failing,
        "test_set_sha256": expected_sha, "test_fingerprint": fingerprint_kind,
        "scorer_version": SCORER_VERSION, "images_compared": images_compared,
        "test_images_total": test_images_total, "limit": a.limit, "test_split": a.split,
        "input": a.res, "tolerance_map50": TOL, "tolerance_two_sided": True, "onnx_cpu_fallback": cpu_fallback, "backends": backends,
        "note": "DGX runtime parity only. This does not establish Jetson compatibility or on-robot latency."
                + (" Full test split compared." if full_test_set else " Diagnostic subset only; not eligible for package release.")
    }
    write_json(report_path, report)
    for name, row in backends.items():
        print(f"[parity] {name}: mAP50 {row['map50']} · Δ {row['delta_map50_vs_pytorch']} · {row['verdict']}")
    print(f"[parity] {report['verdict']} · {images_compared}/{test_images_total} test images · {report_path}")
    return 0 if complete else 2


if __name__ == "__main__":
    raise SystemExit(main())
