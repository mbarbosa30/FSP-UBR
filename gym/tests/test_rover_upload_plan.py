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
    (s / "MANIFEST.sha256").write_text(f"{digest}  missing.bin\\n")
    try:
        fsp_gate.plan(str(s))
        assert False, "missing local artifact must fail"
    except SystemExit as e:
        assert "missing or is a symlink" in str(e)
