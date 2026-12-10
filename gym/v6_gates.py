#!/usr/bin/env python3
"""The v6 candidate's release gates, read from what the run wrote. Nothing here trains, posts or touches a robot.

    python gym/v6_gates.py report --run ~/fsp-v6/run --data ~/fsp-v6/data --coco-val ~/fsp-v6/coco-val
    python gym/v6_gates.py native --run ~/fsp-v6/run             # the native field eval hook (a stub until labelled clips exist)

Status of each gate is PASS, FAIL, INFO (a number to read, no threshold) or BLOCKED (cannot run yet). The run can never
be release_ready here: the last gate (native field clips, FIELD) needs labelled clips that do not exist yet, and the
deployed model is the thing to beat. SIM, REAL-PUBLIC (COCO photos), DGX and FIELD numbers are kept apart on purpose.
"""
import argparse, glob, json, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import v6_classes as vc


def load(p, d=None):
    try:
        return json.load(open(p))
    except (OSError, ValueError):
        return d


def per_class(ev):
    """{'map50', 'ap50': {class: v}, 'images', 'ci'} from an eval.json, or None."""
    if not ev:
        return None
    return {"map50": ev.get("map50"), "ci95": ev.get("map50_ci95"), "ap50": ev.get("ap50") or {}, "recall": ev.get("recall") or {},
            "recall_ci95": ev.get("recall_ci95") or {}, "images": ev.get("images"), "test_set_sha256": ev.get("test_set_sha256"), "conf": ev.get("conf")}


def coco_ids(data, split):
    out = set()
    p = os.path.join(data, split, "_manifest.jsonl")
    if os.path.isfile(p):
        for line in open(p):
            if line.strip():
                r = json.loads(line)
                if r.get("coco_image_id") is not None:
                    out.add(r["coco_image_id"])
    return out


def gate(name, status, why, label=None, **extra):
    return {"gate": name, "status": status, "why": why, **({"label": label} if label else {}), **extra}


def native_hook(run, data=None, v5_eval=None):
    """Native field eval. A stub on purpose: gym/native scorer will own the real one.

    Contract: data is a private COCO folder (test/ with _annotations.coco.json) of labelled native clips in the 10-class list,
    kept on the DGX (FIELD, confidential). v5_eval is the deployed model's eval.json on the SAME frames. Until both exist this
    returns BLOCKED. When they do, it runs eval_detector.py locally (nothing posted) and reports the paired difference; the pass
    rule (how much better, on which classes) is a decision for the model owners and is NOT invented here."""
    data = data or os.environ.get("V6_NATIVE_DATA")
    v5_eval = v5_eval or os.environ.get("V6_V5_EVAL")
    if not data or not os.path.isfile(os.path.join(os.path.expanduser(data), "test", "_annotations.coco.json")):
        return {"status": "BLOCKED", "label": "FIELD", "why": "no labelled native clips yet (set V6_NATIVE_DATA to a 10-class COCO folder once labelling is done)"}
    out = os.path.join(run, "eval-native")
    import subprocess
    r = subprocess.run([sys.executable, os.path.join(HERE, "eval_detector.py"), "--data", os.path.expanduser(data), "--split", "test", "--ckpt", run, "--size", "small",
                        "--model-id", "v6-candidate", "--no-publish", "--replay", "0", "--out", out], env=dict(os.environ, CORRUPT=""))
    ev = load(os.path.join(out, "eval.json"))
    if r.returncode or not ev:
        return {"status": "FAIL", "label": "FIELD", "why": "native eval did not run; see the log"}
    res = {"status": "INFO", "label": "FIELD", "v6": per_class(ev), "why": "native scores written locally; no v5 comparison without V6_V5_EVAL"}
    v5 = load(os.path.expanduser(v5_eval)) if v5_eval else None
    if v5:
        res["v5"] = per_class(v5)
        same = v5.get("test_set_sha256") == ev.get("test_set_sha256")
        res["same_frames"] = same
        if same and ev.get("map50") is not None and v5.get("map50") is not None:
            res["delta_map50_v6_minus_v5"] = round(ev["map50"] - v5["map50"], 4)
            res["why"] = "paired on the same frames; whether the gap is enough is the owners' call (no threshold set here)"
        else:
            res["why"] = "v5 eval is not on the same test set: not comparable"
    return res


def report(a):
    run, data = os.path.abspath(os.path.expanduser(a.run)), os.path.abspath(os.path.expanduser(a.data))
    cv = os.path.abspath(os.path.expanduser(a.coco_val)) if a.coco_val else None
    cfg, ev, evc = load(os.path.join(run, "config.json"), {}), load(os.path.join(run, "eval.json")), load(os.path.join(run, "eval-cocoval", "eval.json"))
    par, audit, drep = load(os.path.join(run, "export", "parity.json")), load(os.path.join(data, "_dataset_audit.json")), load(os.path.join(data, "v6_data_report.json"))
    exp = load(os.path.join(run, "export", "export.json"))
    G = []
    G.append(gate("data: strict audit (no scene, pixel or near-duplicate crossing between splits)", "PASS" if audit and audit.get("ok") else "FAIL",
                  "dataset_audit --strict" if audit else "no _dataset_audit.json", "SIM + REAL-PUBLIC"))
    tr, va = coco_ids(data, "train"), coco_ids(data, "valid")
    ev_ids = coco_ids(cv, "test") if cv else set()
    G.append(gate("data: COCO val slice shares no image with rehearsal or validation", "PASS" if cv and ev_ids and not (ev_ids & (tr | va)) else "FAIL",
                  f"{len(ev_ids)} val2017 images, {len(tr)} rehearsal, {len(va)} holdout; overlap {len(ev_ids & (tr | va))}" if cv else "no COCO val slice", "REAL-PUBLIC"))
    if drep:
        weak = drep.get("classes_below_floor") or {}
        G.append(gate("data: every class has enough train boxes", "INFO" if weak else "PASS", f"below {drep.get('floor_boxes')} boxes: {weak}" if weak else f"all 10 classes at or above {drep.get('floor_boxes')} (ASSUMED floor)", "ASSUMED"))
    res = cfg.get("resolution") or (cfg.get("training") or {}).get("resolution") or (ev or {}).get("resolution")
    names = sorted((ev or {}).get("ap50", {}))
    G.append(gate("train: 640x640 input, all 10 classes scored", "PASS" if res == 640 and set(names) <= set(vc.CLASSES) and len(names) >= 8 else "FAIL",
                  f"input {res}, classes scored {len(names)}", "SIM"))
    s = per_class(ev); c = per_class(evc)
    G.append(gate("eval SIM: held-out synthetic scenes", "INFO" if s else "FAIL", "mAP50 and per-class AP50 below; synthetic only, says nothing about a real site", "SIM", result=s))
    G.append(gate("eval REAL-PUBLIC: COCO val2017 slice (7 covered classes)", "INFO" if c else "FAIL",
                  "per-class AP50 below; person_lying, box and object have no COCO labels and are not scored here", "REAL-PUBLIC",
                  result={**c, "ap50": {k: v for k, v in c["ap50"].items() if k in vc.COCO_TO_CLASS.values()}} if c else None))
    G.append(gate("export: ONNX at 640 matches PyTorch on the full SIM test set", "PASS" if par and par.get("verdict") == "PASS" and par.get("complete") else "FAIL",
                  f"parity {par.get('verdict')} tolerance {par.get('tolerance_map50')} on {par.get('images_compared')} images" if par else "no parity.json", "DGX"))
    trt = ((exp or {}).get("by_input", {}).get("640", {}) or {}).get("trt_fp16")
    G.append(gate("export: TensorRT FP16 engine on the DGX", "INFO", ("built on the DGX; NOT the engine for the robot" if trt and trt.get("file") else "not built here (no TensorRT)") +
                  ". The robot's engine must be built on the bench Jetson from model-640.onnx (gym/trt_build_jetson.sh).", "DGX"))
    sigs = sorted(os.path.basename(p) for p in glob.glob(os.path.join(run, "fsp-manifest-*.json.sig")) + glob.glob(os.path.join(run, "export", "fsp-manifest-*.json.sig")))
    G.append(gate("signing: train, eval and export manifests signed", "PASS" if len(sigs) >= 3 else "FAIL", f"{len(sigs)} signed manifests: {sigs}"))
    n = native_hook(run, a.native_data, a.v5_eval)
    G.append(gate("native field clips: v6 against the deployed model, same frames", n["status"], n["why"], "FIELD", result=n.get("v6"), v5=n.get("v5"), delta=n.get("delta_map50_v6_minus_v5")))
    required = [g for g in G if g["status"] in ("PASS", "FAIL")]
    ok = all(g["status"] == "PASS" for g in required)
    rep = {"schema": "fsp.v6-report/0.1", "classes": vc.CLASSES, "gates": G, "candidate_gates_pass": ok,
           "release_ready": False, "release_blocker": "the native field gate is BLOCKED or unreviewed: no deployment decision without it",
           "labels": "SIM = synthetic frames; REAL-PUBLIC = COCO 2017 photos; DGX = training machine; FIELD = real robot frames (none yet)"}
    json.dump(rep, open(os.path.join(run, "v6_report.json"), "w"), indent=1)
    lines = ["# v6 candidate: gate report", "", f"candidate gates: {'PASS' if ok else 'FAIL'}. release ready: no (native field gate).", ""]
    for g in G:
        lines.append(f"- [{g['status']}] {g['gate']} ({g.get('label', '-')}): {g['why']}")
    for tag, r in (("SIM", s), ("REAL-PUBLIC (COCO val2017)", c)):
        if r:
            lines += ["", f"## {tag}: mAP50 {r['map50']} (95% CI {r['ci95']}) on {r['images']} images"] + [f"- {k}: AP50 {v}" for k, v in sorted(r["ap50"].items())]
    open(os.path.join(run, "v6_report.md"), "w").write("\n".join(lines) + "\n")
    print("\n".join(lines))
    return 0 if ok else 2


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    r = sub.add_parser("report"); r.add_argument("--run", required=True); r.add_argument("--data", required=True); r.add_argument("--coco-val", default=None)
    r.add_argument("--native-data", default=None); r.add_argument("--v5-eval", default=None)
    n = sub.add_parser("native"); n.add_argument("--run", required=True); n.add_argument("--native-data", default=None); n.add_argument("--v5-eval", default=None)
    a = ap.parse_args()
    if a.cmd == "report":
        sys.exit(report(a))
    print(json.dumps(native_hook(os.path.abspath(os.path.expanduser(a.run)), a.native_data, a.v5_eval), indent=1))


if __name__ == "__main__":
    main()
