"""Local SIM training campaign. Planning is read-only. No publishing or robot access."""
import argparse
from dataclasses import dataclass
import fcntl
import importlib.metadata
import importlib.util
import json
import os
from pathlib import Path
import shutil
import signal
import subprocess
import sys
import time

sys.path.insert(0, str(Path(__file__).resolve().parent))
from run_lineage import digest, file_hash


ROOT = Path(__file__).resolve().parents[1]
RECIPE = "fsp-wide-v23"
SEEDS = (0, 1, 2)  # one seed is not a result. v21 qualified none of these three.
PROFILES = ("reference", "ubr_proxy", "beast")
MOTIONS = ("loop", "mixed", "coverage")
CONTROLS = ("scheduler", "hand", "idle", "silent", "always_page", "invalid_fix", "see", "no_audio", "one", "cue_first")


@dataclass(frozen=True)
class Stage:
    name: str
    argv: list
    outputs: list
    kind: str = "cpu"


def stages(a):
    """One serial queue. Each child gets an explicit isolated environment."""
    full = a.profile == "wide"
    out, py = a.out, sys.executable
    common = ["--workers", str(a.workers)]
    def patrol(name, script, directory, flags, files):
        return Stage(name, [py, "-B", "-u", "fsp_patrol/"+script+".py", "--out", str(out/directory),
                            *flags], [directory+"/"+f for f in files])
    jobs = [patrol("navigation", "navigate", "nav", [
        "--train-sites", "48" if full else "3", "--val-sites", "24" if full else "2",
        "--test-sites", "100" if full else "2", "--rounds", "24" if full else "2",
        "--missions", "40" if full else "5", "--eval-missions", "20" if full else "3"],
        ["nav_model.json","eval.json"])]
    perception = []
    if full:
        import wide_perception
        perception = [Stage(name, cmd, required, "perception") for name, cmd, required in
                      wide_perception.stages(ROOT, out, a.data, py, a.workers, initial=a.initial)]
        jobs.append(perception[0])
    jobs.append(patrol("reward-sanity", "reward_sanity", "reward-sanity", [
        *common, "--sites", "20" if full else "2", "--minutes", "60" if full else "10"],
        ["sanity.json"]))
    jobs.append(patrol("ear-layout", "ear_layout", "ear-layout", [
        *common, "--sites", "100" if full else "2", "--minutes", "60" if full else "10"],
        ["ear-layout.json"]))
    jobs.append(patrol("controls","shift_eval","controls", [
        *common, "--sites", "100" if full else "3", "--minutes", "60" if full else "10",
        "--arms", *CONTROLS], ["controls.json", *[k+".json" for k in CONTROLS]]))
    if full:
        jobs.extend(perception[1:])
    # Site training is the v23 question. Patrol seeds that ship the rule must not gate it.
    jobs.extend([
        patrol("site-and-motion","train_shift","shift", [
            *common, "--sites","100" if full else "4", "--minutes","60" if full else "15",
            "--seeds","0,1,2" if full else "0,1","--iters","120" if full else "3",
            "--eps","12" if full else "6","--every","40","--crossed"],
            ["receipt.json","recipe.json","results.json","site-v21-report.json"]),
        Stage("verify-shift",[py,"-B","fsp_patrol/verify_shift.py",str(out/"shift")],["shift/receipt.json"]),
    ])
    if full:
        for s in SEEDS:
            jobs.append(patrol(f"patrol-{s}", "train", f"patrol/seed-{s}", [
                "--seed",str(s),"--iters","120","--eps","24","--bc-eps","40",
                "--rovers","3","--sensors","camera,radar,lidar,mics","--listen","1",
                "--suite-eps","100","--listen-eps","100",
                "--detector-eval", str(out/"vision"/"eval.json"),
                "--audio-eval", str(out/"audio"/"eval.json")],
                ["eval.json","decision.json","policy.pt"]))
        jobs.append(Stage("patrol-compare", [py, "-B", "fsp_patrol/seeds.py", "--patrol-out",
                          str(out/"patrol"),"--out",str(out/"patrol-compare"),"--expected-seeds","0,1,2"],
                          ["patrol-compare/seeds.json","patrol/policy.pt"]))
    else:
        jobs.append(Stage("audio-tiny",[py,"-B","-m","fsp_audio.train","--preset","tiny","--engine","freefield",
                          "--workers",str(a.workers),"--no-post","--out",str(out/"audio"),
                          "--data",str(out/"audio-data")],["audio/best.pt","audio/eval.json"]))
        jobs.append(Stage("paired-fixture",[py,"-B","-m","fsp_audio.inspection_replay","generate",
                          "--out",str(out/"pair")],["pair/manifest.json","pair/labels.json"]))
    for hardware in PROFILES:
        for motion in MOTIONS:
            for fleet in ((1,3,6) if full else (3,)):
                name = f"matrix-{hardware}-{motion}-{fleet}"
                jobs.append(patrol(name,"shift_eval",name, [
                    *common,"--profile",hardware,"--motion",motion,"--fleet",str(fleet),
                    "--minutes","60" if full else "10","--sites","100" if full else "2",
                    "--arms","scheduler"], ["controls.json","scheduler.json"]))
    jobs.extend([
        patrol("transfer","transfer","transfer",common,["frozen.json","sites.json","receipt.json","recipe.json","site-v20-report.json"]),
        Stage("portable",[py,"-B","fsp_patrol/portable.py","--study",str(out/"transfer"),"--out",
              str(out/"portable"),*common],["portable/frozen.json","portable/sites.json",
              "portable/receipt.json","portable/site-v20-report.json"]),
    ])
    if len({s.name for s in jobs}) != len(jobs):
        raise ValueError("duplicate stage")
    return jobs


def environment(out, stage, workers):
    # No inherited hub, personal dataset, field, release or credentials flags.
    env = {k:os.environ[k] for k in ("PATH","LANG","LC_ALL","LD_LIBRARY_PATH","CUDA_HOME") if k in os.environ}
    env.update(HOME=str(out/"home"), FSP_CHAIN=str(out/"home"/"chain.jsonl"),
               PYTHONDONTWRITEBYTECODE="1", PYTHONUNBUFFERED="1", PYTHONHASHSEED="0",
               OPENBLAS_NUM_THREADS="1", OMP_NUM_THREADS="1", MKL_NUM_THREADS="1",
               HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1", WANDB_MODE="disabled",
               FSP_SHIFT_VERSION="21", ROLL_WORKERS=str(workers))
    if stage.kind != "perception":
        env["CUDA_VISIBLE_DEVICES"] = ""
    elif "CUDA_VISIBLE_DEVICES" in os.environ:
        env["CUDA_VISIBLE_DEVICES"] = os.environ["CUDA_VISIBLE_DEVICES"]
    if stage.name.startswith("patrol-"):
        env.update(FSP_NAV=str(out/"nav"/"nav_model.json"), FSP_BODY="1",
                   FSP_WORLDS="1", FSP_TWO_SENSOR="1", FSP_SLEW="1", RESIDUAL="0")
    return env


def preflight(a):
    """Check all required inputs before creating a run, including on resume."""
    full = a.profile == "wide"
    errors, inputs, packages = [], {}, {}
    for required in ("fsp_patrol/observation_clock.py", "fsp_patrol/verify_shift.py",
                     "fsp_patrol/portable.py", "fsp_audio/inspection_replay.py", "edge/synth.py",
                     "gym/wide_perception.py", "gym/wide_data.py"):
        if not (ROOT/required).is_file():
            errors.append("incomplete training bundle: "+required)
    if ROOT == a.out or ROOT in a.out.parents:
        errors.append("choose an output outside the source tree")
    if a.out.exists() and (not a.out.is_dir() or (not a.resume and any(a.out.iterdir()))):
        errors.append("choose a fresh output or explicitly resume an interrupted run")
    if a.resume and not (a.out/"recipe.json").is_file():
        errors.append("no existing run recipe to resume")
    parent = next(p for p in (a.out,*a.out.parents) if p.exists())
    disk = shutil.disk_usage(parent).free
    # A new wide campaign needs room for about 17 GiB of outputs. A resume already holds them.
    minimum = ((20 if a.resume else 48) if full else 2)*1024**3
    if disk < minimum or not os.access(parent, os.W_OK):
        errors.append("output requires a writable volume with at least %d GiB free" % (minimum//1024**3))
    modules = ["numpy","scipy","torch","PIL","yaml"]
    if full:
        modules.extend(["rfdetr","onnx","onnxruntime","onnxsim","cv2","pycocotools"])
    for name in modules:
        if not importlib.util.find_spec(name):
            errors.append("missing module: "+name)
        else:
            package = {"PIL":"Pillow","yaml":"PyYAML","cv2":"opencv-python-headless"}.get(name, name)
            try:
                packages[name] = importlib.metadata.version(package)
            except importlib.metadata.PackageNotFoundError:
                packages[name] = "distribution version unavailable"
    if full:
        if not a.data or not a.initial or not a.initial.is_file():
            errors.append("wide requires --data and --initial (trusted local RF-DETR small checkpoint)")
        elif a.data == a.out or a.data in a.out.parents or a.out in a.data.parents or a.out in a.initial.parents:
            errors.append("separate the input dataset, initialization and output")
        else:
            from wide_data import inventory, tree_hash
            import dataset_audit
            files = inventory(a.data)
            audit = dataset_audit.enforce_strict_gate(
                dataset_audit.audit_dataset(str(a.data), require_manifest=True, near_dup=True), str(a.data))
            if not audit["ok"]:
                errors.append("strict dataset audit failed; use wide_data.py on a new copy")
            inputs.update(dataset=tree_hash(a.data, files), test=audit.get("test_set_sha256"),
                          initial=file_hash(a.initial))
        if not errors:
            import torch
            import onnxruntime
            packages["onnxruntime"] = onnxruntime.__version__
            if not torch.cuda.is_available() or "CUDAExecutionProvider" not in onnxruntime.get_available_providers():
                errors.append("CUDA required for both PyTorch and ONNX Runtime")
            if not shutil.which("nvidia-smi"):
                errors.append("cannot confirm GPU availability")
            else:
                gpu = subprocess.run(["nvidia-smi","--query-compute-apps=pid","--format=csv,noheader"],
                                     capture_output=True, text=True, timeout=15)
                if gpu.returncode or gpu.stdout.strip():
                    errors.append("GPU busy or unavailable; no second training job")
    jobs = [] if errors else stages(a)
    # Limit the fingerprint to public training source, never recordings or local config.
    source = {str(p.relative_to(ROOT)):file_hash(p) for name in ("gym","fsp_patrol","fsp_audio","edge","runner")
              for p in sorted((ROOT/name).glob("*.py")) if not p.name.startswith("test_")}
    for name in ("ours-7","det10"):
        key = "gym/classmaps/"+name+".yaml"
        source[key] = file_hash(ROOT/key)
    recipe = dict(recipe=RECIPE, profile=a.profile, workers=a.workers, python=sys.version.split()[0],
                  packages=packages, source_sha256=digest(source), inputs=inputs,
                  commands=[dict(name=s.name, argv=s.argv, required=s.outputs) for s in jobs],
                  release=False, publish=False, scope="development")
    if a.resume and not errors:
        previous = json.loads((a.out/"recipe.json").read_text())
        if previous.get("inputs") != inputs:
            errors.append("inputs differ from this run")
    return jobs, recipe, dict(ready=not errors, errors=errors, profile=a.profile, stages=[s.name for s in jobs],
                              free_gib=round(disk/1024**3,1), input_sha256=digest(inputs),
                              recipe_sha256=digest(recipe), release=False)


def write(path, obj):
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(obj, sort_keys=True, allow_nan=False)+"\n")
    tmp.replace(path)


def outputs(a, stage):
    files = {}
    for name in stage.outputs:
        p = a.out/name
        if a.out not in p.resolve().parents or p.is_symlink() or not p.is_file() or not p.stat().st_size:
            raise ValueError("missing or invalid output: "+name)
        files[name] = file_hash(p)
    if stage.kind == "perception":
        import wide_perception
        wide_perception.check(stage.name, a.out, a.data)
        if stage.name == "vision":
            from rfdetr_load import find_ckpt
            path = Path(find_ckpt(str(a.out/"vision")))
            files[str(path.relative_to(a.out))] = file_hash(path)
    if stage.name == "audio-tiny":
        report = json.loads((a.out/"audio/eval.json").read_text())
        if report.get("label") != "SIM" or not report.get("test_set_sha256"):
            raise ValueError("tiny audio requires a real evaluation receipt")
    if stage.name.startswith("matrix-") or stage.name == "controls":
        result = json.loads((a.out/stage.outputs[0]).read_text())
        expected = set(CONTROLS) if stage.name == "controls" else {"scheduler"}
        sites = 100 if a.profile == "wide" else (3 if stage.name == "controls" else 2)
        if (result["benchmark"] != "site-v21" or result["release"] is not False
                or set(result["results"]) != expected or any(s["sites"] != sites or s["events"] != 6*sites
                    for s in result["results"].values())):
            raise ValueError("incomplete or mislabeled SIM panel")
        if stage.name == "controls":
            control = result["results"]
            if (control["no_audio"]["audio_decisions"] or control["silent"]["pages_sent"]
                    or control["invalid_fix"]["fixed_eyes"] or not control["always_page"]["pages_sent"]):
                raise ValueError("counterfactual controls failed")
            if a.profile == "wide" and not all(control["scheduler"][k] for k in
                     ("transit_samples", "multi_receiver", "visual_memory")):
                raise ValueError("wide controls did not exercise required sensor and memory paths")
    if stage.name == "reward-sanity":
        sanity = json.loads((a.out/"reward-sanity"/"sanity.json").read_text())
        if sanity.get("label") != "SIM" or sanity.get("pass") is not True:
            raise ValueError("reward sanity failed")
    if stage.name == "ear-layout":
        study = json.loads((a.out/"ear-layout/ear-layout.json").read_text())
        sites = 100 if a.profile == "wide" else 2
        posts = study.get("layouts", {}).get("posts_mics", {})
        robots = study.get("layouts", {}).get("robots", {})
        if (study.get("label") != "SIM" or study.get("release") is not False or not study.get("same_worlds")
                or study.get("sites") != sites or posts.get("status") != "PROPOSED"
                or robots.get("status") != "as_now" or "crossing" not in posts.get("located_by_method_and_loudness", {})):
            raise ValueError("ear layout did not compare the same worlds")
    if stage.name == "site-and-motion":
        r = json.loads((a.out/"shift/results.json").read_text())
        if (r["benchmark"] != "site-v21" or r["release"] is not False or
                r["completed_seeds"] != (3 if a.profile=="wide" else 2)):
            raise ValueError("incomplete joint training")
    return files


def run_child(stage, a, attempt, heartbeat):
    with (a.out/"logs"/f"{stage.name}-{attempt}.log").open("xb") as log:
        child = subprocess.Popen(stage.argv, cwd=ROOT, env=environment(a.out, stage, a.workers),
                                 stdout=log, stderr=subprocess.STDOUT, start_new_session=True)
        try:
            while True:
                try:
                    return child.wait(timeout=30)
                except subprocess.TimeoutExpired:
                    heartbeat()
        except BaseException:
            if child.poll() is None:
                os.killpg(child.pid, signal.SIGTERM)
                try:
                    child.wait(timeout=15)
                except subprocess.TimeoutExpired:
                    os.killpg(child.pid, signal.SIGKILL)
                    child.wait()
            raise


def run(a, jobs, recipe):
    out = a.out
    out.mkdir(parents=True, exist_ok=True)
    with (out/".lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        if a.resume:
            previous = json.loads((out/"recipe.json").read_text())
            if previous.get("inputs") != recipe.get("inputs"):
                raise ValueError("resume inputs differ")
            # Completed files stay. A later stage can move, and a bugfix can land,
            # without throwing away navigation through the paired replay.
            write(out/"recipe.json", recipe)
        else:
            if any(p.name != ".lock" for p in out.iterdir()):
                raise ValueError("another campaign owns this output")
            write(out/"recipe.json", recipe)
        for sub in ("logs","receipts","home"):
            (out/sub).mkdir(exist_ok=True)
        completed = []
        status = dict(profile=a.profile, recipe=RECIPE, scope="development", release=False,
                      total=len(jobs), completed=completed, stage=None)
        def beat(state="running"):
            write(out/"progress.json",dict(status, status=state, utc=time.time()))
        try:
            for stage in jobs:
                status["stage"] = stage.name
                receipt = out/"receipts"/(stage.name+".json")
                if receipt.exists():
                    existing = json.loads(receipt.read_text())
                    if existing.get("outputs") != outputs(a, stage):
                        raise ValueError("changed stage receipt: "+stage.name)
                    completed.append(stage.name)
                    continue
                attempt = sum(x.stem.rsplit("-",1)[0] == stage.name for x in (out/"logs").glob("*.log"))
                if attempt:
                    if stage.name == "site-and-motion" and (out/"shift/recipe.json").is_file():
                        stage = Stage(stage.name, stage.argv+["--resume"], stage.outputs, stage.kind)
                    elif stage.name.startswith("patrol-"):
                        # A refused or crashed seed keeps its log. The next attempt is a new file.
                        pass
                    elif stage.name not in ("verify-shift",):
                        # Never train into partial artifacts or delete the failed run.
                        raise ValueError("incomplete "+stage.name+"; preserve this run and use fresh output")
                beat()
                print(f"[{len(completed)+1}/{len(jobs)}] {stage.name}",flush=True)
                rc = run_child(stage,a,attempt,beat)
                if rc:
                    status["exit_code"] = rc
                    raise subprocess.CalledProcessError(rc, stage.argv)
                recorded = outputs(a,stage)
                if stage.name == "dataset":
                    audit = json.loads((out/"audit.json").read_text())
                    if audit["test_set_sha256"] != recipe["inputs"]["test"] or file_hash(a.initial) != recipe["inputs"]["initial"]:
                        raise ValueError("input changed after preflight")
                write(receipt,dict(recipe=digest(recipe),outputs=recorded))
                completed.append(stage.name)
            joint = json.loads((out/"shift/results.json").read_text())
            summary = dict(status, status="completed", qualified_seeds=joint["qualified_seeds"],
                           recipe_sha256=digest(recipe), field_qualified=False, acceptance_run=False,
                           perception_in_policy=("SIM detector recall by range and light, and SIM hearing "
                                                 "recall and false alarms, from this run; cells under 100 trials stay assumed"
                                                 if a.profile == "wide" else "assumed probabilities"),
                           signed=False)
            write(out/"summary.json",summary)
            try:
                import provenance
                att = provenance.attest(str(out), "campaign", [str(out/"summary.json")], label="SIM")
                summary["signed"] = bool(att and att.get("signed"))
                summary["manifest_sha256"] = None if not att else att.get("manifest_sha256")
                write(out/"summary.json", summary)
            except Exception as exc:
                print("[wide] attestation failed:", exc, flush=True)
            beat("completed")
            print(json.dumps(summary),flush=True)
        except BaseException as exc:
            beat("cancelled" if isinstance(exc,(SystemExit, KeyboardInterrupt)) else "failed")
            raise


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--profile", choices=("smoke","wide"), default="smoke")
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--data", type=Path)
    parser.add_argument("--initial", type=Path)
    parser.add_argument("--workers", type=int, choices=range(1,17), default=6)
    parser.add_argument("--execute", action="store_true", help="run locally after preflight; otherwise check only")
    parser.add_argument("--resume", action="store_true")
    a = parser.parse_args()
    if a.profile == "smoke" and (a.data or a.initial):
        parser.error("smoke only accepts generated fixtures")
    for key in ("data","initial","out"):
        p = getattr(a,key)
        if p:
            if p.is_symlink():
                parser.error("use direct inputs and output")
            setattr(a,key,p.resolve())
    os.umask(0o077)
    def cancel(sig, frame):
        raise SystemExit(128+sig)
    signal.signal(signal.SIGTERM,cancel)
    try:
        jobs, recipe, report = preflight(a)
        print(json.dumps(report),flush=True)
        if not report["ready"]:
            return 2
        if a.execute:
            run(a,jobs,recipe)
    except subprocess.CalledProcessError as exc:
        print(f"Stage failed (exit {exc.returncode}); inspect progress.json and logs",file=sys.stderr)
        return exc.returncode if exc.returncode > 0 else 128-exc.returncode
    except (OSError, ValueError, ImportError, KeyError, subprocess.TimeoutExpired) as exc:
        print("Wide study stopped:",exc,file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
