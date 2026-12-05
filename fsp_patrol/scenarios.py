"""Named, seeded scenario families for the patrol sim, a regret-driven curriculum, and the suite eval.

Every family builds a fresh procedural layout per seed (layout v2: internal fence lines with gaps, so blind corners and
choke points move every episode) and adds events mid-episode. Effect sizes live in env.CFG ("weather", "faults",
"telemetry") and are assumed until field data replaces them. Pass bars are targets, not claims.

Protection framing only: rovers watch fences and key spots, confirm alerts, keep coverage and come home to charge.
"""
import math

import numpy as np

import env as E

H = 3600.0
FAMILIES = {
    "unseen_layout": {
        "title": "Unseen layout", "what": "A site layout the policy has never seen: new buildings, internal fences with gaps, docks and key spots.",
        "tests": "Whether the policy learned general patrol habits instead of memorising maps.",
        "metric": "intruders detected (share)", "pass_bar": "at least the ground-station rule on the same seeds (target)"},
    "weather": {
        "title": "Weather degradation", "what": "Rain for two hours lowers camera and lidar detection; gusty wind raises mic false alarms.",
        "tests": "Leaning on the sensors that still work and not drowning the operator in false alerts.",
        "metric": "intruders detected (share)", "pass_bar": "at least the ground-station rule on the same seeds (target)"},
    "sensor_fault": {
        "title": "Sensor fault", "what": "Mid-shift one rover's camera goes blind and another rover's battery drains 2.5x faster than expected.",
        "tests": "Covering for a degraded teammate and getting home before the battery runs out.",
        "metric": "intruders detected (share)", "pass_bar": "at least the ground-station rule, and no rover stranded (target)"},
    "comms_loss": {
        "title": "Comms loss", "what": "For two hours the link drops: an alert reaches the other rovers only if its message gets through (random packet loss).",
        "tests": "Acting on what each rover senses itself when alerts are not shared.",
        "metric": "intruders detected (share)", "pass_bar": "at least the ground-station rule on the same seeds (target)"},
    "distraction": {
        "title": "Distraction", "what": "A loud cue on one fence (nothing there) while a quiet person approaches a key spot elsewhere.",
        "tests": "Checking the cue without abandoning the protected key spots.",
        "metric": "key-spot intruder caught (share of episodes)", "pass_bar": "at least the ground-station rule, key spots watched as often (target)"},
    "low_battery": {
        "title": "Low-battery handover", "what": "Three rovers start at 30% battery and the site has one dock.",
        "tests": "Taking turns at the dock without leaving key spots unwatched.",
        "metric": "longest key-spot gap, s (lower is better)", "pass_bar": "no rover stranded and no key spot unwatched for more than 15 min (target)"},
}
NAMES = list(FAMILIES)
EVAL_BASE, TRAIN_BASE = 20000, 200000   # eval seeds never overlap training seeds


def make(family, seed, gen=0):
    """-> (site kwargs, patrol kwargs). gen > 0 is a mutation of the same seed: same layout, jittered events."""
    r = np.random.default_rng([seed, gen, NAMES.index(family)])
    site = {"seed": seed, "layout": "v2", "n_chargers": int(r.integers(1, 4)), "n_keys": int(r.integers(2, 5))}
    pk = {"events": [], "start_bat": 1.0}
    hz = E.CFG["horizon_s"]; t0 = float(r.uniform(0.5, 3.5)) * H
    if family == "weather":
        pk["events"] += [{"kind": "rain", "t0": t0, "t1": t0 + 2 * H}, {"kind": "wind", "t0": float(r.uniform(0, 4)) * H, "t1": float(r.uniform(4, 6)) * H}]
    elif family == "sensor_fault":
        pk["events"] += [{"kind": "camera_blind", "t0": t0, "rover": 0}, {"kind": "battery_drain", "t0": float(r.uniform(0.2, 2)) * H, "rover": 1}]
    elif family == "comms_loss":
        pk["events"] += [{"kind": "comms_loss", "t0": t0, "t1": t0 + 2 * H, "packet_loss": float(r.uniform(0.3, 1.0))}]
    elif family == "distraction":
        pk["events"] += [{"kind": "decoy", "t0": t0, "seg": -1}, {"kind": "key_intruder", "t0": t0 + float(r.uniform(30, 240)), "key": int(r.integers(0, site["n_keys"]))}]
    elif family == "low_battery":
        site["n_chargers"] = 1; pk["start_bat"] = 0.30
    return site, pk


def build(family, seed, rovers, kit, gen=0, telemetry=None):
    sk, pk = make(family, seed, gen); s = E.Site(sk.pop("seed"), **sk)
    for e in pk["events"]:   # the decoy goes on the fence farthest from the key spot it is meant to pull rovers from
        if e["kind"] == "decoy":
            ki = next((x["key"] for x in pk["events"] if x["kind"] == "key_intruder"), 0) % len(s.keys)
            e["seg"] = int(np.argmax(np.linalg.norm(s.segs - s.keys[ki], axis=1)))
    return E.Patrol(s, rovers, seed=seed, sensors=kit, telemetry=telemetry, **pk)


def failed(summ):
    """An episode the curriculum replays: an intruder missed, a rover stuck or stranded, or two sensors wrong together."""
    return (summ["intruders"] and summ["detected"] < summ["intruders"]) or summ["stuck"] > 0 or summ["stranded"] > 0 or summ["false_confirmed"] > 0


def wilson(k, n, z=1.96):
    if not n:
        return None
    p = k / n; d = 1 + z * z / n; c = (p + z * z / (2 * n)) / d; h = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
    return [max(0.0, round(c - h, 3)), min(1.0, round(c + h, 3))]


def family_score(family, S):
    """Primary metric of a family over its episodes, with a 95% interval, plus the numbers its card shows."""
    k = sum(s["detected"] for s in S); n = sum(s["intruders"] for s in S)
    out = {"episodes": len(S), "detect_rate": round(k / n, 3) if n else None, "detect_ci95": wilson(k, n), "intruders": n,
           "false_alerts_per_h": round(float(np.mean([s["false_alerts_per_h"] for s in S])), 3),
           "stranded": int(sum(s["stranded"] for s in S)), "stuck": int(sum(s["stuck"] for s in S)),
           "key_watched_share": round(float(np.mean([s["key_watched_share"] for s in S])), 3),
           "coverage": round(1 - float(np.mean([s["stale_share"] for s in S])), 3),
           "ttd_s": [t for s in S for t in s.get("ttd_s", [])]}
    if family == "distraction":
        kk = sum(s["key_caught"] for s in S); nn = sum(s["key_intruders"] for s in S)
        out.update({"value": round(kk / nn, 3) if nn else None, "ci95": wilson(kk, nn), "n": nn,
                    "decoys_cleared": round(sum(s["decoys_cleared"] for s in S) / max(1, sum(s["decoys"] for s in S)), 3)})
    elif family == "low_battery":
        g = [s["key_gap_max_s"] for s in S]; ok = sum(1 for s in S if s["stranded"] == 0 and s["key_gap_max_s"] <= E.CFG["max_stale_s"])
        out.update({"value": round(float(np.median(g)), 0), "gap_s": [float(x) for x in g], "ci95": None, "n": len(S),
                    "pass_share": round(ok / len(S), 3) if S else None, "pass_ci95": wilson(ok, len(S))})
    else:
        out.update({"value": out["detect_rate"], "ci95": out["detect_ci95"], "n": n})
    return out


def run_suite(policy, rovers, kit, episodes=8, families=NAMES, base=EVAL_BASE):
    res = {}
    for fi, f in enumerate(families):
        S = [E.run(build(f, base + fi * 1000 + j, rovers, kit), policy)[1] for j in range(episodes)]
        res[f] = family_score(f, S)
    return res


def passes(f, learned, base):
    if f == "low_battery":
        return bool(learned.get("pass_share") == 1.0)
    lv, bv = learned.get("value"), base.get("value")
    ok = lv is not None and bv is not None and lv >= bv
    if f == "sensor_fault":
        ok = ok and learned.get("stranded", 1) == 0
    if f == "distraction":
        ok = ok and learned.get("key_watched_share", 0) >= base.get("key_watched_share", 0)
    return bool(ok)


class Curriculum:
    """Regret-driven: every failed (family, seed) goes into a buffer and comes back mutated at 3x the weight of a fresh
    draw, until it passes. Records the failure rate per family per iteration."""

    def __init__(self, seed=0, weight=3.0, cap=120):
        self.r = np.random.default_rng(seed + 977); self.buf = []; self.w = weight; self.cap = cap; self.k = 0; self.hist = []

    def draw(self):
        nb = len(self.buf); pr = self.w * nb / (self.w * nb + len(NAMES))
        if nb and self.r.random() < pr:
            f, sd, g = self.buf.pop(int(self.r.integers(nb))); return f, sd, g + 1, True
        self.k += 1; f = NAMES[int(self.r.integers(len(NAMES)))]
        return f, TRAIN_BASE + self.k, 0, False

    def report(self, f, sd, g, summ):
        bad = bool(failed(summ))
        if bad and len(self.buf) < self.cap:
            self.buf.append((f, sd, g))
        return bad

    def log_iter(self, it, outcomes):
        """outcomes: [(family, failed)] of one iteration -> {fail/<family>: rate} for the families seen."""
        by = {}
        for f, bad in outcomes:
            by.setdefault(f, []).append(bad)
        row = {f"fail/{f}": round(sum(v) / len(v), 3) for f, v in by.items()}
        row["replay_buffer"] = len(self.buf); self.hist.append({"iter": it, **row})
        return row


def rover_scaling(policy, kit, counts=(1, 2, 3, 4, 5), sites=range(100, 106)):
    """Detect rate, coverage and energy per area-hour for 1..5 rovers on held-out v1 sites (frontier and scaling charts)."""
    area_km2 = (E.CFG["grid"] * E.CFG["cell_m"]) ** 2 / 1e6; out = []
    for n in counts:
        S = [E.run(E.Patrol(E.Site(sd), n, seed=sd, sensors=kit), policy)[1] for sd in sites]
        k = sum(s["detected"] for s in S); m = sum(s["intruders"] for s in S); hrs = sum(s["hours"] for s in S)
        out.append({"rovers": n, "detect_rate": round(k / m, 3) if m else None, "detect_ci95": wilson(k, m),
                    "coverage": round(1 - float(np.mean([s["stale_share"] for s in S])), 3),
                    "key_watched_share": round(float(np.mean([s["key_watched_share"] for s in S])), 3),
                    "wh_per_km2_h": round(float(sum(s["wh"] for s in S) / area_km2 / max(hrs, 1e-9)), 1),
                    "false_alerts_per_h": round(float(np.mean([s["false_alerts_per_h"] for s in S])), 3)})
    return out


def sensor_range_curves(kit, detector_eval=None):
    """Detection probability vs range per sensor: the sim's step models (ASSUMED) and, for the camera, the detector's
    recall per distance band on held-out synthetic frames (SIM) when an eval.json is given."""
    c = E.CFG["sensors"]; out = {"model": {}, "camera_detector": None}
    for k in kit:
        out["model"][k] = {"range_m": c[k]["range"], "p_day": c[k]["p"][0], "p_night": c[k]["p"][1], "los": c[k]["los"]}
    if detector_eval and detector_eval.get("by_range"):
        agg = {}
        for r in detector_eval["by_range"]:
            if r.get("class") != "person" or r.get("band") in (None, "?"):
                continue
            a = agg.setdefault((r["band"], "day" if r.get("tod") == "day" else "night"), [0, 0]); a[0] += r["passes"]; a[1] += r["trials"]
        out["camera_detector"] = [{"band": b, "tod": t, "recall": round(p / n, 3) if n else None, "ci95": wilson(p, n), "n": n} for (b, t), (p, n) in sorted(agg.items())]
    return out
