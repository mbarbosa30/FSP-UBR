"""Verify a native UBR incident bundle and make a private video-to-detection index."""
import argparse
from bisect import bisect_right
from contextlib import contextmanager
from fractions import Fraction
import hashlib
import json
import math
from pathlib import Path, PurePosixPath
import re
import subprocess
import tarfile
import tempfile
from zipfile import ZipFile, is_zipfile

from field_session import sha256
from pilot_review import atomic_write

VIDEO = re.compile(r"video/(seg-([0-9]+)(?:-av|-v|-open)?\.mkv)")
DIGEST = re.compile(r"[a-f0-9]{64}")


@contextmanager
def archive_files(path):
    if is_zipfile(path):
        with ZipFile(path) as archive:
            members = [(item.filename, item) for item in archive.infolist() if not item.is_dir()]
            if len({name for name, _ in members}) != len(members):
                raise ValueError("archive contains duplicate member names")
            yield dict(members), archive.open
    else:
        with tarfile.open(path) as archive:
            members = [(item.name.removeprefix("./"), item) for item in archive if item.isfile()]
            if len({name for name, _ in members}) != len(members):
                raise ValueError("archive contains duplicate member names")
            yield dict(members), archive.extractfile


def finite(value):
    return type(value) in (int, float) and math.isfinite(value)


def probe_video(path):
    result = subprocess.run(
        ["ffprobe", "-v", "error", "-select_streams", "v:0", "-count_frames",
         "-show_entries", "stream=nb_read_frames,avg_frame_rate", "-of", "json", str(path)],
        capture_output=True, check=True, timeout=120,
    )
    streams = json.loads(result.stdout)["streams"]
    if not streams or Fraction(streams[0]["avg_frame_rate"]) != 10:
        raise ValueError("expected a 10 fps blackbox video")
    count = int(streams[0]["nb_read_frames"])
    if count <= 0:
        raise ValueError("blackbox video has no decoded frames")
    return count


def inspect(path, max_age_ms=300, check_alignment=False):
    if not finite(max_age_ms) or max_age_ms < 100:
        raise ValueError("maximum frame age must be at least one 10 fps frame period")
    with archive_files(path) as (members, open_member), tempfile.TemporaryDirectory() as work:
        manifests = [name for name in members if PurePosixPath(name).name == "manifest.json"
                     and not name.startswith("__MACOSX/")]
        candidates = []
        for name in manifests:
            with open_member(members[name]) as stream:
                candidate = json.load(stream)
            if candidate.get("kind") == "ubr-incident-bundle":
                candidates.append((name, candidate))
        if len(candidates) != 1:
            raise ValueError("expected exactly one UBR incident manifest")
        manifest_name, manifest = candidates[0]
        if manifest.get("schema") != 1:
            raise ValueError("unsupported UBR incident manifest schema")
        prefix = manifest_name.removesuffix("manifest.json")
        listed, clips, detections, reference = set(), [], None, None
        for item in manifest["files"]:
            name = item["name"]
            rel = PurePosixPath(name)
            if rel.is_absolute() or ".." in rel.parts or rel.as_posix() != name or name in listed:
                raise ValueError("invalid or duplicate manifest member")
            listed.add(name)
            if prefix + name not in members:
                raise ValueError(f"missing manifest member: {name}")
            video = VIDEO.fullmatch(name)
            destination = Path(work) / video[1] if video else None
            wanted = name == "detections.jsonl" or (check_alignment and name == "detections.truth.jsonl")
            digest, size, data = hashlib.sha256(), 0, bytearray()
            with open_member(members[prefix + name]) as stream:
                if destination:
                    with destination.open("wb") as file:
                        while chunk := stream.read(1024 * 1024):
                            file.write(chunk)
                            digest.update(chunk)
                            size += len(chunk)
                else:
                    while chunk := stream.read(1024 * 1024):
                        digest.update(chunk)
                        size += len(chunk)
                        if wanted:
                            data.extend(chunk)
            if size != item["bytes"] or digest.hexdigest() != item["sha256"]:
                raise ValueError(f"manifest checksum or size mismatch: {name}")
            if video:
                clips.append((int(video[2]) / 1000, name, probe_video(destination)))
            elif wanted:
                rows = [json.loads(line) for line in data.splitlines() if line.strip()]
                if name == "detections.jsonl":
                    detections = rows
                else:
                    reference = rows
        if not clips or not detections:
            raise ValueError("expected verified blackbox video and detection records")
        timestamps = manifest["timestamps"]
        index = align(timestamps, clips, detections, max_age_ms)
        result = {
            "schema": "fsp.ubr-incident-import/1", "source_sha256": sha256(path), "visibility": "private",
            "purpose": "ingest-regression", "eligible_for_training": False, "manifest_files_verified": len(listed),
            "video_segments": len(clips), "video_frames": sum(clip[2] for clip in clips),
            "max_frame_age_ms": max_age_ms, "detection_rows": len(index),
            "matched": sum(row["video"] is not None for row in index),
            "older_than_one_frame": sum((row.get("frame_age_ms") or 0) > 100 for row in index),
            "model_sha256": sorted({row["model_sha256"] for row in detections}),
            "rows": index,
        }
        if check_alignment:
            if reference is None or [row["row"] for row in reference] != list(range(len(index))):
                raise ValueError("reference rows do not match detection row IDs")
            matched = sum((guess["video"], guess.get("frame")) == ("video/" + truth["video"], truth["frame"])
                          for guess, truth in zip(index, reference, strict=True))
            result["reference_matches"] = matched
            if matched != len(index):
                raise ValueError(f"alignment reference mismatch: {matched}/{len(index)}")
        return result


def align(timestamps, clips, detections, max_age_ms):
    epoch, uptime = timestamps["trigger_epoch"], timestamps["uptime_s_at_trigger"]
    if not timestamps.get("clock_set") or not finite(epoch) or not finite(uptime) or epoch <= 0 or uptime < 0:
        raise ValueError("incident requires a valid wall-clock and monotonic anchor")
    clips = sorted(clips)
    starts = [clip[0] for clip in clips]
    index = []
    for row_id, row in enumerate(detections):
        fingerprint = row.get("model_sha256")
        if (row.get("kind") != "patrol_detection" or row.get("boot_id") != timestamps["boot_id"]
                or not finite(row.get("frame_t")) or row["frame_t"] < 0
                or not isinstance(fingerprint, str) or not DIGEST.fullmatch(fingerprint)):
            raise ValueError(f"invalid detection or different boot at row {row_id}")
        frame_time = epoch + (row["frame_t"] - uptime)
        selected = None
        for start, name, count in clips[:bisect_right(starts, frame_time + 1e-6)]:
            last = start + (count - 1) / 10
            if last < frame_time - max_age_ms / 1000 - 1e-6:
                continue
            frame = min(count - 1, math.floor((frame_time - start) * 10 + 1e-5))
            if frame < 0:
                continue
            sample = (start + frame / 10, name, frame)
            if selected is None or sample > selected:
                selected = sample
        aligned = {"row": row_id, "video": None}
        if selected:
            aligned.update(video=selected[1], frame=selected[2],
                           frame_age_ms=round(max(0, frame_time - selected[0]) * 1000, 3))
        index.append(aligned)
    return index


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path, help="ZIP or tar with one UBR incident manifest and its detections.jsonl")
    parser.add_argument("--out", type=Path, required=True, help="new private JSON report and frame index")
    parser.add_argument("--max-frame-age-ms", type=float, default=300)
    parser.add_argument("--check-alignment", action="store_true", help="compare against the bundled frame reference")
    args = parser.parse_args()
    if args.archive.resolve() == args.out.resolve():
        parser.error("output must be separate from the source archive")
    try:
        report = inspect(args.archive, args.max_frame_age_ms, args.check_alignment)
        atomic_write(args.out, json.dumps(report, indent=2) + "\n")
    except (OSError, ValueError, KeyError, TypeError, ZeroDivisionError, tarfile.TarError, subprocess.SubprocessError) as error:
        parser.exit(1, f"UBR import failed: {error}\n")
    print(f"Verified {report['manifest_files_verified']} files. Aligned {report['matched']}/{report['detection_rows']} detection rows.")


if __name__ == "__main__":
    main()
