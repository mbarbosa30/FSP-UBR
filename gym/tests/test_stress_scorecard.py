import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys

import pytest

import musan_gate as g
import pipeline as p


def dump(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value))


@pytest.fixture
def audio(tmp_path):
    run, bank = tmp_path / "audio", tmp_path / "bank"
    ev = {"label": "SIM", "source": "synthetic", "operating_points": {"any_event": {"1.0": {"threshold": .97, "resolvable": True}}},
          "test_set_sha256": "a"*64}
    dump(run / "eval.json", ev)
    (run / "best.pt").write_bytes(b"fixture")
    dump(run / "fsp-manifest-audio-eval.json", {"schema": "fsp.manifest/0.1", "step": "audio-eval", "label": "SIM",
                                                "products": [{"path": f, "sha256": g.digest(run/f)} for f in ("best.pt", "eval.json")]})
    wav = bank / "musan/noise/noise.wav"
    wav.parent.mkdir(parents=True)
    wav.write_bytes(b"wav fixture (scorer stub only)")
    dump(bank / "manifest.json", {"source": "MUSAN (OpenSLR SLR17)", "md5": "0c472d4fc0c5141eca47ad1ffeb2a7df",
                                  "files": [{"path": "musan/noise/noise.wav", "subset": "noise"}]})
    def scorer(count=1, hours=2):
        def fake(r, m, **kw):
            assert kw == {"subsets": ("noise",), "max_hours": 2, "seed": 0}
            return {"schema": "fsp.audio-musan-stress/0.1", "model_run": {"eval_test_set_sha256": ev["test_set_sha256"]},
                    "subsets": {"noise": {"hours": hours, "clips": 360, "by_threshold": {
                        "0.97": {"count": count, "per_hour": round(count / hours, 4)} } }}, "per_clip": ["PRIVATE FILE"]}
        return fake
    return run, bank, wav, scorer


def test_navigation_claim_is_the_site_paired_gap():
    rows = p.navigation_rows(
        {}, {"learned": {"regret_mean": 0.058}, "map table": {"regret_mean": 0.084}},
        {"map table": {"site_equal_weight_diff_mean": -0.027, "site_equal_weight_diff_ci95": [-0.042, -0.012],
                       "diff_mean": -0.02, "sites": [{}, {}, {}, {}, {}, {}, {}, {}]}},
        {"regret_mean": 0.058, "n": 160})
    assert rows[0]["finding"] == "clears" and rows[0]["n"] == 8
    overlap = p.navigation_rows({}, {}, {"map table": {"site_equal_weight_diff_ci95": [-0.04, 0.01], "sites": [{}, {}]}}, {"n": 10})
    assert overlap[0]["finding"] == "unresolved"


def test_hearing_card_leads_with_each_intrusion():
    rows = p.hearing_rows({
        "threshold": 0.45, "pooled": {"macro_f1": 0.59},
        "false_alarms": {"per_hour": 52.6, "per_hour_ci95": [47.7, 57.9]},
        "patrol_hearing": {"threshold": 0.98, "pooled_recall": 0.26, "pooled_n": 1574,
                           "sim_background_false_alarms_per_h": 1.125,
                           "by_class": {"footsteps": {"recall": 0.11, "n": 200, "direction_median_deg": 25.0}}},
        "operating_points": {"any_event": {"1.0": {"recall": 0.33}}, "intrusion_cues": {"1.0": {"recall": 0.26}}},
        "doa": {"median_deg": 40, "n": 10}, "model": {}})
    assert rows[0]["name"].startswith("footsteps") and rows[0]["value"] == 0.11
    assert any(r["value"] == 52.6 and "not the patrol ear" in r["name"] for r in rows)
    assert g.patrol_point({"patrol_hearing": {"threshold": 0.98},
                           "operating_points": {"intrusion_cues": {"1.0": {"threshold": 0.98, "resolvable": True}},
                                                "any_event": {"1.0": {"threshold": 0.45, "resolvable": True}}}})["threshold"] == 0.98


def test_model_corpus_evaluation_and_report_bound(audio):
    run, bank, wav, scorer = audio
    dump(run / g.REPORT, scorer()(run, bank, subsets=("noise",), max_hours=2, seed=0))
    assert g.summary(run)["outcome"] == "not_measured"  # legacy report is not bound
    assert g.score(run, bank, 2, scorer=scorer()) == 0
    assert g.reusable(run, bank, 2) and not g.reusable(run, bank, 1)
    s = g.summary(run)
    assert s["outcome"] == "pass" and s["false_alarms_per_h"] == .5 and s["candidate_sha256"] == g.digest(run/"best.pt")
    assert "PRIVATE FILE" not in json.dumps(s)
    wav.write_bytes(b"changed")
    assert not g.reusable(run, bank, 2)
    (run/g.REPORT).write_text("{}")
    assert g.summary(run)["outcome"] == "not_measured"
    assert g.score(run, bank, 2, scorer=scorer(5)) == 2
    assert g.summary(run)["outcome"] == "fail" and not g.reusable(run, bank, 2)
    (run/"best.pt").write_bytes(b"next candidate")
    assert g.summary(run)["outcome"] == "not_measured"
    assert g.score(run, bank, 2, scorer=scorer()) == 2  # cannot reuse previous checkpoint's eval as the new threshold


def test_interrupt_error_skipped_missing_and_short_exposure(audio):
    run, bank, wav, scorer = audio
    def broken(*a, **kw):
        raise SystemExit(2)
    assert g.score(run, bank, 2, scorer=scorer()) == 0
    assert g.score(run, bank, 2, scorer=broken) == 2 and g.summary(run)["reason"] == "scorer_error"
    assert g.score(run, bank, 2, scorer=scorer(0, .1)) == 2 and g.summary(run)["reason"] == "insufficient_exposure"
    assert g.score(run, bank, 2, disabled=True) == 0
    assert g.summary(run)["outcome"] == "skipped" and g.reusable(run, bank, 2, True)
    m = (bank / "manifest.json").read_bytes()
    (bank/"manifest.json").unlink()
    assert g.score(run, bank, 2) == 0 and g.summary(run)["reason"] == "no_manifest"
    assert g.reusable(run, bank, 2)
    (bank/"manifest.json").write_bytes(m)
    assert not g.reusable(run, bank, 2)
    def interrupted(*a, **kw):
        raise KeyboardInterrupt
    with pytest.raises(KeyboardInterrupt):
        g.score(run, bank, 2, scorer=interrupted)
    assert g.summary(run)["reason"] == "running" and not g.reusable(run, bank, 2)


def test_launcher_resumes_audio_and_distinguishes_check_outcomes(audio, tmp_path):
    """Execute the actual audio/MUSAN launcher block, no GPU/training/network."""
    run, bank, _, scorer = audio
    gym = Path(p.__file__).parent
    script = (gym / "fsp_full.sh").read_text().split("# ---- 2b. audio:", 1)[1]
    script = script[script.index('AOUT="$FULL_DIR/audio"'):script.index("# ---- 2a. deploy:")]
    prefix = 'set -uo pipefail\nP() { "$PY" "$GYM/pipeline.py" "$@"; }; say() { :; }\n'
    script = prefix + script + '\nprintf "audio_args=%s\\n" "${#AEV[@]}"'
    p.write(tmp_path, {"stages": {"audio": {"status": "done"}}, "paths": {}})
    def invoke(musan, **extra):
        env = dict(os.environ, FULL_DIR=str(tmp_path), GYM=str(gym), SRC=str(gym.parent), PY=sys.executable,
                   MUSAN_DIR=str(musan), NO_AUDIO="", REDO="")
        env.update(extra)
        sub = subprocess.run(["bash", "-c", script], env=env, text=True, capture_output=True)
        assert sub.returncode == 0, sub.stderr
        s = p.read(tmp_path)["stages"]
        return s["audio"]["status"], s["musan"]["status"], sub.stdout.splitlines()[-1]
    assert invoke(tmp_path/"absent") == ("done", "skipped", "audio_args=2")
    assert g.summary(run)["reason"] == "no_manifest"
    assert g.score(run, bank, 2, scorer=scorer()) == 0
    assert invoke(bank) == ("done", "done", "audio_args=2")
    (bank/"manifest.json").write_text("{}")
    assert invoke(bank) == ("done", "failed", "audio_args=2")
    assert invoke(bank, NO_AUDIO="1") == ("skipped", "skipped", "audio_args=0")


def test_projection_and_field_isolation(tmp_path):
    import real_photo_benchmark as benchmark
    det, priv = tmp_path / "det", tmp_path / "private"
    covered = ["person", "vehicle", "clutter", "animal"]
    m = {"status": "done", "images": 10, "checkpoint_sha256": "b"*64, "map50": .5, "map50_95": .3,
         "ap50": dict.fromkeys(covered, .5)}
    protocol = {"classes": list(benchmark.CLASSES), "source_to_fsp": benchmark.MAP, "mode": "eager", "input_px": 768,
                "scorer_version": 3, "scorer_sha256": "e"*64, "with-private-junk": "PRIVATE_DETAILS"}
    evidence = {"schema": "fsp.real-photo-benchmark/1", "label": "REAL-PUBLIC", "source": "public-real",
                "status": "done", "covered_classes": covered, "unsupported_classes": ["robot", "fence_damage", "anomaly"],
                "protocol": protocol, "protocol_sha256": hashlib.sha256(json.dumps(protocol, separators=(",", ":"), sort_keys=True).encode()).hexdigest(),
                "images": 10, "test_set_sha256": "d"*64, "support": dict.fromkeys(covered, 2),
                "overlap": {s: {"id_overlap": 0, "sha256_overlap": 0} for s in ("train", "valid")},
                "candidate": m, "parent": {**m, "map50": .4, "checkpoint_sha256": "c"*64}, "path": "PRIVATE_DETAILS"}
    ef = det / "real-coco-val/evidence.json"
    dump(ef, evidence)
    ev = {"label": "SIM", "source": "synthetic", "checkpoint_sha256": "b"*64, "map50": .6}
    dump(det/"eval.json", ev)
    dump(priv/"field_fa.json", {"models": [{"name": "PRIVATE_DETAILS", "classes": {}}], "tag": "PRIVATE_DETAILS"})
    st = {"stages": {"posted": {"status": "done"}}, "paths": {"detector_out": str(det), "field_fa_out": str(priv), "shadow_out": str(priv)}}
    sc = p.build_scorecard(st, str(tmp_path))
    public = p.public_summary({**st, "scorecard": sc})
    assert public["field_qualified"] is sc["field_qualified"] is False
    assert "PRIVATE_DETAILS" not in json.dumps(public) and str(priv) not in json.dumps(public)
    layer = next(l for l in sc["layers"] if l.get("label") == "REAL-PUBLIC")
    assert layer["rows"][0]["before"] == .4 and layer["rows"][0]["delta"] == pytest.approx(.1)
    for bad in [{"label": "FIELD"}, {"candidate": {**m, "checkpoint_sha256": "a"*64}}, {"protocol_sha256": "!"}, {"candidate": {**m, "map50": float("nan")}}]:
        dump(ef, {**evidence, **bad})
        assert p.real_photo_layer(str(det), ev)["rows"] == []
    dump(ef, {**evidence, "status": "skipped", "parent": {"status": "skipped"}})
    assert p.real_photo_layer(str(det), ev)["rows"][0]["value"] == .5 and "before" not in p.real_photo_layer(str(det), ev)["rows"][0]
    legacy = {"scorecard": {"layers": [{"layer": "field false alarms", "rows": [{"name": "PRIVATE_DETAILS", "label": "FIELD"}]},
                                      {"layer": "private shadow qualification", "raw": "PRIVATE_DETAILS"}]}}
    assert "PRIVATE_DETAILS" not in json.dumps(p.public_summary(legacy))
