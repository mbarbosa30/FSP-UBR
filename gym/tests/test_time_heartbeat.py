"""Time-based heartbeats (round 14): a run must hear from its trainer every 60 s,
not only when an epoch/round finishes.

Regression for run-eec1c50b (2026-12-08/09): the detector heartbeated once per
finished epoch (~6 min apart) while the hub calls a run Stalled after 300 s
without a beat, so the parent and the detector child both flipped Live ->
Stalled -> Live between epochs while training was fine. Audio and nav had no
heartbeat at all, and render/export/parity/deploy/field_fa plus the background
waits had none between stage boundaries. These tests pin the time-based beat in
the detector watcher, the "auto" stage derivation for background shell beats,
and the shell/child wiring that carries them. No torch needed.
"""
import pathlib
import os
import subprocess

import pipeline
import train_detector as td


# --- detector liveness payload (gym/train_detector.py) ------------------------

def test_liveness_payload_before_first_epoch_is_liveness_only():
    ep, prog, metrics, tail = td.liveness_payload(None, None, None, 27)
    assert ep is None and prog is None and metrics is None
    assert tail == "training — first epoch in progress (no finished epoch yet)"


def test_liveness_payload_repeats_last_epoch_as_in_progress():
    # v7-retry shape: epoch 3 finished, val 0.9267, best 0.9308, 27 epochs total.
    m = {"val/map50": 0.9267, "best_map50": 0.9308}
    ep, prog, metrics, tail = td.liveness_payload(3, m, 0.9267, 27)
    assert ep == 3
    assert prog == 4 / 27
    assert metrics == m   # the same numbers, not a new epoch's
    assert tail == "epoch 4 in progress — last finished epoch 3: map50 0.9267"


def test_liveness_payload_without_map50_omits_it():
    ep, prog, metrics, tail = td.liveness_payload(1, {"train/loss": 3.1}, None, 27)
    assert ep == 1 and prog == 2 / 27
    assert tail == "epoch 2 in progress" and "map50" not in tail


def test_liveness_payload_without_epoch_total_has_no_progress():
    ep, prog, metrics, tail = td.liveness_payload(0, {"val/map50": 0.5}, 0.5, None)
    assert ep == 0 and prog is None


# --- pipeline "auto" stage (gym/pipeline.py) ---------------------------------

class _FakeHub:
    def __init__(self):
        self.beats = []

    def heartbeat(self, run_id, **kw):
        self.beats.append({"run_id": run_id, **kw})
        return {"ok": True}


def _stages(**kw):
    return {"run_id": "run-parent", "stages": {k: {"status": v} for k, v in kw.items()}}


def test_running_stage_prefers_running_then_next_unfinished():
    assert pipeline.running_stage(_stages(render="running")) == "render"
    assert pipeline.running_stage(_stages(render="done", train="running")) == "train"
    # dataset build: render done, train not started yet — the run is heading into train.
    assert pipeline.running_stage(_stages(render="done")) == "train"
    assert pipeline.running_stage(_stages(render="done", train="done", eval="done")) == "export"
    # a failed stage is terminal: the beat belongs to the next unfinished stage.
    assert pipeline.running_stage(_stages(render="done", train="failed", eval="waiting")) == "eval"
    assert pipeline.running_stage({"run_id": "run-x", "stages": {k: {"status": "done"} for k in pipeline.STAGES}}) == "waiting"


def test_heartbeat_auto_labels_beat_with_running_stage(monkeypatch):
    hub = _FakeHub()
    monkeypatch.setattr(pipeline, "hub", lambda: hub)
    pipeline.heartbeat(_stages(render="done", train="running"), "auto")
    assert len(hub.beats) == 1
    assert hub.beats[0]["stage"] == "train"
    pipeline.heartbeat(_stages(render="done"), "auto")
    assert hub.beats[1]["stage"] == "train"   # build gap: heading into train
    pipeline.heartbeat(_stages(render="done", train="done", eval="done", export="running"), "export")
    assert hub.beats[2]["stage"] == "export"   # explicit stage still wins


def test_heartbeat_auto_never_posts_without_run(monkeypatch):
    hub = _FakeHub()
    monkeypatch.setattr(pipeline, "hub", lambda: hub)
    pipeline.heartbeat({"stages": {"train": {"status": "running"}}}, "auto")
    assert hub.beats == []


# --- wiring pins (text, like test_pipeline_forward.py) ------------------------
# The cadence itself is pinned by the helpers above plus the 60 s throttles
# already tested in test_live_heartbeat.py / test_pipeline_forward.py; these
# pins stop a refactor of the launchers from silently dropping the beats.

_GYM = pathlib.Path(__file__).resolve().parent.parent
_FULL = (_GYM / "fsp_full.sh").read_text()
_DET = (_GYM / "train_detector.py").read_text()
_AUD = pathlib.Path(_GYM / ".." / "fsp_audio" / "train.py").read_text()
_NAV = pathlib.Path(_GYM / ".." / "fsp_patrol" / "navigate.py").read_text()
_PAT = pathlib.Path(_GYM / ".." / "fsp_patrol" / "train.py").read_text()


def test_stopping_parent_heartbeat_reaps_its_timer_and_releases_output(tmp_path):
    wrapper = tmp_path / "sleep"
    wrapper.write_text('#!/bin/sh\nprintf "%s\\n" "$$" > "$FULL_DIR/timer"\nexec /bin/sleep "$@"\n')
    wrapper.chmod(0o755)
    functions = _FULL.split('HB_PID=""\n', 1)[1].split("# The night must", 1)[0]
    script = functions + '''
P() { :; }
exec 9>"$FULL_DIR/launcher-lock"
hb_start
for ((i=0;i<100;i++)); do [ -s "$FULL_DIR/timer" ] && break; /bin/sleep .02; done
read -r timer < "$FULL_DIR/timer" || exit 1
hb_stop
! kill -0 "$timer" 2>/dev/null
'''
    subprocess.run(["bash", "-c", script], timeout=5, check=True, capture_output=True,
                   env={**os.environ, "FULL_DIR":str(tmp_path), "HJ_URL":"fixture", "HJ_RUNNER_TOKEN":"fixture",
                        "PATH":str(tmp_path) + os.pathsep + os.environ["PATH"]})


def test_full_run_background_loop_covers_long_stages():
    assert "hb_start()" in _FULL and "hb_stop()" in _FULL
    assert "trap 'hb_stop 2>/dev/null; P finish" in _FULL   # the loop dies with the run
    # one loop per long span, each anchored where the span starts:
    assert "hb_start   # render + dataset build" in _FULL      # quickstart: render/train/eval
    assert "hb_start   # export + parity + deploy" in _FULL
    # One uninterrupted parent heartbeat covers export, audio and its held-out
    # noise test. Check the commands in that span, not the wording of a comment.
    commands = [s.partition("#")[0].strip() for s in _FULL.splitlines()]
    for token in ('"$SRC/fsp_audio/audio.sh"', '"$GYM/musan_gate.py" run'):
        index = next(i for i, s in enumerate(commands) if token in s)
        assert [s for s in commands[:index] if s in ("hb_start", "hb_stop")][-1:] == ["hb_start"]
        assert [s for s in commands[index:] if s in ("hb_start", "hb_stop")][:1] == ["hb_stop"]
    assert "hb_start   # nav: 24 rounds" in _FULL
    assert "hb_start   # field_fa: a long run" in _FULL
    assert _FULL.count("hb_start") >= 7   # the five spans above + two background waits
    assert _FULL.count("hb_stop") >= 7
    # the old single pings before the background waits are gone: the waits are
    # 20-40 min long, one ping at the start still let the parent go Stalled.
    assert 'P heartbeat "$FULL_DIR" field-check' not in _FULL
    assert 'P heartbeat "$FULL_DIR" specs' not in _FULL
    assert 'P heartbeat "$FULL_DIR" auto' in _FULL


def test_detector_watcher_beats_on_time_not_only_on_epoch_end():
    assert "time_beat()" in _DET
    assert "liveness_payload(last_beat" in _DET
    assert "time_beat()   # first liveness beat" in _DET


def test_audio_beats_per_epoch_and_forwards_to_parent():
    assert 'hb.beat(stage="audio"' in _AUD
    assert 'forward_parent("audio"' in _AUD
    assert "forward_heartbeat(os.environ[\"FSP_PIPELINE\"], stage" in _AUD


def test_nav_beats_per_round_and_on_a_timer_and_forwards_to_parent():
    assert 'hb.beat(stage="nav"' in _NAV
    assert 'forward_parent("nav"' in _NAV
    assert "nav_time_beat" in _NAV and "_nav_stop.wait(60)" in _NAV
    assert "_nav_stop.set()" in _NAV


def test_patrol_still_beats_per_iteration():
    assert 'hb.beat(stage="patrol"' in _PAT
