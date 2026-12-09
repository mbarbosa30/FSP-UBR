"""Regressions for UBR blackbox discovery and offline replay reports."""
import json
from pathlib import Path
import sys

import divergence

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "fieldkit" / "rover"))
import fsp_ubr


def test_discovery_and_selection_accept_current_and_legacy_segments(tmp_path, monkeypatch):
    monkeypatch.setenv("FSP_UBR_ROOT", str(tmp_path))
    monkeypatch.delenv("FSP_UBR_BLACKBOX", raising=False)
    blackbox = tmp_path / "recorder" / "blackbox"
    blackbox.mkdir(parents=True)
    names = ["seg-1796489000000-av.mkv", "seg-1796489001000.mkv", "seg-1796489002000-v.mkv"]
    for name in names + ["seg-1796489000000-debug.mkv", "seg-1796489100000-av.mkv"]:
        (blackbox / name).touch()

    (blackbox / names[2]).unlink()
    assert fsp_ubr.discover()["blackbox"] == str(blackbox)
    (blackbox / names[2]).touch()
    assert fsp_ubr.bb_segments(str(blackbox), 1796489000, 1796489003) == [
        str(blackbox / name) for name in names
    ]


def test_replay_report_preserves_frames_when_latency_is_missing(tmp_path):
    logs = tmp_path / "fsp" / "shadow" / "logs"
    logs.mkdir(parents=True)
    replay = logs / "replay.jsonl"
    frames = [{"t": 1796489000, "latency_ms": None}, {"t": 1796489001, "latency_ms": None},
              {"t": 1796489002}]
    replay.write_text("\n".join(map(json.dumps, frames)))
    summary = divergence.main(str(tmp_path))["perception"]["shadow"]
    assert summary["frames"] == 3
    assert summary["p50_ms"] is None
    assert summary["p95_ms"] is None

    frames += [{"t": 1796489003, "latency_ms": 14.5}]
    replay.write_text("\n".join(map(json.dumps, frames)))
    summary = divergence.main(str(tmp_path))["perception"]["shadow"]
    assert summary["frames"] == 4
    assert summary["p50_ms"] == summary["p95_ms"] == 14.5
