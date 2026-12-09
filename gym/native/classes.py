"""The detector class map, in output order. ASSUMED from UBR's description (10 classes, this order); confirm against the
model's own metadata on the first real file. COCO category ids are index + 1."""
from __future__ import annotations

CLASSES = ["person", "person_lying", "backpack", "handbag", "suitcase", "dog", "car", "truck", "box", "object"]
CLASS_INDEX = {name: i for i, name in enumerate(CLASSES)}


def norm_name(name) -> str:
    return str(name).strip().lower().replace("-", "_").replace(" ", "_")


def class_from(value):
    """-> (index or None, name or None). Ints are read as 0-based indices into CLASSES (ASSUMED); strings by name."""
    if isinstance(value, bool):
        return None, None
    if isinstance(value, (int, float)) and float(value).is_integer():
        i = int(value)
        return (i, CLASSES[i]) if 0 <= i < len(CLASSES) else (None, None)
    if isinstance(value, str):
        n = norm_name(value)
        if n in CLASS_INDEX:
            return CLASS_INDEX[n], n
        if n.isdigit():
            return class_from(int(n))
    return None, None


def coco_categories():
    return [{"id": i + 1, "name": n, "supercategory": "ubr-detector-v5"} for i, n in enumerate(CLASSES)]
