"""Freeze three repeated field laps and score the simulator's flat-ground timing on the DGX."""
import argparse
import collections
from types import SimpleNamespace
import gzip
import hashlib
import json
import math
import os
from pathlib import Path
import statistics
import sys
import tempfile
from zipfile import ZipFile


def digest(path):
    h = hashlib.sha256()
    with Path(path).open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile("w", dir=path.parent, delete=False) as f:
        json.dump(data, f, indent=2, allow_nan=False)
        f.write("\n")
    os.replace(f.name, path)


def member(archive, suffix):
    matches = [p for p in archive.namelist() if p.endswith("/" + suffix)
               and not any(s == "__MACOSX" or s.startswith(".") for s in Path(p).parts)]
    if len(matches) != 1:
        raise ValueError(f"expected exactly one {suffix} in archive")
    return matches[0]


def one(rows, key, value):
    found = [row for row in rows if row.get(key) == value]
    if len(found) != 1:
        raise ValueError(f"expected one {key}={value}, found {len(found)}")
    return found[0]


def number(value, name):
    if type(value) not in (int, float) or not math.isfinite(value):
        raise ValueError(f"invalid {name}")
    return value


def freeze(path, ids):
    if len(set(ids)) != 3 or len(ids) != 3:
        raise ValueError("select three distinct completed route orders")
    phases = collections.defaultdict(list)
    with ZipFile(path) as archive:
        with archive.open(member(archive, "logs/logs/runs.jsonl")) as f:
            orders = [row for line in f if line.strip() for row in [json.loads(line)] if row.get("command_id") in ids]
        with archive.open(member(archive, "journal/system-1530-1730.json.gz")) as packed, gzip.open(packed, "rt") as journal:
            for line in journal:
                message = json.loads(line).get("MESSAGE")
                if isinstance(message, str) and message.startswith("[command-result] {"):
                    row = json.loads(message.partition(" ")[2])
                    if row.get("mission_id") in ids:
                        phases[row["mission_id"]].append(row)
        with archive.open(member(archive, "sim-calibration/field_calibration.json")) as f:
            profile = json.load(f)
        cap = number(one(profile["params"], "key", "v_cap")["value"], "profile speed cap")

    turn_dps = number(one(profile["params"], "key", "motion.turn_dps")["value"], "turn rate")
    wait_s = number(one(profile["params"], "key", "motion.wait_s")["value"], "completion wait")
    laps, identities = [], []
    previous_end = None
    for order_id in ids:
        records = [r for r in orders if r["command_id"] == order_id]
        order = one(records, "event", "order")
        if order.get("kind") != "PATH" or order.get("accepted") is not True:
            raise ValueError("route was not accepted")
        start, end = (number(one(records, "state", state)["ts"], state) for state in ("executing", "done"))
        events = phases[order_id]
        dispatch = one(events, "phase", "path_start")
        finish = one(events, "phase", "path_end")
        if abs(start - dispatch["ts"]) > 1 or abs(end - finish["ts"]) > 1:
            raise ValueError("order and journal boundaries differ by more than one second")
        stops = sorted((r for r in events if r.get("phase") == "path_stop"), key=lambda r: r["index"])
        if dispatch["stops"] != 9 or [s["index"] for s in stops] != list(range(9)):
            raise ValueError("incomplete or duplicated nine-stop lap")
        times = [start] + [number(r["ts"], "arrival") for r in stops] + [end]
        if any(b <= a for a, b in zip(times, times[1:])) or (previous_end is not None and start < previous_end):
            raise ValueError("overlapping or unordered event times")
        previous_end = end
        identities.append([r["id"] for r in stops])
        legs = []
        previous_bearing = None
        for a, b in zip(stops, stops[1:]):
            if any(len(r["pose"]) != 2 for r in (a,b)):
                raise ValueError("expected two-dimensional checkpoint pose")
            bearing = math.degrees(math.atan2(b["pose"][1]-a["pose"][1], b["pose"][0]-a["pose"][0]))
            turn = None if previous_bearing is None else abs((bearing - previous_bearing + 180) % 360 - 180)
            previous_bearing = bearing
            legs.append({"chord_turn_deg": turn, "chord_m": math.dist(a["pose"], b["pose"]), "dwell_s": a["dwell_s"],
                         "observed_s": b["ts"] - a["ts"]})
        laps.append({"elapsed_s": end-start, "approach_s": times[1]-start, "tail_s": end-times[-2],
                     "planned_path_m": dispatch["path_m"], "legs": legs})
    if any(seq != identities[0] for seq in identities):
        raise ValueError("checkpoint identities or order changed across laps")
    result = {"schema": "fsp.lab-laps/1", "archive_sha256": digest(path), "archived_cap_mps": cap, "turn_dps": turn_dps, "wait_s": wait_s, "laps": laps}
    validate(result)
    return result


def validate(data):
    import re
    if data.get("schema") != "fsp.lab-laps/1" or not re.fullmatch(r"[a-f0-9]{64}", data.get("archive_sha256", "")):
        raise ValueError("expected frozen lab laps with an archive digest")
    if len(data["laps"]) != 3 or number(data["archived_cap_mps"], "speed cap") <= 0:
        raise ValueError("expected three laps and a positive speed cap")
    if number(data["turn_dps"], "turn rate") <= 0 or number(data["wait_s"], "wait") < 0:
        raise ValueError("invalid turn or wait assumption")
    for lap in data["laps"]:
        if len(lap["legs"]) != 8:
            raise ValueError("expected eight paired intervals per lap")
        for field in ("approach_s", "tail_s", "planned_path_m", "elapsed_s"):
            if number(lap[field], field) <= 0:
                raise ValueError(f"nonpositive {field}")
        for i, leg in enumerate(lap["legs"]):
            angle = leg["chord_turn_deg"]
            if (i == 0 and angle is not None) or (i > 0 and not 0 <= number(angle, "turn") <= 180):
                raise ValueError("invalid incoming chord angle")
            for key in ("chord_m", "dwell_s", "observed_s"):
                if number(leg[key], key) <= 0:
                    raise ValueError(f"nonpositive {key}")
        total = lap["approach_s"] + lap["tail_s"] + sum(leg["observed_s"] for leg in lap["legs"])
        if not math.isclose(total, lap["elapsed_s"], abs_tol=0.01):
            raise ValueError("intervals do not account for the lap")


def score(data):
    validate(data)
    if os.environ.get("FSP_FIELD_SIM"):
        raise ValueError("unset FSP_FIELD_SIM to score the versioned default and the frozen cap in isolation")
    sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "fsp_patrol"))
    import env
    import numpy as np

    # A straight, level lane for each stop-to-stop chord. Its endpoints preserve the
    # logged distance exactly. Only the simulator's edge travel cost is exercised.
    scenarios = {}
    for name, cap in [("default_paving", None), ("archived_cap_paving", data["archived_cap_mps"]),
                      ("archived_cap_turn_wait", data["archived_cap_mps"])]:
        laps, errors = [], []
        for lap in data["laps"]:
            rows = []
            for leg in lap["legs"]:
                if name == "archived_cap_turn_wait" and leg["chord_turn_deg"] is None:
                    continue
                distance = leg["chord_m"]
                cells = max(1, round(distance / 0.1))
                site = object.__new__(env.Site)
                site.cfg = {**env.CFG, "cell_m": distance / cells, "v_cap": cap}
                site.surf = np.full((1, cells+1), env.SURF.index("paving"))
                line = [(0, i) for i in range(cells + 1)]
                travel = site._edge_cost(line, line[0])["t"]
                predicted = travel + leg["dwell_s"]
                turn_wait = 0.0
                if name == "archived_cap_turn_wait":
                    # Rotation relative to the incoming chord. The original frame and route never leave the archive.
                    rover = object.__new__(env.Patrol)
                    rover.c = {"motion": {"turn_dps": data["turn_dps"], "wait_s": data["wait_s"]}}
                    rover.s = SimpleNamespace(nodes=np.array([[0, 0], [1, 0]]))
                    rover.heading = [leg["chord_turn_deg"]]
                    rover.stats = {"turn_s": 0.0}
                    rover.au = False
                    turn_wait = rover._turns(0, 0, 1)
                    predicted += turn_wait
                err = predicted - leg["observed_s"]
                speed = env.CFG["surfaces"]["paving"][0]
                analytic = distance / (min(speed, cap) if cap is not None else speed)
                rows.append({**leg, "raster_minus_analytic_s": travel-analytic, "turn_wait_s": turn_wait, "sim_s": predicted, "sim_minus_field_s": err})
                errors.append(err)
            laps.append({"elapsed_field_s": lap["elapsed_s"], "scored_field_s": sum(r["observed_s"] for r in rows),
                         "scored_sim_s": sum(r["sim_s"] for r in rows), "intervals": rows})
        scenarios[name] = {"cap_mps": cap, "laps": laps, "mean_error_s": statistics.mean(errors),
                           "mean_absolute_error_s": statistics.mean(map(abs, errors)),
                           "faster_intervals": sum(x < 0 for x in errors), "interval_count": len(errors)}
    frozen = json.dumps(data, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()
    return {"schema": "fsp.lab-lap-timing/1", "inputs_sha256": hashlib.sha256(frozen).hexdigest(),
            "benchmark_sha256": digest(__file__), "archive_sha256": data["archive_sha256"],
            "simulator_sha256": digest(env.__file__), "surface": "assumed flat paving",
            "paving_speed_mps": env.CFG["surfaces"]["paving"][0], "nominal_cell_m": 0.1,
            "scope": "flat chord travel and scheduled dwell; optional body turn and waiting on interior intervals. Approach, tail, target-facing rotations and acceleration are outside scope",
            "evidence_use": "retrospective development benchmark", "scenarios": scenarios}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--archive", type=Path)
    source.add_argument("--inputs", type=Path)
    parser.add_argument("--orders", nargs=3)
    parser.add_argument("--freeze-to", type=Path)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    if args.archive and not args.orders:
        parser.error("--archive requires three --orders in chronological order")
    if args.inputs and (args.orders or args.freeze_to):
        parser.error("--orders and --freeze-to apply only when reading an archive")
    data = freeze(args.archive, args.orders) if args.archive else json.loads(args.inputs.read_text())
    result = score(data)
    if args.freeze_to:
        write(args.freeze_to, data)
    write(args.out, result)
    print(f"Scored three laps and 24 matched intervals. Private timing report: {args.out}")


if __name__ == "__main__":
    main()
