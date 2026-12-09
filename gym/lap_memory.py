"""Replay a frozen rover route with chronological, private timing memory."""

import argparse
import json
import re
import statistics
from pathlib import Path

from lap_benchmark import number, write


def _record(scope, archive, inputs, lap, segment, residual):
    return {
        "schema": "fsp.engram/0.1",
        "engram_id": f"{scope}:lap-{lap}:segment-{segment}",
        "site_ref": scope,
        "subject_ref": f"segment-{segment}",
        "memory_type": "episodic",
        "status": "provisional",
        "evidence_class": "FIELD",
        "confidence": 0,
        "visibility": "private",
        "content": {"kind": "route_timing_residual", "lap": lap, "residual_s": residual},
        "provenance": {
            "method": "Observed duration minus calibrated simulator duration",
            "source_refs": [f"archive:{archive}", f"inputs:{inputs}", f"lap-{lap}:interval-{segment}"],
        },
    }


def compare(timing):
    archive, inputs = timing.get("archive_sha256", ""), timing.get("inputs_sha256", "")
    if timing.get("schema") != "fsp.lab-lap-timing/1" or not all(
        re.fullmatch(r"[a-f0-9]{64}", digest) for digest in (archive, inputs)
    ):
        raise ValueError("expected a frozen lap timing report with archive and input digests")
    laps = timing["scenarios"]["archived_cap_turn_wait"]["laps"]
    if len(laps) != 3 or any(len(lap["intervals"]) != 7 for lap in laps):
        raise ValueError("expected three ordered laps and seven turn-aware intervals each")

    scope = inputs[:24]
    ledger, trace = [], []
    for lap_no, lap in enumerate(laps, start=1):
        pending = []
        prior_residuals = [x["content"]["residual_s"] for x in ledger]
        global_correction = statistics.median(prior_residuals) if ledger else 0.0
        # Retrieve from completed laps only. Commit all observations together after scoring this lap.
        for segment, row in enumerate(lap["intervals"], start=2):
            observed = number(row["observed_s"], "observed duration")
            baseline = number(row["sim_s"], "simulated duration")
            if min(observed, baseline) <= 0:
                raise ValueError("route durations must be positive")
            prior = [x for x in ledger if x["subject_ref"] == f"segment-{segment}"]
            if prior:
                correction = statistics.median(x["content"]["residual_s"] for x in prior)
                trace.append({
                    "lap": lap_no, "segment": segment, "observed_s": observed,
                    "without_memory_s": baseline,
                    "global_memory_s": max(0.0, baseline + global_correction),
                    "segment_memory_s": max(0.0, baseline + correction),
                    "retrieved_engrams": [x["engram_id"] for x in prior],
                })
            pending.append(_record(scope, archive, inputs, lap_no, segment, observed - baseline))
        ledger.extend(pending)

    arms = ("without_memory", "global_memory", "segment_memory")

    def errors(rows):
        return {key: statistics.mean(abs(x[key + "_s"] - x["observed_s"]) for x in rows) for key in arms}

    mae = errors(trace)
    return {
        "schema": "fsp.lap-memory-replay/0.1",
        "evidence_class": "REPLAY",
        "visibility": "private",
        "archive_sha256": archive,
        "inputs_sha256": inputs,
        "protocol": "Lap 1 warms up memory. Laps 2 and 3 are predicted before their observations enter memory.",
        "scope": "One repeated route, retrospective. No estimate of transfer to unseen routes.",
        "engram_count": len(ledger),
        "scored_intervals": len(trace),
        "mean_absolute_error_s": mae,
        "loss_delta_segment_minus_baseline_s": mae["segment_memory"] - mae["without_memory"],
        "per_lap": [{"lap": i, "mean_absolute_error_s": errors([r for r in trace if r["lap"] == i])} for i in (2, 3)],
        "decision": "segment memory regressed" if mae["segment_memory"] > mae["without_memory"] else "independent route validation required",
        "engrams": ledger,
        "retrieval_trace": trace,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--timing", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    result = compare(json.loads(args.timing.read_text()))
    write(args.out, result)
    print(f"Saved private timing-memory replay: {args.out}")


if __name__ == "__main__":
    main()
