"""Turn a recorded field session (audio_record.py) into the numbers the simulator's sound model uses.

    python3 audio_analyze.py session-01 [--mics 2,3,4,5] [--geometry xvf3800|xvf3800-44mm|v2-circle|square-35mm|file.json]

Measures, per tag:
- noise floor per segment (seg tags): level in dBFS overall and per octave band, with the segment's surface and speed;
- each clap / wall / voice tag: the event found in the 4 s before the tag, its peak-to-noise ratio, and the bearing
  estimated from the raw microphone channels (SRP-PHAT), when at least 4 raw channels were recorded;
- the array's mounting rotation, fitted from the tagged bearings, and the bearing error after that fit;
- the sync clap times, to line the audio up with the robot's own logs.

Board defaults follow the device name in session.json: an XVF3800 board (reSpeaker 3800) uses its own reported mic
positions ("xvf3800") and raw channels 2-5 of the 6-channel firmware; the older XVF3000 Mic Array v2.0 uses "v2-circle"
and channels 1-4. Check the positions on the actual board (xvf_host AEC_MIC_ARRAY_GEO) and pass --geometry if they differ.
Numbers only leave this machine; the audio does not. Needs numpy.
"""
import argparse, glob, json, math, os, wave

import numpy as np

C = 343.0
GEOM = {   # metres, array frame: x towards the robot's front (once the rotation is fitted), y to its left
    "xvf3800": [(0.033, -0.033), (0.033, 0.033), (-0.033, 0.033), (-0.033, -0.033)],   # the board's AEC_MIC_ARRAY_GEO, mics 0-3
    "xvf3800-44mm": [(0.022, -0.022), (0.022, 0.022), (-0.022, 0.022), (-0.022, -0.022)],
    "v2-circle": [(0.032 * math.cos(math.radians(a)), 0.032 * math.sin(math.radians(a))) for a in (45, 135, 225, 315)],
    "square-35mm": [(0.0175, 0.0175), (-0.0175, 0.0175), (-0.0175, -0.0175), (0.0175, -0.0175)],
}


def load(d):
    meta = json.load(open(os.path.join(d, "session.json")))
    parts, t0 = [], None
    for c in meta["chunks"]:
        with wave.open(os.path.join(d, c["file"])) as w:
            x = np.frombuffer(w.readframes(w.getnframes()), "<i2").reshape(-1, w.getnchannels()).astype(np.float32) / 32768
        parts.append(x); t0 = c["first_block_unix"] if t0 is None else t0
    tags = [json.loads(l) for l in open(os.path.join(d, "tags.jsonl"))] if os.path.exists(os.path.join(d, "tags.jsonl")) else []
    return meta, np.concatenate(parts), t0, tags


def is_xvf3800(device):
    d = (device or "").lower()
    return "3800" in d or "xvf38" in d


def default_geometry(device):
    return "xvf3800" if is_xvf3800(device) or not device else "v2-circle"


def default_mics(ch, device=""):
    if ch == 6 and (is_xvf3800(device) or not device):
        return [2, 3, 4, 5]       # XVF3800 6-channel firmware: 0 conference, 1 ASR, 2-5 raw microphones 0-3 (vendor wiki)
    if ch == 6:
        return [1, 2, 3, 4]       # XVF3000 Mic Array v2.0 6-channel firmware: 0 processed, 1-4 raw microphones, 5 playback
    if ch >= 4:
        return [0, 1, 2, 3]
    return []


def dbfs(x):
    return 20 * math.log10(max(float(np.sqrt(np.mean(x ** 2))), 1e-9))


def bands(x, fs):
    X = np.abs(np.fft.rfft(x * np.hanning(len(x)))) ** 2; f = np.fft.rfftfreq(len(x), 1 / fs); out = {}
    for fc in (125, 250, 500, 1000, 2000, 4000):
        m = (f >= fc / 2 ** 0.5) & (f < fc * 2 ** 0.5)
        if m.any() and fc * 2 ** 0.5 < fs / 2:
            out[str(fc)] = round(10 * math.log10(max(X[m].sum() / X.sum(), 1e-12)), 1)
    return out


def envelope(x, fs, ms=5):
    k = max(1, int(fs * ms / 1000)); return np.convolve(np.abs(x), np.ones(k) / k, "same")


def find_event(x, fs, t_tag_idx, back_s=4.0, fwd_s=0.5):
    a, b = max(0, t_tag_idx - int(back_s * fs)), min(len(x), t_tag_idx + int(fwd_s * fs))
    e = envelope(x[a:b], fs)
    if len(e) < fs // 4:
        return None
    i = int(np.argmax(e)); peak = e[i]; noise = np.median(e)
    return a + i, 20 * math.log10(max(peak, 1e-9) / max(noise, 1e-9))


def srp_phat(sig, fs, geom, n_az=360):
    """sig: (n, M) around the event. Returns the azimuth (deg, counter-clockwise from x) with the most steered power."""
    M = sig.shape[1]; n = 1 << int(np.ceil(np.log2(len(sig) * 2)))
    S = np.fft.rfft(sig * np.hanning(len(sig))[:, None], n=n, axis=0); f = np.fft.rfftfreq(n, 1 / fs)
    az = np.radians(np.arange(n_az) * 360 / n_az); P = np.array(geom)
    pw = np.zeros(n_az)
    for i in range(M):
        for j in range(i + 1, M):
            G = S[:, i] * np.conj(S[:, j]); G /= np.abs(G) + 1e-12
            d = P[i] - P[j]
            tau = -(d[0] * np.cos(az) + d[1] * np.sin(az)) / C        # far-field delay of i relative to j
            pw += np.real(np.exp(2j * np.pi * np.outer(tau, f)) @ G)
    return float(np.degrees(az[int(np.argmax(pw))]))


def wrap(a):
    return (a + 180) % 360 - 180


def analyze(d, mics=None, geometry=None):
    meta, x, t0, tags = load(d); fs = meta["rate"]; ch = x.shape[1]
    mics = default_mics(ch, meta.get("device", "")) if mics is None else mics
    geometry = geometry or default_geometry(meta.get("device", ""))
    geom = json.load(open(geometry)) if os.path.exists(str(geometry)) else GEOM[geometry]
    mono = x[:, mics].mean(1) if mics else x[:, 0]
    idx = lambda t: int((t - t0) * fs)
    out = {"schema": "fsp.audio-measured/0.1", "device": meta["device"], "rate": fs, "channels": ch, "mics": mics,
           "geometry": geometry if not os.path.exists(str(geometry)) else "file", "geometry_status": "board-reported (xvf3800)" if geometry == "xvf3800" else "assumed until the board is measured",
           "segments": [], "events": [], "sync_unix": []}
    segs = [t for t in tags if t["kind"] == "seg"]
    for k, s in enumerate(segs):
        a = idx(s["t_unix"]); b = idx(segs[k + 1]["t_unix"]) if k + 1 < len(segs) else len(mono)
        seg = mono[a:b]
        if len(seg) > fs:
            out["segments"].append({"label": " ".join(s["args"]), "seconds": round(len(seg) / fs, 1), "level_dbfs": round(dbfs(seg), 1), "bands_rel_db": bands(seg, fs)})
    for t in tags:
        if t["kind"] not in ("clap", "wall", "voice", "sync"):
            continue
        ev = find_event(mono, fs, idx(t["t_unix"]))
        if ev is None:
            continue
        i, pnr = ev; rec = {"kind": t["kind"], "dist_m": t.get("dist_m"), "bearing_tag_deg": t.get("bearing_deg"), "t_event_unix": round(t0 + i / fs, 3), "peak_to_noise_db": round(pnr, 1)}
        if t["kind"] == "sync":
            out["sync_unix"].append(rec["t_event_unix"])
        if len(mics) >= 4 and t["kind"] != "sync":
            w = x[max(0, i - int(0.01 * fs)): i + int(0.04 * fs), mics]
            rec["az_est_deg"] = round(srp_phat(w, fs, geom), 1)
        out["events"].append(rec)
    known = [e for e in out["events"] if "az_est_deg" in e and e["bearing_tag_deg"] is not None and e["kind"] != "wall"]
    if known:   # bearing tags are clockwise from the front; azimuth is counter-clockwise from the array's x axis
        diffs = np.radians([(-e["bearing_tag_deg"]) - e["az_est_deg"] for e in known])
        rot = math.degrees(math.atan2(np.sin(diffs).mean(), np.cos(diffs).mean()))
        for e in out["events"]:
            if "az_est_deg" in e:
                e["bearing_est_deg"] = round(wrap(-(e["az_est_deg"] + rot)), 1)
                if e["bearing_tag_deg"] is not None:
                    e["bearing_err_deg"] = round(wrap(e["bearing_est_deg"] - e["bearing_tag_deg"]), 1)
        errs = np.abs([e["bearing_err_deg"] for e in known])
        out["array_rotation_deg"] = round(rot, 1)
        out["bearing_error_deg"] = {"n": len(errs), "median": round(float(np.median(errs)), 1), "p90": round(float(np.percentile(errs, 90)), 1),
                                    "note": "after fitting the mounting rotation on the same claps; open-field claps only"}
    return out


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("session"); ap.add_argument("--mics", default=None, help="raw microphone channel indices, e.g. 1,2,3,4")
    ap.add_argument("--geometry", default=None, help="default: from the device name (xvf3800 or v2-circle)"); ap.add_argument("--out", default=None)
    a = ap.parse_args()
    r = analyze(a.session, [int(v) for v in a.mics.split(",")] if a.mics else None, a.geometry)
    p = a.out or os.path.join(a.session, "measured.json"); json.dump(r, open(p, "w"), indent=1)
    print(json.dumps({k: r[k] for k in r if k not in ("events", "segments")}, indent=1)); print("->", p)


if __name__ == "__main__":
    main()
