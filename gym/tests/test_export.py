"""EXPORT: export.json is labelled DGX (never the robot computer), records what failed instead of crashing, and is hashed."""
import json, os, subprocess, sys
GYM = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
STUB = os.path.join(os.path.dirname(os.path.abspath(__file__)), "stub_rfdetr")
import export_detector


def test_timing_percentiles():
    r = export_detector.timing(lambda: None, n=50, warmup=2)
    assert r["n"] == 50 and r["p50_ms"] <= r["p95_ms"]


def test_export_with_stub_writes_labelled_report(tmp_path):
    run = tmp_path / "run"; run.mkdir(); (run / "checkpoint_best_total.pth").write_bytes(b"w")
    (run / "config.json").write_text(json.dumps({"size": "small", "resolution": 640}))
    r = subprocess.run([sys.executable, os.path.join(GYM, "export_detector.py"), "--run", str(run), "--sizes", "512,640", "--n", "5", "--no-trt"],
                       capture_output=True, text=True, env=dict(os.environ, PYTHONPATH=STUB))
    assert r.returncode == 0, r.stdout[-2000:] + r.stderr[-2000:]
    rep = json.load(open(run / "export" / "export.json"))
    assert rep["label"] == "DGX" and rep["latency_label"] == "DGX GPU, not the robot computer"
    assert set(rep["by_input"]) == {"512", "640"}
    assert rep["by_input"]["640"]["onnx"]["file"] == "model-640.onnx" and "latency_error" in rep["by_input"]["640"]["onnx"]   # a stub graph does not load
    assert (run / "export" / "fsp-manifest-export.json").exists()
