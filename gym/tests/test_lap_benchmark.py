import gzip
import json
from zipfile import ZipFile

import pytest

import lap_benchmark as benchmark
import lap_memory


def archive_fixture(tmp_path, missing_stop=False):
    ids = ["lap-a", "lap-b", "lap-c"]
    orders, messages = [], []
    for i, lap_id in enumerate(ids):
        t = 150 * i
        orders.extend([{"command_id": lap_id, "event": "order", "accepted": True, "kind": "PATH"},
                       {"command_id": lap_id, "event": "status", "state": "executing", "ts": t},
                       {"command_id": lap_id, "event": "status", "state": "done", "ts": t + 101}])
        events = [{"phase": "path_start", "stops": 9, "path_m": 18, "ts": t},
                  {"phase": "path_end", "ts": t + 101}]
        for stop in range(9):
            if missing_stop and i == 1 and stop == 3:
                continue
            events.append({"phase": "path_stop", "ts": t+5+stop*11, "pose": [stop*2, 0],
                           "index": stop, "id": str(stop), "dwell_s": 5})
        for row in events:
            messages.append({"MESSAGE": "[command-result] " + json.dumps(dict(row, mission_id=lap_id))})
    rows = lambda records: "\n".join(map(json.dumps, records)).encode()
    path = tmp_path / "synthetic.zip"
    params = [{"key": k, "value": v} for k,v in [("v_cap", 0.5), ("motion.turn_dps", 90), ("motion.wait_s", 1)]]
    with ZipFile(path, "w") as archive:
        archive.writestr("data/logs/logs/runs.jsonl", rows(orders))
        archive.writestr("data/journal/system-1530-1730.json.gz", gzip.compress(rows(messages)))
        archive.writestr("data/sim-calibration/field_calibration.json", json.dumps({"params": params}))
    return path, ids


def test_freeze_and_score(tmp_path, monkeypatch):
    monkeypatch.delenv("FSP_FIELD_SIM", raising=False)
    path, ids = archive_fixture(tmp_path)
    data = benchmark.freeze(path, ids)
    assert "pose" not in json.dumps(data) and "lap-a" not in json.dumps(data)
    scores = benchmark.score(data)["scenarios"]
    assert scores["archived_cap_paving"]["interval_count"] == 24
    turns = scores["archived_cap_turn_wait"]
    assert turns["interval_count"] == 21
    assert turns["laps"][0]["scored_field_s"] == 77
    assert turns["laps"][0]["intervals"][0]["turn_wait_s"] == 1
    assert scores["default_paving"]["laps"][0]["elapsed_field_s"] == 101
    for series in scores.values():
        for lap in series["laps"]:
            for row in lap["intervals"]:
                assert row["sim_minus_field_s"] == pytest.approx(row["sim_s"] - row["observed_s"])


def test_freeze_rejects_missing_checkpoint(tmp_path):
    path, ids = archive_fixture(tmp_path, missing_stop=True)
    with pytest.raises(ValueError, match="incomplete"):
        benchmark.freeze(path, ids)


def test_memory_replay_uses_only_completed_laps(tmp_path, monkeypatch):
    monkeypatch.delenv("FSP_FIELD_SIM", raising=False)
    path, ids = archive_fixture(tmp_path)
    timing = benchmark.score(benchmark.freeze(path, ids))
    result = lap_memory.compare(timing)
    assert result["engram_count"] == 21
    assert result["scored_intervals"] == 14
    assert result["mean_absolute_error_s"]["segment_memory"] == pytest.approx(0)
    engrams = {x["engram_id"]: x for x in result["engrams"]}
    assert len(engrams) == 21
    for row in result["retrieval_trace"]:
        prior = [engrams[ref] for ref in row["retrieved_engrams"]]
        assert [x["content"]["lap"] for x in prior] == list(range(1, row["lap"]))
        assert all(x["visibility"] == "private" and x["evidence_class"] == "FIELD" for x in prior)
        assert all(x["subject_ref"] == f"segment-{row['segment']}" for x in prior)


def test_inconsistent_frozen_or_different_config_rejected(tmp_path, monkeypatch):
    path, ids = archive_fixture(tmp_path)
    data = benchmark.freeze(path, ids)
    monkeypatch.setenv("FSP_FIELD_SIM", "another-profile.json")
    with pytest.raises(ValueError, match="unset"):
        benchmark.score(data)
    data["laps"][0]["tail_s"] += 5
    with pytest.raises(ValueError, match="account"):
        benchmark.validate(data)
