#!/usr/bin/env python3
"""Post a finished (or still running) training run folder to huggingJorge: for a run trained without HJ_RUNNER_TOKEN,
or to add what an older script did not send. Standard library only; safe to run again (it skips what is already there).

    export HJ_URL=https://fsp-ubr.marco-149.workers.dev HJ_RUNNER_TOKEN=...
    python3 gym/post_run.py ~/fsp-runs/20261204-1701-det-b-cams-640 --name "det-B cams 640" \\
        --model-id hj/patrol-det-b-cams --dataset-id fsp/patrol-synth-cams-v1

What it sends (numbers only, never images, paths or weights):
  * the run itself, if the hub does not have it (id from summary.json, else a fixed id made from the folder name),
    with its config, start time (config.json) and end time (summary.json), and its parent run for the lineage
  * one metrics row per epoch from hj_metrics.jsonl (or metrics.csv), skipping epochs the hub already has
  * <run>/eval.json as the run's final test score (SIM), plus the suite results and model card if the run was
    trained without the token (or with --republish)
  * <run>/baseline-*/eval.json: the parent model scored on the same test split, filed under the parent's run so the
    hub shows new vs parent on the same images
  * any other <run>/*/eval.json (re-scores), filed under this run
  * the dataset card's split counts (images per split, camera profile and height bin), merged into the dataset card
  * the run's summary (best epoch, test score, delta against the parent) and status
Machine load cannot be backfilled: it is only recorded while hj_agent.py runs (quickstart.sh starts it with the token).
--rescore posts the corrected scores that gym/rescore_run.sh wrote (<run>/fixed-eval and <run>/fixed-baseline-*): the old
eval blob of the same run, test set and role is rewritten with superseded_by (nothing is deleted or silently overwritten),
the corrected one goes under evals/<run>/<sha12>-s2.json, the model card and run summary move to it and keep the old value.
--dry-run prints what would be sent and sends nothing.
"""
import argparse, csv, datetime, glob, hashlib, json, os, socket, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "runner")); sys.path.insert(0, HERE)
CAM_ALIAS = {"ubr001": "low-025-rgbd"}   # older captures used a partner-specific camera name; the hub only ever shows the generic one


def iso(ts):
    return datetime.datetime.fromtimestamp(ts, datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")


def load(path, default=None):
    try:
        with open(path) as f:
            return json.load(f)
    except (OSError, ValueError):
        return default


def epochs_from(run_dir):
    """{epoch: {key: value, 't': unix seconds or None}} from hj_metrics.jsonl (last line per epoch wins), else metrics.csv."""
    out = {}
    p = os.path.join(run_dir, "hj_metrics.jsonl")
    if os.path.exists(p):
        for line in open(p):
            try:
                x = json.loads(line)
            except ValueError:
                continue
            if "epoch" in x:
                out[int(x.pop("epoch"))] = x
        if out:
            return out
    p = os.path.join(run_dir, "metrics.csv")
    if os.path.exists(p):
        with open(p, newline="") as f:
            for r in csv.DictReader(f):
                ep = r.get("epoch")
                if ep in (None, ""):
                    continue
                d = out.setdefault(int(float(ep)), {})
                for k, v in r.items():
                    try:
                        if v not in (None, "") and k not in ("epoch", "step") and "/" in k and ("loss" in k or "mAP" in k or "lr" in k):
                            d[k] = float(v)
                    except ValueError:
                        pass
        for d in out.values():
            if d.get("val/ema_mAP_50", d.get("val/mAP_50")) is not None:
                d["val/map50"] = d.get("val/ema_mAP_50", d.get("val/mAP_50"))
            if d.get("val/ema_mAP_50_95", d.get("val/mAP_50_95")) is not None:
                d["val/map"] = d.get("val/ema_mAP_50_95", d.get("val/mAP_50_95"))
            loss = next((v for k, v in d.items() if k.startswith("train/loss")), None)
            if loss is not None:
                d["train/loss"] = loss
    return out


def safe_dataset_stats(card):
    """The public part of fsp_to_coco.py's dataset_card.json: counts and fingerprints, no local paths or capture names."""
    alias = lambda d: {CAM_ALIAS.get(k, k): v for k, v in (d or {}).items()}
    keep = {k: card.get(k) for k in ("schema", "label", "made", "classes", "filters", "split_rule", "images", "boxes", "manifest_sha256", "camera_profiles_sha256") if card.get(k) is not None}
    keep["by_profile"] = {s: alias(v) for s, v in (card.get("by_profile") or {}).items()}
    keep["by_height_bin"] = card.get("by_height_bin") or {}
    keep["source"] = "mixed" if card.get("source") == "mixed" else "synthetic"
    return keep


# folder slug -> (run name, model id, dataset id) as web/get/gym.sh names them, for folders whose config.json predates those fields
RECIPES = [("det-b-cams", ("det-B cams 640", "hj/patrol-det-b-cams", "fsp/patrol-synth-cams-v1")), ("det-b-synth-long", ("det-B synth long", "hj/patrol-det-b-long", "fsp/patrol-synth-v1")),
           ("det-b-synth-pre-train", ("det-B synth pre-train", "hj/patrol-det-b", "fsp/patrol-synth-v1")), ("quick-run", ("quick run", "hj/patrol-det-quick", "fsp/patrol-synth-v1"))]


def find_run_id(run_dir_name):
    for base in (os.path.expanduser("~/fsp-runs"), os.path.expanduser("~/fsp-gym-src/gym/runs")):
        x = load(os.path.join(base, run_dir_name, "summary.json"))
        if x and x.get("run_id"):
            return x["run_id"]
    return None


def _stamp():
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def supersede(hub, run_id, new_ev, role, for_run=None, tag="s2", dry=False):
    """Post `new_ev` under evals/<run>/<sha12>-<tag>.json and mark the older eval of the same run, test set and role as
    superseded (its blob is rewritten with superseded_by, nothing is deleted). Old first, new last, so the new one is the
    newest. Returns [(old key, old map50)]. Safe to repeat: an eval that is already superseded is left alone."""
    sha12 = (new_ev.get("test_set_sha256") or "nosha")[:12]
    new_key = f"evals/{run_id}/{sha12}-{tag}.json"
    olds = []
    for x in ([] if dry else hub.evals(run_id)):
        e = x.get("eval") or {}
        if x["key"] == new_key or (e.get("test_set_sha256") or "")[:12] != sha12 or e.get("superseded_by") or e.get("role") != role:
            continue
        if role == "baseline" and e.get("for_run") != for_run:
            continue
        olds.append(x)
    new_ev = dict(new_ev)
    # the superseded eval's own scorer version, as recorded (None = it predates the shared scorer; never "v1").
    new_ev["supersedes"] = [{"key": x["key"], "map50": (x["eval"] or {}).get("map50"), "scorer_version": ((x["eval"] or {}).get("scorer") or {}).get("version")} for x in olds]
    for x in olds:
        e = dict(x["eval"]); e.pop("checkpoint_path", None); e.pop("data", None)
        e["superseded_by"] = {"key": new_key, "map50": new_ev.get("map50"), "scorer_version": (new_ev.get("scorer") or {}).get("version"), "at": _stamp(),
                              "reason": "re-scored with the shared scorer (gym/detscore.py): same input size and matching rules as the model comparison"}
        if dry:
            print(f"[dry] mark {x['key']} superseded")
        else:
            hub.blob(x["key"], json.dumps(e, separators=(",", ":")).encode(), "application/json")
    hub.post_eval(run_id, new_ev, role=role, for_run=for_run, tag=tag)
    return [(x["key"], (x["eval"] or {}).get("map50"), ((x["eval"] or {}).get("scorer") or {}).get("version")) for x in olds]


def rescore_post(hub, run_dir, run_id, model_id, parent_run, parent_dir, have, LBL, dry):
    """Post the output of gym/rescore_run.sh: the run's corrected final score and its parent's corrected baseline."""
    import eval_detector, provenance
    from detscore import SCORER_VERSION   # a re-score only counts when it was made by the current shared scorer
    final = load(os.path.join(run_dir, "fixed-eval", "eval.json"))
    if not final:
        sys.exit(f"[post] {run_dir}/fixed-eval/eval.json not found: run gym/rescore_run.sh first")
    if (final.get("scorer") or {}).get("version") != SCORER_VERSION:
        sys.exit(f"[post] that eval.json was not made by the shared scorer v{SCORER_VERSION} (no scorer version, or an older one): re-run gym/rescore_run.sh")
    final["model_id"] = model_id; final.setdefault("label", LBL)
    att = provenance.public_attestation(os.path.join(run_dir, "fixed-eval"), "eval")
    if att:
        final["attestation"] = att
    changes = []
    old = supersede(hub, run_id, final, "final", dry=dry)
    changes.append((f"run {run_id} final", old[0][1] if old else None, final.get("map50")))
    heads = {"test_map50": final.get("map50"), "test_set_sha256": final.get("test_set_sha256"), "scorer_version": (final.get("scorer") or {}).get("version")}
    if old and old[0][1] is not None:
        heads["test_map50_superseded"] = {"value": old[0][1], "scorer_version": old[0][2], "note": "replaced by the re-score; both are kept on the run page"}
    for p in sorted(glob.glob(os.path.join(run_dir, "fixed-baseline-*", "eval.json"))):
        ev = load(p); pname = os.path.basename(os.path.dirname(p))[len("fixed-baseline-"):]
        if not ev:
            continue
        pid = find_run_id(pname) or (parent_run if parent_dir and os.path.basename(parent_dir) == pname else None)
        ev["model_id"] = None
        att = provenance.public_attestation(os.path.dirname(p), "eval")
        if att:
            ev["attestation"] = att
        o = supersede(hub, pid or run_id, ev, "baseline", for_run=run_id, tag="s2" if pid else "baseline-s2", dry=dry)
        changes.append((f"parent {pid or pname} as baseline", o[0][1] if o else None, ev.get("map50")))
        heads["baseline_map50"] = ev.get("map50"); heads["baseline_run"] = pid
        if final.get("map50") is not None and ev.get("map50") is not None and final.get("test_set_sha256") == ev.get("test_set_sha256"):
            heads["delta_vs_parent_map50"] = round(final["map50"] - ev["map50"], 4)
    try:   # the model card shows the corrected headline; the old value stays in card.eval.previous
        card = (hub.get("model", model_id) or {}).get("card") or {}
    except Exception:
        card = {}
    if card.get("eval", {}).get("run_id") == run_id or not card.get("eval"):
        prev = card.get("eval") or {}
        card["eval"] = dict(eval_detector.card_eval(final, run_id), previous={"map50": prev.get("map50"), "scorer_version": prev.get("scorer_version"), "superseded": True} if prev.get("map50") is not None else None)
        sv = (final.get("scorer") or {}).get("version") or (card.get("eval") or {}).get("scorer_version") or "?"
        hub.publish("model", model_id, model_id.split("/")[-1], card, summary=f"Patrol detector · mAP50 {final.get('map50', 0):.2f} on held-out synthetic frames (SIM, scorer v{sv})")
    summ = dict((have or {}).get("summary") or {})
    summ.update({k: v for k, v in heads.items() if v is not None})
    hub.ingest({"kind": "run_end", "run_id": run_id, "status": (have or {}).get("status") or "done", "summary": summ, **({"ended": have["ended"]} if (have or {}).get("ended") else {})})
    for what, o, n in changes:
        print(f"[post] {what}: mAP50 {o if o is not None else 'n/a'} -> {n}   (old kept, marked superseded)" if o is not None else f"[post] {what}: mAP50 {n} (nothing older to supersede)")
    print(f"[post] done: {os.environ.get('HJ_URL', '').rstrip('/')}/hub/#/run/{run_id}")


def field_fa_public(res):
    """The numbers of a field_fa.json, without per-alert records, crops, clip or file names. FIELD: posted private only."""
    keep = ("schema", "label", "source", "tag", "made", "manifest_sha256", "test_set_sha256", "frames", "hours", "absent", "alert_rule", "notes")
    out = {k: res.get(k) for k in keep}
    out["clips"] = len(res.get("clips") or {})
    out["models"] = [{k: m.get(k) for k in ("name", "file_sha256", "backend", "class_offset", "conf_default", "deployed_conf", "classes", "latency_ms_median", "latency_label")}
                     for m in res.get("models", [])]
    return out


def post_field_fa(a):
    import provenance
    d = os.path.abspath(os.path.expanduser(a.run_dir))
    res = load(os.path.join(d, "field_fa.json"))
    if not res or str(res.get("label")).upper() != "FIELD":
        sys.exit(f"[post] no FIELD field_fa.json in {d}")
    ev = field_fa_public(res)
    ev["attestation"] = provenance.public_attestation(d, "field-fa")
    heads = {m["name"]: {c: {"alerts_per_hour": r["alerts_per_hour"], "ci95": r["alerts_per_hour_ci95"], "false_alarm": r["absent_in_footage"]}
                         for c, r in m["classes"].items()} for m in ev["models"]}
    name = a.name or "field false alarms " + os.path.basename(d)
    if a.dry_run:
        print(json.dumps({"name": name, "eval": ev}, indent=1)[:4000]); return
    from hj import Hub
    hub = Hub(source="FIELD")
    run = hub.start_run(name, kind="eval", source="FIELD", track=False, config={"label": "FIELD", "source": "field", "tag": res["tag"], "frames": res["frames"],
                        "hours": res["hours"], "test_set_sha256": res["test_set_sha256"], "absent": res["absent"], "models": list(heads)})
    hub.post_eval(run.id, ev, role="field-fa")
    run.finish("done", {"label": "FIELD", "source": "field", "tag": res["tag"], "hours": res["hours"], "frames": res["frames"], "test_set_sha256": res["test_set_sha256"],
                        "false_alarms_per_hour": heads, "attestation": ev["attestation"]})
    print(f"[post] FIELD false alarms posted as private run {run.id} ({res['tag']}); no frames or crops left this machine")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("run_dir")
    ap.add_argument("--name", default=os.environ.get("NAME"), help="run name (default: config.json, $NAME, else the folder name)")
    ap.add_argument("--model-id", default=os.environ.get("MODEL_ID"))
    ap.add_argument("--dataset-id", default=os.environ.get("DATASET_ID"))
    ap.add_argument("--node", default=os.environ.get("HJ_NODE") or socket.gethostname())
    ap.add_argument("--private", action="store_true", help="new run visible to members only (default public, as quickstart.sh does)")
    ap.add_argument("--republish", action="store_true", help="post suite results and the model card even if the run already had a hub id")
    ap.add_argument("--rescore", action="store_true", help="post the corrected scores from <run>/fixed-eval and <run>/fixed-baseline-*/ (made by gym/rescore_run.sh): "
                    "the old score is kept and marked superseded, never silently overwritten")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--field-fa", action="store_true", help="run_dir is a gym/field_fa.py output: post its numbers as one private FIELD run "
                    "tagged 'unlabelled, false alarms only', keyed by the frames' manifest sha256 (no crops, no file names)")
    a = ap.parse_args()
    if a.field_fa:
        return post_field_fa(a)
    run_dir = os.path.abspath(os.path.expanduser(a.run_dir))
    cfg = load(os.path.join(run_dir, "config.json"), {})
    if not cfg:
        sys.exit(f"[post] no config.json in {run_dir}: not a train_detector.py run folder")
    summ_path = os.path.join(run_dir, "summary.json")
    summ = load(summ_path)
    base = os.path.basename(run_dir)
    slug = base.split("-", 2)[-1] if base[:8].isdigit() else base
    guess = next((v for k, v in RECIPES if k in slug), (slug, "hj/patrol-det", "fsp/patrol-synth-v1"))
    name = a.name or cfg.get("name") or guess[0]
    model_id = a.model_id or cfg.get("model_id") or guess[1]
    dataset_id = a.dataset_id or cfg.get("dataset_id") or guess[2]
    run_id = (summ or {}).get("run_id") or cfg.get("run_id") or "run-" + hashlib.sha1(("fsp-run:" + base).encode()).hexdigest()[:8]
    t_start = (summ or {}).get("started_unix") or os.path.getmtime(os.path.join(run_dir, "config.json"))
    parent_dir = os.path.dirname(cfg["init"]) if cfg.get("init") and cfg["init"] != "coco" else None
    parent_run = cfg.get("parent_run") or (load(os.path.join(parent_dir, "summary.json"), {}) or {}).get("run_id") if parent_dir else cfg.get("parent_run")
    eps = epochs_from(run_dir)
    import field, provenance
    data = cfg.get("data") or (os.path.dirname(cfg["dataset_card"]) if cfg.get("dataset_card") else None)
    dc_path = cfg.get("dataset_card") or (os.path.join(data, "dataset_card.json") if data else None)
    dc0 = load(dc_path) if dc_path else None
    if (dc0 or {}).get("merge_provenance", {}).get("privacy_inherited") or cfg.get("confidential") or field.confidential(run_dir) or (data and field.confidential(data)):
        sys.exit("[post] confidential inputs: general backfill would update shared catalog entries; keep this run local")
    LBL = "FIELD" if (str(cfg.get("label", "")).upper() == "FIELD" or cfg.get("source") == "field" or field.is_field_card(dc0)) else "SIM"
    if LBL == "FIELD":
        a.private = True
        print("[post] FIELD run: posted private, metrics only (no frames, no public dataset or model card)")
    print(f"[post] {base}: run {run_id} · {name} · {model_id} · {len(eps)} epochs · parent {parent_run or '-'} · {'finished' if summ else 'still training'}")

    if a.dry_run:
        class Dry:
            def __getattr__(self, k):
                return lambda *x, **kw: print(f"[dry] {k}", *[str(v)[:140] for v in x], *[f"{kk}={str(vv)[:80]}" for kk, vv in kw.items()]) or None
        hub = Dry()
        hub.run = lambda rid: None
        hub.get = lambda t, i: None
    else:
        from hj import Hub
        if not (os.environ.get("HJ_URL") and os.environ.get("HJ_RUNNER_TOKEN")):
            sys.exit("[post] set HJ_URL and HJ_RUNNER_TOKEN first")
        hub = Hub(source=LBL)

    have = hub.run(run_id)
    if a.rescore:
        if have is None and not a.dry_run:
            sys.exit(f"[post] the hub does not have run {run_id}: post it first (without --rescore)")
        return rescore_post(hub, run_dir, run_id, model_id, parent_run, parent_dir, have, LBL, a.dry_run)
    created = have is None
    if created:
        rcfg = {k: cfg.get(k) for k in ("size", "resolution", "max_minutes", "epochs", "batch", "grad_accum", "lr", "params_m", "images") if cfg.get(k) is not None}
        rcfg.update({"init": os.path.basename(cfg["init"]) if cfg.get("init") and cfg["init"] != "coco" else "coco", "family": "RF-DETR", "parent_run": parent_run, "backfilled": True,
                     "source": "field" if LBL == "FIELD" else "synthetic", "label": LBL})
        hub.start_run(name, kind="train", run_id=run_id, node=a.node, visibility="private" if a.private else "public", model_id=model_id, dataset_id=dataset_id,
                      config=rcfg, started=iso(t_start), track=False, **({"parent_id": parent_run} if parent_run else {}))
        print(f"[post] created run {run_id} (started {iso(t_start)})")
    have_steps = {p[0] for v in ((have or {}).get("series") or {}).values() for p in v}
    sent = 0
    for ep in sorted(eps):
        if ep in have_steps:
            continue
        d = dict(eps[ep]); t = d.pop("t", None)
        if t is None and d.get("time/epoch_min") is not None:
            t = t_start + d["time/epoch_min"] * 60 * (ep + 1)   # the average so far times epochs done: when this epoch ended
        key = ("val/map50", "val/map", "train/loss", "time/epoch_min", "time/elapsed_min")
        vals = dict(([(k, d[k]) for k in key if k in d] + [(k, v) for k, v in d.items() if k not in key])[:60])
        vals = {k: float(v) for k, v in vals.items() if isinstance(v, (int, float))}
        hub.ingest({"kind": "metrics", "run_id": run_id, "step": int(ep), "values": vals, "t": t})
        sent += 1
    print(f"[post] {sent} epochs sent ({len(have_steps)} were already there)")

    # scores: this run's final eval, the parent's baseline on the same split, any re-scores
    import eval_detector
    final = load(os.path.join(run_dir, "eval.json"))
    heads = {}
    if final:
        final["model_id"] = model_id
        final.setdefault("label", LBL)
        att = provenance.public_attestation(run_dir, "eval")
        if att:
            final["attestation"] = att
        if created or a.republish:
            eval_detector.publish_hub(hub, final, model_id, run_id, recipe=os.environ.get("RECIPE"))
        else:
            hub.post_eval(run_id, final, role="final")
        heads["test_map50"] = final.get("map50"); heads["test_set_sha256"] = final.get("test_set_sha256")
        print(f"[post] final eval: mAP50 {final.get('map50')} on {final.get('images')} test images ({LBL})")
    for p in sorted(glob.glob(os.path.join(run_dir, "*", "eval.json"))):
        sub = os.path.basename(os.path.dirname(p)); ev = load(p)
        # Older full runs stored their public-photo eval here with an erroneous SIM
        # label. Only the matched benchmark publishes these measurements, never the
        # generic rescore path (which also includes per-image evidence).
        if not ev or sub.startswith(("fixed-", "real-coco-val")) or ev.get("label") == "REAL-PUBLIC" or (LBL != "FIELD" and field.is_field_card(ev)) or field.confidential(os.path.dirname(p)):
            continue
        att = provenance.public_attestation(os.path.dirname(p), "eval")
        if att:
            ev["attestation"] = att
        if sub.startswith("baseline-"):
            pname = sub[len("baseline-"):]
            pid = find_run_id(pname) or (parent_run if parent_dir and os.path.basename(parent_dir) == pname else None)
            ev["model_id"] = None
            if pid and LBL != "FIELD":
                hub.post_eval(pid, ev, role="baseline", for_run=run_id)
            else:
                hub.post_eval(run_id, ev, role="baseline", for_run=run_id, tag="baseline")
            heads["baseline_map50"] = ev.get("map50"); heads["baseline_run"] = pid
            if final and final.get("map50") is not None and ev.get("map50") is not None and final.get("test_set_sha256") == ev.get("test_set_sha256"):
                heads["delta_vs_parent_map50"] = round(final["map50"] - ev["map50"], 4)
            print(f"[post] baseline {pname}: mAP50 {ev.get('map50')} on the same split ({LBL}) -> run {pid or run_id}")
        else:
            ev["model_id"] = model_id
            hub.post_eval(run_id, ev, role="rescore", tag=None if not final or ev.get("test_set_sha256") != final.get("test_set_sha256") else sub[:40])
            print(f"[post] re-score {sub}: mAP50 {ev.get('map50')} ({LBL})")

    # dataset card: split counts by camera profile and height bin
    dc = dc0
    if LBL == "FIELD" or field.is_field_card(dc):
        dc = None   # a FIELD dataset card stays on this machine
    if dc:
        item = hub.get("dataset", dataset_id) or {}
        card = dict(item.get("card") or {"source": "synthetic", "classes": dc.get("classes")})
        card["splits"] = safe_dataset_stats(dc)
        mixed = dc.get("source") == "mixed"
        card["source"] = card["splits"]["source"]
        hub.publish("dataset", dataset_id, item.get("name") or dataset_id.split("/")[-1], card, summary="Mixed-source training corpus; evaluation sources are reported separately." if mixed else item.get("summary") or "Synthetic (SIM) patrol frames with exact labels.",
                    visibility=item.get("visibility") or "public")
        print(f"[post] dataset card {dataset_id}: split counts {dc.get('images')}")

    # summary and status
    if eps:
        heads["epochs_done"] = len(eps)
        scored = {ep: d["val/map50"] for ep, d in eps.items() if isinstance(d.get("val/map50"), (int, float))}
        if scored:
            best_ep = max(scored, key=scored.get)
            heads.update(best_epoch=best_ep, best_val_map50=round(scored[best_ep], 4), best_map50=round(scored[best_ep], 4))
        mp = [d["val/map"] for d in eps.values() if isinstance(d.get("val/map"), (int, float))]
        if mp:
            heads["best_val_map"] = round(max(mp), 4)
    heads = {k: v for k, v in heads.items() if v is not None}
    if summ:
        body = {**{k: v for k, v in summ.items() if k not in ("run_id",) and v is not None}, **heads}
        if LBL == "SIM" and dc:   # what data this number came from: dataset version, simulator build, sites and seeds, camera profiles
            try:
                import datacard; body["data_card"] = datacard.detector_card(dc, dataset_id, final)
            except Exception as e:
                print(f"[post] data card skipped: {e}")
        exp = load(os.path.join(run_dir, "export", "export.json"))
        if exp:   # DGX latency of the exported network: numbers only, labelled DGX (not the robot computer)
            body["edge"] = {"label": "DGX", "latency_label": exp.get("latency_label"), "checkpoint_sha256": exp.get("checkpoint_sha256"),
                            "by_input": {r: {k: {x: v.get(x) for x in ("p50_ms", "p95_ms", "fps", "providers", "built_with", "skipped", "error", "latency_error", "note") if v.get(x) is not None}
                                             for k, v in row.items() if isinstance(v, dict)} for r, row in (exp.get("by_input") or {}).items()},
                            "attestation": provenance.public_attestation(os.path.join(run_dir, "export"), "export"),
                            "parity": load(os.path.join(run_dir, "export", "parity.json"))}
        if not body.get("attestation"):
            att = provenance.public_attestation(run_dir, "train")
            if att:
                body["attestation"] = att
        if have and have.get("status") not in (None, "running"):
            st, ended = have["status"], have.get("ended")
        else:
            st, ended = ("done" if summ.get("ok", (summ.get("epochs_done") or len(eps)) > 0) else "failed"), iso(os.path.getmtime(summ_path))
        hub.ingest({"kind": "run_end", "run_id": run_id, "status": st, "summary": body, **({"ended": ended} if ended else {}), **({"parent_id": parent_run} if parent_run else {})})
        print(f"[post] run {run_id} {st}")
        if not a.dry_run and not summ.get("run_id"):
            summ["run_id"] = run_id   # so a later re-score or re-post finds the same hub run
            json.dump(summ, open(summ_path, "w"), indent=1)
    else:
        print("[post] no summary.json yet: the run is still training. Run this again when it ends to post the rest.")
    url = os.environ.get("HJ_URL", "").rstrip("/")
    print(f"[post] done: {url}/hub/#/run/{run_id}")


if __name__ == "__main__":
    main()
