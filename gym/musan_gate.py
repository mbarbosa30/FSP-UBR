"""Candidate-bound held-out MUSAN noise check. Only `run` imports the audio scorer."""
import argparse
import hashlib
import json
import math
import os
from pathlib import Path
import re
import sys
import tempfile


SCHEMA = "fsp.musan-gate/1"
RECEIPT = "musan_gate.json"
REPORT = "musan_stress.json"


def digest(path):
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def atomic(path, obj):
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile("w", dir=str(path.parent), delete=False) as f:
        try:
            json.dump(obj, f, allow_nan=False, indent=1)
            f.flush()
            os.replace(f.name, path)
        finally:
            if os.path.exists(f.name):
                os.unlink(f.name)


def number(x):
    return type(x) in (int, float) and math.isfinite(x)


def candidate(run):
    return {key: digest(run / name) if (run / name).is_file() else None
            for key, name in (("candidate_sha256", "best.pt"), ("eval_sha256", "eval.json"))}


def paired_eval(run, identity):
    """The training output must itself bind the frozen operating point to best.pt."""
    manifest = json.loads((run / "fsp-manifest-audio-eval.json").read_bytes())
    return (manifest["schema"] == "fsp.manifest/0.1" and manifest["step"] == "audio-eval" and manifest["label"] == "SIM"
            and all([x["sha256"] for x in manifest["products"] if x.get("path") == filename] == [identity[key]]
                    for filename, key in (("eval.json", "eval_sha256"), ("best.pt", "candidate_sha256"))))


def inputs(bank, hours):
    if not number(hours) or hours <= 0:
        raise ValueError("invalid hours")
    manifest = bank / "manifest.json"
    if not manifest.is_file():
        return None
    data = json.loads(manifest.read_bytes())
    if data["source"] != "MUSAN (OpenSLR SLR17)" or data.get("md5") != "0c472d4fc0c5141eca47ad1ffeb2a7df":
        raise ValueError("not the checked OpenSLR corpus")
    # The scorer takes a seeded sample from existing WAVs (and seeds rendering by path).
    # Bind the actual corpus bytes, not just the names in its manifest.
    h = hashlib.sha256(str(bank.resolve()).encode())
    seen = set()
    for row in data["files"]:
        if row["subset"] == "noise":
            name = row["path"]
            path = (bank / name).resolve()
            if (bank / "musan" / "noise").resolve() not in path.parents or name in seen:
                raise ValueError("invalid or duplicate noise path")
            seen.add(name)
            h.update(digest(path).encode())
    if not seen:
        raise ValueError("empty noise corpus")
    src = Path(__file__).resolve().parents[1] / "fsp_audio"
    code = hashlib.sha256("".join(digest(src / name) for name in (
        "musan.py", "array.py", "scenes.py", "metrics.py", "model.py", "fsd50k.py", "field_eval.py")).encode()).hexdigest()
    return {"manifest_sha256": digest(manifest), "noise_sha256": h.hexdigest(), "scorer_sha256": code, "max_hours": hours,
            "alarm_min_frames": int(os.getenv("ALARM_MIN_FRAMES", "3")), "alarm_gap": int(os.getenv("ALARM_GAP", "3"))}


def patrol_point(ev):
    """The threshold the patrol installs. An older file with no intrusion point falls back to any-event."""
    ph = ev.get("patrol_hearing") or {}
    intr = ((ev.get("operating_points") or {}).get("intrusion_cues") or {}).get("1.0") or {}
    any_op = ((ev.get("operating_points") or {}).get("any_event") or {}).get("1.0") or {}
    if ph.get("threshold") is not None:
        return {**intr, "threshold": ph["threshold"], "resolvable": intr.get("resolvable", ph.get("resolvable", True))}
    if intr.get("threshold") is not None:
        return intr
    return any_op


def check(report, ev):
    """Use the frozen patrol threshold, never a threshold chosen on the stress audio."""
    op = patrol_point(ev)
    threshold = op.get("threshold")
    if (ev.get("label") != "SIM" or ev.get("source") != "synthetic" or op.get("resolvable") is not True
            or not number(threshold) or not 0 < threshold <= 1):
        raise ValueError("no resolved validation operating point")
    if (report["schema"] != "fsp.audio-musan-stress/0.1" or set(report["subsets"]) != {"noise"}
            or not re.fullmatch("[0-9a-f]{64}", str(ev["test_set_sha256"]))
            or report["model_run"]["eval_test_set_sha256"] != ev["test_set_sha256"]):
        raise ValueError("invalid stress report")
    noise = report["subsets"]["noise"]
    hours, clips = noise["hours"], noise["clips"]
    row = noise["by_threshold"][str(threshold)]
    count, rate = row["count"], row["per_hour"]
    if (type(clips) != int or clips <= 0 or not number(hours) or hours <= 0
            or type(count) != int or count < 0 or not number(rate) or rate < 0
            or abs(rate * hours - count) > 0.00006 * (rate + hours + 1)):
        raise ValueError("invalid exposure or rate")
    outcome = "not_measured" if hours < 1 else "pass" if rate <= 1 else "fail"
    return {"outcome": outcome, "reason": "insufficient_exposure" if hours < 1 else "observed_rate",
            "threshold": threshold, "hours": hours, "clips": clips, "count": count, "false_alarms_per_h": rate}


def summary(run):
    """Project only fixed keys from a bound result. Old standalone reports have no identity."""
    base = {"outcome": "not_measured", "reason": "no_bound_result", **candidate(run)}
    try:
        rec = json.loads((run / RECEIPT).read_bytes())
        if rec["schema"] != SCHEMA or any(rec.get(k) != base[k] for k in ("candidate_sha256", "eval_sha256")):
            return base
        if rec["reason"] in ("audio_disabled", "no_manifest", "no_candidate", "scorer_error", "running", "audio_failed"):
            return {**base, "outcome": "skipped" if rec["reason"] == "audio_disabled" else "not_measured", "reason": rec["reason"]}
        if (rec["reason"] == "checked" and base["candidate_sha256"] and base["eval_sha256"] and paired_eval(run, base)
                and rec["report_sha256"] == digest(run / REPORT)
                and re.fullmatch("[0-9a-f]{64}", rec["inputs"]["noise_sha256"])):
            return {**base, **check(json.loads((run / REPORT).read_bytes()), json.loads((run / "eval.json").read_bytes()))}
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        pass
    return base


def reusable(run, bank, hours, disabled=False):
    s = summary(run)
    if disabled:
        return s["outcome"] == "skipped"
    try:
        inp = inputs(bank, hours)
        if inp is None:
            return s["reason"] == "no_manifest"
        return s["outcome"] == "pass" and json.loads((run / RECEIPT).read_bytes()).get("inputs") == inp
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        return False


def score(run, bank, hours, disabled=False, audio_failed=False, scorer=None):
    identity = candidate(run)
    def mark(reason, **fields):
        atomic(run / RECEIPT, {"schema": SCHEMA, **identity, "reason": reason, **fields})
    # Invalidate first; interruption or a scoring exception cannot revive an earlier PASS.
    mark("running")
    if disabled or audio_failed or not all(identity.values()):
        mark("audio_disabled" if disabled else "audio_failed" if audio_failed else "no_candidate")
        return 0 if disabled else 2
    try:
        inp = inputs(bank, hours)
        if inp is None:
            mark("no_manifest")
            return 0
        if not paired_eval(run, identity):
            raise ValueError("eval operating point is not bound to this checkpoint in the training manifest")
        if scorer is None:
            sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
            from fsp_audio.musan import score_run as scorer
        report = scorer(str(run), str(bank), subsets=("noise",), max_hours=hours, seed=0)
        result = check(report, json.loads((run / "eval.json").read_bytes()))
        if identity != candidate(run) or not paired_eval(run, identity) or inp != inputs(bank, hours):
            raise ValueError("inputs changed during scoring")
        atomic(run / REPORT, report)
        mark("checked", inputs=inp, report_sha256=digest(run / REPORT))
        return 0 if result["outcome"] == "pass" else 2
    except (Exception, SystemExit) as exc:
        print(f"MUSAN check unavailable: {exc}", file=sys.stderr)
        mark("scorer_error")
        return 2


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("cmd", choices=("run", "current?", "summary"))
    p.add_argument("--run", type=Path, required=True)
    p.add_argument("--musan", type=Path, default=Path.home() / "fsp-musan")
    p.add_argument("--hours", type=float, default=2)
    p.add_argument("--disabled", action="store_true")
    p.add_argument("--audio-failed", action="store_true")
    a = p.parse_args()
    if a.cmd == "current?":
        return 0 if reusable(a.run, a.musan, a.hours, a.disabled) else 1
    rc = score(a.run, a.musan, a.hours, a.disabled, a.audio_failed) if a.cmd == "run" else 0
    print(json.dumps(summary(a.run)))
    return rc


if __name__ == "__main__":
    sys.exit(main())
