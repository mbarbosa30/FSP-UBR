"""The charge-then-stalest core of env.policy_target, on a synthetic graph.

Both the pack's golden file and the browser port use this decision order:
charge to 95% when already at a dock and low, head for a dock when the reserve
is inside the trip home, otherwise walk to the stalest fence nobody else has
claimed. Cue and key checks sit between those, as in policy_target. The full
gym is not imported. Numbers are the published assumptions (reserve 0.20,
battery 133 Wh, key-due share 2, max stale 900 s).
"""
import heapq
import json

RESERVE = 0.20
BATTERY_WH = 133.0
MAX_STALE_S = 900.0
KEY_DUE = 2.0

GRAPH = {
    "reserve": RESERVE,
    "battery_wh": BATTERY_WH,
    "max_stale_s": MAX_STALE_S,
    "key_due": KEY_DUE,
    "nodes": [
        {"id": 0, "charger": True},
        {"id": 1, "charger": False},
        {"id": 2, "charger": False},
        {"id": 3, "charger": False},
    ],
    "edges": [
        {"a": 0, "b": 1, "t": 10, "wh": 8},
        {"a": 1, "b": 2, "t": 10, "wh": 8},
        {"a": 2, "b": 3, "t": 12, "wh": 9},
        {"a": 1, "b": 3, "t": 8, "wh": 6},
    ],
    "segs": [
        {"id": 0, "seen_from": [1]},
        {"id": 1, "seen_from": [2]},
        {"id": 2, "seen_from": [3]},
    ],
    "keys": [
        {"id": 0, "seen_from": [2]},
    ],
}


def _neighbours(graph):
    nbr = {n["id"]: [] for n in graph["nodes"]}
    for e in graph["edges"]:
        nbr[e["a"]].append(e)
        nbr[e["b"]].append({"a": e["b"], "b": e["a"], "t": e["t"], "wh": e["wh"]})
    for k in nbr:
        nbr[k].sort(key=lambda e: e["b"])
    return nbr


def _dist_wh(graph):
    chargers = {n["id"] for n in graph["nodes"] if n["charger"]}
    nbr = _neighbours(graph)
    dist = {n["id"]: 0.0 if n["id"] in chargers else None for n in graph["nodes"]}
    heap = [(0.0, c) for c in sorted(chargers)]
    while heap:
        du, x = heapq.heappop(heap)
        if du > dist[x]:
            continue
        for e in nbr[x]:
            w = du + e["wh"]
            y = e["b"]
            if dist[y] is None or w < dist[y]:
                dist[y] = w
                heapq.heappush(heap, (w, y))
    return {str(k): v for k, v in dist.items()}


def path_next(graph, start, goals):
    """First step from start toward the cheapest goal. Already there stays."""
    goals = set(goals)
    if start in goals or not goals:
        return start
    nbr = _neighbours(graph)
    dist = {start: 0.0}
    prev = {}
    heap = [(0.0, start)]
    found = None
    while heap:
        du, x = heapq.heappop(heap)
        if du > dist.get(x, 1e18):
            continue
        if x in goals:
            found = x
            break
        for e in nbr[x]:
            w = du + e["t"]
            y = e["b"]
            if w < dist.get(y, 1e18):
                dist[y] = w
                prev[y] = x
                heapq.heappush(heap, (w, y))
    if found is None:
        return start
    x = found
    while prev.get(x, start) != start:
        x = prev[x]
    return x


def prepare(graph):
    out = dict(graph)
    out["dist_charger_wh"] = _dist_wh(graph)
    return out


def decide(graph, state):
    """One rover's next node. state fields match the golden file."""
    graph = graph if "dist_charger_wh" in graph else prepare(graph)
    i = int(state["rover"])
    pos = int(state["pos"])
    bat = float(state["bat_wh"])
    frac = bat / graph["battery_wh"]
    chargers = [n["id"] for n in graph["nodes"] if n["charger"]]
    returning = set(state.get("returning") or [])
    target = state.get("target")
    targets = {int(k): v for k, v in (state.get("targets") or {}).items()}
    if pos in chargers and (i in returning or frac < graph["reserve"] + 0.15) and frac < 0.95:
        returning.add(i)
        return _out(pos, "charging", returning, target)
    if frac >= 0.95 and i in returning:
        returning.discard(i)
    dist = graph["dist_charger_wh"][str(pos)]
    if (bat - dist) / graph["battery_wh"] < graph["reserve"] + 0.05 or i in returning:
        returning.add(i)
        return _out(path_next(graph, pos, chargers), "going to charge", returning, None)
    taken = {v for k, v in targets.items() if k != i and v}
    cues = list(state.get("cues") or [])
    if cues and not any(v in cues for v in taken if isinstance(v, int)):
        here = graph["nodes"]
        seg = min(cues, key=lambda g: _hop(graph, pos, _seen(graph, "segs", g)))
        goals = _seen(graph, "segs", seg)
        nxt = path_next(graph, pos, goals)
        if nxt != pos:
            return _out(nxt, "checking an alert", returning, seg)
    t = float(state["t"])
    key_seen = state.get("key_seen") or []
    due = []
    for key in graph.get("keys") or []:
        k = key["id"]
        stale = t - float(key_seen[k] if k < len(key_seen) else 0)
        if stale > graph["key_due"] * graph["max_stale_s"] and ("k%d" % k) not in taken:
            due.append((-stale, k))
    due.sort()
    if due and (target is None or isinstance(target, str) and target.startswith("k") or not cues):
        k = due[0][1]
        if pos not in _seen(graph, "keys", k):
            nxt = path_next(graph, pos, _seen(graph, "keys", k))
            if nxt != pos:
                return _out(nxt, "key spot", returning, "k%d" % k)
    last = state.get("last_seen") or []
    stale_order = []
    for seg in graph["segs"]:
        g = seg["id"]
        if g in taken or ("s%d" % g) in taken:
            continue
        stale_order.append((-(t - float(last[g] if g < len(last) else 0)), g))
    stale_order.sort()
    seg = target if isinstance(target, int) else None
    seen_here = seg is not None and pos in _seen(graph, "segs", seg)
    if seg is None or seen_here or seg in taken:
        seg = stale_order[0][1] if stale_order else 0
    goals = _seen(graph, "segs", seg)
    nxt = path_next(graph, pos, goals)
    if nxt == pos:
        return _out(pos, "watching", returning, None)
    return _out(nxt, "stalest fence", returning, seg)


def _seen(graph, kind, idx):
    for item in graph[kind]:
        if item["id"] == idx:
            return list(item["seen_from"])
    return []


def _hop(graph, pos, goals):
    step = path_next(graph, pos, goals)
    return 0 if step == pos else 1


def _out(nxt, why, returning, target):
    return {"next": int(nxt), "why": why, "returning": sorted(returning), "target": target}


def cases():
    """Fixed situations. The golden file is this list plus each decision."""
    return [
        {"name": "charge at the dock", "state": {"rover": 0, "pos": 0, "bat_wh": 40, "t": 0, "last_seen": [0, 0, 0], "key_seen": [0], "returning": [], "targets": {}, "cues": []}},
        {"name": "leave the dock once full", "state": {"rover": 0, "pos": 0, "bat_wh": 130, "t": 2000, "last_seen": [2000, 2000, 0], "key_seen": [2000], "returning": [0], "targets": {}, "cues": []}},
        {"name": "head home under the reserve", "state": {"rover": 0, "pos": 3, "bat_wh": 12, "t": 100, "last_seen": [0, 0, 0], "key_seen": [0], "returning": [], "targets": {}, "cues": []}},
        {"name": "walk to the stalest fence", "state": {"rover": 0, "pos": 1, "bat_wh": 100, "t": 1000, "last_seen": [1000, 1000, 0], "key_seen": [1000], "returning": [], "targets": {}, "cues": []}},
        {"name": "leave a fence another rover has claimed", "state": {"rover": 1, "pos": 1, "bat_wh": 100, "t": 1000, "last_seen": [1000, 1000, 0], "key_seen": [1000], "returning": [], "targets": {"0": 2}, "cues": []}},
        {"name": "a cue pulls the closest free step", "state": {"rover": 0, "pos": 1, "bat_wh": 100, "t": 100, "last_seen": [100, 100, 100], "key_seen": [100], "returning": [], "targets": {}, "cues": [2]}},
    ]


def golden(graph=None):
    graph = prepare(graph or GRAPH)
    rows = []
    for case in cases():
        rows.append({"name": case["name"], "state": case["state"], "decision": decide(graph, case["state"])})
    return graph, rows


def canonical(obj):
    return json.dumps(obj, sort_keys=True, separators=(",", ":")).encode()
