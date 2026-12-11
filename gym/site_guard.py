"""The training twin is explicit. Sines is never it.

An unset site is only ~/fsp-private/site-twin, the private training twin.
No search through other twin folders: a Sines folder that happens to match
would enter the loss.
"""
import os

TRAINING_TWIN = "site-twin"


def is_sines(path):
    return "sines" in os.path.basename(os.path.normpath(path or "")).lower()


def resolve_training_site(explicit, home):
    """Absolute training twin, or '' when this run has no twin. Raises SystemExit on Sines."""
    if explicit:
        path = os.path.abspath(os.path.expanduser(explicit))
        if is_sines(path):
            raise SystemExit("[site] refusing to train on Sines. It is the held-out site.")
        return path
    only = os.path.join(os.path.expanduser(home), "fsp-private", TRAINING_TWIN)
    plan = os.path.join(only, "patrol", "out", "c1_plan.json")
    if os.path.isdir(only) and os.path.isfile(os.path.join(only, "config.json")) and os.path.isfile(plan):
        return only
    return ""
