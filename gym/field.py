"""Distinguish robot FIELD data, REAL-PUBLIC photos (local evaluation, no replay), and SIM frames.

A dataset is FIELD when its dataset_card.json (in the COCO folder or the folder above a split) says source FIELD, or when
FSP_SOURCE=FIELD is set. FIELD means:
  * no frames or images ever leave the machine (hj.py refuses image blobs, eval_detector.py publishes no replay)
  * runs and scores are private on the hub (members only), whatever --public says
  * training needs the permission fields of the card filled in (owner, consent, retention); they are null by default
"""
import json, os

REQUIRED_PERMISSION = ("owner", "consent", "retention")


def find_card(data_dir):
    if not data_dir:
        return None, None
    d = os.path.abspath(os.path.expanduser(data_dir))
    for cand in (d, os.path.dirname(d), os.path.dirname(os.path.dirname(d))):
        p = os.path.join(cand, "dataset_card.json")
        if os.path.exists(p):
            try:
                return json.load(open(p)), p
            except ValueError:
                return None, p
    return None, None


def confidential(data_dir=None):
    """True when the dataset holds images of a confidential site (a CONFIDENTIAL file in it or its parent, or
    FSP_CONFIDENTIAL=1): its runs stay private, no frame or replay is ever posted, and no public card is updated."""
    if os.environ.get("FSP_CONFIDENTIAL") == "1":
        return True
    d = os.path.abspath(data_dir or ".")
    if any(os.path.exists(os.path.join(x, "CONFIDENTIAL")) for x in (d, os.path.dirname(d))):
        return True
    card, path = find_card(d)
    if not path:
        return False
    return (not isinstance(card, dict) or bool(card.get("confidential")) or card.get("visibility") == "private"
            or bool((card.get("merge_provenance") or {}).get("privacy_inherited")))


def is_field_card(card):
    return bool(card) and (str(card.get("source", "")).upper() == "FIELD" or str(card.get("label", "")).upper() == "FIELD")


def is_public_photo_card(card):
    return bool(card) and (str(card.get("label", "")).upper() == "REAL-PUBLIC" or
                           str(card.get("source", "")).lower() in {"public-real", "public-photos"})


def label_of(data_dir=None):
    """Privacy overrides always take precedence over a public source."""
    if os.environ.get("FSP_SOURCE", "").upper() == "FIELD":
        return "FIELD"
    card, _ = find_card(data_dir)
    if is_field_card(card):
        return "FIELD"
    return "REAL-PUBLIC" if is_public_photo_card(card) or os.environ.get("FSP_SOURCE", "").upper() == "REAL-PUBLIC" else "SIM"


def source_of(data_dir=None):
    """Keep the original spellings used in training and evaluation records."""
    return {"FIELD": "field", "REAL-PUBLIC": "public-real", "SIM": "synthetic"}[label_of(data_dir)]


def replayable_files(split_dir):
    """Names eligible for public replay, or None for a legacy SIM split with no manifest.

    The root of a SIM+rehearsal mixture is labelled SIM because its held-out test is synthetic.
    That label alone does not establish that a specific validation/training image is synthetic.
    """
    root = os.path.dirname(os.path.abspath(split_dir))
    mixed = False
    for d in (root, split_dir):
        if confidential(d) or label_of(d) != "SIM":
            return set()
        card, _ = find_card(d)
        mixed = mixed or str((card or {}).get("source", "")).lower() == "mixed"
    manifest = os.path.join(split_dir, "_manifest.jsonl")
    if not os.path.isfile(manifest):
        return set() if mixed else None
    names, eligible = set(), set()
    try:
        with open(manifest, encoding="utf-8") as f:
            for line in f:
                if not line.strip():
                    continue
                row = json.loads(line)
                name = row.get("file") or row.get("file_name")
                if not isinstance(name, str) or not name or os.path.basename(name) != name or name in names:
                    return set()
                names.add(name)
                if str(row.get("source", "")).lower() in {"sim", "synthetic"}:
                    eligible.add(name)
    except (OSError, ValueError, AttributeError):
        return set()
    return eligible


def missing_permission(card):
    lic = (card or {}).get("permission") or {}
    return [k for k in REQUIRED_PERMISSION if lic.get(k) in (None, "", [])]


def require_permission(data_dir, what="train on"):
    card, path = find_card(data_dir)
    if not is_field_card(card):
        return
    miss = missing_permission(card)
    if miss:
        raise SystemExit(f"[field] refusing to {what} FIELD data: {path} has no {', '.join('permission.' + m for m in miss)}. "
                         "Fill them in from the data owner's written permission (who owns the frames, what consent covers them, how long they may be kept). "
                         "Scoring with gym/field_eval.sh does not need them.")
