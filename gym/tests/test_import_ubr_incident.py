import hashlib
import io
import json
import tarfile
from zipfile import ZipFile

import pytest

import import_ubr_incident as importer


ANCHOR = {"trigger_epoch": 1700000000, "uptime_s_at_trigger": 20, "boot_id": "boot", "clock_set": True}
VIDEO = "video/seg-1700000000000-v.mkv"


def detection(frame_t):
    return {"kind": "patrol_detection", "boot_id": "boot", "ts": None,
            "frame_t": frame_t, "model_sha256": "a" * 64}


def test_align_uses_monotonic_time_and_keeps_gaps(tmp_path):
    clips = [(1700000000, VIDEO, 2), (1700000001, "video/next.mkv", 3)]
    result = importer.align(ANCHOR, clips, [detection(t) for t in (20.1, 20.25, 20.52, 21.1)], 300)
    assert [row.get("frame") for row in result] == [1, 1, None, 1]
    assert result[1]["frame_age_ms"] == pytest.approx(150, abs=0.01)
    assert result[3]["video"] == "video/next.mkv"
    with pytest.raises(ValueError, match="different boot"):
        importer.align(ANCHOR, clips, [{**detection(20), "boot_id": "other"}], 300)
    with pytest.raises(ValueError, match="clock"):
        importer.align({**ANCHOR, "clock_set": False}, clips, [detection(20)], 300)


def bundle(path, *, corrupt=False, bad_reference=False):
    entries = {
        VIDEO: b"mock video",
        "detections.jsonl": json.dumps(detection(20.1)).encode(),
        "detections.truth.jsonl": json.dumps({"row": 0, "video": VIDEO.split("/")[-1],
                                            "frame": int(not bad_reference)}).encode(),
    }
    manifest = {"schema": 1, "kind": "ubr-incident-bundle", "timestamps": ANCHOR,
                "files": [{"name": name, "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()}
                          for name, data in entries.items()]}
    entries["manifest.json"] = json.dumps(manifest).encode()
    if corrupt:
        entries["detections.jsonl"] += b" "
    if path.suffix == ".zip":
        with ZipFile(path, "w") as archive:
            for name, data in entries.items():
                archive.writestr("incident/" + name, data)
    else:
        with tarfile.open(path, "w") as archive:
            for name, data in entries.items():
                item = tarfile.TarInfo("./incident/" + name)
                item.size = len(data)
                archive.addfile(item, io.BytesIO(data))


@pytest.mark.parametrize("suffix", [".zip", ".tar"])
def test_verify_bundle_and_reference(tmp_path, monkeypatch, suffix):
    monkeypatch.setattr(importer, "probe_video", lambda path: 3)
    path = tmp_path / ("incident" + suffix)
    bundle(path)
    report = importer.inspect(path, check_alignment=True)
    assert report["manifest_files_verified"] == 3
    assert report["eligible_for_training"] is False
    assert report["matched"] == report["reference_matches"] == 1
    assert report["rows"][0]["frame"] == 1


def test_rejects_bad_checksum_and_independent_reference(tmp_path, monkeypatch):
    monkeypatch.setattr(importer, "probe_video", lambda path: 3)
    path = tmp_path / "incident.zip"
    bundle(path, corrupt=True)
    with pytest.raises(ValueError, match="checksum"):
        importer.inspect(path)
    bundle(path, bad_reference=True)
    assert importer.inspect(path)["rows"][0]["frame"] == 1
    with pytest.raises(ValueError, match="reference mismatch"):
        importer.inspect(path, check_alignment=True)
