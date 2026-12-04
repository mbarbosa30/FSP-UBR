"""Event triggers: pure functions over one frame record and a config block. No I/O, no clock, no randomness
(the 1% sample is a hash of the frame number), so every case is a one-line test.

A record is `{"seq", "t", "own": [dets], "ref": [dets] | None, "meta": {"luma", "luma_std", "sat", "context": {...}}}`.
A trigger is `{"kind", "priority", "detail"}`; priority 0 is the most urgent (it orders the upload queue).

Triggers (design doc, ADR-3):
  disagreement   our detector and the reference differ (class-aware IoU match)
  near_threshold a score within `margin` of the deployed threshold for its class
  priority_class person_lying or anomaly seen
  rare_class     a class the training set is short of
  night_rain     night or rain with something detected
  ood            the frame's brightness, contrast or colour is far from the training data (a cheap image-statistics baseline;
                 an embedding distance replaces it when we have one)
  operator_flag  a person pressed the flag
  random_sample  a deterministic 1% sample, so the recorded set is not only the interesting frames
"""
from __future__ import annotations

import hashlib
from typing import Dict, List, Optional, Tuple

from .common import iou


def frame_features(rgb) -> dict:
    """Cheap image statistics from an RGB uint8 array (downsampled, so it costs microseconds)."""
    import numpy as np
    small = rgb[::8, ::8].astype(np.float32)
    luma = 0.299 * small[..., 0] + 0.587 * small[..., 1] + 0.114 * small[..., 2]
    mx, mn = small.max(axis=2), small.min(axis=2)
    sat = np.where(mx > 0, (mx - mn) / np.maximum(mx, 1e-6), 0.0)
    return {"luma": float(luma.mean()), "luma_std": float(luma.std()), "sat": float(sat.mean())}


def _is(d: dict, label: str) -> bool:
    return d["label"] == label or (label == "person_lying" and d.get("posture") == "lying")


def disagreement(own: List[dict], ref: Optional[List[dict]], iou_thr: float = 0.5, min_score: float = 0.3) -> Optional[dict]:
    if ref is None:
        return None
    own = [d for d in own if d["score"] >= min_score]
    ref = [d for d in ref if d["score"] >= min_score]
    only_own, only_ref, mismatch, used = [], [], [], set()
    for o in own:
        best, bj = 0.0, None
        for j, r in enumerate(ref):
            if j in used:
                continue
            v = iou(o["box"], r["box"])
            if v > best:
                best, bj = v, j
        if bj is None or best < iou_thr:
            only_own.append(o["label"])
        else:
            used.add(bj)
            if ref[bj]["label"] != o["label"]:
                mismatch.append([o["label"], ref[bj]["label"]])
    only_ref = [r["label"] for j, r in enumerate(ref) if j not in used]
    if only_own or only_ref or mismatch:
        return {"only_own": sorted(only_own), "only_ref": sorted(only_ref), "label_mismatch": mismatch}
    return None


def near_threshold(own: List[dict], thresholds: Dict[str, float], margin: float) -> Optional[dict]:
    hits = []
    for d in own:
        thr = thresholds.get(d["label"], thresholds.get("default"))
        if thr is not None and abs(d["score"] - thr) <= margin:
            hits.append({"label": d["label"], "score": d["score"], "threshold": thr})
    return {"hits": hits} if hits else None


def has_label(own: List[dict], labels: List[str], min_score: float) -> Optional[dict]:
    found = sorted({d["label"] for d in own if d["score"] >= min_score and any(_is(d, l) for l in labels)})
    return {"labels": found} if found else None


def is_night(meta: dict, night_luma: float) -> bool:
    return meta.get("luma") is not None and meta["luma"] < night_luma


def is_rain(meta: dict, rain_values) -> bool:
    return str((meta.get("context") or {}).get("weather", "")).lower() in {v.lower() for v in rain_values}


def night_rain(own: List[dict], meta: dict, night_luma: float, rain_values, min_detections: int = 1) -> Optional[dict]:
    n, r = is_night(meta, night_luma), is_rain(meta, rain_values)
    if (n or r) and len(own) >= min_detections:
        return {"night": n, "rain": r}
    return None


def ood_score(meta: dict, reference: Dict[str, List[float]]) -> Tuple[float, str]:
    """Largest z-score of the frame's features against the training reference `{feature: [mean, sd]}`."""
    best, which = 0.0, ""
    for k, (mu, sd) in reference.items():
        if meta.get(k) is None or not sd:
            continue
        z = abs(meta[k] - mu) / sd
        if z > best:
            best, which = z, k
    return best, which


def random_sample(seq: int, rate: float, salt: str = "edge") -> bool:
    """Deterministic: the same frame number and salt always give the same answer."""
    if rate <= 0:
        return False
    h = int.from_bytes(hashlib.sha256(f"{salt}:{seq}".encode()).digest()[:8], "big") / 2 ** 64
    return h < rate


def evaluate(rec: dict, cfg: dict, flag: Optional[dict] = None) -> List[dict]:
    """All triggers a record fires under `cfg` (the `triggers` block). `flag` is the operator flag's content, if present."""
    out: List[dict] = []
    own, meta = rec["own"], rec.get("meta", {})

    def add(kind, detail):
        out.append({"kind": kind, "priority": cfg[kind].get("priority", 5), "detail": detail})

    c = cfg["operator_flag"]
    if c["enabled"] and flag is not None:
        add("operator_flag", flag)
    c = cfg["priority_class"]
    if c["enabled"] and (d := has_label(own, c["labels"], c["min_score"])):
        add("priority_class", d)
    c = cfg["disagreement"]
    if c["enabled"] and (d := disagreement(own, rec.get("ref"), c["iou"], c["min_score"])):
        add("disagreement", d)
    c = cfg["near_threshold"]
    if c["enabled"] and (d := near_threshold(own, c["thresholds"], c["margin"])):
        add("near_threshold", d)
    c = cfg["rare_class"]
    if c["enabled"] and (d := has_label(own, c["labels"], c["min_score"])):
        add("rare_class", d)
    c = cfg["night_rain"]
    if c["enabled"] and (d := night_rain(own, meta, c["night_luma"], c["rain_values"], c["min_detections"])):
        add("night_rain", d)
    c = cfg["ood"]
    if c["enabled"]:
        z, which = ood_score(meta, c["reference"])
        if z >= c["z"]:
            add("ood", {"z": round(z, 2), "feature": which})
    c = cfg["random_sample"]
    if c["enabled"] and random_sample(rec["seq"], c["rate"], c["salt"]):
        add("random_sample", {"rate": c["rate"]})
    return sorted(out, key=lambda t: t["priority"])


def apply_cooldown(triggers: List[dict], last: Dict[str, float], now: float, cfg: dict) -> Tuple[List[dict], Dict[str, float]]:
    """Drop a trigger whose kind fired less than `cooldown_s` ago. Returns (kept, new_last); `last` is not modified."""
    new_last, kept = dict(last), []
    for t in triggers:
        cd = cfg[t["kind"]].get("cooldown_s", 0)
        prev = new_last.get(t["kind"])
        if prev is not None and now - prev < cd:
            continue
        new_last[t["kind"]] = now
        kept.append(t)
    return kept, new_last
