"""Private, local evidence for ONE candidate on ONE target and operator shift. No deployment or posting.

observe: instrument the existing read-only shadow in an open, operator-run fieldkit session.
review: prepare a model/session-bound review template after the session is closed.
verify: re-hash the closed session and model, check the pinned reviewer and evaluate each gate.
See docs/shadow-qualification.md for the source-clock contract and limits.
"""
import argparse
import hashlib
import json
import math
import os
from pathlib import Path
import re
import signal
import sys
import time

from musan_gate import atomic, digest, number
import field_session
import sign

ROOT = Path(__file__).resolve().parents[1]
CHECKS = ("target", "end_to_end_latency", "dropped_frames", "thermals", "disconnect_and_rollback", "operator_shift")
ERR = (OSError, ValueError, KeyError, TypeError, IndexError, AttributeError, OverflowError)
NS = 10**9


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def outside_public_artifacts(path):
    p = path.resolve()
    for sub in ("web", "gym", "fsp_audio", "fsp_patrol", "simulator/dist"):
        shipped = ROOT / sub
        require(p != shipped and shipped not in p.parents, "private evidence cannot be written into a web or downloadable bundle directory")


def jsonfile(path):
    return json.loads(path.read_bytes())


def lines(path):
    with path.open() as f:
        return [json.loads(s) for s in f if s.strip()]


def sha(x):
    return isinstance(x, str) and re.fullmatch("[a-f0-9]{64}", x) is not None


def device_fingerprint():
    parts = [(Path("/proc/device-tree") / k).read_bytes().strip(b"\0\n ") for k in ("model", "serial-number")]
    require(all(parts), "target model and serial required")
    return hashlib.sha256(b"\0".join(parts)).hexdigest()


def counter(path):
    if path:
        try:
            p = Path(path).resolve(strict=True)
            require(Path("/sys") in p.parents, "counter must be a read-only sysfs measurement")
            value = int(p.read_text().strip())
            if value >= 0:
                return value
        except ERR:
            pass
    return None


def observe(a):
    """Same sidecar, no uploader and no alternative inference implementation. No activation/rollback hooks."""
    sys.path.insert(0, str(ROOT))
    import onnxruntime
    from edge import config, shadow
    session = a.session.resolve()
    outside_public_artifacts(session)
    ses = jsonfile(session / "session.json")
    require(ses["format"] == "fsp.field-session/2" and not ses.get("ended_ns") and not (session / "CLOSED").exists(), "need an open fieldkit session")
    cfg = config.load(str(a.config))
    require(cfg["label"] == "FIELD" and cfg["robot_id"] == ses["robot"], "target identity mismatch")
    require(cfg["source"]["kind"] == "mjpeg" and cfg["source"]["url"].split("?")[0].endswith("/clean")
            and cfg["detector"]["kind"] == "onnx" and cfg["reference"]["kind"] == "none"
            and not cfg["aux"]["rosbridge_url"], "need the physical clean camera and shadow ONNX only")
    require(Path(cfg["shadow"]["status_file"]).resolve() == session / "shadow/status.json"
            and Path(cfg["shadow"]["kill_switch_file"]).resolve() == session / "shadow/KILL", "use session-local shadow paths")
    require(a.max_frames > 0 and 0 < cfg["shadow"]["gpu_duty"] <= 1 and cfg["shadow"]["max_fps"] > 0, "bounded shadow only")
    model = Path(cfg["detector"]["model"])
    candidate = digest(model)
    policy = jsonfile(a.policy)
    rollback = getattr(a, "rollback_baseline", False)
    expected = policy["rollback_target"] if rollback else policy["model_sha256"]
    l4t = Path("/etc/nv_tegra_release").read_text().splitlines()[0].strip()
    fingerprint = device_fingerprint()
    require(policy["robot"] == ses["robot"] and expected == candidate
            and l4t and policy["l4t"] == l4t and fingerprint == policy["device_sha256"], "model or target mismatch")
    if a.throttle_counter:
        require(a.throttle_counter == policy.get("throttle_counter"), "counter differs from pinned thermal source")
    q = session / "qualification"
    if rollback:
        prior = jsonfile(q / "run.json")
        require(jsonfile(q / "policy.json") == policy and prior["finished"] is True and prior["reason"] == "kill switch"
                and prior["model_sha256"] == policy["model_sha256"] != candidate, "need a stopped candidate and its frozen fallback policy")
        q = q / "fallback"
        cfg["shadow"].update(status_file=str(q / "status.json"), kill_switch_file=str(q / "KILL"), log_dir=str(q / "logs"))
    q.mkdir(mode=0o700, exist_ok=False)  # a new attempt needs a new session
    atomic(q / "policy.json", policy)
    os.nice(19)
    os.environ["FSP_MODEL_SHA256"] = candidate
    cfg["shadow"]["max_frames"] = a.max_frames
    sh = shadow.build(cfg, uploader=False)
    require(digest(model) == candidate, "model changed during load")
    run = {"schema": "fsp.shadow-observation/1", "model_sha256": candidate, "robot": ses["robot"], "origin": "FIELD",
           "l4t": l4t, "device_sha256": fingerprint, "provider": sh.det.provider, "ort": onnxruntime.__version__, "source": "live_mjpeg_clean",
           "throttle_counter": a.throttle_counter,
           "started_ns": time.time_ns(), "throttle_before": counter(a.throttle_counter), "finished": False}
    atomic(q / "run.json", run)
    signal.signal(signal.SIGTERM, sh.request_stop)
    signal.signal(signal.SIGINT, sh.request_stop)
    process = sh.process
    with (q / "frames.jsonl").open("x", buffering=1) as f:
        def timed(frame):
            before = sh.stats["frames_processed"]
            process(frame)
            end = time.time_ns()
            f.write(json.dumps({"jpeg_sha256": hashlib.sha256(frame.jpeg).hexdigest(),
                                "received_ns": round(frame.t * NS), "completed_ns": end if sh.stats["frames_processed"] > before else None,
                                "reconnect_count": frame.meta["reconnect_count"]}) + "\n")
        sh.process = timed
        result = sh.run()
    require(digest(model) == candidate, "model changed during observation")
    atomic(q / "run.json", {**run, "finished": True, "ended_ns": time.time_ns(), "reason": result["reason"],
                            "throttle_after": counter(a.throttle_counter), "frames_processed": sh.stats["frames_processed"]})


def binding(session, model):
    n, bad = field_session.verify(str(session))
    require(n and not bad and (session / "CLOSED").is_file() and not (session / "CLOSED").is_symlink(), "invalid or unfinished field session")
    ses = jsonfile(session / "session.json")
    require(ses["format"] == "fsp.field-session/2" and ses.get("confidential") is True
            and ses.get("label", "FIELD") == "FIELD" and ses.get("source") not in ("synthetic", "SIM", "replay"),
            "not a private fieldkit session")
    return {"model_sha256": digest(model), "session_manifest_sha256": digest(session / "MANIFEST.sha256")}, ses


def template(session, model):
    bound, _ = binding(session, model)
    return {"schema": "fsp.shadow-review/1", **bound, "physical_target_confirmed": None, "shift_held_out": None,
            "complete_shift_reviewed": None, "operator_approves_shadow_only": None, "reference_model_sha256": None,
            "shift_start_ns": None, "shift_end_ns": None, "candidate_review_seconds": None, "reference_review_seconds": None,
            "events": [], "event_format": {"id": "unique independent incident or nuisance", "true_event": None,
                                          "candidate_notifications": None, "reference_notifications": None}}


def window(start, end, outer_start, outer_end):
    return type(start) == type(end) == int and outer_start <= start < end <= outer_end


def target(q, run, policy, ses, candidate, now_ns, status_file=None):
    require(run["schema"] == "fsp.shadow-observation/1" and run["origin"] == "FIELD" and run["source"] == "live_mjpeg_clean"
            and run["finished"] is True and run["robot"] == ses["robot"] == policy["robot"] and ses["robot"]
            and run["model_sha256"] == candidate == policy["model_sha256"], "wrong target, source or model")
    require(run["l4t"] == policy["l4t"] == ses["versions"]["l4t"] and run["l4t"] and run["ort"] == policy["ort"] and run["ort"]
            and sha(run["device_sha256"]) and run["device_sha256"] == policy["device_sha256"]
            and run["provider"] == policy["provider"] and run["provider"] in ("CPUExecutionProvider", "CUDAExecutionProvider", "TensorrtExecutionProvider"),
            "runtime mismatch")
    require(window(run["started_ns"], run["ended_ns"], ses["started_ns"], ses["ended_ns"]) and ses["ended_ns"] <= now_ns, "wrong session time window")
    require(number(policy["max_age_hours"]) and policy["max_age_hours"] > 0
            and now_ns - ses["ended_ns"] <= policy["max_age_hours"] * 3600 * NS, "evidence stale")
    status = jsonfile(status_file or q.parent / "shadow/status.json")
    require(status["role"] == "shadow" and type(status["publishes"]) == int and status["publishes"] == 0
            and status["detector"] == "onnx" and status["model_sha256"] == candidate and status["robot_id"] == ses["robot"]
            and status["running"] is False and status["label"] == "FIELD" and status["frames_processed"] == run["frames_processed"]
            and type(run["frames_processed"]) == int and run["frames_processed"] > 0
            and status["stop_reason"] == run["reason"] and run["started_ns"] <= status["updated"] * NS <= run["ended_ns"], "wrong or stale sidecar")
    return status


def timing(q, run, policy):
    """A receive timestamp is NOT a capture timestamp. Require an independent source ledger."""
    trace = lines(q / "frames.jsonl")
    ledger = lines(q / "camera.jsonl")
    require(trace and ledger, "no candidate frames or camera clock")
    hdr, cam = ledger[0], ledger[1:]
    require(hdr["schema"] == "fsp.camera-capture/1" and hdr["robot"] == run["robot"]
            and hdr["clock"] == "capture_unix_ns" and number(hdr["max_clock_error_ms"])
            and number(policy["max_clock_error_ms"]) and 0 <= hdr["max_clock_error_ms"] <= policy["max_clock_error_ms"],
            "unverified camera clock")
    received = [x["received_ns"] for x in trace]
    require(all(type(t) == int and run["started_ns"] <= t <= run["ended_ns"] for t in received)
            and all(a < b for a, b in zip(received, received[1:])), "invalid receive times")
    index = {x["jpeg_sha256"]: i for i, x in enumerate(cam)}
    hits = [index[x["jpeg_sha256"]] for x in trace]
    require(len(index) == len(cam) and all(sha(k) for k in index) and all(a < b for a, b in zip(hits, hits[1:])), "ambiguous frame match")
    span = cam[hits[0]:hits[-1] + 1]
    require(all(type(x["seq"]) == type(x["capture_ns"]) == int for x in span) and
            all(a["seq"] + 1 == b["seq"] and a["capture_ns"] < b["capture_ns"] for a, b in zip(span, span[1:])),
            "camera ledger is incomplete")
    duration = (span[-1]["capture_ns"] - span[0]["capture_ns"]) / NS
    require(number(policy["min_window_s"]) and 0 < policy["min_window_s"] <= duration, "insufficient timed exposure")
    lat = []
    for row, i in zip(trace, hits):
        start, recv, end = cam[i]["capture_ns"], row["received_ns"], row["completed_ns"]
        require(0 < start <= recv, "inconsistent capture clock")
        if end is not None:
            require(type(end) == int and recv <= end <= run["ended_ns"], "invalid completion timestamp")
            lat.append((end - start) / 1e6)
    require(len(lat) == run["frames_processed"] and type(policy["min_completed_frames"]) == int
            and 0 < policy["min_completed_frames"] <= len(lat), "insufficient completed frames")
    p95 = sorted(lat)[math.ceil(.95 * len(lat)) - 1]
    return ({"p95_ms": p95, "clock_error_bound_ms": hdr["max_clock_error_ms"], "n": len(lat), "duration_s": duration},
            {"dropped": len(span) - len(lat), "source_frames": len(span), "not_received": len(span) - len(trace),
             "budget_or_cadence_skips": len(trace) - len(lat), "fraction": 1 - len(lat) / len(span)})


def thermal(session, run, policy):
    rows = [r for r in lines(session / "system.jsonl") if run["started_ns"] <= r["t_ns"] <= run["ended_ns"]]
    zone = policy["thermal_zone"]
    ts = [run["started_ns"], *[r["t_ns"] for r in rows], run["ended_ns"]]
    require(rows and number(policy["max_thermal_gap_s"]) and policy["max_thermal_gap_s"] > 0 and
            all(0 <= (b - a) / NS <= policy["max_thermal_gap_s"] for a, b in zip(ts, ts[1:])), "incomplete temperature series")
    temps = [r["temps_c"][zone] for r in rows]
    require(all(number(t) and -50 < t < 180 for t in temps), "invalid target thermal samples")
    before, after = run.get("throttle_before"), run.get("throttle_after")
    pinned = (isinstance(run.get("throttle_counter"), str) and run["throttle_counter"].startswith("/sys/")
              and run["throttle_counter"] == policy.get("throttle_counter"))
    count = after - before if pinned and type(before) == type(after) == int and 0 <= before <= after else None
    return {"peak_c": max(temps), "samples": len(rows), "thermal_throttle_events": count}


def drill(q, run, status, policy, ses, now_ns):
    events = lines(q.parent / "events.jsonl")
    tags = [[e["t_ns"] for e in events if e["tag"] == tag] for tag in ("shadow_disconnect", "shadow_reconnect", "shadow_rollback")]
    require(all(len(t) == 1 for t in tags), "no unique witnessed drill")
    loss, reconnect, rollback = (t[0] for t in tags)
    require(run["started_ns"] < loss < reconnect < rollback <= run["ended_ns"], "drill not in order")
    frames = lines(q / "frames.jsonl")
    before = [f for f in frames if f["completed_ns"] and f["completed_ns"] < loss]
    after = [f for f in frames if f["completed_ns"] and reconnect <= f["received_ns"] < f["completed_ns"] <= rollback]
    require(before and after and after[0]["reconnect_count"] > before[-1]["reconnect_count"], "no observed reconnect with resumed results")
    stopped = status["stop_reason"] == "kill switch" and status["running"] is False
    goal = policy["rollback_target"]
    if goal == "shadow_off":
        return {"recovered": True, "rollback_target": "shadow_off", "restored": stopped}
    require(sha(goal) and goal != run["model_sha256"], "invalid known-good fallback identity")
    d = q / "fallback"
    restored = jsonfile(d / "run.json")
    target(d, restored, {**policy, "model_sha256": goal}, ses, goal, now_ns, d / "status.json")
    require(stopped and run["ended_ns"] < restored["started_ns"], "baseline was not observed after stopping candidate")
    results = [r for r in lines(d / "frames.jsonl") if r["completed_ns"] is not None]
    require(results and len(results) == restored["frames_processed"] and all(restored["started_ns"] <= r["received_ns"] <=
            r["completed_ns"] <= restored["ended_ns"] for r in results), "no bound fallback results")
    return {"recovered": True, "rollback_target": "previous_shadow_model", "restored": True, "frames": len(results)}


def shift(review, policy, run, candidate):
    require(review["complete_shift_reviewed"] is True and review["shift_held_out"] is True and
            sha(review["reference_model_sha256"]) and review["reference_model_sha256"] != candidate, "no independent paired review")
    start, end = review["shift_start_ns"], review["shift_end_ns"]
    require(window(start, end, run["started_ns"], run["ended_ns"]) and number(policy["min_shift_s"])
            and 0 < policy["min_shift_s"] <= (end-start)/NS, "incomplete shift window")
    ev = review["events"]
    require(ev and all(isinstance(e["id"], str) and e["id"] and type(e["true_event"]) == bool for e in ev)
            and len({e["id"] for e in ev}) == len(ev) and any(e["true_event"] for e in ev), "no unique adjudicated events")
    out = {"independent_events": len(ev), "shift_seconds": (end-start)/NS}
    for arm in ("candidate", "reference"):
        counts = [e[arm + "_notifications"] for e in ev]
        require(all(type(c) == int and c >= 0 for c in counts), "missing notification counts")
        seconds = review[arm + "_review_seconds"]
        require(number(seconds) and seconds >= 0, "no timed operator review")
        out[arm] = {"duplicates": sum(max(0, c - 1) for c in counts),
                    "missed": sum(e["true_event"] and c == 0 for e, c in zip(ev, counts)), "review_minutes": seconds / 60}
    return out


def verify(session, model, review_path, pubkey, now_ns=None):
    now_ns = time.time_ns() if now_ns is None else now_ns
    checks = {k: {"outcome": "unknown"} for k in CHECKS}
    report = {"schema": "fsp.private-shadow-check/1", "checks": checks, "outcome": "incomplete", "active_deployment_authorized": False}
    def measured(key, stats, passed):
        checks[key] = {"outcome": "pass" if passed else "fail", "evidence": "measured", **stats}
    try:
        bound, ses = binding(session, model)
        report.update(bound)
        review = jsonfile(review_path)
        require(bool(pubkey.strip()) and sign.verify_file(str(review_path), pubkey_b64=pubkey.strip())[0], "no trusted operator signature")
        require(review["schema"] == "fsp.shadow-review/1" and all(review[k] == v for k, v in bound.items())
                and review["physical_target_confirmed"] is True, "review is not for this physical target/session/model")
        q = session / "qualification"
        policy, run = jsonfile(q / "policy.json"), jsonfile(q / "run.json")
        status = target(q, run, policy, ses, bound["model_sha256"], now_ns)
        measured("target", {"runtime": run["ort"], "provider": run["provider"]}, True)
    except ERR as exc:
        report["blocker"] = str(exc)
        return report
    try:
        lat, drops = timing(q, run, policy)
        require(number(policy["max_p95_ms"]) and policy["max_p95_ms"] > 0, "missing latency budget")
        measured("end_to_end_latency", lat, lat["p95_ms"] + lat["clock_error_bound_ms"] <= policy["max_p95_ms"])
        require(number(policy["max_drop_fraction"]) and 0 <= policy["max_drop_fraction"] <= 1, "missing drop budget")
        measured("dropped_frames", drops, drops["fraction"] <= policy["max_drop_fraction"])
    except ERR as exc:
        for key in ("end_to_end_latency", "dropped_frames"):
            if checks[key]["outcome"] == "unknown":
                checks[key]["reason"] = str(exc)
    try:
        t = thermal(session, run, policy)
        require(number(policy["max_temperature_c"]), "missing thermal limit")
        if t["thermal_throttle_events"] is None and t["peak_c"] <= policy["max_temperature_c"]:
            checks["thermals"].update(t, reason="Temperature measured; no valid cumulative thermal-throttle evidence.")
        else:
            measured("thermals", t, t["peak_c"] <= policy["max_temperature_c"] and t["thermal_throttle_events"] == 0)
    except ERR as exc:
        checks["thermals"]["reason"] = str(exc)
    try:
        r = drill(q, run, status, policy, ses, now_ns)
        measured("disconnect_and_rollback", r, r["restored"])
    except ERR as exc:
        checks["disconnect_and_rollback"]["reason"] = str(exc)
    try:
        s = shift(review, policy, run, bound["model_sha256"])
        c, b = s["candidate"], s["reference"]
        require(type(review["operator_approves_shadow_only"]) == bool, "operator decision missing")
        measured("operator_shift", s, review["operator_approves_shadow_only"] and c["missed"] <= b["missed"]
                 and c["duplicates"] < b["duplicates"] and c["review_minutes"] < b["review_minutes"])
        checks["operator_shift"]["evidence"] = "signed_operator_adjudication"
    except ERR as exc:
        checks["operator_shift"]["reason"] = str(exc)
    states = {c["outcome"] for c in checks.values()}
    report["outcome"] = "passed_shadow_only" if states == {"pass"} else "failed" if "fail" in states else "incomplete"
    return report


def main():
    p = argparse.ArgumentParser(description=__doc__)
    sub = p.add_subparsers(dest="cmd", required=True)
    sub.add_parser("device-fingerprint")
    o = sub.add_parser("observe")
    o.add_argument("--config", type=Path, required=True)
    o.add_argument("--policy", type=Path, required=True)
    o.add_argument("--max-frames", type=int, required=True)
    o.add_argument("--rollback-baseline", action="store_true", help="observe the frozen previous shadow model after the candidate stopped")
    o.add_argument("--throttle-counter", help="documented lifetime thermal throttle event counter on the target (sysfs)")
    for cmd in ("review", "verify"):
        s = sub.add_parser(cmd)
        s.add_argument("--model", type=Path, required=True)
        s.add_argument("--out", type=Path, required=True)
        if cmd == "verify":
            s.add_argument("--review", type=Path, required=True)
            s.add_argument("--trusted-pubkey", type=Path, required=True)
        s.add_argument("--session", type=Path, required=True)
    o.add_argument("--session", type=Path, required=True)
    a = p.parse_args()
    os.umask(0o077)
    if a.cmd == "device-fingerprint":
        print(device_fingerprint())
        return 0
    if a.cmd == "observe":
        observe(a)
        return 0
    outside_public_artifacts(a.out)
    require(a.session.resolve() not in a.out.resolve().parents and a.out.resolve() != a.model.resolve(),
            "write private reports outside the frozen session and model")
    if a.cmd == "review":
        require(not a.out.exists(), "preserve existing operator review; choose a fresh path")
        atomic(a.out, template(a.session, a.model))
        return 0
    require(a.out.resolve() not in (a.review.resolve(), a.trusted_pubkey.resolve()), "refusing to overwrite review or key")
    # A missing key or interruption on a later invocation cannot leave yesterday's PASS at --out.
    atomic(a.out, {"schema": "fsp.private-shadow-check/1", "outcome": "incomplete", "active_deployment_authorized": False})
    report = verify(a.session, a.model, a.review, a.trusted_pubkey.read_text())
    atomic(a.out, report)
    print(report["outcome"])
    return 0 if report["outcome"] == "passed_shadow_only" else 2


if __name__ == "__main__":
    try:
        sys.exit(main())
    except ERR as e:
        sys.exit(f"Shadow evidence unavailable: {e}")
