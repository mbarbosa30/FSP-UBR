"""The patrol ear is each intrusion at the 1 per hour threshold, not macro F1."""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
from fsp_audio.question import patrol_hearing, threshold_for_budget


def test_threshold_is_the_lowest_that_fits_the_budget():
    thr, met = threshold_for_budget({0.45: 52.6, 0.9: 4.0, 0.98: 0.8})
    assert thr == 0.98 and met is True


def test_when_nothing_is_quiet_enough_the_quietest_threshold_is_not_a_pass():
    thr, met = threshold_for_budget({0.45: 52.6, 0.98: 73.0})
    assert thr == 0.98 and met is False
    assert threshold_for_budget({}) == (None, False)


def test_patrol_hearing_is_per_intrusion_at_the_budget_threshold():
    summary = {"per_class": {"footsteps": {"recall": 0.11, "recall_ci95": [0.08, 0.15], "n": 200},
                              "cutting": {"recall": 0.6, "recall_ci95": [0.5, 0.7], "n": 80},
                              "dog_bark": {"recall": 0.9, "n": 40}},
               "doa": {"median_deg": 18.0, "n": 30, "by_class": {"footsteps": {"median_deg": 25.0, "n": 12}}}}
    point = {"threshold": 0.98, "recall": 0.26, "recall_ci95": [0.24, 0.28], "n": 1574,
             "test_false_alarms_per_h": 1.125, "test_false_alarms_per_h_ci95": [0.51, 2.14]}
    out = patrol_hearing(summary, point, ["footsteps", "cutting"])
    assert out["threshold"] == 0.98 and out["by_class"]["footsteps"]["recall"] == 0.11
    assert out["by_class"]["footsteps"]["direction_median_deg"] == 25.0
    assert "dog_bark" not in out["by_class"]
    assert out["sim_background_false_alarms_per_h"] == 1.125
    assert "classification threshold" in out["not_the_patrol_ear"]


def test_no_quiet_threshold_is_reported_as_missing():
    out = patrol_hearing({}, {"threshold": None, "note": "no threshold"}, ["footsteps"])
    assert out["threshold"] is None and out["by_class"] == {}
