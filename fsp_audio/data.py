"""Render a split of scenes to features + labels on disk, in parallel, resumable.

<data>/<split>/feats.npy (N, 10, T, 64) float16, act.npy (N, T/8, C) uint8, az.npy (N, T/8, C) float16,
manifests.jsonl (one scene manifest per clip), audio.npy (N, n, 4) int16 for the splits we score (test, bg) so the
baseline and the examples can use the raw channels, and done.json with the split's config and test-set fingerprint.
"""
import hashlib, json, os
from concurrent.futures import ProcessPoolExecutor

import numpy as np

from fsp_audio import array as A, features as Fe, fsd50k, scenarios as SC, scenes as Z

SPLIT_SEED = {"train": 1_000_000, "val": 2_000_000, "test": 3_000_000, "train_bg": 4_000_000, "val_bg": 5_000_000, "test_bg": 6_000_000}
_BANK = {}


def hard_neg_recipe_sha256(recipe=None):
    """Canonical hash of the hard-negative recipe (SC.HARD_NEGATIVES, sorted JSON): any edit to a kind, its bank,
    range, height, SNR, cap or motion changes the hash. render_split() records it in done.json, so a recipe edit
    invalidates the render cache and the train split re-renders instead of silently training on the old clips.
    This is what PR #85 needed and did not have: it changed the vehicle negative from a static far vehicle to a
    passing-by one without bumping GENERATOR_VERSION, so the 2026-12-10 validation run logged "already rendered,
    skipping" and trained on run-532e3b7b's exact clips — it could not validate the fix."""
    recipe = SC.HARD_NEGATIVES if recipe is None else recipe
    return hashlib.sha256(json.dumps(recipe, sort_keys=True, default=str).encode()).hexdigest()


def _bank(d, split):
    k = (d, split)
    if k not in _BANK:
        _BANK[k] = fsd50k.load_bank(d, split.replace("_bg", ""))
    return _BANK[k]


def _one(args):
    seed, kind, dur, bank_dir, split, engine, geometry, p_real, keep_audio, hard_neg = args
    x, man, lab = Z.make_clip(seed, dur, kind, bank=_bank(bank_dir, split), p_real=p_real, engine=engine, geometry=geometry,
                              hard_neg_share=hard_neg)
    f = Fe.features(x).astype(np.float16)
    return f, lab["active"], lab["azimuth_deg"].astype(np.float16), man, (np.clip(x * 32767, -32768, 32767).astype(np.int16) if keep_audio else None)


def render_split(root, split, n, dur, kind_mix, bank_dir=None, engine="auto", geometry=A.DEFAULT_GEOMETRY, p_real=0.7, workers=None, keep_audio=False, log=print, hard_neg=0.0):
    """kind_mix: share of background-only clips (traps) in this split. hard_neg: share of training event clips that
    also get one hard-negative source (scenes.HARD_NEGATIVES, labelled as background). Training only: a non-zero
    value for any other split is forced to 0, so val/test/val_bg/test_bg can never contain a negative — the eval
    that judges the experiment stays exactly the eval that judged the baseline. Returns the split's done.json."""
    hard_neg = hard_neg if split == "train" else 0.0
    d = os.path.join(root, split); os.makedirs(d, exist_ok=True)
    cfg = {"n": n, "duration_s": dur, "background_share": kind_mix, "bank": bool(bank_dir and os.path.exists(os.path.join(bank_dir, "bank.json"))),
           "engine": engine, "geometry": geometry, "p_real": p_real, "generator": Z.GENERATOR_VERSION, "seed_base": SPLIT_SEED[split]}
    if hard_neg:
        cfg["hard_neg"] = hard_neg   # only recorded when set: a default run keeps the old config, so existing rendered splits still resume-skip
        cfg["hard_neg_recipe_sha256"] = hard_neg_recipe_sha256()
    done = os.path.join(d, "done.json")
    if os.path.exists(done) and json.load(open(done)).get("config") == cfg:
        log(f"[audio] {split}: already rendered ({n} clips), skipping"); return json.load(open(done))
    T = int(round(dur / Z.HOP_S)); TF = T * 8; C = len(SC.CLASSES); ns = int(round(dur * 16000))
    feats = np.lib.format.open_memmap(os.path.join(d, "feats.npy"), "w+", np.float16, (n, Fe.N_FEAT, TF, Fe.N_MELS))
    act = np.zeros((n, T, C), np.uint8); az = np.zeros((n, T, C), np.float16)
    aud = np.lib.format.open_memmap(os.path.join(d, "audio.npy"), "w+", np.int16, (n, ns, 4)) if keep_audio else None
    rng = np.random.default_rng(SPLIT_SEED[split])
    kinds = ["background" if rng.random() < kind_mix else "event" for _ in range(n)]
    jobs = [(SPLIT_SEED[split] + i, kinds[i], dur, bank_dir, split, engine, geometry, p_real, keep_audio, hard_neg) for i in range(n)]
    mans = [None] * n
    with ProcessPoolExecutor(workers or max(1, (os.cpu_count() or 2) - 1)) as ex:
        for i, (f, a, z, m, x) in enumerate(ex.map(_one, jobs, chunksize=4)):
            feats[i] = f[:, :TF]; act[i] = a; az[i] = z; mans[i] = m
            if aud is not None:
                aud[i] = x
            if (i + 1) % max(1, n // 10) == 0:
                log(f"[audio] {split}: {i + 1}/{n} clips")
    feats.flush(); np.save(os.path.join(d, "act.npy"), act); np.save(os.path.join(d, "az.npy"), az)
    if aud is not None:
        aud.flush()
    with open(os.path.join(d, "manifests.jsonl"), "w") as fh:
        for m in mans:
            fh.write(json.dumps(m, sort_keys=True) + "\n")
    out = {"config": cfg, "split": split, "clips": n, "events": int(sum(len(m["events"]) for m in mans)), "background_clips": kinds.count("background"),
           "hours": round(n * dur / 3600, 4), "manifest_sha256": Z.manifest_sha256(mans),
           "event_sources": _count(m2["source"] for m in mans for m2 in m["events"]), "classes": _count(e["cls"] for m in mans for e in m["events"]),
           "scenarios": _count(e["scenario"] for m in mans for e in m["events"]), "traps": _count(m["trap"] for m in mans if m["trap"]),
           "engines": _count(e["engine"] for m in mans for e in m["events"]), "dropped_inaudible": sum(len(m.get("dropped_inaudible", [])) for m in mans)}
    if hard_neg:
        out["hard_negatives"] = int(sum(len(m.get("hard_negatives", [])) for m in mans))
        out["hard_neg_by_kind"] = _count(h["kind"] for m in mans for h in m.get("hard_negatives", []))
        out["hard_neg_sources"] = _count(h["source"] for m in mans for h in m.get("hard_negatives", []))
    json.dump(out, open(done, "w"), indent=1)
    log(f"[audio] {split}: {n} clips, {out['events']} events, fingerprint {out['manifest_sha256'][:12]}")
    return out


def _count(it):
    out = {}
    for x in it:
        k = "fsd50k" if str(x).startswith("fsd50k:") else str(x); out[k] = out.get(k, 0) + 1
    return out


def load_split(root, split, audio=False):
    d = os.path.join(root, split)
    mans = [json.loads(l) for l in open(os.path.join(d, "manifests.jsonl"))]
    return {"feats": np.load(os.path.join(d, "feats.npy"), mmap_mode="r"), "act": np.load(os.path.join(d, "act.npy")), "az": np.load(os.path.join(d, "az.npy")).astype(np.float32),
            "manifests": mans, "done": json.load(open(os.path.join(d, "done.json"))),
            "audio": np.load(os.path.join(d, "audio.npy"), mmap_mode="r") if audio and os.path.exists(os.path.join(d, "audio.npy")) else None}


def dataset_card(root, splits, bank_dir=None):
    card = {"id": "fsp/audio-synth-v1", "label": "SIM", "kind": "audio", "generator": Z.GENERATOR_VERSION, "array": "4-mic circular (XVF3800 class), geometry assumed",
            "sample_rate_hz": 16000, "channels": 4, "features": "4 log-mel (64) + 6 GCC-PHAT (64 lags), 12.5 ms hop; labels at 100 ms",
            "classes": SC.CLASSES, "traps": sorted(SC.TRAPS), "splits": {s: {k: v for k, v in d.items() if k != "config"} | {"config": d["config"]} for s, d in splits.items()},
            "privacy": "voice is a 'voice present' class only; nothing is transcribed or classified for content",
            "provenance": "every clip has a scene manifest (seed, geometry, channel mismatch, site, rover state, beds, events with source and licence)"}
    bp = os.path.join(bank_dir or "", "bank.json")
    if bank_dir and os.path.exists(bp):
        b = json.load(open(bp)); lic = {}
        for c in b["clips"]:
            lic[c["license_key"]] = lic.get(c["license_key"], 0) + 1
        card["open_clips"] = {"source": b.get("source"), "by_license": lic, "skipped_by_license": b.get("skipped_by_license"), "clips": len(b["clips"]),
                              "credits_sha256": hashlib.sha256(json.dumps([[c["id"], c["license"], c["uploader"]] for c in b["clips"]]).encode()).hexdigest()}
    else:
        card["open_clips"] = {"clips": 0, "note": "no open clips: procedural sounds only (offline fallback)"}
    return card
