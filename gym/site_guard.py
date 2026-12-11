"""The training twin is explicit. Sines is never it.

An unset site is only ~/fsp-private/site-twin, the private training twin.
No search through other twin folders: a Sines folder that happens to match
would enter the loss. The folder name is not the only check: a renamed copy
whose config name still says Sines is refused too. The message does not
repeat that name.
"""
import hashlib
import json
import os

TRAINING_TWIN = "site-twin"
_NAME_KEYS = ("name", "id", "site", "slug", "title")


def _config_label(path):
    cfg_path = os.path.join(path, "config.json")
    if not os.path.isfile(cfg_path):
        return ""
    try:
        with open(cfg_path, encoding="utf-8") as handle:
            doc = json.load(handle)
    except (OSError, ValueError):
        return ""
    if not isinstance(doc, dict):
        return ""
    bits = []
    for key in _NAME_KEYS:
        val = doc.get(key)
        if isinstance(val, str):
            bits.append(val)
    return " ".join(bits)


def identity(path):
    """Hash of the config name and the plan files. Empty when there is no config.

    The hash is how a renamed copy of the held-out site is still recognised.
    The bytes are not returned.
    """
    path = os.path.realpath(os.path.expanduser(path or ""))
    if not os.path.isdir(path) or not os.path.isfile(os.path.join(path, "config.json")):
        return ""
    digest = hashlib.sha256()
    digest.update(_config_label(path).encode())
    for rel in ("config.json", "patrol/out/c1_plan.json", "out/stage/buildings.json"):
        fp = os.path.join(path, rel)
        if not os.path.isfile(fp):
            continue
        digest.update(rel.encode())
        with open(fp, "rb") as handle:
            digest.update(handle.read())
    return digest.hexdigest()


def is_sines(path):
    path = os.path.realpath(os.path.expanduser(path or ""))
    base = os.path.basename(path).lower()
    if "sines" in base:
        return True
    if os.path.isdir(path) and "sines" in _config_label(path).lower():
        return True
    return False


def resolve_training_site(explicit, home):
    """Absolute training twin, or '' when this run has no twin. Raises SystemExit on Sines."""
    if explicit:
        path = os.path.realpath(os.path.expanduser(explicit))
        if is_sines(path):
            raise SystemExit("[site] refusing to train on Sines. It is the held-out site.")
        held = os.environ.get("FSP_HELDOUT_SITE") or os.path.join(os.path.expanduser(home), "fsp-private", "sines-heldout")
        held_id = identity(held)
        if held_id and identity(path) == held_id:
            raise SystemExit("[site] refusing to train on the held-out site.")
        return path
    only = os.path.join(os.path.expanduser(home), "fsp-private", TRAINING_TWIN)
    plan = os.path.join(only, "patrol", "out", "c1_plan.json")
    if os.path.isdir(only) and os.path.isfile(os.path.join(only, "config.json")) and os.path.isfile(plan):
        return only
    return ""
