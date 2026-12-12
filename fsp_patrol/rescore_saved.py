"""Score saved v21 results with the hearing tripwire and the physical eyes floor.

Controls rows store eyes times and a world hash, not robot tracks. A row is
rescored only when rebuilding that hash reproduces the saved eyes, which checks
that the recovered posts, event segments and robot positions are the ones from
the run. Patrol telemetry is rescored from robot position and bearing. Two bearings
must cross within 30 m, or one bearing must carry a loudness band of 12, 30
or 60 m. The logged range is the true distance and is never a measurement.
"""
import argparse
import json
import math
import os
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

os.environ.setdefault("FSP_SHIFT_VERSION", "21")

try:
    from . import env as E
    from . import fusion
    from .site_runtime import in_view
    from .shift_world import configure, build
    from . import shift_eval as SE
except ImportError:
    import env as E
    import fusion
    from site_runtime import in_view
    from shift_world import configure, build
    import shift_eval as SE


LOCATE_M = E.LOCATE_M
LOUD_BAND_M = {"quiet": 12.0, "normal": 30.0, "loud": 60.0}
ARMS = ("hand", "scheduler", "silent", "always_page", "idle", "see", "no_audio", "one", "invalid_fix")


def _angdiff(a, b):
    return abs((a - b + 180) % 360 - 180)


def _segs_m(site_map):
    cell = float(site_map["cell_m"])
    return [(float(x) * cell, float(y) * cell) for x, y in site_map["segs"]]


def _ray(doa_deg):
    rad = math.radians(float(doa_deg))
    return math.sin(rad), math.cos(rad)


def band_fix(robot_xy, doa_deg, loud):
    """One bearing and a coarse loudness band. The true distance is not an input."""
    reach = LOUD_BAND_M.get(loud)
    if reach is None:
        return None
    dx, dy = _ray(doa_deg)
    return (robot_xy[0] + reach * dx, robot_xy[1] + reach * dy)


def cross_fix(bearings):
    """Position from two or more bearings. One bearing has no range and returns nothing."""
    if len(bearings) < 2:
        return None
    best = None
    for i in range(len(bearings)):
        for j in range(i + 1, len(bearings)):
            if fusion.crossing_deg(bearings[i][1], bearings[j][1]) < 15.0:
                continue
            ax, ay = bearings[i][0]
            bx, by = bearings[j][0]
            adx, ady = _ray(bearings[i][1])
            bdx, bdy = _ray(bearings[j][1])
            det = adx * bdy - ady * bdx
            if abs(det) < 1e-9:
                continue
            t = ((bx - ax) * bdy - (by - ay) * bdx) / det
            s = ((bx - ax) * ady - (by - ay) * adx) / det
            if t < 0 or s < 0:
                continue
            point = (ax + t * adx, ay + t * ady)
            spread = math.hypot(point[0] - ax, point[1] - ay) + math.hypot(point[0] - bx, point[1] - by)
            if best is None or spread < best[0]:
                best = (spread, point)
    return None if best is None else best[1]


def tripwire(events, site_maps, locate_m=LOCATE_M):
    """Located alerts and later eyes, from one telemetry stream.

    A cue without a logged robot position is counted as missing, not as a miss.
    """
    if not isinstance(site_maps, dict) or not site_maps:
        raise ValueError("telemetry header has no site map")
    maps = {int(k): _segs_m(v) for k, v in site_maps.items() if isinstance(v, dict) and v.get("segs")}
    if not maps:
        raise ValueError("site map has no fence segments")
    by_site = defaultdict(list)
    for event in events:
        if "site" in event:
            by_site[int(event["site"])].append(event)
    arrivals = located = eyes = missing = 0
    locate_s, eyes_s, errors = [], [], []
    for site, rows in by_site.items():
        if site not in maps:
            missing += sum(1 for e in rows if e.get("ev") == "intruder_arrive")
            continue
        segs = maps[site]
        rows.sort(key=lambda e: float(e.get("t") or 0))
        pose = {}
        pending = []
        for event in rows:
            if event.get("x_m") is not None and event.get("y_m") is not None and event.get("r") is not None:
                pose[int(event["r"])] = (float(event["x_m"]), float(event["y_m"]), float(event["t"]))
            kind = event.get("ev")
            if kind == "intruder_arrive" and event.get("seg") is not None:
                pending.append(event)
                arrivals += 1
            elif kind == "cue" and event.get("doa_deg") is not None:
                robot = pose.get(int(event["r"])) if event.get("r") is not None else None
                if robot is None or not pending:
                    missing += 1
                    continue
                # seg on the cue names which intruder the ear was sampling. It is not a range.
                match = next((a for a in pending if int(a["seg"]) == int(event.get("seg", -1))
                              and float(event["t"]) >= float(a["t"])), None)
                if match is None:
                    missing += 1
                    continue
                match.setdefault("_bearings", []).append((robot[:2], float(event["doa_deg"]), event.get("band"), float(event["t"])))
                true = segs[int(match["seg"])]
                fix = cross_fix([(xy, deg) for xy, deg, _, _ in match["_bearings"]])
                if fix is None and len(match["_bearings"]) == 1 and match["_bearings"][0][2] in LOUD_BAND_M:
                    fix = band_fix(*match["_bearings"][0][:3])
                if fix is None:
                    continue
                err = math.hypot(fix[0] - true[0], fix[1] - true[1])
                errors.append(err)
                if err <= locate_m and match.get("_located") is None:
                    match["_located"] = float(event["t"])
                    located += 1
                    locate_s.append(float(event["t"]) - float(match["t"]))
            elif kind == "eyes" and event.get("seg") is not None:
                earlier = [a for a in pending if int(a.get("seg", -1)) == int(event["seg"])
                           and float(a["t"]) <= float(event["t"])]
                if not earlier:
                    continue
                arrival = earlier[-1]
                if arrival.get("_eyes") is None:
                    arrival["_eyes"] = float(event["t"])
                    eyes += 1
                    eyes_s.append(float(event["t"]) - float(arrival["t"]))
    def med(xs):
        if not xs:
            return None
        ys = sorted(xs)
        return ys[len(ys) // 2]
    same_step = eyes_before = sound_before = 0
    for rows in by_site.values():
        for arrival in rows:
            if arrival.get("ev") != "intruder_arrive":
                continue
            heard, seen = arrival.get("_located"), arrival.get("_eyes")
            if heard is None or seen is None:
                continue
            if abs(heard - seen) < 1e-3:
                same_step += 1
            elif seen < heard:
                eyes_before += 1
            else:
                sound_before += 1
    return {"arrivals": arrivals, "located_alerts": located, "located_share": (located / arrivals) if arrivals else None,
            "time_to_located_median_s": med(locate_s), "eyes": eyes, "time_to_eyes_median_s": med(eyes_s),
            "fix_error_median_m": med(errors), "missing_position": missing, "locate_m": locate_m,
            "located_and_eyes_same_step": same_step, "eyes_before_located": eyes_before,
            "located_before_eyes": sound_before}


def _close(a, b):
    if a is None or b is None:
        return a is None and b is None
    return abs(float(a) - float(b)) < 1e-4


def _aimed_segment(env, fix):
    if fix is None:
        return None
    distances = __import__("numpy").linalg.norm(env.s.segs - fix, axis=1) * env.c["cell_m"]
    if float(distances.min()) > env.c["sensors"]["camera"]["range"]:
        return None
    return int(distances.argmin())


def _miss_reason(env, case, eye, aims, looks, heard):
    """Why a physically possible event still missed the 30 s eye gate."""
    t0, seg = float(case["t0"]), int(case["seg"])
    window = t0 + 30.0

    def covers(node):
        return node is not None and bool(env.s.cover["camera"][int(node), seg])

    on_target = [a for a in aims if covers(a.get("node"))]
    in_window = [a for a in on_target if t0 <= a["t"] <= window]
    looks_on = [L for L in looks if t0 <= L["t"] <= window and covers(L.get("node"))]
    other = [a for a in aims if t0 <= a["t"] <= window and not covers(a.get("node"))]

    def cone_contains(look):
        fix = look.get("fix")
        if fix is None:
            return False
        fov = 360.0 if look.get("wide") else env._fov()
        return in_view(env.s.nodes[int(look["node"])], fix, env.s.segs[seg], fov)

    if any(cone_contains(L) for L in looks_on):
        # The exposed frame contains the true point. The aim does not have to name that segment.
        return "view_contains"
    if looks_on:
        return "cone_missed"
    if on_target and min(a["t"] + 3.0 for a in on_target) > window:
        return "late_slew"
    if other:
        return "wrong_segment"
    return "cue_ignored" if heard else "no_cue"


def _ears_at(env, case):
    best = 0
    for (t0, seg), n in (env.stats.get("ear_cover") or {}).items():
        if int(seg) == int(case["seg"]) and abs(float(t0) - float(case["t0"])) < 1e-3:
            best = max(best, int(n))
    return best


def _aim_delta_deg(origin, aim, point):
    a = math.atan2(aim[1] - origin[1], aim[0] - origin[0])
    b = math.atan2(point[1] - origin[1], point[0] - origin[0])
    return abs(math.degrees(math.remainder(b - a, math.tau)))


def _replay(row, arm):
    env = build(int(row["seed"]), row["family"], int(row["minutes"]), row["profile"], arm, True, int(row["fleet"]))
    if env.world_sha != row["world"]:
        return {"ok": False, "reason": "world_hash"}
    rt = env.site_runtime
    rt.legacy_aim = True
    aims, looks, eye_source = [], [], []
    orig_decide = rt.decide

    def decide(frame, p, n, fix, delay, evidence=None, radar_return=False):
        routine = bool(getattr(rt, "routine", False))
        post = rt.camera(fix) if fix is not None else None
        before = rt.actions.get("slew", 0)
        out = orig_decide(frame, p, n, fix, delay, evidence, radar_return)
        if rt.actions.get("slew", 0) > before:
            if routine:
                cause = "routine"
            elif radar_return:
                cause = "radar"
            elif evidence is not None:
                cause = "visual"
            elif n:
                cause = "bearing"
            else:
                cause = "no_measurement"
            aims.append({"t": float(env.t), "node": None if post is None else int(post["node"]),
                         "seg": _aimed_segment(env, fix), "cause": cause, "bearings": int(n)})
        return out

    orig_look = rt.finish_look

    def finish_look(node, fix, ticket, wide=False):
        out = orig_look(node, fix, ticket, wide)
        looks.append({"t": float(env.t), "node": int(node), "wide": bool(wide),
                      "fix": None if fix is None else (float(fix[0]), float(fix[1]))})
        return out

    orig_observed = rt.observed

    def observed(it, robot=None, ticket=None):
        eye_source.append({"seg": it.get("seg"), "source": "mobile" if robot is not None else "fixed",
                           "t": float(env.t)})
        return orig_observed(it, robot=robot, ticket=ticket)

    rt.decide = decide
    rt.finish_look = finish_look
    rt.observed = observed
    env.response_policy = SE.control(arm)
    E.run(env, E.shielded(E.policy_loop))
    rt.finish()
    missing = len(env.world["cases"]) - len(env.stats["scored_eyes"])
    if missing < 0:
        return {"ok": False, "reason": "extra_eyes"}
    eyes = list(env.stats["scored_eyes"]) + [None] * missing
    floors = list(env.stats.get("eyes_floor") or []) + [None] * missing
    if len(eyes) != len(row["eyes"]) or any(not _close(a, b) for a, b in zip(eyes, row["eyes"])):
        return {"ok": False, "reason": "eyes_mismatch"}
    reasons = []
    hits_from = {"mobile": 0, "fixed": 0}
    slew_causes = defaultdict(int)
    cone_deg = []
    cone_bearings = defaultdict(int)
    no_cue_ears = defaultdict(int)
    for case, eye, floor in zip(env.world["cases"], row["eyes"], floors):
        if floor is None or floor > 30:
            continue
        timely = eye is not None and eye <= 30
        if timely:
            source = next((e["source"] for e in eye_source if e.get("seg") == case["seg"]
                           and abs(e["t"] - (case["t0"] + eye)) < 1.0), "unknown")
            hits_from[source] = hits_from.get(source, 0) + 1
            continue
        heard = any(abs(t0 - case["t0"]) < 1e-3 and int(seg) == int(case["seg"]) and t <= case["t0"] + 30
                    for t0, seg, t in env.stats.get("heard_cases") or [])
        reason = _miss_reason(env, case, eye, aims, looks, heard)
        t0, seg = float(case["t0"]), int(case["seg"])
        window = t0 + 30.0
        if reason == "no_cue":
            n_ears = _ears_at(env, case)
            no_cue_ears["0" if n_ears <= 0 else "1" if n_ears == 1 else "2plus"] += 1
            reason = "out_of_range" if n_ears <= 0 else "ear_missed"
        elif reason == "wrong_segment":
            causes = [a.get("cause") or "unknown" for a in aims
                      if t0 <= a["t"] <= window and not (a.get("node") is not None and bool(env.s.cover["camera"][int(a["node"]), seg]))]
            if causes:
                slew_causes[causes[0] if len(set(causes)) == 1 else "mixed"] += 1
        elif reason == "cone_missed":
            deltas = [_aim_delta_deg(env.s.nodes[int(L["node"])], L["fix"], env.s.segs[seg])
                      for L in looks if t0 <= L["t"] <= window and L.get("fix") is not None
                      and L.get("node") is not None and bool(env.s.cover["camera"][int(L["node"]), seg])]
            if deltas:
                cone_deg.append(min(deltas))
            matched = [a for a in aims if t0 <= a["t"] <= window and a.get("node") is not None
                       and bool(env.s.cover["camera"][int(a["node"]), seg])]
            if matched:
                cone_bearings[str(int(matched[0].get("bearings") or 0))] += 1
        reasons.append(reason)
    samples = int(env.stats.get("overlap_samples") or 0)
    acc = env.stats.get("overlap_ge2") or {}
    overlap = {name: (float(acc.get(name, 0.0)) / samples) if samples else None for name in ("quiet", "normal", "loud")}
    overlap["samples"] = samples
    return {"ok": True, "eyes": row["eyes"], "pages": row["pages"], "floors": floors,
            "family": row["family"], "reasons": reasons, "hits_from": hits_from,
            "slew_causes": dict(slew_causes), "cone_deg": cone_deg,
            "cone_bearings": dict(cone_bearings), "no_cue_ears": dict(no_cue_ears), "overlap": overlap}


def _init():
    for flag in ("FSP_SLEW", "FSP_BODY", "FSP_WORLDS", "FSP_TWO_SENSOR", "FSP_SPEED", "FSP_SITE", "FSP_FIELD_SIM"):
        os.environ.pop(flag, None)
    os.environ["FSP_SHIFT_VERSION"] = "21"
    configure()


def _job(payload):
    arm, row = payload
    try:
        return arm, _replay(row, arm)
    except Exception as exc:
        return arm, {"ok": False, "reason": type(exc).__name__}


def _tally(items):
    events = possible = hits = reviews = mismatch = unscored = early = 0
    lags = []
    reasons = defaultdict(int)
    hits_from = defaultdict(int)
    slew_causes = defaultdict(int)
    cone_bearings = defaultdict(int)
    no_cue_ears = defaultdict(int)
    cone_deg = []
    overlap_acc = defaultdict(float)
    overlap_n = 0
    by_family = defaultdict(lambda: {"events": 0, "possible": 0, "eyes30": 0})
    for item in items:
        if not item["ok"]:
            mismatch += 1
            continue
        for name, count in (item.get("slew_causes") or {}).items():
            slew_causes[name] += count
        for name, count in (item.get("cone_bearings") or {}).items():
            cone_bearings[name] += count
        for name, count in (item.get("no_cue_ears") or {}).items():
            no_cue_ears[name] += count
        cone_deg.extend(item.get("cone_deg") or [])
        ov = item.get("overlap") or {}
        if ov.get("samples"):
            overlap_n += 1
            for name in ("quiet", "normal", "loud"):
                if ov.get(name) is not None:
                    overlap_acc[name] += float(ov[name])
        got = item.get("reasons") or []
        if isinstance(got, dict):
            for name, count in got.items():
                reasons[name] += count
        else:
            for name in got:
                reasons[name] += 1
        for name, count in (item.get("hits_from") or {}).items():
            hits_from[name] += count
        for eye, page, floor, family in zip(item["eyes"], item["pages"], item["floors"],
                                            [item["family"]] * len(item["eyes"])):
            events += 1
            by_family[family]["events"] += 1
            seen = eye is not None and eye <= 30
            if seen:
                by_family[family]["eyes30"] += 1
            if floor is None:
                unscored += 1
                continue
            if eye is not None:
                lags.append(float(eye) - float(floor))
                early += int(eye + 1e-6 < floor)
            if floor <= 30:
                possible += 1
                by_family[family]["possible"] += 1
                hits += int(seen)
                reviews += int(seen and page is not None and eye <= page <= 60)
    return {"events": events, "possible_30": possible, "unscored_no_camera_node": unscored,
            "eyes30_all": (sum(v["eyes30"] for v in by_family.values()) / events) if events else None,
            "eyes30_possible": (hits / possible) if possible else None,
            "review_possible": (reviews / possible) if possible else None,
            "eyes_lag_s": (sum(lags) / len(lags)) if lags else None,
            "eyes_before_floor": early,
            "rejected_rows": mismatch,
            "view_credited": (view := reasons.pop("view_contains", 0)),
            "scorer_hits": hits + view,
            "missed_possible": dict(reasons),
            "no_cue_ears": dict(no_cue_ears),
            "wrong_slew_cause": dict(slew_causes),
            "cone_miss_deg_median": (sorted(cone_deg)[len(cone_deg) // 2] if cone_deg else None),
            "cone_bearings": dict(cone_bearings),
            "fence_overlap_ge2": {name: overlap_acc[name] / overlap_n for name in overlap_acc} if overlap_n else {},
            "timely_eyes_from": dict(hits_from),
            "by_family": {k: dict(v) for k, v in sorted(by_family.items())}}


def controls(directory, workers=4):
    """Replay saved control arms. Reject a row whose world or eyes do not match."""
    _init()
    jobs = []
    for arm in ARMS:
        path = Path(directory) / (arm + ".json")
        if not path.is_file():
            continue
        for row in json.loads(path.read_text()):
            jobs.append((arm, row))
    if not jobs:
        raise ValueError("no saved control arms")
    grouped = defaultdict(list)
    if workers == 1:
        for arm, row in jobs:
            grouped[arm].append(_replay(row, arm))
    else:
        with ProcessPoolExecutor(workers, initializer=_init) as pool:
            for arm, result in pool.map(_job, jobs, chunksize=8):
                grouped[arm].append(result)
    return {arm: _tally(rows) for arm, rows in grouped.items()}


def telemetry_file(path):
    lines = Path(path).read_text().splitlines()
    if not lines:
        raise ValueError("empty telemetry")
    head = json.loads(lines[0])
    if head.get("schema") != "fsp.patrol-telemetry/0.2" or "site_maps" not in head:
        raise ValueError("not a patrol telemetry header with a site map")
    events = [json.loads(line) for line in lines[1:]]
    result = tripwire(events, head["site_maps"])
    result["strategy"] = head.get("strategy")
    result["sites"] = head.get("sites")
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--controls", type=Path)
    parser.add_argument("--telemetry", type=Path, action="append", default=[])
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--workers", type=int, default=4)
    args = parser.parse_args()
    report = {"label": "SIM", "scope": "development", "release": False,
              "benchmark": "site-v21-rescore", "locate_m": LOCATE_M}
    if args.controls:
        report["controls"] = {"method": "world hash must match and replayed eyes must match the saved row",
                              "robot_tracks_logged": False, "arms": controls(args.controls, args.workers)}
    if args.telemetry:
        report["telemetry"] = {"method": "two bearings must cross within 30 m, or one bearing plus a logged loudness band of 12, 30 or 60 m. The logged range is not used.",
                               "streams": [telemetry_file(path) for path in args.telemetry]}
    if "controls" not in report and "telemetry" not in report:
        parser.error("provide saved controls or telemetry")
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(report, indent=2, sort_keys=True) + "\n")
    print(args.out)


if __name__ == "__main__":
    main()
