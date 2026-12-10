import json
import os
from pathlib import Path
import shutil
import subprocess
import sys

import pytest

GYM = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(GYM))
import run_lineage as L


@pytest.fixture
def spec(tmp_path):
    root = tmp_path / "source"; (root / "gym").mkdir(parents=True)
    (root / "gym/train.py").write_text("print(1)\n")
    home = tmp_path / "home"; home.mkdir()
    sig = home / "signature.json"; sig.write_text('{"blur_share":0.1}')
    env = {"HOME": str(home), "FIELD_SIG": str(sig), "HJ_RUNNER_TOKEN": "supersecret",
           "SIM_URL": "https://example.test/sim?token=alsoprivate"}
    return home / "full", env, root


def pipeline(run, doc, **extra):
    (run / "pipeline.json").write_text(json.dumps({"recipe": L.RECIPE, "config_sha256": doc["sha256"],
                                                  "created": "fixture", "stages": {}, "links": {}, **extra}))


def test_private_frozen_effective_options_and_process_controls(spec):
    run, env, root = spec
    snap = L.bind(run, env, root)
    pipeline(run, snap)
    before = (run / L.SNAPSHOT).read_bytes()
    assert snap["recipe"] == "fsp-full-v10"
    assert {k: snap["settings"][k] for k in ("RES", "EPOCHS", "MAX_MIN", "WILD_FRAC", "WILD_SEED", "SEED")} == {
        "RES": "768", "EPOCHS": "auto", "MAX_MIN": "240", "WILD_FRAC": "0.5", "WILD_SEED": "7", "SEED": "42"}
    assert snap["code"]["files"] == 1 and snap["inputs"]["FIELD_SIG"]["sha256"] == L.file_hash(Path(env["FIELD_SIG"]))
    assert L.digest({k: v for k, v in snap.items() if k != "sha256"}) == snap["sha256"]
    assert not (run / L.SNAPSHOT).stat().st_mode & 0o077
    assert b"supersecret" not in before and b"alsoprivate" not in before
    same = L.bind(run, {**env, "RES": "768", "REDO": "audio", "REPLACE": "1", "FOREGROUND": "1"}, root)
    assert same == snap and (run / L.SNAPSHOT).read_bytes() == before


@pytest.mark.parametrize("change", ["settings", "audio", "bytes", "code", "bundle", "missing", "snapshot", "anchor"])
def test_changed_lineage_refused_without_writing(spec, change):
    run, env, root = spec
    snap = L.bind(run, env, root); pipeline(run, snap)
    if change == "settings": env["WILD_FRAC"] = "0.75"
    if change == "audio": env["NO_AUDIO"] = "1"
    if change == "bytes": Path(env["FIELD_SIG"]).write_text('{"blur_share":0.2}')
    if change == "code": (root / "gym/train.py").write_text("print(2)\n")
    if change == "bundle": env["GYM_SHA256"] = "b" * 64
    if change == "missing": (run / L.SNAPSHOT).unlink()
    if change == "snapshot": (run / L.SNAPSHOT).write_text(json.dumps({**snap, "inputs": {}}))
    if change == "anchor": pipeline(run, snap, config_sha256="wrong")
    before = {p.name: p.read_bytes() for p in run.iterdir()}
    with pytest.raises(ValueError):
        L.bind(run, {**env, "KEEP_RUN": "1", "REDO": "patrol"}, root)
    assert {p.name: p.read_bytes() for p in run.iterdir()} == before


def test_never_adopt_unversioned_partially_initialized_or_legacy_results(spec):
    run, env, root = spec
    run.mkdir(); (run / "scorecard.json").write_text("{}")
    with pytest.raises(ValueError, match="orphaned"):
        L.bind(run, env, root)
    (run / "pipeline.json").write_text('{"recipe":"fsp-full-v9","name":"v10 manually named"}')
    with pytest.raises(ValueError, match="legacy"):
        L.bind(run, env, root)
    assert not (run / L.SNAPSHOT).exists()


def test_realized_data_including_pixels_and_epoch_count(spec):
    run, env, root = spec
    snap = L.bind(run, env, root); pipeline(run, snap, stages={"eval": {"status": "done"}})
    coco = Path(snap["resolved"]["COCO"])
    for split in ("train", "valid", "test"):
        d = coco / split; d.mkdir(parents=True)
        (d / "_annotations.coco.json").write_text("{}"); (d / "a.jpg").write_bytes(b"synthetic pixels")
    with pytest.raises(ValueError, match="without its original"):
        L.bind(run, env, root)
    L.dataset_receipt(run, coco, epochs=14)
    assert L.bind(run, env, root) == snap
    before = (run / L.DATA_RECEIPT).read_bytes()
    with pytest.raises(ValueError, match="differs"):
        L.dataset_receipt(run, coco, epochs=13)
    (coco / "train/a.jpg").write_bytes(b"changed, same annotations")
    with pytest.raises(ValueError, match="differs"):
        L.bind(run, env, root)
    assert (run / L.DATA_RECEIPT).read_bytes() == before


def test_best_selector_pinned_across_resume_and_checkpoint_bytes_checked(spec):
    run, env, root = spec
    parent = Path(env["HOME"]) / "fsp-runs/old-det-b-cams2"; parent.mkdir(parents=True)
    ckpt = parent / "checkpoint_best_total.pth"; ckpt.write_bytes(b"first"); (parent / "eval.json").write_text("{}")
    doc = L.bind(run, env, root); pipeline(run, doc)
    assert doc["resolved"]["INIT"] == doc["resolved"]["BASELINE"] == str(parent)
    newer = parent.with_name("new-det-b-cams2"); shutil.copytree(parent, newer); os.utime(newer, (3e9, 3e9))
    assert L.bind(run, env, root) == doc
    ckpt.write_bytes(b"different checkpoint")
    with pytest.raises(ValueError, match="INIT"):
        L.bind(run, env, root)


def test_pipeline_anchors_digest_and_never_adopts_legacy(spec, monkeypatch):
    import pipeline as pl
    run, env, root = spec
    monkeypatch.delenv("HJ_RUNNER_TOKEN", raising=False)
    doc = L.bind(run, env, root)
    monkeypatch.setenv("FULL_RECIPE", L.RECIPE); monkeypatch.setenv("FSP_CONFIG_SHA256", doc["sha256"])
    st = pl.init(str(run), "test")
    assert st["config_sha256"] == pl.public_summary(st)["config_sha256"] == doc["sha256"]
    assert pl.public_summary(st)["recipe"] == L.RECIPE and "settings" not in pl.public_summary(st)
    assert L.bind(run, env, root) == doc
    st["recipe"] = "fsp-full-v9"; st.pop("config_sha256")
    (run / "pipeline.json").write_text(json.dumps(st))
    with pytest.raises(ValueError):
        pl.init(str(run), "would relabel history")
    assert json.loads((run / "pipeline.json").read_text()) == st


def test_quickstart_resumes_frozen_data_without_deleting_it(spec):
    run, env, root = spec
    doc = L.bind(run, env, root); pipeline(run, doc)
    coco = Path(doc["resolved"]["COCO"])
    for split in ("train", "valid", "test"):
        d = coco / split; d.mkdir(parents=True)
        (d / "_annotations.coco.json").write_text("{}")
    pixel = coco / "train/x.jpg"; pixel.write_bytes(b"selected pixels")
    L.dataset_receipt(run, coco, epochs=17)
    home = Path(env["HOME"])
    py = home / "fsp-gym/bin/python"; py.parent.mkdir(parents=True)
    py.write_text(f'#!/bin/sh\ncase "$1" in\n-c) exit 0;;\n*/train_detector.py) printf "%s\\n" "$@" > "$HOME/args"; exit 27;;\n'
                  f'*/run_lineage.py) exec "{sys.executable}" "$@";;\n*) exit 99;;\nesac\n')
    py.chmod(0o755)
    env = {"HOME": str(home), "PATH": os.environ["PATH"], "FSP_PIPELINE": str(run), "FSP_CONFIG_SHA256": doc["sha256"],
           "COCO": str(coco), "GEN": "here", "EPOCHS": "auto", "INIT": "coco", "OUT": str(home / "out")}
    def invoke():
        return subprocess.run(["bash", str(GYM / "quickstart.sh")], env=env, capture_output=True, text=True, timeout=30)
    r = invoke()
    assert r.returncode == 27 and "--epochs\n17\n" in (home / "args").read_text(), r.stdout + r.stderr
    assert pixel.read_bytes() == b"selected pixels"
    (home / "args").unlink(); pixel.write_bytes(b"modified")
    r = invoke()
    assert r.returncode != 0 and "differs" in r.stderr and not (home / "args").exists()
    assert pixel.read_bytes() == b"modified"


def test_legacy_repaste_and_new_use_separate_run_identity(tmp_path):
    """Run only the shell control path; neither a network request nor a training stage may execute."""
    src = tmp_path / "src/gym"; src.mkdir(parents=True)
    for name in ("fsp_full.sh", "run_lineage.py", "pick_init.py", "detscore.py"):
        shutil.copy(GYM / name, src / name)
    (src / "pipeline.py").write_text(
        'import json, os, sys\nfrom pathlib import Path\ncmd, dst = sys.argv[1:3]; d = Path(dst)\n'
        'if cmd == "finished?": sys.exit(0)\n'
        'if cmd == "init":\n'
        ' (d / "init-observed").write_text(json.dumps([os.environ["FULL_RECIPE"],os.environ["FSP_CONFIG_SHA256"],sys.argv[-1]])); sys.exit(27)\n'
        'raise SystemExit("unexpected operation: "+cmd)\n')
    home = tmp_path / "home"; py = home / "fsp-gym/bin/python"; py.parent.mkdir(parents=True); py.symlink_to(sys.executable)
    run = home / "full/current"; run.mkdir(parents=True)
    testbin = tmp_path / "bin"; testbin.mkdir(); mkdir = testbin / "mkdir"
    mkdir.write_text(f'#!/bin/sh\ncase "$*" in *"/data/shared"*) exit 1 ;; esac\nexec "{shutil.which("mkdir")}" "$@"\n'); mkdir.chmod(0o755)
    old = '{"recipe":"fsp-full-v9","name":"v10 manually named","run_id":"old"}'
    (run / "pipeline.json").write_text(old)
    env = {"HOME": str(home), "PATH": str(testbin) + os.pathsep + os.environ["PATH"], "FULL_DIR": str(run), "FSP_SKIP_CUDA_CHECK": "1",
           "PARALLEL_OK": "1", "FOREGROUND": "1", "KEEP_RUN": "1", "NO_TWIN": "1", "NO_AUDIO": "1"}
    def invoke(**kwargs):
        return subprocess.run(["bash", str(src / "fsp_full.sh")], env={**env, **kwargs}, capture_output=True, text=True, timeout=30)
    r = invoke(REDO="patrol")
    assert r.returncode != 0 and "legacy" in r.stderr
    assert sorted(p.name for p in run.iterdir()) == ["pipeline.json"] and (run / "pipeline.json").read_text() == old
    r = invoke(NEW="1")
    assert r.returncode != 0 and (run / "init-observed").exists(), r.stdout + r.stderr
    observed = json.loads((run / "init-observed").read_text())
    assert observed[:2] == [L.RECIPE, json.loads((run / L.SNAPSHOT).read_text())["sha256"]] and "v10" in observed[2]
    archive, = run.parent.glob("*-done"); assert (archive / "pipeline.json").read_text() == old
    assert not (archive / L.SNAPSHOT).exists() and not Path(str(run) + ".pid").exists()
