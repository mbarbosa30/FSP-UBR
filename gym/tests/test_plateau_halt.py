"""Plateau rule and halt escalation in gym/train_detector.py.

Regression test for v7 (2026-12-08): the detector's validation mAP50 peaked at
0.944 at the 2nd recorded epoch and then declined to 0.912 by epoch 9/10, the watcher logged
"[gym] stopping early: validation mAP50 has not beaten 0.944 by 0.005 in the
last 5 epochs", and training still ran on to epoch 11 until the process was
killed from the terminal. The rule fired; the SIGINT-only stop did not.
These tests pin the rule on v7's own values and pin the escalation that now
backs the stop. No torch needed: the helpers under test only read metrics.csv.
"""
import signal
import threading

import train_detector as td


# v7's own shape: 0.944 at the 2nd recorded epoch (the DGX log says
# "best 0.944 at epoch 2 of 7"), then a steady decline.
V7_FIRST_7 = [0.930, 0.944, 0.935, 0.930, 0.926, 0.922, 0.918]
V7_FIRST_10 = V7_FIRST_7 + [0.912, 0.912, 0.912]


def test_v7_plateau_fires_at_seven_epochs():
    reason, diag = td.plateau_decision(V7_FIRST_7, patience=5, min_delta=0.005, min_epochs=6)
    assert reason is not None
    assert "0.944" in reason and "epoch 2 of 7" in reason and "last 5 epochs" in reason
    assert diag["epochs"] == 7 and diag["best"] == 0.944 and diag["best_epoch"] == 2
    assert diag["slope"] < 0


def test_v7_plateau_still_fires_at_ten_epochs():
    reason, diag = td.plateau_decision(V7_FIRST_10, patience=5, min_delta=0.005, min_epochs=6)
    assert reason is not None and "0.944" in reason
    assert diag["epochs"] == 10 and diag["last_window_max"] == 0.922


def test_rising_run_continues():
    reason, _ = td.plateau_decision([0.80, 0.82, 0.84, 0.86, 0.88, 0.90, 0.91],
                                    patience=5, min_delta=0.005, min_epochs=6)
    assert reason is None


def test_too_few_epochs_continues():
    reason, diag = td.plateau_decision([0.944, 0.935, 0.930, 0.926, 0.922],
                                       patience=5, min_delta=0.005, min_epochs=6)
    assert reason is None and diag["epochs"] == 5


def test_upward_trend_gets_another_window():
    # Last 5 never beat the early 0.944, but the recent trend is up: reprieve.
    vals = [0.944, 0.900, 0.895, 0.890, 0.888, 0.900, 0.910, 0.920, 0.930, 0.938]
    reason, diag = td.plateau_decision(vals, patience=5, min_delta=0.005, min_epochs=6)
    assert reason is None and diag["slope"] > 0


def test_patience_zero_never_stops():
    reason, _ = td.plateau_decision(V7_FIRST_10, patience=0, min_delta=0.005, min_epochs=6)
    assert reason is None


def _metrics_csv(path, rows):
    path.write_text("epoch,step,val/ema_mAP_50,val/mAP_50,train/loss\n" +
                    "".join(f"{e},{s},{ema},{raw},{loss}\n" for e, s, ema, raw, loss in rows))


def test_read_series_prefers_ema_and_sorts(tmp_path):
    p = tmp_path / "metrics.csv"
    _metrics_csv(p, [(2, 200, 0.930, 0.925, 3.1), (0, 10, "", "", 3.4),
                     (1, 100, 0.935, 0.930, 3.2), (2, 210, 0.931, 0.926, 3.0)])
    assert td.read_val_map50_series(str(p)) == [0.935, 0.931]  # epoch 0 has no val: skipped; last row per epoch wins


def test_read_series_falls_back_to_raw_map50(tmp_path):
    p = tmp_path / "metrics.csv"
    p.write_text("epoch,step,val/mAP_50\n0,10,0.90\n1,100,0.91\n")
    assert td.read_val_map50_series(str(p)) == [0.90, 0.91]


def test_read_series_missing_file_is_empty(tmp_path):
    assert td.read_val_map50_series(str(tmp_path / "nope.csv")) == []


def test_escalation_fires_sigterm_when_training_stuck():
    sent = []
    done = threading.Event()  # never set: training is still running
    assert td.wait_and_escalate(done, sent.append, timeout_s=0.02) is True
    assert sent == [signal.SIGTERM]


def test_escalation_quiet_when_training_finished():
    sent = []
    done = threading.Event()
    done.set()
    assert td.wait_and_escalate(done, sent.append, timeout_s=0.02) is False
    assert sent == []
