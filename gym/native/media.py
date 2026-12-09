"""ffmpeg and ffprobe wrappers. Both are optional: without them the ingest lists time ranges and cuts nothing."""
from __future__ import annotations

import json
import shutil
import subprocess
from fractions import Fraction

from .common import log


def have(tool: str) -> bool:
    return shutil.which(tool) is not None


def _run(cmd, timeout):
    return subprocess.run(cmd, capture_output=True, timeout=timeout)


def probe(path):
    """-> dict(duration_s, fps, width, height, has_audio, tags) or None. tags are lower-cased container tags."""
    if not have("ffprobe"):
        return None
    try:
        r = _run(["ffprobe", "-v", "error", "-show_entries",
                  "format=duration:format_tags:stream=codec_type,avg_frame_rate,width,height", "-of", "json", str(path)], 120)
        if r.returncode != 0:
            return None
        j = json.loads(r.stdout or b"{}")
    except (subprocess.SubprocessError, OSError, ValueError):
        return None
    streams = j.get("streams") or []
    v = next((s for s in streams if s.get("codec_type") == "video"), {})
    fps = None
    try:
        fr = Fraction(v.get("avg_frame_rate") or "0")
        fps = float(fr) if fr else None
    except (ValueError, ZeroDivisionError):
        pass
    try:
        dur = float((j.get("format") or {}).get("duration"))
    except (TypeError, ValueError):
        dur = None
    tags = {str(k).lower(): v2 for k, v2 in ((j.get("format") or {}).get("tags") or {}).items()}
    return {"duration_s": dur, "fps": fps, "width": v.get("width"), "height": v.get("height"),
            "has_audio": any(s.get("codec_type") == "audio" for s in streams), "tags": tags}


_ENC = None


def _encoder():
    global _ENC
    if _ENC is None:
        try:
            out = _run(["ffmpeg", "-hide_banner", "-encoders"], 30).stdout.decode("utf-8", "replace")
        except (subprocess.SubprocessError, OSError):
            out = ""
        _ENC = "libx264" if " libx264 " in out else "mpeg4"
    return _ENC


def cut_clip(src, offset_s, dur_s, dst, keep_audio=False, height=480):
    """Re-encoded review clip (small, frame accurate start). Audio is dropped unless keep_audio. -> (ok, note)."""
    cmd = ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-ss", f"{max(0.0, offset_s):.3f}", "-i", str(src),
           "-t", f"{dur_s:.3f}", "-vf", f"scale=-2:{height}", "-c:v", _encoder()]
    cmd += (["-crf", "28", "-preset", "veryfast"] if _encoder() == "libx264" else ["-q:v", "6"])
    cmd += (["-c:a", "aac"] if keep_audio else ["-an"]) + ["-movflags", "+faststart", str(dst)]
    try:
        r = _run(cmd, 600)
    except (subprocess.SubprocessError, OSError) as e:
        return False, type(e).__name__
    if r.returncode != 0:
        return False, r.stderr.decode("utf-8", "replace").strip()[-200:]
    return True, ""


def extract_frame(src, offset_s, dst):
    cmd = ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-ss", f"{max(0.0, offset_s):.3f}", "-i", str(src),
           "-frames:v", "1", "-q:v", "3", str(dst)]
    try:
        r = _run(cmd, 120)
    except (subprocess.SubprocessError, OSError) as e:
        return False, type(e).__name__
    return (r.returncode == 0), ("" if r.returncode == 0 else r.stderr.decode("utf-8", "replace").strip()[-200:])
