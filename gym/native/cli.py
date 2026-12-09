"""python3 -m native ingest <date folder> [--out DIR]   |   python3 -m native score --labels annotations.json <detections.jsonl ...>"""
from __future__ import annotations

import argparse
import logging
import os
import sys

from . import __version__


def main(argv=None):
    ap = argparse.ArgumentParser(prog="native", description=__doc__)
    sub = ap.add_subparsers(dest="cmd", required=True)
    a = sub.add_parser("ingest", help="inventory, timeline, review clips, labelling set and dataset card for one date folder")
    a.add_argument("folder", help="e.g. /data/shared/field/s01-native/2026-12-10 (read only)")
    a.add_argument("--out", help="output folder (default ~/fsp-native/<date>). Never inside the input.")
    a.add_argument("--no-clips", action="store_true", help="only list the time ranges, cut nothing")
    a.add_argument("--no-frames", action="store_true", help="skip frames from the video (alert JPEGs are still copied)")
    a.add_argument("--no-hash", action="store_true", help="skip sha256 (fast look; the card then has no hashes)")
    a.add_argument("--keep-audio", action="store_true", help="keep audio in review clips (off by default)")
    a.add_argument("--ring-timeline", choices=["none", "sampled", "all"], default="sampled")
    a.add_argument("--gap-s", type=float, default=5.0, help="smallest gap to report (default 5 s, or 5x the median spacing)")
    a.add_argument("--max-clips", type=int)
    a.add_argument("--max-frames", type=int)
    s = sub.add_parser("score", help="baseline scoring STUB: detections.jsonl against reviewed labels")
    s.add_argument("--labels", required=True, help="labelset/annotations.json after labelling")
    s.add_argument("detections", nargs="+", help="detections.jsonl file(s)")
    s.add_argument("--out", default="baseline_score.json")
    s.add_argument("--conf", type=float, default=0.30, help="working confidence (ASSUMED, not UBR's deployed threshold)")
    s.add_argument("--iou", type=float, default=0.5)
    s.add_argument("--tol-s", type=float, default=0.06, help="max |frame_t - label frame mono_s| to pair a line with a frame")
    s.add_argument("--missing-as-empty", action="store_true", help="count a frame with no detections line as 'no detections' (only if the log writes every frame)")
    s.add_argument("--expect-model-sha256")
    args = ap.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s", stream=sys.stderr)
    if args.cmd == "ingest":
        from . import ingest
        folder = os.path.normpath(os.path.expanduser(args.folder))
        out = args.out or os.path.join(os.path.expanduser("~"), "fsp-native", os.path.basename(folder))
        rep = ingest.run(folder, os.path.expanduser(out), no_clips=args.no_clips, no_frames=args.no_frames, no_hash=args.no_hash,
                         keep_audio=args.keep_audio, ring_timeline=args.ring_timeline, gap_s=args.gap_s, max_clips=args.max_clips,
                         max_frames=args.max_frames)
        print(open(os.path.join(os.path.expanduser(out), "ingest_report.txt")).read())
        print(f"Report, timeline, clips, label set and card are in: {os.path.expanduser(out)}")
        return 0
    from . import score, common
    res = score.run(args.labels, args.detections, args.out, conf=args.conf, iou_thr=args.iou, tol_s=args.tol_s,
                    missing_as_empty=args.missing_as_empty, expect_model=args.expect_model_sha256)
    print(score.text(res))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
