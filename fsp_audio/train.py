"""Train and score the audio model: sound event detection + direction of arrival on simulated 4-microphone scenes.

    python -m fsp_audio.train --out ~/fsp-audio/current --data ~/fsp-data-audio-v1 [--bank ~/fsp-data-audio-bank]
    python -m fsp_audio.train --smoke --out /tmp/a --data /tmp/a-data       # tiny, CPU, minutes; numbers mean nothing

Stages, each skipped when its output exists (paste the same command again to resume):
  data   render train / val / test scenes and background-only trap beds (fsp_audio/data.py)
  train  CRNN (fsp_audio/model.py), ACCDOA loss, checkpoint every epoch, best epoch by intrusion-cue recall at 1 false alarm per hour
  eval   eval.json: the patrol ear (each intrusion at 1 false alarm per hour, with bearing), and, separately,
         the classification threshold (macro F1 and its false alarms per hour). Budgets are chosen on validation
         audio and reported on test audio, plus the energy + SRP-PHAT baseline, size, MACs, latency
  post   with HJ_URL and HJ_RUNNER_TOKEN: a public SIM run on the hub with curves, the eval (keyed by its test set's
         sha256), spectrogram + bearing examples, and the signed provenance attestation (gym/provenance.py)
Every number here is SIM (synthetic scenes). Latency is labelled with the machine it was measured on.
"""
import argparse, hashlib, json, math, os, platform, socket, sys, time

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.dirname(HERE)
sys.path.insert(0, os.path.join(ROOT, "gym")); sys.path.insert(0, os.path.join(ROOT, "runner"))
from fsp_audio import array as A, baseline as B, data as D, metrics as Mx, question as Q, scenarios as SC  # noqa: E402

BUDGETS = [0.5, 1.0, 2.0, 5.0]          # false alarms per hour on background-only audio
THRESHOLDS = [round(x, 2) for x in np.arange(0.2, 0.96, 0.05)] + [0.97, 0.98, 0.99, 0.995, 0.998, 0.999, 0.9995, 0.9999]   # fine tail: full run v2 still had
# 4.7 false alarms per hour on validation at 0.95, so budgets of 0.5 to 2 per hour had no threshold at all; the night of
# 7 Dec still had none at 0.998, so the tail goes to 0.9999 (a budget with no threshold still says so)
BASE_THRESHOLDS = [3, 4, 5, 6, 8, 10, 12, 15, 18, 22, 26]   # dB above the clip's noise floor
PRESETS = {   # test background 8 h: zero false alarms then bounds the rate under 0.37/h, so the 0.5/h budget can be shown
    "full":  {"n_train": 8000, "n_val": 800, "n_test": 1600, "n_train_bg": 0.3, "n_val_bg": 540, "n_test_bg": 1440, "bg_s": 20.0, "clip_s": 5.0, "epochs": 60, "batch": 32},
    "tiny":  {"n_train": 16, "n_val": 8, "n_test": 8, "n_train_bg": 0.25, "n_val_bg": 3, "n_test_bg": 3, "bg_s": 5.0, "clip_s": 5.0, "epochs": 1, "batch": 8},
    "smoke": {"n_train": 120, "n_val": 30, "n_test": 40, "n_train_bg": 0.2, "n_val_bg": 12, "n_test_bg": 16, "bg_s": 10.0, "clip_s": 5.0, "epochs": 4, "batch": 16},
}


def _share(v):
    """A 0..1 share for --hard-neg: argparse type, so a bad value fails before anything renders."""
    f = float(v)
    if not 0.0 <= f <= 1.0:
        raise argparse.ArgumentTypeError(f"hard-neg share must be between 0 and 1, got {v}")
    return f


def _env_share(name, default=0.0):
    raw = os.environ.get(name)
    if raw is None:
        return default
    try:
        return _share(raw)
    except (ValueError, argparse.ArgumentTypeError):
        raise SystemExit(f"{name} must be a number between 0 and 1, got {raw!r}")


def log(*a):
    print(*a, flush=True)


# ------------------------------------------------------------------ model in / out
def norm_stats(feats, k=400):
    idx = np.linspace(0, len(feats) - 1, min(k, len(feats))).astype(int)
    x = np.asarray(feats[idx], np.float32)
    return x.mean(axis=(0, 2, 3)).tolist(), (x.std(axis=(0, 2, 3)) + 1e-5).tolist()


def predict(net, feats, mean, std, device, batch=16):
    import torch
    out = []; m = torch.tensor(mean, device=device)[None, :, None, None]; s = torch.tensor(std, device=device)[None, :, None, None]
    net.eval()
    with torch.no_grad():
        for i in range(0, len(feats), batch):
            x = torch.as_tensor(np.asarray(feats[i:i + batch], np.float32), device=device)
            out.append(net((x - m) / s).float().cpu().numpy())
    return np.concatenate(out) if out else np.zeros((0,))


def acc_target(act, az):
    r = np.radians(az); return np.stack([act * np.cos(r), act * np.sin(r)], -1).astype(np.float32)


# ------------------------------------------------------------------ scoring
def score_events(pred, split, thr):
    clips = []
    for i in range(len(pred)):
        if split["manifests"][i]["kind"] != "event":
            continue
        pa, pz = Mx.decode(pred[i], thr)
        clips.append((split["manifests"][i], Mx.match_clip(pa, pz, split["act"][i].astype(bool), split["az"][i])))
    return clips


def count_bg(pred, thr):
    """Predicted events on background-only audio, total and by class."""
    tot, byc = 0, {c: 0 for c in SC.CLASSES}
    for p in pred:
        a, _ = Mx.decode(p, thr)
        for ci, c in enumerate(SC.CLASSES):
            k = len(Mx.segments(a[:, ci])); tot += k; byc[c] += k
    return tot, byc


def intrusion_recall(pred, split, thr, classes):
    """Share of true intrusion events heard at one threshold. Classes outside `classes` do not count."""
    k = n = 0
    for _, res in score_events(pred, split, thr):
        for ci, c in enumerate(SC.CLASSES):
            if c not in classes:
                continue
            for ok, _, _ in res[ci]["true"]:
                k += int(ok); n += 1
    return None if not n else k / n


def any_event(act):
    return act.any(axis=-1)


def agnostic(pred_any, true_any):
    """Class-agnostic events: (matched, missed, false) counts."""
    P = Mx.segments(pred_any); G = Mx.segments(true_any); used = set(); tp = 0
    for g in G:
        for k, p in enumerate(P):
            if k not in used and min(g[1], p[1] + 1) >= max(g[0], p[0] - 1):
                used.add(k); tp += 1; break
    return tp, len(G) - tp, len(P) - len(used)


def operating_points(val_ev, val_bg_pred, val_hours, test_ev_fn, test_bg_pred, test_hours, thresholds, recall_fn):
    """For each budget: the lowest threshold whose VALIDATION false alarms per hour fit the budget; recall and false
    alarms per hour at that threshold on TEST audio."""
    fa_val = {t: count_bg(val_bg_pred, t)[0] / val_hours for t in thresholds} if val_hours else {}
    out = {}
    for b in BUDGETS:
        ok = [t for t in thresholds if fa_val.get(t, 1e9) <= b]
        if not ok:
            out[str(b)] = {"threshold": None, "note": "no threshold reaches this budget on validation audio"}; continue
        t = min(ok); k, n = recall_fn(t); fa, byc = count_bg(test_bg_pred, t); rate, lo, hi = Mx.poisson_ci(fa, test_hours)
        res = b * val_hours >= 1
        out[str(b)] = {"resolvable": res, **({} if res else {"note": "validation background too short to resolve this budget (needs at least 1 / budget hours); the threshold is effectively unconstrained"}), "threshold": t, "recall": round(k / n, 4) if n else None, "recall_ci95": Mx.clopper_pearson(k, n), "n": n,
                       "test_false_alarms_per_h": rate, "test_false_alarms_per_h_ci95": [lo, hi], "val_false_alarms_per_h": round(fa_val[t], 3)}
    return out


def baseline_eval(test, test_bg, val_bg, P, fs=16000):
    """Energy detector + SRP-PHAT on the same audio, class-agnostic. Thresholds for the budgets chosen on validation."""
    def frames_fire(x, thr):
        return B.energy_db(x.astype(np.float32) / 32768.0, fs) > thr
    ev_idx = [i for i, m in enumerate(test["manifests"]) if m["kind"] == "event"]
    E = {i: B.energy_db(np.asarray(test["audio"][i], np.float32) / 32768.0, fs) for i in ev_idx}
    Ebg = [B.energy_db(np.asarray(x, np.float32) / 32768.0, fs) for x in test_bg["audio"]]
    Evb = [B.energy_db(np.asarray(x, np.float32) / 32768.0, fs) for x in val_bg["audio"]] if val_bg.get("audio") is not None else []
    h_test = test_bg["done"]["hours"]; h_val = val_bg["done"]["hours"] if Evb else 0
    def rec(thr):
        k = n = 0
        for i in ev_idx:
            T = len(test["act"][i]); tp, fn, _ = agnostic(E[i][:T] > thr, any_event(test["act"][i]).astype(bool)); k += tp; n += tp + fn
        return k, n
    def fa(Es, thr):
        return sum(len(Mx.segments(e > thr)) for e in Es)
    ops = {}
    for b in BUDGETS:
        ok = [t for t in BASE_THRESHOLDS if h_val and fa(Evb, t) / h_val <= b]
        if not ok:
            ops[str(b)] = {"threshold_db": None, "note": "no threshold reaches this budget on validation audio"}; continue
        t = min(ok); k, n = rec(t); r, lo, hi = Mx.poisson_ci(fa(Ebg, t), h_test)
        res = b * h_val >= 1
        ops[str(b)] = {"resolvable": res, **({} if res else {"note": "validation background too short to resolve this budget (needs at least 1 / budget hours); the threshold is effectively unconstrained"}), "threshold_db": t, "recall": round(k / n, 4) if n else None, "recall_ci95": Mx.clopper_pearson(k, n), "n": n,
                       "test_false_alarms_per_h": r, "test_false_alarms_per_h_ci95": [lo, hi]}
    # direction: SRP-PHAT on the TRUE event frames (oracle detection), so it compares localisation only
    errs = []
    for i in ev_idx:
        x = np.asarray(test["audio"][i], np.float32) / 32768.0; azs, _ = B.srp_phat_frames(x, P, fs)
        act, az = test["act"][i], test["az"][i]
        for ci, c in enumerate(SC.CLASSES):
            for g in Mx.segments(act[:, ci].astype(bool)):
                fr = [t for t in range(g[0], g[1] + 1) if t < len(azs)]
                if fr:
                    e = Mx.event_meta(test["manifests"][i], c, g)
                    errs.append({"cls": c, "err": float(np.median(Mx.angdiff(azs[fr], az[fr, ci]))), "snr": e.get("snr_db"), "range": e.get("range_m")})
    return {"name": "energy detector + SRP-PHAT", "class_agnostic": True, "operating_points": ops, "doa_oracle_frames": Mx.doa_summary(errs),
            "note": "no learning; detection is any-class; its direction is measured on the true event frames, so it is a localisation-only reference"}


def model_agnostic(pred, test, thr):
    k = n = 0
    for i, m in enumerate(test["manifests"]):
        if m["kind"] != "event":
            continue
        a, _ = Mx.decode(pred[i], thr); tp, fn, _ = agnostic(a.any(-1), any_event(test["act"][i]).astype(bool)); k += tp; n += tp + fn
    return k, n


# ------------------------------------------------------------------ latency and size
def size_and_latency(net, device):
    import torch
    from fsp_audio.model import count_macs, count_params
    one_s = torch.zeros(1, 10, 80, 64)   # 1 s of audio = 80 STFT frames
    macs = count_macs(net.cpu(), one_s); params = count_params(net)
    net.to(device).eval(); x = one_s.to(device); ts = []
    with torch.no_grad():
        for i in range(60):
            if device.type == "cuda":
                torch.cuda.synchronize()
            t = time.perf_counter(); net(x)
            if device.type == "cuda":
                torch.cuda.synchronize()
            if i >= 10:
                ts.append((time.perf_counter() - t) * 1000)
    if device.type == "cuda":
        name = torch.cuda.get_device_name(0); label = "DGX" if os.environ.get("FSP_MACHINE_LABEL", "DGX") == "DGX" else os.environ["FSP_MACHINE_LABEL"]
    else:
        name = platform.processor() or platform.machine(); label = os.environ.get("FSP_MACHINE_LABEL", "HOST CPU")
    from fsp_audio import features as Fe
    x1 = np.random.default_rng(0).standard_normal((16000, 4)) * 0.01; tf = []
    for _ in range(5):
        t = time.perf_counter(); Fe.features(x1); tf.append((time.perf_counter() - t) * 1000)
    return {"params": params, "macs_per_s_audio": macs, "model_p50_ms_per_s_audio": round(float(np.percentile(ts, 50)), 3), "model_p95_ms_per_s_audio": round(float(np.percentile(ts, 95)), 3),
            "features_ms_per_s_audio_cpu_numpy": round(float(np.median(tf)), 2), "device": name, "latency_label": label,
            "note": "batch 1, 1 s of 4-channel audio; not measured on the robot computer, whose latency stays unknown until measured there"}


# ------------------------------------------------------------------ examples (SIM): spectrogram + bearings
def example_png(feats_mel, act, az, pred, thr, path, title):
    from PIL import Image, ImageDraw
    mel = np.asarray(feats_mel, np.float32).T[::-1]; lo, hi = np.percentile(mel, 5), np.percentile(mel, 99.5)
    g = np.clip((mel - lo) / (hi - lo + 1e-9), 0, 1)
    rgb = np.stack([g ** 0.7 * 255, g ** 1.2 * 200, (1 - g) * 60 + g * 30], -1).astype(np.uint8)
    W = 800; Hs = 160; Hb = 180; spec = Image.fromarray(rgb).resize((W, Hs))
    img = Image.new("RGB", (W, Hs + Hb + 40), (12, 14, 16)); img.paste(spec, (0, 20)); d = ImageDraw.Draw(img)
    d.text((6, 4), title + "  [SIM]", fill=(240, 236, 228))
    T = act.shape[0]; y0 = Hs + 30; cols = [(255, 176, 0), (90, 200, 250), (120, 220, 120), (240, 120, 120), (200, 140, 255), (255, 255, 255), (255, 120, 200), (160, 160, 90), (100, 255, 220)]
    for deg in (0, 90, 180, 270, 360):
        yy = y0 + Hb - int(deg / 360 * (Hb - 10)) - 5; d.line([(0, yy), (W, yy)], fill=(40, 44, 48)); d.text((W - 34, yy - 11), f"{deg}", fill=(120, 120, 120))
    pa, pz = Mx.decode(pred, thr)
    for t in range(T):
        x = int((t + 0.5) / T * W)
        for ci in range(act.shape[1]):
            if act[t, ci]:
                yy = y0 + Hb - int(az[t, ci] / 360 * (Hb - 10)) - 5; d.ellipse([x - 4, yy - 4, x + 4, yy + 4], outline=cols[ci], width=2)
            if pa[t, ci]:
                yy = y0 + Hb - int(pz[t, ci] / 360 * (Hb - 10)) - 5; d.rectangle([x - 2, yy - 2, x + 2, yy + 2], fill=cols[ci])
    d.text((6, Hs + 22), "bearing (deg, counter-clockwise from the rover's front): circles true, squares predicted", fill=(170, 170, 170))
    img.save(path)


# ------------------------------------------------------------------ hub
def hub_client():
    if not (os.environ.get("HJ_URL") and os.environ.get("HJ_RUNNER_TOKEN")):
        return None
    try:
        import hj
        return hj.Hub()
    except Exception as e:
        log("[hub] not reporting:", e); return None


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--out", required=True); ap.add_argument("--data", required=True); ap.add_argument("--bank", default=None)
    ap.add_argument("--smoke", action="store_true"); ap.add_argument("--preset", choices=sorted(PRESETS), default=None); ap.add_argument("--epochs", type=int); ap.add_argument("--batch", type=int)
    ap.add_argument("--n-train", type=int); ap.add_argument("--n-test", type=int); ap.add_argument("--workers", type=int)
    ap.add_argument("--engine", default=os.environ.get("AUDIO_ENGINE", "auto"), choices=["auto", "pra", "freefield"])
    ap.add_argument("--geometry", default=os.environ.get("AUDIO_GEOMETRY", A.DEFAULT_GEOMETRY))
    ap.add_argument("--p-real", type=float, default=0.7, help="share of events and beds drawn from open clips when a bank exists")
    ap.add_argument("--hard-neg", type=_share, default=_env_share("AUDIO_HARD_NEG", 0.0),
                    help="share of training event clips that also get one hard-negative source (0 = off, the old recipe; 1 = every training event clip). Training only: val/test/background splits never get one, so the eval that judges the experiment is the eval that judged the baseline")
    ap.add_argument("--noise-bank", default=os.environ.get("AUDIO_NOISE_BANK") or None,
                    help="directory of field-noise excerpts (index.json). Training clips only. The hearing test never reads it")
    ap.add_argument("--noise-share", type=_share, default=_env_share("AUDIO_NOISE_SHARE", 1.0),
                    help="share of training clips that get one field-noise excerpt, added after the labels are fixed")
    ap.add_argument("--name", default=None); ap.add_argument("--model-id", default="hj/audio-seld-crnn"); ap.add_argument("--dataset-id", default="fsp/audio-synth-v1")
    ap.add_argument("--no-post", action="store_true")
    ap.add_argument("--max-min", type=float, default=float(os.environ.get("AUDIO_MAX_MIN", "25")), help="training time cap in minutes: the epoch count is sized to fit it from a timed warm-up (0: no cap)")
    a = ap.parse_args()
    a.smoke = a.smoke or a.preset in ("smoke", "tiny")
    cfg = dict(PRESETS[a.preset or ("smoke" if a.smoke else "full")])
    for k in ("epochs", "batch", "n_train", "n_test"):
        if getattr(a, k) is not None:
            cfg[k] = getattr(a, k)
    out, root = os.path.expanduser(a.out), os.path.expanduser(a.data); os.makedirs(out, exist_ok=True)
    bank = os.path.expanduser(a.bank) if a.bank else None
    t_start = time.time()
    import torch
    from fsp_audio.model import SELDNet
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    log(f"[audio] device {device}; out {out}; data {root}; bank {bank or 'none (procedural sounds only)'}")

    # ---- data
    noise_bank = os.path.expanduser(a.noise_bank) if a.noise_bank else None
    if noise_bank and not os.path.exists(os.path.join(noise_bank, "index.json")):
        raise SystemExit(f"field-noise bank has no index.json: {noise_bank}")
    R = lambda split, n, dur, mix, keep, hard_neg=0.0: D.render_split(
        root, split, n, dur, mix, bank, a.engine, a.geometry, a.p_real, a.workers, keep, log, hard_neg=hard_neg,
        noise_bank=noise_bank, noise_share=a.noise_share if noise_bank else 0.0)
    n_tr_bg = cfg["n_train_bg"]
    done = {"train": R("train", cfg["n_train"], cfg["clip_s"], n_tr_bg, False, hard_neg=a.hard_neg), "val": R("val", cfg["n_val"], cfg["clip_s"], 0.0, False),
            "test": R("test", cfg["n_test"], cfg["clip_s"], 0.0, True), "val_bg": R("val_bg", cfg["n_val_bg"], cfg["bg_s"], 1.0, True),
            "test_bg": R("test_bg", cfg["n_test_bg"], cfg["bg_s"], 1.0, True)}
    card = D.dataset_card(root, done, bank)
    noise_card = None
    if noise_bank:
        idx = json.load(open(os.path.join(noise_bank, "index.json")))
        noise_card = {"source": idx.get("source"), "license": idx.get("license"), "doi": idx.get("doi"),
                      "citation": idx.get("citation"), "clips": len(idx.get("clips") or []),
                      "role": "training negatives only", "change": idx.get("change")}
        card["field_noise"] = noise_card
    json.dump(card, open(os.path.join(out, "dataset_card.json"), "w"), indent=1)
    test_sha = hashlib.sha256((done["test"]["manifest_sha256"] + done["test_bg"]["manifest_sha256"]).encode()).hexdigest()
    log(f"[audio] data ready in {(time.time() - t_start) / 60:.1f} min; test set {test_sha[:12]}")
    if a.hard_neg:
        log(f"[audio] hard negatives on: share {a.hard_neg} of training event clips, {done['train'].get('hard_negatives', 0)} rendered "
            f"({done['train'].get('hard_neg_by_kind', {})}); the eval splits are unchanged, so the test set is the baseline's")
    if noise_bank:
        log(f"[audio] field noise on: share {a.noise_share} of training clips, {done['train'].get('field_noise_clips', 0)} rendered; "
            f"val and test stay without it")

    # ---- hub run (one per output folder; a resumed run keeps its id)
    hub = None if a.no_post else hub_client(); run = None; hubf = os.path.join(out, "hub.json")
    if hub:
        import hj
        rid = (json.load(open(hubf)).get("run_id") if os.path.exists(hubf) else None)
        if not rid:
            r = hub.start_run(a.name or ("audio SELD smoke" if a.smoke else "audio SELD CRNN (SIM)"), kind="train", visibility="public", model_id=a.model_id,
                              dataset_id=a.dataset_id, suite_id="fsp/audio-sim", track=False,
                              config={"recipe": "audio", "label": "SIM", "source": "synthetic", "kind": "audio", "classes": SC.CLASSES, "array": "4-mic circular, geometry assumed",
                                      "geometry": a.geometry, "engine": a.engine, "epochs": cfg["epochs"], "hard_neg_share": a.hard_neg,
                                      "field_noise": noise_card, "clips": {k: v["clips"] for k, v in done.items()}})
            rid = r.id; json.dump({"run_id": rid}, open(hubf, "w"))
        run = hj.Run(hub, rid)
        if os.environ.get("FSP_PIPELINE"):
            try:
                import pipeline; pipeline.link(os.environ["FSP_PIPELINE"], "audio_run", rid)
            except Exception as e:
                log("[audio] pipeline link skipped:", e)

    # Live heartbeat: audio logged metrics per epoch but never heartbeated, so both
    # the audio run and the parent pipeline run read Stalled for the whole stage.
    # Epochs here are ~a minute, so a per-epoch beat (throttled to 60 s inside
    # Heartbeat/forward_heartbeat) is enough; the parent's silence during the data
    # render before training is covered by fsp_full.sh's background heartbeat loop.
    # Never raises, never blocks training.
    hb = None
    _pipe = {"mod": None}

    def forward_parent(stage, frac, metrics=None, log_tail=None, epoch=None):
        if not os.environ.get("FSP_PIPELINE"):
            return
        try:
            if _pipe["mod"] is None:
                import pipeline as _p
                _pipe["mod"] = _p
            _pipe["mod"].forward_heartbeat(os.environ["FSP_PIPELINE"], stage, frac, metrics=metrics,
                                           log_tail=log_tail, epoch=epoch)
        except Exception as e:
            log("[audio] parent heartbeat skipped:", e)

    if run:
        try:
            hb = hj.Heartbeat(hub, run.id)
        except Exception as e:
            log("[audio] heartbeat off:", e)

    # ---- train
    tr, va = D.load_split(root, "train"), D.load_split(root, "val")
    ck = os.path.join(out, "last.pt"); best_p = os.path.join(out, "best.pt"); hist_p = os.path.join(out, "history.json")
    net = SELDNet(n_classes=len(SC.CLASSES)).to(device)
    opt = torch.optim.AdamW(net.parameters(), lr=1e-3, weight_decay=1e-4)
    ep_p = os.path.join(out, "epochs.json")
    if os.path.exists(ep_p):   # a resumed run keeps the epoch count it sized at the start (the LR schedule depends on it)
        cfg["epochs"] = json.load(open(ep_p))["epochs"]
    elif a.max_min and not os.path.exists(ck):   # size the epochs to the time cap from a timed warm-up (no weight update)
        nb = math.ceil(len(tr["act"]) / cfg["batch"]); k = min(8, nb); Xw = np.asarray(tr["feats"][:cfg["batch"] * k], np.float32)
        mw, sw = norm_stats(tr["feats"]); mw_ = torch.tensor(mw, device=device)[None, :, None, None]; sw_ = torch.tensor(sw, device=device)[None, :, None, None]
        Yw = torch.as_tensor(acc_target(tr["act"][:cfg["batch"] * k], tr["az"][:cfg["batch"] * k]), device=device)
        for rep_ in range(2):   # the first pass warms up kernels; the second is timed
            t0 = time.time()
            for i in range(k):
                x = (torch.as_tensor(Xw[i * cfg["batch"]:(i + 1) * cfg["batch"]], device=device) - mw_) / sw_
                torch.nn.functional.mse_loss(net(x), Yw[i * cfg["batch"]:(i + 1) * cfg["batch"]]).backward(); opt.zero_grad()
            if device.type == "cuda":
                torch.cuda.synchronize()
            per = (time.time() - t0) / k
        ep_s = per * nb * (1 + 0.35 * len(va["act"]) / max(1, len(tr["act"])) + 0.15)   # train + validation pass + overhead
        fit = max(3, int(a.max_min * 60 // max(ep_s, 1e-6)))
        if fit < cfg["epochs"]:
            log(f"[audio] {cfg['epochs']} epochs would take ~{cfg['epochs'] * ep_s / 60:.0f} min on {device}; sizing to {fit} epochs for the {a.max_min:g} min cap")
            cfg["epochs"] = fit
        else:
            log(f"[audio] {cfg['epochs']} epochs, ~{cfg['epochs'] * ep_s / 60:.0f} min on {device} (cap {a.max_min:g} min)")
        json.dump({"epochs": cfg["epochs"], "est_epoch_s": round(ep_s, 2), "device": str(device), "cap_min": a.max_min}, open(ep_p, "w"))
    sched = torch.optim.lr_scheduler.OneCycleLR(opt, max_lr=2e-3, total_steps=cfg["epochs"] * math.ceil(len(tr["act"]) / cfg["batch"]))
    hist, ep0, best = [], 0, -1.0
    best_metric = "intrusion_recall_at_1_per_h"
    mean, std = norm_stats(tr["feats"])
    if os.path.exists(ck):
        s = torch.load(ck, map_location=device, weights_only=False); net.load_state_dict(s["model"]); opt.load_state_dict(s["opt"]); sched.load_state_dict(s["sched"])
        ep0, best, hist, mean, std = s["epoch"] + 1, s["best"], s["hist"], s["mean"], s["std"]
        if s.get("best_metric") != best_metric:
            best = -1.0
            log(f"[audio] resuming at epoch {ep0}; the saved checkpoint was kept for a different score, so the next keep uses intrusion-cue recall at 1 false alarm per hour")
        else:
            log(f"[audio] resuming at epoch {ep0}")
    Xtr = np.asarray(tr["feats"], np.float16) if ep0 < cfg["epochs"] else None
    vb_split = D.load_split(root, "val_bg") if ep0 < cfg["epochs"] else None
    Ytr = acc_target(tr["act"], tr["az"])
    m_ = torch.tensor(mean, device=device)[None, :, None, None]; s_ = torch.tensor(std, device=device)[None, :, None, None]
    for ep in range(ep0, cfg["epochs"]):
        net.train(); perm = np.random.default_rng(ep).permutation(len(Ytr)); L = 0.0; t0 = time.time()
        for i in range(0, len(perm), cfg["batch"]):
            j = np.sort(perm[i:i + cfg["batch"]])
            x = (torch.as_tensor(Xtr[j], device=device).float() - m_) / s_; y = torch.as_tensor(Ytr[j], device=device)
            # Output is (batch, time, class, xy). Footsteps and voice are the person on foot.
            w = torch.ones(y.shape[2], device=device)
            for name, gain in (("footsteps", 3.0), ("voice", 3.0)):
                w[SC.CLASSES.index(name)] = gain
            err = (net(x) - y) ** 2
            loss = (err * w.view(1, 1, -1, 1)).sum() / (err.shape[0] * err.shape[1] * err.shape[3] * float(w.sum()))
            opt.zero_grad(); loss.backward(); torch.nn.utils.clip_grad_norm_(net.parameters(), 5.0); opt.step(); sched.step(); L += loss.item() * len(j)
        pv = predict(net, va["feats"], mean, std, device)
        vloss = float(np.mean((pv - acc_target(va["act"], va["az"])) ** 2))
        sm = Mx.summarize(score_events(pv, va, 0.5), SC.CLASSES, 0, 0)   # classification diagnostic only; it does not keep the checkpoint
        hours = (vb_split["done"]["hours"] if vb_split else 0) or 0
        pvb = predict(net, vb_split["feats"], mean, std, device, 4) if vb_split is not None and hours else None
        fa_val = {t: (count_bg(pvb, t)[0] / hours if pvb is not None else None) for t in THRESHOLDS} if pvb is not None else {}
        thr_b, met = Q.threshold_for_budget(fa_val, Q.PATROL_BUDGET_PER_H)
        if thr_b is None:
            thr_b, met = 0.5, False
        irec = intrusion_recall(pv, va, thr_b, SC.INTRUSION_CUES)
        h = {"epoch": ep, "train/loss": round(L / len(perm), 5), "val/loss": round(vloss, 5), "val/macro_f1": sm["pooled"]["macro_f1"], "val/recall": sm["pooled"]["recall"],
             "val/intrusion_recall_at_budget": None if irec is None else round(irec, 4), "val/budget_threshold": thr_b, "val/budget_met": met,
             "val/doa_median_deg": sm["doa"].get("median_deg"), "sec": round(time.time() - t0, 1)}
        hist.append(h); log(json.dumps(h))
        if irec is not None and irec > best:
            best = irec; torch.save({"model": net.state_dict(), "mean": mean, "std": std, "classes": SC.CLASSES, "epoch": ep, "best_metric": best_metric}, best_p)
        elif best < 0 and not os.path.exists(best_p):
            torch.save({"model": net.state_dict(), "mean": mean, "std": std, "classes": SC.CLASSES, "epoch": ep, "best_metric": "unscored"}, best_p)
        torch.save({"model": net.state_dict(), "opt": opt.state_dict(), "sched": sched.state_dict(), "epoch": ep, "best": best, "best_metric": best_metric, "hist": hist, "mean": mean, "std": std}, ck)
        json.dump(hist, open(hist_p, "w"))
        if run:
            try: run.log(ep, {k: v for k, v in h.items() if k not in ("epoch", "sec") and v is not None})
            except Exception: pass
            _m = {k: v for k, v in h.items() if k in ("val/intrusion_recall_at_budget", "val/macro_f1", "val/recall", "train/loss") and v is not None}
            _ear = h.get("val/intrusion_recall_at_budget")
            _tail = f"epoch {ep}: intrusion recall at 1/h {(_ear if _ear is not None else float('nan')):.3f}"
            if hb:
                hb.beat(stage="audio", epoch=ep, progress=(ep + 1) / max(1, cfg["epochs"]),
                        metrics=_m, log_tail=_tail)
            forward_parent("audio", (ep + 1) / max(1, cfg["epochs"]), metrics=_m, log_tail=_tail, epoch=ep)

    # ---- eval
    ev_p = os.path.join(out, "eval.json")
    if os.path.exists(ev_p) and json.load(open(ev_p)).get("test_set_sha256") == test_sha:
        ev = json.load(open(ev_p)); log("[audio] eval already done")
    else:
        s = torch.load(best_p, map_location=device, weights_only=False); net.load_state_dict(s["model"])
        te, tb, vb = D.load_split(root, "test", audio=True), D.load_split(root, "test_bg", audio=True), D.load_split(root, "val_bg", audio=True)
        pv = predict(net, va["feats"], mean, std, device); pt = predict(net, te["feats"], mean, std, device)
        pb, pvb = predict(net, tb["feats"], mean, std, device, 4), predict(net, vb["feats"], mean, std, device, 4)
        f1v = {t: Mx.summarize(score_events(pv, va, t), SC.CLASSES, 0, 0)["pooled"]["macro_f1"] or 0 for t in THRESHOLDS}
        thr = max(f1v, key=lambda t: (f1v[t], -t)); log(f"[audio] classification threshold {thr} (best validation macro F1 {f1v[thr]:.3f}); the patrol ear uses the 1 per hour budget, not this one")
        clips = score_events(pt, te, thr); fa, fab = count_bg(pb, thr); h_bg = tb["done"]["hours"]
        sm = Mx.summarize(clips, SC.CLASSES, h_bg, fa, fab)
        def rec_cls(t, classes=None):
            k = n = 0
            for man, res in score_events(pt, te, t):
                for ci, c in enumerate(SC.CLASSES):
                    if classes and c not in classes:
                        continue
                    for ok, _, _ in res[ci]["true"]:
                        k += int(ok); n += 1
            return k, n
        ops = operating_points(va, pvb, vb["done"]["hours"], None, pb, h_bg, THRESHOLDS, rec_cls)
        ops_intr = operating_points(va, pvb, vb["done"]["hours"], None, pb, h_bg, THRESHOLDS, lambda t: rec_cls(t, SC.INTRUSION_CUES))
        ops_any = operating_points(va, pvb, vb["done"]["hours"], None, pb, h_bg, THRESHOLDS, lambda t: model_agnostic(pt, te, t))
        ear_point = ops_intr.get(str(Q.PATROL_BUDGET_PER_H)) or {}
        if ear_point.get("threshold") is not None:
            scored = score_events(pt, te, ear_point["threshold"])
            by_light = {}
            for man, res in scored:
                light = man.get("tod")
                if light not in ("day", "dusk", "night"):
                    continue
                k = n = 0
                for ci, c in enumerate(SC.CLASSES):
                    if c not in SC.INTRUSION_CUES:
                        continue
                    for ok, _, _ in res[ci]["true"]:
                        k += int(ok); n += 1
                if n:
                    by_light.setdefault(light, []).append({"clip": man.get("seed"), "passes": k, "trials": n})
            if by_light:
                from fsp_audio.scenes import bed_offset_sweep
                ear_point["by_light"] = {light: {"clips": rows, "passes": sum(r["passes"] for r in rows), "n": sum(r["trials"] for r in rows)} for light, rows in by_light.items()}
                ear_point["bed_offset"] = bed_offset_sweep()
        if ear_point.get("threshold") is None:
            ear = Q.patrol_hearing({}, ear_point, SC.INTRUSION_CUES)
            sweep_rates = None
        else:
            ear_fa, ear_fab = count_bg(pb, ear_point["threshold"])
            ear = Q.patrol_hearing(Mx.summarize(scored, SC.CLASSES, h_bg, ear_fa, ear_fab), ear_point, SC.INTRUSION_CUES)
            sweep_rates = {0.0: ear_fa / h_bg} if h_bg else None
        from fsp_audio.scenes import bed_false_alarm_sweep
        ear_point["bed_false_alarms"] = bed_false_alarm_sweep(ear_point.get("threshold"), sweep_rates)
        if isinstance(ear, dict):
            ear["bed_false_alarms"] = ear_point["bed_false_alarms"]
        sm["false_alarms"]["role"] = "classification_threshold"
        sm["false_alarms"]["note"] = Q.NOT_THE_PATROL_EAR
        P = A.geometry(a.geometry); base = baseline_eval(te, tb, vb, P)
        size = size_and_latency(net, device)
        ev = {"schema": "fsp.audio-eval/0.1", "kind": "audio", "label": "SIM", "source": "synthetic", "model_id": a.model_id, "dataset_id": a.dataset_id,
              "hard_neg_share": a.hard_neg,
              "test_set_sha256": test_sha, "test_sets": {"events": done["test"]["manifest_sha256"], "background": done["test_bg"]["manifest_sha256"]},
              "images": None, "clips": done["test"]["clips"], "background_hours": h_bg, "classes": SC.CLASSES, "threshold": thr,
              "threshold_role": "classification", "threshold_rule": "best macro F1 on validation scenes; not the threshold the patrol installs",
              "patrol_hearing": ear,
              **sm, "recall_by_snr_db": Mx.recall_by(clips, SC.CLASSES, "snr_db", Mx.SNR_BINS), "recall_by_range_m": Mx.recall_by(clips, SC.CLASSES, "range_m", Mx.RANGE_BINS),
              "recall_by_scenario": _by_scenario(clips), "false_alarms_by_trap": _fa_by_trap(pb, tb, thr),
              "operating_points": {"all_classes": ops, "intrusion_cues": ops_intr, "any_event": ops_any, "budgets_per_h": BUDGETS,
                                   "rule": "threshold = the lowest whose false alarms per hour on VALIDATION background audio fit the budget; recall and false alarms reported on TEST audio"},
              "baseline": base, "model": {"arch": "CRNN (3 conv blocks + GRU 96, ACCDOA head)", **size}, "array": {"geometry": a.geometry, "status": "assumed", "fs": 16000, "mics": 4},
              "dataset_card": {k: card[k] for k in ("id", "generator", "classes", "traps", "open_clips")}, "epochs": cfg["epochs"], "epochs_sizing": json.load(open(ep_p)) if os.path.exists(ep_p) else None, "best_epoch": int(s.get("epoch", -1)),
              "smoke": bool(a.smoke), "made": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}
        json.dump(ev, open(ev_p, "w"), indent=1)
        exdir = os.path.join(out, "examples"); os.makedirs(exdir, exist_ok=True); ex = []
        pick = [i for i, m in enumerate(te["manifests"]) if m["kind"] == "event"][:: max(1, len(te["manifests"]) // 6)][:4]
        for k, i in enumerate(pick):
            m = te["manifests"][i]; ttl = ", ".join(f"{e['cls']} {e['range_m']:.0f} m, SNR {e['snr_db']:.0f} dB" for e in m["events"])
            p = os.path.join(exdir, f"ex{k}.png"); example_png(te["feats"][i][0], te["act"][i], te["az"][i], pt[i], thr, p, ttl); ex.append({"file": f"examples/ex{k}.png", "title": ttl})
        ev["examples"] = ex; json.dump(ev, open(ev_p, "w"), indent=1)
    try:
        import provenance
        ev["attestation"] = provenance.attest(out, "audio-eval", [os.path.join(out, f) for f in ("best.pt", "eval.json", "history.json", "dataset_card.json")],
                                              [os.path.join(root, s_, "done.json") for s_ in ("train", "val", "test", "val_bg", "test_bg")], label="SIM")
    except Exception as e:
        log("[audio] provenance skipped:", e)
    _print_summary(ev)
    if run:
        post(hub, run, ev, out, card, a)
    log(f"[audio] done in {(time.time() - t_start) / 60:.1f} min -> {out}")


def _by_scenario(clips):
    agg = {}
    for man, res in clips:
        for ci, c in enumerate(SC.CLASSES):
            for ok, _, g in res[ci]["true"]:
                s = Mx.event_meta(man, c, g).get("scenario")
                if s:
                    x = agg.setdefault(s, [0, 0]); x[0] += int(ok); x[1] += 1
    return {s: {"recall": round(k / n, 4), "ci95": Mx.clopper_pearson(k, n), "n": n} for s, (k, n) in sorted(agg.items())}


def _fa_by_trap(pred, split, thr):
    agg = {}
    for p, m in zip(pred, split["manifests"]):
        a, _ = Mx.decode(p, thr); k = sum(len(Mx.segments(a[:, ci])) for ci in range(a.shape[1]))
        x = agg.setdefault(m["trap"], [0, 0.0]); x[0] += k; x[1] += m["duration_s"] / 3600
    return {t: dict(zip(("per_hour", "lo", "hi"), Mx.poisson_ci(k, h)), count=k, hours=round(h, 4)) for t, (k, h) in sorted(agg.items())}


def _print_summary(ev):
    ph = ev.get("patrol_hearing") or {}
    if ph.get("by_class"):
        bits = "  ".join(f"{c} {(v.get('recall') or 0):.2f} n={v.get('n')}" for c, v in ph["by_class"].items())
        log(f"[audio] patrol ear, each intrusion at <= 1 false alarm/h (threshold {ph.get('threshold')}): {bits}")
        log(f"[audio] patrol ear, synthetic background at that threshold: {ph.get('sim_background_false_alarms_per_h')} per hour (95% {ph.get('sim_background_false_alarms_per_h_ci95')})")
    elif ph:
        log(f"[audio] patrol ear: {ph.get('note')}")
    pc = ev["per_class"]; log("[audio] classification threshold, not the patrol ear, per class (F1 / recall):  " + "  ".join(f"{c} {v['f1']:.2f}/{(v['recall'] or 0):.2f}" for c, v in pc.items()))
    d = ev["doa"]; log(f"[audio] classification threshold direction error: median {d.get('median_deg')} deg, p90 {d.get('p90_deg')} deg (n={d.get('n')}); baseline SRP-PHAT on true frames: median {ev['baseline']['doa_oracle_frames'].get('median_deg')} deg")
    fa = ev["false_alarms"]; log(f"[audio] classification threshold false alarms, not the patrol ear: {fa['per_hour']} per hour (95% {fa['per_hour_ci95']}) over {fa['hours']} h of background-only audio")
    for b, o in ev["operating_points"]["any_event"].items():
        bo = ev["baseline"]["operating_points"].get(b, {})
        log(f"[audio] SIM any-event recall at <= {b} false alarms/h: model {o.get('recall')} {o.get('recall_ci95')}  vs baseline {bo.get('recall')} {bo.get('recall_ci95')}"
            + ("" if o.get("resolvable", True) else "  (NOT resolvable: validation background too short for this budget)"))
    m = ev["model"]; log(f"[audio] size {m['params']:,} params, {m['macs_per_s_audio'] / 1e6:.1f} M MACs per second of audio; {m['latency_label']} {m['device']}: p50 {m['model_p50_ms_per_s_audio']} ms per second of audio")


def post(hub, run, ev, out, card, a):
    """Public SIM run: the eval keyed by its test set, examples as small PNG blobs, model and dataset cards, summary."""
    import base64
    try:
        hub.publish("suite", "fsp/audio-sim", "Hearing on simulated scenes", {"source": "synthetic", "label": "SIM", "classes": SC.CLASSES, "traps": sorted(SC.TRAPS)},
                    summary="Sound events and their bearings on simulated 4-microphone scenes, with false alarms per hour on background-only audio. SIM only.")
        hub.publish("dataset", a.dataset_id, "Simulated patrol soundscapes (4-mic)", {**card, "source": "synthetic"}, summary="Seeded outdoor scenes for a 4-microphone array: events, traps and beds, with per-clip manifests and open-clip licences.")
        hub.publish("model", a.model_id, "Audio SELD CRNN", {"family": "audio", "source": "synthetic", "eval": {k: ev[k] for k in ("label", "pooled", "doa", "false_alarms", "patrol_hearing", "test_set_sha256", "threshold", "threshold_role") if k in ev} | {"run_id": run.id, "attestation": ev.get("attestation")}},
                    summary="Sound event detection + direction of arrival from 4 raw microphones. SIM scores.")
        hub.post_eval(run.id, {k: v for k, v in ev.items() if k != "examples"}, role="final")
        keys = []
        for e in ev.get("examples", []):
            k = f"audio/{run.id}/{os.path.basename(e['file'])}"; hub.blob(k, open(os.path.join(out, e["file"]), "rb").read(), "image/png"); keys.append({"key": k, "title": e["title"]})
        hist = json.load(open(os.path.join(out, "history.json")))
        run.finish("done", {"label": "SIM", "source": "synthetic", "kind": "audio", "audio": _compact(ev), "examples": keys, "attestation": ev.get("attestation"),
                            "epochs_done": len(hist), "test_set_sha256": ev["test_set_sha256"]})
        log(f"[audio] posted: {os.environ.get('HJ_URL', '')}/hub/#/run/{run.id}")
        json.dump({"run_id": run.id, "posted": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}, open(os.path.join(out, "posted.json"), "w"))
    except Exception as e:
        log("[hub] posting failed:", e)


def _compact(ev):
    keep = ("label", "threshold", "pooled", "per_class", "doa", "false_alarms", "recall_by_snr_db", "recall_by_range_m", "recall_by_scenario", "false_alarms_by_trap", "operating_points", "model", "array", "clips", "background_hours", "test_set_sha256")
    out = {k: ev[k] for k in keep if k in ev}
    out["baseline"] = {k: ev["baseline"][k] for k in ("name", "operating_points", "doa_oracle_frames", "note")}
    return out


if __name__ == "__main__":
    main()
