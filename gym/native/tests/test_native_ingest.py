"""Tests on SYNTHETIC fixtures (tests/synth.py). They prove the code does what this file says on files built from UBR's
description; they prove nothing about the real files, whose field names are unconfirmed."""
import gzip
import hashlib
import json
import os
import shutil
import subprocess
import sys

import pytest

import synth
from native import cli, ingest, parsers, score
from native.classes import CLASSES, class_from
from native.common import KeyLog, ReadStats, clopper_pearson, iter_jsonl, jpeg_size, parse_wall
from native.timeline import ClockMap

needs_ffmpeg = pytest.mark.skipif(not synth.have_ffmpeg(), reason="ffmpeg/ffprobe not installed")


def tree_hash(root):
    h = hashlib.sha256()
    for d, _, fs in sorted(os.walk(root)):
        for f in sorted(fs):
            p = os.path.join(d, f)
            h.update(p.encode())
            h.update(open(p, "rb").read())
    return h.hexdigest()


@pytest.fixture(scope="module")
def day(tmp_path_factory):
    root = tmp_path_factory.mktemp("synthetic-in")
    return synth.make_day(str(root), with_video=synth.have_ffmpeg())


@pytest.fixture(scope="module")
def result(day, tmp_path_factory):
    out = tmp_path_factory.mktemp("synthetic-out") / "out"
    before = tree_hash(day)
    rep = ingest.run(day, str(out), ring_timeline="all")
    assert tree_hash(day) == before, "the ingest must not modify the input folder"
    return rep, str(out)


def timeline(out):
    return [json.loads(l) for l in open(os.path.join(out, "timeline.jsonl"))]


# ------------------------------------------------------------------ basics
def test_class_order_is_the_ten_from_ubr():
    assert CLASSES == ["person", "person_lying", "backpack", "handbag", "suitcase", "dog", "car", "truck", "box", "object"]
    assert class_from(1) == (1, "person_lying") and class_from("Person-Lying")[0] == 1 and class_from(10) == (None, None)


def test_clopper_pearson_known_values():
    lo, hi = clopper_pearson(8, 10)
    assert abs(lo - 0.4439) < 1e-3 and abs(hi - 0.9748) < 1e-3
    lo, hi = clopper_pearson(0, 10)
    assert lo == 0.0 and abs(hi - 0.3085) < 1e-3
    assert clopper_pearson(0, 0) == (None, None)
    scipy_stats = pytest.importorskip("scipy.stats")
    for k, n in [(3, 50), (49, 50), (1, 2)]:
        r = scipy_stats.binomtest(k, n).proportion_ci(confidence_level=0.95, method="exact")
        lo, hi = clopper_pearson(k, n)
        assert abs(lo - r.low) < 1e-6 and abs(hi - r.high) < 1e-6


def test_wall_parsing():
    assert parse_wall(None) is None and parse_wall(12.5) is None            # an unset clock is not a wall time
    assert parse_wall("2026-12-10T10:00:00Z") == parse_wall(1796896800.0) == parse_wall(1796896800000)


def test_jpeg_size_header_only():
    assert jpeg_size(synth.jpeg(480, 360)) == (480, 360) and jpeg_size(b"nope") is None


# ------------------------------------------------------------------ inventory and validation
def test_inventory_lists_files_with_hashes(result, day):
    rep, _ = result
    kinds = rep["totals"]["by_kind"]
    assert kinds["ring"] == 3 and kinds["detections"] == 1 and kinds["events"] == 1 and kinds["bundle"] == 1
    for f in rep["files"]:
        p = os.path.join(day, f["path"])
        assert f["sha256"] == hashlib.sha256(open(p, "rb").read()).hexdigest()
        assert f["bytes"] == os.path.getsize(p)


def test_report_files_exist_and_text_has_no_em_dash(result):
    _, out = result
    for name in ("ingest_report.json", "ingest_report.txt", "timeline.jsonl", "clip_plan.json", "dataset_card.md", "dataset_card.json"):
        assert os.path.exists(os.path.join(out, name)), name
    txt = open(os.path.join(out, "ingest_report.txt")).read()
    assert "SYNTHETIC" in txt and "\u2014" not in txt and "Nothing was uploaded" in txt


def test_time_span_per_boot_and_gaps(result):
    rep, _ = result
    a = rep["boots"][synth.BOOT_A]
    assert a["first_mono_s"] == pytest.approx(1000.0) and a["last_mono_s"] == pytest.approx(1059.9, abs=0.2)
    gaps = a["streams"]["ring.odom"]["gaps"]
    assert len(gaps) == 1 and gaps[0]["gap_s"] == pytest.approx(12.1, abs=0.2)
    assert a["streams"]["ring.imu"]["n_gaps"] == 0
    assert synth.BOOT_B in rep["boots"] and rep["boots"][synth.BOOT_B]["first_mono_s"] == pytest.approx(5.0)


def test_truncated_gzip_and_bad_json_are_tolerated(result):
    rep, _ = result
    f = next(x for x in rep["files"] if x["path"] == "seg-0003.ndjson.gz")
    assert f["read"]["truncated"] and f["records"] > 0
    ev = next(x for x in rep["files"] if x["path"] == "events.jsonl")
    assert ev["read"]["bad_json"] == 1 and ev["records"] == 3
    assert any("not valid JSON" in a for a in rep["anomalies"]) and any("gzip ended early" in a for a in rep["anomalies"])


def test_every_unknown_key_is_logged(result):
    rep, _ = result
    keys = {(u["kind"], u["key"]) for u in rep["unknown_keys"]}
    assert ("detections", "unexpected_new_field") in keys and ("detections", "synthetic") in keys
    assert ("events", "extra_field") in keys and ("bundle.manifest", "trigger") in keys
    assert ("ring.odom", "x") in keys and ("status", "battery_v") in keys
    assert all("example" in u for u in rep["unknown_keys"])


def test_detections_summary(result):
    rep, _ = result
    d = rep["detections"]
    assert d["lines"] == 650 and d["model_sha256"] == {synth.MODEL: 650} and d["frame_size"] == {"1280x720": 650}
    assert d["ts_null_lines"] == 100 and d["class_counts"] == {"person": 100}
    assert d["frame_t_minus_mono_s"]["median"] == pytest.approx(-0.03)


# ------------------------------------------------------------------ timeline
def test_timeline_orders_by_boot_and_mono_never_wall(result):
    rep, out = result
    tl = timeline(out)
    per_boot = {}
    seq = []
    for e in tl:
        if not seq or seq[-1] != e["boot_id"]:
            seq.append(e["boot_id"])
        per_boot.setdefault(e["boot_id"], []).append(e["mono_s"])
    assert len(seq) == 2, "boots must be contiguous tracks, not interleaved on mono_s"
    for b, v in per_boot.items():
        assert v == sorted(v)
    ev = [e for e in tl if e["source"] == "events" and e["boot_id"] == synth.BOOT_A]
    assert [e["mono_s"] for e in ev] == [1011.0, 1022.0]     # the 1011 line has a ts one hour EARLIER than its mono says
    assert [e["order"] for e in tl] == list(range(len(tl)))


def test_wall_time_only_after_sync(result):
    _, out = result
    tl = [e for e in timeline(out) if e["source"] == "detections" and e["boot_id"] == synth.BOOT_A]
    before = [e for e in tl if e["mono_s"] < synth.SYNC_A]
    after = [e for e in tl if e["mono_s"] >= synth.SYNC_A]
    assert before and all(e["wall_utc"] is None for e in before)
    assert after and all(e["wall_utc"] for e in after)
    ring_early = [e for e in timeline(out) if e["source"] == "ring" and e["boot_id"] == synth.BOOT_A and e["mono_s"] < synth.SYNC_A]
    assert ring_early and all(e["wall_utc"] is None for e in ring_early)


def test_boot_order_from_wall_estimate_not_mono(result):
    rep, _ = result
    assert list(rep["boots"])[:2] == [synth.BOOT_A, synth.BOOT_B]      # B has the smaller mono clock but the later wall start


def test_clock_map_median_and_spread():
    c = ClockMap()
    for m, w in [(10, 1_000_000_110.0), (20, 1_000_000_120.0), (30, 1_000_000_130.5)]:
        c.add("b", m, w)
    c.finalize()
    assert c.boots["b"]["offset_s"] == pytest.approx(1_000_000_100.0) and c.boots["b"]["spread_s"] == pytest.approx(0.5)
    assert c.wall("b", 5) is None and c.wall("b", 10) == pytest.approx(1_000_000_110.0) and c.wall("other", 10) is None


# ------------------------------------------------------------------ bundles
def test_incident_bundle(result):
    rep, _ = result
    inc = rep["incidents"][0]
    m = inc["manifest"]
    assert m["boot_id"] == synth.BOOT_A and m["uptime_s_at_trigger"] == 1025.0 and m["clock_set"] is True
    assert (m["pre_s"], m["post_s"]) == (30.0, 15.0) and m["window_from"].startswith("default")
    assert inc["jpegs"] == 3 and any("larger than 480x360" in a for a in rep["anomalies"])
    assert rep["boots"][synth.BOOT_A]["clock"]["bases"] == ["incident clock_set", "ts"]


def test_bundle_without_clock_set_gives_no_wall_time(tmp_path):
    p = str(tmp_path / "b.tar")
    synth.make_bundle(p, clock_set=False, oversize=False)
    b = parsers.parse_bundle(p, KeyLog())
    assert b["ok"] and b["manifest"]["clock_set"] is False


def test_bundle_is_never_extracted_and_unsafe_names_skipped(tmp_path):
    import io, tarfile
    p = str(tmp_path / "evil.tar")
    with tarfile.open(p, "w") as t:
        for name, data in [("manifest.json", b'{"boot_id":"x","uptime_s_at_trigger":1}'), ("../escape.jpg", synth.jpeg(10, 10))]:
            ti = tarfile.TarInfo(name)
            ti.size = len(data)
            t.addfile(ti, io.BytesIO(data))
    b = parsers.parse_bundle(p, KeyLog())
    assert b["jpegs"] == [] and any("unsafe" in x for x in b["problems"])
    assert not (tmp_path.parent / "escape.jpg").exists()


# ------------------------------------------------------------------ tolerant parsing
def test_renamed_and_odd_fields_do_not_crash(tmp_path):
    p = tmp_path / "detections.jsonl"
    rows = [{"boot": "x", "mono": 1.0, "ts": None, "frame_size": "1280x720", "dets": [{"label": "Dog", "score": 0.5, "xywh": [10, 10, 20, 30]},
                                                                                 {"class_id": 99, "conf": 0.9, "x1": 0, "y1": 0, "x2": 5, "y2": 5},
                                                                                 [1, 2, 30, 40, 0.7, 6], "junk"]},
            {"boot_id": "x", "mono_s": 2.0}, [1, 2, 3], "text"]
    p.write_text("\n".join(json.dumps(r) for r in rows) + "\n")
    st = ReadStats()
    out = list(parsers.parse_detections(str(p), KeyLog(), st))
    assert len(out) == 2 and st.non_dict == 2
    b = out[0]["boxes"]
    assert out[0]["frame_size"] == (1280.0, 720.0) and b[0]["cls_name"] == "dog" and b[0]["xyxy"] == [10, 10, 30, 40]
    assert b[1]["cls_name"] is None and b[2]["cls_name"] == "car" and out[0]["problems"] == {"unknown_class": 1, "bad_box": 1, "inverted_box": 0}
    assert out[1]["boxes"] == [] and out[1]["boot_id"] == "x"


def test_gzip_detected_by_magic_not_name(tmp_path):
    p = tmp_path / "events.jsonl"
    with gzip.open(p, "wt") as f:
        f.write('{"a": 1}\n')
    assert [r for _, r in iter_jsonl(str(p), ReadStats())] == [{"a": 1}]


# ------------------------------------------------------------------ clips, label set, card
@needs_ffmpeg
def test_video_anchor_clip_and_frames(result, day):
    rep, out = result
    v = rep["videos"][0]["anchor"]
    assert v["resolved"] and v["confidence"] == "medium" and v["boot_id"] == synth.BOOT_A
    assert v["start_mono_s"] == pytest.approx(1000.0) and v["end_mono_s"] == pytest.approx(1040.0, abs=0.3)
    plan = json.load(open(os.path.join(out, "clip_plan.json")))
    assert plan["clips_cut"] and plan["pieces"]
    reasons = set(r for p in plan["pieces"] for r in p["reasons"])
    assert {"incident", "detection_burst"} <= reasons or {"incident", "alert_event"} <= reasons
    for p in plan["pieces"]:
        assert p["clip"]["status"] == "ok" and os.path.getsize(os.path.join(out, "clips", p["clip"]["file"])) > 0
        assert p["offset_s"] >= 0 and p["dur_s"] > 0
    pr = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "stream=codec_type", "-of", "csv=p=0",
                         os.path.join(out, "clips", plan["pieces"][0]["clip"]["file"])], capture_output=True, text=True)
    assert "audio" not in pr.stdout, "clips are cut without audio by default"


@needs_ffmpeg
def test_labelset_is_a_ten_class_skeleton_with_full_provenance(result, day):
    rep, out = result
    coco = json.load(open(os.path.join(out, "labelset", "annotations.json")))
    assert [c["name"] for c in coco["categories"]] == CLASSES and [c["id"] for c in coco["categories"]] == list(range(1, 11))
    assert coco["annotations"] == [] and coco["info"]["synthetic_fixture"] is True
    assert len(coco["images"]) >= 5 and all(not i["fsp"]["reviewed"] for i in coco["images"])
    frames = [json.loads(l) for l in open(os.path.join(out, "labelset", "frames.jsonl"))]
    assert {f["source_kind"] for f in frames} == {"alert_jpeg", "video_frame"}
    for f in frames:
        assert f["source_sha256"] and f["boot_id"] and f["mono_s"] is not None and f["image_sha256"]
        if f["file_name"]:
            assert os.path.exists(os.path.join(out, "labelset", "images", f["file_name"]))
            assert hashlib.sha256(open(os.path.join(out, "labelset", "images", f["file_name"]), "rb").read()).hexdigest() == f["image_sha256"]
    vid = next(f for f in frames if f["source_kind"] == "video_frame")
    assert vid["source_sha256"] == hashlib.sha256(open(os.path.join(day, vid["source_file"]), "rb").read()).hexdigest()
    mono = [f["mono_s"] for f in frames if f["source_kind"] == "video_frame"]
    assert any(abs(m - 1025.0) < 0.2 for m in mono) and any(1020 <= m < 1030 for m in mono) and max(mono) - min(mono) > 25, "peaks first, rest spread out"
    assert any("peak_confidence" in f["reasons"] for f in frames if f["source_kind"] == "video_frame")
    assert any("APPROXIMATE" in f["mono_basis"] for f in frames if f["source_kind"] == "alert_jpeg")


def test_dataset_card_has_hashes_and_frame_provenance(result):
    rep, out = result
    card = open(os.path.join(out, "dataset_card.md")).read()
    assert "SYNTHETIC TEST FIXTURE" in card and "UNLABELLED" in card and "\u2014" not in card
    for f in rep["files"]:
        assert f["sha256"] in card
    frames = [json.loads(l) for l in open(os.path.join(out, "labelset", "frames.jsonl"))]
    assert frames and all(f["source_sha256"][:16] in card for f in frames)


# ------------------------------------------------------------------ scoring stub
def _labels(frames, boot):
    images = [{"id": i + 1, "file_name": f"{i}.jpg", "width": 640, "height": 360,
               "fsp": {"boot_id": boot, "mono_s": m - 0.03, "reviewed": True}} for i, m in enumerate(frames)]
    cats = [{"id": i + 1, "name": c} for i, c in enumerate(CLASSES)]
    return {"images": images, "categories": cats, "annotations": []}


def test_score_counts_and_intervals(tmp_path):
    # 10 reviewed frames in the burst 1020-1029; the detector says person at (100,100,200,300) in 1280x720, i.e. half size in a 640x360 image
    coco = _labels([1020.0 + i for i in range(10)], synth.BOOT_A)
    for i in range(8):   # 8 of 10 frames really contain the person, a box matching the scaled prediction
        coco["annotations"].append({"id": i + 1, "image_id": i + 1, "category_id": 1, "bbox": [50, 50, 50, 100]})
    dets = [synth.det_row(synth.BOOT_A, 1020.0 + i, synth.OFF_A, [{"cls": 0, "conf": 0.8, "xyxy": [100, 100, 200, 300]}]) for i in range(10)]
    dp = tmp_path / "detections.jsonl"
    dp.write_text("\n".join(json.dumps(d) for d in dets) + "\n")
    lp = tmp_path / "labels.json"
    lp.write_text(json.dumps(coco))
    res = score.run(str(lp), [str(dp)], str(tmp_path / "s.json"), conf=0.3, expect_model=synth.MODEL)
    pc = res["per_class"]["person"]
    assert (pc["gt"], pc["tp"], pc["fp"], pc["fn"]) == (8, 8, 2, 0)
    assert pc["recall"]["ci95"][0] == pytest.approx(clopper_pearson(8, 8)[0]) and pc["precision"]["p"] == 0.8
    assert res["frames_with_a_false_positive"]["k"] == 2 and res["FIELD"] is True
    assert os.path.exists(tmp_path / "s.txt")


def test_score_skips_unreviewed_and_unmatched_and_rejects_wrong_model(tmp_path):
    coco = _labels([1020.0, 2000.0], synth.BOOT_A)
    coco["images"][0]["fsp"]["reviewed"] = False
    dets = [synth.det_row(synth.BOOT_A, 1020.0, synth.OFF_A, [])]
    res = score.score(coco, _parse(tmp_path, dets))
    assert res["images_skipped"] == {"not_reviewed": 1, "no_detection_record": 1} and res["images_scored"] == 0
    with pytest.raises(ValueError):
        score.score(coco, _parse(tmp_path, dets), expect_model="00" * 32)


def _parse(tmp_path, dets):
    p = tmp_path / "d.jsonl"
    p.write_text("\n".join(json.dumps(d) for d in dets) + "\n")
    return list(parsers.parse_detections(str(p), KeyLog(), ReadStats()))


def test_score_rejects_a_wrong_class_list():
    with pytest.raises(ValueError):
        score.score({"images": [], "annotations": [], "categories": [{"id": 1, "name": "cat"}]}, [])


# ------------------------------------------------------------------ cli and guards
def test_refuses_output_inside_input(day, tmp_path):
    with pytest.raises(SystemExit):
        ingest.run(day, os.path.join(day, "out"))


def test_cli_ingest_without_clips_lists_ranges(day, tmp_path, capsys):
    out = tmp_path / "o"
    assert cli.main(["ingest", day, "--out", str(out), "--no-clips", "--no-frames"]) == 0
    assert "Nothing was uploaded" in capsys.readouterr().out
    plan = json.load(open(out / "clip_plan.json"))
    assert plan["clips_cut"] is False and plan["windows"]
    assert not (out / "clips").exists()


def test_module_has_no_network_or_cross_imports():
    here = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    banned = ("import requests", "urllib", "http.client", "socket", "import cv2", "workers.dev", "from field_session", "import hj", "fetch(", "XMLHttpRequest")
    for f in sorted(os.listdir(here)):
        if f.endswith(".py"):
            src = open(os.path.join(here, f)).read()
            for b in banned:
                assert b not in src, f"{f} mentions {b}"
            assert "\u2014" not in src, f"{f} has an em dash"
            if f != "simbridge.py":
                assert "import numpy" not in src, f"{f} imports numpy; only the optional sim bridge may, inside a function"
