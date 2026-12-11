"""MUSAN held-out noise stress test for the audio model. TEST ONLY — NEVER TRAIN ON THIS.

A slice of this corpus kept aside is still this corpus. Training on the rest would teach the texture
the test is there to catch, and the false-alarm gap would stop meaning "unseen noise".


    python -m fsp_audio.musan fetch --out ~/fsp-musan [--subsets noise,music]
    python -m fsp_audio.musan score --run ~/fsp-audio/current --musan ~/fsp-musan [--max-hours 2] [--out ~/fsp-musan/stress.json]

MUSAN (Snyder, Chen, Povey 2015, OpenSLR SLR17, https://www.openslr.org/17/, CC BY 4.0) is a corpus of
music, speech and noise that nothing in the training pipeline ever sees: no training module imports this file
(a test enforces that), the fetcher writes only a manifest of file names, and the scorer only reads a trained
run directory and writes its report to --out. The point is the gap the SIM eval cannot see: validation
background underestimates test false alarms 2-3x at every threshold (run-532e3b7b: val 1.0/h vs test 3.25/h
at the 1/h budget), because both are drawn from the same simulated beds. MUSAN noise is genuinely unseen
sound, so a model that only learned the SIM beds' texture fires here — and the report says how much.

What it does: each MUSAN clip is rendered once as a point source at a seeded bearing and range (5-20 m)
through the same free-field renderer and channel model the SIM scenes use (scenes.render_point,
array.ChannelModel with the rover off and calm wind), at a fixed -25 dBFS RMS so loudness does not
confound the comparison, then scored with the run's own model at its working threshold and at every
operating-point threshold in its eval.json. Every clip is background: any predicted event is a false alarm.
Direction is NOT scored — the rendered bearing is known, but a false alarm has no true bearing to compare
against, and the test is about the classifier, not the localiser.

Subsets: noise (the stress test: technical and ambient noise, ~6 h) and music (a confusable non-event:
music is not one of our classes, so it is background too). speech is offered only as a separate probe:
MUSAN speech is read speech, so the voice class SHOULD fire on it; the report gives the share of frames
with voice predicted, labelled as a probe and never counted as false alarms. Speech is off by default.

Licence: MUSAN as a whole is CC BY 4.0 (OpenSLR listing); per-clip sources are Freesound and SoundBible
with their own terms, recorded in the corpus's own LICENSE files, which the fetcher keeps. Clips are used
locally for scoring only, never redistributed, and the manifest carries the citation.
"""
import argparse, hashlib, io, json, math, os, tarfile, time, urllib.request, wave

import numpy as np

from fsp_audio import array as A, metrics as Mx, scenarios as SC, scenes as Z

MUSAN_URL = "https://www.openslr.org/resources/17/musan.tar.gz"
MUSAN_MD5 = "0c472d4fc0c5141eca47ad1ffeb2a7df"   # the md5 Kaldi's augment lists publish for this tarball; a mismatch fails loudly
LICENSE = "CC BY 4.0 (OpenSLR SLR17 listing; per-clip sources in the corpus LICENSE files)"
CITATION = "Snyder, Chen, Povey, MUSAN: A Music, Speech, and Noise Corpus, arXiv:1510.08484, 2015"
SUBSETS = ("noise", "music", "speech")
CLIP_S = 20.0          # one excerpt per file, the same length as the SIM background clips (train.py bg_s)
LEVEL_DBFS_RMS = -25.0   # every excerpt is normalised to this RMS: the test isolates sound character, not loudness
RANGE_M = (5.0, 20.0)
SCHEMA = "fsp.audio-musan-stress/0.1"


def _md5(path):
    d = hashlib.md5()
    with open(path, "rb") as f:
        for b in iter(lambda: f.read(1 << 20), b""):
            d.update(b)
    return d.hexdigest()


def _get(url, dst, log=print, tries=3):
    if os.path.exists(dst):
        return
    for a in range(tries):
        try:
            req = urllib.request.Request(url, headers={"user-agent": "fsp-audio-musan/0.1"})
            with urllib.request.urlopen(req, timeout=120) as r, open(dst + ".part", "wb") as f:
                while True:
                    b = r.read(1 << 20)
                    if not b:
                        break
                    f.write(b)
            os.replace(dst + ".part", dst)
            return
        except Exception as e:
            if a == tries - 1:
                raise
            log(f"[musan] fetch failed ({e}), retrying in {2 * (a + 1)} s")
            time.sleep(2 * (a + 1))


def fetch(out, subsets=("noise",), url=MUSAN_URL, md5=MUSAN_MD5, log=print, tarball=None):
    """Download the MUSAN tarball once, extract only the wanted subsets, write manifest.json. Returns the manifest.

    tarball: path to an already-downloaded musan.tar.gz (skips the download and the md5 check is still applied).
    Nothing here is ever read by the training pipeline: this module is test-only, and a test enforces that."""
    out = os.path.expanduser(out); os.makedirs(out, exist_ok=True)
    tb = tarball or os.path.join(out, "musan.tar.gz")
    if not tarball:
        _get(url, tb, log)
    if md5 and _md5(tb) != md5:
        raise SystemExit(f"[musan] md5 mismatch for {tb}: expected {md5} (the corpus may have changed; check https://www.openslr.org/17/)")
    man_path = os.path.join(out, "manifest.json")
    man = json.load(open(man_path)) if os.path.exists(man_path) else {"schema": SCHEMA, "source": "MUSAN (OpenSLR SLR17)", "url": url,
                                                                      "md5": md5, "license": LICENSE, "citation": CITATION, "files": []}
    have = {f["path"] for f in man["files"]}
    want = {f"musan/{s}/" for s in subsets}
    n_new = 0
    with tarfile.open(tb, "r:gz") as tf:
        for m in tf.getmembers():
            if not m.isfile() or not any(m.name.startswith(w) for w in want) or not m.name.endswith(".wav"):
                continue
            rel = m.name
            if rel in have:
                continue
            dst = os.path.join(out, rel)
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            with tf.extractfile(m) as src, open(dst, "wb") as f:
                f.write(src.read())
            man["files"].append({"path": rel, "subset": rel.split("/")[1], "bytes": m.size})
            n_new += 1
    man["files"].sort(key=lambda f: f["path"])
    man["subsets"] = sorted(subsets)
    json.dump(man, open(man_path, "w"), indent=1)
    log(f"[musan] {len(man['files'])} clips ({n_new} new) in {out}; subsets {sorted(subsets)}")
    return man


def list_clips(musan_dir, subsets=("noise", "music"), seed=0, max_hours=None):
    """-> [{path, subset, seconds}] in a seeded order, cut to max_hours of audio. Seconds are read from the wav
    header only (no decode), so listing is cheap. Speech is never listed here: it is a probe, not background."""
    man = json.load(open(os.path.join(os.path.expanduser(musan_dir), "manifest.json")))
    rng = np.random.default_rng(seed)
    rows = []
    for f in man["files"]:
        if f["subset"] not in subsets:
            continue
        p = os.path.join(musan_dir, f["path"])
        if not os.path.exists(p):
            continue
        with wave.open(p, "rb") as w:
            rows.append({"path": p, "subset": f["subset"], "seconds": round(w.getnframes() / w.getframerate(), 2)})
    order = rng.permutation(len(rows))
    rows = [rows[i] for i in order]
    if max_hours:
        keep, tot = [], 0.0
        for r in rows:
            if tot >= max_hours * 3600:
                break
            keep.append(r); tot += min(r["seconds"], CLIP_S)
        rows = keep
    return rows


def read_mono(path):
    """-> 16 kHz mono float32, resampled like the FSD50K bank (scipy when present, FFT fallback)."""
    from fsp_audio import fsd50k
    with open(path, "rb") as f:
        return fsd50k.wav_to_16k(f.read())


def render_clip(y, seed, geometry=A.DEFAULT_GEOMETRY):
    """One MUSAN excerpt as a point source at a seeded bearing/range, through the SIM renderer + channel model.
    -> (x (n, 4) float32, {bearing_deg, range_m, gain_db, rms_dbfs}). The excerpt is normalised to
    LEVEL_DBFS_RMS first, so the test measures the sound, not how loud the file happens to be."""
    rng = np.random.default_rng(seed)
    n = int(round(CLIP_S * 16000))
    if len(y) > n:
        off = int(rng.integers(0, len(y) - n + 1)); y = y[off:off + n]
    elif len(y) < n:
        y = np.concatenate([y, np.zeros(n - len(y), np.float32)])
    rms = float(np.sqrt(np.mean(y.astype(np.float64) ** 2))) or 1e-9
    gain = 10 ** (LEVEL_DBFS_RMS / 20) / rms
    y = (y * gain).astype(np.float32)
    th = rng.uniform(0, 2 * math.pi); r = rng.uniform(*RANGE_M)
    pos = np.array([r * math.cos(th), r * math.sin(th), rng.uniform(0.5, 3.0)])
    ch = A.ChannelModel(geometry, seed=seed + 7); mics = ch.mic_world()
    gR = ch.p["ground_reflection"]["grass"]
    x = Z.render_point(y, 16000, pos, mics, gR, None)[:n]
    x = ch.apply(x, 16000, "off", "calm", np.random.default_rng(seed + 11))
    return x.astype(np.float32), {"bearing_deg": round(math.degrees(th) % 360, 1), "range_m": round(float(r), 1),
                                  "gain_db": round(float(20 * math.log10(gain)), 1), "rms_dbfs": LEVEL_DBFS_RMS}


def _seed_of(path, seed):
    return int(hashlib.sha256(f"{seed}|{path}".encode()).hexdigest()[:8], 16)


def score_clips(predict, clips, thresholds, classes, seed=0, log=print):
    """predict: (n, 4) float32 -> ACCDOA (T, C, 2). Every clip is background: any predicted event is a false alarm.
    -> per-subset {hours, by_threshold: {thr: {per_hour, ci95, count, by_class}}} plus the per-clip event counts."""
    out = {}
    for subset in sorted({c["subset"] for c in clips}):
        rows = [c for c in clips if c["subset"] == subset]
        hours = sum(min(c["seconds"], CLIP_S) for c in rows) / 3600
        by_thr, per_clip = {}, []
        for thr in thresholds:
            tot, byc = 0, {c: 0 for c in classes}
            for c in rows:
                y = read_mono(c["path"])
                x, info = render_clip(y, _seed_of(c["path"], seed))
                a, _ = Mx.decode(predict(x), thr)
                k = 0
                for ci, name in enumerate(classes):
                    n_ev = len(Mx.segments(a[:, ci])); byc[name] += n_ev; k += n_ev
                tot += k
                per_clip.append({"file": os.path.basename(c["path"]), "subset": subset, "threshold": thr, "events": k, **info})
            rate, lo, hi = Mx.poisson_ci(tot, hours)
            by_thr[str(thr)] = {"count": int(tot), "per_hour": rate, "per_hour_ci95": [lo, hi],
                                "by_class": {c: v for c, v in byc.items() if v}}
            log(f"[musan] {subset} @ {thr}: {tot} false alarms in {hours:.2f} h -> {rate}/h { [lo, hi] }")
        out[subset] = {"hours": round(hours, 4), "clips": len(rows), "by_threshold": by_thr}
    out["_per_clip"] = per_clip
    return out


def score_speech_probe(predict, clips, classes, seed=0):
    """MUSAN speech is read speech, so voice SHOULD fire: report the share of 100 ms frames with voice predicted
    at the working threshold, as a sanity probe. Never a false alarm, never mixed into the stress numbers."""
    if "voice" not in classes:
        return {"note": "no voice class in this model"}
    ci = classes.index("voice"); frames = active = 0
    for c in clips:
        y = read_mono(c["path"])
        x, _ = render_clip(y, _seed_of(c["path"], seed))
        a, _ = Mx.decode(predict(x), 0.5)
        frames += len(a); active += int(a[:, ci].sum())
    return {"clips": len(clips), "hours": round(sum(min(c['seconds'], CLIP_S) for c in clips) / 3600, 4),
            "voice_active_share": round(active / frames, 4) if frames else None, "frames": int(frames),
            "note": "probe only: read speech should trigger the voice class; a share near 0 would mean the voice class is deaf, a share near 1 is expected"}


def _score_thresholds(ev):
    """Every threshold the report must be able to look up: the classification threshold,
    every any-event budget, and the patrol ear (intrusion cues at 1 per hour)."""
    found = set()
    if ev.get("threshold") is not None:
        found.add(float(ev["threshold"]))
    ops = ev.get("operating_points") or {}
    for name in ("any_event", "intrusion_cues"):
        for o in (ops.get(name) or {}).values():
            if isinstance(o, dict) and o.get("threshold") is not None:
                found.add(float(o["threshold"]))
    ph = (ev.get("patrol_hearing") or {}).get("threshold")
    if ph is not None:
        found.add(float(ph))
    return sorted(found)


def _sim_comparison(ev):
    """The synthetic rate next to MUSAN is the patrol threshold when the ear block exists.
    The classification-threshold rate is a different question and stays out of this comparison."""
    ph = ev.get("patrol_hearing") or {}
    if ph.get("threshold") is not None and ph.get("sim_background_false_alarms_per_h") is not None:
        return {"threshold": ph["threshold"], "role": "patrol",
                "sim_test_bg_false_alarms_per_h": ph.get("sim_background_false_alarms_per_h"),
                "sim_test_bg_ci95": ph.get("sim_background_false_alarms_per_h_ci95"),
                "note": "Synthetic background at the 1 per hour patrol threshold. MUSAN is unseen noise at that same threshold. The ratio is descriptive. The gate is separate."}
    fa = ev.get("false_alarms") or {}
    return {"threshold": ev.get("threshold"), "role": "classification",
            "sim_test_bg_false_alarms_per_h": fa.get("per_hour"),
            "sim_test_bg_hours": fa.get("hours"), "sim_test_bg_ci95": fa.get("per_hour_ci95"),
            "note": "This file has no patrol-ear block, so the synthetic rate is the classification threshold. That is not the ear a patrol installs."}


def score_run(run_dir, musan_dir, subsets=("noise", "music"), max_hours=None, seed=0, log=print):
    """Score a trained run (best.pt + eval.json) on MUSAN. Returns the report dict; writes nothing into the run dir."""
    import torch
    from fsp_audio import field_eval as FE
    from fsp_audio.model import SELDNet
    run_dir = os.path.expanduser(run_dir)
    ev = json.load(open(os.path.join(run_dir, "eval.json")))
    s = torch.load(os.path.join(run_dir, "best.pt"), map_location="cpu", weights_only=False)
    net = SELDNet(n_classes=len(ev["classes"])); net.load_state_dict(s["model"])
    geometry = (ev.get("array") or {}).get("geometry", A.DEFAULT_GEOMETRY)

    def predict(x):
        return FE.predict_long(net, x, s["mean"], s["std"])

    thresholds = _score_thresholds(ev)
    clips = list_clips(musan_dir, subsets, seed=seed, max_hours=max_hours)
    if not clips:
        raise SystemExit(f"[musan] no {subsets} clips in {musan_dir}: run `python -m fsp_audio.musan fetch --out {musan_dir}` first")
    res = score_clips(predict, clips, thresholds, ev["classes"], seed=seed, log=log)
    per_clip = res.pop("_per_clip")
    report = {"schema": SCHEMA, "label": "HELD-OUT NOISE STRESS (MUSAN)", "source": "MUSAN, OpenSLR SLR17 (never trained on)",
              "license": LICENSE, "citation": CITATION, "model_run": {"eval_test_set_sha256": ev.get("test_set_sha256"), "threshold": ev["threshold"],
              "hard_neg_share": ev.get("hard_neg_share"), "test_set": os.path.basename(os.path.abspath(run_dir))},
              "render": {"clip_s": CLIP_S, "level_dbfs_rms": LEVEL_DBFS_RMS, "range_m": list(RANGE_M), "geometry": geometry,
                         "rover_state": "off", "wind": "calm", "note": "point source at a seeded bearing/range through scenes.render_point + ChannelModel, the same renderer the SIM scenes use; direction is not scored"},
              "subsets": {k: v for k, v in res.items()},
              "sim_comparison": _sim_comparison(ev),
              "per_clip": per_clip}
    if "speech" in subsets:
        sp = list_clips(musan_dir, ("speech",), seed=seed, max_hours=max_hours)
        report["speech_probe"] = score_speech_probe(predict, sp, ev["classes"], seed=seed)
    return report


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    f = sub.add_parser("fetch", help="download MUSAN and extract the stress subsets (test audio only)")
    f.add_argument("--out", required=True); f.add_argument("--subsets", default="noise", help="comma-separated: noise,music,speech (default noise)")
    f.add_argument("--tarball", default=None, help="already-downloaded musan.tar.gz (skips the download)")
    f.add_argument("--no-md5", action="store_true", help="skip the md5 check (only for a corpus copy whose md5 is known to differ)")
    s = sub.add_parser("score", help="score a trained run on MUSAN background (false alarms only)")
    s.add_argument("--run", required=True); s.add_argument("--musan", required=True); s.add_argument("--subsets", default="noise,music")
    s.add_argument("--max-hours", type=float, default=None); s.add_argument("--seed", type=int, default=0)
    s.add_argument("--out", default=None, help="report path (default <musan>/stress-<run>.json)")
    a = ap.parse_args()
    if a.cmd == "fetch":
        fetch(a.out, tuple(x for x in a.subsets.split(",") if x in SUBSETS), md5=None if a.no_md5 else MUSAN_MD5, tarball=a.tarball)
    else:
        rep = score_run(a.run, a.musan, tuple(x for x in a.subsets.split(",") if x in SUBSETS), max_hours=a.max_hours, seed=a.seed)
        p = a.out or os.path.join(os.path.expanduser(a.musan), f"stress-{os.path.basename(os.path.abspath(a.run))}.json")
        json.dump(rep, open(p, "w"), indent=1)
        print(json.dumps({k: rep[k] for k in ("label", "subsets", "sim_comparison")}, indent=1)); print("->", p)


if __name__ == "__main__":
    main()
