"""Field noise for training, from DEMAND. Never the hearing test.

The authors' description on Zenodo record 1227121 says the audio is Creative Commons
Attribution-ShareAlike 3.0. The Zenodo metadata field says cc-by-4.0. We follow the
authors' sentence. Share-alike applies to this audio, so the excerpts stay on the
training machine and are not put in the repo.

    python -m fsp_audio.demand fetch --out ~/fsp-demand

What is kept: the 16 kHz zip of each scene, channel 1 only, cut into 20 s excerpts.
The other channels and the 48 kHz files are not downloaded. Thiemann, Ito, Vincent,
DEMAND, Zenodo 10.5281/zenodo.1227121.
"""
import argparse, hashlib, json, os, zipfile

import numpy as np

from fsp_audio.fsd50k import wav_to_16k

RECORD = "1227121"
DOI = "10.5281/zenodo.1227121"
LICENSE = "CC BY-SA 3.0"
CITATION = "Thiemann, Ito, Vincent, DEMAND: a collection of multi-channel recordings of acoustic noise in diverse environments, Zenodo 10.5281/zenodo.1227121, 2013"
EXCERPT_S = 20.0
# 16 kHz zips only. md5 is the Zenodo file checksum, checked before anything is cut.
ZIPS = {
    "DKITCHEN_16k.zip": "7ffbf52d7f4699f96927846103dc8788",
    "DLIVING_16k.zip": "46741384d9e434a0bd8b3ec1830b6052",
    "DWASHING_16k.zip": "7e5ee9437ce9409c5f9a779b6212a240",
    "NFIELD_16k.zip": "a740046c6f4e174e16f5d568aaec5024",
    "NPARK_16k.zip": "80f1385a34d7f1705758926b57f138ce",
    "NRIVER_16k.zip": "54264db61d3fe073fb81f2e40e0d19b5",
    "OHALLWAY_16k.zip": "fe918bbb0e63e73d09ba7f4843ef33f1",
    "OMEETING_16k.zip": "62f7cfe7fe6d30b7d8a215fe37c2dfd2",
    "OOFFICE_16k.zip": "7b61cc2d182d5a654cb9c3101ddd4041",
    "PCAFETER_16k.zip": "99927d148128254141a9417d051510bb",
    "PRESTO_16k.zip": "b98d2e6854eeebb397f29a8ad7457092",
    "PSTATION_16k.zip": "d7448009f6c2aeb6ba570375df1750a3",
    "SPSQUARE_16k.zip": "205d0e7b8fe74504a2f8d252fc414b9e",
    "STRAFFIC_16k.zip": "2efa87262f272bbf9ba578088e81939c",
    "TBUS_16k.zip": "706b11b0d8504f9f3b3f3211e91b3863",
    "TCAR_16k.zip": "4d930012796bd298932245a26189f973",
    "TMETRO_16k.zip": "95daf4df678e13b120e14211e6d89571",
}


def _md5(path):
    d = hashlib.md5()
    with open(path, "rb") as f:
        for b in iter(lambda: f.read(1 << 20), b""):
            d.update(b)
    return d.hexdigest()


def _get(url, dst):
    if os.path.exists(dst) and os.path.getsize(dst) > 0:
        return
    import urllib.request
    req = urllib.request.Request(url, headers={"user-agent": "fsp-audio-demand/0.1"})
    with urllib.request.urlopen(req, timeout=120) as r, open(dst + ".part", "wb") as f:
        while True:
            b = r.read(1 << 20)
            if not b:
                break
            f.write(b)
    os.replace(dst + ".part", dst)


def _channel_one(names):
    wavs = [n for n in names if n.lower().endswith(".wav")]
    for n in wavs:
        base = os.path.basename(n).lower()
        if base in ("ch01.wav", "channel_1.wav", "chan_1.wav"):
            return n
    return sorted(wavs)[0] if wavs else None


def kept_clips(out, scene):
    """Excerpts already cut for one scene. A second fetch keeps them and does not download that zip again."""
    d = os.path.join(out, scene)
    if not os.path.isdir(d):
        return []
    return [{"file": os.path.join(scene, name), "scene": scene, "seconds": EXCERPT_S, "channel": 1}
            for name in sorted(os.listdir(d)) if name.endswith(".npy")]


def _index(clips):
    return {"source": "DEMAND", "doi": DOI, "license": LICENSE,
            "license_note": "Authors' description on the Zenodo record: CC BY-SA 3.0. The metadata field says cc-by-4.0. This bank follows the authors' sentence. The audio is not redistributed.",
            "citation": CITATION, "change": "16 kHz files, channel 1 only, cut into 20 s excerpts. Other channels were not kept.",
            "clips": clips}


def fetch(out, log=print):
    """Download each 16 kHz zip, keep channel 1, cut 20 s excerpts, delete the zip. Returns the index.

    A scene directory that already holds excerpts is kept. The index is rewritten after every scene,
    so a stopped fetch resumes instead of starting over."""
    os.makedirs(out, exist_ok=True)
    clips = []
    for name, md5 in sorted(ZIPS.items()):
        scene = name.split("_")[0]
        have = kept_clips(out, scene)
        if have:
            clips.extend(have)
            json.dump(_index(clips), open(os.path.join(out, "index.json"), "w"), indent=1)
            log(f"[demand] {scene}: {len(have)} excerpts already cut")
            continue
        dst = os.path.join(out, name)
        url = f"https://zenodo.org/api/records/{RECORD}/files/{name}/content"
        log(f"[demand] {name}")
        _get(url, dst)
        got = _md5(dst)
        if got != md5:
            os.remove(dst)
            raise SystemExit(f"[demand] {name} md5 {got} != {md5}")
        with zipfile.ZipFile(dst) as z:
            member = _channel_one(z.namelist())
            if member is None:
                raise SystemExit(f"[demand] {name} has no wav")
            y = wav_to_16k(z.read(member))
        os.remove(dst)
        n = int(EXCERPT_S * 16000)
        scene_dir = os.path.join(out, scene)
        os.makedirs(scene_dir, exist_ok=True)
        for i in range(len(y) // n):
            clip = np.clip(y[i * n:(i + 1) * n] * 32767, -32768, 32767).astype(np.int16)
            rel = os.path.join(scene, f"{i:03d}.npy")
            np.save(os.path.join(out, rel), clip)
            clips.append({"file": rel, "scene": scene, "seconds": EXCERPT_S, "channel": 1})
        json.dump(_index(clips), open(os.path.join(out, "index.json"), "w"), indent=1)
        log(f"[demand] {scene}: {len(y) // n} excerpts from {member}")
    log(f"[demand] {len(clips)} excerpts in {out}")
    return _index(clips)


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    sub = ap.add_subparsers(dest="cmd", required=True)
    f = sub.add_parser("fetch")
    f.add_argument("--out", required=True)
    a = ap.parse_args()
    if a.cmd == "fetch":
        fetch(os.path.expanduser(a.out))


if __name__ == "__main__":
    main()
