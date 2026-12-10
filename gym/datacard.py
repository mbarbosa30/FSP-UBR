"""The public data card of a run: what data a number came from, in one small block the hub can show.

Built from fsp_to_coco.py's dataset_card.json (local), the run config and its eval.json. It carries counts, hashes,
sites and seeds, never local paths or capture names. Every stream says what kind of data it is; the detector is trained
and tested on camera frames only.
"""
import json, os, subprocess
from collections import Counter, defaultdict

SCHEMA = "fsp.data-card/0.1"
CAM_ALIAS = {"ubr001": "low-025-rgbd"}   # same generic alias post_run uses


def _ranges(xs):
    xs = sorted({int(x) for x in xs if x is not None}); out = []
    for x in xs:
        if out and x == out[-1][1] + 1:
            out[-1][1] = x
        else:
            out.append([x, x])
    return ",".join(f"{a}" if a == b else f"{a}-{b}" for a, b in out)


def code_version(src=None):
    """The gym bundle hash (pinned by web/get/gym.sh) and, when the code is a git checkout, its commit."""
    v = {}
    if os.environ.get("GYM_SHA256"):
        v["gym_bundle_sha256"] = os.environ["GYM_SHA256"]
    try:
        c = subprocess.run(["git", "-C", src or os.path.dirname(os.path.abspath(__file__)), "rev-parse", "--short=12", "HEAD"], capture_output=True, text=True, timeout=5)
        if c.returncode == 0 and c.stdout.strip():
            v["git_commit"] = c.stdout.strip()
    except Exception:
        pass
    return v


def detector_card(dataset_card, dataset_id=None, eval_json=None):
    dc = dataset_card or {}; caps = dc.get("captures") or []
    by_site = Counter(c.get("site") for c in caps if c.get("site"))
    seeds = defaultdict(list)
    for c in caps:
        if c.get("site"):
            seeds[c["site"]].append(c.get("seed"))
    gens = sorted({c.get("sim_gen") for c in caps if c.get("sim_gen") is not None})
    builds = sorted({c.get("sim_build_sha256") for c in caps if c.get("sim_build_sha256")})
    prof = Counter()
    for split, d in (dc.get("by_profile") or {}).items():
        for k, n in d.items():
            prof[CAM_ALIAS.get(k, k)] += n
    man = dc.get("manifest_sha256") or {}
    test_sha = (eval_json or {}).get("test_set_sha256")
    mixed = dc.get("source") == "mixed"
    return {"schema": SCHEMA, "label": "MIXED" if mixed else "SIM",
            "dataset": {"id": dataset_id, "version": (man.get("train") or "")[:12] or None, "made": dc.get("made"),
                        "source": "mixed" if mixed else "synthetic",
                        "images": dc.get("images"), "boxes": dc.get("boxes"), "split_rule": dc.get("split_rule")},
            "simulator": {"renderer": dc.get("renderer") or "FSP browser simulator (three.js)", "sim_gen": gens,
                          "build_sha256": [b[:12] for b in builds] or None,
                          **({} if builds else {"note": "captures made before the build hash was recorded"})},
            "scenarios": dict(by_site), "seeds": {s: _ranges(v) for s, v in seeds.items()},
            "camera_profiles": dict(prof), "camera_profiles_sha256": (dc.get("camera_profiles_sha256") or "")[:12] or None,
            "test_set_sha256": test_sha, "conditions": "time of day and weather per capture (see the test score slices)",
            "streams": {"camera": {"type": "RGB, mixed-source annotations" if mixed else "RGB synthetic (three.js renders), exact boxes",
                                   "use": "Training mixture; check each benchmark's held-out split and evidence label." if mixed else "the detector trains and is tested on these frames only"}},
            "detector_input": "camera RGB only; no audio, radar, lidar or IMU goes into the detector",
            "code": code_version()}


def full_card(det=None, patrol=None):
    """One card for a full run: the detector's data plus the patrol sim's streams and parameter sources."""
    out = {"schema": SCHEMA, "label": "SIM", "code": code_version()}
    if det:
        out["detector"] = det
    if patrol:
        out["patrol"] = patrol
    out["note"] = ("The detector trains on camera frames only. Mics (direction of arrival), radar, lidar, IMU, battery and comms "
                   "exist only in the patrol sim as behavioural models with assumed numbers until field logs replace them.")
    return out


def load(p):
    try:
        return json.load(open(p))
    except Exception:
        return None
