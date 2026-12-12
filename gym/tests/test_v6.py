"""The v6 candidate: class list, label mapping, COCO rehearsal selection, the merged dataset (end to end through the real scripts),
the gate report, and the run script's preflight. Synthetic stand-ins only: no GPU, no network, no rfdetr."""
import io, json, os, subprocess, sys, zipfile
import numpy as np
import pytest
from PIL import Image

GYM = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, GYM)
import v6_classes as vc
import v6_coco
import v6_compare
import v6_gates

UBR_ORDER = ["person", "person_lying", "backpack", "handbag", "suitcase", "dog", "car", "truck", "box", "object"]


def test_class_order_is_the_deployment_order_and_the_yaml_agrees():
    assert vc.CLASSES == UBR_ORDER
    text = open(os.path.join(GYM, "classmaps", "det10.yaml")).read()
    listed = [l[2:].strip() for l in text.split("model_classes:")[1].split("map:")[0].splitlines() if l.startswith("- ")]
    assert listed == vc.CLASSES
    assert vc.COCO_UNCOVERED == ["person_lying", "box", "object"]


def box(cid, kind=None, change=None):
    return {"class_id": cid, "kind": kind, "change": change}


@pytest.mark.parametrize("b,want", [
    (box(6, "person_walk"), "person"), (box(6, "person_crouch"), "person"), (box(6), "person"), (box(6, "person_lying"), "person_lying"),
    (box(14, change="bag"), "backpack"), (box(14, kind="suitcase"), "suitcase"), (box(14, kind="handbag"), "handbag"),
    (box(14, change="jerrycan"), "object"), (box(14, change="ladder"), "object"), (box(14, change="spill"), None), (box(14, change="fence_cut"), None),
    (box(13, "dog"), "dog"), (box(13, "fox"), None), (box(13, "boar"), None), (box(13), None),
    (box(5, "car"), "car"), (box(5, "van"), "car"), (box(5, "truck"), "truck"), (box(5, "boat"), None), (box(5, "aircraft"), None), (box(5), None),
    (box(12, "box"), "box"), (box(12, "pallet"), "object"), (box(12, "cone"), "object"), (box(12), None), (box(7), None),
])
def test_synthetic_boxes_land_in_the_right_class_or_nowhere(b, want):
    assert vc.synth_name(b) == want


def test_clutter_other_can_be_left_unlabelled():
    assert vc.synth_name(box(12, "pallet"), "ignore") is None and vc.synth_name(box(14, change="ladder"), "ignore") is None
    assert vc.synth_name(box(12, "box"), "ignore") == "box"


# ---------------------------------------------------------------- fake captures and a fake COCO folder
def png(seed, w=128, h=96):
    b = io.BytesIO(); Image.fromarray(np.random.RandomState(seed).randint(0, 255, (h, w, 3), np.uint8)).save(b, "PNG"); return b.getvalue()


def make_capture(folder, site, seed, kinds, frames=2):
    name = f"fsp-dataset-{site}-seed{seed}-low-025-rgbd.zip"
    with zipfile.ZipFile(os.path.join(folder, name), "w") as z:
        z.writestr("cap/scenario.json", json.dumps({"site": site, "seed": seed, "conditions": {"tod": "day", "weather": "clear"}}))
        for f in range(frames):
            boxes = [{**box(cid, kind, change), "class": "x", "box2d": [2 + 12 * i, 20, 10 + 12 * i, 60], "visibility": 1.0, "distance_m": 5.0} for i, (cid, kind, change) in enumerate(kinds)]
            z.writestr(f"cap/frames/{f:06d}/rgb.png", png(seed * 100 + f)); z.writestr(f"cap/frames/{f:06d}/boxes.json", json.dumps({"boxes": boxes}))
    return name


KINDS = [(6, "person_lying", None), (14, None, "bag"), (14, "suitcase", None), (14, "handbag", None), (13, "dog", None), (13, "fox", None), (5, "truck", None), (5, "van", None), (12, "box", None), (12, "bin", None)]


def make_coco(root, n_train=80, n_val=30):
    cats = [{"id": i + 1, "name": n} for i, n in enumerate(["person", "backpack", "handbag", "suitcase", "dog", "car", "truck", "cat"])]
    rs = np.random.RandomState(3)
    def split(name, n, base):
        os.makedirs(os.path.join(root, "images", name), exist_ok=True)
        imgs, anns = [], []
        for i in range(n):
            iid = base + i; fn = f"{iid:012d}.jpg"
            Image.fromarray(rs.randint(0, 255, (96, 128, 3), np.uint8)).save(os.path.join(root, "images", name, fn))
            imgs.append({"id": iid, "file_name": fn, "width": 128, "height": 96, "license": 1, "coco_url": f"http://images.cocodataset.org/{name}/{fn}"})
            for c in rs.choice(len(cats), size=1 + (i % 2), replace=False):
                anns.append({"id": iid * 10 + int(c), "image_id": iid, "category_id": cats[c]["id"], "bbox": [10, 10, 40 + int(c), 50], "iscrowd": 0})
            if name == "train2017" and i == 5:   # one crowd region of a covered class: that image must never be picked
                anns.append({"id": iid * 10 + 9, "image_id": iid, "category_id": 1, "bbox": [0, 0, 100, 90], "iscrowd": 1})
        os.makedirs(os.path.join(root, "ann"), exist_ok=True)
        json.dump({"images": imgs, "annotations": anns, "categories": cats}, open(os.path.join(root, "ann", f"instances_{name}.json"), "w"))
    split("train2017", n_train, 1000); split("val2017", n_val, 900000)
    return os.path.join(root, "images"), os.path.join(root, "ann")


def test_fsp_to_coco_writes_ten_classes_in_order_and_drops_what_has_no_class(tmp_path):
    cap = tmp_path / "cap"; cap.mkdir()
    for s in range(1, 9):
        make_capture(str(cap), "port", s, KINDS)
    import fsp_to_coco
    out = tmp_path / "coco"
    counts = fsp_to_coco.main(str(cap), str(out), namer=vc.synth_name, cats=vc.CLASSES)
    d = json.load(open(out / "train" / "_annotations.coco.json"))
    assert [c["name"] for c in d["categories"]] == vc.CLASSES and [c["id"] for c in d["categories"]] == list(range(10))
    assert {k: counts[k] for k in vc.CLASSES} == {"person": 0, "person_lying": 16, "backpack": 16, "handbag": 16, "suitcase": 16, "dog": 16, "car": 16, "truck": 16, "box": 16, "object": 16}
    # 8 scenes x 2 frames; the fox is not counted anywhere (dropped, not guessed), the van is a car, the bin is an object
    card = json.load(open(out / "dataset_card.json")); assert card["classes"] == vc.CLASSES and "v6_classes" in card["class_map_note"]


def test_coco_pick_is_deterministic_rarest_first_and_skips_crowds(tmp_path):
    imgs, ann = make_coco(str(tmp_path))
    inst = json.load(open(os.path.join(ann, "instances_train2017.json")))
    idx = v6_coco.index_instances(inst)
    assert 1005 not in idx   # the crowd image
    a = v6_coco.pick(idx, 30, seed=6); b = v6_coco.pick(idx, 30, seed=6); c = v6_coco.pick(idx, 30, seed=7)
    assert a == b and a != c and len(a) == len(set(a)) == 30
    counts = v6_coco.class_counts(idx, a)["images"]
    assert all(counts.get(k, 0) >= 3 for k in ("suitcase", "handbag", "backpack", "truck", "dog", "car")), counts   # no class starved by person
    valid = v6_coco.pick(idx, 10, seed=7); train = v6_coco.pick(idx, 30, seed=6, exclude=valid)
    assert not set(valid) & set(train)


def run_py(*args, env=None, check=True):
    r = subprocess.run([sys.executable, *map(str, args)], capture_output=True, text=True, env=env or os.environ)
    if check:
        assert r.returncode == 0, r.stdout[-3000:] + r.stderr[-3000:]
    return r


@pytest.fixture(scope="module")
def built(tmp_path_factory):
    tmp = tmp_path_factory.mktemp("v6")
    cap = tmp / "cap"; cap.mkdir()
    for s in range(1, 41):
        make_capture(str(cap), "port", s, KINDS, frames=2)
    imgs, ann = make_coco(str(tmp / "cocosrc"), n_train=120, n_val=40)
    work = tmp / "work"
    run_py(os.path.join(GYM, "v6_data.py"), "build", "--synth", cap, "--work", work, "--share", "0.4", "--coco-valid", 10, "--coco-eval", 15,
           "--coco-images", imgs, "--coco-annotations", ann, "--wild", "0.5")
    return work


def test_merged_dataset_passes_the_strict_audit_and_keeps_provenance(built):
    data = built / "data"
    audit = json.load(open(data / "_dataset_audit.json")); assert audit["ok"] and audit["strict_gate"]["passed"]
    rep = json.load(open(data / "v6_data_report.json"))
    assert rep["classes"] == vc.CLASSES and rep["train_coco_images"] > 0
    assert abs(rep["coco_share_actual"] - 0.4) < 0.08, rep["coco_share_actual"]
    assert set(rep["synthetic_only_classes"]) == {"person_lying", "box", "object"}   # COCO has no class for them
    assert rep["per_split"]["test"]["images"] > 0 and all(not f.startswith("coco_") for f in os.listdir(data / "test") if f.endswith(".jpg"))   # test is synthetic only
    rows = [json.loads(l) for l in open(data / "train" / "_manifest.jsonl")]
    coco_rows = [r for r in rows if r.get("source") == "coco2017"]
    assert coco_rows and all(r["sha256"] and r["coco_url"] and r["session"].startswith("coco2017/") and r["file"].startswith("coco_") for r in coco_rows)
    assert json.load(open(data / "dataset_card.json"))["label"].startswith("SIM + REAL public photos")


def test_coco_val_slice_is_disjoint_from_rehearsal_and_validation(built):
    tr = v6_gates.coco_ids(str(built / "data"), "train"); va = v6_gates.coco_ids(str(built / "data"), "valid"); ev = v6_gates.coco_ids(str(built / "coco-val"), "test")
    assert tr and va and ev and not (ev & (tr | va)) and not (tr & va)
    assert min(ev) >= 900000 and max(tr | va) < 900000   # val2017 ids against train2017 ids in the fake set


def test_gate_report_blocks_release_without_native_clips_and_flags_missing_parity(built, tmp_path):
    run = tmp_path / "run"; (run / "export").mkdir(parents=True); (run / "eval-cocoval").mkdir()
    ev = {"map50": 0.7, "map50_ci95": [0.6, 0.8], "images": 10, "resolution": 640,
          "test_set_sha256": "a" * 64, "ap50": {c: 0.5 for c in vc.CLASSES},
          "recall_ci95": {c: [0.1, 0.9] for c in vc.CLASSES}}
    (run / "eval.json").write_text(json.dumps(ev))
    (run / "eval-cocoval" / "eval.json").write_text(json.dumps(ev))
    (run / "config.json").write_text(json.dumps({"resolution": 640}))
    parity = {"verdict": "PASS", "complete": True, "full_test_set": True, "input": 640,
              "backends": {"onnx": {"verdict": "pass"}}, "test_set_sha256": "a" * 64,
              "images_compared": 10, "test_images_total": 10}
    (run / "export" / "parity.json").write_text(json.dumps(parity))
    (run / "export" / "model-640.onnx").write_bytes(b"fixture")
    env = dict(os.environ, HOME=str(tmp_path))
    env.pop("V6_NATIVE_DATA", None)
    env.pop("FSP_CHAIN", None)
    run_py(os.path.join(GYM, "sign.py"), "keygen", env=env)
    producer = """
import sys
from pathlib import Path
sys.path.insert(0, sys.argv[1])
import provenance
root = Path(sys.argv[2])
for folder, step, product in (
    (root, "train", "config.json"),
    (root, "eval", "eval.json"),
    (root / "eval-cocoval", "eval", "eval.json"),
    (root / "export", "export", "model-640.onnx"),
):
    provenance.attest(str(folder), step, [str(folder / product)])
"""
    subprocess.run([sys.executable, "-c", producer, GYM, str(run)], env=env, check=True, capture_output=True)
    r = run_py(os.path.join(GYM, "v6_gates.py"), "report", "--run", run, "--data", built / "data", "--coco-val", built / "coco-val", env=env, check=False)
    rep = json.load(open(run / "v6_report.json"))
    st = {x["gate"]: x["status"] for x in rep["gates"]}
    assert rep["release_ready"] is False and rep["candidate_gates_pass"] is True and r.returncode == 0
    assert st["native field clips: v6 against the deployed model, same frames"] == "BLOCKED"
    assert st["export: ONNX at 640 matches PyTorch on the full SIM test set"] == "PASS"
    assert st["signing: train, eval and export manifests verified"] == "PASS"
    # the same run without a passing parity file: the candidate gates fail
    json.dump({"verdict": "FAIL", "complete": False}, open(run / "export" / "parity.json", "w"))
    r = run_py(os.path.join(GYM, "v6_gates.py"), "report", "--run", run, "--data", built / "data", "--coco-val", built / "coco-val", env=env, check=False)
    assert r.returncode == 2 and json.load(open(run / "v6_report.json"))["candidate_gates_pass"] is False

    (run / "export" / "parity.json").write_text(json.dumps(parity))
    (run / "export" / "model-640.onnx").write_bytes(b"tampered")
    r = run_py(os.path.join(GYM, "v6_gates.py"), "report", "--run", run, "--data", built / "data",
               "--coco-val", built / "coco-val", env=env, check=False)
    assert r.returncode == 2 and "TAMPERED" in r.stdout


def test_v6_cannot_count_a_class_without_labelled_support():
    scores = {"ap50": dict.fromkeys(vc.CLASSES, 0.7), "recall_ci95": dict.fromkeys(vc.CLASSES, [0.1, 0.9])}
    assert v6_gates.full_class_coverage(scores)
    scores["recall_ci95"].pop(vc.CLASSES[0])
    assert not v6_gates.full_class_coverage(scores)


def test_native_scores_stay_unread_until_the_pass_rule_is_locked():
    rule = v6_compare.load_rule()
    decision = v6_compare.compare(rule, 0.40, {"sim_pretrained": 0.55, "real_only": 0.42})
    assert decision["ran"] is False and decision["scores_read"] is False and decision["winner"] is None


def test_native_hook_is_a_stub_until_labelled_clips_exist(tmp_path, monkeypatch):
    monkeypatch.delenv("V6_NATIVE_DATA", raising=False)
    r = v6_gates.native_hook(str(tmp_path))
    assert r["status"] == "BLOCKED" and r["label"] == "FIELD"
    monkeypatch.setenv("V6_NATIVE_DATA", str(tmp_path / "nowhere"))
    assert v6_gates.native_hook(str(tmp_path))["status"] == "BLOCKED"


def test_parity_takes_a_class_map():
    r = run_py(os.path.join(GYM, "parity.py"), "--help")
    assert "--classmap" in r.stdout


def test_run_script_fails_early_and_explains(tmp_path):
    env = dict(os.environ, HOME=str(tmp_path), V6_DIR=str(tmp_path / "v6"), FOREGROUND="1", FSP_SKIP_CUDA_CHECK="1", V6_PY=sys.executable, NEED_GB="99999999")
    r = subprocess.run(["bash", os.path.join(GYM, "v6_run.sh")], capture_output=True, text=True, env=env)
    assert r.returncode == 1 and "GB free" in r.stdout and "ESTIMATE" in r.stdout
    assert json.loads((tmp_path / "v6" / "outcome.json").read_text())["exit_code"] == 1
    env2 = dict(env, NEED_GB="1", V6_PY=str(tmp_path / "nope"))
    r = subprocess.run(["bash", os.path.join(GYM, "v6_run.sh")], capture_output=True, text=True, env=env2)
    assert r.returncode == 1 and "no " in r.stdout and "V6_PY" in r.stdout
    assert subprocess.run(["bash", "-n", os.path.join(GYM, "v6_run.sh")]).returncode == 0
    assert subprocess.run(["bash", "-n", os.path.join(GYM, "trt_build_jetson.sh")]).returncode == 0


def test_jetson_script_refuses_without_the_bench_confirmation(tmp_path):
    onnx = tmp_path / "m.onnx"; onnx.write_bytes(b"x")
    r = subprocess.run(["bash", os.path.join(GYM, "trt_build_jetson.sh"), str(onnx)], capture_output=True, text=True, env=dict(os.environ, PATH="/usr/bin:/bin"))
    assert r.returncode != 0 and "nothing built" in (r.stdout + r.stderr).lower() or "trtexec not found" in (r.stdout + r.stderr)


def test_simulator_dist_is_the_build_of_src_and_writes_the_kind():
    root = os.path.join(GYM, "..", "simulator")
    order = "a-core b-fx c-robots d-port e-energy f-forest g-airbase g2-lab i-world j-audio k-drive l-map m-real m-stack m-train n-land m-link p-plan q-planner h-ui z-batch".split()
    text = "{\n" + "".join(open(os.path.join(root, "src", f + ".js")).read() for f in order) + "}\n"
    assert text == open(os.path.join(root, "dist", "main.js")).read(), "simulator/dist/main.js is stale: run sh simulator/build.sh"
    assert "kind: info.root.userData.kind || null" in text and "extras = false" in text and "function drExtras" in text
