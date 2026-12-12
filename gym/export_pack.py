#!/usr/bin/env python3
"""Write one fsp.brainpack/v1 directory. v23 ships the rule, not an engine.

    python3 gym/export_pack.py --out web/sim/packs/v23

No TensorRT engine is written. The detector ONNX stays on the machine that
trained it. INT8 calibration is an empty note: tune seeds only, and the sealed
panel is not opened. Pass rules P1 to P6 are not defined here, so release is
false. Signing uses gym/sign.py when this machine has a key; otherwise the
manifest says unsigned.
"""
import argparse, hashlib, json, os, subprocess, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import rule_core
import sign

SCHEMA = "fsp.brainpack/v1"
FEATURE_NAMES = ["stale", "cue", "key_due", "dist", "stuck", "margin", "risk", "at_charger"]

# Yard loops taken from the coordinates already in web/sim/main.js. The campaign
# site builds its own graph from the recorded gym map at playback time.
YARDS = {
    "port": [(-11.5, -38), (18, -35), (26, -34.5), (20, 26.5)],
    "energy": [(14, 7.5), (4, 4), (24, -4), (45, 0)],
    "forest": [(-110, 14), (-60, -4), (-10, 8), (40, -6), (90, 12)],
    "airbase": [(150, -64), (-180, -64), (-180, -25), (180, -25), (180, -64), (60, -64)],
    "lab": [(-62, 22), (-38, -41), (2, -40), (-30, 22)],
}


def sha256_bytes(data):
    return hashlib.sha256(data).hexdigest()


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def git_sha():
    try:
        out = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=HERE, stderr=subprocess.DEVNULL)
        return out.decode().strip()
    except (subprocess.CalledProcessError, OSError):
        return "unknown"


def _write(path, obj):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    data = json.dumps(obj, indent=1, sort_keys=True).encode() + b"\n"
    with open(path, "wb") as f:
        f.write(data)
    return data


def loop_graph(points):
    nodes, edges, segs = [], [], []
    for i, (x, z) in enumerate(points):
        nodes.append({"id": i, "charger": i == 0, "x": x, "z": z})
        if i:
            segs.append({"id": i - 1, "seen_from": [i]})
    for i in range(len(points)):
        j = (i + 1) % len(points)
        dx = points[j][0] - points[i][0]
        dz = points[j][1] - points[i][1]
        dist = (dx * dx + dz * dz) ** 0.5
        edges.append({"a": i, "b": j, "t": round(dist, 3), "wh": round(dist * 0.05, 4)})
    graph = {
        "reserve": rule_core.RESERVE,
        "battery_wh": rule_core.BATTERY_WH,
        "max_stale_s": rule_core.MAX_STALE_S,
        "key_due": rule_core.KEY_DUE,
        "nodes": nodes,
        "edges": edges,
        "segs": segs,
        "keys": [],
    }
    return rule_core.prepare(graph)


def build(out, run_id="fsp-wide-v23"):
    os.makedirs(out, exist_ok=True)
    for name in os.listdir(out):
        if name.endswith(".engine"):
            raise SystemExit("refusing to leave an engine in the pack: " + name)
    graph, rows = rule_core.golden()
    rule = {
        "schema": "fsp.rule/v1",
        "source": "fsp_patrol.env.policy_target",
        "reserve": rule_core.RESERVE,
        "battery_wh": rule_core.BATTERY_WH,
        "charge_to": 0.95,
        "reserve_margin": 0.05,
        "charge_band": 0.15,
        "key_due": rule_core.KEY_DUE,
        "max_stale_s": rule_core.MAX_STALE_S,
        "graph": {k: graph[k] for k in ("reserve", "battery_wh", "max_stale_s", "key_due", "nodes", "edges", "segs", "keys", "dist_charger_wh")},
    }
    features_body = {"schema": "fsp.features/v1", "names": FEATURE_NAMES, "width": len(FEATURE_NAMES), "normalisation": "none"}
    features_body["sha256"] = sha256_bytes(rule_core.canonical({k: features_body[k] for k in ("schema", "names", "width", "normalisation")}))
    sensors = {
        "schema": "fsp.sensors/v1",
        "camera": {"range_m": 30, "hfov_deg": 110, "p_day": 0.85, "p_night": 0.45, "fps": None, "tag": "ASSUMED"},
        "mics": {"range_m": 45, "count": 4, "sample_hz": None, "tag": "ASSUMED"},
        "imu": {"hz": None, "tag": "ASSUMED"},
        "latency_ms": {"value": None, "tag": "ASSUMED"},
        "note": "Every rate is ASSUMED. A field log has not replaced any of them.",
    }
    scores = {
        "schema": "fsp.scores/v1",
        "label": "SIM",
        "recipe": run_id,
        "release": False,
        "pass_rules": "P1 to P6 are not defined in this repository",
        "ships": "rule",
        "paired_learned_minus_rule": [
            {"seed": 0, "mean": -0.163, "ci95": [-0.247, -0.080]},
            {"seed": 1, "mean": -0.324, "ci95": [-0.424, -0.226]},
            {"seed": 2, "mean": -0.192, "ci95": [-0.290, -0.092]},
        ],
        "int8": {"enabled": False, "reason": "no calibration frames; sealed panel 2600 to 2899 stays closed"},
        "onnx_score_gate": {"max_abs": 1e-4, "status": "PROPOSED", "ran": False},
        "int8_recall_gate": {"max_drop_points": 2, "status": "PROPOSED", "ran": False},
    }
    routes = {site: loop_graph(pts) for site, pts in YARDS.items()}
    note = (
        "INT8 is off for this pack. Calibration images, when they exist, come only from tune seeds "
        "1400 to 1999. Sealed seeds 2600 to 2899 and 9000 to 9999 are not used.\n"
    )
    files = {
        "rule.json": rule,
        "features.json": features_body,
        "sensors.json": sensors,
        "scores.json": scores,
        "routes.json": {"schema": "fsp.routes/v1", "sites": routes},
        "golden/decisions.json": {"schema": "fsp.golden/v1", "graph": rule["graph"], "cases": rows},
    }
    written = []
    for rel, obj in files.items():
        path = os.path.join(out, rel)
        _write(path, obj)
        written.append(rel)
    calib = os.path.join(out, "detector.int8.calib")
    os.makedirs(calib, exist_ok=True)
    calib_note = os.path.join(calib, "README.txt")
    with open(calib_note, "w") as f:
        f.write(note)
    written.append("detector.int8.calib/README.txt")
    has_key = sign.load_seed() is not None
    manifest = {
        "schema": SCHEMA,
        "run_id": run_id,
        "git_sha": git_sha(),
        "label": "SIM",
        "policy_kind": "rule",
        "signature": "ed25519" if has_key else "unsigned",
        "release": False,
        "files": {rel: sha256_file(os.path.join(out, rel)) for rel in sorted(written)},
    }
    man_path = os.path.join(out, "manifest.json")
    _write(man_path, manifest)
    if has_key:
        sign.sign_file(man_path)
    for name in os.listdir(out):
        if name.endswith(".engine"):
            raise SystemExit("pack wrote an engine, which this format forbids")
    return manifest


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--out", required=True)
    ap.add_argument("--run", default="fsp-wide-v23")
    args = ap.parse_args()
    manifest = build(args.out, args.run)
    print(json.dumps({"out": args.out, "policy_kind": manifest["policy_kind"], "signature": manifest["signature"], "files": len(manifest["files"])}))


if __name__ == "__main__":
    main()
