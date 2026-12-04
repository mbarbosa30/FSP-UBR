#!/usr/bin/env python3
"""Smoke test for compare.py on a tiny synthetic set. CPU only, no real model and no third-party model file.

    python compare_smoke.py [workdir]

Checks the maths (Clopper-Pearson against scipy, AP on a hand case), the box geometry of both decoders on a non-square
frame, the refusal to run with an unfilled class list, then runs compare.py end to end on:
  oracle-a / oracle-b   dummy models that copy the ground truth with noise (a 7 class and a 10 class fixture map)
  const-rfdetr          a hand built ONNX graph that always answers 'person at the frame centre' in the RF-DETR head layout
  const-yolo            the same answer in the YOLO letterboxed pixel layout
The ONNX graphs need the `onnx` package; without it those two are skipped and the script says so.
Numbers from this script mean nothing about any detector. The point is that the plumbing is right.
"""
import json, math, os, subprocess, sys, tempfile
import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import compare as C

W, H = 672, 376
OURS = ["person", "vehicle", "robot", "clutter", "animal", "anomaly", "fence_damage"]
PERSON = (0.5, 0.5, 0.2, 0.4)   # cx, cy, w, h normalised: the one box every constant model answers


def check(cond, msg):
    print(("ok    " if cond else "FAIL  ") + msg)
    if not cond:
        global bad
        bad += 1


def unit_checks():
    from scipy.stats import beta
    for k, n in [(0, 10), (10, 10), (3, 10), (87, 100), (1, 1), (412, 500)]:
        lo, hi = C.clopper_pearson(k, n)
        slo = 0.0 if k == 0 else beta.ppf(0.025, k, n - k + 1)
        shi = 1.0 if k == n else beta.ppf(0.975, k + 1, n - k)
        check(abs(lo - slo) < 1e-6 and abs(hi - shi) < 1e-6, f"clopper-pearson {k}/{n}: [{lo:.4f}, {hi:.4f}] vs scipy [{slo:.4f}, {shi:.4f}]")
    # AP by hand: 2 gt, detections (0.9 tp, 0.8 fp, 0.7 tp) -> precision 1, .5, .667 -> envelope 1, .667, .667; recall .5,.5,1 -> .5*1 + .5*.667
    ap = C.ap_from([(0.9, True), (0.8, False), (0.7, True)], 2)
    check(abs(ap - (0.5 + 0.5 * 2 / 3)) < 1e-9, f"AP hand case {ap:.4f}")
    check(C.ap_from([], 0) is None, "AP is None with no ground truth")
    # RF-DETR head on a non-square frame: x scales by width, y by height
    d = np.array([[0.5, 0.5, 0.2, 0.4]]); l = np.array([[8.0, -8.0]])
    r = C.decode_rfdetr_head(d, l, W, H, 0.3)
    b = r[0][1]
    check(r[0][0] == 0 and abs(b[0] - 0.4 * W) < 1e-3 and abs(b[3] - 0.7 * H) < 1e-3, f"rfdetr decode box {np.round(b, 1).tolist()} on {W}x{H}")
    # letterbox then undo
    rgb = np.zeros((H, W, 3), np.uint8)
    blob, sc, px, py = C.blob_letterbox(rgb, 640)
    x0, y0, x1, y1 = 0.4 * W, 0.3 * H, 0.6 * W, 0.7 * H
    row = np.array([[x0 * sc + px, y0 * sc + py, x1 * sc + px, y1 * sc + py, 0.9, 0]], np.float32)
    got = C.decode_yolo_head(row, W, H, sc, px, py, 0.3)[0][1]
    check(blob.shape == (1, 3, 640, 640) and np.allclose(got, [x0, y0, x1, y1], atol=1e-3), f"yolo letterbox round trip {np.round(got, 1).tolist()}")
    bq, _, _, _ = C.blob_letterbox(rgb, 640)
    check(abs(float(bq[0, 0, 0, 0]) - 114 / 255) < 1e-6, "letterbox pad is grey 114")
    # unused trailing logit channel (some RF-DETR exports are [Q, C+1]) must not become a detection
    d = np.zeros((1, 5, 4), np.float32); d[0, 0] = PERSON; d[0, 1] = (0.1, 0.1, 0.3, 0.3)
    l = np.full((1, 5, 11), -10.0, np.float32); l[0, 1, 10] = 20.0
    r = C.decode_rfdetr_head(d, l, W, H, 0.3, n_channels_used=10)
    check(r == [], "unused channel 10 with a huge logit is dropped")
    l[0, 0, 0] = 6.0
    r = C.decode_rfdetr_head(d, l, W, H, 0.3, n_channels_used=10)
    check(len(r) == 1 and r[0][0] == 0, "channel 0 still decodes when an unused slot is present")
    # cameras.height_bin labels
    check(C.hbin(0.19, [0.1, 0.15, 0.2, 0.3, 0.45, 0.61]) == "15-20cm", "height bin 15-20cm")
    check(C.hbin(0.25, [0.1, 0.15, 0.2, 0.3, 0.45, 0.61]) == "20-30cm", "height bin 20-30cm")
    check(C.hbin(0.19, given="15-20cm") == "15-20cm", "manifest hbin is kept as-is")


def make_set(root, n=24):
    d = os.path.join(root, "coco", "test")
    os.makedirs(d, exist_ok=True)
    rng = np.random.default_rng(7)
    images, anns, conds = [], [], {}
    profs = [("ugv-a", 0.19, "15-20cm"), ("ugv-b", 0.35, "30-45cm"), ("sweep", 0.55, "45-61cm"), ("low-025-rgbd", 0.25, "20-30cm")]
    aid, man = 1, []
    for i in range(n):
        fn = f"cap{i // 6}_{i % 6:03d}.png"
        Image.fromarray(rng.integers(0, 255, (H, W, 3), dtype=np.uint8)).save(os.path.join(d, fn))
        images.append({"id": i + 1, "file_name": fn, "width": W, "height": H})
        cx, cy, w, h = PERSON
        boxes = [(0, [(cx - w / 2) * W, (cy - h / 2) * H, w * W, h * H])]
        for _ in range(int(rng.integers(1, 4))):
            c = int(rng.integers(1, 7)); bw, bh = rng.uniform(30, 90), rng.uniform(30, 90)
            boxes.append((c, [rng.uniform(0, 100), rng.uniform(0, H - bh), bw, bh]))   # left strip, clear of the centre person
        for c, bb in boxes:
            anns.append({"id": aid, "image_id": i + 1, "category_id": c, "bbox": bb, "area": bb[2] * bb[3], "iscrowd": 0}); aid += 1
        prof, h_, hb = profs[(i // 6) % 4]
        conds[fn] = {"site": "fixture", "tod": "day", "weather": "clear", "profile": prof, "cam_h": h_, "hbin": hb}
        man.append({"file": fn, "sha256": "0" * 64, "capture": f"cap{i // 6}.zip", "frame": f"{i % 6:03d}", "width": W, "height": H, "source": "synthetic",
                    "camera": {"profile": prof, "cam_h": h_, "hbin": hb, "pitch_deg": 0.0, "hfov": 90},
                    "conditions": {"site": "fixture", "seed": i // 6, "tod": "day", "weather": "clear"}})
    coco = {"images": images, "annotations": anns, "categories": [{"id": k, "name": nme, "supercategory": "thing"} for k, nme in enumerate(OURS)]}
    json.dump(coco, open(os.path.join(d, "_annotations.coco.json"), "w"))
    json.dump(conds, open(os.path.join(d, "_conditions.json"), "w"))
    with open(os.path.join(d, "_manifest.jsonl"), "w") as f:
        f.writelines(json.dumps(x) + "\n" for x in man)
    return os.path.join(root, "coco")


def build_onnx(path, boxes, logits, names=("dets", "labels")):
    import onnx
    from onnx import TensorProto as T, helper as h, numpy_helper as nh
    x = h.make_tensor_value_info("input", T.FLOAT, [1, 3, 640, 640])
    outs = [h.make_tensor_value_info(n, T.FLOAT, list(a.shape)) for n, a in zip(names, (boxes, logits))]
    nodes, init = [h.make_node("ReduceMean", ["input"], ["m"], keepdims=0), h.make_node("Mul", ["m", "zero"], ["z"])], [nh.from_array(np.array(0.0, np.float32), "zero")]
    for n, a in zip(names, (boxes, logits)):
        init.append(nh.from_array(a.astype(np.float32), n + "_c"))
        nodes.append(h.make_node("Add", [n + "_c", "z"], [n]))
    m = h.make_model(h.make_graph(nodes, "const", [x], outs, init), opset_imports=[h.make_opsetid("", 13)])
    m.ir_version = 8
    onnx.save(m, path)


def main():
    global bad
    bad = 0
    root = sys.argv[1] if len(sys.argv) > 1 else tempfile.mkdtemp(prefix="compare-smoke-")
    os.makedirs(root, exist_ok=True)
    print(f"[smoke] workdir {root}\n")
    unit_checks()
    # an unfilled class list must stop the run
    t = subprocess.run([sys.executable, os.path.join(HERE, "compare.py"), "--data", make_set(root), "--out", os.path.join(root, "x"),
                        "--model", f"ref={os.path.join(root, 'none.onnx')}:{os.path.join(HERE, 'classmaps', 'reference-10.template.yaml')}"], capture_output=True, text=True)
    check(t.returncode != 0 and "not filled in" in (t.stdout + t.stderr), "template with UNKNOWN classes is refused")
    data = make_set(root)
    import yaml
    fx = [f"fx{i}" for i in range(10)]   # fixture names, not any real model's classes
    fxmap = {n: None for n in fx}; fxmap.update({"fx0": "person", "fx1": "person", "fx2": "vehicle", "fx3": "animal"})
    json.dump  # noqa
    yaml.safe_dump({"model_classes": fx, "map": fxmap, "class_offset": 0, "status": "smoke fixture", "arch": "rfdetr", "deployed_conf": {"fx0": 0.5, "fx1": 0.5}}, open(os.path.join(root, "fx10.yaml"), "w"))
    models = [{"name": "oracle-a", "path": "-", "backend": "dummy", "classmap": os.path.join(HERE, "classmaps", "ours-7.yaml"), "dummy": {"recall": 0.95, "jitter_px": 2, "fa_per_image": 0.2}},
              {"name": "oracle-b", "path": "-", "backend": "dummy", "classmap": os.path.join(root, "fx10.yaml"), "dummy": {"recall": 0.6, "jitter_px": 6, "fa_per_image": 0.8, "seed": 3}}]
    try:
        import onnx  # noqa
        cx, cy, w, h = PERSON
        q = np.zeros((1, 300, 4), np.float32); q[0, 0] = [cx, cy, w, h]; q[0, 1] = [0.1, 0.1, 0.3, 0.3]
        lg = np.full((1, 300, 11), -10.0, np.float32); lg[0, 0, 0] = 6.0; lg[0, 1, 10] = 20.0  # unused channel 10 on another query must not fire
        build_onnx(os.path.join(root, "const_rfdetr.onnx"), q, lg, names=("dets", "labels"))
        sc = 640 / W; nh_ = int(round(H * sc)); py = (640 - nh_) // 2
        row = np.array([[[(cx - w / 2) * W * sc, (cy - h / 2) * H * sc + py, (cx + w / 2) * W * sc, (cy + h / 2) * H * sc + py, 0.9, 0.0]]], np.float32)
        build_onnx(os.path.join(root, "const_yolo.onnx"), row, np.zeros((1, 1), np.float32), names=("output0", "unused"))
        models += [{"name": "const-rfdetr", "path": os.path.join(root, "const_rfdetr.onnx"), "classmap": os.path.join(root, "fx10.yaml")},
                   {"name": "const-yolo", "path": os.path.join(root, "const_yolo.onnx"), "arch": "yolo", "classmap": os.path.join(HERE, "classmaps", "coco80-to-fsp7.yaml")}]
    except ImportError:
        print("skip  onnx not installed: const-rfdetr and const-yolo not run")
    cfg = {"data": data, "split": "test", "conf": 0.35, "models": models}
    yaml.safe_dump(cfg, open(os.path.join(root, "cfg.yaml"), "w"))
    out = os.path.join(root, "out")
    r = subprocess.run([sys.executable, os.path.join(HERE, "compare.py"), "--config", os.path.join(root, "cfg.yaml"), "--out", out, "--dump-frames", "8"], capture_output=True, text=True)
    print(r.stdout[-6000:])
    if r.returncode:
        print(r.stderr[-3000:])
    check(r.returncode == 0, "compare.py ran end to end")
    res = json.load(open(os.path.join(out, "compare.json")))
    M = {m["name"]: m for m in res["models"]}
    check(res["label"] == "SIM" and all(m["common"]["label"] == "SIM" for m in M.values()), "every score block is labelled SIM")
    check(M["oracle-a"]["common"]["recall"] > M["oracle-b"]["common"]["recall"], "oracle-a beats the weaker oracle-b on recall")
    check(res["common_classes"] == ["person", "vehicle", "animal"] or set(res["common_classes"]) == {"person", "vehicle", "animal"}, f"common classes {res['common_classes']}")
    check({"ugv-a", "ugv-b", "sweep", "low-025-rgbd"} <= set(M["oracle-a"]["by_profile"]), "all four camera profiles binned")
    check("15-20cm" in M["oracle-a"]["by_height_bin"] and "20-30cm" in M["oracle-a"]["by_height_bin"], "height bins use cameras.height_bin labels")
    src_note = next(n for n in res["notes"] if n.startswith("camera profile"))
    check("manifest" in src_note, f"camera source is manifest: {src_note}")
    check("common_at_deployed_conf" in M["oracle-b"], "deployed thresholds block for the model that lists them")
    for n in ("const-rfdetr", "const-yolo"):
        if n in M:
            pb = M[n]["common"]["by_class"]["person"]
            check(pb["recall"] == 1.0 and pb["ap50"] == 1.0, f"{n}: person recall {pb['recall']} AP50 {pb['ap50']} (box geometry survived squash/letterbox)")
            if n == "const-rfdetr":
                check((M[n]["common"]["false_alarms_per_image"] or 0) == 0, f"{n}: unused channel 10 did not create false alarms")
            check(M[n]["latency_host_ms"]["median"] is not None and M[n]["latency_host_ms"]["label"].startswith("HOST"), f"{n}: latency {M[n]['latency_host_ms']['median']} ms labelled HOST")
    fr = json.load(open(os.path.join(out, "frames.json")))
    check(fr["label"] == "SIM" and len(fr["frames"]) == 8 and fr["frames"][0]["img"].startswith("data:image/jpeg"), "frames.json for the viewer written")
    md = open(os.path.join(out, "compare.md")).read()
    check("\u2014" not in md and "SIM" in md.splitlines()[0], "markdown labelled SIM, no em dash")
    print(f"\n[smoke] {'PASS' if not bad else 'FAIL (%d)' % bad}; outputs in {out}")
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()
