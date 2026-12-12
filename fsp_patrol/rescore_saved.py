"""Score saved v21 results with the hearing tripwire and the physical eyes floor.

Controls rows store eyes times and a world hash, not robot tracks. A row is
rescored only when rebuilding that hash reproduces the saved eyes, which checks
that the recovered posts, event segments and robot positions are the ones from
the run. Patrol telemetry is rescored only where a cue has a robot position and
a bearing. Missing positions stay missing.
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
    from .shift_world import configure, build
    from . import shift_eval as SE
except ImportError:
    import env as E
    from shift_world import configure, build
    import shift_eval as SE


LOCATE_M = E.LOCATE_M
ARMS = ("hand", "scheduler", "silent", "always_page", "idle", "see", "no_audio", "one", "invalid_fix")


def _angdiff(a, b):
    return abs((a - b + 180) % 360 - 180)


def _segs_m(site_map):
    cell = float(site_map["cell_m"])
    return [(float(x) * cell, float(y) * cell) for x, y in site_map["segs"]]


def guess_segment(segs, robot_xy, doa_deg, range_m):
    """The fence point a bearing would pick, using the same rule as the simulator."""
    rx, ry = robot_xy
    limit = float(range_m) * 1.2

    def bearing(i):
        sx, sy = segs[i]
        return math.degrees(math.atan2(sx - rx, sy - ry))

    near = [i for i, (sx, sy) in enumerate(segs) if math.hypot(sx - rx, sy - ry) <= limit]
    pool = near or range(len(segs))
    return min(pool, key=lambda i: _angdiff(bearing(i), doa_deg))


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
            elif kind == "cue" and event.get("doa_deg") is not None and event.get("range_m") is not None:
                robot = pose.get(int(event["r"])) if event.get("r") is not None else None
                match = next((a for a in pending if int(a["seg"]) == int(event.get("seg", -1))
                              and float(event["t"]) >= float(a["t"])), None)
                if match is None or robot is None:
                    missing += 1
                    continue
                guess = guess_segment(segs, robot[:2], float(event["doa_deg"]), float(event["range_m"]))
                true = int(match["seg"])
                err = math.hypot(segs[guess][0] - segs[true][0], segs[guess][1] - segs[true][1])
                errors.append(err)
                if err <= locate_m:
                    located += 1
                    locate_s.append(float(event["t"]) - float(match["t"]))
                    pending.remove(match)
            elif kind == "eyes" and event.get("seg") is not None:
                match = next((a for a in pending if int(a["seg"]) == int(event["seg"])
                              and float(event["t"]) >= float(a["t"])), None)
                # Eyes are the later score, including arrivals already located.
                earlier = [a for a in by_site[site] if a.get("ev") == "intruder_arrive"
                           and int(a.get("seg", -1)) == int(event["seg"]) and float(a["t"]) <= float(event["t"])]
                if earlier:
                    eyes += 1
                    eyes_s.append(float(event["t"]) - float(earlier[-1]["t"]))
    def med(xs):
        if not xs:
            return None
        ys = sorted(xs)
        return ys[len(ys) // 2]
    return {"arrivals": arrivals, "located_alerts": located, "located_share": (located / arrivals) if arrivals else None,
            "time_to_located_median_s": med(locate_s), "eyes": eyes, "time_to_eyes_median_s": med(eyes_s),
            "fix_error_median_m": med(errors), "missing_position": missing, "locate_m": locate_m}


def _close(a, b):
    if a is None or b is None:
        return a is None and b is None
    return abs(float(a) - float(b)) < 1e-4


def _replay(row, arm):
    env = build(int(row["seed"]), row["family"], int(row["minutes"]), row["profile"], arm, True, int(row["fleet"]))
    if env.world_sha != row["world"]:
        return {"ok": False, "reason": "world_hash"}
    env.site_runtime.legacy_aim = True
    env.response_policy = SE.control(arm)
    st = E.run(env, E.shielded(E.policy_loop))[1]
    env.site_runtime.finish()
    missing = len(env.world["cases"]) - len(env.stats["scored_eyes"])
    if missing < 0:
        return {"ok": False, "reason": "extra_eyes"}
    eyes = list(env.stats["scored_eyes"]) + [None] * missing
    floors = list(env.stats.get("eyes_floor") or []) + [None] * missing
    if len(eyes) != len(row["eyes"]) or any(not _close(a, b) for a, b in zip(eyes, row["eyes"])):
        return {"ok": False, "reason": "eyes_mismatch"}
    return {"ok": True, "eyes": row["eyes"], "pages": row["pages"], "floors": floors, "family": row["family"]}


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
    by_family = defaultdict(lambda: {"events": 0, "possible": 0, "eyes30": 0})
    for item in items:
        if not item["ok"]:
            mismatch += 1
            continue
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
        report["telemetry"] = {"method": "logged robot position, bearing and fence map",
                               "streams": [telemetry_file(path) for path in args.telemetry]}
    if "controls" not in report and "telemetry" not in report:
        parser.error("provide saved controls or telemetry")
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(report, indent=2, sort_keys=True) + "\n")
    print(args.out)


if __name__ == "__main__":
    main()
