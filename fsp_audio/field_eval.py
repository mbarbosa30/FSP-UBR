"""Score the audio model on a real recording from the field kit (fieldkit/audio_record.py), on this machine only.

    python -m fsp_audio.field_eval --session monday-01 --labels monday-01/labels.csv --run ~/fsp-audio/current
        [--mics 2,3,4,5] [--geometry xvf3800] [--rotation-deg <deg> | uses monday-01/measured.json]
        [--onboard-doa monday-01/onboard_doa.csv] [--out monday-01/audio_field_eval.json]

labels.csv, one row per event, times in seconds from the start of the recording (or unix seconds, like tags.jsonl):
    start,end,class,bearing_deg
    12.4,14.0,voice,90           # bearing optional: clockwise from the rover's front, as in the field-kit tags
    30.0,95.0,ignore,            # spans to leave out entirely (setup chatter, a known test sound you did not label)
Classes: fence_rattle, cutting, footsteps, voice, vehicle, drone, glass_break, dog_bark, impact, ignore.
Everything not covered by a labelled row (with 1 s of margin) is background: every model event there is a false alarm.

What it reports (all FIELD, written to a local JSON, nothing posted, no audio copied anywhere):
  per-class recall / precision / F1 with exact intervals, direction error for rows with a bearing, false alarms per hour on
  the unlabelled background (exact Poisson), the energy + SRP-PHAT baseline on the same audio, and, when the board's own
  direction readings were logged (--onboard-doa, columns t,deg), the on-board direction error on the same events, so the
  choice between the XVF3800's own DoA and our model is measured, not assumed.
The model threshold is the one the SIM run chose (eval.json); nothing is tuned on field audio.
Privacy: 'voice' only means a voice is present. Nothing is transcribed or classified for its words.
"""
import argparse, csv, json, math, os, sys

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.dirname(HERE)
sys.path.insert(0, os.path.join(ROOT, "fieldkit")); sys.path.insert(0, os.path.join(ROOT, "gym"))
from fsp_audio import array as A, baseline as B, features as Fe, metrics as Mx, scenarios as SC  # noqa: E402

HOP = 0.1


def read_labels(path, t0_unix):
    rows = []
    for r in csv.DictReader(open(path)):
        s, e = float(r["start"]), float(r["end"])
        if s > 1e9:   # unix seconds, like tags.jsonl
            s, e = s - t0_unix, e - t0_unix
        c = r["class"].strip()
        if c not in SC.CLASSES and c != "ignore":
            raise SystemExit(f"labels: unknown class {c!r} (use one of {SC.CLASSES + ['ignore']})")
        b = r.get("bearing_deg", "").strip()
        rows.append({"start": s, "end": e, "cls": c, "bearing_deg": float(b) if b else None})
    return rows


def to16k(x, fs):
    if fs == 16000:
        return x
    from scipy.signal import resample_poly
    g = math.gcd(16000, fs); return resample_poly(x, 16000 // g, fs // g, axis=0)


def predict_long(net, x, mean, std, win_s=20.0):
    import torch
    n = int(win_s * 16000); outs = []
    m = torch.tensor(mean)[None, :, None, None]; s = torch.tensor(std)[None, :, None, None]
    net.eval()
    for a in range(0, len(x), n):
        seg = x[a:a + n]
        if len(seg) < 1600:
            break
        pad = (-len(seg)) % 1600; seg = np.vstack([seg, np.zeros((pad, 4))]) if pad else seg
        f = torch.as_tensor(Fe.features(seg))[None]
        with torch.no_grad():
            outs.append(net((f - m) / s)[0].numpy())
    return np.concatenate(outs)


def score(pred_act, pred_az, rows, T, rot):
    """Timeline scoring. -> dict with per-class stats, direction errors, background hours and false alarms."""
    true_act = np.zeros((T, len(SC.CLASSES)), bool); true_az = np.full((T, len(SC.CLASSES)), np.nan); ign = np.zeros(T, bool)
    for r in rows:
        a, b = max(0, int(r["start"] / HOP)), min(T, int(math.ceil(r["end"] / HOP)))
        if r["cls"] == "ignore":
            ign[a:b] = True; continue
        ci = SC.CLASSES.index(r["cls"]); true_act[a:b, ci] = True
        if r["bearing_deg"] is not None:
            true_az[a:b, ci] = (-r["bearing_deg"]) % 360   # clockwise bearing -> counter-clockwise azimuth
    pz = (pred_az + rot) % 360
    labelled = np.zeros(T, bool)
    for r in rows:
        a, b = max(0, int((r["start"] - 1) / HOP)), min(T, int(math.ceil((r["end"] + 1) / HOP))); labelled[a:b] = True
    bg = ~labelled
    per = {}; errs = []; fa_tot = 0; fa_by = {}
    for ci, c in enumerate(SC.CLASSES):
        P = Mx.segments(pred_act[:, ci]); G = Mx.segments(true_act[:, ci]); used = set(); tp = 0
        for g in G:
            for k, p in enumerate(P):
                if k not in used and min(g[1], p[1] + 1) >= max(g[0], p[0] - 1):
                    used.add(k); tp += 1
                    fr = [t for t in range(max(g[0], p[0]), min(g[1], p[1]) + 1) if pred_act[t, ci] and not np.isnan(true_az[t, ci])]
                    if fr:
                        errs.append({"cls": c, "err": float(np.median(Mx.angdiff(pz[fr, ci], true_az[fr, ci]))), "snr": None, "range": None})
                    break
        fp_bg = sum(1 for k, p in enumerate(P) if k not in used and bg[p[0]:p[1] + 1].all() and not ign[p[0]:p[1] + 1].any())
        fa_tot += fp_bg; fa_by[c] = fp_bg
        fp = sum(1 for k, p in enumerate(P) if k not in used and not ign[p[0]:p[1] + 1].any())
        n = len(G); prec = tp / (tp + fp) if tp + fp else None; rec = tp / n if n else None
        per[c] = {"tp": tp, "n": n, "fp": fp, "recall": rec, "recall_ci95": Mx.clopper_pearson(tp, n), "precision": prec,
                  "f1": round(2 * prec * rec / (prec + rec), 4) if prec and rec else (0.0 if n else None)}
    hours = float((bg & ~ign).sum()) * HOP / 3600
    r, lo, hi = Mx.poisson_ci(fa_tot, hours)
    return {"per_class": per, "doa": Mx.doa_summary(errs), "background_hours": round(hours, 4),
            "false_alarms": {"count": fa_tot, "per_hour": r, "per_hour_ci95": [lo, hi], "by_class": fa_by}}, true_act, true_az


def onboard_doa(path, rows, rot_fit=True):
    """The board's own direction readings (t seconds from start, deg) against labelled bearings. The firmware's angle
    convention is not documented on the vendor page: a constant offset is fitted on the same events (as fieldkit does
    for the raw channels) and the error is reported after that fit, and said so."""
    rd = [(float(r["t"]), float(r["deg"])) for r in csv.DictReader(open(path))]
    pairs = []
    for r in rows:
        if r["cls"] in ("ignore",) or r["bearing_deg"] is None:
            continue
        v = [d for t, d in rd if r["start"] <= t <= r["end"]]
        if v:
            ang = np.radians(v); pairs.append((math.degrees(math.atan2(np.sin(ang).mean(), np.cos(ang).mean())) % 360, r["bearing_deg"]))
    if not pairs:
        return {"n": 0}
    dif = np.radians([b - a for a, b in pairs]); off = math.degrees(math.atan2(np.sin(dif).mean(), np.cos(dif).mean())) if rot_fit else 0.0
    e = Mx.angdiff([a + off for a, _ in pairs], [b for _, b in pairs])
    return {"n": len(pairs), "median_deg": round(float(np.median(e)), 2), "p90_deg": round(float(np.percentile(e, 90)), 2), "fitted_offset_deg": round(off, 1),
            "note": "on-board XVF3800 direction readings; error after fitting one constant offset on the same events"}


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--session", required=True); ap.add_argument("--labels", required=True); ap.add_argument("--run", required=True)
    ap.add_argument("--mics", default=None); ap.add_argument("--geometry", default=A.DEFAULT_GEOMETRY); ap.add_argument("--rotation-deg", type=float, default=None)
    ap.add_argument("--onboard-doa", default=None); ap.add_argument("--out", default=None)
    a = ap.parse_args()
    import audio_analyze as AA
    import torch
    from fsp_audio.model import SELDNet
    meta, x, t0, _ = AA.load(a.session); fs = meta["rate"]
    mics = [int(v) for v in a.mics.split(",")] if a.mics else AA.default_mics(x.shape[1], meta.get("device", ""))
    if len(mics) != 4:
        raise SystemExit(f"need 4 raw microphone channels, the recording has {x.shape[1]} channels (switch the board to its raw multi-channel firmware)")
    x = to16k(x[:, mics].astype(np.float64), fs)
    rot = a.rotation_deg
    mp = os.path.join(a.session, "measured.json")
    if rot is None and os.path.exists(mp):
        rot = json.load(open(mp)).get("array_rotation_deg")
    rot_src = "given" if a.rotation_deg is not None else ("fieldkit measured.json (fitted from tagged claps)" if rot is not None else "assumed 0")
    rot = float(rot or 0.0)
    ev = json.load(open(os.path.join(a.run, "eval.json"))); s = torch.load(os.path.join(a.run, "best.pt"), map_location="cpu", weights_only=False)
    net = SELDNet(n_classes=len(SC.CLASSES)); net.load_state_dict(s["model"])
    pred = predict_long(net, x, s["mean"], s["std"]); thr = ev["threshold"]
    pa, pz = Mx.decode(pred, thr); T = len(pa)
    rows = read_labels(a.labels, t0)
    res, true_act, _ = score(pa, pz, rows, T, rot)
    # baseline on the same audio, any class, at the SIM-chosen 1 per hour threshold
    bthr = ((ev.get("baseline") or {}).get("operating_points", {}).get("1.0") or {}).get("threshold_db") or 10
    e = B.energy_db(x)[:T]; fire = e > bthr
    tp_b = n_b = 0
    for g in Mx.segments(true_act.any(1)):
        n_b += 1; tp_b += int(fire[max(0, g[0] - 1):g[1] + 2].any())
    out = {"schema": "fsp.audio-field-eval/0.1", "label": "FIELD", "source": "field", "session": os.path.basename(os.path.abspath(a.session)), "device": meta.get("device"),
           "hours": round(len(x) / 16000 / 3600, 4), "mics": mics, "geometry": a.geometry, "rotation_deg": rot, "rotation_source": rot_src, "threshold": thr,
           "model_run_test_set_sha256": ev.get("test_set_sha256"), **res,
           "baseline_any_event": {"threshold_db": bthr, "recall": round(tp_b / n_b, 4) if n_b else None, "recall_ci95": Mx.clopper_pearson(tp_b, n_b), "n": n_b},
           "privacy": "numbers only; the audio stayed on this machine; voice means 'voice present', nothing transcribed"}
    if a.onboard_doa:
        out["onboard_doa"] = onboard_doa(a.onboard_doa, rows)
    p = a.out or os.path.join(a.session, "audio_field_eval.json"); json.dump(out, open(p, "w"), indent=1)
    print(json.dumps({k: out[k] for k in ("label", "hours", "background_hours", "false_alarms", "doa")}, indent=1)); print("->", p)


if __name__ == "__main__":
    main()
