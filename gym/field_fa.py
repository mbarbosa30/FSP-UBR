#!/usr/bin/env python3
"""FIELD false alarms without labels: how often does each detector fire on real footage, per hour, and how often does it
raise an alert an operator would see. Runs on the GPU machine only; frames, crops and boxes never leave it.

    python3 gym/field_fa.py --data ~/fsp-field/field-clip --model ours=~/fsp-runs/<run>:classmaps/ours-7.yaml \\
        --absent fence_damage,anomaly --out ~/fsp-field-fa/field-clip

--data      an ingest_robot.py output folder (all/_manifest.jsonl, all/*.jpg, dataset_card.json). Ingest the video with
            --fps 0 --min-motion 0 if you can: every frame kept means the per-hour rates are exact, not lower bounds.
--model     name=path:classmap, repeatable (same format as field_eval.sh MODELS). path: an RF-DETR run folder or .pth,
            an .onnx, or a TensorRT plan built on this machine.
--absent    classes a person who watched the footage says are NOT in it. Every detection of them is a false alarm, so
            these get false alarms per hour with an exact Poisson 95% interval. Other classes get detections per hour only:
            without labels nobody can say which of those are right.
--conf      operating threshold per model: the class map's deployed_conf per class, else this value (default 0.35, the
            threshold eval_detector.py reports recall at).
--k/--n     a persistence alert is k of n consecutive kept frames with a detection of that class (default 3 of 5).

Writes into --out (chmod 700): field_fa.json (FIELD, 'unlabelled, false alarms only', keyed by the frames' manifest
sha256), field_fa.md, review/<model>/<class>/alert-NNNN.jpg (face-blurred crops of each alert) and
review/<model>/contact_sheet.jpg, and fsp-manifest-field-fa.json (hashed, chained, signed when a key exists).
Post the numbers (never the crops) with:  python3 gym/post_run.py <out> --field-fa   (private FIELD run).
"""
import argparse, hashlib, json, os, sys, time
from collections import defaultdict

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import rates

SCHEMA = "fsp.field-fa/0.1"
TAG = "unlabelled, false alarms only"
CANON = ["person", "vehicle", "robot", "clutter", "animal", "anomaly", "fence_damage"]


def sha256_file(p):
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for b in iter(lambda: f.read(1 << 20), b""):
            h.update(b)
    return h.hexdigest()


# ------------------------------------------------------------------ footage: frames in order, and how long it covers
def load_footage(data):
    """-> (frames, clips, manifest_path, card). frames: [{file, path, clip, order, w, h}] sorted by clip then time.
    clips: {clip: {"frames", "seconds", "sample_fps", "source", "min_motion"}}."""
    data = os.path.abspath(os.path.expanduser(data))
    alld = os.path.join(data, "all") if os.path.isdir(os.path.join(data, "all")) else data
    man = os.path.join(alld, "_manifest.jsonl")
    if not os.path.exists(man):
        raise SystemExit(f"[field-fa] no {man}: run gym/ingest_robot.py on the footage first")
    card_p = next((p for p in (os.path.join(data, "dataset_card.json"), os.path.join(os.path.dirname(alld), "dataset_card.json")) if os.path.exists(p)), None)
    card = json.load(open(card_p)) if card_p else {}
    srcs = {s.get("clip"): s for s in (card.get("provenance") or {}).get("sources", [])}
    samp = (card.get("provenance") or {}).get("sampling") or {}
    rows = [json.loads(l) for l in open(man) if l.strip()]
    by_clip = defaultdict(list)
    for r in rows:
        by_clip[r.get("clip") or "clip"].append(r)
    frames, clips = [], {}
    for clip, rs in by_clip.items():
        rs.sort(key=lambda r: (r.get("t_ns") if r.get("t_ns") is not None else 0, r.get("frame_index") or 0, r["file"]))
        s = srcs.get(clip, {})
        fps_src = s.get("fps")
        idx = [r.get("frame_index") for r in rs if r.get("frame_index") is not None]
        ts = [r["t_ns"] for r in rs if r.get("t_ns") is not None]
        if s.get("kind") == "video" and fps_src and s.get("frames_seen"):
            sec, how = s["frames_seen"] / fps_src, "frames seen / video fps (dataset card)"
        elif fps_src and idx:
            sec, how = (max(idx) - min(idx) + 1) / fps_src, "frame index span / video fps"
        elif len(ts) > 1:
            span = (max(ts) - min(ts)) / 1e9
            sec, how = span + span / (len(ts) - 1), "log time span (first to last kept frame, plus one gap)"
        else:
            sec, how = None, "unknown: no fps or timestamps"
        clips[clip] = {"frames": len(rs), "seconds": round(sec, 2) if sec else None, "duration_from": how,
                       "sample_fps": round(len(rs) / sec, 3) if sec else None, "source_kind": s.get("kind"), "source_fps": fps_src}
        for i, r in enumerate(rs):
            frames.append({"file": r["file"], "path": os.path.join(alld, r["file"]), "clip": clip, "order": i,
                           "w": r.get("width"), "h": r.get("height"), "faces_blurred": bool(r.get("faces_blurred"))})
    return frames, clips, man, card, samp


# ------------------------------------------------------------------ the counting (pure: tested without a model)
def count(frames, dets, clips, classes, conf_of, absent, k=3, n=5):
    """frames as load_footage gives them; dets {file: [(canon class, box, score)]} (every kept prediction, low scores too);
    conf_of(class) -> operating threshold. -> (per-class block, alert list)."""
    hours = sum(c["seconds"] or 0 for c in clips.values()) / 3600.0
    out, alert_list = {}, []
    by_clip = defaultdict(list)
    for f in frames:
        by_clip[f["clip"]].append(f)
    for cls in classes:
        thr = conf_of(cls)
        boxes = frames_hit = 0
        ev = []
        for clip, fs in by_clip.items():
            fires = []
            for f in fs:
                hits = [d for d in dets.get(f["file"], []) if d[0] == cls and d[2] >= thr]
                boxes += len(hits); frames_hit += bool(hits); fires.append(bool(hits))
            for a, b in rates.alerts(fires, k, n):
                best = max(((d[2], -i, fs[i]["file"], d[1]) for i in range(a, b + 1) for d in dets.get(fs[i]["file"], []) if d[0] == cls and d[2] >= thr), default=None)
                ev.append({"class": cls, "clip": clip, "start": fs[a]["file"], "end": fs[b]["file"], "frames": b - a + 1,
                           "peak_score": round(best[0], 3) if best else None, "peak_file": best[2] if best else None, "peak_box": [round(v, 1) for v in best[3]] if best else None})
        r_box, r_frame, r_alert = rates.poisson_ci(boxes, hours), rates.poisson_ci(frames_hit, hours), rates.poisson_ci(len(ev), hours)
        row = {"threshold": thr, "detections": boxes, "frames_with_detection": frames_hit, "alerts": len(ev),
               "detections_per_hour": r_box[0], "frames_with_detection_per_hour": r_frame[0], "alerts_per_hour": r_alert[0],
               "alerts_per_hour_ci95": [r_alert[1], r_alert[2]], "absent_in_footage": cls in absent}
        if cls in absent:   # every one of these is a false alarm
            row["false_alarms"] = {"alerts": len(ev), "alerts_per_hour": r_alert[0], "alerts_per_hour_ci95": [r_alert[1], r_alert[2]],
                                   "frames": frames_hit, "frames_per_hour": r_frame[0], "frames_per_hour_ci95": [r_frame[1], r_frame[2]],
                                   "note": "frame-level interval assumes independent frames and is too narrow; the alert interval is the one to quote"}
        out[cls] = row
        alert_list += ev
    return out, alert_list, hours


# ------------------------------------------------------------------ review crops (local only)
def blur_regions(img, people_boxes):
    """Heads of person boxes (gym/blur_faces.py rule) plus OpenCV face detectors when OpenCV is installed."""
    import blur_faces
    anns = [{"category_id": 0, "bbox": [b[0], b[1], b[2] - b[0], b[3] - b[1]]} for b in people_boxes]
    regs = blur_faces.regions_from_people(anns, {0: "person"}, img.size[0], img.size[1])
    have_cv = False
    try:
        import cv2, numpy as np
        have_cv = True
        regs += blur_faces.regions_from_cascades(cv2.cvtColor(np.asarray(img), cv2.COLOR_RGB2GRAY), cv2)
    except Exception:
        pass
    return regs, have_cv


def blurred(img, regs):
    from PIL import ImageFilter
    out = img.copy()
    for x0, y0, x1, y1 in regs:
        x0, y0, x1, y1 = max(0, int(x0)), max(0, int(y0)), min(img.size[0], int(x1 + 1)), min(img.size[1], int(y1 + 1))
        if x1 - x0 < 2 or y1 - y0 < 2:
            continue
        box = (x0, y0, x1, y1)
        out.paste(out.crop(box).filter(ImageFilter.GaussianBlur(max(4, (max(x1 - x0, y1 - y0)) // 4))), box)
    return out


def write_review(out_dir, model_name, alerts_, frames_by_file, dets, max_per_class=60):
    from PIL import Image, ImageDraw
    root = os.path.join(out_dir, "review", model_name); os.makedirs(root, exist_ok=True)
    thumbs, n_cv = [], None
    seen = defaultdict(int)
    for i, a in enumerate(alerts_):
        if not a["peak_file"] or seen[a["class"]] >= max_per_class:
            continue
        seen[a["class"]] += 1
        f = frames_by_file[a["peak_file"]]
        img = Image.open(f["path"]).convert("RGB")
        people = [d[1] for d in dets.get(a["peak_file"], []) if d[0] == "person" and d[2] >= 0.2]
        regs, n_cv = blur_regions(img, people)
        img = blurred(img, regs)
        x0, y0, x1, y1 = a["peak_box"]; pw, ph = (x1 - x0) * 0.3 + 16, (y1 - y0) * 0.3 + 16
        crop = img.crop((max(0, int(x0 - pw)), max(0, int(y0 - ph)), min(img.size[0], int(x1 + pw)), min(img.size[1], int(y1 + ph))))
        d = os.path.join(root, a["class"]); os.makedirs(d, exist_ok=True)
        fn = os.path.join(d, f"alert-{i:04d}.jpg"); crop.save(fn, quality=88)
        a["crop"] = os.path.relpath(fn, out_dir)
        t = crop.copy(); t.thumbnail((160, 160)); thumbs.append((t, f"{a['class']} {a['peak_score']}"))
    if thumbs:
        cols = 8; rows_ = (len(thumbs) + cols - 1) // cols
        sheet = Image.new("RGB", (cols * 168, rows_ * 186), (20, 20, 20)); dr = ImageDraw.Draw(sheet)
        for j, (t, lab) in enumerate(thumbs):
            x, y = (j % cols) * 168 + 4, (j // cols) * 186 + 4
            sheet.paste(t, (x, y)); dr.text((x, y + 164), lab[:26], fill=(230, 230, 230))
        sheet.save(os.path.join(root, "contact_sheet.jpg"), quality=85)
    return len(thumbs), n_cv


# ------------------------------------------------------------------ models
def load_models(specs, probe, ap_conf=0.05):
    import compare
    models = []
    for sp in specs:
        cm = compare.load_classmap(sp["classmap"], CANON)
        sp["_classes"] = cm["model_classes"]; sp["_probe"] = probe
        sp["_canon_to_model"] = {}
        for i, c in enumerate(cm["model_classes"]):
            if cm["map"].get(c) is not None:
                sp["_canon_to_model"].setdefault(cm["map"][c], i)
        sp.setdefault("arch", cm.get("arch", "rfdetr"))
        if sp["path"] == "dummy":
            sp["backend"] = "dummy"
        sp["_offset"] = 0
        models.append((compare.DetModel(sp["name"], sp, ap_conf), cm))
    return models


def class_offset(model, cm, calib):
    """RF-DETR heads may keep the dataset ids or shift them by one. There are no labels here, so the shift is chosen by
    agreement on a labelled SIM split (--calib), the same rule eval_detector.py uses. None when no split is given."""
    off = cm.get("class_offset", 0)
    if off != "auto":
        return int(off), "class map"
    if not calib or model.backend == "dummy":
        return 0, "default 0 (no --calib split given: pass the SIM test folder to check the class id shift)"
    import compare
    from PIL import Image
    from detscore import match
    recs, _canon, _ = compare.load_split(os.path.dirname(calib.rstrip("/")), os.path.basename(calib.rstrip("/")))
    raw = [(r, model.predict(r, Image.open(r["path"]).convert("RGB"))[0]) for r in recs[:60]]
    def agree(o):
        return sum(ok for r, p in raw for _, _, ok, _ in match([(c, b) for c, b, h in r["gts"] if h >= 12],
                   compare.to_canon([(c - o, b, s) for c, b, s in p if s >= 0.35], cm["map"], cm["model_classes"]), 0.5))
    best = max((0, 1, -1), key=agree)
    return best, f"agreement on {len(raw)} SIM frames of {calib}"


def markdown(res):
    L = [f"# FIELD false alarms ({TAG})", "",
         f"{res['frames']} frames, {res['hours']:.3f} h of footage in {len(res['clips'])} clip(s). Manifest sha256 `{res['manifest_sha256'][:16]}`. "
         f"Absent classes (reviewer): {', '.join(res['absent']) or 'none'}. Alerts: {res['alert_rule']['k']} of {res['alert_rule']['n']} consecutive kept frames.", ""]
    for m in res["models"]:
        L += [f"## {m['name']} ({m['file']}, offset {m['class_offset']})", "", "| class | thr | detections/h | alerts | alerts/h (95% CI) | false alarm? |", "|---|---|---|---|---|---|"]
        for c, r in m["classes"].items():
            ci = r["alerts_per_hour_ci95"]
            L.append(f"| {c} | {r['threshold']} | {r['detections_per_hour']} | {r['alerts']} | {r['alerts_per_hour']} ({ci[0]} to {ci[1]}) | {'yes, all of them' if r['absent_in_footage'] else 'unknown (no labels)'} |")
        L.append("")
    L += ["## Notes", ""] + [f"- {x}" for x in res["notes"]]
    return "\n".join(L) + "\n"


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--data", required=True); ap.add_argument("--model", action="append", required=True)
    ap.add_argument("--absent", default="", help="comma list of classes not in the footage (reviewer's call)")
    ap.add_argument("--conf", type=float, default=0.35); ap.add_argument("--k", type=int, default=3); ap.add_argument("--n", type=int, default=5)
    ap.add_argument("--out", default=None); ap.add_argument("--calib", default=os.environ.get("CALIB"), help="labelled SIM split folder to check the class id shift")
    ap.add_argument("--limit", type=int, default=0); ap.add_argument("--max-crops", type=int, default=60)
    a = ap.parse_args()
    os.environ["FSP_SOURCE"] = "FIELD"
    absent = [c.strip() for c in a.absent.split(",") if c.strip()]
    bad = [c for c in absent if c not in CANON]
    if bad:
        raise SystemExit(f"[field-fa] --absent {bad}: not one of {CANON}")
    frames, clips, man, card, samp = load_footage(a.data)
    if a.limit:
        frames = frames[: a.limit]
        keep = {f["clip"] for f in frames}
        for c in list(clips):
            if c not in keep:
                clips.pop(c)
            else:
                nk = sum(1 for f in frames if f["clip"] == c)
                if clips[c]["seconds"] and nk < clips[c]["frames"]:
                    clips[c]["seconds"] = round(clips[c]["seconds"] * nk / clips[c]["frames"], 2); clips[c]["frames"] = nk
    if not frames:
        raise SystemExit("[field-fa] no frames")
    out = os.path.abspath(os.path.expanduser(a.out or os.path.join("~/fsp-field-fa", time.strftime("%Y%m%d-%H%M") + "-" + os.path.basename(os.path.abspath(a.data)))))
    os.makedirs(out, exist_ok=True)
    try:
        os.chmod(out, 0o700)
    except OSError:
        pass
    specs = []
    for m in a.model:
        name, rest = m.split("=", 1); path, _, cmap = rest.partition(":")
        specs.append({"name": name, "path": os.path.expanduser(path), "classmap": cmap if os.path.isabs(cmap) else os.path.join(HERE, cmap) if cmap else os.path.join(HERE, "classmaps/ours-7.yaml")})
    from PIL import Image
    import compare
    models = load_models(specs, frames[0]["path"])
    notes = ["FIELD: real footage, scored on this machine. No labels: only classes marked absent give false-alarm numbers; the rest are detection rates.",
             "Hours come from the video frame count and fps (or the log time span), not from the number of kept frames."]
    if (samp or {}).get("min_motion"):
        notes.append(f"ingest dropped still frames (min_motion {samp['min_motion']}): per-hour detection rates are lower bounds and alert windows span uneven time. Re-ingest with --min-motion 0 for exact rates.")
    sfps = sorted({c["sample_fps"] for c in clips.values() if c["sample_fps"]})
    if sfps:
        notes.append(f"kept frames per second of footage: {sfps}. An alert window of {a.n} frames spans about {a.n / sfps[0]:.1f} s at the lowest rate.")
    if any(c["seconds"] is None for c in clips.values()):
        notes.append("some clips have no duration (no fps or timestamps): they count in frames but not in hours.")
    res_models, any_cv = [], False
    by_file = {f["file"]: f for f in frames}
    for model, cm in models:
        off, off_src = class_offset(model, cm, a.calib)
        dep = cm.get("deployed_conf") or {}
        conf_of = lambda c, dep=dep: float(dep.get(c, a.conf))
        dets, lat = {}, []
        for i, f in enumerate(frames):
            pil = Image.open(f["path"]).convert("RGB")
            raw, ms = model.predict({"gts": [], "file": f["file"], "w": pil.size[0], "h": pil.size[1]}, pil)
            lat.append(ms)
            dets[f["file"]] = compare.to_canon([(c - off, b, s) for c, b, s in raw], cm["map"], cm["model_classes"])
            if i % 500 == 0:
                print(f"[field-fa] {model.name}: {i}/{len(frames)} frames")
        covered = [c for c in CANON if c in set(v for v in cm["map"].values() if v)]
        classes, alerts_, hours = count(frames, dets, clips, covered, conf_of, set(absent), a.k, a.n)
        n_crops, have_cv = write_review(out, model.name, alerts_, by_file, dets, a.max_crops)
        any_cv = any_cv or bool(have_cv)
        fsha = sha256_file(model.path) if os.path.isfile(model.path) else None
        res_models.append({"name": model.name, "file": os.path.basename(model.path), "file_sha256": fsha, "backend": model.backend,
                           "class_offset": off, "class_offset_from": off_src, "conf_default": a.conf, "deployed_conf": dep or None,
                           "classes": classes, "alerts": alerts_, "review_crops": n_crops,
                           "latency_ms_median": round(sorted(lat)[len(lat) // 2], 2) if lat else None, "latency_label": "DGX GPU (this machine), not the robot computer"})
        fa = {c: r["false_alarms"]["alerts_per_hour"] for c, r in classes.items() if "false_alarms" in r}
        print(f"[field-fa] {model.name}: {hours:.3f} h · false alarm alerts per hour {fa} · {n_crops} review crops (FIELD)")
    if not any_cv:
        notes.append("OpenCV is not installed here: review crops blur the heads of detected people only, no face detector. pip install opencv-python-headless for both.")
    notes.append("review/ holds face-blurred crops for a person to confirm. They stay on this machine: never upload them.")
    res = {"schema": SCHEMA, "label": "FIELD", "source": "field", "tag": TAG, "made": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
           "manifest_sha256": sha256_file(man), "test_set_sha256": sha256_file(man), "card_manifest_sha256": (card.get("provenance") or {}).get("manifest_sha256"),
           "dataset": card.get("name"), "frames": len(frames), "hours": round(hours, 4), "clips": clips, "absent": absent,
           "alert_rule": {"k": a.k, "n": a.n, "unit": "consecutive kept frames"}, "permission": card.get("permission"),
           "models": res_models, "notes": notes}
    jp = os.path.join(out, "field_fa.json"); json.dump(res, open(jp, "w"), indent=1)
    mp = os.path.join(out, "field_fa.md"); open(mp, "w").write(markdown(res))
    import provenance
    att = provenance.attest(out, "field-fa", [jp, mp], [man], label="FIELD")
    print(f"[field-fa] wrote {jp} (FIELD, {TAG}); manifest {att['manifest_sha256'][:16]}" + (f", signed by key {att['key_id']}" if att["signed"] else ", unsigned (python3 gym/sign.py keygen)"))
    print(f"[field-fa] look at {out}/review/*/contact_sheet.jpg before trusting any number. Keep {out} on this machine.")


if __name__ == "__main__":
    main()
