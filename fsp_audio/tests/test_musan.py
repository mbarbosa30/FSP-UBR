"""MUSAN held-out stress test: fetch from a local tarball, render, count false alarms, and the guard that
keeps MUSAN out of training. No torch needed: scoring takes a predictor callable, so the counting is tested
with stubs; the real-model path (score_run) is skipped when torch is absent."""
import io, json, os, tarfile, wave

import numpy as np
import pytest

from fsp_audio import metrics as Mx, musan as M

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


def _wav(seconds=25.0, freq=440.0, seed=0):
    rng = np.random.default_rng(seed)
    t = np.arange(int(seconds * 16000)) / 16000
    y = (0.3 * np.sin(2 * np.pi * freq * t) + 0.1 * rng.standard_normal(len(t))).astype(np.float32)
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(16000)
        w.writeframes((np.clip(y, -1, 1) * 32767).astype(np.int16).tobytes())
    return buf.getvalue()


def _tarball(path, subsets=("noise", "music")):
    with tarfile.open(path, "w:gz") as tf:
        for s in subsets:
            for i in range(3):
                data = _wav(25.0, 440 + 100 * i, seed=i)
                info = tarfile.TarInfo(f"musan/{s}/free-sound/{s}-free-sound-{i:04d}.wav"); info.size = len(data)
                tf.addfile(info, io.BytesIO(data))
        lic = b"MUSAN LICENSE placeholder\n"
        info = tarfile.TarInfo("musan/noise/LICENSE"); info.size = len(lic)
        tf.addfile(info, io.BytesIO(lic))


def test_fetch_extracts_only_wanted_subsets(tmp_path):
    tb = str(tmp_path / "musan.tar.gz"); _tarball(tb)
    man = M.fetch(str(tmp_path / "musan"), subsets=("noise",), tarball=tb, md5=None)
    assert man["license"].startswith("CC BY 4.0") and man["citation"].startswith("Snyder")
    assert {f["subset"] for f in man["files"]} == {"noise"} and len(man["files"]) == 3
    assert all(os.path.exists(os.path.join(tmp_path, "musan", f["path"])) for f in man["files"])
    assert not os.path.exists(os.path.join(tmp_path, "musan", "musan", "music"))
    # second fetch is a no-op for files already present
    assert len(M.fetch(str(tmp_path / "musan"), subsets=("noise",), tarball=tb, md5=None)["files"]) == 3


def test_fetch_rejects_bad_md5(tmp_path):
    tb = str(tmp_path / "musan.tar.gz"); _tarball(tb)
    with pytest.raises(SystemExit, match="md5 mismatch"):
        M.fetch(str(tmp_path / "musan"), subsets=("noise",), tarball=tb, md5="0" * 32)


def test_list_clips_seeded_order_and_max_hours(tmp_path):
    tb = str(tmp_path / "musan.tar.gz"); _tarball(tb)
    M.fetch(str(tmp_path / "musan"), subsets=("noise",), tarball=tb, md5=None)
    a = M.list_clips(str(tmp_path / "musan"), ("noise",), seed=1)
    b = M.list_clips(str(tmp_path / "musan"), ("noise",), seed=1)
    assert [c["path"] for c in a] == [c["path"] for c in b] and len(a) == 3
    assert all(c["seconds"] == pytest.approx(25.0) for c in a)
    short = M.list_clips(str(tmp_path / "musan"), ("noise",), seed=1, max_hours=0.005)  # 18 s: one 20 s excerpt
    assert len(short) == 1


def test_render_clip_is_four_channel_and_quieter_with_distance(tmp_path):
    mono = (np.random.default_rng(0).standard_normal(16000 * 25) * 0.2).astype(np.float32)
    x, info = M.render_clip(mono, seed=42)
    assert x.shape == (int(20 * 16000), 4) and x.dtype == np.float32
    assert set(info) >= {"bearing_deg", "range_m", "gain_db", "rms_dbfs"} and info["rms_dbfs"] == M.LEVEL_DBFS_RMS
    assert 5.0 <= info["range_m"] <= 20.0
    assert not np.allclose(x[:, 0], x[:, 1])   # delays differ per mic: a real 4-channel render, not a copy
    assert np.sqrt(np.mean(x.astype(np.float64) ** 2)) < 10 ** (M.LEVEL_DBFS_RMS / 20)  # 1/d loss
    x2, _ = M.render_clip(mono, seed=42)
    assert np.allclose(x, x2)   # seeded: the same clip renders the same way twice


def _stub_predict(kind):
    def predict(x):
        T = int(round(len(x) / 16000 / 0.1)); C = len(M.SC.CLASSES)
        if kind == "silent":
            return np.zeros((T, C, 2), np.float32)
        out = np.zeros((T, C, 2), np.float32); out[:, :, 0] = 2.0   # norm 2.0: every class active, every frame
        return out
    return predict


def test_score_clips_silent_predictor_zero_false_alarms(tmp_path):
    tb = str(tmp_path / "musan.tar.gz"); _tarball(tb)
    M.fetch(str(tmp_path / "musan"), subsets=("noise",), tarball=tb, md5=None)
    clips = M.list_clips(str(tmp_path / "musan"), ("noise",))
    res = M.score_clips(_stub_predict("silent"), clips, [0.3, 0.9], M.SC.CLASSES)
    n = res["noise"]
    assert n["clips"] == 3 and n["hours"] == pytest.approx(3 * 20 / 3600, rel=5e-3)
    for thr in ("0.3", "0.9"):
        assert n["by_threshold"][thr]["count"] == 0 and n["by_threshold"][thr]["per_hour"] == 0.0
        assert n["by_threshold"][thr]["per_hour_ci95"][0] == 0.0


def test_score_clips_firing_predictor_counts_one_event_per_class(tmp_path):
    tb = str(tmp_path / "musan.tar.gz"); _tarball(tb)
    M.fetch(str(tmp_path / "musan"), subsets=("noise",), tarball=tb, md5=None)
    clips = M.list_clips(str(tmp_path / "musan"), ("noise",))
    res = M.score_clips(_stub_predict("firing"), clips, [0.3], M.SC.CLASSES)
    got = res["noise"]["by_threshold"]["0.3"]
    assert got["count"] == 3 * len(M.SC.CLASSES)   # one (bridged) event per class per clip
    assert got["per_hour"] == pytest.approx(got["count"] / res["noise"]["hours"], rel=5e-3)
    assert set(got["by_class"]) == set(M.SC.CLASSES)


def test_speech_probe_counts_voice_frames_only(tmp_path):
    tb = str(tmp_path / "musan.tar.gz"); _tarball(tb, subsets=("noise", "music", "speech"))
    M.fetch(str(tmp_path / "musan"), subsets=("speech",), tarball=tb, md5=None)
    clips = M.list_clips(str(tmp_path / "musan"), ("speech",))
    probe = M.score_speech_probe(_stub_predict("firing"), clips, M.SC.CLASSES)
    assert probe["voice_active_share"] == pytest.approx(1.0) and probe["clips"] == 3
    assert M.score_speech_probe(_stub_predict("silent"), clips, M.SC.CLASSES)["voice_active_share"] == pytest.approx(0.0)


def test_training_code_never_mentions_musan():
    """The guard: MUSAN is test-only. Any training-path module that imports or names it breaks this test."""
    train_path = [os.path.join(ROOT, "fsp_audio", f) for f in
                  ("train.py", "data.py", "scenes.py", "scenarios.py", "sources.py", "fsd50k.py", "features.py",
                   "model.py", "metrics.py", "baseline.py", "array.py", "field_eval.py", "demand.py")]
    bad = []
    for p in train_path:
        if "musan" in open(p).read().lower():
            bad.append(os.path.basename(p))
    assert not bad, f"training-path modules mention MUSAN: {bad} (MUSAN must stay test-only)"
    assert "musan" not in open(os.path.join(ROOT, "fsp_audio", "data.py")).read().lower()


def test_score_run_needs_a_real_model_dir(tmp_path):
    pytest.importorskip("torch")
    with pytest.raises((FileNotFoundError, KeyError)):
        M.score_run(str(tmp_path / "no-such-run"), str(tmp_path / "no-such-musan"))
