import pytest

from edge import config as C
from edge.common import det
from edge.triggers import (apply_cooldown, disagreement, evaluate, frame_features, has_label, near_threshold, night_rain,
                           ood_score, random_sample)

P = det("person", 0.9, (0.1, 0.1, 0.3, 0.5))
V = det("vehicle", 0.8, (0.5, 0.5, 0.9, 0.9))
TR = C.DEFAULTS["triggers"]


def test_disagreement_none_when_equal_and_when_no_reference():
    assert disagreement([P, V], [P, V]) is None
    assert disagreement([P], None) is None


def test_disagreement_only_own_only_ref_and_label_mismatch():
    assert disagreement([P, V], [P])["only_own"] == ["vehicle"]
    assert disagreement([P], [P, V])["only_ref"] == ["vehicle"]
    d = disagreement([V], [det("clutter", 0.8, V["box"])])
    assert d["label_mismatch"] == [["vehicle", "clutter"]]


def test_disagreement_ignores_low_scores_and_far_boxes():
    low = det("vehicle", 0.1, V["box"])
    assert disagreement([P, low], [P]) is None
    far = det("person", 0.9, (0.7, 0.0, 0.9, 0.2))
    assert disagreement([P], [far])["only_own"] == ["person"]


def test_near_threshold_uses_class_threshold_and_default():
    th = {"person": 0.45, "default": 0.4}
    assert near_threshold([det("person", 0.47, P["box"])], th, 0.05)["hits"][0]["threshold"] == 0.45
    assert near_threshold([det("person", 0.60, P["box"])], th, 0.05) is None
    assert near_threshold([det("animal", 0.38, P["box"])], th, 0.05)["hits"][0]["threshold"] == 0.4
    assert near_threshold([det("animal", 0.38, P["box"])], {"person": 0.45}, 0.05) is None


def test_priority_and_rare_classes():
    lying = det("person_lying", 0.8, P["box"])
    assert has_label([lying], ["person_lying", "anomaly"], 0.3)["labels"] == ["person_lying"]
    posture = det("person", 0.8, P["box"], posture="lying")
    assert has_label([posture], ["person_lying"], 0.3) is not None
    assert has_label([P], ["person_lying", "anomaly"], 0.3) is None
    assert has_label([det("anomaly", 0.2, P["box"])], ["anomaly"], 0.3) is None
    assert has_label([det("fence_damage", 0.6, P["box"])], ["fence_damage", "animal"], 0.3) is not None


def test_night_and_rain():
    rain = ["rain", "storm"]
    assert night_rain([P], {"luma": 30.0}, 40.0, rain)["night"] is True
    assert night_rain([P], {"luma": 120.0, "context": {"weather": "Rain"}}, 40.0, rain)["rain"] is True
    assert night_rain([P], {"luma": 120.0, "context": {"weather": "clear"}}, 40.0, rain) is None
    assert night_rain([], {"luma": 10.0}, 40.0, rain) is None            # nothing detected: not worth a clip
    assert night_rain([P], {}, 40.0, rain) is None


def test_ood_score_picks_largest_feature_z():
    ref = {"luma": [110.0, 45.0], "sat": [0.25, 0.15]}
    z, which = ood_score({"luma": 10.0, "sat": 0.25}, {"luma": [110.0, 45.0], "sat": [0.25, 0.15]})
    assert which == "luma" and z == pytest.approx(100 / 45)
    assert ood_score({}, ref) == (0.0, "")
    z, _ = ood_score({"luma": 400.0}, {"luma": [110.0, 45.0]})
    assert z > 6


def test_random_sample_deterministic_and_about_one_percent():
    assert random_sample(5, 0.01, "a") == random_sample(5, 0.01, "a")
    hits = sum(random_sample(i, 0.01, "edge") for i in range(20000))
    assert 120 < hits < 280                                         # 1% of 20000 = 200
    assert not any(random_sample(i, 0.0) for i in range(1000))
    assert all(random_sample(i, 1.0) for i in range(100))
    assert [random_sample(i, 0.01, "x") for i in range(500)] != [random_sample(i, 0.01, "y") for i in range(500)]


def _rec(own, ref=None, meta=None, seq=1):
    return {"seq": seq, "t": 0.0, "own": own, "ref": ref, "meta": meta or {"luma": 120.0, "luma_std": 50.0, "sat": 0.25}}


def test_evaluate_orders_by_priority_and_honours_flag_and_enabled():
    lying = det("person_lying", 0.9, P["box"])
    r = _rec([lying, V], ref=[V])
    kinds = [t["kind"] for t in evaluate(r, TR, flag={"note": "look"})]
    assert kinds[0] == "operator_flag" and "priority_class" in kinds and "disagreement" in kinds
    assert [t["priority"] for t in evaluate(r, TR)] == sorted(t["priority"] for t in evaluate(r, TR))
    off = {**TR, "priority_class": {**TR["priority_class"], "enabled": False}}
    assert "priority_class" not in [t["kind"] for t in evaluate(r, off)]
    assert evaluate(_rec([P], ref=[P]), TR) == []


def test_evaluate_random_sample_and_ood():
    cfg = {**TR, "random_sample": {**TR["random_sample"], "enabled": True, "rate": 1.0}}
    assert [t["kind"] for t in evaluate(_rec([]), cfg)] == ["random_sample"]
    weird = _rec([], meta={"luma": 255.0, "luma_std": 0.0, "sat": 0.0})
    assert "ood" in [t["kind"] for t in evaluate(weird, TR)]


def test_cooldown_per_kind_is_pure():
    t = [{"kind": "disagreement", "priority": 2, "detail": {}}]
    kept, last = apply_cooldown(t, {}, 100.0, TR)
    assert kept == t and last == {"disagreement": 100.0}
    kept2, last2 = apply_cooldown(t, last, 110.0, TR)                # cooldown_s is 30
    assert kept2 == [] and last2 == last
    kept3, _ = apply_cooldown(t, last, 131.0, TR)
    assert kept3 == t
    assert last == {"disagreement": 100.0}                           # the input was not mutated


def test_frame_features_tell_dark_from_bright():
    import numpy as np
    dark = frame_features(np.full((64, 64, 3), 10, np.uint8))
    bright = frame_features(np.full((64, 64, 3), 200, np.uint8))
    assert dark["luma"] < 20 < 150 < bright["luma"]
