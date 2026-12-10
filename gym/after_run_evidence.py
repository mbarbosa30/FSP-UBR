#!/usr/bin/env python3
"""Score the named legacy pipeline after its supervisor exits. Never (re)starts training.

Run on the training host with --state DIR --pipeline RUN_ID --candidate DET_DIR
--source COCO_DIR --supervisor PID. --publish registers a separate public evaluation
only when both originating run records are already public and the pair is validated.
Local receipt: DET_DIR/real-coco-val/followup.json. Re-running publication is idempotent.
"""
import argparse
import fcntl
import hashlib
import json
import os
from pathlib import Path
import sys
import time
import urllib.request

import pipeline
import real_photo_benchmark as benchmark


def proc_identity(pid):
    try:
        # starttime is field 22; comm can contain spaces or parentheses.
        fields = Path(f"/proc/{pid}/stat").read_text().rsplit(")", 1)[1].split()
        return None if fields[0] == "Z" else fields[19]
    except FileNotFoundError:
        return None


def validate(state, pipeline_id, candidate):
    st = benchmark.read(state / "pipeline.json")
    if st.get("run_id") != pipeline_id or Path(st["paths"]["detector_out"]).resolve() != candidate:
        raise ValueError("the pipeline or detector directory changed")
    return st


def public_run(url, run_id):
    from urllib.parse import quote
    with urllib.request.urlopen(url.rstrip("/") + "/api/runs/" + quote(run_id, safe=""), timeout=20) as r:
        row = json.load(r)["run"]
    if row["id"] != run_id or row["visibility"] != "public":
        raise ValueError("originating record not publicly visible")
    return row


def publish(st, layer):
    from hj import Hub
    if layer.get("status") != "done" or not layer.get("rows"):
        raise ValueError("no publishable paired measurement")
    url = os.environ["HJ_URL"]
    det = st["links"]["detector_run"]
    public_run(url, st["run_id"])
    public_run(url, det)
    key = hashlib.sha256(":".join((st["run_id"], det, layer["checkpoint_sha256"], layer["parent_checkpoint_sha256"],
                                  layer["test_set_sha256"], layer["protocol_sha256"])).encode()).hexdigest()[:16]
    rid = "run-photo-" + key
    h = Hub()
    cfg = {"recipe":"paired-public-photos", "label":"REAL-PUBLIC", "source":"public-real", "pipeline_run":st["run_id"]}
    row = h.run(rid)
    if not row:
        h.ingest({"kind":"run_start","run":{"id":rid,"name":"Matched public-photo benchmark","kind":"eval",
                  "visibility":"public","parent_id":det,"config":cfg}})
        row = h.run(rid)
    if not row or row.get("config") != cfg or row.get("parent_id") != det:
        raise RuntimeError("evaluation registration not confirmed")
    if row.get("status") != "done":
        if not h.ingest({"kind":"run_end","run_id":rid,"status":"done","summary":{
                "source":"public-real","label":"REAL-PUBLIC","public_photos":layer}}):
            raise RuntimeError("evaluation receipt not confirmed")
    if public_run(url, rid).get("summary", {}).get("public_photos") != layer:
        # Public API can cache an earlier (running) receipt. Retry the confirmation only.
        for _ in range(3):
            time.sleep(6)
            if public_run(url, rid).get("summary", {}).get("public_photos") == layer:
                break
        else:
            raise RuntimeError("published measurement not confirmed on public read")
    return rid


def main():
    p = argparse.ArgumentParser(description=__doc__)
    for k in ("state", "candidate", "source"):
        p.add_argument("--"+k, type=Path, required=True)
    p.add_argument("--pipeline", required=True)
    p.add_argument("--supervisor", required=True, type=int)
    p.add_argument("--publish", action="store_true")
    a = p.parse_args()
    candidate, state = a.candidate.resolve(strict=True), a.state.resolve(strict=True)
    validate(state, a.pipeline, candidate)
    identity = proc_identity(a.supervisor)
    out = candidate / "real-coco-val"
    if out.is_symlink():
        raise ValueError("unexpected evidence directory")
    out.mkdir(exist_ok=True)
    with (out / ".followup.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        def mark(status, **extra):
            benchmark.atomic(out / "followup.json", {"pipeline":a.pipeline, "updated":pipeline.now(), "status":status, **extra})
        mark("waiting_for_pipeline")
        try:
            while identity is not None and proc_identity(a.supervisor) == identity:
                validate(state, a.pipeline, candidate)
                time.sleep(60)
            st = validate(state, a.pipeline, candidate)
            if not (candidate / "eval.json").is_file() or st["stages"].get("eval", {}).get("status") != "done":
                mark("skipped_no_final_evaluation")
                return 3
            mark("scoring")
            ev = benchmark.read(candidate / "eval.json")
            result = benchmark.run_benchmark(candidate, a.source)
            if result["status"] != "done":
                mark(result["status"])
                return 3 if result["status"] == "skipped" else 2
            layer = pipeline.real_photo_layer(str(candidate), ev)
            if layer.get("status") != "done" or not layer.get("rows"):
                raise ValueError("failed aggregate validation")
            if a.publish:
                mark("measured_awaiting_publication")
                rid = publish(st, layer)
                mark("published", evaluation_run=rid)
            else:
                mark("measured_local")
        except Exception as e:
            mark("failed", error_type=type(e).__name__)
            raise
    return 0


if __name__ == "__main__":
    sys.exit(main())
