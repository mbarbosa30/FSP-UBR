#!/usr/bin/env python3
"""Export the best checkpoint of a run to ONNX (and to a TensorRT FP16 engine when TensorRT is installed), then measure
latency on THIS machine. Every number is labelled 'DGX GPU, not the robot computer': it says how fast the network runs
on the training machine, not on the robot. Nothing here touches a robot or its computer.

    python3 gym/export_detector.py --run ~/fsp-runs/<run> --sizes 512,640 [--data <coco folder> --split test]

Writes <run>/export/: model-<size>.onnx, model-<size>.fp16.engine (when TensorRT is here), export.json, and
fsp-manifest-export.json (hashed, chained, signed when a key exists). post_run.py adds export.json's numbers to the run
summary ('edge', labelled DGX). INT8 is skipped on purpose: it needs a calibration set and a parity check on real frames.
"""
import argparse, glob, hashlib, json, os, shutil, statistics, subprocess, sys, time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
LABEL = "DGX"
LAT_LABEL = "DGX GPU, not the robot computer"
CPU_SESSION_CODE = 3


def sha256_file(p):
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for b in iter(lambda: f.read(1 << 20), b""):
            h.update(b)
    return h.hexdigest()


def timing(fn, n=200, warmup=20):
    """Call fn() warmup + n times; -> {p50_ms, p95_ms, mean_ms, fps, n}. fps is 1000 / p50 at batch 1."""
    for _ in range(warmup):
        fn()
    t = []
    for _ in range(n):
        t0 = time.perf_counter(); fn(); t.append((time.perf_counter() - t0) * 1000.0)
    t.sort()
    p50 = statistics.median(t); p95 = t[min(len(t) - 1, int(round(0.95 * (len(t) - 1))))]
    return {"p50_ms": round(p50, 3), "p95_ms": round(p95, 3), "mean_ms": round(sum(t) / len(t), 3), "fps": round(1000.0 / p50, 1) if p50 > 0 else None, "n": n}


def export_onnx(ckpt, size, res, out_dir):
    """RF-DETR's own exporter at one input size. -> path of the .onnx."""
    import rfdetr_load
    _p, info = rfdetr_load.load(ckpt, size=size, resolution=res, optimize=False, quiet=True)
    model = info["model"]
    tmp = os.path.join(out_dir, f"_onnx_{res}"); os.makedirs(tmp, exist_ok=True)
    try:
        model.export(output_dir=tmp, shape=(res, res))
    except TypeError:
        model.export(output_dir=tmp)
    got = sorted(glob.glob(os.path.join(tmp, "**", "*.onnx"), recursive=True), key=os.path.getsize)
    if not got:
        raise RuntimeError("rfdetr export wrote no .onnx")
    dst = os.path.join(out_dir, f"model-{res}.onnx"); shutil.move(got[-1], dst); shutil.rmtree(tmp, ignore_errors=True)
    return dst, info


def build_trt_fp16(onnx_path, engine_path):
    """-> (engine path, how) or raises. Python TensorRT first, else trtexec."""
    try:
        import tensorrt as trt
        log = trt.Logger(trt.Logger.WARNING); b = trt.Builder(log)
        flags = 1 << int(trt.NetworkDefinitionCreationFlag.EXPLICIT_BATCH) if hasattr(trt.NetworkDefinitionCreationFlag, "EXPLICIT_BATCH") else 0
        net = b.create_network(flags); parser = trt.OnnxParser(net, log)
        if not parser.parse(open(onnx_path, "rb").read()):
            raise RuntimeError("TensorRT could not parse the ONNX: " + "; ".join(str(parser.get_error(i)) for i in range(parser.num_errors))[:300])
        cfg = b.create_builder_config(); cfg.set_flag(trt.BuilderFlag.FP16)
        ser = b.build_serialized_network(net, cfg)
        if ser is None:
            raise RuntimeError("TensorRT build failed")
        open(engine_path, "wb").write(bytes(ser))
        return engine_path, f"tensorrt {trt.__version__} python builder, FP16"
    except ImportError:
        exe = shutil.which("trtexec") or next((p for p in ("/usr/src/tensorrt/bin/trtexec", "/usr/local/tensorrt/bin/trtexec") if os.path.exists(p)), None)
        if not exe:
            raise RuntimeError("TensorRT is not installed here (no python tensorrt, no trtexec): FP16 engine skipped")
        r = subprocess.run([exe, f"--onnx={onnx_path}", f"--saveEngine={engine_path}", "--fp16"], capture_output=True, text=True)
        if r.returncode or not os.path.exists(engine_path):
            raise RuntimeError("trtexec failed: " + r.stdout[-300:])
        return engine_path, "trtexec --fp16"


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--run", required=True, help="run folder (or a .pth)"); ap.add_argument("--size", default="small")
    ap.add_argument("--sizes", default="512,640"); ap.add_argument("--n", type=int, default=200)
    ap.add_argument("--data", default=None, help="COCO folder: a real test frame for the PyTorch timing (else a grey frame)"); ap.add_argument("--split", default="test")
    ap.add_argument("--out", default=None); ap.add_argument("--no-trt", action="store_true")
    a = ap.parse_args()
    import numpy as np
    from PIL import Image
    from rfdetr_load import find_ckpt
    import compare
    run = os.path.abspath(os.path.expanduser(a.run))
    ckpt = find_ckpt(run)
    out = os.path.abspath(a.out or os.path.join(run if os.path.isdir(run) else os.path.dirname(run), "export")); os.makedirs(out, exist_ok=True)
    probe = None
    if a.data:
        ims = sorted(glob.glob(os.path.join(os.path.expanduser(a.data), a.split, "*.jpg")))
        probe = Image.open(ims[0]).convert("RGB") if ims else None
    probe = probe or Image.new("RGB", (672, 376), (90, 90, 90))
    host = compare.host_info()
    res_all, prods = {}, []
    for res in [int(x) for x in a.sizes.split(",") if x.strip()]:
        row = {"input": res}
        try:   # PyTorch, the path the gym scores with (preprocess + network + decode, batch 1)
            import rfdetr_load
            pred, info = rfdetr_load.load(ckpt, size=a.size, resolution=res, optimize=True, quiet=True, probe=probe)
            row["pytorch"] = {**timing(lambda: pred(probe, threshold=0.35), n=a.n), "mode": info.get("mode"), "includes": "preprocess + network + decode, batch 1"}
        except Exception as e:
            row["pytorch"] = {"error": f"{type(e).__name__}: {str(e)[:200]}"}
        try:
            onnx_path, _ = export_onnx(ckpt, a.size, res, out)
            row["onnx"] = {"file": os.path.basename(onnx_path), "sha256": sha256_file(onnx_path), "bytes": os.path.getsize(onnx_path)}
            prods.append(onnx_path)
            try:
                rn = compare.OrtRunner(onnx_path)
                blob = compare.blob_squash(np.asarray(probe), res, "imagenet")
                row["onnx"].update({**timing(lambda: rn.infer(blob), n=a.n), "providers": rn.providers, "includes": "network only, batch 1, fixed input"})
                if all(p == "CPUExecutionProvider" for p in rn.providers):
                    row["onnx"]["note"] = "onnxruntime ran on the CPU (no GPU provider in this build): not a GPU number"
            except (Exception, SystemExit) as e:
                row["onnx"]["latency_error"] = f"{type(e).__name__}: {str(e)[:200]}"
            if not a.no_trt:
                try:
                    eng, how = build_trt_fp16(onnx_path, os.path.join(out, f"model-{res}.fp16.engine"))
                    row["trt_fp16"] = {"file": os.path.basename(eng), "sha256": sha256_file(eng), "built_with": how,
                                       "note": "a TensorRT engine only runs on the GPU and TensorRT version that built it; this one is for the DGX"}
                    prods.append(eng)
                    tr = compare.TrtRunner(eng); blob = compare.blob_squash(np.asarray(probe), res, "imagenet")
                    row["trt_fp16"].update({**timing(lambda: tr.infer(blob), n=a.n), "includes": "network + host copies, batch 1"})
                except (Exception, SystemExit) as e:
                    row["trt_fp16"] = {"skipped": f"{type(e).__name__}: {str(e)[:200]}"}
        except (Exception, SystemExit) as e:
            row["onnx"] = {"error": f"{type(e).__name__}: {str(e)[:200]}"}
        res_all[str(res)] = row
        print(f"[export] {res}: " + " · ".join(f"{k} p50 {v.get('p50_ms')} ms" for k, v in row.items() if isinstance(v, dict) and v.get("p50_ms")) + f" ({LAT_LABEL})")
    rep = {"schema": "fsp.export/0.1", "label": LABEL, "latency_label": LAT_LABEL, "made": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
           "checkpoint": os.path.basename(ckpt), "checkpoint_sha256": sha256_file(ckpt), "host": host, "by_input": res_all,
           "int8": "skipped: needs a calibration set and a parity check on real frames",
           "notes": ["These are DGX GPU numbers. The robot computer is slower and was not touched; its latency is unknown until measured there with the owner's go."]}
    cpu_only = [res for res, row in res_all.items()
                if (row.get("onnx") or {}).get("providers")
                and all(p == "CPUExecutionProvider" for p in row["onnx"]["providers"])]
    if cpu_only:
        rep["onnx_cpu_only"] = cpu_only
    jp = os.path.join(out, "export.json"); json.dump(rep, open(jp, "w"), indent=1)
    import provenance
    att = provenance.attest(out, "export", [jp] + prods, [{"path": os.path.basename(ckpt), "sha256": rep["checkpoint_sha256"], "bytes": os.path.getsize(ckpt)}], label=LABEL)
    print(f"[export] wrote {jp} ({LAT_LABEL}); manifest {att['manifest_sha256'][:16]}")
    if cpu_only:
        # Exit 3 is the code fsp_full.sh already treats as "no CUDA provider".
        # A bare SystemExit message is exit 1, which the script reports as a missing file.
        print("[export] REFUSED: ONNX ran on the CPU at " + ", ".join(cpu_only)
              + ". Install onnxruntime-gpu and export again. Parity cannot pass on a CPU session.",
              flush=True)
        raise SystemExit(CPU_SESSION_CODE)


if __name__ == "__main__":
    main()
