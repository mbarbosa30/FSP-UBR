"""Offline ingest adapter for UBR robot-brain native rover exports (site S01 pilot).

Self-contained on purpose: stdlib only (ffmpeg and ffprobe are optional external tools). No import from the rest of gym/,
no network, no hub. The folder is meant to move into UBR's private robot-gym repo as it is. See docs/native-ingest.md.
"""
__version__ = "0.1"
SCHEMA = "fsp.native-ingest/0.1"
