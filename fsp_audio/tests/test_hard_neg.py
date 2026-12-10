"""Hard negatives (training only): FSD50K confusables rendered as localised sources but labelled as background.

The experiment this guards: the audio model fires 6.125 false cues per hour at the 1/hour operating point
(posted eval run-e23e959b). A hard negative must be audible in the mix and invisible in the labels, must never
reach val/test/background splits, and must never change the eval that judges it.
"""
import argparse

import numpy as np
import pytest

from fsp_audio import data as D, fsd50k as F, scenarios as SC, scenes as Z
from fsp_audio.train import _env_share, _share


def _fake_bank(tmp_path):
    """A bank dir with two confusable keys, built in memory: no network, no real clips."""
    rng = np.random.default_rng(0)
    bank = {}
    for key in ("neg:animal", "vehicle"):
        bank[key] = [{"id": f"fake-{key}", "audio": rng.standard_normal(80000).astype(np.float32),
                      "license": "http://creativecommons.org/publicdomain/zero/1.0/", "uploader": "test"}]
    return bank


def _active_mask(man):
    """(T, C) active labels implied by the target events alone, ignoring any hard negative."""
    T = int(round(man["duration_s"] / Z.HOP_S)); mask = np.zeros((T, len(SC.CLASSES)), np.uint8)
    for e in man["events"]:
        ci = SC.CLASSES.index(e["cls"])
        for t in range(T):
            if e["onset_s"] <= (t + 0.5) * Z.HOP_S <= e["offset_s"]:
                mask[t, ci] = 1
    return mask


def test_fsd50k_neg_selection():
    rows = [("1", "Animal"), ("2", "Cat"), ("3", "Engine"), ("4", "Bark,Dog,Animal"), ("5", "Rain,Wind"),
            ("6", "Animal"), ("7", "Light_engine_(high_frequency)"), ("8", "Speech")]
    lic = {"1": "http://creativecommons.org/publicdomain/zero/1.0/", "2": "http://creativecommons.org/publicdomain/zero/1.0/",
           "3": "http://creativecommons.org/publicdomain/zero/1.0/", "4": "http://creativecommons.org/publicdomain/zero/1.0/",
           "5": "http://creativecommons.org/publicdomain/zero/1.0/", "6": "http://creativecommons.org/licenses/by-nc/3.0/",
           "7": "http://creativecommons.org/publicdomain/zero/1.0/", "8": "http://creativecommons.org/publicdomain/zero/1.0/"}
    info = {k: {"license": v} for k, v in lic.items()}
    picks, skipped = F.select(rows, info, 10, 10, {"cc0", "cc-by"}, per_neg=10)
    # 4: a dog bark that is also an animal stays a dog_bark event, never a negative. 5: rain+wind is two beds, skipped.
    # 6: a CC-BY-NC animal clip is skipped and counted, never smuggled in as a negative.
    assert {k: sorted(v) for k, v in picks.items()} == {"neg:animal": ["1", "2"], "neg:machinery": ["3", "7"],
                                                        "dog_bark": ["4"], "voice": ["8"]}
    assert skipped == {"cc-by-nc": 1}
    # per_neg=0 is the old behaviour exactly: no negative key is ever picked, and a clip that matches no key
    # is skipped silently (the licence count only ever covered clips that matched a key).
    picks0, skipped0 = F.select(rows, info, 10, 10, {"cc0", "cc-by"})
    assert {k: sorted(v) for k, v in picks0.items()} == {"dog_bark": ["4"], "voice": ["8"]}
    assert skipped0 == {}


def test_hard_negative_renders_without_label():
    bank = _fake_bank(None)
    for kinds in (["animal"], ["vehicle"]):
        _, man, lab = Z.make_clip(11, 5.0, "event", bank=bank, p_real=1.0, engine="freefield",
                                  hard_neg_share=1.0, hard_neg_kinds=kinds)
        assert len(man["hard_negatives"]) == 1
        neg = man["hard_negatives"][0]
        assert neg["kind"] == kinds[0] and neg["source"].startswith("fsd50k:") and "license" in neg
        # the recorded SNR is the sampled one unless the source-level cap lowered it (same rule as events);
        # it can sit below the sampled range, but never below the audibility floor
        assert -20.0 <= neg["snr_db"] <= 5.0 and 0 < neg["range_m"] and 0 <= neg["azimuth_deg"] < 360
        assert "snr_capped_by_source_level" in neg
        assert neg["onset_s"] < neg["offset_s"] <= 5.0
        # the negative is audible in the mix but invisible in the labels: active == the target events alone
        assert np.array_equal(lab["active"], _active_mask(man))
    # same seed, same clip: the negative is reproducible, and the target events are the ones the knob-off run renders
    _, man_on, _ = Z.make_clip(11, 5.0, "event", bank=bank, p_real=1.0, engine="freefield",
                               hard_neg_share=1.0, hard_neg_kinds=["animal"])
    _, man_off, _ = Z.make_clip(11, 5.0, "event", bank=bank, p_real=1.0, engine="freefield")
    assert man_on["events"] == man_off["events"] and man_on["hard_negatives"] != man_off["hard_negatives"]


def test_vehicle_negative_passes_by_not_approaches():
    """Regression test for the vehicle-class regression in run-532e3b7b (F1 0.239 -> 0.17, recall 0.180 -> 0.15):
    the old vehicle negative was a STATIC far vehicle, but a vehicle_lights_off event spans 20-150 m approaching
    with the same 90 dB SPL at 1 m cap, so at 80-150 m the event and the negative had the same bank clip, the same
    propagation and the same capped SNR (measured on the render path over 240 clips: far vehicle events median
    SNR -14.2 dB, vehicle negatives -13.1 dB) — the model was taught to suppress the events the eval counts.
    The vehicle negative is now a vehicle PASSING BY at distance: its bearing drifts while its range never
    shrinks, where an approaching event holds its bearing and closes range. Motion is the separator, so pin it:
    every rendered vehicle negative passes by, with a drift the array can measure (theory floor ~7.6 deg for
    speed >= 10 m/s over >= 2 s at <= 150 m; 40 procedural seeds gave min 10.3 deg, median 20.7 deg)."""
    assert SC.HARD_NEGATIVES["vehicle"]["motion"] == "pass"
    seen = 0
    for seed in range(20, 60):
        _, man, lab = Z.make_clip(seed, 5.0, "event", engine="freefield",
                                  hard_neg_share=1.0, hard_neg_kinds=["vehicle"])
        for neg in man["hard_negatives"]:
            seen += 1
            assert neg["kind"] == "vehicle" and neg["motion"] == "pass"
            assert neg["range_m"] >= 80 and neg["range_end_m"] >= neg["range_m"] - 0.01
            drift = abs((neg["azimuth_end_deg"] - neg["azimuth_deg"] + 180) % 360 - 180)
            assert drift >= 5.0, f"seed {seed}: bearing drift {drift:.1f} deg is too small to separate from an approach"
            assert 10.0 <= neg["speed_mps"] <= 15.0 and neg["offset_s"] - neg["onset_s"] >= 2.0
            # still a quiet far sound, and still invisible in the labels (covered per-clip by
            # test_hard_negative_renders_without_label; the manifest-rounded helper is not exact at
            # frame boundaries, so the equality check lives there on one seed, not in this loop)
            assert -20.0 <= neg["snr_db"] <= 0.0
    assert seen >= 10, f"only {seen} vehicle negatives rendered in 40 clips; the test would be vacuous"


def test_hard_neg_off_by_default_and_never_in_background():
    _, man, _ = Z.make_clip(11, 5.0, "event", engine="freefield")
    assert man["hard_negatives"] == []
    _, man_bg, lab_bg = Z.make_clip(5, 5.0, "background", trap="rover_own_motor", engine="freefield", hard_neg_share=1.0)
    assert man_bg["hard_negatives"] == [] and lab_bg["active"].sum() == 0


def test_hard_neg_unknown_kind_raises():
    with pytest.raises(ValueError, match="unknown hard-negative kind"):
        Z.make_clip(11, 5.0, "event", hard_neg_share=1.0, hard_neg_kinds=["nope"])


def test_render_split_train_only(tmp_path):
    tr = D.render_split(str(tmp_path / "data"), "train", 12, 5.0, 0.0, bank_dir=None, engine="freefield", workers=1, hard_neg=1.0)
    assert tr["config"]["hard_neg"] == 1.0 and tr["hard_negatives"] > 0
    assert set(tr["hard_neg_by_kind"]) <= set(SC.HARD_NEGATIVES) and tr["hard_neg_sources"]
    va = D.render_split(str(tmp_path / "data"), "val", 4, 5.0, 0.0, bank_dir=None, engine="freefield", workers=1, hard_neg=1.0)
    assert "hard_neg" not in va["config"] and "hard_negatives" not in va
    # the knob cannot move the eval: a val split renders identically with the knob on or off
    va0 = D.render_split(str(tmp_path / "data0"), "val", 4, 5.0, 0.0, bank_dir=None, engine="freefield", workers=1)
    assert va["manifest_sha256"] == va0["manifest_sha256"]


def test_hard_neg_recipe_hash_catches_recipe_change():
    """The 2026-12-10 cache bug: PR #85 changed the vehicle hard negative from a static far vehicle to a
    passing-by one without bumping GENERATOR_VERSION, so render_split()'s config was identical and the validation
    run logged "already rendered, skipping" and trained on run-532e3b7b's exact clips. The recipe hash in
    done.json must change for that edit — and for any edit to any kind — so the cache invalidates on its own."""
    h = D.hard_neg_recipe_sha256()
    assert h == D.hard_neg_recipe_sha256() and len(h) == 64  # stable, and a full sha256
    # the pre-#85 vehicle recipe: same bank/range/height/snr/cap, but static — no motion, speed or dur keys.
    # That is exactly the edit that slipped through the old cache, so it must hash differently.
    old = {k: dict(v) for k, v in SC.HARD_NEGATIVES.items()}
    old["vehicle"] = {"bank": "vehicle", "range": (80, 150), "height": (0.4, 1.0),
                      "snr": (-10.0, 0.0), "cap_db_spl_at_1m": 90}
    assert D.hard_neg_recipe_sha256(old) != h
    # any single-field edit to any kind also changes it: a range, an SNR bound, a cap, a dropped kind
    for tweak in ({"vehicle": {**SC.HARD_NEGATIVES["vehicle"], "motion": "static"}},
                  {"vehicle": {**SC.HARD_NEGATIVES["vehicle"], "range": (80, 140)}},
                  {"animal": {**SC.HARD_NEGATIVES["animal"], "snr": (-9.0, 5.0)}},
                  {"drone": {**SC.HARD_NEGATIVES["drone"], "cap_db_spl_at_1m": 83}}):
        changed = {k: dict(v) for k, v in SC.HARD_NEGATIVES.items()}
        changed.update(tweak)
        assert D.hard_neg_recipe_sha256(changed) != h
    dropped = {k: v for k, v in SC.HARD_NEGATIVES.items() if k != "drone"}
    assert D.hard_neg_recipe_sha256(dropped) != h
    # key order does not matter: the hash is canonical, so the same recipe in another order is the same hash
    assert D.hard_neg_recipe_sha256(dict(reversed(list(SC.HARD_NEGATIVES.items())))) == h


def test_render_split_rerenders_when_recipe_changes(tmp_path, monkeypatch):
    """End to end through the skip decision: an unchanged recipe resume-skips, a changed recipe re-renders."""
    root = str(tmp_path / "data")
    logs = []
    first = D.render_split(root, "train", 8, 5.0, 0.0, bank_dir=None, engine="freefield", workers=1,
                           log=logs.append, hard_neg=1.0)
    assert first["config"]["hard_neg_recipe_sha256"] == D.hard_neg_recipe_sha256()
    logs.clear()
    again = D.render_split(root, "train", 8, 5.0, 0.0, bank_dir=None, engine="freefield", workers=1,
                           log=logs.append, hard_neg=1.0)
    assert any("skipping" in l for l in logs) and again == first  # nothing changed: resume-skip
    # the PR #85 edit, replayed: vehicle negative back to standing still far away. The recipe is narrowed to
    # that one kind so the re-rendered clips deterministically differ (every negative is a static vehicle,
    # where the first render mixed all seven kinds) — the unit test above pins the exact PR #85 recipe hash.
    patched = {"vehicle": {"bank": "vehicle", "range": (80, 150), "height": (0.4, 1.0),
                          "snr": (-10.0, 0.0), "cap_db_spl_at_1m": 90}}
    monkeypatch.setattr(SC, "HARD_NEGATIVES", patched)
    logs.clear()
    rerendered = D.render_split(root, "train", 8, 5.0, 0.0, bank_dir=None, engine="freefield", workers=1,
                                log=logs.append, hard_neg=1.0)
    assert not any("skipping" in l for l in logs)
    assert rerendered["config"]["hard_neg_recipe_sha256"] != first["config"]["hard_neg_recipe_sha256"]
    assert rerendered["manifest_sha256"] != first["manifest_sha256"]  # the clips themselves changed too
    # and the new recipe now resume-skips, so the cache still works once the render has happened
    logs.clear()
    D.render_split(root, "train", 8, 5.0, 0.0, bank_dir=None, engine="freefield", workers=1,
                   log=logs.append, hard_neg=1.0)
    assert any("skipping" in l for l in logs)


def test_share_validator(monkeypatch):
    assert _share("0") == 0.0 and _share("1") == 1.0 and _share("0.5") == 0.5
    for bad in ("1.5", "-0.1", "nope"):
        with pytest.raises((argparse.ArgumentTypeError, ValueError)):
            _share(bad)
    assert _env_share("AUDIO_HARD_NEG", 0.0) == 0.0
    monkeypatch.setenv("AUDIO_HARD_NEG", "0.5")
    assert _env_share("AUDIO_HARD_NEG", 0.0) == 0.5
    monkeypatch.setenv("AUDIO_HARD_NEG", "nope")
    with pytest.raises(SystemExit, match="AUDIO_HARD_NEG"):
        _env_share("AUDIO_HARD_NEG", 0.0)
