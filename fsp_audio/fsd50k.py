"""Openly licensed event and background clips from FSD50K (Fonseca et al., Zenodo record 4060432,
https://zenodo.org/records/4060432), fetched on the training machine at run time, clip by clip.

    python -m fsp_audio.fsd50k --out ~/fsp-data-audio-bank [--per-class 80] [--per-bed 40] [--licenses cc0,cc-by]

Only the clips we use are downloaded: the eval audio archive is split in two parts (.z01 + .zip, about 6 GB); we read its
central directory and fetch each chosen WAV with HTTP range requests, so a run pulls a few hundred MB.
Licences: each clip keeps the licence its author chose on Freesound. By default only CC0 and CC-BY clips are used;
CC-BY-NC and Sampling+ clips are skipped and counted (pass --licenses cc0,cc-by,cc-by-nc to include NC clips, marked so).
Every clip used is listed in bank.json with its id, licence, author and Freesound link: CC-BY needs that attribution,
and the dataset card carries it. A clip goes to a class only when its labels name that class and no other class we
train on, so a 'rain' bed never hides a voice. No clip is ever played back, transcribed or classified for its words.
"""
import argparse, csv, hashlib, io, json, os, struct, sys, time, urllib.request, wave, zipfile, zlib

import numpy as np

BASE = "https://zenodo.org/api/records/4060432/files/{}/content"
PARTS = ["FSD50K.eval_audio.z01", "FSD50K.eval_audio.zip"]
# our class -> FSD50K labels (AudioSet ontology names as FSD50K spells them)
EVENT_MAP = {
    "fence_rattle": ["Rattle"], "cutting": ["Sawing", "Power_tool", "Drill"], "footsteps": ["Walk_and_footsteps", "Run"],
    "voice": ["Speech", "Shout", "Yell", "Conversation", "Chatter", "Male_speech_and_man_speaking", "Female_speech_and_woman_speaking"],
    "vehicle": ["Car", "Car_passing_by", "Motor_vehicle_(road)", "Truck", "Idling", "Motorcycle"], "glass_break": ["Shatter"],
    "dog_bark": ["Bark", "Dog"], "impact": ["Slam", "Door", "Knock", "Thump_and_thud"],
}   # drone: no FSD50K class; stays procedural
BED_MAP = {"rain": ["Rain", "Raindrop"], "wind": ["Wind"], "birds": ["Bird_vocalization_and_bird_call_and_bird_song", "Chirp_and_tweet", "Gull_and_seagull"],
           "insects": ["Insect", "Cricket"], "traffic": ["Traffic_noise_and_roadway_noise"], "sea": ["Ocean", "Waves_and_surf"],
           "aircraft": ["Fixed-wing_aircraft_and_airplane"], "frogs": ["Frog"]}
# Confusable sounds that must NOT alert: fetched only as hard negatives (key "neg:<name>"), never as events or beds.
# Labels are AudioSet ontology names as FSD50K spells them (spaces -> "_", ", " -> "_and_"). A clip is a negative only
# when it matches exactly one of these keys and no event or bed key (see select()): an animal clip that is also a
# dog bark stays a dog_bark event, and a rain clip stays a rain bed. Animal/machinery have no procedural fallback,
# so a run without these clips simply renders fewer negatives; rain/wind/footsteps/vehicle/drone reuse the bank
# keys (or the procedural synth) and need no new fetch.
NEG_MAP = {"animal": ["Animal", "Cat", "Domestic_animals_and_pets", "Livestock_and_farm_animals_and_working_animals", "Wild_animals"],
           "machinery": ["Engine", "Light_engine_(high_frequency)", "Medium_engine_(mid_frequency)", "Heavy_engine_(low_frequency)", "Mechanical_fan"]}
EXCLUDE = {"Music", "Musical_instrument", "Rattle_(instrument)", "Gunshot_and_gunfire", "Explosion", "Fireworks", "Singing", "Siren", "Alarm", "Speech_synthesizer"}
LICENSES = {"cc0": "publicdomain/zero", "cc-by": "licenses/by/", "cc-by-nc": "licenses/by-nc/", "sampling+": "licenses/sampling+"}


def lic_key(url):
    for k, v in LICENSES.items():
        if v in url:
            return k
    return "other"


def _get(url, start=None, length=None, tries=5):
    for a in range(tries):
        try:
            req = urllib.request.Request(url, headers={"user-agent": "fsp-audio/0.1", **({"range": f"bytes={start}-{start + length - 1}"} if start is not None else {})})
            with urllib.request.urlopen(req, timeout=60) as r:
                data = r.read()
            if start is not None and len(data) != length:
                raise IOError(f"short read {len(data)} != {length}")
            return data
        except Exception as e:
            if a == tries - 1:
                raise
            time.sleep(2 * (a + 1))


def _size(url):
    req = urllib.request.Request(url, method="HEAD", headers={"user-agent": "fsp-audio/0.1"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return int(r.headers["content-length"])


class SplitZip:
    """Read members of a split zip archive (disk 0 = .z01, last disk = .zip) over HTTP range requests."""

    def __init__(self, urls):
        self.urls = urls; self.sizes = [_size(u) for u in urls]; self.cum = np.cumsum([0] + self.sizes).tolist()

    def read(self, disk, off, n):
        out = b""; d, o = disk, off
        while n > 0:
            take = min(n, self.sizes[d] - o)
            out += _get(self.urls[d], o, take); n -= take; d += 1; o = 0
        return out

    def directory(self):
        last = len(self.urls) - 1; tail = min(self.sizes[last], 1 << 17)
        buf = _get(self.urls[last], self.sizes[last] - tail, tail); i = buf.rfind(b"PK\x05\x06")
        if i < 0:
            raise IOError("no end of central directory")
        _, _, cd_disk, _, n_tot, cd_size, cd_off, _ = struct.unpack("<IHHHHIIH", buf[i:i + 22])
        j = buf.rfind(b"PK\x06\x07", 0, i)
        if j >= 0:   # zip64
            _, z64_disk, z64_off, _ = struct.unpack("<IIQI", buf[j:j + 20])
            rec = self.read(z64_disk, z64_off, 56)
            (_, _, _, _, _, cd_disk, _, n_tot, cd_size, cd_off) = struct.unpack("<IQHHIIQQQQ", rec)
        cd = self.read(cd_disk, cd_off, cd_size); p = 0; ents = {}
        while p < len(cd) and cd[p:p + 4] == b"PK\x01\x02":
            (_, _, _, flags, method, _, _, crc, csize, usize, fl, el, cl, disk, _, _, loff) = struct.unpack("<IHHHHHHIIIHHHHHII", cd[p:p + 46])
            name = cd[p + 46:p + 46 + fl].decode("utf-8", "replace"); ex = cd[p + 46 + fl:p + 46 + fl + el]; q = 0
            while q + 4 <= len(ex):
                hid, hl = struct.unpack("<HH", ex[q:q + 4]); body = ex[q + 4:q + 4 + hl]
                if hid == 1:
                    vals = []; k = 0
                    for want in (usize == 0xFFFFFFFF, csize == 0xFFFFFFFF, loff == 0xFFFFFFFF):
                        if want:
                            vals.append(struct.unpack("<Q", body[k:k + 8])[0]); k += 8
                        else:
                            vals.append(None)
                    usize = vals[0] if vals[0] is not None else usize; csize = vals[1] if vals[1] is not None else csize; loff = vals[2] if vals[2] is not None else loff
                    if disk == 0xFFFF and k + 4 <= len(body):
                        disk = struct.unpack("<I", body[k:k + 4])[0]
                q += 4 + hl
            ents[os.path.basename(name)] = (disk, loff, csize, method)
            p += 46 + fl + el + cl
        return ents

    def member(self, ent):
        disk, loff, csize, method = ent
        h = self.read(disk, loff, 30)
        fl, el = struct.unpack("<HH", h[26:30])
        a = self.cum[disk] + loff + 30 + fl + el; d = next(k for k in range(len(self.sizes)) if self.cum[k + 1] > a)
        raw = self.read(d, a - self.cum[d], csize)
        return raw if method == 0 else zlib.decompressobj(-15).decompress(raw)


def wav_to_16k(data):
    with wave.open(io.BytesIO(data)) as w:
        fs, ch, sw = w.getframerate(), w.getnchannels(), w.getsampwidth(); x = w.readframes(w.getnframes())
    dt = {1: np.int8, 2: "<i2", 4: "<i4"}[sw]
    y = np.frombuffer(x, dt).astype(np.float64).reshape(-1, ch).mean(1) / float(2 ** (8 * sw - 1))
    if fs != 16000:
        try:
            from scipy.signal import resample_poly
            from math import gcd
            g = gcd(16000, fs); y = resample_poly(y, 16000 // g, fs // g)
        except ImportError:
            n = int(len(y) * 16000 / fs); y = np.fft.irfft(np.fft.rfft(y)[: n // 2 + 1], n) * n / len(y)
    return y.astype(np.float32)


def select(gt_rows, info, per_class, per_bed, licenses, seed=0, per_neg=0):
    """per_neg: clips per confusable class fetched as hard negatives (0 = none, the old behaviour). Precedence is
    event > bed > negative: a clip that matches an event class is an event even when it also carries a negative
    label, and a clip that matches a bed is a bed. Only clips that would otherwise be skipped (no event class,
    not exactly one bed) can become negatives, so the event and bed picks are identical with per_neg on or off."""
    ours = {lab: k for k, labs in EVENT_MAP.items() for lab in labs}
    neg_ours = {lab: k for k, labs in NEG_MAP.items() for lab in labs}
    picks, skipped = {}, {}
    rng = np.random.default_rng(seed)
    rows = list(gt_rows); rng.shuffle(rows)
    for fname, labels in rows:
        L = set(labels.split(","))
        if L & EXCLUDE:
            continue
        ev = {ours[l] for l in L if l in ours}
        lk = lic_key(info.get(fname, {}).get("license", ""))
        if len(ev) == 1:
            key, cap = ev.pop(), per_class
        elif not ev:
            beds = [b for b, labs in BED_MAP.items() if L & set(labs)]
            if len(beds) == 1:
                key, cap = "bed:" + beds[0], per_bed
            else:
                neg = {neg_ours[l] for l in L if l in neg_ours}
                if per_neg and len(neg) == 1:
                    key, cap = "neg:" + neg.pop(), per_neg
                else:
                    continue
        else:
            continue
        if lk not in licenses:
            skipped[lk] = skipped.get(lk, 0) + 1; continue
        if len(picks.setdefault(key, [])) < cap:
            picks[key].append(fname)
    return picks, skipped


def split_of(fname):
    """Clip-level split, fixed by the clip id: test clips are never heard in training."""
    h = int(hashlib.sha256(str(fname).encode()).hexdigest()[:8], 16) % 10
    return "train" if h < 7 else "val" if h < 8 else "test"


def build(out, per_class=60, per_bed=30, licenses=("cc0", "cc-by"), log=print, per_neg=0):
    os.makedirs(out, exist_ok=True)
    def small(name):
        p = os.path.join(out, name)
        if not os.path.exists(p):
            open(p + ".part", "wb").write(_get(BASE.format(name))); os.replace(p + ".part", p)
        return zipfile.ZipFile(p)
    gt = small("FSD50K.ground_truth.zip"); md = small("FSD50K.metadata.zip")
    rows = [(r["fname"], r["labels"]) for r in csv.DictReader(io.StringIO(gt.read("FSD50K.ground_truth/eval.csv").decode()))]
    info = json.loads(md.read("FSD50K.metadata/eval_clips_info_FSD50K.json"))
    picks, skipped = select(rows, info, per_class, per_bed, set(licenses), per_neg=per_neg)
    log(f"[fsd50k] chosen: " + ", ".join(f"{k} {len(v)}" for k, v in sorted(picks.items())) + f"; skipped by licence: {skipped}")
    bank_path = os.path.join(out, "bank.json"); bank = json.load(open(bank_path)) if os.path.exists(bank_path) else {"clips": []}
    have = {c["id"] for c in bank["clips"]}
    todo = [(k, f) for k, fs in picks.items() for f in fs if f not in have]
    if todo:
        z = SplitZip([BASE.format(p) for p in PARTS]); ents = z.directory(); log(f"[fsd50k] archive directory: {len(ents)} files; fetching {len(todo)} clips")
        from concurrent.futures import ThreadPoolExecutor
        def one(kf):
            k, f = kf; e = ents.get(f + ".wav")
            if not e:
                return None
            try:
                y = wav_to_16k(z.member(e))
            except Exception as ex:
                log(f"[fsd50k] {f}: {ex}"); return None
            np.save(os.path.join(out, f"{f}.npy"), np.clip(y * 32767, -32768, 32767).astype(np.int16))
            meta = info.get(f, {})
            return {"id": f, "key": k, "split": split_of(f), "license": meta.get("license"), "license_key": lic_key(meta.get("license", "")),
                    "uploader": meta.get("uploader"), "title": meta.get("title"), "freesound_url": f"https://freesound.org/s/{f}/", "seconds": round(len(y) / 16000, 2)}
        with ThreadPoolExecutor(8) as ex:
            for i, c in enumerate(ex.map(one, todo)):
                if c:
                    bank["clips"].append(c)
                if i % 50 == 49:
                    json.dump(bank, open(bank_path, "w")); log(f"[fsd50k] {i + 1}/{len(todo)}")
    bank.update({"source": "FSD50K eval split, Zenodo record 4060432", "skipped_by_license": skipped, "licenses_used": list(licenses),
                 "note": "per-clip licence, author and Freesound link below; CC-BY clips need this attribution wherever the data or a derived dataset is shared"})
    json.dump(bank, open(bank_path, "w"), indent=0)
    return bank


def load_bank(d, split):
    """-> {key: [{'id', 'audio', 'license', ...}]} for one split, or {} when there is no bank."""
    p = os.path.join(d or "", "bank.json")
    if not d or not os.path.exists(p):
        return {}
    out = {}
    for c in json.load(open(p))["clips"]:
        if c["split"] != split or not os.path.exists(os.path.join(d, c["id"] + ".npy")):
            continue
        out.setdefault(c["key"], []).append(dict(c, audio=np.load(os.path.join(d, c["id"] + ".npy")).astype(np.float32) / 32768.0))
    return out


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--out", required=True); ap.add_argument("--per-class", type=int, default=60); ap.add_argument("--per-bed", type=int, default=30)
    ap.add_argument("--per-neg", type=int, default=0, help="clips per confusable class fetched as hard negatives (0 = none, the old behaviour)")
    ap.add_argument("--licenses", default="cc0,cc-by")
    a = ap.parse_args()
    b = build(os.path.expanduser(a.out), a.per_class, a.per_bed, tuple(a.licenses.split(",")), per_neg=a.per_neg)
    print(json.dumps({"clips": len(b["clips"]), "skipped_by_license": b.get("skipped_by_license")}))


if __name__ == "__main__":
    main()
