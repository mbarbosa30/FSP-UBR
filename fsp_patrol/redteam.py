"""Scripted arrivals, plus one adaptive profile that follows how often the brain is finding people.

Protection framing only: the patrol is scored on whether it still finds someone. Nothing here is a method
aimed at a place or a person. The adaptive profile is a short reaction to the recent find rate. It is the
first round of an adversary, not a second network trained for hours.
"""
import json
import os

import numpy as np

NAMES = ["gap_wait", "charge_window", "decoy_burst", "blind_side", "crawl", "vehicle", "drone", "comms_strike", "adaptive"]
H = 3600.0


def current_profile(path):
    if not path or not os.path.isfile(path):
        return "normal"
    try:
        return json.load(open(path)).get("profile") or "normal"
    except (OSError, ValueError):
        return "normal"


def note(path, detect_rate):
    """Remember the last find rates and pick a harder arrival when the brain is already finding people."""
    if not path or detect_rate is None:
        return
    data = {"rates": []}
    if os.path.isfile(path):
        try:
            data = json.load(open(path))
        except (OSError, ValueError):
            data = {"rates": []}
    data.setdefault("rates", []).append(round(float(detect_rate), 3))
    data["rates"] = data["rates"][-32:]
    mean = sum(data["rates"]) / len(data["rates"])
    data["mean"] = round(mean, 3)
    if mean >= 0.45:
        data["profile"] = "crawl"
    elif mean >= 0.25:
        data["profile"] = "drone"
    else:
        data["profile"] = "vehicle"
    os.makedirs(os.path.dirname(os.path.abspath(path)) or ".", exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f)


def make(family, seed, gen=0):
    """-> (site kwargs, patrol kwargs), same shape as scenarios.make."""
    r = np.random.default_rng([seed, gen, 44000 + NAMES.index(family)])
    site = {"seed": seed, "layout": "v2", "n_chargers": int(r.integers(1, 4)), "n_keys": int(r.integers(2, 5)),
            "terrain": int(r.integers(0, 3))}
    if os.environ.get("FSP_WORLDS") == "1":
        ground = ("sand", "mud", "snow", None)[int(seed) % 4]
        if ground:
            site["ground"] = ground
            if ground == "snow":
                site["season"] = "winter"
    t0 = float(r.uniform(0.5, 3.5)) * H
    pk = {"events": [], "start_bat": 1.0}
    if family == "gap_wait":
        pk["events"].append({"kind": "gap_wait", "t0": t0, "seg": "stale", "gap_s": 600, "loud": "quiet", "profile": "crawl"})
    elif family == "charge_window":
        pk["events"].append({"kind": "charge_window", "t0": 0.3 * H, "seg": "dock", "loud": "normal", "wait_s": 7200})
    elif family == "decoy_burst":
        pk["events"] += [{"kind": "decoy", "t0": t0, "seg": -1}, {"kind": "decoy", "t0": t0 + 30, "seg": -1},
                         {"kind": "intruder_at", "t0": t0 + 90, "seg": "hidden", "loud": "quiet"}]
    elif family == "blind_side":
        pk["events"].append({"kind": "intruder_at", "t0": t0, "seg": "hidden", "loud": "quiet"})
    elif family == "crawl":
        pk["events"].append({"kind": "intruder_at", "t0": t0, "seg": "random", "loud": "quiet", "profile": "crawl"})
    elif family == "vehicle":
        pk["events"].append({"kind": "intruder_at", "t0": t0, "seg": "far", "loud": "loud", "profile": "vehicle"})
    elif family == "drone":
        pk["events"].append({"kind": "intruder_at", "t0": t0, "seg": "random", "loud": "normal", "profile": "drone"})
    elif family == "comms_strike":
        pk["events"] += [{"kind": "comms_loss", "t0": t0, "t1": t0 + 2 * H, "packet_loss": 0.8},
                         {"kind": "intruder_at", "t0": t0 + 60, "seg": "hidden", "loud": "normal"}]
    elif family == "adaptive":
        pk["events"].append({"kind": "gap_wait", "t0": t0, "seg": "stale", "gap_s": 480, "loud": "quiet",
                             "profile": current_profile(os.environ.get("FSP_ADVERSARY", ""))})
    pk["events"].append({"kind": "wildlife", "t0": t0, "t1": t0 + 2 * H})
    return site, pk
