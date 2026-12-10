"""Per-class threshold check: threshold vs ranking vs too-few-ground-truth, on exact per-image scores
and on the coarse pr_curve fallback."""
import json, os, sys

import pytest

GYM = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, GYM)
import detscore as DS
import per_class_threshold as PCT


def _recall_at(tps, n_gt, conf):
    tp = sum(1 for s, ok in tps if ok and s >= conf)
    return round(tp / n_gt, 4) if n_gt else 0.0


def _eval(classes, conf=0.35, exact=True):
    """classes: {name: (tps [(score, is_tp)], n_gt)} -> an eval.json-shaped dict."""
    ap50, rec, curves, per = {}, {}, {}, []
    for i, (name, (tps, n_gt)) in enumerate(classes.items()):
        ap50[name] = round(DS.ap(list(tps), n_gt), 4)
        rec[name] = _recall_at(tps, n_gt, conf)
        curves[name] = DS.pr_curve(list(tps), n_gt)
        per.append({"tps": {str(i): [[round(float(s), 3), int(ok)] for s, ok in tps]}, "n_gt": {str(i): n_gt}})
    ev = {"map50": 0.5, "images": 10, "conf": conf, "test_set_sha256": "x" * 64, "label": "SIM",
          "ap50": ap50, "recall": rec, "pr_curve": {"by_class": curves}}
    if exact:
        ev["per_image_scores"] = per
    return ev


def test_threshold_class():
    # 20 GT; the true boxes score 0.10-0.29, the false positives 0.40-0.90: at conf 0.35 recall is 0,
    # at 0.15 it is 1.0 at decent precision -> a threshold problem, not a data problem.
    tps = [(round(0.10 + 0.01 * i, 2), 1) for i in range(20)] + [(round(0.40 + 0.05 * i, 2), 0) for i in range(10)]
    rep = PCT.analyse(_eval({"handbag": (tps, 20)}))
    e = rep["classes"]["handbag"]
    assert rep["eval"]["source"].startswith("per_image_scores")
    assert e["verdict"] == "threshold" and e["n_gt"] == 20
    assert e["recall_at_working_conf"] == 0.0 and e["best_f1_recall"] == pytest.approx(1.0)
    assert e["best_f1_threshold"] < 0.35


def test_ranking_class():
    # 20 GT, only 3 ever found, however low the threshold goes: lowering it only adds false alarms.
    tps = [(0.9, 1), (0.8, 1), (0.7, 1)] + [(round(0.6 - 0.02 * i, 2), 0) for i in range(30)]
    rep = PCT.analyse(_eval({"dog": (tps, 20)}))
    e = rep["classes"]["dog"]
    assert e["verdict"] == "ranking" and e["max_recall_any_threshold"] == pytest.approx(0.15)


def test_ok_class():
    tps = [(round(0.9 - 0.02 * i, 2), 1) for i in range(18)] + [(0.2, 0), (0.15, 0)]
    rep = PCT.analyse(_eval({"person": (tps, 20)}))
    e = rep["classes"]["person"]
    assert e["verdict"] == "ok" and e["f1_at_working_conf"] >= e["best_f1"] - 0.05


def test_too_few_gt():
    tps = [(0.9, 1), (0.8, 1), (0.3, 0)]
    rep = PCT.analyse(_eval({"fence_damage": (tps, 4)}))
    assert rep["classes"]["fence_damage"]["verdict"] == "too_few_gt"


def test_coarse_curve_fallback_gives_same_verdicts():
    tps_thr = [(round(0.10 + 0.01 * i, 2), 1) for i in range(20)] + [(round(0.40 + 0.05 * i, 2), 0) for i in range(10)]
    tps_rank = [(0.9, 1), (0.8, 1), (0.7, 1)] + [(round(0.6 - 0.02 * i, 2), 0) for i in range(30)]
    rep = PCT.analyse(_eval({"handbag": (tps_thr, 20), "dog": (tps_rank, 20)}, exact=False))
    assert rep["eval"]["source"].startswith("pr_curve")
    assert rep["classes"]["handbag"]["verdict"] == "threshold"
    assert rep["classes"]["dog"]["verdict"] == "ranking"
    assert rep["classes"]["handbag"]["n_gt"] is None   # the coarse curve does not carry n_gt: said so


def test_missing_class_reported_not_crashed():
    rep = PCT.analyse(_eval({"person": ([(0.9, 1)], 1)}), classes=["person", "ghost"])
    assert rep["classes"]["ghost"]["verdict"] == "no_data"


def test_cli_writes_report(tmp_path):
    ev = _eval({"dog": ([(0.9, 1), (0.8, 1), (0.7, 1)] + [(0.5, 0)] * 10, 20)})
    p = tmp_path / "eval.json"; json.dump(ev, open(p, "w"))
    out = tmp_path / "rep.json"
    import subprocess
    r = subprocess.run([sys.executable, os.path.join(GYM, "per_class_threshold.py"), "--eval", str(p),
                        "--classes", "dog", "--out", str(out)], capture_output=True, text=True)
    assert r.returncode == 0, r.stderr
    assert json.load(open(out))["classes"]["dog"]["verdict"] == "ranking"
    assert "dog: ranking" in r.stdout
