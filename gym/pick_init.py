#!/usr/bin/env python3
"""Pick the checkpoint the next run starts from: the latest cams run, or its own parent, whichever scored better on the
test split they share. Reads the corrected scores (<run>/fixed-eval and <run>/fixed-baseline-*, made by rescore_run.sh)
when they exist, else the scores the run posted (<run>/eval.json and <run>/baseline-*/eval.json; both were scored with
the run's own input size). Prints the chosen run folder on stdout and the reason on stderr.

    python3 pick_init.py ~/fsp-runs            # default pattern: *det-b-cams*
"""
import glob, json, os, sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from detscore import SCORER_VERSION   # scores are only comparable when both were made by the current shared scorer


def _map50(path):
    try:
        d = json.load(open(path))
        return d.get("map50"), d.get("test_set_sha256"), (d.get("scorer") or {}).get("version")
    except (OSError, ValueError):
        return None, None, None


def has_ckpt(d):
    return bool(glob.glob(os.path.join(d, "**", "*.pth"), recursive=True))


def pick(runs, pattern="*det-b-cams*", fallback="*det-b-synth-long*"):
    """-> (run folder or None, reason)"""
    def latest(pat, scored=False):   # scored: a run stopped before it was scored (no eval.json) is never picked
        for d in sorted(glob.glob(os.path.join(runs, pat)), key=os.path.getmtime, reverse=True):
            if os.path.isdir(d) and has_ckpt(d) and (not scored or os.path.exists(os.path.join(d, "eval.json"))):
                return d
    cams = latest(pattern, scored=True)
    if not cams:
        d = latest(fallback)
        return d, "no cams run found: the latest long run" if d else "no earlier run found: training from the COCO weights"
    try:
        parent_ckpt = json.load(open(os.path.join(cams, "config.json"))).get("init")
    except (OSError, ValueError):
        parent_ckpt = None
    parent = os.path.dirname(parent_ckpt) if parent_ckpt and parent_ckpt != "coco" else None
    for kind, own, base in (("corrected", "fixed-eval", "fixed-baseline-*"), ("posted", ".", "baseline-*")):
        m_c, sha_c, v_c = _map50(os.path.join(cams, own, "eval.json"))
        bases = sorted(glob.glob(os.path.join(cams, base, "eval.json")))
        m_p, sha_p, v_p = _map50(bases[-1]) if bases else (None, None, None)
        # comparable only when both scores come from the current shared scorer: a missing version is unknown, never
        # "v1", and scores from different scorer versions (the 0.907 vs 0.856 split of 4 Dec) must never pick a start.
        if m_c is not None and m_p is not None and sha_c == sha_p and v_c == SCORER_VERSION and v_p == SCORER_VERSION:
            if m_c >= m_p or not (parent and os.path.isdir(parent) and has_ckpt(parent)):
                return cams, f"{os.path.basename(cams)} scored {m_c:.3f} against its parent's {m_p:.3f} on the same test split ({kind} scores)"
            return parent, f"the parent {os.path.basename(parent)} scored {m_p:.3f}, above {os.path.basename(cams)} at {m_c:.3f}, on the same test split ({kind} scores)"
    return cams, f"no comparable scores found: the latest cams run {os.path.basename(cams)}"


if __name__ == "__main__":
    d, why = pick(os.path.expanduser(sys.argv[1] if len(sys.argv) > 1 else "~/fsp-runs"))
    print(f"[pick_init] {why}", file=sys.stderr)
    print(d or "")
