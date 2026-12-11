"""Parent-pipeline heartbeat forwarding (round 10): a child run's beat (detector
epoch, patrol iteration) is forwarded to the parent pipeline run, so the hub
shows the parent Live through a long stage instead of Stalled, with the child's
epoch, metrics and log line. A failed forward never raises and never blocks the
child run."""
import pathlib
import time

import pipeline


class _FakeHub:
    def __init__(self, fail=False):
        self.fail = fail
        self.beats = []

    def heartbeat(self, run_id, **kw):
        if self.fail:
            raise RuntimeError("hub down")
        self.beats.append({"run_id": run_id, **kw})
        return {"ok": True}


def _state(tmp_path, run_id="run-parent", stages=None):
    d = tmp_path / "full"
    st = {"run_id": run_id, "stages": stages or {"render": {"status": "done"}, "train": {"status": "running"}}}
    pipeline.write(str(d), st)
    return str(d)


def test_stage_progress_counts_finished_stages_before_the_stage():
    n = len(pipeline.STAGES)
    st = {"stages": {"render": {"status": "done"}, "train": {"status": "running"}, "eval": {"status": "waiting"}}}
    assert pipeline.stage_progress(st, "train", 0.5) == (1 + 0.5) / n
    assert pipeline.stage_progress(st, "train", 0.0) == 1 / n
    assert pipeline.stage_progress(st, "train", 1.0) == 2 / n
    assert pipeline.stage_progress(st, "train", None) == 1 / n
    assert pipeline.stage_progress(st, "patrol", 0.0) == 1 / n   # only render is done; train is still running
    st2 = {"stages": {"render": {"status": "done"}, "train": {"status": "done"}, "eval": {"status": "done"}}}
    assert pipeline.stage_progress(st2, "patrol", 0.0) == 3 / n   # render + train + eval done before patrol
    assert pipeline.stage_progress({"stages": {}}, "train", 0.5) == 0.5 / n
    st["stages"]["native_motion"] = {"status": "done"}
    assert pipeline.stage_progress(st, "train", 0.5) == (2 + 0.5) / (n + 1)
    st["stages"]["native_motion"] = {"status": "skipped"}
    assert pipeline.stage_progress(st, "train", 0.5) == (1 + 0.5) / n


def test_forward_posts_parent_epoch_metrics_log_tail(monkeypatch, tmp_path):
    hub = _FakeHub()
    monkeypatch.setattr(pipeline, "hub", lambda: hub)
    d = _state(tmp_path)
    assert pipeline.forward_heartbeat(d, "train", 3 / 27, metrics={"val/map50": 0.935, "best_map50": 0.944},
                                      log_tail="epoch 2: map50 0.9354 loss 3.2144", epoch=2) is True
    assert len(hub.beats) == 1
    b = hub.beats[0]
    assert b["run_id"] == "run-parent" and b["stage"] == "train" and b["epoch"] == 2
    assert b["progress"] == (1 + 3 / 27) / len(pipeline.STAGES)
    assert b["metrics"] == {"val/map50": 0.935, "best_map50": 0.944}
    assert b["log_tail"] == "epoch 2: map50 0.9354 loss 3.2144"


def test_forward_throttles_to_60s_but_force_posts(monkeypatch, tmp_path):
    hub = _FakeHub()
    monkeypatch.setattr(pipeline, "hub", lambda: hub)
    clock = [1000.0]
    monkeypatch.setattr(time, "time", lambda: clock[0])
    d = _state(tmp_path, run_id="run-throttle")
    assert pipeline.forward_heartbeat(d, "train", 0.1, epoch=0) is True
    assert pipeline.forward_heartbeat(d, "train", 0.2, epoch=1) is False   # throttled: no second post
    assert len(hub.beats) == 1
    assert pipeline.forward_heartbeat(d, "train", 0.2, epoch=1, force=True) is True
    assert len(hub.beats) == 2
    clock[0] = 1061.0
    assert pipeline.forward_heartbeat(d, "train", 0.3, epoch=2) is True
    assert len(hub.beats) == 3


def test_forward_liveness_only_when_frac_none(monkeypatch, tmp_path):
    hub = _FakeHub()
    monkeypatch.setattr(pipeline, "hub", lambda: hub)
    d = _state(tmp_path, run_id="run-liveness")
    assert pipeline.forward_heartbeat(d, "patrol", None, log_tail="zoo: phase 2 (2/5 phases)") is True
    b = hub.beats[0]
    assert b["stage"] == "patrol" and b["progress"] is None and b["log_tail"].startswith("zoo:")


def test_forward_never_posts_without_parent_and_never_raises(monkeypatch, tmp_path):
    hub = _FakeHub()
    monkeypatch.setattr(pipeline, "hub", lambda: hub)
    d = tmp_path / "empty"
    assert pipeline.forward_heartbeat(str(d), "train", 0.5, epoch=1) is False
    assert hub.beats == []
    monkeypatch.setattr(pipeline, "hub", lambda: _FakeHub(fail=True))
    d2 = _state(tmp_path, run_id="run-down")
    assert pipeline.forward_heartbeat(d2, "train", 0.5, epoch=1) is False
    monkeypatch.setattr(pipeline, "hub", lambda: None)
    assert pipeline.forward_heartbeat(d2, "train", 0.5, epoch=1) is False


# The two shell links the forwarding chain depends on, pinned as text so a
# refactor of the launcher cannot silently drop them (round 11):
#   * train_detector.py and fsp_patrol/train.py forward each beat only when
#     FSP_PIPELINE is set — fsp_full.sh must export it for the whole run;
#   * the next scored model carries a 95% interval only if the full run's final
#     eval_detector call publishes it — it must not pass --no-publish (the
#     baseline evals above it do, deliberately: they must not overwrite the card).
def test_full_run_exports_fsp_pipeline_for_its_children():
    sh = (pathlib.Path(__file__).resolve().parent.parent / "fsp_full.sh").read_text()
    assert 'export FSP_PIPELINE="$FULL_DIR"' in sh


def test_full_run_final_eval_publishes_its_interval():
    sh = (pathlib.Path(__file__).resolve().parent.parent / "quickstart.sh").read_text()
    lines = [l for l in sh.splitlines() if "eval_detector.py" in l and '--model-id "$MODEL_ID"' in l]
    assert len(lines) == 1
    assert '--run-id "$RUN_ID"' in lines[0]
    assert "--no-publish" not in lines[0]
