import json
import os
from pathlib import Path
import subprocess
import sys
from types import SimpleNamespace

from PIL import Image
import pytest

import detscore
import eval_detector
import field
import real_photo_benchmark as rb
import v6_coco
from test_train_eval_stub import STUB, coco_set, env_for, hub


def dump(path, obj):
    path.write_text(json.dumps(obj))


@pytest.fixture
def ex(tmp_path):
    # Real v6 format, deliberately non-COCO annotation IDs and missing three FSP classes.
    source, data, run = [tmp_path / s for s in ("slice", "train_data", "candidate")]
    run.mkdir()
    photo_dir = tmp_path / "originals" / "val2017"
    photo_dir.mkdir(parents=True)
    idx = {}
    for i, c in enumerate(rb.MAP, 1):
        fn = f"{i:012d}.jpg"
        Image.new("RGB", (40, 35), (i, i, i)).save(photo_dir / fn)
        idx[i] = {"file": fn, "width": 40, "height": 35, "license": 2, "coco_url": "private-url-not-for-evidence",
                  "anns": [(c, [2, 4, 20, 20])]}
    counts = v6_coco.write_split(str(source), "test", "val2017", idx, list(idx), str(photo_dir.parent))
    dump(source / "dataset_card.json", v6_coco.card("val-slice", {"test": counts}, 42))
    fps = {}
    for sp in ("train", "valid"):
        d = data / sp
        d.mkdir(parents=True)
        img = d / "internal-camera-name.jpg"
        Image.new("RGB", (40, 35), "red" if sp == "train" else "black").save(img)
        dump(d / "_annotations.coco.json", {"images": [{"id": 1, "file_name": img.name}],
             "categories": [{"id": i, "name": c} for i, c in enumerate(rb.CLASSES)], "annotations": []})
        dump(d / "_manifest.jsonl", {"file": img.name, "source": "coco2017", "session": "coco2017:000000000999",
                                     "sha256": rb.file_sha(img)})
        fps[sp] = {"sha256": detscore.test_set_fingerprint(d)[0]}
    ck = run / "checkpoint_best_total.pth"
    ck.write_bytes(b"candidate")
    parent = tmp_path / "actual-init" / "checkpoint_best_total.pth"
    parent.parent.mkdir()
    parent.write_bytes(b"init-weights")
    dump(parent.parent / "config.json", {"size": "small", "resolution": 512, "source": "synthetic"})
    fps["test"] = {"sha256": "de" * 32}
    ev = {"checkpoint": ck.name, "checkpoint_sha256": rb.file_sha(ck), "label": "SIM", "split": "test",
          "test_set_sha256": fps["test"]["sha256"], "class_offset": 0,
          "map50": .1234, "ap50": {"person": .4321}, "recall": dict.fromkeys(rb.CLASSES, .6)}
    dump(run / "eval.json", ev)
    expected_before = run / "baseline-actual-init"
    expected_before.mkdir()
    dump(expected_before / "eval.json", {**ev, "checkpoint_sha256": rb.file_sha(parent)})
    dump(run / "config.json", {"init": str(parent), "data": str(data), "dataset_fingerprints": fps,
                               "size": "small", "resolution": 768})
    return SimpleNamespace(run=run, data=data, source=source, ck=ck, parent=parent,
                           out=run / "real-coco-val" / "evidence.json")


def detector(ex, calls):
    def load(path, **kw):
        seen = []
        calls.append((Path(path), kw, seen))

        def predict(image, threshold):
            image_id = image.getpixel((0, 0))[0]
            seen.append((image_id, threshold))
            c = rb.MAP[list(rb.MAP)[image_id - 1]]
            if Path(path) == ex.parent:
                return SimpleNamespace(xyxy=[], class_id=[], confidence=[])
            # Full IoU for all but dog; IoU 0.65 for dog. Robot is never a measured COCO FP.
            extent = 15 if c == "animal" else 22
            return SimpleNamespace(xyxy=[[2, 4, extent, 24], [0, 0, 1, 1]], class_id=[rb.CLASSES.index(c), 2],
                                   confidence=[.9, .8])
        cfg = SimpleNamespace(resolution=kw["resolution"], class_names=list(rb.CLASSES))
        return predict, {"resolution": kw["resolution"], "mode": "eager", "model": SimpleNamespace(model_config=cfg)}
    return load


def bench(ex, calls=None, load=None):
    return rb.run_benchmark(ex.run, ex.source, load=load or detector(ex, calls if calls is not None else []))


def test_independent_paired_scores(ex, tmp_path):
    calls = []
    report = bench(ex, calls)
    assert report["status"] == "done", report
    assert len(calls) == 2 and [c[0] for c in calls] == [ex.parent, ex.ck]
    assert calls[0][1:] == calls[1][1:]  # input pixels, order, confidence floor, resolution, class count, eager backend
    assert calls[0][1]["resolution"] == 768 and len(calls[0][2]) == 7
    assert report["support"] == {"person": 1, "vehicle": 2, "clutter": 3, "animal": 1}
    assert report["unsupported_classes"] == ["robot", "anomaly", "fence_damage"]
    c, p = report["candidate"], report["parent"]
    assert c["ap50"] == dict.fromkeys(rb.COVERED, 1) and p["ap50"] == dict.fromkeys(rb.COVERED, 0)
    assert c["map50"] == 1 and c["map50_95"] == pytest.approx(.85) and c["predictions_above_floor"]["robot"] == 7
    assert report["delta"]["map50"] == 1 and report["delta"]["map50_95"] == c["map50_95"]
    assert report["test_set_sha256"] == detscore.test_set_fingerprint(ex.source / "test")[0]
    assert p["checkpoint_sha256"] == rb.file_sha(ex.parent) and c["checkpoint_sha256"] == rb.file_sha(ex.ck)
    text = ex.out.read_text()
    assert json.loads(text)["summary"] == report["summary"] and "4/7" in report["summary"]
    assert not any(v in text for v in (str(tmp_path), ".jpg", ".pth", "private-url", "actual-init", "internal-camera"))
    assert not (ex.out.stat().st_mode & 0o077)


@pytest.mark.parametrize("change,status", [("missing_parent", "skipped"), ("coco_init", "skipped"),
                         ("changed_parent", "failed"), ("missing_eval", "skipped"), ("changed_candidate", "failed")])
def test_one_missing_model_keeps_the_other_and_clears_stale_delta(ex, change, status):
    assert bench(ex)["status"] == "done"
    if change == "missing_parent":
        ex.parent.unlink()
    elif change == "coco_init":
        dump(ex.run / "config.json", {**rb.read(ex.run / "config.json"), "init": "coco"})
    elif change == "changed_parent":
        ex.parent.write_bytes(b"replaced-after-training")
    elif change == "missing_eval":
        (ex.run / "eval.json").unlink()
    else:
        ex.ck.write_bytes(b"replaced-after-eval")
    calls = []
    r = bench(ex, calls)
    bad = "candidate" if change in {"missing_eval", "changed_candidate"} else "parent"
    assert r["status"] == r[bad]["status"] == status and "map50" not in r[bad]
    assert json.loads(ex.out.read_text())["delta"] is None and len(calls) == 1


@pytest.mark.parametrize("mode", ["id", "bytes", "unbound_train_fingerprint", "train_pixels", "train_class_order"])
def test_overlap_uses_original_coco_id_and_actual_bytes(ex, mode):
    d = ex.data / "valid"
    m = d / "_manifest.jsonl"
    row = rb.read(m)
    if mode == "id":
        row["session"] = "coco2017:000000000001"  # hf_rehearsal/merge strips the original COCO ID field
    if mode == "bytes":
        (d / row["file"]).write_bytes((ex.source / "test" / "000000000007.jpg").read_bytes())
        row["sha256"] = rb.file_sha(d / row["file"])
    if mode == "train_pixels":
        (d / row["file"]).write_bytes(b"changed")
    if mode == "train_class_order":
        a = rb.read(d / "_annotations.coco.json")
        a["categories"][1]["name"] = "robot"
        dump(d / "_annotations.coco.json", a)
    row["private_description"] = "not-for-publication"
    dump(m, row)
    if mode != "unbound_train_fingerprint":
        cfg = rb.read(ex.run / "config.json")
        cfg["dataset_fingerprints"]["valid"]["sha256"] = detscore.test_set_fingerprint(d)[0]
        dump(ex.run / "config.json", cfg)
    calls = []
    r = bench(ex, calls)
    assert r["status"] == "failed" and r["delta"] is None and not calls and "not-for-publication" not in ex.out.read_text()
    if mode in {"id", "bytes"}:
        assert r["overlap"]["valid"]["id_overlap" if mode == "id" else "sha256_overlap"] == 1


@pytest.mark.parametrize("mode", ["missing_photo", "missing_manifest", "wrong_split", "missing_support",
                                  "unknown_category", "dangling_annotation", "wrong_dimensions", "private", "field_override"])
def test_incomplete_or_private_slice_never_becomes_a_paired_score(ex, mode, monkeypatch):
    d = ex.source / "test"
    a = rb.read(d / "_annotations.coco.json")
    if mode == "missing_photo":
        (d / a["images"][0]["file_name"]).unlink()
    elif mode == "missing_manifest":
        (d / "_manifest.jsonl").unlink()
    elif mode == "wrong_split":
        m = d / "_manifest.jsonl"
        m.write_text(m.read_text().replace("val2017", "train2017"))
    elif mode == "private":
        (d / "CONFIDENTIAL").touch()
    elif mode == "field_override":
        monkeypatch.setenv("FSP_SOURCE", "FIELD")
    else:
        if mode == "missing_support":
            a["annotations"][-1]["bbox"][3] = 5
        elif mode == "unknown_category":
            a["annotations"][-1]["category_id"] = 100
        elif mode == "dangling_annotation":
            a["annotations"][-1]["image_id"] = -1
        elif mode == "wrong_dimensions":
            a["images"][-1]["width"] += 1
        dump(d / "_annotations.coco.json", a)
    r = bench(ex)
    assert r["status"] == "failed" and r["delta"] is None and "map50" not in ex.out.read_text()


def test_failure_redacts_library_errors_and_does_not_inhibit_other_role(ex):
    good = detector(ex, [])

    def load(path, **kw):
        if Path(path) == ex.parent:
            raise RuntimeError("secret.site /private/model.pth")
        return good(path, **kw)

    r = bench(ex, load=load)
    assert r["parent"]["status"] == "failed" and r["candidate"]["map50"] == 1 and r["delta"] is None
    assert "secret.site" not in ex.out.read_text() and ".pth" not in ex.out.read_text()


def test_legacy_v10_uses_only_checkpoint_bound_external_class_offsets(ex):
    for path in (ex.run / "eval.json", ex.run / "baseline-actual-init" / "eval.json"):
        e = rb.read(path)
        del e["class_offset"]
        dump(path, e)
    calls = []
    assert bench(ex, calls)["status"] == "skipped" and not calls
    before = rb.run_benchmark(ex.run, ex.source, offset=0, load=detector(ex, []))
    assert before["status"] == "done" and before["offset_evidence"] == ["explicit"]
    md = {"file_sha256": rb.file_sha(ex.ck), "class_offset": 1, "arch": "rfdetr", "model_classes": rb.CLASSES}
    cmp = {"label": "SIM", "split": "test", "test_set_sha256": "de"*32, "models": [md]}
    p = ex.run / "compare" / "compare.json"
    p.parent.mkdir()
    dump(p, cmp)
    def one_based(path, **kw):
        predict, info = detector(ex, [])(path, **kw)
        def fixed(img, threshold):
            ds = predict(img, threshold)
            ds.class_id = [v + 1 for v in ds.class_id]
            return ds
        return fixed, info
    r = bench(ex, load=one_based)
    assert r["status"] == "done" and r["candidate"]["map50"] == 1 and r["offset_evidence"] == ["SIM compare"]
    assert r["protocol"]["prediction_id_offset"] == 1 and r["protocol_sha256"] != before["protocol_sha256"]
    cmp["models"].append({**md, "file_sha256": rb.file_sha(ex.parent), "class_offset": 0})
    dump(p, cmp)
    assert bench(ex, calls)["status"] == "failed" and not calls
    cmp["test_set_sha256"] = "df"*32
    dump(p, cmp)
    assert bench(ex, calls)["status"] == "skipped" and not calls


@pytest.mark.parametrize("failure_mode", ["unmapped_id", "input_size_mismatch", "class_order_mismatch", "stock_head", "malformed_predictions", "non_finite_scores"])
def test_invalid_inference_contract_does_not_report_metrics(ex, failure_mode):
    def invalid(path, **kw):
        def predict(image, threshold):
            return SimpleNamespace(class_id=[14 if failure_mode == "unmapped_id" else 0],
                                   xyxy=[] if failure_mode == "malformed_predictions" else [[0, 0, 7, 7]],
                                   confidence=[float("nan") if failure_mode == "non_finite_scores" else .85])
        cfg = SimpleNamespace(resolution=512 if failure_mode == "input_size_mismatch" else kw["resolution"],
                              num_classes=90 if failure_mode == "stock_head" else 7,
                              class_names=list(reversed(rb.CLASSES)) if failure_mode == "class_order_mismatch" else rb.CLASSES)
        return predict, {"resolution": kw["resolution"], "mode": "eager", "model": SimpleNamespace(model_config=cfg)}
    r = bench(ex, load=invalid)
    assert r["status"] == "failed" and r["delta"] is None and not any("map50" in r[k] for k in ("parent", "candidate"))


def test_interrupted_retry_cannot_be_mistaken_for_prior_success(ex):
    assert bench(ex)["status"] == "done"
    def interrupted(*a, **kw):
        raise KeyboardInterrupt
    with pytest.raises(KeyboardInterrupt):
        bench(ex, load=interrupted)
    state = rb.read(ex.out)
    assert state["status"] == "running" and state["delta"] is None and state["candidate"] is None
    assert bench(ex)["status"] == "done"


def test_standalone_with_real_loader_interface(ex):
    env = dict(os.environ, PYTHONPATH=STUB, STUB_LOG=str(ex.run / "loads"), PYTHONDONTWRITEBYTECODE="1")
    proc = subprocess.run([sys.executable, rb.__file__, "--run", str(ex.run), "--source", str(ex.source)],
                          text=True, capture_output=True, env=env)
    assert proc.returncode == 0, proc.stdout + proc.stderr
    assert "4/7" in proc.stdout and [json.loads(l)["resolution"] for l in (ex.run / "loads").read_text().splitlines()] == [768, 768]
    assert rb.read(ex.out)["delta"]["map50"] == 0  # equal independently measured scores, not missing scores
    assert rb.main(["--run", str(ex.run), "--source", str(ex.run / "not-installed")]) == 3
    assert rb.read(ex.out)["candidate"] is None


@pytest.mark.parametrize("condition,expected", [("valid", "done"), ("missing", "skipped"), ("private", "failed")])
def test_full_shell_block_preserves_stage_outcomes_and_reports_no_paths(ex, condition, expected):
    gym = Path(rb.__file__).parent
    script = (gym / "fsp_full.sh").read_text().split("# ---- 1b.", 1)[1].split("# ---- 1c.", 1)[0].split("\n", 1)[1]
    source = ex.source if condition != "missing" else ex.source / "absent"
    if condition == "private":
        (ex.data / "valid" / "CONFIDENTIAL").touch()
    prefix = """set -eu
P() { if [ "$1" = stage ]; then printf 'stage %s %s\\n' "$3" "$4"; fi; }
hb_start() { :; }
hb_stop() { :; }
"""
    env = dict(os.environ, GYM=str(gym), DET=str(ex.run), REAL_VAL_SRC=str(source), PY=sys.executable,
               FULL_DIR=str(ex.run.parent), PYTHONPATH=STUB)
    run = subprocess.run(["bash", "-c", prefix + script], env=env, capture_output=True, text=True)
    assert run.returncode == 0, run.stderr
    assert "stage real_photo start" in run.stdout and "stage real_photo " + expected in run.stdout
    assert rb.read(ex.out)["status"] == expected


def test_public_photos_never_post_replay_or_synthetic_scores_even_with_hub_credentials(tmp_path, hub):
    url, got = hub
    data = coco_set(tmp_path / "photos")
    ck = tmp_path / "candidate.pth"
    ck.write_bytes(b"test")
    dump(data / "dataset_card.json", {"source": "public-photos"})
    out = tmp_path / "eval"
    args = [sys.executable, eval_detector.__file__, "--data", str(data), "--ckpt", str(ck), "--post-field",
            "--run-id", "run-x", "--replay", "10", "--out", str(out)]
    proc = subprocess.run(args, text=True, capture_output=True, env=env_for(data, url))
    assert proc.returncode == 0, proc.stdout + proc.stderr
    ev = rb.read(out / "eval.json")
    assert ev["label"] == "REAL-PUBLIC" and ev["source"] == "public-real" and not got
    eval_detector.publish_hub(None, ev, "backfill", "run-x")  # no hub calls on the backfill path either
    assert eval_detector.publish_replay(None, None, data / "test", [{}], {}) is None
    dump(data / "dataset_card.json", {"label": "FIELD", "source": "public-real"})
    assert field.label_of(data) == "FIELD"
    dump(data / "dataset_card.json", {"source": "synthetic"})
    (data / "CONFIDENTIAL").touch()
    proc = subprocess.run(args, text=True, capture_output=True, env=env_for(data, url))
    assert proc.returncode == 0 and not got
    eval_detector.publish_hub(None, rb.read(out / "eval.json"), "backfill", "run-x")


def test_mixed_replay_requires_individual_synthetic_provenance(tmp_path):
    root = tmp_path / "mix"
    split = root / "valid"
    split.mkdir(parents=True)
    dump(root / "dataset_card.json", {"source": "mixed", "label": "SIM"})
    assert field.replayable_files(split) == set()
    rows = [{"file": "sim.jpg", "source": "synthetic"}, {"file": "real.jpg", "source": "coco2017"}]
    man = split / "_manifest.jsonl"
    man.write_text("\n".join(map(json.dumps, rows)))
    assert field.replayable_files(split) == {"sim.jpg"}
    Image.new("RGB", (4, 4), "red").save(split / "sim.jpg")
    # real.jpg intentionally doesn't exist: this must not even open it, let alone upload it.
    frames = [{"file": name, "cond": {}, "gt": [], "misses": 0, "false_alarms": 0} for name in ("real.jpg", "sim.jpg")]
    blobs = []
    hub = SimpleNamespace(blob=lambda *args: blobs.append(args))
    args = SimpleNamespace(replay=5, model_id="test", run_id="run-x", conf=.35, iou=.5)
    eval_detector.publish_replay(hub, args, split, frames, {0: "person"})
    assert len(blobs) == 2 and len(json.loads(blobs[-1][1])["frames"]) == 1
    man.write_text(man.read_text() + "\n" + json.dumps({"file": "real.jpg", "source": "synthetic"}))
    assert field.replayable_files(split) == set()
    man.write_text("\n".join(map(json.dumps, rows)))
    dump(root / "dataset_card.json", {"source": "mixed", "merge_provenance": {"privacy_inherited": True}})
    assert field.confidential(root) and field.replayable_files(split) == set()
