import io, json, math, os, wave

import numpy as np
import pytest

from fsp_audio import fsd50k as F, metrics as Mx


def test_segments_and_matching():
    assert Mx.segments([0, 1, 1, 0, 1, 0, 0, 0, 1]) == [(1, 4), (8, 8)]
    T, C = 30, 2
    ta = np.zeros((T, C), bool); ta[5:10, 0] = True; ta[20:25, 1] = True
    tz = np.zeros((T, C)); tz[:, 0] = 90; tz[:, 1] = 350
    pa = np.zeros((T, C), bool); pa[6:9, 0] = True; pa[14:16, 1] = True; pa[21:23, 1] = True
    pz = np.zeros((T, C)); pz[:, 0] = 100; pz[:, 1] = 5
    r = Mx.match_clip(pa, pz, ta, tz)
    assert r[0]["true"][0][0] and r[0]["true"][0][1] == pytest.approx(10)
    assert r[1]["true"][0][0] and r[1]["true"][0][1] == pytest.approx(15) and r[1]["fp"] == 1


def test_clopper_pearson_matches_scipy():
    st = pytest.importorskip("scipy.stats")
    for k, n in ((0, 10), (3, 10), (10, 10), (47, 120)):
        lo, hi = Mx.clopper_pearson(k, n)
        elo = 0.0 if k == 0 else st.beta.ppf(0.025, k, n - k + 1); ehi = 1.0 if k == n else st.beta.ppf(0.975, k + 1, n - k)
        assert lo == pytest.approx(elo, abs=1e-3) and hi == pytest.approx(ehi, abs=1e-3)


def test_summarize_counts_and_false_alarm_interval():
    T, C = 20, 2; ta = np.zeros((T, C), bool); ta[2:6, 0] = True; tz = np.zeros((T, C))
    pa = ta.copy(); pa[10:12, 1] = True
    man = {"events": [{"cls": "a", "onset_s": 0.2, "offset_s": 0.6, "snr_db": 5.0, "range_m": 12.0, "scenario": "s"}]}
    out = Mx.summarize([(man, Mx.match_clip(pa, tz, ta, tz))], ["a", "b"], hours_bg=2.0, bg_counts=3)
    assert out["per_class"]["a"]["tp"] == 1 and out["per_class"]["b"]["fp"] == 1
    assert out["false_alarms"]["per_hour"] == 1.5 and out["false_alarms"]["per_hour_ci95"][0] < 1.5 < out["false_alarms"]["per_hour_ci95"][1]
    assert out["doa"]["by_snr_db"]["0..10"]["n"] == 1 and out["doa"]["by_range_m"]["10..30"]["n"] == 1


def test_fsd50k_selection_respects_licences_and_exclusive_labels():
    rows = [("1", "Bark,Dog,Animal"), ("2", "Speech,Car,Vehicle"), ("3", "Rain,Raindrop"), ("4", "Rain,Speech"), ("5", "Bark,Dog"), ("6", "Gunshot_and_gunfire,Bark"), ("7", "Shatter,Glass")]
    lic = {"1": "http://creativecommons.org/publicdomain/zero/1.0/", "2": "http://creativecommons.org/licenses/by/3.0/", "3": "http://creativecommons.org/licenses/by/3.0/",
           "4": "http://creativecommons.org/licenses/by/3.0/", "5": "http://creativecommons.org/licenses/by-nc/3.0/", "6": "http://creativecommons.org/publicdomain/zero/1.0/",
           "7": "http://creativecommons.org/licenses/sampling+/1.0/"}
    info = {k: {"license": v} for k, v in lic.items()}
    picks, skipped = F.select(rows, info, 10, 10, {"cc0", "cc-by"})
    # 2: voice + vehicle (two of our classes): dropped. 4: a voice in the rain is a voice event, never a rain bed. 6: excluded label
    assert picks == {"dog_bark": ["1"], "bed:rain": ["3"], "voice": ["4"]}
    assert skipped == {"cc-by-nc": 1, "sampling+": 1}
    assert F.split_of("12345") == F.split_of("12345") and F.split_of("12345") in ("train", "val", "test")


def test_wav_to_16k_resamples():
    b = io.BytesIO(); fs = 44100; t = np.arange(fs) / fs
    with wave.open(b, "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(fs); w.writeframes((np.sin(2 * np.pi * 1000 * t) * 16000).astype("<i2").tobytes())
    y = F.wav_to_16k(b.getvalue()); assert abs(len(y) - 16000) <= 1
    f = np.fft.rfftfreq(len(y), 1 / 16000); assert abs(f[np.argmax(np.abs(np.fft.rfft(y)))] - 1000) < 3


def _split_zip(tmp_path, files, cut):
    """Write a stored zip, then split its bytes at `cut` into a two-part archive (.z01 + .zip) the way zip -s does:
    central directory entries carry the disk each local header starts on and the offset inside that disk."""
    import struct, zipfile
    full = tmp_path / "full.zip"
    with zipfile.ZipFile(full, "w", zipfile.ZIP_STORED) as z:
        for name, data in files.items():
            z.writestr(name, data)
    b = full.read_bytes(); e = b.rfind(b"PK\x05\x06")
    _, _, _, _, n, cd_size, cd_off, _ = struct.unpack("<IHHHHIIH", b[e:e + 22])
    assert cd_off > cut
    cd = bytearray(b[cd_off:cd_off + cd_size]); p = 0
    while p < len(cd):
        fl, el, cl = struct.unpack("<HHH", cd[p + 28:p + 34]); loff = struct.unpack("<I", cd[p + 42:p + 46])[0]
        disk, off = (0, loff) if loff < cut else (1, loff - cut)
        cd[p + 34:p + 36] = struct.pack("<H", disk); cd[p + 42:p + 46] = struct.pack("<I", off); p += 46 + fl + el + cl
    eocd = struct.pack("<IHHHHIIH", 0x06054b50, 1, 1, n, n, cd_size, cd_off - cut, 0)
    (tmp_path / "a.z01").write_bytes(b[:cut]); (tmp_path / "a.zip").write_bytes(b[cut:cd_off] + bytes(cd) + eocd)
    return [str(tmp_path / "a.z01"), str(tmp_path / "a.zip")]


def test_split_zip_reads_members_across_parts(tmp_path, monkeypatch):
    """The range reader the DGX uses over HTTP, on a local two-part archive with one member spanning the cut."""
    files = {f"{100 + i}.wav": os.urandom(30000 + i) for i in range(5)}
    parts = _split_zip(tmp_path, files, cut=75000)
    monkeypatch.setattr(F, "_size", lambda u: os.path.getsize(u))
    def get(u, start=None, length=None, tries=5):
        with open(u, "rb") as f:
            if start is None:
                return f.read()
            f.seek(start); return f.read(length)
    monkeypatch.setattr(F, "_get", get)
    z = F.SplitZip(parts); ents = z.directory()
    assert len(ents) == 5 and {e[0] for e in ents.values()} == {0, 1}
    for name, data in files.items():
        assert z.member(ents[name]) == data
