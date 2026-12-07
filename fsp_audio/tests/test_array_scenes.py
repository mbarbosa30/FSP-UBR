import json, math, os

import numpy as np
import pytest

from fsp_audio import array as A, baseline as B, features as Fe, scenarios as SC, scenes as Z

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


def test_geometry_matches_fieldkit_presets():
    import importlib.util
    spec = importlib.util.spec_from_file_location("aa", os.path.join(ROOT, "fieldkit", "audio_analyze.py")); aa = importlib.util.module_from_spec(spec); spec.loader.exec_module(aa)
    for name, pts in aa.GEOM.items():
        assert np.allclose(A.geometry(name)[:, :2], np.array(pts))
    assert A.FS == 16000 and A.N_MICS == 4
    assert "board-reported" in A.SOURCES["geometry"] and "vendor spec" in A.SOURCES["sample_rate_hz"] and A.DEFAULT_GEOMETRY == "xvf3800"
    P = A.geometry("xvf3800"); assert abs(np.linalg.norm(P[0] - P[1]) - 0.066) < 1e-9   # the board's 66 mm square
    assert aa.default_mics(6, "reSpeaker XVF3800 4-Mic Array") == [2, 3, 4, 5] and aa.default_mics(6, "ReSpeaker 4 Mic Array (UAC1.0)") == [1, 2, 3, 4]
    assert aa.default_geometry("ReSpeaker 4 Mic Array (UAC1.0)") == "v2-circle" and aa.default_geometry("reSpeaker 3800") == "xvf3800"


def test_channel_model_noise_properties():
    ch = A.ChannelModel(seed=3); rng = np.random.default_rng(0); n = 16000
    wind = ch.wind_noise(4 * n, A.FS, "strong", rng)
    c = np.corrcoef(wind.T); assert np.max(np.abs(c[np.triu_indices(4, 1)])) < 0.3          # turbulence: uncorrelated across ports
    motor = ch.motor_noise(n, A.FS, "fast", rng)
    d = np.linalg.norm(ch.P - np.array(ch.p["motor"]["pos_m"]), axis=1); lv = np.sqrt((motor ** 2).mean(0))
    assert np.argmax(lv) == np.argmin(d)                                                     # near field: the closest mic is loudest
    assert not ch.motor_noise(n, A.FS, "off", rng).any()
    y = ch.apply(np.zeros((n, 4)), A.FS, "off", "calm", rng)
    assert abs(A.dbfs(y[:, 0]) - ch.p["self_noise_dbfs"]) < 1.0


def test_from_measured_marks_field_values(tmp_path):
    m = {"geometry": "square-35mm", "array_rotation_deg": 31.5, "segments": [{"label": "asphalt idle", "level_dbfs": -50.0}, {"label": "asphalt fast", "level_dbfs": -40.0}]}
    p = tmp_path / "measured.json"; p.write_text(json.dumps(m))
    ch = A.ChannelModel.from_measured(str(p))
    assert ch.geometry_name == "square-35mm" and ch.p["mount_yaw_deg"] == 31.5
    assert ch.p["motor"]["level_db_spl_at_1m"]["fast"] - ch.p["motor"]["level_db_spl_at_1m"]["idle"] == pytest.approx(10.0)
    assert ch.sources["mount_yaw_deg"].startswith("FIELD")


def test_clip_is_reproducible_and_labelled():
    x1, m1, l1 = Z.make_clip(11, 5.0, "event"); x2, m2, l2 = Z.make_clip(11, 5.0, "event")
    assert np.array_equal(x1, x2) and m1 == m2 and np.array_equal(l1["active"], l2["active"])
    assert x1.shape == (80000, 4) and x1.dtype == np.float32 and m1["label"] == "SIM"
    assert l1["active"].shape == (50, len(SC.CLASSES))
    for e in m1["events"]:
        ci = SC.CLASSES.index(e["cls"]); t = int((e["onset_s"] + e["offset_s"]) / 2 / Z.HOP_S)
        assert l1["active"][t, ci] == 1 and e["source"] in ("procedural",) and "license" in e
    x3, _, _ = Z.make_clip(12, 5.0, "event"); assert not np.array_equal(x1, x3)


def test_background_clip_has_no_target_events():
    x, m, l = Z.make_clip(5, 5.0, "background", trap="rover_own_motor")
    assert m["events"] == [] and l["active"].sum() == 0 and m["trap"] == "rover_own_motor" and m["rover_state"] in ("fast", "turn")


@pytest.mark.parametrize("az", [0, 75, 160, 250, 330])
def test_srp_phat_recovers_a_static_free_field_source(az):
    P = A.geometry(); mics = P + np.array([0, 0, 1.0]); r = 15.0
    src = np.array([r * math.cos(math.radians(az)), r * math.sin(math.radians(az)), 1.0])
    sig = np.random.default_rng(1).standard_normal(16000)
    y = Z.render_point(sig, 16000, src, mics, ground_R=0.0)[:16000]
    est, _ = B.srp_phat_frames(y, P)
    err = np.abs((np.median(est[2:-2]) - az + 180) % 360 - 180)
    assert err < 6, (az, est[:5])


def test_moving_source_sweeps_its_bearing():
    P = A.geometry(); mics = P + np.array([0, 0, 1.0]); n = 3 * 16000; t = np.arange(n) / 16000
    pos = np.stack([-15 + 10 * t, np.full(n, 6.0), np.ones(n)], 1)      # passes from behind-left to front-left
    y = Z.render_point(np.random.default_rng(2).standard_normal(n), 16000, pos, mics, ground_R=0.0)[:n]
    est, _ = B.srp_phat_frames(y, P)
    assert est[2] > est[-3] + 20   # bearing decreases as it drives past


def test_occlusion_and_air_absorption_take_highs():
    s = np.random.default_rng(0).standard_normal(16000)
    f = np.fft.rfftfreq(16000, 1 / 16000)
    def hi_lo(y):
        Y = np.abs(np.fft.rfft(y)) ** 2; return Y[f > 4000].sum() / Y[f < 1000].sum()
    assert hi_lo(Z.maekawa(s, 16000, 3.0)) < hi_lo(s) * 0.5
    assert hi_lo(Z.air_absorb(s, 16000, 1000.0)) < hi_lo(s) * 0.7


def test_features_shape():
    x, _, _ = Z.make_clip(3, 5.0, "event"); f = Fe.features(x)
    assert f.shape == (Fe.N_FEAT, 400, 64) and np.isfinite(f).all()


def test_pyroomacoustics_engine_when_installed():
    pytest.importorskip("pyroomacoustics")
    for seed in range(200):
        _, m, _ = Z.make_clip(seed, 5.0, "event", engine="pra")
        if any(e["engine"] == "pyroomacoustics" for e in m["events"]):
            return
    pytest.fail("no static source beside a wall in 200 seeds")
