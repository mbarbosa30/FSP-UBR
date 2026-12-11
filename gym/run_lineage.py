"""Freeze the local full-run recipe before initializing/reporting a pipeline or reusing its stages.

Only recipe + config_sha256 belong on the hub. Paths stay in the mode-0600 snapshot.
Generated detector data has a separate receipt: the data and auto-sized epoch count
do not exist at launch. Never manufacture either receipt from historical results.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shlex
import sys
import tempfile
import uuid

RECIPE = "fsp-full-v10"
SNAPSHOT = "effective_config.json"
DATA_RECEIPT = "detector_inputs.json"
ROOT = Path(__file__).resolve().parents[1]


def digest(obj):
    return hashlib.sha256(json.dumps(obj, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()).hexdigest()


def file_hash(p):
    h = hashlib.sha256()
    with p.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def tree_hash(base, files):
    rows = [(p.relative_to(base).as_posix(), file_hash(p)) for p in sorted(files) if p.is_file()]
    return {"files": len(rows), "sha256": digest(rows)}


def source_hash(root):
    suffixes = {".py", ".sh", ".json", ".yaml", ".yml", ".cjs", ".js"}
    files = []
    for sub in ("gym", "runner", "fsp_audio", "fsp_patrol", "edge", "fieldkit", "simulator/dist"):
        for here, dirs, names in os.walk(root / sub):
            dirs[:] = [d for d in dirs if not d.startswith(".") and d not in ("tests", "__pycache__", "runs", "node_modules", "compare-out")]
            files.extend(Path(here, n) for n in names if sub == "simulator/dist" or Path(n).suffix in suffixes)
    return tree_hash(root, files)


def input_hash(value):
    if not value:
        return None
    p = Path(value)
    if p.is_file():
        return {"sha256": file_hash(p)}
    if p.is_dir():
        return tree_hash(p, p.rglob("*"))
    return {"status": "missing"}


def receipt(path, body):
    """Atomic no-clobber publication; even a concurrent first writer cannot replace earlier lineage."""
    doc = {**body, "sha256": digest(body)}
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(mode="w", dir=path.parent, delete=False) as f:
            try:
                json.dump(doc, f, indent=2, sort_keys=True); f.write("\n"); f.flush(); os.fsync(f.fileno())
                try:
                    os.link(f.name, path)
                except FileExistsError:
                    pass
            finally:
                os.unlink(f.name)
    if json.loads(path.read_text()) != doc:
        raise ValueError(f"{path.name} differs; use NEW=1 or a fresh FULL_DIR, never reuse the old stages")
    return doc


def settings(env):
    home = Path(env["HOME"])
    get = lambda k, d="": env.get(k) or str(d)
    defaults = {
        "COCO_ROOT": home / "fsp-coco-outputs", "DATA": home / "fsp-data-v4-sim3", "COCO": "",
        "PROFILES": "ugv-a:2,ugv-b:2,sweep:3", "SEEDS": "1-80", "ADD_CAPTURES": "sweep@81-100",
        "GEN": "here", "FRAMES": 8, "WORKERS": 4, "GL": "egl vulkan swiftshader", "V6_EXTRAS": 1,
        "SIZE": "small", "RES": 768, "EPOCHS": "auto", "MAX_MIN": 240, "SEC_PER_IMG": 0.072, "BATCH": 8,
        "ACCUM": 2, "SEED": 42, "DET_FROM": "ckpt", "RFS_T": 0.1, "RFS_MAX": 3, "BASELINE_VAL": 1, "COMPARE": 1,
        "INIT": "best" if get("DET_FROM", "ckpt") == "ckpt" else "coco",
        "BASELINE": "init" if get("DET_FROM", "ckpt") == "ckpt" else "best",
        "RECIPE": RECIPE, "WILD": 1, "WILD_FRAC": 0.5, "WILD_SEED": 7, "SIM_PORT": 8769,
        "REAL_REHEARSAL": 1, "HF_VISDRONE_TRAIN": 1000, "HF_VISDRONE_VALID": 120, "HF_WORKERS": 8,
        "COCO_REHEARSAL_TRAIN": 1400, "COCO_REHEARSAL_VALID": 150, "COCO_SUB_SRC": home / "fsp-v6/work/coco-sub",
        "REAL_VAL_SRC": home / "fsp-v6/work/coco-val", "CORRUPT": "fog,rain,glare", "CORRUPT_N": 300,
        "NAME": f"det-B {get('RES', 768)} v10", "MODEL_ID": "hj/patrol-det-b-full", "DATASET_ID": "fsp/patrol-synth-cams-v2",
        "EXPORT_SIZES": "512,640,768", "DEPLOY_SIZE": 768, "PARITY_RES": get("DEPLOY_SIZE", 768), "PARITY_N": 0,
        "PARITY_TOL": 0.01, "GAP_FRAMES": 1500, "MUSAN_DIR": home / "fsp-musan", "MUSAN_HOURS": 2,
        "ALARM_MIN_FRAMES": 3, "ALARM_GAP": 3,
        "AUDIO_HARD_NEG": 0.5, "PER_NEG": 40, "PER_CLASS": 60, "PER_BED": 30, "AUDIO_MAX_MIN": 25,
        "AUDIO_PRESET": "full", "AUDIO_ENGINE": "auto", "AUDIO_DATA": home / "fsp-data-audio-v2-hn",
        "AUDIO_BANK": home / "fsp-data-audio-bank", "FIELD_NAME": "field", "FIELD_MIX_P": 0.5,
        "FIELD_SITES": 25, "FIELD_EPS": 2, "FIELD_CELL": 2.5, "FSP_LAP_INPUTS": home / "fsp-private/lab-laps.json",
        "ITERS": 120, "EPS": 24, "ROVERS": 3, "SENSORS": "camera,radar,lidar,mics", "TEACHER": "loop",
        "BC_EPS": 40, "FP_BUDGET": 5, "PATROL_TIMEOUT_S": 21600, "ZOO": 0, "ZOO_TIMEOUT_S": 900,
        "SPECS_WORKERS": 8, "SPECS_SITES": 40, "SPECS_HARD_SITES": 12, "SPECS_EPS": 3,
    }
    # Never capture arbitrary environment values (hub credentials, cloud API keys, etc.).
    optional = """FULL_NAME DETECTOR_ONLY NO_AUDIO NO_NAV NO_PATROL NO_SPECS NO_TWIN NO_FIELD_MIX NO_OPEN_CLIPS NO_CAMERA
        SIM_URL EXTRA EXTRA_SEEDS TEST_SITE TEST_PROFILE REAL_COCO ISAAC_COCO FIELD_SIG FSP_FIELD FSP_SITE FSP_FIELD_SIM
        REBUILD_REAL_REHEARSAL FSP_NATIVE_MOTION_SPLIT FIELD_FA_DATA FA_MODELS ABSENT K N CAMERA_PROFILE POST_FIELD
        AUDIO_EPOCHS AUDIO_GEOMETRY AUDIO_NAME AUDIO_EVAL AUDIO_EVAL_HARDNEG COSTS FSP_CONFIDENTIAL FSP_SOURCE
        RESCORE_SMALL PATIENCE MIN_DELTA MIN_EPOCHS NAV_SITES NAV_ROUNDS NAV_MISSIONS VAL_SITES VAL_EVERY MIN_ITERS
        MIN_GAIN ROLL_WORKERS ROLL_TIMEOUT_S CURRICULUM SUITE_EVERY SUITE_EPS LISTEN_EPS RESIDUAL PPO_ENT BC_BETA0
        BC_BETA1 ZOO_SITES ATTACK_SITES SIZE_SITES TERRAIN_SITES ZOO_SIZES ZOO_WORKERS TWIN_ROVERS TWIN_P TWIN_SEEDS
        LISTEN_FLEET_SITES TELEMETRY_SITES DEPLOY_OUT ORT_PROVIDERS FSP_NAV NO_RESUME FSP_MACHINE_LABEL
        SAMPLES SAMPLE_EVERY FORCE_PUBLISH_CARD FSP_REUSE_COCO""".split()
    values = {**{k: get(k, v) for k, v in defaults.items()}, **{k: get(k) for k in optional}}
    # A signed simulator URL may carry a query credential; bind it without storing it.
    if values["SIM_URL"]:
        values["SIM_URL"] = "sha256:" + digest(values["SIM_URL"])
    if values["DETECTOR_ONLY"]:
        values.update(dict.fromkeys(("NO_AUDIO", "NO_NAV", "NO_PATROL", "NO_SPECS"), "1"))
    return values


def resolve_model(selector, home, init=None):
    from pick_init import has_ckpt, pick
    if selector == "init":
        return init
    if selector == "best":
        return pick(str(home / "fsp-runs"))[0]
    if selector == "auto":
        candidates = sorted((home / "fsp-runs").glob("*det-b-synth-long*"), key=lambda d: d.stat().st_mtime, reverse=True)
        return next((str(d) for d in candidates if d.is_dir() and has_ckpt(str(d))), None)
    return None if selector in ("coco", "", "none") else str(Path(selector).expanduser().resolve())


def model_hash(value):
    if not value:
        return None
    from rfdetr_load import find_ckpt, run_folder_of
    def missing(_message):
        raise ValueError("specified or previously pinned checkpoint no longer exists")
    p = Path(find_ckpt(value, fail=missing)).resolve()
    folder = run_folder_of(str(p))
    return {"file": str(p), "sha256": file_hash(p),
            "model_config": input_hash(str(Path(folder, "config.json"))) if folder else None}


def bind(directory, env, root=ROOT, check_only=False):
    snap, state = directory / SNAPSHOT, directory / "pipeline.json"
    old = None
    if snap.exists():
        old = json.loads(snap.read_text())
        if not isinstance(old, dict) or old.get("sha256") != digest({k: v for k, v in old.items() if k != "sha256"}):
            raise ValueError("effective_config.json failed its integrity check")
    if state.exists():
        st = json.loads(state.read_text())
        if not isinstance(st, dict) or not old or st.get("recipe") != RECIPE or st.get("config_sha256") != old["sha256"]:
            raise ValueError("legacy, unverified or inconsistent run; use its pinned original bundle, NEW=1, or a fresh FULL_DIR")
    elif directory.exists() and any(
        p.name != SNAPSHOT and not p.match(".field-*.json") and not (old and p.name == "full.log") for p in directory.iterdir()
    ):
        raise ValueError("nonempty directory without pipeline state; choose a fresh FULL_DIR; refusing to adopt orphaned results")
    if check_only and not old:
        raise ValueError("cannot replace an unverified active run; choose a fresh FULL_DIR after it stops")
    s = settings(env)
    if old and old["settings"] != s:
        changed = sorted(k for k in s if old["settings"].get(k) != s[k])
        raise ValueError("effective settings changed: " + ", ".join(changed) + "; use NEW=1 or a fresh FULL_DIR")
    if old:
        resolved = old["resolved"]
    else:
        home = Path(env["HOME"])
        init = resolve_model(s["INIT"], home)
        resolved = {"INIT": init, "BASELINE": resolve_model(s["BASELINE"], home, init),
                    "COCO": s["COCO"] or str(Path(s["COCO_ROOT"]) / ("fsp-data-v10-realmix-" + uuid.uuid4().hex[:12]))}
    external = ("FIELD_SIG", "FSP_FIELD", "FSP_LAP_INPUTS", "FSP_NATIVE_MOTION_SPLIT", "FSP_FIELD_SIM", "FSP_NAV",
                "REAL_VAL_SRC", "EXTRA", "REAL_COCO", "ISAAC_COCO", "FIELD_FA_DATA", "COSTS", "AUDIO_EVAL", "AUDIO_EVAL_HARDNEG")
    inputs = {k: input_hash(s[k]) for k in external}
    if s["FSP_SITE"] and Path(s["FSP_SITE"]).is_dir():
        inputs["FSP_SITE"] = {k: input_hash(str(Path(s["FSP_SITE"], k))) for k in
                              ("config.json", "out/stage/buildings.json", "patrol/out/c1_plan.json")}
    else:
        inputs["FSP_SITE"] = input_hash(s["FSP_SITE"])
    if s["GEN"] != "here":
        inputs["DATA"] = input_hash(s["DATA"])
    if s["REAL_REHEARSAL"] != "0" and not s["REAL_COCO"]:
        inputs["COCO_SUB_SRC"] = input_hash(s["COCO_SUB_SRC"])
    # MUSAN has its own candidate + input-bytes receipt: its absence may be remedied
    # without changing training history. Its directory and evaluation knobs ARE pinned here.
    if s["AUDIO_GEOMETRY"] and Path(s["AUDIO_GEOMETRY"]).is_file():
        inputs["AUDIO_GEOMETRY"] = input_hash(s["AUDIO_GEOMETRY"])
    for k in ("INIT", "BASELINE"):
        inputs[k] = model_hash(resolved[k]) if k == "INIT" or resolved[k] != resolved["INIT"] else inputs["INIT"]
    body = {"schema": "fsp.full-run-config/1", "recipe": RECIPE, "settings": s, "resolved": resolved,
            "inputs": inputs, "code": source_hash(root), "bundle_sha256": env.get("GYM_SHA256") or None}
    if old and old["sha256"] != digest(body):
        changed = [k for k in body if body[k] != old.get(k)]
        if "inputs" in changed:
            changed.extend(k for k in inputs if inputs[k] != old["inputs"].get(k))
        raise ValueError("run lineage changed: " + ", ".join(changed) + "; use NEW=1 or a fresh FULL_DIR")
    if state.exists() and ((directory / DATA_RECEIPT).exists() or
                           (st.get("stages", {}).get("eval") or {}).get("status") == "done"):
        dataset_receipt(directory, Path(resolved["COCO"]), check=True)
    return old if old else receipt(snap, body)


def dataset_receipt(directory, coco, epochs=None, check=False):
    """Hash actual training inputs, including pixels and annotations (not timestamps in dataset_card.json)."""
    cfg = json.loads((directory / SNAPSHOT).read_text())
    path = directory / DATA_RECEIPT
    if check:
        if not path.is_file():
            raise ValueError("cannot reuse a scored detector without its original detector-input receipt")
        epochs = json.loads(path.read_text())["effective_epochs"]
    splits = {}
    for split in ("train", "valid", "test"):
        d = coco / split
        ann = d / "_annotations.coco.json"
        if not ann.is_file():
            raise ValueError("missing detector split: " + split)
        names = [im["file_name"] for im in json.loads(ann.read_text()).get("images", [])]
        splits[split] = {**tree_hash(d, d.rglob("*")), "images": len(names), "real_rehearsal_images": sum(n.startswith("real_") for n in names),
                         "isaac_images": sum(n.startswith("isaac_") for n in names), "wild_images": sum(n.startswith("wild_") for n in names)}
    card_path = coco / "dataset_card.json"
    card = json.loads(card_path.read_text()) if card_path.is_file() else {}
    card.pop("made", None)
    card.pop("merged_at", None)
    return receipt(path, {"schema": "fsp.detector-inputs/1", "config_sha256": cfg["sha256"], "data_card_sha256": digest(card),
                          "effective_epochs": int(epochs), "splits": splits, "wild": input_hash(str(coco / "wild.json"))})


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("action", choices=("bind", "check", "pin-data", "check-data"))
    p.add_argument("directory", type=Path)
    p.add_argument("--coco", type=Path)
    p.add_argument("--epochs", type=int)
    a = p.parse_args()
    if a.action.endswith("data"):
        print(dataset_receipt(a.directory, a.coco, a.epochs, a.action == "check-data")["effective_epochs"])
        return
    doc = bind(a.directory, os.environ, check_only=a.action == "check")
    if a.action == "bind":
        # This is local shell output, never a hub payload. Only emit named assignments, shell-quoted.
        vals = {k: doc["settings"][k] for k in
                "DATA PROFILES SEEDS ADD_CAPTURES SIZE RES EPOCHS SEC_PER_IMG MAX_MIN BATCH ACCUM BASELINE_VAL RFS_T RFS_MAX COMPARE NAME MODEL_ID DATASET_ID GEN RECIPE WILD WILD_FRAC WILD_SEED V6_EXTRAS CORRUPT".split()}
        vals.update({"COCO": doc["resolved"]["COCO"], "INIT": doc["resolved"]["INIT"] or "coco",
                     "BASELINE": doc["resolved"]["BASELINE"] or "none", "FSP_CONFIG_SHA256": doc["sha256"]})
        for k, v in vals.items():
            print(f"export {k}={shlex.quote(v)}")


if __name__ == "__main__":
    try:
        main()
    except (OSError, KeyError, TypeError, ValueError) as e:
        sys.exit(f"[lineage] refused: {e}")
