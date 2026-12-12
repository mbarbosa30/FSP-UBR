"""One patrol from a finished checkpoint, the way that run deploys it.

The robots sample the next node with train.act (greedy stays off). The page receives the
track, the decision confidence, and the sensor counts. It does not receive the weights.
A confidential twin path is refused. Nothing is written into wide-v23-01/run.
"""
import argparse
import copy
import hashlib
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import env as E
import telemetry as TM

SCHEMA = "fsp.patrol-replay/0.1"
RUNS = {"v23-seed-0": "seed-0", "v23-seed-1": "seed-1", "v23-seed-2": "seed-2"}
SCORED_KIT = ["camera", "radar", "lidar", "mics"]
KITS = {
    "fielded": ["camera", "radar", "lidar", "mics"],
    "cam_radar": ["camera", "radar"],
    "cam_lidar": ["camera", "lidar"],
    "hearing_off": ["camera", "radar", "lidar"],
    "mic1": ["camera", "radar", "lidar", "mic1"],
}
LIGHTS = ("day", "dusk", "night")
CAMERAS = ("now", "hi", "lean", "low", "budget", "adaptive")
HEARING = ("now", "off", "mic1", "dsp", "array8", "array_adv")
BATTERIES = ("now", "200", "266")
SPEEDS = ("slow", "now", "fast")
PLATFORMS = ("rover", "ubr", "go2", "go2_long", "beast", "beast_ros2", "beast_x10", "g1")
SCENARIOS = (
    "none", "unseen_layout", "weather", "sensor_fault", "comms_loss", "distraction", "low_battery",
    "behind_wall", "far_hearing", "noisy_night", "mic_fault", "multi_source", "sentinel",
    "drone_watch", "comms_stress", "subghz", "fence_walker", "two_at_once", "noise_only",
)
LEAKS = ("This episode shares the known environment leaks: the true-segment fallback, the truth-gated radar return, "
         "decoy and fake cues clearing on the first camera look, fresh cues reading truth fields, and the runtime writing into the simulator's truth records.")


class PatrolError(Exception):
    pass


def resolve_checkpoint(run, root=None, explicit=None):
    if run not in RUNS:
        raise PatrolError("run not allowed")
    if explicit:
        path = os.path.abspath(explicit)
    else:
        if not root:
            raise PatrolError("checkpoint missing")
        path = os.path.abspath(os.path.join(root, RUNS[run], "policy.pt"))
        if os.path.commonpath([os.path.abspath(root), path]) != os.path.abspath(root):
            raise PatrolError("checkpoint path refused")
    if not os.path.isfile(path):
        raise PatrolError("checkpoint missing")
    return path


def load_policy(path, seed):
    """Eval mode, deployed sampler. The greedy choice is a different mode."""
    import torch
    from train import Net, act
    try:
        state = torch.load(path, map_location="cpu", weights_only=False)
    except TypeError:
        state = torch.load(path, map_location="cpu")
    if isinstance(state, dict) and isinstance(state.get("net"), dict):
        state = state["net"]
    net = Net()
    net.load_state_dict(state)
    net.eval()
    return act(net, greedy=False, seed=int(seed))


def _kit(name, hearing):
    if name not in KITS:
        raise PatrolError("kit not allowed")
    if hearing not in HEARING:
        raise PatrolError("hearing not allowed")
    kit = list(KITS[name])
    if hearing == "off":
        kit = [s for s in kit if s not in ("mics", "mic1")]
    elif hearing == "mic1" and "mics" in kit:
        kit = [("mic1" if s == "mics" else s) for s in kit]
    if "camera" not in kit:
        kit.insert(0, "camera")
    return kit


def _prepare(cfg, light, horizon, fleet, camera, battery, speed, platform):
    if light not in LIGHTS:
        raise PatrolError("light not allowed")
    if camera not in CAMERAS or battery not in BATTERIES or speed not in SPEEDS:
        raise PatrolError("body option not allowed")
    if platform not in PLATFORMS:
        raise PatrolError("platform not allowed")
    if fleet not in (2, 3, 4, 6, 10):
        raise PatrolError("fleet not allowed")
    if light == "night":
        cfg["dusk_from_s"] = 0.0
        cfg["night_from_s"] = 0.0
    elif light == "dusk":
        cfg["dusk_from_s"] = 0.0
        cfg["night_from_s"] = float(horizon)
    else:
        cfg["dusk_from_s"] = float(horizon) + 1.0
        cfg["night_from_s"] = float(horizon) + 1.0
    if battery == "200":
        cfg["battery_wh"] = 200.0
    elif battery == "266":
        cfg["battery_wh"] = 266.0
    if speed == "slow":
        cfg["v_cap"] = float(cfg["v_cap"]) * 0.8
    elif speed == "fast":
        cfg["v_cap"] = float(cfg["v_cap"]) * 1.25
    if camera != "now":
        cfg["camera_option"] = camera
    return cfg


def _apply_body(cfg, body):
    if not body:
        return cfg
    if body.get("surfaces"):
        cfg["surfaces"] = {k: tuple(v) for k, v in body["surfaces"].items()}
    if body.get("v_cap"):
        cfg["v_cap"] = float(body["v_cap"])
    for key in ("idle_w", "battery_wh", "charge_w"):
        if body.get(key):
            cfg[key] = float(body[key])
    relief = dict(cfg.get("relief") or {})
    for key in ("eye_m", "mass_kg", "max_grade"):
        if body.get(key):
            relief[key] = float(body[key])
    cfg["relief"] = relief
    if body.get("camera"):
        sensors = copy.deepcopy(cfg["sensors"])
        cam = dict(sensors["camera"])
        cam["p"] = tuple(body["camera"]["p"])
        cam["range"] = float(body["camera"]["range"])
        sensors["camera"] = cam
        cfg["sensors"] = sensors
    if body.get("view"):
        cfg["camera_view"] = dict(body["view"])
    return cfg


def _thin(rows, limit=240):
    if len(rows) <= limit:
        return rows
    return [rows[int(i * (len(rows) - 1) / (limit - 1))] for i in range(limit)]


def _pack(tel, env, summ):
    tracks, decisions = {}, []
    hits, cues, false_alerts = {}, 0, 0
    for event in tel:
        kind = event.get("ev")
        if kind == "move":
            tracks.setdefault(str(event["r"]), []).append([round(float(event["x_m"]), 1), round(float(event["y_m"]), 1), round(float(event["t"]), 1)])
        elif kind == "decide":
            decisions.append({"t": round(float(event["t"]), 1), "r": int(event["r"]), "a": int(event["a"]),
                              "p": event.get("p"), "H_bits": event.get("H_bits")})
        elif kind == "hit":
            sensor = event.get("sensor") or "other"
            hits[sensor] = hits.get(sensor, 0) + 1
            if sensor == "mics":
                cues += 1
        elif kind == "false_alert":
            false_alerts += 1
    keys = ("intruders", "detected", "detect_rate", "ttd_median_s", "wh", "stranded", "stuck", "km")
    return {
        "tracks": {r: _thin(v) for r, v in tracks.items()},
        "decisions": _thin(decisions, 80),
        "hits": hits,
        "ear_cues": cues,
        "false_alerts": false_alerts,
        "energy_wh": summ.get("wh"),
        "summary": {k: summ.get(k) for k in keys},
        "map": TM.site_map(env.s),
    }


def _episode(site, fleet, kit, horizon, scenario, policy):
    tel = []
    if scenario == "none":
        env = E.Patrol(E.Site(int(site), layout="v2"), fleet, seed=int(site), sensors=kit, telemetry=tel, horizon_s=horizon)
    else:
        import scenarios
        env = scenarios.build(scenario, int(site), fleet, kit, telemetry=tel)
        env.c["horizon_s"] = float(horizon)
    _reward, summ = E.run(env, policy)
    return _pack(tel, env, summ)


def run_request(req, policy=None):
    if os.environ.get("FSP_SITE"):
        raise PatrolError("confidential twin refused")
    run = req.get("run") or "v23-seed-0"
    site = int(req.get("site"))
    if site < 1 or site > 1399:
        raise PatrolError("site not allowed")
    scenario = req.get("scenario") or "none"
    if scenario not in SCENARIOS:
        raise PatrolError("scenario not allowed")
    horizon = float(req.get("horizon") or (7200 if scenario != "none" else 600))
    if horizon <= 0 or horizon > 7200:
        raise PatrolError("horizon not allowed")
    fleet = int(req.get("fleet") or 3)
    kit = _kit(req.get("kit") or "fielded", req.get("hearing") or "now")
    platform = req.get("platform") or "rover"
    if platform not in PLATFORMS:
        raise PatrolError("platform not allowed")
    if platform == "ubr":
        from ubr_rover import PLATFORM as body
    elif platform != "rover":
        import specs
        body = specs.PLATFORMS[platform]
    else:
        body = None
    if body:
        if body.get("kit"):
            kit = list(body["kit"])
        if body.get("rovers"):
            fleet = int(body["rovers"])
    cfg = _apply_body(_prepare(copy.deepcopy(E.CFG), req.get("light") or "day", horizon, fleet,
                              req.get("camera") or "now", req.get("battery") or "now", req.get("speed") or "now",
                              platform), body)
    path = resolve_checkpoint(run, req.get("root"), req.get("checkpoint"))
    with open(path, "rb") as handle:
        digest = hashlib.sha256(handle.read()).hexdigest()
    saved = copy.deepcopy(E.CFG)
    try:
        E.CFG.clear()
        E.CFG.update(cfg)
        if policy is None:
            policy = load_policy(path, req.get("seed") if req.get("seed") is not None else site)
        learned = _episode(site, fleet, kit, horizon, scenario, policy)
        rule = _episode(site, fleet, kit, horizon, scenario, E.policy_target)
    finally:
        E.CFG.clear()
        E.CFG.update(saved)
    return {
        "schema": SCHEMA,
        "label": "SIM",
        "run": run,
        "checkpoint_sha256": digest,
        "greedy": False,
        "sampler": "deployed",
        "site": site,
        "light": req.get("light") or "day",
        "scenario": scenario,
        "fleet": fleet,
        "kit": kit,
        "scored_kit": list(SCORED_KIT),
        "platform": platform,
        "rover_note": (body or {}).get("notes") or "The gym default body. It is not a named robot.",
        "kit_note": "The checkpoint was scored with camera, radar, lidar and mics."
                    + ("" if kit == SCORED_KIT else " This patrol uses a different kit. The weights are unchanged."),
        "ships": "rule",
        "ships_note": "v23 shipped the rule because the learned policy lost the paired comparison. These robots are still driven by the trained weights.",
        "leaks": LEAKS,
        "horizon_s": horizon,
        "learned": learned,
        "rule": {"summary": rule["summary"], "tracks": rule["tracks"]},
    }


def main(argv=None):
    parser = argparse.ArgumentParser(description="Step a finished patrol checkpoint once.")
    parser.add_argument("--run", default="v23-seed-0")
    parser.add_argument("--checkpoint", default=None)
    parser.add_argument("--root", default=os.environ.get("FSP_POLICY_ROOT"))
    parser.add_argument("--site", type=int, default=100)
    parser.add_argument("--light", default="day")
    parser.add_argument("--scenario", default="none")
    parser.add_argument("--fleet", type=int, default=3)
    parser.add_argument("--kit", default="fielded")
    parser.add_argument("--platform", default="rover")
    parser.add_argument("--camera", default="now")
    parser.add_argument("--hearing", default="now")
    parser.add_argument("--battery", default="now")
    parser.add_argument("--speed", default="now")
    parser.add_argument("--horizon", type=float, default=None)
    parser.add_argument("--seed", type=int, default=None)
    args = parser.parse_args(argv)
    req = {k: v for k, v in vars(args).items() if v is not None}
    try:
        replay = run_request(req)
    except PatrolError as exc:
        print(json.dumps({"schema": SCHEMA, "label": "SIM", "error": str(exc)}))
        return 2
    print(json.dumps(replay))
    return 0


if __name__ == "__main__":
    sys.exit(main())
