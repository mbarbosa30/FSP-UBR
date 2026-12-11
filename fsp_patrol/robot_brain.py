"""What one robot does with its own body.

It moves, senses, stays inside its own safety limit, and can refuse a task.
When the link is gone it keeps listening, holds the last safe task, and stores
what it heard until it can report. Engaging or intercepting is always refused.
"""


def cut_off(has_task):
    """Listen if idle. Hold the last safe task if one was already accepted."""
    return "hold" if has_task else "listen"


def roster(start_nodes, n, chargers, n_nodes):
    """Nodes for n rovers. Extra rovers take a free charger, then any free node. Two listeners and a third rover used to crash."""
    nodes = []
    for x in list(start_nodes or []):
        ix = int(x)
        if 0 <= ix < int(n_nodes) and ix not in nodes:
            nodes.append(ix)
        if len(nodes) == int(n):
            return nodes
    pool = [int(c) for c in chargers] + list(range(int(n_nodes)))
    for ix in pool:
        if 0 <= ix < int(n_nodes) and ix not in nodes:
            nodes.append(ix)
        if len(nodes) == int(n):
            return nodes
    raise ValueError("site has fewer nodes than rovers")


def refuse(task, battery_share, reserve=0.2):
    """True when this body must not take the task."""
    if task in ("engage", "intercept"):
        return True
    if task == "dispatch" and battery_share is not None and float(battery_share) < float(reserve):
        return True
    return False
