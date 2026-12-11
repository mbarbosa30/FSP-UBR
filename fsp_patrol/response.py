"""The site brain's menu. Look, cue a sensor, or tell a person.

Costs and latencies are assumptions. Nothing on this menu closes with a target.
"""
import math

# latency seconds, cost in operator-attention units. Dispatch latency is the travel time.
# dwell_s and ack_s are ASSUMED. A slewed camera stays on that aim. A page holds the operator.
MENU = {
    "listen": {"latency_s": 0.0, "cost": 0.0},
    "slew": {"latency_s": 3.0, "cost": 1.0, "dwell_s": 20.0},
    "radar": {"latency_s": 5.0, "cost": 0.5},
    "dispatch": {"latency_s": None, "cost": 1.0},
    "alert": {"latency_s": 10.0, "cost": 1.0, "ack_s": 30.0},
    "escalate": {"latency_s": 10.0, "cost": 5.0, "ack_s": 30.0},
}


def camera_for(posts, fix_xy, node_xy, range_m):
    """The unslewed camera post closest to the fix, inside its range. None when the fix is not in front of one."""
    best, dist = None, None
    for post in posts:
        if post.get("kind") != "camera" or post.get("slewed") is not None:
            continue
        xy = node_xy[post["node"]]
        d = math.dist(xy, fix_xy)
        if d <= float(range_m) and (dist is None or d < dist):
            best, dist = post, d
    return best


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
