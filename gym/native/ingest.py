"""The ingest: inventory, parse, timeline, clips, labelling set, card. Read-only on the input, writes only under out_dir."""
from __future__ import annotations

import json
import logging
import os
import sys
import time
from collections import Counter, defaultdict

from . import SCHEMA, __version__, card, clips, inventory, labelset, media, parsers
from .series import Series
from .classes import CLASSES
from .common import KeyLog, ReadStats, atomic_write, human_bytes, iso_utc, log, write_json
from .timeline import ClockMap, StreamStats, boot_order, build as build_timeline

RING_SAMPLE_HZ = 1.0


def _inside(child, parent):
    child, parent = os.path.realpath(child), os.path.realpath(parent)
    return child == parent or child.startswith(parent + os.sep)


def run(input_dir, out_dir, **opt):
    o = dict(clips.DEFAULTS)
    o.update({k: v for k, v in opt.items() if v is not None and k in clips.DEFAULTS})
    do_clips, do_frames = not opt.get("no_clips"), not opt.get("no_frames")
    ring_tl = opt.get("ring_timeline", "sampled")
    keep_audio = bool(opt.get("keep_audio"))
    if not os.path.isdir(input_dir):
        raise SystemExit(f"input folder not found: {input_dir}")
    if _inside(out_dir, input_dir):
        raise SystemExit("refusing to write the output inside the input folder: the raw export stays untouched")
    os.makedirs(out_dir, exist_ok=True)
    fh = logging.FileHandler(os.path.join(out_dir, "ingest.log"))
    fh.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s"))
    log.addHandler(fh)
    log.setLevel(logging.INFO)
    try:
        return _run(input_dir, out_dir, o, do_clips, do_frames, ring_tl, keep_audio, opt)
    finally:
        log.removeHandler(fh)
        fh.close()


def _run(input_dir, out_dir, o, do_clips, do_frames, ring_tl, keep_audio, opt):
    t0 = time.time()
    date = os.path.basename(os.path.normpath(input_dir))
    files = inventory.scan(input_dir, os.path.join(out_dir, ".hash-cache.json"), no_hash=bool(opt.get("no_hash")))
    keylog = KeyLog()
    clock, sstats = ClockMap(), StreamStats()
    boots_seen = []
    entries, file_info = [], []
    dets, alerts, incidents, videos = [], [], [], []
    ring_first = {}
    anomalies = []
    model_hashes, det_extra = Counter(), {"lines": 0, "ts_null": 0, "frame_t_minus_mono": [], "box_problems": Counter(),
                                          "classes": Counter(), "frame_sizes": Counter(), "self_masked_dropped_total": 0, "no_box_container": 0,
                                          "dup_boot_mono": 0}
    seen_dets = set()
    sha_files = defaultdict(list)
    synthetic = False

    def see_boot(b):
        if b is not None and b not in boots_seen:
            boots_seen.append(b)

    def add_entry(e):
        entries.append(e)

    last_ring_sample = {}
    series = Series()
    for f in files:
        kind, rel = f["kind"], f["path"]
        fi = {"path": rel, "kind": kind, "bytes": f["bytes"], "sha256": f["sha256"], "flags": f["flags"]}
        if f["sha256"]:
            sha_files[f["sha256"]].append(rel)
        file_info.append(fi)
        if os.path.basename(rel) in ("SYNTHETIC.txt", "SYNTHETIC_FIXTURE.txt"):
            synthetic = True
        st = ReadStats()
        mono_lo = mono_hi = None
        boots_here = set()
        types = Counter()
        if kind in ("ring", "events", "status", "runs", "detections"):
            if kind == "ring":
                it = parsers.parse_ring(f["abs"], keylog, st)
            elif kind == "detections":
                it = parsers.parse_detections(f["abs"], keylog, st)
            else:
                it = parsers.parse_log(f["abs"], kind, keylog, st)
            sid = inventory.seg_id(os.path.basename(rel)) if kind == "ring" else None
            for r in it:
                b, m = r["boot_id"], r["mono_s"]
                see_boot(b)
                if b is not None:
                    boots_here.add(b)
                if m is not None:
                    mono_lo = m if mono_lo is None else min(mono_lo, m)
                    mono_hi = m if mono_hi is None else max(mono_hi, m)
                clock.add(b, m, r["wall"])
                stream = kind if kind != "ring" else "ring." + r["type"]
                if m is not None:
                    sstats.add(b, stream, m)
                if r.get("mono_key"):
                    types["mono_key=" + r["mono_key"]] += 1
                if kind == "ring":
                    types[r["type"]] += 1
                    series.add_ring(b, r["type"], m, r["rec"])
                    if sid and sid not in ring_first and m is not None and b is not None:
                        ring_first[sid] = (b, m)
                    if ring_tl != "none" and m is not None:
                        k = (b, r["type"])
                        bucket = int(m * RING_SAMPLE_HZ)
                        if ring_tl == "all" or last_ring_sample.get(k) != bucket:
                            last_ring_sample[k] = bucket
                            add_entry({"boot_id": b, "mono_s": m, "wall": r["wall"], "source": "ring", "file": rel, "line": r["line"], "label": r["type"]})
                    elif ring_tl != "none":
                        add_entry({"boot_id": b, "mono_s": None, "wall": r["wall"], "source": "ring", "file": rel, "line": r["line"], "label": r["type"]})
                elif kind == "detections":
                    det_extra["lines"] += 1
                    series.add_det(b, r)
                    r["file"] = rel
                    dets.append(r)
                    if r["wall"] is None:
                        det_extra["ts_null"] += 1
                    if r["frame_t"] is not None and m is not None:
                        det_extra["frame_t_minus_mono"].append(r["frame_t"] - m)
                    for k2, v2 in r["problems"].items():
                        det_extra["box_problems"][k2] += v2
                    for bx in r["boxes"]:
                        det_extra["classes"][bx["cls_name"] or "UNKNOWN"] += 1
                    if r["frame_size"]:
                        det_extra["frame_sizes"]["x".join(str(int(v)) for v in r["frame_size"])] += 1
                    if isinstance(r["self_masked_dropped"], (int, float)) and not isinstance(r["self_masked_dropped"], bool):
                        det_extra["self_masked_dropped_total"] += r["self_masked_dropped"]
                    if not r["has_box_container"]:
                        det_extra["no_box_container"] += 1
                    if r["model_sha256"]:
                        model_hashes[r["model_sha256"]] += 1
                    kk = (b, m)
                    if m is not None and kk in seen_dets:
                        det_extra["dup_boot_mono"] += 1
                    seen_dets.add(kk)
                    add_entry({"boot_id": b, "mono_s": m, "wall": r["wall"], "source": "detections", "file": rel, "line": r["line"],
                               "label": f"{len(r['boxes'])} boxes"})
                else:
                    if r["alert"]:
                        alerts.append({**r, "file": rel})
                    add_entry({"boot_id": b, "mono_s": m, "wall": r["wall"], "source": kind, "file": rel, "line": r["line"],
                               "label": r["label"] + (" [alert]" if r["alert"] else "") if r["label"] else ("[alert]" if r["alert"] else None)})
            fi["read"] = st.as_dict()
            fi["records"] = st.records
            fi["boots"] = sorted(boots_here)
            fi["first_mono_s"], fi["last_mono_s"] = mono_lo, mono_hi
            fi["record_kinds"] = dict(types)
            if st.truncated:
                anomalies.append(f"{rel}: gzip ended early ({st.error}); kept the records read before it")
            if st.bad_json:
                anomalies.append(f"{rel}: {st.bad_json} lines were not valid JSON and were skipped")
        elif kind == "bundle":
            b = parsers.parse_bundle(f["abs"], keylog)
            b["path"] = rel
            incidents.append(b)
            synthetic = synthetic or b["synthetic"]
            m = b["manifest"]
            if m:
                see_boot(m["boot_id"])
                if m["clock_set"] is True and m["trigger_epoch"] is not None and m["uptime_s_at_trigger"] is not None:
                    clock.add(m["boot_id"], m["uptime_s_at_trigger"], m["trigger_epoch"], "incident clock_set")
                elif m["clock_set"] is not True:
                    anomalies.append(f"{rel}: clock_set is {m['clock_set']}, so no wall time is taken from this incident")
                if m["uptime_s_at_trigger"] is not None:
                    add_entry({"boot_id": m["boot_id"], "mono_s": m["uptime_s_at_trigger"], "wall": None, "source": "incident", "file": rel,
                               "line": None, "label": f"incident trigger, {len(b['jpegs'])} jpegs"})
            for pr in b["problems"]:
                anomalies.append(f"{rel}: {pr}")
            for j in b["jpegs"]:
                if j.get("problem"):
                    anomalies.append(f"{rel}: {j['name']}: {j['problem']}")
            fi["incident"] = {"manifest": m, "jpegs": len(b["jpegs"]), "other_members": len(b["other_members"]), "problems": b["problems"]}
        elif kind == "video":
            vid = {"path": rel, "id": inventory.seg_id(os.path.basename(rel)), "sha256": f["sha256"], "probe": media.probe(f["abs"])}
            videos.append(vid)
            fi["probe"] = {k: v for k, v in (vid["probe"] or {}).items() if k != "tags"} or None
            fi["container_tags"] = sorted((vid["probe"] or {}).get("tags", {}))
        elif kind in ("other", "partial"):
            keylog.note("inventory", f"file of kind {kind}: ." + (os.path.basename(rel).rsplit(".", 1)[-1][:8] if "." in os.path.basename(rel) else "noext"))

    clock.finalize()
    for h, rels in sha_files.items():
        if len(rels) > 1:
            anomalies.append("same bytes in several files: " + ", ".join(rels[:4]))
    for fi in file_info:
        for fl in fi["flags"]:
            anomalies.append(f"{fi['path']}: {fl}")
    kinds = Counter(f["kind"] for f in files)
    if kinds["detections"] == 0:
        anomalies.append("no detections.jsonl found (W1-1 may not be enabled): baseline scoring needs it")
    if kinds["video"] == 0:
        anomalies.append("no blackbox video found")
    if kinds["video"] and kinds["ring"] and kinds["video"] != kinds["ring"]:
        anomalies.append(f"{kinds['video']} video segments but {kinds['ring']} ring segments")
    for b, v in clock.boots.items():
        if v["spread_s"] > 1.0:
            anomalies.append(f"boot {b}: wall minus mono varies by {v['spread_s']:.2f} s across samples (clock stepped or drifted)")
    for k, n in sstats.back.items():
        if n:
            anomalies.append(f"boot {k[0]}, {k[1]}: mono_s went backwards {n} times in file order")
    if det_extra["no_box_container"]:
        anomalies.append(f"{det_extra['no_box_container']} detection lines had no recognised box list ({'/'.join(parsers.BOX_CONTAINERS)})")
    for k, n in det_extra["box_problems"].items():
        if n:
            anomalies.append(f"detections: {n} boxes with problem '{k}'")
    for r in (r for r in dets if r["mono_s"] is None):
        anomalies.append("detections: lines without a mono_s exist (ordering impossible for them)")
        break
    for e in entries:
        if e["mono_s"] is None:
            anomalies.append("some records have no boot_id or mono_s and sit in timeline_unordered.jsonl")
            break

    streams = sstats.summary(gap_s=float(opt.get("gap_s") or 5.0))
    boot_spans = {}
    for b, ss in streams.items():
        boot_spans[b] = (min(v["first_mono_s"] for v in ss.values()), max(v["last_mono_s"] for v in ss.values()))
    boot_spans.pop("unknown", None)
    for inc in incidents:
        m = inc["manifest"]
        if m and m["boot_id"] and m["uptime_s_at_trigger"] is not None:
            lo, hi = boot_spans.get(m["boot_id"], (m["uptime_s_at_trigger"], m["uptime_s_at_trigger"]))
            boot_spans[m["boot_id"]] = (min(lo, m["uptime_s_at_trigger"]), max(hi, m["uptime_s_at_trigger"]))
    order, order_basis = boot_order(boots_seen, clock)
    rank = {b: i for i, b in enumerate(order)}

    clips.resolve_anchors(videos, clock, boot_spans, ring_first)
    for v in videos:
        a = v["anchor"]
        if a["resolved"]:
            entries.append({"boot_id": a["boot_id"], "mono_s": a["start_mono_s"], "wall": None, "source": "video", "file": v["path"], "line": None,
                            "label": f"segment start ({a['confidence']} anchor)"})
        else:
            anomalies.append(f"{v['path']}: video not anchored to mono_s ({a['reason']})")
    ordered, unordered = build_timeline(entries, order, clock)
    atomic_write(os.path.join(out_dir, "timeline.jsonl"), "".join(json.dumps({k: e.get(k) for k in (
        "order", "boot_id", "mono_s", "wall_utc", "wall_basis", "source", "file", "line", "label")}) + "\n" for e in ordered))
    atomic_write(os.path.join(out_dir, "timeline_unordered.jsonl"), "".join(json.dumps({k: e.get(k) for k in (
        "boot_id", "mono_s", "source", "file", "line", "label")}) + "\n" for e in unordered))

    # ---- clips
    wins = clips.merge(clips.event_windows(incidents, alerts, o) + clips.burst_windows(dets, o), o)
    pieces, unresolved = clips.plan(wins, videos, o)
    ff = media.have("ffmpeg")
    cut_done = False
    if do_clips and ff and pieces:
        clips.cut(pieces, os.path.join(out_dir, "clips"), o, input_dir, keep_audio=keep_audio)
        cut_done = True
    elif do_clips and not ff:
        anomalies.append("ffmpeg not found: clips are listed in clip_plan.json but not cut")
    plan_doc = {"schema": "fsp.native-clip-plan/0.1", "ffmpeg": ff, "clips_cut": cut_done, "options": {k: o[k] for k in clips.DEFAULTS},
                "audio_kept": keep_audio, "windows": wins, "pieces": pieces, "unresolved_windows": unresolved}
    write_json(os.path.join(out_dir, "clip_plan.json"), plan_doc)

    # ---- label set
    jobs = clips.frame_jobs(pieces, o) if do_frames else []
    can_cut = ff and do_frames and bool(jobs)
    file_sha = {f["path"]: f["sha256"] for f in files}
    coco, frames = labelset.build(out_dir, input_dir, incidents, file_sha, jobs, clock, rank, synthetic, can_cut, o["max_frames"])

    boots_rep = {}
    for b in order:
        lo, hi = boot_spans.get(b, (None, None))
        cm = clock.boots.get(b)
        boots_rep[b] = {"order_basis": order_basis[b], "first_mono_s": lo, "last_mono_s": hi, "streams": streams.get(b, {}),
                        "clock": cm, "wall_first_utc": iso_utc(clock.wall(b, cm["sync_mono_s"])) if cm else None,
                        "wall_last_utc": iso_utc(clock.wall(b, hi)) if cm and hi is not None else None}
    if "unknown" in streams:
        boots_rep["unknown"] = {"order_basis": "no boot_id on these records", "streams": streams["unknown"], "first_mono_s": None, "last_mono_s": None,
                                "clock": None, "wall_first_utc": None, "wall_last_utc": None}
    boots_rep = {b: v for b, v in boots_rep.items() if v["first_mono_s"] is not None or b == "unknown"}
    ft = sorted(det_extra["frame_t_minus_mono"])
    rep = {
        "schema": SCHEMA, "tool_version": __version__, "input_dir": os.path.abspath(input_dir), "date_folder": date,
        "generated_utc": iso_utc(time.time()), "elapsed_s": round(time.time() - t0, 1), "synthetic_fixture": synthetic,
        "ordering": "(boot_id, mono_s); wall time is never used to order", "classes_assumed": CLASSES,
        "totals": {"files": len(files), "bytes": sum(f["bytes"] for f in files), "by_kind": dict(kinds)},
        "files": file_info, "segment_number_gaps": {"video": inventory.seg_number_gaps(files, "video"), "ring": inventory.seg_number_gaps(files, "ring")},
        "boots": boots_rep, "boot_order_basis": order_basis,
        "videos": [{"path": v["path"], "id": v["id"], "anchor": v["anchor"]} for v in videos],
        "incidents": [{"path": b["path"], "ok": b["ok"], "manifest": b["manifest"], "jpegs": len(b["jpegs"]),
                       "other_members": b["other_members"], "problems": b["problems"]} for b in incidents],
        "detections": {"lines": det_extra["lines"], "ts_null_lines": det_extra["ts_null"], "model_sha256": dict(model_hashes),
                       "frame_size": dict(det_extra["frame_sizes"]), "class_counts": dict(det_extra["classes"]),
                       "box_problems": dict(det_extra["box_problems"]), "self_masked_dropped_total": det_extra["self_masked_dropped_total"],
                       "duplicate_boot_mono_lines": det_extra["dup_boot_mono"],
                       "frame_t_minus_mono_s": ({"n": len(ft), "min": ft[0], "median": ft[len(ft) // 2], "max": ft[-1]} if ft else None)},
        "unknown_keys": keylog.as_list(), "unknown_keys_overflow": keylog.overflow,
        "clips": {"windows": len(wins), "pieces": len(pieces), "unresolved_windows": len(unresolved), "ffmpeg": ff, "cut": cut_done,
                  "ok": sum(1 for p in pieces if p.get("clip", {}).get("status") == "ok"),
                  "failed": sum(1 for p in pieces if p.get("clip", {}).get("status") == "failed")},
        "labelset": {"images": len(coco["images"]), "frames_listed": len(frames), "by_source": dict(Counter(f["source_kind"] for f in frames)),
                     "duplicates": sum(1 for f in frames if f.get("duplicate_of"))},
        "anomalies": list(dict.fromkeys(anomalies)),
    }
    series.write(os.path.join(out_dir, "series.json"))
    rep["series"] = {"keys_used": {k: dict(v) for k, v in series.used.items()}, "odom_lines_without_xy": series.no_xy,
                     "boots_with_odom": sorted(series.odom), "odom_points": {b: len(v["t"]) for b, v in series.odom.items()}}
    if series.no_xy:
        rep["anomalies"].append(f"{series.no_xy} odom lines had no x,y under the guessed key names (see series.keys_used)")
    if not series.odom:
        rep["anomalies"].append("no odom path could be read from the ring: the replay needs odom x,y (key names are guessed)")
    card.build(out_dir, date, rep, frames, synthetic)
    write_json(os.path.join(out_dir, "ingest_report.json"), rep)
    atomic_write(os.path.join(out_dir, "ingest_report.txt"), text_report(rep))
    if opt.get("replay"):
        from . import replay
        try:
            made = replay.build_all(out_dir, sim_dir=opt.get("sim_dir") or "auto", seeds=opt.get("seeds") or 30, max_inline_mb=opt.get("max_inline_mb") or 25.0)
        except Exception as e:   # the ingest result stands even if the replay cannot be made
            made = []
            rep["anomalies"].append(f"replay failed: {type(e).__name__}: {str(e)[:120]}")
        rep["replay"] = [os.path.relpath(m, out_dir) for m in made]
        if not made:
            rep["anomalies"].append("no replay page was made (no boot had an odom path)")
        write_json(os.path.join(out_dir, "ingest_report.json"), rep)
        atomic_write(os.path.join(out_dir, "ingest_report.txt"), text_report(rep))
    return rep


def _fmt(x, nd=1):
    return "n/a" if x is None else f"{x:.{nd}f}"


def text_report(rep) -> str:
    t = rep["totals"]
    L = [f"S01 native ingest, folder {rep['date_folder']}" + ("   [SYNTHETIC TEST FIXTURE]" if rep["synthetic_fixture"] else ""),
         f"input {rep['input_dir']}", f"{t['files']} files, {human_bytes(t['bytes'])}: " + ", ".join(f"{k} {v}" for k, v in sorted(t["by_kind"].items())),
         "ordering is (boot_id, mono_s). Wall time only where a synced ts or clock_set allows it.", "", "BOOTS"]
    for b, v in rep["boots"].items():
        c = v["clock"]
        L.append(f"- {b}: mono {_fmt(v['first_mono_s'])} to {_fmt(v['last_mono_s'])} s; "
                 + (f"wall {v['wall_first_utc']} to {v['wall_last_utc']} (spread {c['spread_s']:.3f} s)" if c else "no synced clock, no wall time"))
        for s, sv in sorted(v["streams"].items()):
            L.append(f"    {s}: {sv['n']} records, {sv['n_gaps']} gaps over {sv['gap_threshold_s']:.1f} s")
    if rep["segment_number_gaps"]["video"] or rep["segment_number_gaps"]["ring"]:
        L += ["", f"SEGMENT NUMBERS MISSING: video {rep['segment_number_gaps']['video']}, ring {rep['segment_number_gaps']['ring']}"]
    d = rep["detections"]
    L += ["", f"DETECTIONS: {d['lines']} lines, {d['ts_null_lines']} with ts null; model_sha256: "
          + (", ".join(f"{k[:12]} x{v}" for k, v in d["model_sha256"].items()) or "none"),
          f"  classes seen: {d['class_counts'] or 'none'}"]
    c = rep["clips"]
    L += ["", f"CLIPS: {c['windows']} windows, {c['pieces']} pieces, {c['unresolved_windows']} windows with no anchored video; "
          + (f"ffmpeg cut {c['ok']} ok, {c['failed']} failed" if c["cut"] else "nothing cut (see clip_plan.json for the time ranges)")]
    ls = rep["labelset"]
    L += [f"LABEL SET: {ls['images']} images ({ls['by_source']}), {ls['duplicates']} duplicates dropped. No annotations yet."]
    unk = rep["unknown_keys"]
    L += ["", f"UNKNOWN KEYS ({len(unk)} distinct, full list in ingest_report.json):"]
    for u in unk[:25]:
        L.append(f"- {u['kind']}: {u['key']} x{u['count']} ({u['value_type']}, e.g. {u['example']})")
    if len(unk) > 25:
        L.append(f"- ... {len(unk) - 25} more")
    L += ["", "THINGS TO LOOK AT:"] + ([f"- {a}" for a in rep["anomalies"][:40]] or ["- nothing flagged"])
    if len(rep["anomalies"]) > 40:
        L.append(f"- ... {len(rep['anomalies']) - 40} more")
    if rep.get("replay"):
        L += ["", "REPLAY (one self-contained HTML per boot, no network):"] + [f"- {p}" for p in rep["replay"]]
    L += ["", "Nothing was uploaded. Raw files, frames and clips stay on this machine."]
    return "\n".join(L) + "\n"
