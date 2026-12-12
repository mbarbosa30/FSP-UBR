"""Outdoor acoustic scenes for the rover's microphone array: seeded, reproducible, one manifest per clip.

    from fsp_audio.scenes import make_clip
    x, man, lab = make_clip(seed=7, duration_s=5.0, kind="event")      # x: (n, 4) float32 at 16 kHz

Propagation (free field, our own image-source code, always available):
  * spherical spreading (1/r) and the exact delay to each microphone (16-tap windowed-sinc fractional delay), so a
    moving source gets its Doppler shift and its changing bearing for free;
  * one ground reflection (image source below the ground, reflection factor by surface, assumed);
  * optionally a building wall next to the rover (a second image source, reflection 0.8, assumed);
  * air absorption from the ISO 9613-1 table (20 C, 70 % relative humidity), at the source's median distance;
  * a source behind a building gets the Maekawa barrier loss, 10 log10(3 + 20 N) with N the Fresnel number of a sampled
    path detour (capped at 24 dB).
With pyroomacoustics installed and engine 'auto' or 'pra', static sources next to a wall use its image-source model
(order 2: ground, wall and their combinations) instead; every source records which engine made it.

Levels are physical: beds are set in dB SPL at the array and turned into full-scale units with the (assumed) microphone
sensitivity; each event is then scaled to a sampled signal-to-background ratio (SNR, dB) against everything else that
reaches the microphones (beds, the rover's motor, wind at the ports, self-noise), measured over the event's span.

Labels: one row per 100 ms frame and class: active (the frame centre is inside the event's span at the array) and the
source's azimuth at that time, counter-clockwise from the rover's front (array frame, see array.py).
"""
import hashlib, json, math, os

import numpy as np

from fsp_audio import array as A, scenarios as SC, sources as S

HOP_S = 0.1
ISO_F = [63, 125, 250, 500, 1000, 2000, 4000, 8000]
ISO_DB_PER_KM = [0.1, 0.4, 1.0, 1.9, 3.7, 9.7, 32.8, 117.0]   # ISO 9613-1, 20 C, 70 % RH
GENERATOR_VERSION = "scenes/0.1"
# loudest plausible level of each class at 1 m (dB SPL, assumed): caps the sampled SNR so a far, quiet source stays quiet
SOURCE_MAX_DB_SPL_AT_1M = {"fence_rattle": 88, "cutting": 105, "footsteps": 72, "voice": 88, "vehicle": 90, "drone": 82,
                           "glass_break": 100, "dog_bark": 100, "impact": 102}


def _pick(rng, d):
    k = list(d); p = np.array([d[x] for x in k], float); return k[int(rng.choice(len(k), p=p / p.sum()))]


def air_absorb(sig, fs, dist):
    if dist < 5:
        return sig
    n = len(sig); f = np.fft.rfftfreq(n, 1 / fs); a = np.interp(f, ISO_F, ISO_DB_PER_KM) * dist / 1000.0
    return np.fft.irfft(np.fft.rfft(sig) * 10 ** (-a / 20), n)


def maekawa(sig, fs, delta_m):
    n = len(sig); f = np.fft.rfftfreq(n, 1 / fs); N = 2 * delta_m * f / A.C
    att = np.minimum(10 * np.log10(3 + 20 * N), 24.0)
    return np.fft.irfft(np.fft.rfft(sig) * 10 ** (-att / 20), n)


def fdelay(s, D, chunk=65536):
    """y[i] = s(i - D[i]) with a 16-tap Hann-windowed sinc; D in samples (may vary per sample)."""
    N = len(D); out = np.zeros(N); k = np.arange(-7, 9)
    for a in range(0, N, chunk):
        b = min(N, a + chunk); idx = np.arange(a, b) - D[a:b]; i0 = np.floor(idx).astype(np.int64); fr = idx - i0
        pos = i0[:, None] + k[None, :]; x = k[None, :] - fr[:, None]
        h = np.sinc(x) * (0.5 + 0.5 * np.cos(np.pi * x / 8.5))
        ok = (pos >= 0) & (pos < len(s))
        out[a:b] = (np.where(ok, s[np.clip(pos, 0, len(s) - 1)], 0.0) * h).sum(1)
    return out


def _images(p, ground_R, wall):
    """[(position(s), amplitude factor, name)] for the direct path, the ground image and the wall image(s)."""
    g = p * np.array([1, 1, -1.0])
    out = [(p, 1.0, "direct"), (g, ground_R, "ground")]
    if wall:
        nvec = np.array(wall["normal"]); d = wall["offset_m"]
        def mirror(q):
            return q - 2 * ((q @ nvec) - d)[..., None] * nvec if q.ndim > 1 else q - 2 * ((q @ nvec) - d) * nvec
        out.append((mirror(p), wall["R"], "wall"))
    return out


def render_point(sig, fs, pos, mics, ground_R, wall=None, occl_delta=None):
    """sig: (L,) source signal. pos: (3,) static or (L, 3) per sample. -> (L + tail, 4), aligned so the direct sound
    reaches the array centre at sample 0 of the event (the reference delay is the one at the event's start)."""
    centre = mics.mean(0); moving = np.ndim(pos) == 2
    p0 = pos[0] if moving else pos
    ref = np.linalg.norm(p0 - centre) / A.C * fs
    dist_med = float(np.median(np.linalg.norm((pos if moving else pos[None]) - centre, axis=1)))
    s = air_absorb(sig, fs, dist_med)
    s_occ = maekawa(s, fs, occl_delta) if occl_delta else s
    tail = int(0.15 * fs) + (int(abs(np.linalg.norm(pos[-1] - centre) - np.linalg.norm(p0 - centre)) / A.C * fs) + 64 if moving else 0)
    L = len(sig) + tail; out = np.zeros((L, mics.shape[0]))
    for P, amp, name in _images(pos, ground_R, wall):
        src = s_occ if (occl_delta and name != "wall") else s
        if moving:
            Pp = np.vstack([P, np.repeat(P[-1:], tail, 0)]); ss = np.concatenate([src, np.zeros(tail)])
            for m in range(mics.shape[0]):
                d = np.linalg.norm(Pp - mics[m], axis=1)
                out[:, m] += amp * fdelay(ss, d / A.C * fs - ref) / np.maximum(d, 0.1)
        else:
            ss = np.concatenate([src, np.zeros(tail)]); X = np.fft.rfft(ss); f = np.fft.rfftfreq(L, 1 / fs)
            for m in range(mics.shape[0]):
                d = float(np.linalg.norm(P - mics[m])); dl = d / A.C * fs - ref
                if dl > tail - 32:   # a reflection that arrives after the tail window adds nothing audible here
                    continue
                out[:, m] += amp * np.fft.irfft(X * np.exp(-2j * np.pi * f * dl / fs), L) / max(d, 0.1)
    return out


def render_pra(sig, fs, pos, mics, ground_R, wall):
    """pyroomacoustics image sources (order 2) for a static source next to one wall: a large box whose floor is the
    ground and one face is the wall; the other faces absorb 99 % of the energy (open air). Same alignment as render_point."""
    import pyroomacoustics as pra
    nvec = np.array(wall["normal"]); ang = math.atan2(nvec[1], nvec[0]); c, s_ = math.cos(-ang), math.sin(-ang)
    R = np.array([[c, -s_, 0], [s_, c, 0], [0, 0, 1]])
    P = pos @ R.T; M = mics @ R.T; xw = wall["offset_m"]
    span = max(np.abs(P[:2]).max(), np.abs(M[:, :2]).max()) + 15; H = max(P[2], M[:, 2].max()) + 10
    shift = np.array([span, span, 0.0]); dims = [xw + span, 2 * span, H]
    open_ = pra.Material(0.99); mats = {"east": pra.Material(1 - wall["R"] ** 2), "west": open_, "north": open_, "south": open_,
                                         "ceiling": open_, "floor": pra.Material(1 - ground_R ** 2)}
    room = pra.ShoeBox(dims, fs=fs, materials=mats, max_order=2, air_absorption=True)
    room.add_source(list(P + shift), signal=sig); room.add_microphone_array((M + shift).T)
    room.simulate()
    y = room.mic_array.signals.T
    d0 = np.linalg.norm(pos - mics.mean(0)); lag = int(round(d0 / A.C * fs + pra.constants.get("frac_delay_length") // 2))
    L = len(sig) + int(0.15 * fs); y = y[lag:lag + L]
    return np.vstack([y, np.zeros((max(0, L - len(y)), y.shape[1]))])   # overall scale does not matter: events are set by SNR


def _event_signal(rng, cls, n, fs, bank, p_real):
    if bank and bank.get(cls) and rng.random() < p_real:
        c = bank[cls][int(rng.integers(len(bank[cls])))]; x = np.asarray(c["audio"], float)
        if len(x) > n:   # the loudest window of the clip: open-set labels are clip-level, so skip the quiet parts
            cs = np.concatenate([[0.0], np.cumsum(x ** 2)]); e = cs[n:] - cs[:-n]
            i = int(np.argmax(e)); x = x[i:i + n]
        x = x / (np.sqrt(np.mean(x ** 2)) + 1e-9)
        src = {"source": f"fsd50k:{c['id']}", "license": c.get("license"), "uploader": c.get("uploader")}
    else:
        x = S.synth("event", cls, rng, n, fs); src = {"source": "procedural", "license": "generated (no licence needed)"}
    f = min(len(x) // 4, int(0.01 * fs))
    if f > 1:
        x[:f] *= np.linspace(0, 1, f); x[-f:] *= np.linspace(1, 0, f)
    return x, src


def _bed_signal(rng, name, n, fs, bank, p_real):
    """A bed recording from the open set (looped with a crossfade to fill n samples), else the procedural one."""
    key = "bed:" + name
    if bank and bank.get(key) and rng.random() < p_real:
        c = bank[key][int(rng.integers(len(bank[key])))]; x = np.asarray(c["audio"], float); x = x[int(rng.integers(max(1, len(x) // 2))):]
        if len(x) < fs // 2:
            x = np.asarray(c["audio"], float)
        out = np.zeros(n); i = 0; xf = int(0.05 * fs)
        while i < n:
            seg = x[: n - i].copy()
            if i and len(seg) > xf:
                seg[:xf] *= np.linspace(0, 1, xf)
            out[i:i + len(seg)] += seg; i += max(1, len(seg) - xf)
        return out / (np.sqrt(np.mean(out ** 2)) + 1e-9), {"source": f"fsd50k:{c['id']}", "license": c.get("license"), "uploader": c.get("uploader")}
    return S.synth("bed", name, rng, n, fs), {"source": "procedural"}


def _neg_signal(rng, kind, n, fs, bank, p_real):
    """(signal, source) for a hard-negative kind, or (None, None) when no clip is available. Bank first (same
    loudest-window rule as events); procedural fallback for the kinds the synth knows. Animal/machinery have no
    procedural sound, so without a bank clip that kind is skipped for this clip rather than invented."""
    spec = SC.HARD_NEGATIVES[kind]; key = spec["bank"]
    if key and bank and bank.get(key) and rng.random() < p_real:
        c = bank[key][int(rng.integers(len(bank[key])))]; x = np.asarray(c["audio"], float)
        if len(x) > n:
            cs = np.concatenate([[0.0], np.cumsum(x ** 2)]); e = cs[n:] - cs[:-n]
            i = int(np.argmax(e)); x = x[i:i + n]
        x = x / (np.sqrt(np.mean(x ** 2)) + 1e-9)
        src = {"source": f"fsd50k:{c['id']}", "license": c.get("license"), "uploader": c.get("uploader")}
    elif kind == "drone":
        x, src = S.synth("event", "drone", rng, n, fs), {"source": "procedural", "license": "generated (no licence needed)"}
    elif key == "bed:rain":
        x, src = S.synth("bed", "rain", rng, n, fs), {"source": "procedural"}
    elif key == "bed:wind":
        x, src = S.synth("bed", "wind", rng, n, fs), {"source": "procedural"}
    elif key in ("footsteps", "vehicle"):
        x, src = S.synth("event", key, rng, n, fs), {"source": "procedural", "license": "generated (no licence needed)"}
    else:
        return None, None
    f = min(len(x) // 4, int(0.01 * fs))
    if f > 1:
        x[:f] *= np.linspace(0, 1, f); x[-f:] *= np.linspace(1, 0, f)
    return x, src


def _trajectory(rng, spec, fs, n):
    r = rng.uniform(*spec["range"]); h = rng.uniform(*spec["height"])
    if spec.get("bearing") == "out_of_camera":
        az = rng.uniform(SC.CAMERA_HALF_FOV_DEG, 360 - SC.CAMERA_HALF_FOV_DEG)
    else:
        az = rng.uniform(0, 360)
    p0 = np.array([r * math.cos(math.radians(az)), r * math.sin(math.radians(az)), h])
    mo = spec.get("motion", "static"); v = np.zeros(3)
    if mo == "walk":
        th = rng.uniform(0, 2 * math.pi); v = rng.uniform(0.8, 1.6) * np.array([math.cos(th), math.sin(th), 0])
    elif mo == "approach":
        u = -p0.copy(); u[2] = 0; u /= np.linalg.norm(u) + 1e-9; v = rng.uniform(*spec["speed"]) * u
    elif mo == "fly":
        th = rng.uniform(0, 2 * math.pi); v = rng.uniform(*spec["speed"]) * np.array([math.cos(th), math.sin(th), 0])
    if mo == "static":
        return p0, v, p0
    t = np.arange(n) / fs
    return p0, v, p0[None, :] + t[:, None] * v[None, :]


def _az_el(p, centre):
    d = p - centre; az = math.degrees(math.atan2(d[1], d[0])) % 360
    el = math.degrees(math.atan2(d[2], math.hypot(d[0], d[1]))); return az, el, math.hypot(d[0], d[1])


def _field_noise(rng, noise_bank, n):
    """One excerpt from a training-only noise bank. Returns (mono float32 of length n, manifest fields)."""
    idx_path = os.path.join(noise_bank, "index.json")
    if not hasattr(_field_noise, "_idx") or _field_noise._idx[0] != idx_path:
        _field_noise._idx = (idx_path, json.load(open(idx_path)))
    idx = _field_noise._idx[1]
    row = idx["clips"][int(rng.integers(len(idx["clips"])))]
    y = np.load(os.path.join(noise_bank, row["file"])).astype(np.float32) / 32768.0
    if len(y) < n:
        y = np.tile(y, int(np.ceil(n / max(len(y), 1))))[:n]
    elif len(y) > n:
        i = int(rng.integers(0, len(y) - n + 1)); y = y[i:i + n]
    y = y / (np.sqrt(np.mean(y ** 2)) + 1e-9)
    return y, {"name": "field_noise", "kind": "diffuse", "source": "demand:" + row["scene"], "license": idx.get("license"),
               "scene": row["scene"], "citation": idx.get("citation")}


# Quieter beds at dusk and night. These offsets are assumed, not measured. The event keeps its
# physical level, so the signal-to-noise ratio rises by the same amount. The ±6 dB sweep is how
# far that assumption can move before anyone treats the night edge as a measurement.
LIGHT_BED_DB = {"day": 0.0, "dusk": -4.0, "night": -10.0}
BED_OFFSET_LABEL = "ASSUMED"
BED_OFFSET_SWEEP_DB = (-6.0, 0.0, 6.0)


def bed_false_alarm_sweep(threshold, rates=None, budget_per_h=1.0):
    """Background false alarms per hour at the patrol threshold, on the assumed ±6 dB bed shifts.

    `rates` maps a shift in dB to false alarms per hour. A missing shift stays unscored.
    A point above the budget says the threshold is not tuned until there is real site audio.
    """
    given = {} if rates is None else {float(k): float(v) for k, v in rates.items() if v is not None}
    points = []
    for shift in BED_OFFSET_SWEEP_DB:
        rate = given.get(float(shift))
        points.append({"shift_db": float(shift), "false_alarms_per_h": None if rate is None else round(rate, 4), "label": "ASSUMED"})
    scored = [p for p in points if p["false_alarms_per_h"] is not None]
    over = any(p["false_alarms_per_h"] > budget_per_h for p in scored)
    out = {"label": "ASSUMED", "threshold": threshold, "budget_per_h": budget_per_h, "points": points}
    if not scored:
        out["numeric"] = "pending"
        out["note"] = "The numeric sweep waits until the saved background clips are available."
    elif over:
        out["note"] = "A point is above 1 per hour. The threshold is not tuned until there is real site audio."
    elif len(scored) < len(points):
        out["numeric"] = "partial"
        out["note"] = "Scored shifts are ASSUMED. Shifts without clips stay pending."
    else:
        out["note"] = "Every assumed bed shift was scored. The rates stay ASSUMED until there is real site audio."
    return out


def bed_offset_sweep():
    """Nominal assumed offsets, and the same offsets moved by ±6 dB."""
    levels = {}
    for light, nominal in LIGHT_BED_DB.items():
        if light == "day":
            continue
        levels[light] = [nominal + shift for shift in BED_OFFSET_SWEEP_DB]
    return {"label": BED_OFFSET_LABEL, "nominal_db": dict(LIGHT_BED_DB),
            "sweep_db": list(BED_OFFSET_SWEEP_DB), "levels_db": levels}


def make_clip(seed, duration_s=5.0, kind="event", fs=A.FS, bank=None, p_real=0.7, engine="auto", geometry=A.DEFAULT_GEOMETRY,
              channel_params=None, max_events=2, trap=None, snr_range=(-10.0, 25.0), hard_neg_share=0.0, hard_neg_kinds=None,
              noise_bank=None, noise_share=0.0, tod=None, bed_shift_db=0.0):
    """-> (x (n, 4) float32, manifest dict, labels dict(active (T, C) uint8, azimuth_deg (T, C) float32)).
    kind 'event': 1 to max_events target events over a bed; kind 'background': a false-alarm trap, no target event.
    hard_neg_share: share of 'event' clips that also get one hard-negative source (a confusable sound rendered as a
    localised source but labelled as background; see SC.HARD_NEGATIVES). Training only: callers must pass 0 for
    val/test/background splits, and render_split enforces it. hard_neg_kinds: the kinds to draw from (default all);
    an unknown kind raises ValueError. A negative never touches the active labels."""
    if hard_neg_kinds is not None:
        unknown = sorted(set(hard_neg_kinds) - set(SC.HARD_NEGATIVES))
        if unknown:
            raise ValueError(f"unknown hard-negative kind(s): {unknown}; known: {sorted(SC.HARD_NEGATIVES)}")
    rng = np.random.default_rng(seed); n = int(round(duration_s * fs))
    ch = A.ChannelModel(geometry, channel_params, seed=seed + 7)
    mics = ch.mic_world(); centre = mics.mean(0)
    ground = _pick(rng, SC.GROUND); gR = ch.p["ground_reflection"][ground]
    wall = None
    if rng.random() < 0.3:   # a building wall beside the rover
        th = rng.uniform(0, 2 * math.pi); dw = rng.uniform(2, 15)
        wall = {"normal": [math.cos(th), math.sin(th), 0.0], "offset_m": dw, "R": 0.8, "distance_m": round(dw, 2), "bearing_deg": round(math.degrees(th) % 360, 1)}
    if kind == "background":
        trap = trap or str(rng.choice(sorted(SC.TRAPS)))
        T = SC.TRAPS[trap]; rover = str(rng.choice(T["rover"])); wind = str(rng.choice(T["wind"])); bed_names = list(T["beds"])
    else:
        rover = _pick(rng, SC.ROVER_STATES); wind = _pick(rng, SC.WIND)
        bed_names = list(rng.choice(sorted(SC.BEDS), size=int(rng.integers(1, 4)), replace=False))
    man = {"schema": "fsp.audio-scene/0.1", "generator": GENERATOR_VERSION, "seed": int(seed), "kind": kind, "trap": trap if kind == "background" else None,
           "duration_s": duration_s, "fs": fs, "label": "SIM", "geometry": geometry if isinstance(geometry, str) else "file",
           "channel": {"gain_db": [round(float(g), 2) for g in ch.gain_db], "skew_us": [round(float(s) * 1e6, 2) for s in ch.skew_s],
                       "mount_height_m": ch.p["mount_height_m"], "sources": "assumed unless listed in channel_sources"},
           "channel_sources": {k: v for k, v in ch.sources.items() if v != "assumed"},
           "site": {"ground": ground, "ground_reflection": gR, "wall": wall}, "rover_state": rover, "wind": wind, "beds": [], "events": [],
           "hard_negatives": []}
    bed = np.zeros((n, 4))
    for b in bed_names:
        spec = SC.BEDS[b]; lev = rng.uniform(*spec["level"]); sub = np.zeros((n, 4)); info = {"name": b, "kind": spec["kind"], "level_db_spl": round(lev, 1), "source": "procedural"}
        if spec["kind"] == "diffuse":
            K = 8
            for k in range(K):
                th = rng.uniform(0, 2 * math.pi); p = np.array([60 * math.cos(th), 60 * math.sin(th), rng.uniform(1, 8)])
                sig, src = _bed_signal(np.random.default_rng(rng.integers(1 << 31)), b, n, fs, bank, p_real)
                sub += render_point(sig, fs, p, mics, gR, None)[:n]; info.setdefault("clips", []).append(src["source"])
        elif spec["kind"] == "point":
            r = rng.uniform(*spec["range"]); th = rng.uniform(0, 2 * math.pi); p = np.array([r * math.cos(th), r * math.sin(th), rng.uniform(*spec["height"])])
            sig, src = _bed_signal(rng, b, n, fs, bank, p_real); info.update(src)
            sub = render_point(sig, fs, p, mics, gR, wall)[:n]; info["azimuth_deg"] = round(math.degrees(th) % 360, 1)
        else:   # moving (aircraft)
            r = rng.uniform(*spec["range"]); th = rng.uniform(0, 2 * math.pi); h = rng.uniform(*spec["height"]); sp = rng.uniform(*spec["speed"])
            p0 = np.array([r * math.cos(th), r * math.sin(th), h]); ph = rng.uniform(0, 2 * math.pi); v = sp * np.array([math.cos(ph), math.sin(ph), 0])
            P = p0[None] + (np.arange(n) / fs)[:, None] * v[None]
            sig, src = _bed_signal(rng, b, n, fs, bank, p_real); info.update(src)
            sub = render_point(sig, fs, P, mics, gR, None)[:n]
        sub *= A.spl_to_amp(lev, ch.p["dbfs_at_94_db_spl"]) / (np.sqrt(np.mean(sub ** 2)) + 1e-12)
        bed += sub; man["beds"].append(info)
    light = tod if tod in LIGHT_BED_DB else "day"
    bed_db = LIGHT_BED_DB[light] + float(bed_shift_db)
    man["tod"] = light
    man["bed_offset_db"] = bed_db
    man["bed_offset_label"] = BED_OFFSET_LABEL
    man["bed_offset_nominal_db"] = LIGHT_BED_DB[light]
    man["bed_offset_sweep_db"] = list(BED_OFFSET_SWEEP_DB)
    if bed_db:
        bed *= 10 ** (bed_db / 20.0)
    # what everything except the events sounds like at the microphones (same noise draws as the final mix)
    noise_only = ch.apply(bed, fs, rover, wind, np.random.default_rng(seed + 11))
    ev_sum = np.zeros((n, 4)); T_frames = int(round(duration_s / HOP_S)); C = len(SC.CLASSES)
    active = np.zeros((T_frames, C), np.uint8); azim = np.zeros((T_frames, C), np.float32); loud = np.full((T_frames, C), -1e9)
    if kind == "event":
        n_ev = 1 + int(rng.random() < 0.35) if max_events > 1 else 1
        by_cls = SC.by_class(); used = []
        tries = 0
        while len(man["events"]) < n_ev and tries < 10:
            tries += 1
            cls = str(rng.choice(SC.CLASSES)); scen = str(rng.choice(by_cls[cls])); spec = SC.EVENTS[scen]
            dur = min(rng.uniform(*spec["dur"]), duration_s - 0.3); on = rng.uniform(0, duration_s - dur)
            if any(u[0] == cls and on < u[2] and u[1] < on + dur for u in used):
                continue
            L = int(dur * fs); sig, src = _event_signal(rng, cls, L, fs, bank, p_real)
            L = len(sig); dur = L / fs
            p0, v, P = _trajectory(rng, spec, fs, L)
            occl = rng.uniform(0.5, 5.0) if rng.random() < spec.get("occluded", 0.0) else None
            eng = "freefield"
            same_side = wall is not None and np.ndim(P) == 1 and float(np.dot(P, wall["normal"])) < wall["offset_m"] - 0.5
            if engine in ("auto", "pra") and same_side and not occl:
                try:
                    import pyroomacoustics  # noqa: F401
                    y = render_pra(sig, fs, P, mics, gR, wall); eng = "pyroomacoustics"
                except ImportError:
                    y = render_point(sig, fs, P, mics, gR, wall)
            else:
                y = render_point(sig, fs, P, mics, gR, wall, occl)
            i0 = int(on * fs); m = min(len(y), n - i0); seg = np.zeros((n, 4)); seg[i0:i0 + m] = y[:m]
            a, b = i0, min(n, i0 + L)
            p_ev = np.mean(seg[a:b] ** 2); p_bg = np.mean(noise_only[a:b] ** 2)
            snr = float(rng.uniform(*snr_range)) - bed_db; g = math.sqrt(p_bg * 10 ** (snr / 10) / max(p_ev, 1e-20))
            r_ev = max(1.0, float(np.linalg.norm((P if np.ndim(P) == 1 else P[0]) - centre)))
            spl_cap = SOURCE_MAX_DB_SPL_AT_1M[cls] - 20 * math.log10(r_ev)   # a source cannot be louder than it physically gets
            g_cap = A.spl_to_amp(spl_cap, ch.p["dbfs_at_94_db_spl"]) / math.sqrt(max(p_ev, 1e-20))
            capped = g > g_cap
            if capped:
                g = g_cap; snr = 10 * math.log10(max(p_ev * g * g, 1e-30) / max(p_bg, 1e-30))
            if snr < -20:   # inaudible under everything else at the array: not an event this array could ever report
                man.setdefault("dropped_inaudible", []).append({"cls": cls, "scenario": scen, "snr_db": round(snr, 1), "range_m": round(r_ev, 1)}); continue
            seg *= g; ev_sum += seg
            az0, el0, r0 = _az_el(P if np.ndim(P) == 1 else P[0], centre); az1, el1, r1 = _az_el(P if np.ndim(P) == 1 else P[-1], centre)
            lev_spl = round(20 * math.log10(max(math.sqrt(p_ev) * g, 1e-12)) - ch.p["dbfs_at_94_db_spl"] + 94.0, 1)
            man["events"].append({"cls": cls, "scenario": scen, "onset_s": round(on, 3), "offset_s": round(on + dur, 3), "snr_db": round(snr, 2), "snr_capped_by_source_level": bool(capped),
                                  "level_db_spl_at_array": lev_spl, "range_m": round(r0, 2), "range_end_m": round(r1, 2), "azimuth_deg": round(az0, 2),
                                  "azimuth_end_deg": round(az1, 2), "elevation_deg": round(el0, 2), "speed_mps": round(float(np.linalg.norm(v)), 2),
                                  "motion": spec.get("motion", "static"), "occluded": bool(occl), "occlusion_detour_m": round(occl, 2) if occl else None,
                                  "engine": eng, **src})
            used.append((cls, on, on + dur))
            ci = SC.CLASSES.index(cls)
            for t in range(T_frames):
                tc = (t + 0.5) * HOP_S
                if on <= tc <= on + dur and snr > loud[t, ci]:
                    k = min(L - 1, int((tc - on) * fs)); pp = P if np.ndim(P) == 1 else P[k]
                    active[t, ci] = 1; azim[t, ci] = _az_el(pp, centre)[0]; loud[t, ci] = snr
    # hard negatives (training only): one confusable source, audible, labelled as background. It goes into the mix
    # through the same propagation as an event, but never touches the active labels or the azimuth labels.
    if kind == "event" and hard_neg_share and rng.random() < hard_neg_share:
        kinds = list(hard_neg_kinds) if hard_neg_kinds is not None else sorted(SC.HARD_NEGATIVES)
        kind_n = str(rng.choice(kinds)); spec_n = SC.HARD_NEGATIVES[kind_n]
        dur_n = min(rng.uniform(*spec_n.get("dur", (1.0, 4.0))), duration_s - 0.3); on_n = rng.uniform(0, duration_s - dur_n)
        sig_n, src_n = _neg_signal(rng, kind_n, int(dur_n * fs), fs, bank, p_real)
        if sig_n is not None:
            dur_n = len(sig_n) / fs
            r_n = rng.uniform(*spec_n["range"]); h_n = rng.uniform(*spec_n["height"]); az_n = rng.uniform(0, 360)
            p_n = np.array([r_n * math.cos(math.radians(az_n)), r_n * math.sin(math.radians(az_n)), h_n])
            motion_n = spec_n.get("motion", "static")
            if motion_n == "pass":
                # distant traffic passing by, not approaching: tangential motion, so the bearing drifts while the
                # range never shrinks. A static far vehicle would be indistinguishable from an approaching vehicle
                # event at the same range and SNR (see scenarios.HARD_NEGATIVES); the pass is what separates them.
                u_n = p_n.copy(); u_n[2] = 0; u_n /= np.linalg.norm(u_n) + 1e-9
                tang_n = np.array([-u_n[1], u_n[0], 0.0]); v_n = rng.uniform(*spec_n["speed"]) * tang_n
                t_n = np.arange(len(sig_n)) / fs; P_n = p_n[None, :] + t_n[:, None] * v_n[None, :]
                y_n = render_point(sig_n, fs, P_n, mics, gR, wall)
                az_end_n, _, r_end_n = _az_el(P_n[-1], centre)
            elif motion_n == "static":
                v_n = np.zeros(3); az_end_n, r_end_n = az_n, r_n
                y_n = render_point(sig_n, fs, p_n, mics, gR, wall)
            else:
                raise ValueError(f"unknown hard-negative motion: {motion_n!r}")
            i0_n = int(on_n * fs); m_n = min(len(y_n), n - i0_n); seg_n = np.zeros((n, 4)); seg_n[i0_n:i0_n + m_n] = y_n[:m_n]
            a_n, b_n = i0_n, min(n, i0_n + len(sig_n))
            p_ev_n = np.mean(seg_n[a_n:b_n] ** 2); p_bg_n = np.mean(noise_only[a_n:b_n] ** 2)
            snr_n = float(rng.uniform(*spec_n["snr"])); g_n = math.sqrt(p_bg_n * 10 ** (snr_n / 10) / max(p_ev_n, 1e-20))
            g_cap_n = A.spl_to_amp(spec_n["cap_db_spl_at_1m"] - 20 * math.log10(max(r_n, 1.0)), ch.p["dbfs_at_94_db_spl"]) / math.sqrt(max(p_ev_n, 1e-20))
            capped_n = g_n > g_cap_n
            if capped_n:
                g_n = g_cap_n; snr_n = 10 * math.log10(max(p_ev_n * g_n * g_n, 1e-30) / max(p_bg_n, 1e-30))
            if snr_n >= -20:   # inaudible under everything else: not a negative this array could ever be tempted by
                seg_n *= g_n; ev_sum += seg_n
                man["hard_negatives"].append({"kind": kind_n, "onset_s": round(on_n, 3), "offset_s": round(on_n + dur_n, 3),
                                              "snr_db": round(snr_n, 2), "snr_capped_by_source_level": bool(capped_n),
                                              "range_m": round(r_n, 2), "range_end_m": round(float(r_end_n), 2),
                                              "azimuth_deg": round(az_n, 2), "azimuth_end_deg": round(float(az_end_n), 2),
                                              "motion": motion_n, "speed_mps": round(float(np.linalg.norm(v_n)), 2), **src_n})
    # Field noise is added after the labels are fixed, so it cannot create or erase an event. Training clips only.
    if noise_bank and noise_share and rng.random() < noise_share:
        y_n, meta = _field_noise(rng, noise_bank, n)
        sub = np.zeros((n, 4))
        for _k in range(4):
            th = rng.uniform(0, 2 * math.pi)
            p = np.array([40 * math.cos(th), 40 * math.sin(th), rng.uniform(1, 6)])
            sub += render_point(y_n, fs, p, mics, gR, None)[:n]
        lev = float(rng.uniform(35, 62))
        sub *= A.spl_to_amp(lev, ch.p["dbfs_at_94_db_spl"]) / (np.sqrt(np.mean(sub ** 2)) + 1e-12)
        ev_sum += sub
        man["beds"].append({**meta, "level_db_spl": round(lev, 1)})
    x = ch.apply(bed + ev_sum, fs, rover, wind, np.random.default_rng(seed + 11)).astype(np.float32)
    lab = {"active": active, "azimuth_deg": azim}
    man["labels_sha256"] = hashlib.sha256(active.tobytes() + np.round(azim, 1).tobytes()).hexdigest()
    return x, man, lab


def manifest_sha256(manifests):
    """The test set's fingerprint: canonical JSON of every clip manifest, in order."""
    h = hashlib.sha256()
    for m in manifests:
        h.update(json.dumps(m, sort_keys=True, separators=(",", ":")).encode())
    return h.hexdigest()
