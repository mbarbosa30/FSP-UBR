"""Procedurally synthesised sounds: the offline fallback set (tests run without downloads) and the classes no open set
covers well (a small drone). Each function returns a mono float signal of n samples at fs, unit-ish RMS over its active
part, deterministic for a given numpy Generator. These are caricatures with the right time-frequency structure (tonal,
impulsive, periodic, broadband), not recordings: the dataset card marks every clip 'procedural' or its open-set id.
"""
import math

import numpy as np


def _norm(x):
    s = float(np.sqrt(np.mean(x[np.abs(x) > 1e-6] ** 2))) if np.any(np.abs(x) > 1e-6) else 1.0
    return x / max(s, 1e-12)


def _bp(rng, n, fs, lo, hi, slope=0.0):
    X = np.fft.rfft(rng.standard_normal(n)); f = np.fft.rfftfreq(n, 1 / fs)
    g = ((f >= lo) & (f <= hi)) * (np.maximum(f, 1) / max(lo, 1)) ** (slope / 6.02)
    return np.fft.irfft(X * g, n)


def _decay(n, fs, tau):
    return np.exp(-np.arange(n) / (tau * fs))


def _place(n, burst, at):
    y = np.zeros(n); at = max(0, min(at, n - 1)); m = min(len(burst), n - at); y[at:at + m] += burst[:m]; return y


def _resonant_hit(rng, fs, freqs, tau, L):
    t = np.arange(L) / fs
    return sum(rng.uniform(0.4, 1.0) * np.sin(2 * np.pi * f * t + rng.uniform(0, 6.28)) * np.exp(-t / (tau * rng.uniform(0.6, 1.4))) for f in freqs)


# ---------------------------------------------------------------- events (target classes)
def fence_rattle(rng, n, fs):
    """Chain-link / mesh rattle: bursts of metallic resonant hits (someone climbing or shaking a fence)."""
    y = np.zeros(n); base = rng.uniform(700, 1500, 4); t = 0
    while t < n:
        L = int(0.12 * fs); hit = _resonant_hit(rng, fs, base * rng.uniform(0.95, 1.05, 4), 0.03, L) + 0.3 * _bp(rng, L, fs, 1500, 6000) * _decay(L, fs, 0.01)
        y += _place(n, hit, t); t += int(rng.uniform(0.04, 0.25) * fs)
    return _norm(y)


def cutting(rng, n, fs):
    """Angle grinder / saw: a high whine with harmonics plus broadband hiss, wavering under load."""
    t = np.arange(n) / fs; f0 = rng.uniform(250, 600) * (1 + 0.05 * np.sin(2 * np.pi * rng.uniform(0.3, 1.5) * t))
    ph = 2 * np.pi * np.cumsum(f0) / fs
    y = sum((0.6 ** k) * np.sin(k * ph) for k in range(1, 10)) + 0.8 * _bp(rng, n, fs, 2000, 7000)
    return _norm(y * (0.7 + 0.3 * np.abs(np.sin(2 * np.pi * rng.uniform(0.5, 2) * t))))


def footsteps(rng, n, fs):
    """Steps on gravel: crunchy noise bursts at walking cadence."""
    y = np.zeros(n); step = rng.uniform(0.45, 0.65); t = rng.uniform(0, step)
    while t * fs < n:
        L = int(rng.uniform(0.08, 0.16) * fs); b = _bp(rng, L, fs, 300, 6000, -2) * _decay(L, fs, 0.03)
        crunch = (rng.random(L) < 0.08) * rng.standard_normal(L) * _decay(L, fs, 0.05)
        y += _place(n, b + 2 * crunch, int(t * fs)); t += step * rng.uniform(0.9, 1.1)
    return _norm(y)


def voice(rng, n, fs):
    """Voice present: a glottal pulse train through moving formants, in syllable-like bursts. No words: this class only
    ever means 'a human voice is present', never what is said."""
    t = np.arange(n) / fs; f0 = rng.uniform(95, 240) * (1 + 0.08 * np.sin(2 * np.pi * rng.uniform(2, 5) * t))
    ph = np.cumsum(f0) / fs; src = (np.diff(np.floor(ph), prepend=0) > 0).astype(float)
    y = np.zeros(n); X = np.fft.rfft(src); f = np.fft.rfftfreq(n, 1 / fs)
    for F, B in ((rng.uniform(500, 800), 90), (rng.uniform(1000, 1800), 120), (rng.uniform(2300, 3000), 160)):
        y += np.fft.irfft(X / (1 + ((f - F) / B) ** 2), n)
    syl = np.zeros(n); k = 0
    while k < n:
        L = int(rng.uniform(0.12, 0.3) * fs); syl[k:k + L] = np.hanning(min(L, n - k) * 2)[:min(L, n - k)] if rng.random() < 0.8 else 0; k += L + int(rng.uniform(0.02, 0.15) * fs)
    return _norm(y * syl)


def vehicle(rng, n, fs):
    """Engine harmonics + tyre/road noise (a car or van, engine idling to low gear)."""
    t = np.arange(n) / fs; f0 = rng.uniform(25, 60) * (1 + 0.1 * np.sin(2 * np.pi * 0.2 * t))
    ph = 2 * np.pi * np.cumsum(f0) / fs
    eng = sum((0.75 ** k) * np.sin(k * ph + k) for k in range(1, 14))
    return _norm(eng / (np.std(eng) + 1e-9) + 0.7 * _bp(rng, n, fs, 80, 3000, -4) / 1.0)


def drone(rng, n, fs):
    """Small multirotor: four rotors' blade-pass tones, slightly detuned and beating, plus broadband buzz."""
    t = np.arange(n) / fs; y = np.zeros(n)
    for r in range(4):
        f = rng.uniform(170, 260) * (1 + 0.02 * np.sin(2 * np.pi * rng.uniform(0.1, 0.6) * t + r))
        ph = 2 * np.pi * np.cumsum(f) / fs; y += sum((0.65 ** k) * np.sin(k * ph + r) for k in range(1, 12))
    return _norm(y / 4 + 0.4 * _bp(rng, n, fs, 1000, 7000))


def glass_break(rng, n, fs):
    """Breaking glass: an impulsive crack, then a shower of high ringing fragments."""
    y = np.zeros(n); L = int(0.03 * fs)
    y += _place(n, rng.standard_normal(L) * _decay(L, fs, 0.004) * 3, 0)
    for _ in range(rng.integers(15, 40)):
        Lh = int(0.06 * fs); y += _place(n, _resonant_hit(rng, fs, rng.uniform(2500, 7500, 3), 0.015, Lh) * rng.uniform(0.2, 1), int(rng.exponential(0.25) * fs))
    return _norm(y)


def dog_bark(rng, n, fs):
    """Barks: short harmonic bursts with a noisy onset, in a series."""
    y = np.zeros(n); t = 0.0
    while t * fs < n:
        L = int(rng.uniform(0.12, 0.25) * fs); tt = np.arange(L) / fs; f0 = rng.uniform(350, 700) * (1 - 0.3 * tt / tt[-1])
        ph = 2 * np.pi * np.cumsum(f0) / fs; b = sum((0.6 ** k) * np.sin(k * ph) for k in range(1, 8)) * np.hanning(L) + 0.3 * rng.standard_normal(L) * _decay(L, fs, 0.02)
        y += _place(n, b, int(t * fs)); t += rng.uniform(0.3, 0.9)
    return _norm(y)


def impact(rng, n, fs):
    """A gate or door banging: low thud, a metallic ring, and a rattle."""
    L = int(0.6 * fs); tt = np.arange(L) / fs
    thud = np.sin(2 * np.pi * rng.uniform(60, 140) * tt) * np.exp(-tt / 0.05)
    ring = _resonant_hit(rng, fs, rng.uniform(300, 1800, 4), 0.12, L) * 0.5
    y = _place(n, thud * 2 + ring + 0.5 * rng.standard_normal(L) * _decay(L, fs, 0.006), 0)
    if rng.random() < 0.5:
        y += 0.6 * _place(n, thud + ring, int(rng.uniform(0.3, 0.8) * fs))
    return _norm(y)


# ---------------------------------------------------------------- background beds and false-alarm traps (no label)
def bed_rain(rng, n, fs):
    drops = (rng.random(n) < rng.uniform(0.002, 0.02)) * rng.standard_normal(n)
    return _norm(np.convolve(drops, _decay(int(0.004 * fs), fs, 0.001), "same") + 0.5 * _bp(rng, n, fs, 500, 7000))


def bed_traffic(rng, n, fs):
    t = np.arange(n) / fs
    return _norm(_bp(rng, n, fs, 30, 1500, -6) * (1 + 0.3 * np.sin(2 * np.pi * rng.uniform(0.02, 0.1) * t)))


def bed_birds(rng, n, fs):
    y = np.zeros(n)
    for _ in range(rng.integers(3, 15)):
        L = int(rng.uniform(0.05, 0.3) * fs); tt = np.arange(L) / fs; f = rng.uniform(2000, 6000) + rng.uniform(-2000, 2000) * tt / tt[-1]
        y += _place(n, np.sin(2 * np.pi * np.cumsum(f) / fs) * np.hanning(L), int(rng.integers(0, n)))
    return _norm(y)


def bed_insects(rng, n, fs):
    t = np.arange(n) / fs; f = rng.uniform(3500, 6500)
    return _norm(np.sin(2 * np.pi * f * t) * (0.5 + 0.5 * np.sign(np.sin(2 * np.pi * rng.uniform(10, 40) * t))) + 0.2 * _bp(rng, n, fs, f - 300, f + 300))


def bed_hum(rng, n, fs):
    """Transformer hum: 100 Hz (twice the 50 Hz mains frequency) and its harmonics."""
    t = np.arange(n) / fs
    return _norm(sum((0.5 ** k) * np.sin(2 * np.pi * 100 * k * t + rng.uniform(0, 6.28)) for k in range(1, 7)))


def bed_sea(rng, n, fs):
    t = np.arange(n) / fs
    return _norm(_bp(rng, n, fs, 50, 4000, -4) * (1.2 + np.sin(2 * np.pi * rng.uniform(0.05, 0.15) * t)))


def bed_wind_gust(rng, n, fs):
    """Acoustic wind (leaves, wires) as a scene sound; turbulence at the ports is in ChannelModel.wind_noise."""
    t = np.arange(n) / fs
    return _norm(_bp(rng, n, fs, 100, 3000, -3) * np.exp(1.2 * np.sin(2 * np.pi * rng.uniform(0.1, 0.4) * t)))


def trap_aircraft(rng, n, fs):
    t = np.arange(n) / fs
    return _norm(_bp(rng, n, fs, 40, 2500, -5) + 0.3 * np.sin(2 * np.pi * rng.uniform(80, 200) * t))


def trap_frog(rng, n, fs):
    y = np.zeros(n); t = 0.0; f = rng.uniform(400, 1200)
    while t * fs < n:
        L = int(0.08 * fs); tt = np.arange(L) / fs
        y += _place(n, np.sin(2 * np.pi * f * tt) * np.sign(np.sin(2 * np.pi * 60 * tt)) * np.hanning(L), int(t * fs)); t += rng.uniform(0.3, 1.0)
    return _norm(y)


EVENTS = {"fence_rattle": fence_rattle, "cutting": cutting, "footsteps": footsteps, "voice": voice, "vehicle": vehicle,
          "drone": drone, "glass_break": glass_break, "dog_bark": dog_bark, "impact": impact}
BEDS = {"rain": bed_rain, "traffic": bed_traffic, "birds": bed_birds, "insects": bed_insects, "hum": bed_hum, "sea": bed_sea,
        "wind": bed_wind_gust, "aircraft": trap_aircraft, "frogs": trap_frog}


def synth(kind, name, rng, n, fs):
    fn = (EVENTS if kind == "event" else BEDS)[name]
    return fn(rng, n, fs)
