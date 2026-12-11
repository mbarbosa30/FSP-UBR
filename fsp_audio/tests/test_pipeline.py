"""End to end on a tiny preset (CPU, about a minute): render, train one epoch, score, attest; then resume (nothing
re-rendered or re-scored), the field hook on a synthetic field-kit session, and the patrol sim's mic swap."""
import csv, json, os, subprocess, sys, wave

import numpy as np
import pytest

torch = pytest.importorskip("torch")
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


@pytest.fixture(scope="module")
def tiny(tmp_path_factory):
    d = tmp_path_factory.mktemp("aud"); env = dict(os.environ, FSP_CHAIN=str(d / "chain.jsonl"), FSP_KEY_DIR=str(d / "keys"), OMP_NUM_THREADS="1")
    env.pop("HJ_URL", None); env.pop("HJ_RUNNER_TOKEN", None)
    cmd = [sys.executable, "-m", "fsp_audio.train", "--preset", "tiny", "--out", str(d / "run"), "--data", str(d / "data"), "--workers", "2", "--engine", "freefield"]
    r = subprocess.run(cmd, cwd=ROOT, env=env, capture_output=True, text=True, timeout=900)
    assert r.returncode == 0, r.stdout[-3000:] + r.stderr[-3000:]
    return d, cmd, env, r.stdout


def test_eval_json_has_every_indicator(tiny):
    d, _, _, out = tiny
    ev = json.load(open(d / "run" / "eval.json"))
    assert ev["label"] == "SIM" and ev["kind"] == "audio" and len(ev["test_set_sha256"]) == 64
    assert set(ev["per_class"]) == set(ev["classes"]) and all("recall_ci95" in v for v in ev["per_class"].values())
    assert ev["false_alarms"]["hours"] > 0 and len(ev["false_alarms"]["per_hour_ci95"]) == 2
    assert set(ev["operating_points"]) >= {"all_classes", "intrusion_cues", "any_event"} and "1.0" in ev["operating_points"]["any_event"]
    assert ev["threshold_role"] == "classification" and ev["patrol_hearing"]["question"] and "by_class" in ev["patrol_hearing"]
    assert ev["false_alarms"]["role"] == "classification_threshold"
    assert ev["operating_points"]["any_event"]["0.5"]["resolvable"] is False   # tiny: 15 s of validation background cannot hold 0.5 / h
    assert ev["baseline"]["name"].startswith("energy detector") and ev["baseline"]["doa_oracle_frames"]["n"] > 0
    m = ev["model"]; assert 100_000 < m["params"] < 1_000_000 and m["macs_per_s_audio"] > 0 and m["latency_label"] != "DGX"
    assert os.path.exists(d / "run" / "fsp-manifest-audio-eval.json") and os.path.exists(d / "run" / "examples" / "ex0.png")
    card = json.load(open(d / "run" / "dataset_card.json")); assert card["id"] == "fsp/audio-synth-v1" and card["open_clips"]["clips"] == 0
    assert "patrol ear" in out and "classification threshold, not the patrol ear" in out


def test_resume_skips_finished_work(tiny):
    d, cmd, env, _ = tiny
    sha = json.load(open(d / "run" / "eval.json"))["test_set_sha256"]
    r = subprocess.run(cmd, cwd=ROOT, env=env, capture_output=True, text=True, timeout=600)
    assert r.returncode == 0 and "already rendered" in r.stdout and "eval already done" in r.stdout
    assert json.load(open(d / "run" / "eval.json"))["test_set_sha256"] == sha


def test_provenance_verifies(tiny):
    sys.path.insert(0, os.path.join(ROOT, "gym")); import provenance
    d = tiny[0]; ok, lines = provenance.verify_dir(str(d / "run")); assert ok, lines


def _session(dirpath, x, fs=16000):
    """A field-kit session (audio_record.py layout): 6 channels, raw microphones on 1-4."""
    os.makedirs(dirpath, exist_ok=True); y = np.zeros((len(x), 6)); y[:, 1:5] = x
    with wave.open(os.path.join(dirpath, "audio_000.wav"), "wb") as w:
        w.setnchannels(6); w.setsampwidth(2); w.setframerate(fs); w.writeframes(np.clip(y * 32767, -32768, 32767).astype("<i2").tobytes())
    json.dump({"device": "synthetic", "rate": fs, "channels": 6, "chunks": [{"file": "audio_000.wav", "first_block_unix": 1.7e9}]}, open(os.path.join(dirpath, "session.json"), "w"))
    open(os.path.join(dirpath, "tags.jsonl"), "w").close()


def test_field_eval_on_a_fieldkit_session(tiny, tmp_path):
    from fsp_audio import scenes as Z
    x, man, _ = Z.make_clip(77, 20.0, "event", engine="freefield"); s = tmp_path / "monday-01"; _session(str(s), x)
    with open(s / "labels.csv", "w", newline="") as f:
        w = csv.writer(f); w.writerow(["start", "end", "class", "bearing_deg"])
        for e in man["events"]:
            w.writerow([e["onset_s"], e["offset_s"], e["cls"], round((-e["azimuth_deg"]) % 360, 1)])
        w.writerow([0.0, 0.5, "ignore", ""])
    with open(s / "onboard_doa.csv", "w", newline="") as f:
        w = csv.writer(f); w.writerow(["t", "deg"])
        for e in man["events"]:
            for t in np.arange(e["onset_s"], e["offset_s"], 0.2):
                w.writerow([round(t, 2), round(((-e["azimuth_deg"]) + 40) % 360, 1)])   # a board reading in its own frame (40 deg off)
    r = subprocess.run([sys.executable, "-m", "fsp_audio.field_eval", "--session", str(s), "--labels", str(s / "labels.csv"), "--run", str(tiny[0] / "run"),
                        "--onboard-doa", str(s / "onboard_doa.csv")], cwd=ROOT, capture_output=True, text=True, timeout=300)
    assert r.returncode == 0, r.stderr[-2000:]
    out = json.load(open(s / "audio_field_eval.json"))
    assert out["label"] == "FIELD" and out["source"] == "field" and out["rotation_source"] == "assumed 0"
    assert out["hours"] == pytest.approx(20 / 3600, rel=0.01) and 0 < out["background_hours"] < out["hours"]
    assert out["onboard_doa"]["n"] == len(man["events"]) and out["onboard_doa"]["median_deg"] < 1 and abs(out["onboard_doa"]["fitted_offset_deg"] + 40) < 1
    assert sum(v["n"] for v in out["per_class"].values()) == len(man["events"])
    assert sorted(p.name for p in s.iterdir()) == ["audio_000.wav", "audio_field_eval.json", "labels.csv", "onboard_doa.csv", "session.json", "tags.jsonl"]


def test_patrol_mic_values_come_from_the_audio_run(tiny):
    import importlib.util
    def load(name, path):
        spec = importlib.util.spec_from_file_location(name, path); m = importlib.util.module_from_spec(spec); sys.modules[name] = m; spec.loader.exec_module(m); return m
    sys.path.insert(0, os.path.join(ROOT, "fsp_patrol"))
    E = load("env", os.path.join(ROOT, "fsp_patrol", "env.py")); T = load("patrol_train", os.path.join(ROOT, "fsp_patrol", "train.py"))
    ev = json.load(open(tiny[0] / "run" / "eval.json"))
    ev["operating_points"]["intrusion_cues"]["1.0"] = {"threshold": 0.5, "recall": 0.62, "recall_ci95": [0.5, 0.7], "n": 80, "test_false_alarms_per_h": 0.4}
    p = tiny[0] / "patched_eval.json"; json.dump(ev, open(p, "w"))
    old = dict(T.E.CFG["sensors"]["mics"])
    try:
        src = T.mics_from_audio(str(p))
        assert T.E.CFG["sensors"]["mics"]["p"] == (0.62, 0.62) and T.E.CFG["sensors"]["mics"]["fa_h"] == 0.4
        assert src["mics.p_day"].startswith("SIM audio") and src["mics.range"] == "assumed"
    finally:
        T.E.CFG["sensors"]["mics"].update(old)
