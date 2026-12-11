#!/usr/bin/env python3
"""One full self-patrolling run (gym/fsp_full.sh): its stages, its live hub card, its scorecard and its learnings.

    python3 gym/pipeline.py init  <state dir> [--name ...]      # once: state file + a public 'pipeline' run on the hub
    python3 gym/pipeline.py stage <state dir> <stage> start|done|failed|skipped [--note ...]
    python3 gym/pipeline.py done? <state dir> <stage>            # exit 0 when that stage already finished (resume)
    python3 gym/pipeline.py scorecard <state dir>               # writes scorecard.json + learnings.md, posts them

State lives in <state dir>/pipeline.json, so a re-paste of the same command skips finished stages. With HJ_URL and
HJ_RUNNER_TOKEN set, every change is posted to the pipeline run as a progress update (status stays 'running' until the
end) and the hub draws the stage timeline, the live curves of the linked detector and patrol runs, and the scorecard.
Every indicator carries its label: SIM (synthetic), FIELD (real footage, private), DGX (training machine latency, not
the robot computer) or ASSUMED (a simulator value nobody measured). Numbers only: never frames, crops or paths.
"""
import argparse, datetime, glob, json, os, socket, sys, time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE); sys.path.insert(0, os.path.join(HERE, "..", "runner"))
STAGES = ["render", "train", "eval", "export", "deploy", "audio", "nav", "patrol", "baselines", "heldout", "worlds", "redteam", "competence", "designs", "field_fa", "posted"]


def now():
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def load(p, d=None):
    try:
        return json.load(open(p))
    except (OSError, ValueError):
        return d


def state_path(d):
    return os.path.join(os.path.abspath(os.path.expanduser(d)), "pipeline.json")


def read(d):
    return load(state_path(d), None) or {"stages": {}, "links": {}}


def write(d, st):
    p = state_path(d); os.makedirs(os.path.dirname(p), exist_ok=True)
    tmp = p + ".tmp"; json.dump(st, open(tmp, "w"), indent=1); os.replace(tmp, p)


def hub():
    if not (os.environ.get("HJ_URL") and os.environ.get("HJ_RUNNER_TOKEN")):
        return None
    try:
        import hj
        return hj.Hub()
    except Exception:
        return None


def public_summary(st):
    """What the hub run carries: stage times and statuses, linked run ids, the scorecard and learnings. No paths."""
    saved = st.get("scorecard") or {}
    sc = {"made": saved.get("made"), "layers": saved.get("layers", [])} if saved else {}
    if sc:
        # Also apply on a resumed run: older pipeline.json files included private
        # field-fa tags, tested model names, hours and rates in this public post.
        sc["layers"] = [({"layer": "field false alarms", "rows": [], "note": "Private field evidence is not published here."}
                         if layer.get("layer") == "field false alarms" else layer)
                        for layer in sc.get("layers", []) if layer.get("layer") != "private shadow qualification"]
        sc["field_qualified"] = False
        # Patrol rollups and prose can incorporate a private calibrated child, including
        # on resumed legacy runs. Its detailed evidence stays on the child/local scorecard.
        sc["layers"] = [l for l in sc["layers"] if l.get("layer") not in
                        ("sim-to-real", "patrol", "scenarios", "listening", "trust", "provenance")]
        # Re-project optional evidence from its bounded schema, even when re-posting
        # saved state. Do not copy arbitrary columns from a local scorecard.
        out = st.get("paths", {}).get("detector_out")
        for i, layer in enumerate(sc["layers"]):
            if layer.get("layer") == "public real photos":
                ev = load(os.path.join(out, "eval.json")) if out else None
                sc["layers"][i] = real_photo_layer(out, ev)
            elif layer.get("layer") == "MUSAN noise stress":
                sc["layers"][i] = stress_layer(st)
            elif layer.get("layer") == "target hardware shadow":
                sc["layers"][i] = target_layer()
    stages = {k: {f: v[f] for f in ("status", "started", "ended") if f in v}
              for k, v in (st.get("stages") or {}).items() if isinstance(v, dict)}
    return {"label": "SIM", "kind": "pipeline", "stages": stages, "links": {k: v for k, v in st.get("links", {}).items() if k.endswith("_run")},
            "field_qualified": False, **({k:st[k] for k in ("recipe", "config_sha256") if st.get(k)}), **({"scorecard": sc} if sc else {}),
            **({"supersedes": st["supersedes"]} if st.get("supersedes") else {}), **({"bundle_sha256": st["bundle_sha256"]} if st.get("bundle_sha256") else {})}


def refresh_cards(st):
    """Data card (detector data + patrol streams and parameter sources) and the patrol telemetry summary, from whatever
    stages have finished. Public: counts, hashes, sites and seeds only."""
    import datacard
    P = st.get("paths", {}); out = P.get("detector_out"); det = pat = None
    if out and os.path.exists(os.path.join(out, "config.json")):
        cfg = load(os.path.join(out, "config.json"), {})
        dc = load(cfg.get("dataset_card") or os.path.join(cfg.get("data") or "", "dataset_card.json"))
        import field
        if dc and not field.is_field_card(dc) and not dc.get("merge_provenance", {}).get("privacy_inherited") and not field.confidential(cfg.get("data") or out):
            det = datacard.detector_card(dc, cfg.get("dataset_id"), load(os.path.join(out, "eval.json")))
    pev = load(os.path.join(P.get("patrol_out", ""), "eval.json")) if P.get("patrol_out") else None
    if pev:
        pat = pev.get("data_card"); tel = pev.get("telemetry") or {}
        if tel.get("summary"):
            st["telemetry"] = {**tel["summary"], "sha256": tel.get("sha256"), "events": tel.get("events"), "params": tel.get("params"), "streams": tel.get("streams")}
    if det or pat:
        st["data_card"] = datacard.full_card(det, pat)
    return st


def push(st, status="running"):
    h = hub()
    if not h or not st.get("run_id"):
        return
    h.ingest({"kind": "run_end", "run_id": st["run_id"], "status": status, "summary": public_summary(st)})


def stage_order(st):
    motion = (st.get("stages", {}).get("native_motion") or {}).get("status")
    order = list(STAGES)
    if "real_photo" in st.get("stages", {}):
        order.insert(order.index("eval") + 1, "real_photo")
    if "musan" in st.get("stages", {}):
        order.insert(order.index("audio") + 1, "musan")
    return ["native_motion", *order] if motion and motion != "skipped" else order


def running_stage(st):
    """The stage the pipeline is in right now, for a time-based beat that has no
    stage of its own: the stage marked running, else the first stage that is not
    done/skipped/failed — the one the run is heading into (e.g. the dataset
    build before train starts, when render is done and train has no status
    yet). Lets a background heartbeat loop always label the beat with the true
    stage instead of a fixed guess."""
    stages = st.get("stages", {}) or {}
    for k in stage_order(st):
        if (stages.get(k) or {}).get("status") == "running":
            return k
    for k in stage_order(st):
        if (stages.get(k) or {}).get("status") not in ("done", "skipped", "failed"):
            return k
    return "waiting"


def heartbeat(st, stage_name):
    """Live liveness for the pipeline run itself: the hub derives running/stalled from this
    heartbeat, not from stage boundaries (v6: patrol finished, the hub still said 'running').
    Never raises and never blocks the run — a failed post is logged by hj and dropped.
    stage_name "auto" (or None) derives the stage from the pipeline state, so a
    background loop beating every 60 s through a long stage always says where the
    run really is."""
    h = hub()
    if not h or not st.get("run_id"):
        return
    if stage_name in (None, "auto"):
        stage_name = running_stage(st)
    try:
        order = stage_order(st)
        done = sum(1 for k in order if (st.get("stages", {}).get(k) or {}).get("status") in ("done", "skipped"))
        h.heartbeat(st["run_id"], stage=stage_name, progress=done / max(1, len(order)),
                    metrics={"stages_done": done, "stages_total": len(order)})
    except Exception as e:
        print(f"[full] heartbeat skipped: {e}")


def stage_progress(st, stage_name, frac):
    """Overall pipeline progress (0..1) for a child beat `frac` of the way through
    stage_name: finished stages before it, plus its fraction of this stage. A child
    beat is the only honest progress inside a long stage — the stage-boundary
    heartbeat above can only report the stage count, which does not move for hours."""
    order = stage_order(st)
    idx = order.index(stage_name) if stage_name in order else 0
    done = sum(1 for k in order[:idx] if (st.get("stages", {}).get(k) or {}).get("status") in ("done", "skipped"))
    frac = 0.0 if frac is None else max(0.0, min(1.0, float(frac)))
    return (done + frac) / max(1, len(order))


_FORWARD_LAST = {}   # parent run id -> time of the last forwarded child beat (throttle: 60 s)


def forward_heartbeat(d, stage_name, frac=None, metrics=None, log_tail=None, epoch=None, iters=None, iters_total=None, force=False):
    """Forward a child run's beat to the parent pipeline run, so the hub shows the
    parent Live — with the child's epoch/iteration, metrics and log line — through a
    long stage instead of Stalled. The child (detector, patrol) heartbeats its own
    run every minute, but nothing heartbeats the parent between stage boundaries,
    so a healthy multi-hour train stage looked dead (v7 run-ad1c2a5f: parent stalled
    ~20 min while its detector child trained epoch 3, GPU 89%). Throttled to one
    post per 60 s per parent run; never raises and never blocks the child run.
    With frac None the beat is liveness only — the Worker keeps the previous
    progress — which is what post-stage beats (zoo, twin race) want."""
    st = read(d)
    run_id = st.get("run_id")
    h = hub()
    if not h or not run_id:
        return False
    now = time.time()
    if not force and now - _FORWARD_LAST.get(run_id, 0) < 60:
        return False
    _FORWARD_LAST[run_id] = now
    try:
        h.heartbeat(run_id, stage=stage_name, epoch=epoch, iter=iters, iters_total=iters_total,
                    progress=None if frac is None else stage_progress(st, stage_name, frac),
                    metrics=metrics, log_tail=log_tail)
    except Exception as e:
        print(f"[full] parent heartbeat skipped: {e}")
        return False
    return True


def init(d, name=None):
    st = read(d)
    sha = os.environ.get("FSP_CONFIG_SHA256")
    if sha:
        import re
        if not re.fullmatch(r"[a-f0-9]{64}", sha) or (st.get("created") and st.get("config_sha256") != sha):
            raise ValueError("config identity differs from original pipeline")
    if not st.get("created"):
        st.update({"created": now(), "name": name or "FSP full run " + time.strftime("%Y-%m-%d %H:%M"), "node": socket.gethostname()})
        for check in ("real_photo", "musan"):
            st["stages"].setdefault(check, {"status": "pending"})
        if os.environ.get("GYM_SHA256"):
            st["bundle_sha256"] = os.environ["GYM_SHA256"]   # the bundle this run started with (a re-paste on a newer bundle resumes)
        if os.environ.get("FULL_RECIPE"):
            st["recipe"] = os.environ["FULL_RECIPE"]   # a different recipe starts a new run; v1 runs recorded none
        if sha:
            st["config_sha256"] = sha
    h = hub()
    if h and not st.get("run_id"):
        # Ensure pipeline catalog refs exist publicly before run_start (Worker fails closed on unknown model_id/suite_id).
        h.publish("model", "hj/fsp-full", "FSP full pipeline", {"label": "SIM", "family": "pipeline"}, summary="End-to-end synthetic FSP training pipeline", visibility="public")
        order = stage_order(st)
        if os.environ.get("FSP_NATIVE_MOTION_SPLIT") and "native_motion" not in order:
            order = ["native_motion", *order]
        h.publish("suite", "fsp/full-run", "FSP full-run suite", {"label": "SIM", "stages": order}, summary="Detector, public-photo and audio checks, SIM navigation and patrol", visibility="public")
        r = h.start_run(st["name"], kind="pipeline", visibility="public", track=False, model_id="hj/fsp-full", suite_id="fsp/full-run",
                        config={"label": "SIM", "source": "synthetic", "stages": order, "recipe": st.get("recipe") or "fsp-full", "bundle_sha256": st.get("bundle_sha256"),
                                **({"config_sha256": st["config_sha256"]} if st.get("config_sha256") else {}),
                                "what": "Training and held-out benchmarks; the training machine is not the target robot."})
        st["run_id"] = r.id
    write(d, st); push(st)
    print(f"[full] state {state_path(d)}" + (f" · hub run {st['run_id']}" if st.get("run_id") else " · no hub (HJ_URL/HJ_RUNNER_TOKEN not set)"))
    return st


def stage(d, name, status, note=None):
    st = read(d); s = st["stages"].setdefault(name, {})
    s["status"] = status
    if status == "start":
        s["status"] = "running"; s["started"] = now(); s.pop("ended", None)
        # Do not keep publishing an old candidate's final scorecard during a retry.
        st.pop("scorecard", None); st.pop("learnings", None)
    else:
        s["ended"] = now()
    if note:
        s["note"] = note
    elif status in ("start", "done"):
        s.pop("note", None)   # a note from an earlier failed try does not stay on a stage that has since run or finished
    if status == "done":
        try:
            refresh_cards(st)
        except Exception as e:
            print(f"[full] data card skipped: {e}")
    write(d, st); push(st); heartbeat(st, name)


def link(d, key, value, **extra):
    st = read(d); old = (st.get("links") or {}).get(key)
    if key.endswith("_run") and old and old != value:
        # a stage restarted on a resumed run (stopped and pasted again): the hub run of the stopped attempt is closed, not left "running"
        h = hub()
        if h:
            try:
                if (h.run(old) or {}).get("status") == "running":   # a finished earlier attempt (e.g. the patrol before hearing) stays as it is
                    h.ingest({"kind": "run_end", "run_id": old, "status": "cancelled", "summary": {"superseded_by": value, "superseded_note": "stage restarted with newer code on the same full run"}})
            except Exception as e:
                print(f"[full] closing the earlier {key} skipped: {e}")
    st.setdefault("links", {})[key] = value
    for k, v in extra.items():
        st.setdefault("paths", {})[k] = v
    write(d, st); push(st)


def supersede(d, old_dir):
    """Mark an earlier, unfinished full run (archived in old_dir) as cancelled on the hub and point it at this one, with
    the plain run_end the runner token already sends (nothing is deleted). Its linked detector or patrol run is marked
    cancelled too when the hub still shows it running. Records the link both ways."""
    old = read(old_dir); old_id = old.get("run_id")
    st = read(d)
    if old_id:
        st["supersedes"] = old_id
    write(d, st)
    h = hub()
    if h and st.get("run_id") and old_id and old_id != st["run_id"]:
        note = f"cancelled and replaced by {st.get('name')}, a fresh run on a newer recipe"
        try:
            h.ingest({"kind": "run_end", "run_id": old_id, "status": "cancelled", "summary": {"superseded_by": st["run_id"], "superseded_note": note}})
            for k, rid in (old.get("links") or {}).items():
                if k.endswith("_run") and rid:
                    r = h.run(rid)
                    if r and r.get("status") == "running":
                        h.ingest({"kind": "run_end", "run_id": rid, "status": "cancelled", "summary": {"superseded_by": st["run_id"], "superseded_note": note}})
            print(f"[full] {old_id} marked cancelled on the hub, superseded by {st['run_id']}")
        except Exception as e:
            print(f"[full] could not mark {old_id} superseded: {e}")
    push(st)


def is_finished(d):
    """Posted AND every stage the run started is done or skipped. A run whose patrol was killed still reaches 'posted'
    (the last stage always runs), so 'posted' alone does not mean finished."""
    st = read(d).get("stages", {})
    return st.get("posted", {}).get("status") == "done" and all(v.get("status") in ("done", "skipped") for v in st.values())


def is_done(d, name):
    return read(d).get("stages", {}).get(name, {}).get("status") in ("done", "skipped")


# ------------------------------------------------------------------ scorecard
def _sig(att):
    if not att:
        return "none"
    return "signed" if att.get("signed") else "hashed" if att.get("manifest_sha256") else "none"


def previous_best(ev, runs_root, size=None):
    """The best other eval.json on the same test set (same sha256) under runs_root, for before/after. None if there is none.
    Only evals scored by the current shared scorer (detscore.SCORER_VERSION) count: a missing version is unknown, never
    "v1", so scores from different scorer versions can never be compared. With size set, only evals recorded at that
    input resolution count (deploy_package passes the package size: a 640 score must not beat a 512 one)."""
    from detscore import SCORER_VERSION
    if (ev.get("scorer") or {}).get("version") != SCORER_VERSION:
        return None
    sha, best = ev.get("test_set_sha256"), None
    for p in glob.glob(os.path.join(runs_root, "*", "eval.json")) + glob.glob(os.path.join(runs_root, "*", "baseline-*", "eval.json")) + glob.glob(os.path.join(runs_root, "*", "fixed-eval", "eval.json")):
        e = load(p)
        if not e or e.get("test_set_sha256") != sha or e.get("checkpoint_sha256") == ev.get("checkpoint_sha256") or e.get("map50") is None:
            continue
        if (e.get("scorer") or {}).get("version") != SCORER_VERSION:
            continue
        if size is not None and e.get("resolution") != size:
            continue
        if not best or e["map50"] > best[1]["map50"]:
            best = (p, e)
    return best


def rule_value(zoo, name):
    """The rule's value for a certificate claim, from the zoo headline and attacker tables."""
    h, a = (zoo.get("headline") or {}).get("rule") or {}, (zoo.get("attacker") or {}).get("rule") or {}
    for key, v in (("intruders detected", h.get("detect_rate")), ("fence watched", h.get("coverage")), ("key spots overdue", h.get("key_stale_share")),
                   ("attack window", a.get("exploitability")), ("route unpredictability", a.get("route_entropy_bits")), ("energy per km", h.get("wh_per_km")),
                   ("rovers stranded", h.get("stranded_per_6h"))):
        if name.startswith(key):
            return v
    return None


def real_photo_layer(out, ev):
    """Public projection of real_photo_benchmark's evidence, never its free text or arbitrary keys."""
    import hashlib, math, re
    import field
    layer = {"layer": "public real photos", "label": "REAL-PUBLIC", "status": "not_measured", "rows": [],
             "note": "Public COCO val2017 slice; not robot footage. Robot, anomaly and fence damage are untested."}
    if not out:
        return layer
    report = load(os.path.join(out, "real-coco-val", "evidence.json"))
    cfg = load(os.path.join(out, "config.json"), {}) or {}
    if (not isinstance(report, dict) or not isinstance(ev, dict) or ev.get("confidential") or
            field.confidential(out) or field.is_field_card(ev) or field.label_of(out) == "FIELD" or cfg.get("confidential")
            or field.is_field_card(cfg) or (cfg.get("data") and (field.confidential(cfg["data"]) or field.label_of(cfg["data"]) == "FIELD"))):
        return layer
    def need(condition):
        if not condition:
            raise ValueError("invalid real-photo evidence")
    def digest(v):
        return isinstance(v, str) and re.fullmatch("[a-f0-9]{64}", v)
    def metric(v):
        need(type(v) in (float, int) and math.isfinite(v) and 0 <= v <= 1)
        return v
    import real_photo_benchmark as benchmark
    classes = benchmark.COVERED
    try:
        need(report["schema"] == "fsp.real-photo-benchmark/1" and report["label"] == "REAL-PUBLIC" and report["source"] == "public-real")
        status = report["status"]; need(status in ("running", "skipped", "failed", "done"))
        layer["status"] = status
        if status == "running" or not report.get("candidate") or report["candidate"]["status"] != "done":
            need(status != "done")
            return layer
        need(report["candidate"]["checkpoint_sha256"] == ev["checkpoint_sha256"] and digest(ev["checkpoint_sha256"]))
        need(set(report["covered_classes"]) == set(classes) and set(report["unsupported_classes"]) == {"robot", "anomaly", "fence_damage"})
        need(all(report["overlap"][s][k] == 0 and type(report["overlap"][s][k]) is int
                 for s in ("train", "valid") for k in ("id_overlap", "sha256_overlap")))
        need(all(type(report["support"][c]) == int and report["support"][c] > 0 for c in classes))
        need(type(report["images"]) == int and report["images"] > 0 and digest(report["test_set_sha256"]))
        settings = report["protocol"]
        need(settings["classes"] == list(benchmark.CLASSES) and settings["source_to_fsp"] == benchmark.MAP
             and settings["mode"] == "eager" and type(settings["input_px"]) == int and settings["input_px"] > 0
             and type(settings["scorer_version"]) == int and settings["scorer_version"] > 0 and digest(settings["scorer_sha256"]))
        protocol = json.dumps(settings, allow_nan=False, sort_keys=True, separators=(",", ":")).encode()
        need(hashlib.sha256(protocol).hexdigest() == report["protocol_sha256"])
        models = [report["candidate"]]
        if status == "done":
            need(report["parent"]["status"] == "done" and digest(report["parent"]["checkpoint_sha256"]))
            models.append(report["parent"])
        need(all(m["images"] == report["images"] for m in models))
        rows = []
        for name, key, cls in [("FSP mAP50 (covered classes)", "map50", None), ("FSP mAP50:95 (covered classes)", "map50_95", None),
                               *[(f"AP50 {c}", "ap50", c) for c in classes]]:
            vals = [metric(m[key][cls] if cls else m[key]) for m in models]
            rows.append({"name": name, "label": "REAL-PUBLIC", "value": vals[0],
                         "n": report["support"][cls] if cls else report["images"],
                         **({"before": vals[1], "before_name": "parent on same images", "delta": vals[0] - vals[1]} if len(vals) == 2 else {})})
        layer.update(rows=rows, images=report["images"], checkpoint_sha256=ev["checkpoint_sha256"],
                     test_set_sha256=report["test_set_sha256"], protocol_sha256=report["protocol_sha256"],
                     note="Covered-class mAP on public photos. The camera a patrol installs is person recall at a false-positive budget, on the perception layer.")
        if status == "done":
            layer["parent_checkpoint_sha256"] = models[1]["checkpoint_sha256"]
    except (ValueError, KeyError, TypeError, AttributeError):
        layer["status"] = "invalid"
    return layer


def stress_layer(st):
    from pathlib import Path
    import musan_gate
    aout = st.get("paths", {}).get("audio_out")
    stress = musan_gate.summary(Path(aout)) if aout else {"outcome": "not_measured", "candidate_sha256": None, "reason": "no_candidate"}
    if (st.get("stages", {}).get("musan") or {}).get("status") in ("running", "failed") and stress["outcome"] == "pass":
        stress = {"outcome": "not_measured", "candidate_sha256": stress["candidate_sha256"], "reason": "no_bound_result"}
    return {"layer": "MUSAN noise stress", **stress, "checkpoint_sha256": stress["candidate_sha256"], "rows": [
        {"name": "false alarms per hour on held-out noise", "value": stress.get("false_alarms_per_h"), "n": stress.get("clips"), "label": "PUBLIC AUDIO"}],
        "note": "Public MUSAN noise rendered through a simulated array. Observed budget: 1 false alarm/h at the fixed 1/h validation operating point, at least 1 h exposure; not field audio."}


def target_layer():
    return {"layer": "target hardware shadow", "rows": [], "status": "not_measured",
            "note": "Not evaluated by the training pipeline. DGX latency, parity and packaging are not target-hardware qualification."}


def navigation_rows(nav, pl, pr, learned):
    """The claim is each site weighted once. A mission-weighted mean lets a long site decide."""
    mp, sp = pr.get("map table") or {}, pr.get("shortest") or {}
    ci = mp.get("site_equal_weight_diff_ci95")
    finding = "clears" if isinstance(ci, (list, tuple)) and len(ci) == 2 and ci[1] < 0 else "unresolved"
    return [
        {"name": "learned minus map table, each site equal", "value": mp.get("site_equal_weight_diff_mean"),
         "ci95": ci, "n": len(mp.get("sites") or []), "label": "SIM", "finding": finding,
         "note": "The claim. The whole interval below zero clears it. An overlap is unresolved."},
        {"name": "route cost over the best possible route (learned costs)", "value": learned.get("regret_mean"),
         "ci95": learned.get("regret_ci95"), "n": learned.get("n"), "label": "SIM",
         "before": (pl.get("map table") or {}).get("regret_mean"), "before_name": "map surface table"},
        {"name": "learned minus map table, each mission equal", "value": mp.get("diff_mean"),
         "ci95": mp.get("diff_ci95"), "n": learned.get("n"), "label": "SIM"},
        {"name": "learned minus shortest route, each mission equal", "value": sp.get("diff_mean"),
         "ci95": sp.get("diff_ci95"), "n": learned.get("n"), "label": "SIM"},
        {"name": "expected stucks per km (learned)", "value": learned.get("stucks_per_km"), "label": "SIM",
         "before": (pl.get("shortest") or {}).get("stucks_per_km"), "before_name": "shortest route"}]


def hearing_rows(aud):
    """The ear a patrol installs, then the classification numbers under their own name.

    Macro F1 and the false-alarm count at the F1 threshold stay on the card so an old
    file is still readable. They are not the capability.
    """
    ph = aud.get("patrol_hearing") or {}
    oi = (aud.get("operating_points") or {}).get("intrusion_cues", {}).get("1.0") or {}
    ob = (aud.get("baseline") or {}).get("operating_points", {}).get("1.0") or {}
    oa = (aud.get("operating_points") or {}).get("any_event", {}).get("1.0") or {}
    d, fa = aud.get("doa") or {}, aud.get("false_alarms") or {}
    rows = []
    for c, v in (ph.get("by_class") or {}).items():
        note = None if v.get("direction_median_deg") is None else f"bearing median {v['direction_median_deg']} deg on the cues it heard"
        rows.append({"name": f"{c.replace('_', ' ')} heard at <= 1 false alarm / h", "value": v.get("recall"),
                     "ci95": v.get("recall_ci95"), "n": v.get("n"), "label": "SIM", "threshold": ph.get("threshold"), "note": note})
    pooled = ph.get("pooled_recall") if ph else oi.get("recall")
    rows.append({"name": "intrusion cues pooled at <= 1 false alarm / h", "value": pooled,
                 "ci95": ph.get("pooled_recall_ci95") if ph else oi.get("recall_ci95"),
                 "n": ph.get("pooled_n") if ph else oi.get("n"), "label": "SIM", "threshold": ph.get("threshold") or oi.get("threshold")})
    if ph.get("sim_background_false_alarms_per_h") is not None:
        rows.append({"name": "false alarms per hour on synthetic background at the patrol threshold",
                     "value": ph.get("sim_background_false_alarms_per_h"), "ci95": ph.get("sim_background_false_alarms_per_h_ci95"),
                     "label": "SIM", "note": "Synthetic trap beds. Held-out noise is the MUSAN row, at the same threshold."})
    rows.append({"name": "any event found at <= 1 false alarm / h", "value": oa.get("recall"), "ci95": oa.get("recall_ci95"), "n": oa.get("n"),
                 "label": "SIM", "before": ob.get("recall"), "before_name": "energy + SRP-PHAT"})
    direction = ph.get("direction_median_deg") if ph.get("direction_n") else d.get("median_deg")
    rows.append({"name": "direction error at the patrol threshold, median deg" if ph.get("direction_n") else "direction error at the classification threshold, median deg",
                 "value": direction, "n": ph.get("direction_n") or d.get("n"), "label": "SIM",
                 "before": ((aud.get("baseline") or {}).get("doa_oracle_frames") or {}).get("median_deg"), "before_name": "SRP-PHAT on true frames"})
    rows.append({"name": "classification macro F1 (not the patrol ear)", "value": (aud.get("pooled") or {}).get("macro_f1"), "label": "SIM",
                 "threshold": aud.get("threshold"), "note": "Best macro F1 on validation, every class. Not the threshold the patrol installs."})
    rows.append({"name": "false alarms per hour at the classification threshold (not the patrol ear)", "value": fa.get("per_hour"),
                 "ci95": fa.get("per_hour_ci95"), "label": "SIM", "note": fa.get("note")})
    rows.append({"name": "audio model latency, ms per s of audio", "value": (aud.get("model") or {}).get("model_p50_ms_per_s_audio"),
                 "label": (aud.get("model") or {}).get("latency_label") if (aud.get("model") or {}).get("latency_label") in ("DGX",) else "SIM"})
    return rows


def build_scorecard(st, runs_root):
    import field
    P = st.get("paths", {}); out = P.get("detector_out")
    ev = load(os.path.join(out, "eval.json")) if out else None
    exp = load(os.path.join(out, "export", "export.json")) if out else None
    if out and (field.confidential(out) or field.label_of(out) != "SIM" or field.is_field_card(ev)
                or field.is_public_photo_card(ev) or (ev or {}).get("confidential")):
        ev = exp = None   # a private/REAL-PUBLIC eval is never a synthetic perception row
    pat = load(os.path.join(P.get("patrol_out", ""), "eval.json")) if P.get("patrol_out") else None
    sc = {"made": now(), "field_qualified": False, "layers": []}
    sc["layers"].append(real_photo_layer(out, ev))
    if ev:
        prev = previous_best(ev, runs_root)
        pe = prev[1] if prev else None
        op = (ev.get("operating_points") or {}).get("by_class", {})
        rows = []
        for c, v in op.items():
            for b in ("1", "5"):
                r = v.get(b) or {}
                if r.get("recall") is not None:
                    bp = (((pe or {}).get("operating_points") or {}).get("by_class", {}).get(c) or {}).get(b, {}) if pe else {}
                    rows.append({"name": f"recall {c} at <= {b} FP / 1,000 frames", "value": r["recall"], "ci95": r.get("ci95"), "label": "SIM",
                                 "n": r.get("n_gt"), "threshold": round(r["threshold"], 3), "before": bp.get("recall")})
        rows.append({"name": "mAP50 (all classes, training score)", "value": ev.get("map50"), "label": "SIM", "before": pe.get("map50") if pe else None,
                     "note": "Averages every class. The camera the patrol installs is person recall at the false-positive budget."})
        for c, v in (ev.get("ap50") or {}).items():
            rows.append({"name": f"AP50 {c} (training score)", "value": v, "label": "SIM", "before": (pe.get("ap50") or {}).get(c) if pe else None})
        cor = ev.get("corruptions") or {}
        for nm, v in (cor.get("by") or {}).items():
            rows.append({"name": f"mAP50 under {nm} (same {cor.get('images')} test images)", "value": v.get("map50"), "label": "SIM",
                         "before": (cor.get("clean") or {}).get("map50"), "before_name": "clean, same images", "note": "image-space corruption, assumed strength"})
        sc["layers"].append({"layer": "perception", "rows": rows, "test_set_sha256": ev.get("test_set_sha256"), "images": ev.get("images"),
                             "before_from": ({"file": os.path.relpath(prev[0], runs_root), "map50": pe.get("map50")} if prev else None),
                             "note": "Held-out synthetic frames. The rows a patrol uses are recall at a false-positive budget. mAP50 is the training score across classes. 'before' is the best other model on the same test set."})
    sc["layers"].append({"layer": "field false alarms", "rows": [], "note": "Private field evidence is not published here."})
    sc["layers"].append(target_layer())
    if exp:
        rows = []
        for res, row in (exp.get("by_input") or {}).items():
            for k in ("pytorch", "onnx", "trt_fp16"):
                v = row.get(k) or {}
                if v.get("p50_ms") is not None:
                    rows.append({"name": f"{k} @ {res}: p50 / p95 ms, fps", "value": v["p50_ms"], "p95": v.get("p95_ms"), "fps": v.get("fps"), "label": "DGX"})
                elif v.get("skipped") or v.get("error") or v.get("latency_error"):
                    rows.append({"name": f"{k} @ {res}", "value": None, "label": "DGX", "note": (v.get("skipped") or v.get("error") or v.get("latency_error"))[:120]})
        par = load(os.path.join(out, "export", "parity.json")) or {}
        for k, v in (par.get("backends") or {}).items():   # does the exported engine score like the PyTorch model?
            if k != "pytorch" and v.get("map50") is not None:
                rows.append({"name": f"{k} accuracy vs PyTorch, mAP50 difference", "value": v.get("delta_map50_vs_pytorch"), "label": "DGX", "note": v.get("verdict")})
        sc["layers"].append({"layer": "edge", "rows": rows, "note": exp.get("latency_label")})
    aout = P.get("audio_out")
    stages = st.get("stages", {})
    sc["layers"].append(stress_layer(st))
    aud = load(os.path.join(aout, "eval.json")) if aout and (stages.get("audio") or {}).get("status") not in ("failed", "skipped", "running") else None
    if aud:   # fsp_audio: the patrol ear is per intrusion at 1 false alarm per hour. Macro F1 is the other question.
        sc["layers"].append({"layer": "hearing", "test_set_sha256": aud.get("test_set_sha256"), "rows": hearing_rows(aud),
            "note": "The patrol ear is each intrusion at the 1 per hour threshold. Macro F1 and the classification-threshold alarm rate are a different question. Microphone positions, rover noise and wind stay assumed until a field recording. Synthetic background is not the MUSAN noise row."})
    nav = load(os.path.join(P.get("nav_out", ""), "eval.json")) if P.get("nav_out") else None
    if nav:   # navigation: routes on learned ground costs against the shortest route and the map's surface table, unseen sites, paired
        pl, pr = nav.get("planners") or {}, nav.get("paired") or {}; Ln = pl.get("learned") or {}
        sc["layers"].append({"layer": "navigation", "rows": navigation_rows(nav, pl, pr, Ln),
            "claim": nav.get("claim"), "held": (nav.get("verdict") or {}).get("held"), "note": f"{(nav.get('sites') or {}).get('test')} synthetic sites never driven. The claim is the site-paired gap. A mission-weighted mean is a different average. Cost weights and sensor noise are assumed ({nav.get('cost', {}).get('formula')})"})
    if pat:
        L, G = pat.get("learned", {}), pat.get("ground_station_baseline", {})
        rows = [{"name": "intruders detected (learned policy)", "value": L.get("detect_rate"), "ci95": L.get("detect_ci95"), "n": L.get("intruders"), "label": "SIM", "before": G.get("detect_rate"), "before_name": "ground-station rule"},
                {"name": "time to detect, median s", "value": L.get("ttd_median_s"), "label": "SIM", "before": G.get("ttd_median_s"), "before_name": "ground-station rule"},
                {"name": "fence coverage (share not stale)", "value": round(1 - L["stale_share"], 3) if L.get("stale_share") is not None else None, "label": "SIM", "before": round(1 - G["stale_share"], 3) if G.get("stale_share") is not None else None, "before_name": "ground-station rule"},
                {"name": "stuck per 6 h", "value": L.get("stuck_per_6h"), "label": "SIM", "before": G.get("stuck_per_6h"), "before_name": "ground-station rule"},
                {"name": "stranded per 6 h", "value": L.get("stranded_per_6h"), "label": "SIM", "before": G.get("stranded_per_6h"), "before_name": "ground-station rule"},
                {"name": "false alerts per rover-hour", "value": L.get("false_alerts_per_h"), "label": "ASSUMED", "note": "comes from sensor false-alarm rates, measured only where a source says so"}]
        src = pat.get("param_sources") or {}
        if "SIM audio" in str(src.get("mics.fa_h") or ""):
            rows[-1]["note"] = "Camera, radar and lidar false alarms stay assumed. The mic rate is synthetic background at the 1 per hour threshold, not the held-out noise check."
        sc["layers"].append({"layer": "patrol", "rows": rows, "kit": pat.get("kit"), "rovers": pat.get("rovers"), "param_sources": src,
                             "note": "Synthetic sites never trained on. A sensor rate is measured only when its source says so. Finds use those rates inside the episode; the trained ear does not hear audio there."})
        scn = pat.get("scenarios") or {}
        if scn.get("learned"):
            srows = []
            for f, L in scn["learned"].items():
                B = (scn.get("ground_station") or {}).get(f) or {}; meta = (scn.get("families") or {}).get(f, {})
                note = f"target: {meta.get('pass_bar', '')}; {'met' if (scn.get('pass') or {}).get(f) else 'not met'} (assumed sensor values)"
                if f == "low_battery":
                    note = ("finds %.3f vs rule %.3f; stranded %s vs %s; median key gap %ss vs %ss. %s"
                            % (L.get("detect_rate"), B.get("detect_rate"), L.get("stranded"), B.get("stranded"),
                               L.get("median_gap_s"), B.get("median_gap_s"), note))
                srows.append({"name": f"{meta.get('title', f)}: {meta.get('metric', 'value')}", "value": L.get("value"), "ci95": L.get("ci95"), "n": L.get("n"),
                              "label": "SIM", "before": B.get("value"), "before_name": "ground-station rule",
                              "note": note})
            sc["layers"].append({"layer": "scenarios", "rows": srows, "note": f"{scn.get('episodes_per_family')} episodes per family on unseen procedural layouts; seeds {scn.get('seeds')}"})
        lis = pat.get("listening") or {}
        if lis.get("benefits"):   # what listening unlocks: the same learned policy with microphones on vs off, same seeds
            lrows = []
            for b in lis["benefits"]:
                h = b.get("headline") or {}
                if b["key"] == "fleet":
                    lrows.append({"name": f"{b['title']}: rovers with ears to match {h.get('rovers_without')} without", "value": h.get("rovers_with_ears_to_match"), "label": "SIM",
                                  "note": f"reference detection share {h.get('reference_value')} (held-out sites)"})
                else:
                    lrows.append({"name": f"{b['title']}: intruders detected", "value": h.get("detect_on"), "label": "SIM", "before": h.get("detect_off"), "before_name": "microphones off"})
            sc["layers"].append({"layer": "listening", "rows": lrows, "note": f"{lis.get('episodes_per_family')} episodes per family per arm, same seeds; audio parameters assumed unless fed from the SIM audio run"})
        cert, zoo = pat.get("certificate") or {}, pat.get("zoo") or {}
        if cert.get("claims"):   # proof of patrol: the claims a site owner could check, with the strategy zoo and the attacker behind them
            trows = [{"name": c["claim"] + f" ({c['unit']})", "value": c["value"], "ci95": c.get("ci95"), "label": "SIM", "better": c.get("better")} for c in cert["claims"]]
            for r in trows:
                rv = rule_value(zoo, r["name"])
                if rv is not None:
                    r["before"], r["before_name"] = rv, "ground-station rule"
            pv = pat.get("paired", {}).get("learned_minus_rule") or {}
            trows.append({"name": "learned minus rule, detection, site-paired", "value": pv.get("mean"), "ci95": pv.get("ci95"), "n": pv.get("sites"), "label": "SIM", "note": pv.get("verdict")})
            sc["layers"].append({"layer": "trust", "rows": trows, "pareto": zoo.get("pareto"), "strategy": cert.get("strategy"),
                                 "note": f"proof-of-patrol certificate; attacker watches {zoo.get('k_obs')} shifts, attacks {zoo.get('k_test')} fresh ones; assumed sensor and energy values"})
        old = load(os.path.join(P.get("patrol_noaudio_out", ""), "eval.json")) if P.get("patrol_noaudio_out") else None
        if old and old.get("learned"):   # the patrol trained before hearing existed, on the original (non-listening) sites
            next(l for l in sc["layers"] if l["layer"] == "patrol")["before_hearing"] = {
                "detect_rate": old["learned"].get("detect_rate"), "detect_ci95": old["learned"].get("detect_ci95"),
                "note": "the earlier patrol policy, trained before hearing (its episodes had no camera field of view, so not directly comparable)"}
    prov = []
    if ev:
        prov.append({"name": "test score", "value": _sig(ev.get("attestation") or load(os.path.join(out, "fsp-manifest-eval.json.sig"))), "test_set_sha256": ev.get("test_set_sha256")})
        tr = load(os.path.join(out, "summary.json"), {}).get("attestation")
        prov.append({"name": "training artefacts", "value": _sig(tr)})
    if exp:
        prov.append({"name": "export", "value": "signed" if os.path.exists(os.path.join(out, "export", "fsp-manifest-export.json.sig")) else "hashed"})
    if aud:
        prov.append({"name": "audio model", "value": "signed" if os.path.exists(os.path.join(P["audio_out"], "fsp-manifest-audio-eval.json.sig")) else "hashed" if os.path.exists(os.path.join(P["audio_out"], "fsp-manifest-audio-eval.json")) else "none"})
    if pat:
        prov.append({"name": "patrol policy", "value": "signed" if os.path.exists(os.path.join(P["patrol_out"], "fsp-manifest-patrol.json.sig")) else "hashed" if os.path.exists(os.path.join(P["patrol_out"], "fsp-manifest-patrol.json")) else "none"})
    sc["layers"].append({"layer": "provenance", "rows": prov, "note": "the hub re-checks each ed25519 signature when it is posted"})
    sc["layers"].extend(proof_layers(st))
    return sc


def proof_layers(st):
    """The held-out race, the worlds, the red team and the design sample. Counts only. No paths."""
    P = st.get("paths") or {}
    held = P.get("heldout_out") or ""
    if not held and P.get("patrol_out"):
        held = os.path.join(os.path.dirname(P["patrol_out"]), "heldout")
    layers = []
    race = load(os.path.join(held, "race.json")) if held else None
    if race and race.get("bodies"):
        rows = []
        for name, cell in race["bodies"].items():
            learned = (cell.get("race") or {}).get("learned") or {}
            loop = (cell.get("race") or {}).get("ubr_loop") or {}
            if not learned:
                continue
            key = next(iter(learned))
            L, R = learned[key], loop.get(key) or {}
            hours = (race.get("competence_hours") or {}).get(name)
            rows.append({"name": name, "value": L.get("detect_rate"), "ci95": L.get("ci95_clopper"),
                         "n": L.get("intruders"), "label": "SIM", "before": R.get("detect_rate"), "before_name": "loop",
                         "note": "camera coverage %s cells; competence_hours %s" % (cell.get("camera_cells"), hours)})
        layers.append({"layer": "held-out race", "rows": rows,
                       "note": "Each body rebuilds that fence's coverage from its own sensor ranges. competence_hours is 0 when the learned interval already clears the loop."})
    worlds = load(os.path.join(held, "worlds.json")) if held else None
    if worlds and worlds.get("bodies"):
        rows = []
        for name, body in worlds["bodies"].items():
            L, R = body.get("learned") or {}, body.get("ubr_loop") or {}
            rows.append({"name": "worlds " + name, "value": L.get("detect_rate"), "ci95": L.get("ci95_clopper"),
                         "n": L.get("intruders"), "label": "SIM", "before": R.get("detect_rate"), "before_name": "loop",
                         "note": "competence_hours %s" % body.get("competence_hours")})
        layers.append({"layer": "procedural worlds", "rows": rows,
                       "note": "%s procedural sites. Each body is built with its own config." % worlds.get("worlds")})
    red = load(os.path.join(held, "redteam.json")) if held else None
    if red and red.get("rows"):
        rows = []
        for r in red["rows"]:
            rows.append({"name": r.get("strategy"), "value": r.get("learned"), "ci95": r.get("learned_ci"),
                         "n": r.get("intruders"), "label": "SIM", "before": r.get("loop"), "before_name": "loop"})
        gate = red.get("gate") or {}
        rows.append({"name": "gate holds", "value": gate.get("pass"), "label": "SIM",
                     "before": gate.get("worst"), "before_name": "worst strategy", "note": gate.get("interval")})
        layers.append({"layer": "red team", "rows": rows,
                       "note": "Scripted arrivals only, %s seeds, paired. Win, hold, or loss from the Clopper-Pearson interval." % red.get("seeds")})
    root = os.path.dirname(held) if held else (os.path.dirname(P["patrol_out"]) if P.get("patrol_out") else "")
    base = load(os.path.join(root, "baselines", "baselines.json")) if root else None
    if base and base.get("loop"):
        layers.append({"layer": "baselines", "rows": [
            {"name": "loop", "value": base["loop"].get("detect_rate"), "n": base["loop"].get("intruders"), "label": "SIM"},
            {"name": "rule", "value": (base.get("rule") or {}).get("detect_rate"), "n": (base.get("rule") or {}).get("intruders"), "label": "SIM"},
            {"name": "stackelberg", "value": (base.get("stackelberg") or {}).get("detect_rate"), "n": (base.get("stackelberg") or {}).get("intruders"), "label": "SIM"},
        ], "note": "Loop, ground-station rule, and a mixed strategy over the loop. two_sensor %s, slew %s. Detection probabilities, not pixels." % (base.get("two_sensor_confirm"), base.get("camera_slew"))})
    seed_doc = load(os.path.join(root, "seeds", "seeds.json")) if root else None
    if seed_doc and seed_doc.get("seeds"):
        rows = [{"name": "train seed %s" % r.get("seed"), "value": r.get("detect_rate"), "label": "SIM"} for r in seed_doc["seeds"]]
        seed_held = seed_doc.get("heldout") or {}
        for r in seed_held.get("learned") or []:
            rows.append({"name": "held-out seed %s fielded" % r.get("seed"), "value": (r.get("fielded") or {}).get("detect_rate"), "label": "SIM",
                         "before": ((seed_held.get("stackelberg") or {}).get("fielded") or {}).get("detect_rate"), "before_name": "stackelberg"})
        rows.append({"name": "median seed", "value": seed_doc.get("median_seed"), "label": "SIM"})
        layers.append({"layer": "training seeds", "rows": rows,
                       "note": "Three training seeds when the run asked for them. The checkpoint that continues is the median, not the best. Patrol does not run the detector on frames."})
    comp = load(os.path.join(root, "competence", "competence.json")) if root else None
    if comp and comp.get("curve"):
        rows = []
        for point in comp["curve"]:
            rows.append({"name": "%s episodes" % point.get("episodes"), "value": point.get("detect_rate"),
                         "ci95": point.get("ci95_clopper"), "n": point.get("intruders"), "label": "SIM",
                         "before": (comp.get("loop") or {}).get("detect_rate"), "before_name": "loop"})
        rows.append({"name": "competence_hours", "value": comp.get("competence_hours"), "label": "SIM"})
        layers.append({"layer": "competence", "rows": rows,
                       "note": "Fine-tuned copies on the held-out site. The checkpoint file is unchanged. competence_hours is sim hours until the interval clears the loop."})
    designs = P.get("designs_out") or (os.path.join(os.path.dirname(held), "designs") if held else "")
    pareto = load(os.path.join(designs, "pareto.json")) if designs else None
    if pareto and pareto.get("rows") is not None:
        front = set(pareto.get("pareto") or [])
        on = [r for r in pareto["rows"] if r.get("name") in front and r.get("detect_rate") is not None]
        best = max(on, key=lambda r: r["detect_rate"]) if on else None
        rows = [{"name": "designs scored", "value": pareto.get("designs"), "label": "SIM"},
                {"name": "designs on the front", "value": len(front), "label": "SIM"}]
        if best:
            rows.append({"name": "best find rate on the front", "value": best.get("detect_rate"), "label": "SIM",
                         "note": "cost %s" % best.get("cost_units")})
        layers.append({"layer": "designs", "rows": rows, "policy": pareto.get("policy"),
                       "note": "Joint sample. The one-at-a-time sweep remains the rule's table."})
    return layers


def learnings(sc, prev_sc):
    """Short plain sentences from the deltas. Only says 'better' or 'worse' when the 95% intervals do not overlap or the
    change is a plain count difference on the same test set."""
    out = []
    lay = {l["layer"]: l for l in sc["layers"]}
    pz = lay.get("perception")
    if pz:
        rows = pz["rows"]; m = rows[0]
        if m.get("before") is not None:
            d = (m["value"] - m["before"]) * 100
            out.append(f"Detector mAP50 {m['value']:.3f} vs {m['before']:.3f} for the best earlier model on the same test set ({d:+.1f} pts, SIM).")
        else:
            out.append(f"Detector mAP50 {m['value']:.3f} on test set {str(pz.get('test_set_sha256'))[:8]} (SIM); no earlier model scored on this exact test set.")
        ap = [r for r in rows if r["name"].startswith("AP50 ") and r.get("before") is not None]
        if ap:
            up = max(ap, key=lambda r: r["value"] - r["before"]); dn = min(ap, key=lambda r: r["value"] - r["before"])
            out.append(f"Biggest class gain: {up['name'][5:]} {100 * (up['value'] - up['before']):+.1f} pts; biggest drop or smallest gain: {dn['name'][5:]} {100 * (dn['value'] - dn['before']):+.1f} pts.")
        weak = sorted([r for r in rows if r["name"].startswith("recall ") and "<= 5" in r["name"]], key=lambda r: r["value"])
        if weak:
            w = weak[0]; ci = w.get("ci95") or [None, None]
            out.append(f"Weakest class at a 5 per 1,000 false-positive budget: {w['name'].split(' at ')[0][7:]}, recall {w['value']:.2f} (95% CI {ci[0]} to {ci[1]}, SIM). That is the next thing to fix in the data.")
    pt = lay.get("patrol")
    if pt:
        r = pt["rows"][0]
        if r.get("value") is not None and r.get("before") is not None:
            out.append(f"Learned patrol policy finds {r['value']:.0%} of intruders vs {r['before']:.0%} for the ground-station rule (SIM, {r.get('n')} intruders, assumed sensor values).")
        src = pt.get("param_sources") or {}
        fed = [k for k, v in src.items() if isinstance(v, str) and v.startswith("SIM detector")]
        if fed:
            out.append("Camera detection rates in the patrol sim now come from this run's detector (" + ", ".join(fed) + "); everything else in the patrol sim is still assumed.")
    if prev_sc:
        pl = {l["layer"]: l for l in prev_sc.get("layers", [])}
        a, b = (lay.get("patrol") or {}).get("rows", [{}])[0], (pl.get("patrol") or {}).get("rows", [{}])[0]
        if a.get("ci95") and b.get("ci95"):
            word = "better" if a["ci95"][0] > b["ci95"][1] else "worse" if a["ci95"][1] < b["ci95"][0] else "no clear change"
            out.append(f"Patrol detect rate vs the previous full run: {b['value']:.0%} -> {a['value']:.0%}, {word} (95% intervals).")
    out.append("Training completion is not field qualification. Target-hardware shadow evidence stays private.")
    return out


def scorecard(d, runs_root):
    st = read(d)
    sc = build_scorecard(st, runs_root)
    root = os.path.dirname(os.path.abspath(os.path.expanduser(d)))
    prev = None
    for p in sorted(glob.glob(os.path.join(root, "*", "pipeline.json")), key=os.path.getmtime, reverse=True):
        if os.path.abspath(p) != state_path(d):
            x = load(p, {})
            if x.get("scorecard"):
                prev = x["scorecard"]; break
    gap = load(os.path.join(os.path.dirname(state_path(d)), "sim_gap.json"))
    if gap:   # sim-to-real gap of the training frames against the real rover clip's field signature (aggregate numbers only)
        st["sim_gap"] = gap
        sc["layers"].append({"layer": "sim-to-real", "rows": [{"name": f"{k} gap (field spreads)", "value": v, "label": "SIM", "note": "rendered frames against the aggregate signature of a real clip"} for k, v in list(gap.items())[:8]],
                             "note": "distance of the rendered training frames from the real rover clip, feature by feature; 0 = same distribution, 1 = one field spread apart"})
    st["scorecard"] = sc; st["learnings"] = learnings(sc, prev)
    try:
        refresh_cards(st)
    except Exception as e:
        print(f"[full] data card skipped: {e}")
    write(d, st)
    json.dump(sc, open(os.path.join(os.path.dirname(state_path(d)), "scorecard.json"), "w"), indent=1)
    md = "# What changed\n\n" + "\n".join(f"- {x}" for x in st["learnings"]) + "\n"
    open(os.path.join(os.path.dirname(state_path(d)), "learnings.md"), "w").write(md)
    with open(os.path.join(root, "LEARNINGS.md"), "a") as f:   # the running ledger across full runs
        f.write(f"\n## {st.get('name')} ({now()})\n" + "\n".join(f"- {x}" for x in st["learnings"]) + "\n")
    push(st, status="running")
    print(md)
    return st


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("cmd", choices=["init", "stage", "done?", "succeeded?", "scorecard", "finish", "link", "show", "bundle", "recipe", "supersede", "finished?", "heartbeat"]); ap.add_argument("dir")
    ap.add_argument("rest", nargs="*"); ap.add_argument("--name"); ap.add_argument("--note"); ap.add_argument("--runs", default=os.path.expanduser("~/fsp-runs"))
    a = ap.parse_args()
    if a.cmd == "init":
        init(a.dir, a.name)
    elif a.cmd == "stage":
        stage(a.dir, a.rest[0], a.rest[1], a.note)
    elif a.cmd == "done?":
        sys.exit(0 if is_done(a.dir, a.rest[0]) else 1)
    elif a.cmd == "succeeded?":
        sys.exit(0 if read(a.dir).get("stages", {}).get(a.rest[0], {}).get("status") == "done" else 1)
    elif a.cmd == "link":
        st = read(a.dir)
        if a.rest[0].endswith("_out"):
            st.setdefault("paths", {})[a.rest[0]] = os.path.abspath(os.path.expanduser(a.rest[1])); write(a.dir, st)
        else:
            link(a.dir, a.rest[0], a.rest[1])
    elif a.cmd == "scorecard":
        scorecard(a.dir, a.runs)
    elif a.cmd == "finish":
        st = read(a.dir); stg = st["stages"]
        if all(s.get("status") in ("done", "skipped") for s in stg.values()):
            push(st, status="done")
        else:
            # a stage left 'running' means the process stopped under it (hang-up, reboot, kill), not that the stage failed:
            # say so on the stage, with how to resume, so it does not read as a training error
            cut = [k for k, s in stg.items() if s.get("status") == "running"]
            for k in cut:
                stg[k].update(status="failed", ended=now(), note="interrupted: the run's process was stopped (terminal closed or machine restarted), not a training error; paste the same line again to resume here")
            write(a.dir, st)
            push(st, status="failed")
    elif a.cmd == "bundle":
        print(read(a.dir).get("bundle_sha256") or "")
    elif a.cmd == "finished?":
        sys.exit(0 if is_finished(a.dir) else 1)
    elif a.cmd == "recipe":
        print(read(a.dir).get("recipe") or "")
    elif a.cmd == "supersede":
        supersede(a.dir, a.rest[0])
    elif a.cmd == "heartbeat":
        # a bare liveness ping for long waits with no stage change (fsp_full.sh waiting for the
        # background spec/field jobs, or a long foreground stage): without it the pipeline run
        # goes stale on the hub. "auto" (the default) labels the beat with the stage the
        # pipeline is actually in; an explicit name overrides it.
        heartbeat(read(a.dir), a.rest[0] if a.rest else "auto")
    elif a.cmd == "show":
        print(json.dumps(read(a.dir), indent=1))


if __name__ == "__main__":
    main()
