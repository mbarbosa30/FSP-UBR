"""The site brain's menu. Look, cue a sensor, or tell a person.

Costs and latencies are assumptions. Nothing on this menu closes with a target.
"""

# latency seconds, cost in operator-attention units. Dispatch latency is the travel time.
MENU = {
    "listen": {"latency_s": 0.0, "cost": 0.0},
    "slew": {"latency_s": 3.0, "cost": 0.0},
    "radar": {"latency_s": 5.0, "cost": 0.0},
    "dispatch": {"latency_s": None, "cost": 0.0},
    "alert": {"latency_s": 10.0, "cost": 1.0},
    "escalate": {"latency_s": 10.0, "cost": 5.0},
}


def choose(has_camera_post, has_radar, can_dispatch, eyes_on, bearings, battery_share=1.0):
    """The hand-written site rule. Cheapest useful act that this fleet can perform."""
    import robot_brain as RB
    if eyes_on or int(bearings) >= 3:
        return "escalate" if eyes_on and int(bearings) >= 3 else "alert"
    if has_camera_post:
        return "slew"
    if has_radar:
        return "radar"
    if can_dispatch and not RB.refuse("dispatch", battery_share):
        return "dispatch"
    if int(bearings) >= 2:
        return "alert"
    return "listen"
