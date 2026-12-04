"""FIELD rules: real robot data stays local, is labelled FIELD, and is private on the hub."""
import json, os, shutil, subprocess, sys
import numpy as np
import pytest
from PIL import Image

GYM = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
import field
import hj


def card(d, **perm):
    json.dump({"source": "FIELD", "label": "FIELD", "permission": {"owner": None, "consent": None, "retention": None, **perm}}, open(os.path.join(d, "dataset_card.json"), "w"))


def test_label_and_permission(tmp_path):
    assert field.label_of(str(tmp_path)) == "SIM"
    card(tmp_path); (tmp_path / "test").mkdir()
    assert field.label_of(str(tmp_path / "test")) == "FIELD" and field.source_of(str(tmp_path)) == "field"
    with pytest.raises(SystemExit, match="permission.owner"):
        field.require_permission(str(tmp_path))
    card(tmp_path, owner="site operator", consent="staff notice 2026-11", retention="90 days")
    field.require_permission(str(tmp_path))


def test_env_forces_field(tmp_path, monkeypatch):
    monkeypatch.setenv("FSP_SOURCE", "FIELD")
    assert field.label_of(str(tmp_path)) == "FIELD"


class Capture(hj.Hub):
    def __init__(self, **kw):
        super().__init__(url="http://hub.invalid", token="t", **kw); self.sent = []

    def _req(self, method, path, body=None):
        self.sent.append(body); return {"ok": True}


def test_hub_refuses_field_frames_and_forces_private():
    h = Capture(source="FIELD")
    with pytest.raises(hj.FieldDataError):
        h.blob("replays/x/f000.jpg", b"\xff\xd8", "image/jpeg")
    with pytest.raises(hj.FieldDataError):
        h.blob("replays/x/manifest.json", b"{}", "application/json")
    run = h.start_run("field eval", visibility="public", config={}, track=False)
    rs = h.sent[-1]["run"]; assert rs["visibility"] == "private" and rs["config"]["label"] == "FIELD"
    h.publish("model", "hj/x", "x", {"a": 1}, visibility="public"); assert h.sent[-1]["item"]["visibility"] == "private"
    h.post_eval(run.id, {"map50": 0.5, "test_set_sha256": "ab" * 32, "data": "/home/secret/path", "label": "FIELD"})
    b = h.sent[-1]["blob"]; assert b["key"].startswith("evals/") and b["ctype"] == "application/json"
    import base64
    body = json.loads(base64.b64decode(b["b64"])); assert body["label"] == "FIELD" and "data" not in body


def test_hub_sim_unchanged():
    h = Capture()
    h.blob("replays/x/f000.jpg", b"\xff\xd8", "image/jpeg")
    h.start_run("sim", visibility="public", config={"source": "synthetic"}, track=False)
    assert h.sent[-1]["run"]["visibility"] == "public"


def test_hub_field_from_config_alone():
    h = Capture()
    h.start_run("x", visibility="public", config={"source": "field"}, track=False)
    assert h.sent[-1]["run"]["visibility"] == "private" and h.field
    with pytest.raises(hj.FieldDataError):
        h.blob("replays/y.png", b"x", "image/png")


def test_field_gt_yolo_and_field_eval_end_to_end(tmp_path):
    """A YOLO-labelled real set (made here), converted, QA'd and scored with a dummy oracle: all FIELD, all local."""
    pytest.importorskip("yaml")
    src = tmp_path / "partner"
    (src / "images" / "val").mkdir(parents=True); (src / "labels" / "val").mkdir(parents=True)
    open(src / "data.yaml", "w").write("names: [human, car, dog]\n")
    for i in range(6):
        Image.fromarray(np.full((120, 160, 3), 30 * i, np.uint8)).save(src / "images" / "val" / f"cam_{i:03d}.jpg")
        open(src / "labels" / "val" / f"cam_{i:03d}.txt", "w").write("0 0.5 0.5 0.25 0.5\n1 0.2 0.2 0.2 0.2\n2 0.8 0.8 0.1 0.1\n")
    cm = tmp_path / "partner.yaml"
    open(cm, "w").write("schema: fsp.classmap/0.1\nmodel_classes: [human, car, dog]\nmap: {human: person, car: vehicle, dog: null}\n")
    cfg = tmp_path / "models.yaml"
    open(cfg, "w").write(f"models:\n  - name: oracle\n    path: '-'\n    backend: dummy\n    classmap: {os.path.join(GYM, 'classmaps', 'ours-7.yaml')}\n    dummy: {{recall: 0.9, jitter_px: 1, fa_per_image: 0.1}}\n")
    out = tmp_path / "eval"
    env = dict(os.environ, FIELD_DATA=str(src), GT_CLASSMAP=str(cm), COMPARE_CONFIG=str(cfg), OUT=str(out), PY=sys.executable)
    env.pop("HJ_URL", None)
    r = subprocess.run(["bash", os.path.join(GYM, "field_eval.sh")], capture_output=True, text=True, env=env)
    assert r.returncode == 0, r.stdout[-3000:] + r.stderr[-3000:]
    res = json.load(open(out / "compare.json"))
    assert res["label"] == "FIELD" and res["images"] == 6 and res["models"][0]["own"]["label"] == "FIELD"
    md = open(out / "compare.md").read(); assert "FIELD" in md and "SIM" not in md.replace("SIMB", "")
    gt = json.load(open(out / "data" / "test" / "_annotations.coco.json"))
    assert len(gt["annotations"]) == 12 and {c["name"] for c in gt["categories"]} >= {"person", "vehicle"}
    assert json.load(open(out / "data" / "dataset_card.json"))["source"] == "FIELD"
    assert (out / "label_qa.md").exists() and (out / "fsp-manifest-field-eval.json").exists()
    assert not any(p.name.endswith(".json") and p.parent == src for p in src.rglob("*"))   # the original folder is untouched


def test_field_eval_explains_unknown_format(tmp_path):
    (tmp_path / "x").mkdir(); (tmp_path / "x" / "readme.txt").write_text("hi")
    env = dict(os.environ, FIELD_DATA=str(tmp_path / "x"), MODELS="a=b:c", OUT=str(tmp_path / "o"), PY=sys.executable)
    r = subprocess.run(["bash", os.path.join(GYM, "field_eval.sh")], capture_output=True, text=True, env=env)
    assert r.returncode == 1 and "COCO: test/_annotations.coco.json" in r.stdout


def test_worker_field_rules():
    node = shutil.which("node")
    if not node:
        pytest.skip("node not installed")
    r = subprocess.run([node, os.path.join(GYM, "..", "worker", "test_field.mjs")], capture_output=True, text=True)
    if "node:sqlite unavailable" in r.stdout:
        pytest.skip("node:sqlite unavailable")
    assert r.returncode == 0, r.stdout + r.stderr
