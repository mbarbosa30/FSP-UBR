"""The Lab whisker chain (round 11): a scored model shows a 95% interval only if
the scorer stored one, and the next scored model (v7 detector) must store one.
eval_detector.py computes the per-image bootstrap interval and card_eval() carries
it into the model card's eval block, which the hub publishes and the Lab reads as
ev.map50_ci95. The six scored models on the hub predate PR #4 (merged 20:25 UTC;
the v6 detector eval posted ~16:55 UTC), so all read "(no interval stored)" —
a data gap, not a field mismatch. These tests pin the writer side: no interval
is invented, and a real one survives the card unchanged.
"""
import eval_detector


def _eval(**over):
    out = {"map50": 0.907, "map50_ci95": [0.88, 0.92], "scorer": {"version": 3},
           "test_set_sha256": "d45f1db4", "test_set_fingerprint": "labels+pixels:v1",
           "resolution": 512, "size": "nano", "recall": {"person": 0.9},
           "ms_per_image": 10.3, "latency_p50_ms": 14.2, "latency_p95_ms": 18.7, "latency_metric": "p95", "images": 472, "label": "SIM"}
    out.update(over)
    return out


def test_card_eval_keeps_the_bootstrap_interval_and_scorer():
    card = eval_detector.card_eval(_eval(), "run-v7")
    assert card["map50_ci95"] == [0.88, 0.92]
    assert card["map50"] == 0.907
    assert card["scorer_version"] == 3
    assert card["latency_p95_ms"] == 18.7 and card["latency_metric"] == "p95"
    assert card["test_set_fingerprint"] == "labels+pixels:v1"
    assert card["run_id"] == "run-v7"


def test_card_eval_keeps_a_missing_interval_missing():
    # An old eval with no interval must stay interval-less: the Lab shows
    # "no interval stored", never an invented whisker.
    card = eval_detector.card_eval(_eval(map50_ci95=None), "run-old")
    assert card["map50_ci95"] is None
    assert card["map50"] == 0.907


def test_card_eval_keeps_the_interval_for_a_new_scorer_version():
    card = eval_detector.card_eval(_eval(map50_ci95=[0.75, 0.82], scorer={"version": 3}), "run-v7")
    assert card["map50_ci95"] == [0.75, 0.82]
    assert card["scorer_version"] == 3
