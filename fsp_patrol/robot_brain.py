"""What one robot does with its own body.

It moves, senses, stays inside its own safety limit, and can refuse a task.
When the link is gone it keeps listening, holds the last safe task, and stores
what it heard until it can report. Engaging or intercepting is always refused.
"""


def cut_off(has_task):
    """Listen if idle. Hold the last safe task if one was already accepted."""
    return "hold" if has_task else "listen"


def refuse(task, battery_share, reserve=0.2):
    """True when this body must not take the task."""
    if task in ("engage", "intercept"):
        return True
    if task == "dispatch" and battery_share is not None and float(battery_share) < float(reserve):
        return True
    return False
