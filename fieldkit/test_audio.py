"""python3 fieldkit/test_audio.py: synthetic 6-channel session -> analyzer recovers bearings, rotation and levels."""
import json, math, os, sys, tempfile, unittest, wave

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import audio_analyze as A


def delay(x, d_s, fs):
    n = len(x); X = np.fft.rfft(x, 2 * n); f = np.fft.rfftfreq(2 * n, 1 / fs)
    return np.fft.irfft(X * np.exp(-2j * np.pi * f * d_s), 2 * n)[:n]


def make_session(d, claps, rot_deg=30.0, fs=16000, secs=40):
    rng = np.random.default_rng(0); N = fs * secs; x = rng.normal(0, 0.003, (N, 6)).astype(np.float64)
    geom = np.array(A.GEOM["v2-circle"]); tags = []; t0 = 1_700_000_000.0
    for k, (t, bear) in enumerate(claps):
        burst = np.zeros(int(0.05 * fs)); burst[:int(0.004 * fs)] = rng.normal(0, 0.5, int(0.004 * fs))
        az = math.radians(-bear - rot_deg)          # array frame azimuth of the source
        u = np.array([math.cos(az), math.sin(az)])
        i0 = int(t * fs)
        for m in range(4):
            tau = -(geom[m] @ u) / A.C               # arrives earlier at mics facing the source
            x[i0:i0 + len(burst), 1 + m] += delay(burst, tau + 0.001, fs)
        tags.append({"t_unix": t0 + t + 0.8, "kind": "clap", "args": ["5", str(bear)], "dist_m": 5.0, "bearing_deg": float(bear)})
    tags.insert(0, {"t_unix": t0 + 0.1, "kind": "seg", "args": ["asphalt", "idle"]})
    with wave.open(os.path.join(d, "audio_000.wav"), "wb") as w:
        w.setnchannels(6); w.setsampwidth(2); w.setframerate(fs); w.writeframes(np.clip(x * 32767, -32768, 32767).astype("<i2").tobytes())
    json.dump({"device": "synthetic", "rate": fs, "channels": 6, "chunks": [{"file": "audio_000.wav", "first_block_unix": t0}]}, open(os.path.join(d, "session.json"), "w"))
    with open(os.path.join(d, "tags.jsonl"), "w") as f:
        f.writelines(json.dumps(t) + "\n" for t in tags)


class T(unittest.TestCase):
    def test_bearings_rotation_and_levels(self):
        with tempfile.TemporaryDirectory() as d:
            make_session(d, [(5, 0), (10, 90), (15, 180), (20, 270), (25, 45), (30, 315)])
            r = A.analyze(d)
            self.assertEqual(r["mics"], [1, 2, 3, 4])
            self.assertAlmostEqual(r["array_rotation_deg"], 30.0, delta=4)
            self.assertLess(r["bearing_error_deg"]["median"], 4)
            self.assertEqual(len(r["events"]), 6)
            self.assertTrue(all(e["peak_to_noise_db"] > 20 for e in r["events"]))
            self.assertEqual(r["segments"][0]["label"], "asphalt idle")


if __name__ == "__main__":
    unittest.main()
