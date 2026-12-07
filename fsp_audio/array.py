"""The microphone array and what happens between the air and the samples (the channel model).

Facts and their sources. Everything not listed as 'vendor spec' or 'repo' is a parameter marked 'assumed'.

  vendor spec  https://wiki.seeedstudio.com/respeaker_xvf3800_introduction/ (read 5 Dec 2026):
               reSpeaker XVF3800 USB 4-Mic Array, XMOS XVF3800 chip, four PDM MEMS microphones in a circular pattern,
               on-board AEC, beamforming, noise suppression, DoA and VAD; USB firmware images labelled 16 kHz 6-channel
               (v2.1.0_16k6ch) and 48 kHz 2-channel (v2.1.0_48k2ch); host tool reads the on-board direction
               (DOA_VALUE, AEC_AZIMUTH_VALUES). Read again 7 Dec 2026: the wiki's example output of AEC_MIC_ARRAY_GEO is
               (+-0.033, +-0.033, 0) for mics 0-3 (a 66 mm square, read as metres), and the 6-channel firmware carries
               channel 0 processed (conference), 1 processed (ASR), 2-5 raw mics 0-3.
  product page https://www.seeed.cc/product/respeaker-mic-array-v2-0 (read 7 Dec 2026, now the XVF3800 board): mics
               -26 dBFS sensitivity, 64 dBA SNR, 120 dB SPL overload; 16 kHz max; AEC, beamforming, de-reverberation,
               DoA, noise suppression, 60 dB AGC, VAD; voice pickup to 5 m, 360 deg; USB (UAC 2.0) or I2S; 5 V.
               A 44 mm-pitch variant of the same board exists (same chip).
  repo         fieldkit/audio_record.py records at 16 kHz by default; fieldkit/audio_analyze.py assumes the 6-channel
               firmware carries raw microphones on channels 1-4 and keeps two geometry presets, both 'assumed until the
               board is measured'. docs/field-calibrated-training-env.md section 2.5 (the board and what Monday measures).

So: 16 kHz, 4 raw channels, the channel map, the microphone positions (board-reported, preset "xvf3800"), the
sensitivity and the self-noise (from the 64 dBA SNR) follow the vendor; gain and timing mismatch, the rover's motor
noise, wind and the mount are assumed until the Monday recording (fieldkit) replaces them, through
ChannelModel.from_measured(<session>/measured.json).

Frames: x towards the rover's front, y to its left, z up; azimuth counter-clockwise from the front, in degrees.
"""
import copy, json, math, os

import numpy as np

C = 343.0          # speed of sound, m/s (about 20 C)
FS = 16000         # vendor spec: the 16 kHz 6-channel USB firmware is the profile that carries raw microphones
N_MICS = 4         # vendor spec: four microphones in a circular pattern

# Geometry presets (metres, array frame, array centre at the origin). Same names and positions as fieldkit/audio_analyze.py.
GEOMETRIES = {
    # XVF3800 board: the positions its own AEC_MIC_ARRAY_GEO reports, in mic order 0-3 (= raw channels 2-5 of the 6-ch firmware)
    "xvf3800": [(0.033, -0.033, 0.0), (0.033, 0.033, 0.0), (-0.033, 0.033, 0.0), (-0.033, -0.033, 0.0)],
    "xvf3800-44mm": [(0.022, -0.022, 0.0), (0.022, 0.022, 0.0), (-0.022, 0.022, 0.0), (-0.022, -0.022, 0.0)],   # the compact variant, scaled (assumed)
    # the older XVF3000 Mic Array v2.0 and a small square, kept for older recordings
    "v2-circle": [(0.032 * math.cos(math.radians(a)), 0.032 * math.sin(math.radians(a)), 0.0) for a in (45, 135, 225, 315)],
    "square-35mm": [(0.0175, 0.0175, 0.0), (-0.0175, 0.0175, 0.0), (-0.0175, -0.0175, 0.0), (0.0175, -0.0175, 0.0)],
}
DEFAULT_GEOMETRY = "xvf3800"

SOURCES = {
    "sample_rate_hz": "vendor spec (16k6ch USB firmware)",
    "n_mics": "vendor spec (4 PDM MEMS, circular)",
    "geometry": "board-reported (xvf3800: AEC_MIC_ARRAY_GEO example in the vendor wiki, units read as metres); preset shared with fieldkit/audio_analyze.py",
    "raw_channel_map": "vendor wiki (XVF3800 6-channel firmware: 0 conference, 1 ASR, 2-5 raw mics 0-3); the XVF3000 v2.0 board used 1-4",
    "dbfs_at_94_db_spl": "vendor spec (-26 dBFS)",
    "self_noise_dbfs": "vendor spec (64 dBA SNR at 94 dB SPL: -26 - 64 = -90 dBFS, A-weighted)",
    "overload_db_spl": "vendor spec (120 dB SPL)",
}

# Channel model defaults. Sensitivity, self-noise and overload are vendor spec (SOURCES); the rest is assumed until a
# field session measures it (fieldkit/audio_analyze.py).
DEFAULTS = {
    "mount_height_m": 0.30,            # array centre above ground: the top deck of a small rover (camera 0.15 m, lidar 0.19 m)
    "mount_yaw_deg": 0.0,              # array x axis vs rover front (fieldkit fits this from tagged claps)
    "dbfs_at_94_db_spl": -26.0,        # digital MEMS sensitivity class; sets SPL -> dBFS
    "gain_mismatch_db_sd": 1.0,        # per-microphone sensitivity spread
    "phase_mismatch_us_sd": 5.0,       # per-microphone timing spread (PDM clocking, ports), microseconds
    "self_noise_dbfs": -90.0,          # microphone + ADC noise floor, white, per channel (vendor: 64 dBA SNR)
    "overload_db_spl": 120.0,          # acoustic overload point: louder clips
    "motor": {                         # the rover's own drive: a near-field source below and behind the array
        "pos_m": (-0.12, 0.0, -0.22), # relative to the array centre
        "level_db_spl_at_1m": {"off": None, "idle": 52.0, "slow": 60.0, "fast": 68.0, "turn": 70.0},
        "f0_hz": {"idle": 35.0, "slow": 70.0, "fast": 140.0, "turn": 110.0},
        "track_clatter": {"off": 0.0, "idle": 0.0, "slow": 0.5, "fast": 1.0, "turn": 1.2},
    },
    "wind": {"level_db_spl": {"calm": None, "light": 50.0, "moderate": 62.0, "strong": 74.0}},
    "ground_reflection": {"grass": 0.55, "gravel": 0.7, "asphalt": 0.9},
}


def geometry(name=DEFAULT_GEOMETRY):
    """-> (4, 3) microphone positions in metres. name is a preset or a JSON file with [[x, y, z?], ...]."""
    if isinstance(name, str) and os.path.exists(name):
        P = json.load(open(name))
    else:
        P = GEOMETRIES[name]
    P = np.array([list(p) + [0.0] * (3 - len(p)) for p in P], dtype=float)
    assert P.shape == (N_MICS, 3), "the XVF3800 board has four microphones"
    return P


def aperture_m(P):
    return float(max(np.linalg.norm(P[i] - P[j]) for i in range(len(P)) for j in range(len(P))))


def spatial_alias_hz(P):
    """Above this frequency a pair's phase difference wraps (c / 2d for the largest spacing)."""
    return C / (2 * aperture_m(P))


def spl_to_amp(db_spl, dbfs_at_94=DEFAULTS["dbfs_at_94_db_spl"]):
    """RMS level in dB SPL at the microphone -> RMS amplitude in full-scale units."""
    return 10 ** ((db_spl - 94.0 + dbfs_at_94) / 20.0)


def dbfs(x):
    return 20 * math.log10(max(float(np.sqrt(np.mean(np.square(x)))), 1e-12))


def _shaped_noise(rng, n, fs, f_lo, f_hi, slope_db_oct=0.0):
    X = np.fft.rfft(rng.standard_normal(n)); f = np.fft.rfftfreq(n, 1 / fs)
    m = (f >= f_lo) & (f <= f_hi)
    g = np.zeros_like(f); fc = max(f_lo, 1.0)
    g[m] = (np.maximum(f[m], fc) / fc) ** (slope_db_oct / 6.02)
    y = np.fft.irfft(X * g, n)
    return y / (np.std(y) + 1e-12)


def _ou(rng, n, fs, tau_s, sd):
    """Ornstein-Uhlenbeck process sampled at 100 Hz and upsampled: slow random modulation."""
    k = max(2, int(n / fs * 100) + 2); a = math.exp(-0.01 / tau_s); x = np.zeros(k)
    for i in range(1, k):
        x[i] = a * x[i - 1] + math.sqrt(1 - a * a) * sd * rng.standard_normal()
    return np.interp(np.arange(n) / fs, np.arange(k) / 100.0, x)


class ChannelModel:
    """Array geometry + per-microphone imperfections + noises that are not acoustic scene sources (self-noise, the
    rover's motor as a near-field point source, wind turbulence at each port). params: DEFAULTS, overridable."""

    def __init__(self, geometry_name=DEFAULT_GEOMETRY, params=None, seed=0):
        self.geometry_name = geometry_name
        self.P = geometry(geometry_name)
        self.p = copy.deepcopy(DEFAULTS)
        for k, v in (params or {}).items():
            if isinstance(v, dict) and isinstance(self.p.get(k), dict):
                self.p[k].update(v)
            else:
                self.p[k] = v
        r = np.random.default_rng(seed)
        self.gain_db = r.normal(0, self.p["gain_mismatch_db_sd"], N_MICS)
        self.skew_s = r.normal(0, self.p["phase_mismatch_us_sd"] * 1e-6, N_MICS)
        self.sources = {**SOURCES, **{k: "assumed" for k in DEFAULTS}, **(self.p.pop("_sources", None) or {})}

    # ----- world <-> array
    def mic_world(self, rover_xy=(0.0, 0.0), rover_yaw_deg=0.0):
        """Microphone positions in the world frame for a rover at rover_xy facing rover_yaw_deg."""
        yaw = math.radians(rover_yaw_deg + self.p["mount_yaw_deg"])
        R = np.array([[math.cos(yaw), -math.sin(yaw), 0], [math.sin(yaw), math.cos(yaw), 0], [0, 0, 1]])
        return (self.P @ R.T) + np.array([rover_xy[0], rover_xy[1], self.p["mount_height_m"]])

    # ----- imperfections and non-scene noises, applied to the clean (n, 4) scene
    def apply(self, x, fs=FS, rover_state="idle", wind="calm", rng=None):
        rng = rng or np.random.default_rng(0)
        n = len(x); y = np.array(x, dtype=np.float64, copy=True)
        y = y + self.motor_noise(n, fs, rover_state, rng)
        y = y + self.wind_noise(n, fs, wind, rng)
        # per-mic gain and timing skew (fractional delay in the frequency domain)
        Y = np.fft.rfft(y, axis=0); f = np.fft.rfftfreq(n, 1 / fs)
        Y *= (10 ** (self.gain_db / 20))[None, :] * np.exp(-2j * np.pi * np.outer(f, self.skew_s))
        y = np.fft.irfft(Y, n, axis=0)
        y += rng.standard_normal(y.shape) * 10 ** (self.p["self_noise_dbfs"] / 20)
        return np.clip(y, -1.0, 1.0)

    def motor_noise(self, n, fs, state, rng):
        m = self.p["motor"]; lev = m["level_db_spl_at_1m"].get(state)
        if lev is None:
            return np.zeros((n, N_MICS))
        t = np.arange(n) / fs; f0 = m["f0_hz"].get(state, 60.0) * (1 + 0.03 * _ou(rng, n, fs, 1.5, 1.0))
        ph = 2 * np.pi * np.cumsum(f0) / fs
        tone = sum((0.7 ** k) * np.sin(k * ph + rng.uniform(0, 2 * np.pi)) for k in range(1, 9))
        broad = _shaped_noise(rng, n, fs, 40, 4000, -3.0)
        clat = np.zeros(n); rate = 8.0 * m["track_clatter"].get(state, 0.0)
        if rate > 0:
            for i in rng.integers(0, n, rng.poisson(rate * n / fs)):
                L = int(0.01 * fs); clat[i:i + L] += rng.standard_normal(min(L, n - i)) * np.exp(-np.arange(min(L, n - i)) / (0.002 * fs))
        s = tone / (np.std(tone) + 1e-12) + 0.6 * broad + 0.8 * clat
        s = s / (np.std(s) + 1e-12) * spl_to_amp(lev, self.p["dbfs_at_94_db_spl"])
        # near field: each microphone at its own distance from the motor (1/r, delay)
        src = np.array(m["pos_m"]); d = np.linalg.norm(self.P - src[None, :], axis=1)
        out = np.zeros((n, N_MICS)); S = np.fft.rfft(s); f = np.fft.rfftfreq(n, 1 / fs)
        for i in range(N_MICS):
            out[:, i] = np.fft.irfft(S * np.exp(-2j * np.pi * f * d[i] / C), n) / max(d[i], 0.05)
        return out

    def wind_noise(self, n, fs, wind, rng):
        lev = self.p["wind"]["level_db_spl"].get(wind)
        if lev is None:
            return np.zeros((n, N_MICS))
        env = np.exp(_ou(rng, n, fs, 0.8, 0.7))   # gusts
        out = np.zeros((n, N_MICS))
        for i in range(N_MICS):   # turbulence at each port is (nearly) uncorrelated across microphones
            out[:, i] = _shaped_noise(rng, n, fs, 20, 1200, -9.0) * env
        return out / (np.std(out) + 1e-12) * spl_to_amp(lev, self.p["dbfs_at_94_db_spl"])

    @classmethod
    def from_measured(cls, measured_path, geometry_name=None, seed=0):
        """Replace assumed values with the field numbers fieldkit/audio_analyze.py wrote (FIELD-measured, marked so)."""
        m = json.load(open(measured_path)); params = {"_sources": {}}
        geo = geometry_name or (m.get("geometry") if m.get("geometry") in GEOMETRIES else DEFAULT_GEOMETRY)
        if m.get("array_rotation_deg") is not None:
            params["mount_yaw_deg"] = float(m["array_rotation_deg"]); params["_sources"]["mount_yaw_deg"] = "FIELD (fitted from tagged claps)"
        lv = {}
        for s in m.get("segments", []):
            lab = s.get("label", "").split()
            st = next((w for w in lab if w in ("idle", "slow", "fast", "turn", "motors_off")), None)
            if st and s.get("level_dbfs") is not None:
                lv.setdefault(st, []).append(s["level_dbfs"])
        if lv:
            dbfs94 = DEFAULTS["dbfs_at_94_db_spl"]; d0 = 0.25   # level measured at the array, referred back to 1 m
            levels = dict(DEFAULTS["motor"]["level_db_spl_at_1m"])
            for st, vals in lv.items():
                if st != "motors_off":
                    levels[st] = round(float(np.mean(vals)) - dbfs94 + 94.0 + 20 * math.log10(d0), 1)
            params["motor"] = {"level_db_spl_at_1m": levels}
            params["_sources"]["motor.level_db_spl_at_1m"] = "FIELD (segment levels, referred to 1 m with an assumed 0.25 m distance)"
        return cls(geo, params, seed)
