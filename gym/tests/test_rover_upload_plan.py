import hashlib
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "fieldkit" / "rover"))
import fsp_gate


def _write(root, rel, data=b"x"):
    p = root / rel
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_bytes(data)
    return hashlib.sha256(data).hexdigest()


def test_upload_plan_covers_all_manifest_files_once_and_puts_markers_last(tmp_path, capsys):
    s = tmp_path / "session"
    files = {
        "session.json": b'{"format":"fsp.field-session/2"}',
        "events.jsonl": b"",
        "clips.jsonl": b"",
        "robot_events.jsonl": b"",
        "system.jsonl": b"",
        "clips/priority-1/clip.json": json.dumps({"prio": 1.0}).encode(),
        "clips/priority-1/video/a.mkv": b"clip",
        "shadow/logs/detections.jsonl": b"shadow",
        "ubr-logs/events.jsonl": b"robot events",
        "ubr-ring/seg-001.ndjson.gz": b"ring",
        "spine/part-001.mcap": b"spine",
        "video/segment.mkv": b"video",
        "audio/segment.wav": b"audio",
        "future-sensor/data.bin": b"future",
    }
    hashes = []
    for rel, data in files.items():
        hashes.append(f"{_write(s, rel, data)}  {rel}")
    (s / "MANIFEST.sha256").write_text("\n".join(hashes) + "\n")
    (s / "CLOSED").write_text("closed\n")

    fsp_gate.plan(str(s))
    batches = [json.loads(line) for line in capsys.readouterr().out.splitlines()]
    assert batches[-1] == ["MANIFEST.sha256", "CLOSED"]
    planned = [p for batch in batches[:-1] for p in batch]
    assert len(planned) == len(set(planned)), "each artifact is sent once"
    assert set(planned) == set(files), "every manifest artifact is uploaded, including future sensor paths"
    assert "shadow/logs/detections.jsonl" in planned
    assert "ubr-logs/events.jsonl" in planned
    assert "ubr-ring/seg-001.ndjson.gz" in planned


def test_upload_plan_rejects_duplicate_and_unsafe_manifest_paths(tmp_path):
    s = tmp_path / "session"; s.mkdir()
    digest = hashlib.sha256(b"x").hexdigest()
    (s / "x").write_bytes(b"x")
    (s / "MANIFEST.sha256").write_text(f"{digest}  x\n{digest}  ../escape\n{digest}  x\n")
    try:
        fsp_gate.plan(str(s))
        assert False, "unsafe manifest should fail"
    except SystemExit as e:
        assert "unsafe manifest path" in str(e)


def test_upload_plan_refuses_missing_manifest_artifact(tmp_path, capsys):
    s = tmp_path / "session"; s.mkdir()
    digest = hashlib.sha256(b"missing").hexdigest()
    (s / "MANIFEST.sha256").write_text(f"{digest}  missing.bin\n")
    try:
        fsp_gate.plan(str(s))
        assert False, "missing local artifact must fail"
    except SystemExit as e:
        assert "missing or is a symlink" in str(e)


def test_metadata_only_never_falls_through_to_media_or_receipt(tmp_path, capsys):
    digest = _write(tmp_path, "video/source.mkv")
    manifest = tmp_path / "MANIFEST.sha256"
    manifest.write_text(f"{digest}  video/source.mkv\n")
    fsp_gate.plan(str(tmp_path), metadata_only=True)
    assert capsys.readouterr().out == ""
    digest = _write(tmp_path, "session.json")
    with manifest.open("a") as out:
        out.write(f"{digest}  session.json\n")
    fsp_gate.plan(str(tmp_path), metadata_only=True)
    assert json.loads(capsys.readouterr().out) == ["session.json"]


def test_unknown_dock_power_requires_explicit_opt_in(tmp_path, monkeypatch):
    monkeypatch.setenv("FSP_DATA", str(tmp_path))
    monkeypatch.setenv("FSP_UPLOAD_WHEN", "charging+wifi")
    monkeypatch.delenv("FSP_UPLOAD_UNKNOWN_POWER", raising=False)
    monkeypatch.setattr(fsp_gate, "power", lambda: "unknown")
    monkeypatch.setattr(fsp_gate, "network", lambda host: ("wifi", "wlan0"))
    monkeypatch.setattr(fsp_gate, "tcp_ok", lambda host, port: True)
    assert fsp_gate.gate("dgx") == 1
    monkeypatch.setenv("FSP_UPLOAD_UNKNOWN_POWER", "1")
    assert fsp_gate.gate("dgx") == 0


def test_invalid_local_manifest_cannot_accept_a_remote_receipt(tmp_path):
    import os
    import shutil
    import subprocess

    kit = tmp_path / "kit"
    kit.mkdir()
    source = ROOT / "fieldkit" / "rover"
    shutil.copy(source / "fsp-upload", kit)
    shutil.copy(source / "fsp_gate.py", kit / "actual_planner.py")
    (kit / "fsp_gate.py").write_text(
        "import sys\nfrom actual_planner import plan\n"
        "if sys.argv[1] == 'plan': plan(sys.argv[2])\n"
        "else: print('{}')\n"
    )
    (kit / "fsp_status.py").write_text("print('{}')\n")
    for command, script in {
        "fsp-shadow": "exit 1",
        "rsync": "exit 0",
        "ssh": 'touch "$FSP_DATA/receipt-requested"',
    }.items():
        executable = kit / command
        executable.write_text("#!/bin/sh\n" + script + "\n")
        executable.chmod(0o755)
    data = tmp_path / "data"
    session = data / "session"
    session.mkdir(parents=True)
    (session / "CLOSED").touch()
    (session / "MANIFEST.sha256").write_text("malformed\n")
    env = dict(os.environ, FSP_ENV=str(tmp_path / "no-config"), FSP_DATA=str(data),
               FSP_UPLOAD_DEST="test@receiver:/incoming", PATH=str(kit) + ":" + os.environ["PATH"])
    run = subprocess.run(["bash", str(kit / "fsp-upload")], env=env, capture_output=True, text=True, check=True)
    assert "invalid manifest" in run.stdout
    assert not (data / "receipt-requested").exists()
    assert not (session / "UPLOADED").exists()
