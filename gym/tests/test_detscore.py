"""One scorer for eval_detector.py and compare.py: identical numbers on the same predictions, small ground truth can never
inflate AP, AP above 1 is refused, the input size comes from the run, and the optimized-inference and onnx provider
fallbacks degrade cleanly."""
import json, os, subprocess, sys, types
import numpy as np
import pytest
from PIL import Image

GYM = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
STUB = os.path.join(os.path.dirname(os.path.abspath(__file__)), "stub_rfdetr")
import detscore
from detscore import ScoreError, ap, score_image, Acc


# ------------------------------------------------------------------ the scorer itself

def test_perfect_predictions_give_ap_one():
    gts = [(0, [10, 10, 40, 40], 30), (0, [50, 10, 80, 40], 30)]
    r = score_image(gts, [(0, [10, 10, 40, 40], 0.9), (0, [50, 10, 80, 40], 0.8)], conf=0.35)
    acc = Acc().add(r)
    assert acc.aps([0]) == {0: 1.0} and r["used"] == [True, True] and r["fa"] == 0


def test_small_ground_truth_cannot_inflate_ap():
    """The 4 Dec bug: hits on too-small boxes were counted as true positives while the boxes were left out of n_gt."""
    gts = [(0, [10, 10, 40, 40], 30)] + [(0, [100 + 20 * i, 10, 110 + 20 * i, 18], 8) for i in range(5)]   # one real box, five 8 px boxes
    preds = [(0, [10, 10, 40, 40], 0.9)] + [(0, [100 + 20 * i, 10, 110 + 20 * i, 18], 0.8) for i in range(5)]
    r = score_image(gts, preds, conf=0.35, min_px=12)
    assert len(r["ap"]) == 1                              # the five hits on small boxes are not in the AP list
    assert r["fa"] == 0                                   # and they are not false alarms
    assert Acc().add(r).aps([0])[0] == 1.0                # exactly 1, not 6
    # the buggy bookkeeping (every hit counted, only big boxes in n_gt) is refused by the guard
    buggy = [(s, ok) for _, s, ok, _ in detscore.match([(c, b) for c, b, _ in gts], preds, 0.5)]
    with pytest.raises(ScoreError):
        ap(buggy, 1)


def test_small_boxes_do_not_change_ap_of_the_rest():
    big = [(0, [10, 10, 40, 40], 30), (0, [50, 10, 80, 40], 30)]
    preds = [(0, [10, 10, 40, 40], 0.9), (0, [200, 200, 230, 230], 0.8)]   # one hit, one false positive
    base = Acc().add(score_image(big, preds, 0.35)).aps([0])[0]
    withsmall = Acc().add(score_image(big + [(0, [300, 10, 306, 16], 6)], preds + [(0, [300, 10, 306, 16], 0.7)], 0.35)).aps([0])[0]
    assert base == withsmall and 0 < base < 1


def test_ap_guard_rejects_impossible_values():
    with pytest.raises(ScoreError):
        ap([(0.9, True), (0.8, True)], 1)           # two hits for one box
    with pytest.raises(ScoreError):
        detscore.check_unit({"person": 1.19})
    assert ap([], 3) == 0.0 and ap([(0.5, False)], 0) is None


# ------------------------------------------------------------------ the mAP50 bootstrap interval and per-class calibration

def _image_rows(hit, n_images=1):
    """n_images identical images, each with one person box; hit -> the prediction lands on it, else a false alarm."""
    gts = [(0, [10, 10, 40, 40], 30)]
    preds = [(0, [10, 10, 40, 40], 0.9)] if hit else [(0, [200, 200, 230, 230], 0.9)]
    acc = Acc()
    for _ in range(n_images):
        acc.add(score_image(gts, preds, 0.35))
    return acc


def test_bootstrap_interval_contains_the_point_estimate_and_is_deterministic():
    mixed = Acc()
    for hit in [True, True, True, False, True, False, True, True]:
        mixed.add(score_image([(0, [10, 10, 40, 40], 30)],
                              [(0, [10, 10, 40, 40], 0.9)] if hit else [(0, [200, 200, 230, 230], 0.9)], 0.35))
    point = mixed.map50([0])
    boot = mixed.bootstrap_map50([0])
    assert boot is not None and boot["lo"] <= point <= boot["hi"] and boot["lo"] <= boot["median"] <= boot["hi"]
    assert boot["n_boot"] == detscore.BOOTSTRAP_N and boot["seed"] == detscore.BOOTSTRAP_SEED
    assert mixed.bootstrap_map50([0]) == boot   # one fixed seed: the same rows always give the same interval
    assert len(mixed.per_image) == 8 and mixed.per_image[0] == {"tps": {0: [[0.9, 1]]}, "n_gt": {0: 1}}


def test_bootstrap_perfect_predictions_have_a_point_interval_and_empty_has_none():
    boot = _image_rows(True, 6).bootstrap_map50([0])
    assert boot["lo"] == boot["hi"] == boot["median"] == 1.0
    assert boot["n_boot"] == detscore.BOOTSTRAP_N and boot["seed"] == detscore.BOOTSTRAP_SEED and boot["method"]
    assert detscore.bootstrap_map50([], [0]) is None
    assert detscore.bootstrap_map50([{"tps": {}, "n_gt": {}}], [0]) is None
    assert detscore.bootstrap_map50([{"tps": {0: [[0.9, 0]]}, "n_gt": {0: 0}}], [0]) is None


def test_bootstrap_interval_narrows_with_more_images():
    few = _image_rows(True, 2)
    few.add(score_image([(0, [10, 10, 40, 40], 30)], [(0, [200, 200, 230, 230], 0.9)], 0.35))
    few.add(score_image([(0, [10, 10, 40, 40], 30)], [(0, [200, 200, 230, 230], 0.9)], 0.35))
    many = _image_rows(True, 50)
    for _ in range(50):
        many.add(score_image([(0, [10, 10, 40, 40], 30)], [(0, [200, 200, 230, 230], 0.9)], 0.35))
    b_few, b_many = few.bootstrap_map50([0]), many.bootstrap_map50([0])
    assert (b_few["hi"] - b_few["lo"]) > (b_many["hi"] - b_many["lo"])


def test_calibration_bins_match_the_overall_curve_and_split_by_class():
    from detscore import calibration_bins
    assert calibration_bins([]) == (0.0, [])
    ece, bins = calibration_bins([(0.9, True)] * 10)   # says 90%, right always: underconfident by 0.1
    assert ece == pytest.approx(0.1) and bins == [[0.9, 0.9, 1.0, 10]]
    ece, bins = calibration_bins([(0.9, False)] * 10)   # says 90%, right never: 0.9 out
    assert ece == pytest.approx(0.9) and bins == [[0.9, 0.9, 0.0, 10]]
    ece, bins = calibration_bins([(0.9, True)] * 5 + [(0.2, False)] * 5)   # one class honest, one overconfident
    assert ece == pytest.approx(0.5 * 0.1 + 0.5 * 0.2) and len(bins) == 2


# ------------------------------------------------------------------ eval_detector and compare agree

def make_split(root):
    """4 test images, ids 1..4, each filled with value 20*i so the stub can tell them apart. Classes person=0, vehicle=1.
    Includes small ground truth with hits on it, false positives, a low-score duplicate and a wrong-class box."""
    d = root / "test"; d.mkdir(parents=True)
    ims, anns, k = [], [], 1
    gts = {1: [(0, [10, 10, 40, 40]), (1, [60, 10, 70, 18])],                 # person, plus an 8 px vehicle
           2: [(0, [10, 10, 40, 40]), (0, [50, 10, 80, 44])],
           3: [(1, [10, 10, 60, 50]), (0, [70, 5, 76, 11])],                  # vehicle, plus a 6 px person
           4: [(0, [20, 20, 50, 60])]}
    for i in range(1, 5):
        fn = f"t{i}.jpg"; Image.fromarray(np.full((80, 120, 3), 20 * i, np.uint8)).save(d / fn)
        ims.append({"id": i, "file_name": fn, "width": 120, "height": 80})
        for c, (x1, y1, x2, y2) in gts[i]:
            anns.append({"id": k, "image_id": i, "category_id": c, "bbox": [x1, y1, x2 - x1, y2 - y1], "area": 1, "iscrowd": 0}); k += 1
    json.dump({"images": ims, "annotations": anns, "categories": [{"id": 0, "name": "person"}, {"id": 1, "name": "vehicle"}]}, open(d / "_annotations.coco.json", "w"))
    preds = {str(20 * 1): [[0, [10, 10, 40, 40], 0.9], [1, [60, 10, 70, 18], 0.8], [1, [90, 40, 110, 70], 0.5]],
             str(20 * 2): [[0, [10, 10, 40, 40], 0.95], [0, [11, 10, 41, 41], 0.4], [0, [50, 10, 80, 44], 0.3], [1, [50, 10, 80, 44], 0.6]],
             str(20 * 3): [[1, [10, 10, 60, 50], 0.7], [0, [70, 5, 76, 11], 0.9], [0, [100, 50, 110, 60], 0.2]],
             str(20 * 4): [[0, [20, 20, 50, 60], 0.45], [0, [0, 0, 15, 15], 0.4]]}
    pf = root / "preds.json"; json.dump(preds, open(pf, "w"))
    return pf


def run_py(script, *args, env):
    r = subprocess.run([sys.executable, os.path.join(GYM, script), *map(str, args)], capture_output=True, text=True, env=env)
    assert r.returncode == 0, r.stdout[-3000:] + r.stderr[-3000:]
    return r.stdout


def make_run(root, resolution):
    run = root / "run"; run.mkdir()
    (run / "checkpoint_best_total.pth").write_bytes(b"stub")
    json.dump({"size": "small", "resolution": resolution}, open(run / "config.json", "w"))
    return run


def test_eval_detector_and_compare_give_identical_scores(tmp_path):
    pf = make_split(tmp_path / "coco"); data = tmp_path / "coco"; run = make_run(tmp_path, 640)
    log = tmp_path / "stub.log"
    env = dict(os.environ, PYTHONPATH=STUB, STUB_PREDS=str(pf), STUB_LOG=str(log))
    env.pop("HJ_URL", None); env.pop("HJ_RUNNER_TOKEN", None)
    out = tmp_path / "ev"
    run_py("eval_detector.py", "--data", data, "--split", "test", "--ckpt", run, "--size", "small", "--no-publish", "--replay", "0", "--out", out, env=env)
    ev = json.load(open(out / "eval.json"))
    cmap = tmp_path / "map.yaml"
    cmap.write_text("model_classes: [person, vehicle]\nclass_offset: 0\nmap: {person: person, vehicle: vehicle}\n")
    cfg = tmp_path / "models.yaml"
    cfg.write_text(f"data: {data}\nsplit: test\nconf: 0.35\nmodels:\n  - {{name: ours, path: {run}, rfdetr_size: small, classmap: {cmap}}}\n")
    cout = tmp_path / "cmp"
    run_py("compare.py", "--config", cfg, "--out", cout, env=env)
    cj = json.load(open(cout / "compare.json"))["models"][0]
    assert ev["map50"] == cj["own"]["map50"], (ev["map50"], cj["own"]["map50"])
    for cls, v in cj["own"]["by_class"].items():
        assert ev["ap50"][cls] == v["ap50"]
    assert ev["scorer"]["version"] == detscore.SCORER_VERSION == json.load(open(cout / "compare.json"))["scorer"]["version"]
    assert 0 < ev["map50"] <= 1
    # both loaded the checkpoint at the run's 640, not the class default 512
    sizes = [json.loads(l)["resolution"] for l in log.read_text().splitlines()]
    assert sizes and set(sizes) == {640}, sizes
    assert ev["inference"]["resolution_source"] == "run config.json" and cj["inference"]["resolution"] == 640


def test_compare_flags_a_guessed_input_size(tmp_path):
    pf = make_split(tmp_path / "coco"); data = tmp_path / "coco"
    ck = tmp_path / "loose.pth"; ck.write_bytes(b"stub")   # no run folder, nothing says what size it was trained at
    env = dict(os.environ, PYTHONPATH=STUB, STUB_PREDS=str(pf))
    cmap = tmp_path / "map.yaml"
    cmap.write_text("model_classes: [person, vehicle]\nclass_offset: 0\nmap: {person: person, vehicle: vehicle}\n")
    cfg = tmp_path / "models.yaml"
    cfg.write_text(f"data: {data}\nsplit: test\nmodels:\n  - {{name: ours, path: {ck}, rfdetr_size: small, classmap: {cmap}}}\n")
    run_py("compare.py", "--config", cfg, "--out", tmp_path / "o", env=env)
    md = (tmp_path / "o" / "compare.md").read_text()
    assert "class default input size" in md and "UNVERIFIED" not in md.split("## Notes")[0]


# ------------------------------------------------------------------ inference path and providers

def test_optimized_inference_falls_back_cleanly():
    import rfdetr_load

    class Plain:
        def predict(self, img, threshold=0.5):
            return "plain"

    class Broken(Plain):
        def inference(self, compile=True):
            raise RuntimeError("cuda graph capture failed")

    class Works(Plain):
        def inference(self, compile=True):
            return types.SimpleNamespace(predict=lambda img, threshold=0.5: "fast")

    assert rfdetr_load._optimize(Plain(), quiet=True)[1] == "eager"
    pred, mode = rfdetr_load._optimize(Broken(), quiet=True)
    assert mode == "eager" and pred(None, threshold=0.1) == "plain"
    pred, mode = rfdetr_load._optimize(Works(), quiet=True)
    assert mode == "inference(compile)" and pred(None, threshold=0.1) == "fast"


def test_onnx_provider_order_and_reporting(monkeypatch):
    import compare
    started = []

    class Sess:
        def __init__(self, path, providers=None):
            names = [p if isinstance(p, str) else p[0] for p in providers]
            started.append(names)
            if names[0] == "TensorrtExecutionProvider":
                raise RuntimeError("no libnvinfer")
            self.names = names
        def get_providers(self): return self.names
        def get_inputs(self): return [types.SimpleNamespace(name="x", shape=[1, 3, 640, 640], type="tensor(float)")]
        def get_outputs(self): return [types.SimpleNamespace(name="dets"), types.SimpleNamespace(name="labels")]

    for avail, want_first in ((["TensorrtExecutionProvider", "CUDAExecutionProvider", "CPUExecutionProvider"], "cuda"), (["CPUExecutionProvider"], "cpu")):
        started.clear()
        monkeypatch.setitem(sys.modules, "onnxruntime", types.SimpleNamespace(get_available_providers=lambda a=avail: a, InferenceSession=Sess))
        r = compare.OrtRunner("m.onnx")
        assert r.device == want_first and r.input_size() == 640
        assert r.providers[0].lower().startswith(want_first)
    assert started[-1] == ["CPUExecutionProvider"]


def test_optimized_path_is_dropped_when_it_disagrees_with_plain_predict(monkeypatch):
    import rfdetr_load

    def det(boxes):
        return types.SimpleNamespace(xyxy=[b[0] for b in boxes], class_id=[b[1] for b in boxes], confidence=[b[2] for b in boxes])

    plain = lambda img, threshold=0.5: det([([10, 10, 50, 50], 0, 0.9)])
    same = lambda img, threshold=0.5: det([([10.2, 10, 50, 50.1], 0, 0.9)])
    off = lambda img, threshold=0.5: det([([30, 10, 70, 50], 0, 0.9)])
    assert rfdetr_load._same_output(same, plain, None)[0]
    assert not rfdetr_load._same_output(off, plain, None)[0]
    def boom(*a, **k):
        raise RuntimeError("x")
    assert not rfdetr_load._same_output(boom, plain, None)[0]


def test_pr_curve_matches_ap_inputs_and_is_capped():
    tps = [(0.9, True), (0.8, False), (0.7, True), (0.6, True)]
    c = detscore.pr_curve(tps, 4)
    assert c[0] == [0.25, 1.0, 0.9] and c[-1] == [0.75, 0.75, 0.6]
    assert detscore.pr_curve([], 0) is None
    many = [(1 - i / 1000, i % 3 != 0) for i in range(500)]
    big = detscore.pr_curve(many, 400, points=41)
    assert len(big) == 41 and big[-1][0] == round(sum(ok for _, ok in many) / 400, 4)
    assert all(a[2] >= b[2] for a, b in zip(big, big[1:]))


def test_prediction_matching_valid_gt_is_not_stolen_by_overlapping_small_gt():
    gts = [(0, [0, 0, 25, 25], 25), (0, [0, 0, 22, 22], 8)]
    preds = [(0, [0, 0, 23, 23], 0.9)]
    r = score_image(gts, preds, conf=0.3, iou_thr=0.5, min_px=12)
    assert r["ap"] == [(0, 0.9, True)]
    assert r["used"] == [True] and r["fa"] == 0
    assert Acc().add(r).aps([0]) == {0: 1.0}


def test_rfdetr_onnx_preprocess_uses_tensor_resize_before_normalization():
    import compare

    # A 2x2 image resized to 3x3 with align_corners=False / antialias=False
    # has these half-pixel bilinear values. Resizing uint8 with PIL/OpenCV differs.
    plane = np.array([[0, 100], [200, 255]], dtype=np.uint8)
    rgb = np.stack([plane, plane, plane], axis=-1)
    blob = compare.blob_squash(rgb, 3, "imagenet")
    assert blob.shape == (1, 3, 3, 3) and blob.dtype == np.float32
    restored = blob[0].transpose(1, 2, 0) * compare._STD + compare._MEAN
    restored = restored * 255.0
    expected = np.array([[0, 50, 100], [100, 138.75, 177.5], [200, 227.5, 255]], dtype=np.float32)
    np.testing.assert_allclose(restored, np.repeat(expected[:, :, None], 3, axis=2), atol=2e-4)

    # When torch is present, also compare against the reference interpolate operator.
    try:
        import torch
        import torch.nn.functional as F
    except ImportError:
        return
    ref = torch.from_numpy(rgb.copy()).permute(2, 0, 1).float().div(255).unsqueeze(0)
    ref = F.interpolate(ref, size=(3, 3), mode="bilinear", align_corners=False)
    ref = (ref - torch.tensor([0.485, 0.456, 0.406]).view(1, 3, 1, 1)) / torch.tensor([0.229, 0.224, 0.225]).view(1, 3, 1, 1)
    np.testing.assert_allclose(blob, ref.numpy(), atol=2e-6)
