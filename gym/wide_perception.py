"""Command and file contracts for the wide offline SIM perception stages."""
import json
from pathlib import Path

from run_lineage import file_hash
from wide_data import CLASSES


def stages(root, out, data, python, workers, initial=None):
    if not initial or not initial.is_file():
        raise ValueError("a trusted local RF-DETR small checkpoint is required")
    vision = out/"vision"
    audio = out/"audio"
    py = [python, "-B", "-u"]
    def script(name):
        return py+[str(root/"gym"/(name+".py"))]
    return [
        ("dataset", script("dataset_audit")+["--strict","--data",str(data),"--out",str(out/"audit.json")],
         ["audit.json"]),
        ("vision", script("train_detector")+["--data",str(data),"--size","small","--resolution","512",
            "--init",str(initial),"--epochs","30","--batch","8","--seed","42","--out",str(vision)],
         ["vision/config.json","vision/summary.json"]),
        ("vision-eval",script("eval_detector")+["--data",str(data),"--ckpt",str(vision),"--size","small",
            "--out",str(vision),"--resolution","512","--split","test","--no-publish","--replay","0",
            "--corrupt","fog,rain,glare"],["vision/eval.json"]),
        ("export",script("export_detector")+["--run",str(vision),"--data",str(data),"--size","small",
            "--sizes","512","--no-trt"],["vision/export/model-512.onnx","vision/export/export.json"]),
        ("parity",script("parity")+["--run",str(vision),"--data",str(data),"--res","512",
            "--limit","0","--require-backend","onnx"],["vision/export/parity.json"]),
        ("audio",py+["-m","fsp_audio.train","--preset","full","--engine","freefield","--no-post",
            "--workers",str(workers),"--hard-neg","0.5","--max-min","0","--out",str(audio),
            "--data",str(out/"audio-data")],["audio/best.pt","audio/eval.json","audio/history.json"]),
        ("fixture",py+["-m","fsp_audio.inspection_replay","generate","--out",str(out/"pair")],
         ["pair/manifest.json","pair/labels.json"]),
        ("paired-replay",py+["-m","fsp_audio.inspection_replay","replay","--manifest",str(out/"pair/manifest.json"),
            "--checkpoint",str(audio/"best.pt"),"--detector",str(vision/"export/model-512.onnx"),
            "--classmap","ours-7","--unused-last-logit","--threshold","0.5","--min-score","0.3",
            "--out",str(out/"paired")],["paired/run.json","paired/decisions.jsonl"]),
    ]


def check(stage, out, data):
    def read(name):
        return json.loads((out/name).read_text())
    def require(ok):
        if not ok:
            raise ValueError("invalid or incomplete "+stage+" receipt")
    if stage == "dataset":
        audit = read("audit.json")
        require(audit.get("ok") is True and audit["strict_gate"]["passed"] is True
                and audit.get("test_set_sha256") and audit.get("cross_split_near_duplicate_clusters") == 0)
    elif stage == "vision":
        from rfdetr_load import find_ckpt
        require(read("vision/summary.json").get("ok") is True)
        selected = Path(find_ckpt(str(out/"vision"), fail=lambda _: ""))
        require(selected.is_file() and not selected.is_symlink() and selected.stat().st_size > 0)
    elif stage == "vision-eval":
        report = read("vision/eval.json")
        ckpt = out/"vision"/report["checkpoint"]
        require(report.get("label")=="SIM" and not report.get("confidential")
                and report["split"]=="test" and report.get("class_offset")==0
                and list(report["ap50"])==CLASSES and report["resolution"]==512
                and report["images"]==read("audit.json")["splits"]["test"]["images"]
                and report["test_set_sha256"]==read("audit.json")["test_set_sha256"]
                and (out/"vision") in ckpt.resolve().parents and file_hash(ckpt)==report["checkpoint_sha256"])
    elif stage == "export":
        export = read("vision/export/export.json")
        graph = export["by_input"]["512"]["onnx"]
        require(export["checkpoint_sha256"]==read("vision/eval.json")["checkpoint_sha256"]
                and graph["sha256"]==file_hash(out/"vision/export/model-512.onnx")
                and "CUDAExecutionProvider" in graph.get("providers",[]))
    elif stage == "parity":
        report = read("vision/export/parity.json")
        require(report.get("verdict")=="PASS" and report["complete"] and report["full_test_set"]
                and not report["onnx_cpu_fallback"] and report["input"]==512 and report["limit"]==0
                and report["backends"]["onnx"]["verdict"]=="pass"
                and report["images_compared"]==report["test_images_total"]==read("vision/eval.json")["images"]
                and report["test_set_sha256"]==read("audit.json")["test_set_sha256"])
    elif stage == "audio":
        audio = read("audio/eval.json")
        require(audio.get("label")=="SIM" and audio.get("test_set_sha256") and audio.get("operating_points"))
    elif stage == "fixture":
        manifest = read("pair/manifest.json")
        require(manifest["label"]=="SIM" and manifest["source"]=="generated" and manifest["task"]=="vehicle")
    elif stage == "paired-replay":
        report = read("paired/run.json")
        models = report["config"]["models"]
        require(report["config"]["label"]=="SIM" and sum(report["counts"].values())==50
                and report["config"]["manifest_sha256"]==file_hash(out/"pair/manifest.json")
                and report["decisions_sha256"]==file_hash(out/"paired/decisions.jsonl")
                and models["vision"]["onnx_sha256"]==file_hash(out/"vision/export/model-512.onnx")
                and models["audio"]["checkpoint_sha256"]==file_hash(out/"audio/best.pt"))
    else:
        raise ValueError("unrecognized perception stage")
