"""The baseline to beat, no learning: an energy detector (any sound class) + SRP-PHAT direction of arrival.

Energy: band power 200-6000 Hz, averaged over the microphones, per 100 ms frame, in dB above the clip's median frame
(its noise floor); a frame fires above a threshold. SRP-PHAT: steered response power with the phase transform over 360
azimuths (1 degree), from the STFT frames inside each 100 ms frame; far-field, azimuth only.
"""
import numpy as np

from fsp_audio import array as A
from fsp_audio.features import HOP, NFFT, PAIRS, stft

POOL = 8   # STFT frames per 100 ms label frame


def energy_db(x, fs=16000):
    X = stft(np.asarray(x, np.float64)); f = np.fft.rfftfreq(NFFT, 1 / fs); m = (f >= 200) & (f <= 6000)
    e = (np.abs(X[:, m, :]) ** 2).sum(1).mean(1)
    T = len(e) // POOL; e = e[:T * POOL].reshape(T, POOL).mean(1)
    db = 10 * np.log10(e + 1e-20)
    return db - np.median(db)


def srp_phat_frames(x, P, fs=16000, n_az=360, fmax=8000.0):
    """-> (T,) azimuth in degrees (counter-clockwise from the array's x axis), (T,) peak strength."""
    X = stft(np.asarray(x, np.float64)); f = np.fft.rfftfreq(NFFT, 1 / fs); keep = (f > 100) & (f <= fmax); f = f[keep]; X = X[:, keep, :]
    T = X.shape[0] // POOL; az = np.radians(np.arange(n_az) * 360.0 / n_az)
    u = np.stack([np.cos(az), np.sin(az)], 1)
    steer = {}
    for (i, j) in PAIRS:
        d = (P[i, :2] - P[j, :2]); tau = -(u @ d) / A.C                 # arrival-time difference i minus j per azimuth
        steer[(i, j)] = np.exp(2j * np.pi * np.outer(tau, f))           # (n_az, F)
    out = np.zeros(T); peak = np.zeros(T)
    for t in range(T):
        Xt = X[t * POOL:(t + 1) * POOL]; pw = np.zeros(n_az)
        for (i, j) in PAIRS:
            G = (Xt[:, :, i] * np.conj(Xt[:, :, j])); G = (G / (np.abs(G) + 1e-12)).mean(0)
            pw += np.real(steer[(i, j)] @ G)
        k = int(np.argmax(pw)); out[t] = np.degrees(az[k]); peak[t] = pw[k] / (len(PAIRS) * len(f))
    return out, peak
