"""Features from the four raw channels: log-mel per microphone (what) + GCC-PHAT per microphone pair (where).

STFT 512 points (32 ms) every 200 samples (12.5 ms) at 16 kHz, so a 5 s clip is 400 frames; the model pools 8 frames
into one 100 ms label frame. GCC-PHAT is interpolated 8x (an inverse FFT of 4096 points) and the central 64 lags are kept:
+/- 250 microseconds, more than the largest delay across a 64 mm array (about 190 microseconds).
Output: (10, T, 64) float32 = 4 log-mel maps + 6 GCC-PHAT maps.
"""
import numpy as np

NFFT, HOP, N_MELS, GCC_UP, N_LAGS = 512, 200, 64, 8, 64
PAIRS = [(0, 1), (0, 2), (0, 3), (1, 2), (1, 3), (2, 3)]
N_FEAT = 4 + len(PAIRS)


def stft(x, nfft=NFFT, hop=HOP):
    """x (n, M) -> (T, F, M) complex with T = n // hop (frames centred on i*hop + hop/2)."""
    n, M = x.shape; T = n // hop; pad = (nfft - hop) // 2
    xp = np.concatenate([np.zeros((pad, M)), x, np.zeros((nfft, M))]); w = np.hanning(nfft)[:, None]
    idx = np.arange(T)[:, None] * hop + np.arange(nfft)[None, :]
    fr = xp[idx] * w[None]               # (T, nfft, M)
    return np.fft.rfft(fr, axis=1)


def mel_fb(fs=16000, nfft=NFFT, n_mels=N_MELS, fmin=50.0, fmax=None):
    fmax = fmax or fs / 2
    hz2mel = lambda f: 2595 * np.log10(1 + f / 700.0); mel2hz = lambda m: 700 * (10 ** (m / 2595.0) - 1)
    pts = mel2hz(np.linspace(hz2mel(fmin), hz2mel(fmax), n_mels + 2)); f = np.fft.rfftfreq(nfft, 1 / fs)
    fb = np.zeros((n_mels, len(f)))
    for i in range(n_mels):
        l, c, r = pts[i], pts[i + 1], pts[i + 2]
        fb[i] = np.clip(np.minimum((f - l) / (c - l + 1e-9), (r - f) / (r - c + 1e-9)), 0, None)
    return fb


_FB = {}


def features(x, fs=16000):
    X = stft(np.asarray(x, np.float64)); T = X.shape[0]
    fb = _FB.setdefault(fs, mel_fb(fs))
    P = np.abs(X) ** 2
    mel = np.log(np.einsum("mf,tfc->ctm", fb, P) + 1e-10)          # (4, T, 64)
    gcc = np.zeros((len(PAIRS), T, N_LAGS))
    n_up = NFFT * GCC_UP
    for k, (i, j) in enumerate(PAIRS):
        R = X[:, :, i] * np.conj(X[:, :, j]); R /= np.abs(R) + 1e-12
        cc = np.fft.irfft(R, n=n_up, axis=1)
        cc = np.concatenate([cc[:, -N_LAGS // 2:], cc[:, :N_LAGS // 2]], axis=1)
        gcc[k] = cc * GCC_UP
    return np.concatenate([mel, gcc], 0).astype(np.float32)
