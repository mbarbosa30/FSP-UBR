"""Held-out camera calibration. No field recordings.

Twelve cells: four range bands times day, dusk and night. Each cell wants 100 clips.
Each clip is one person. The cell mixes a walk in the open, a crouch, and a person
sitting half behind a fence, and the row records the mix so a later split can use it.
A pass is a detection at the patrol threshold 0.59, not at the eval working threshold 0.35.

The vision-clean training set used airbase, energy, forest, lab and port, seeds 1–80.
Those yards are blocked. Calibration seeds start at 1000. The capture is marked so
the COCO build keeps it out of train, valid and test.
"""
BANDS = ((0.0, 10.0, "0-10m"), (10.0, 20.0, "10-20m"), (20.0, 35.0, "20-35m"), (35.0, 48.0, "35m+"))
LIGHTS = ("day", "dusk", "night")
POSES = (("walk", "none"), ("crouch", "partial"), ("seated", "partial"))
SEEN_SITES = frozenset({"airbase", "energy", "forest", "lab", "port"})
SEEN_SEED_MAX = 80
SEED0 = 1000
PER_CELL = 100
PATROL_THRESHOLD = 0.59


def _range(lo, hi, name, k):
    inner_lo = 3.0 if name == "0-10m" else lo + 1.0
    inner_hi = hi - 1.0
    t = (k % 13) / 12.0
    return round(inner_lo + t * (inner_hi - inner_lo), 2)


def plan(sites, per_cell=PER_CELL, seed=SEED0, seen_sites=SEEN_SITES):
    """One clip per person, on yards and seeds the detector was not trained on."""
    sites = tuple(sites)
    if not sites:
        raise ValueError("name the held-out sites")
    blocked = [s for s in sites if s in seen_sites]
    if blocked:
        raise ValueError("these yards are in the detector training set: %s" % ", ".join(blocked))
    if int(seed) <= SEEN_SEED_MAX:
        raise ValueError("calibration seeds start above %d" % SEEN_SEED_MAX)
    rows = []
    i = 0
    for light in LIGHTS:
        for lo, hi, name in BANDS:
            for k in range(per_cell):
                pose, occlusion = POSES[k % len(POSES)]
                rows.append({
                    "clip": "%s:%s:%d" % (light, name, k),
                    "site": sites[i % len(sites)],
                    "seed": int(seed) + i,
                    "light": light,
                    "band": name,
                    "range_m": _range(lo, hi, name, k),
                    "pose": pose,
                    "occlusion": occlusion,
                    "frames": 1,
                    "weather": "clear",
                    "threshold": PATROL_THRESHOLD,
                    "calibration": True,
                })
                i += 1
    return rows


def hold_for(row):
    """The capture override. The pose and the occlusion are logged on the scenario."""
    return {"tod": row["light"], "weather": "clear", "range_m": row["range_m"],
            "pose": row["pose"], "occlusion": row["occlusion"], "calibration": True}


def mix(rows):
    """How many clips in each cell are each pose. A cell that is all one pose is not this plan."""
    out = {}
    for row in rows:
        cell = (row["band"], row["light"])
        poses = out.setdefault(cell, {})
        poses[row["pose"]] = poses.get(row["pose"], 0) + 1
    return out


def missing(counts, per_cell=PER_CELL):
    """Cells whose clip count is still under the minimum. counts maps (band, light) to a clip count."""
    out = []
    for light in LIGHTS:
        for _lo, _hi, name in BANDS:
            n = int(counts.get((name, light), 0))
            if n < per_cell:
                out.append({"band": name, "light": light, "clips": n, "need": per_cell})
    return out
