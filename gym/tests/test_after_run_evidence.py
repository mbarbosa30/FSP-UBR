import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import after_run_evidence as follow


def test_replaced_pipeline_stops_before_writing(tmp_path):
    (tmp_path / "pipeline.json").write_text(json.dumps({"run_id":"other","paths":{"detector_out":str(tmp_path)}}))
    with pytest.raises(ValueError):
        follow.validate(tmp_path, "original", tmp_path)
    assert not (tmp_path / "real-coco-val").exists()


def test_finished_without_candidate_is_not_scored_or_published(tmp_path, monkeypatch):
    candidate = tmp_path / "det"
    candidate.mkdir()
    p = tmp_path / "pipeline.json"
    p.write_text(json.dumps({"run_id":"run-p","paths":{"detector_out":str(candidate)},"stages":{"eval":{"status":"failed"}}}))
    old = p.read_bytes()
    monkeypatch.setattr(follow, "proc_identity", lambda pid: None)
    monkeypatch.setattr(sys, "argv", ["follow","--state",str(tmp_path),"--candidate",str(candidate),"--source",str(tmp_path),"--pipeline","run-p","--supervisor","1","--publish"])
    assert follow.main() == 3
    assert json.loads((candidate / "real-coco-val/followup.json").read_text())["status"] == "skipped_no_final_evaluation"
    assert p.read_bytes() == old


def test_config_and_mixed_source_remain_distinct(tmp_path, monkeypatch):
    import datacard, pipeline, post_run
    monkeypatch.setattr(pipeline,"hub",lambda:None)
    monkeypatch.setenv("FSP_CONFIG_SHA256","a"*64)
    monkeypatch.setenv("FULL_RECIPE","fsp-full-v10")
    st=pipeline.init(str(tmp_path))
    assert st["config_sha256"]=="a"*64 and pipeline.public_summary(st)["recipe"]=="fsp-full-v10"
    monkeypatch.setenv("FSP_CONFIG_SHA256","b"*64)
    with pytest.raises(ValueError):
        pipeline.init(str(tmp_path))
    dc={"source":"mixed","label":"SIM"}
    assert post_run.safe_dataset_stats(dc)["source"]=="mixed"
    assert datacard.detector_card(dc)["label"]=="MIXED"
