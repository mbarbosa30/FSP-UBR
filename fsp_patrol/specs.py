"""Hardware and software spec sweep: which change to the rover helps patrol most, for its cost and its energy.

    python3 fsp_patrol/specs.py [--detector-eval eval.json] [--costs costs.json] [--sites 24] [--pipeline run-id]

Every spec is varied one at a time on the same sites and intruder arrivals as the current rover (a site-paired
difference against it), then three combined stacks are tried together, on the base sites and on a large, very rough
site. The patrol is the ground-station rule for every variant: it adapts to any kit, where a learned policy is trained
for one. Every number is SIM; every spec effect is ASSUMED unless a detector evaluation measured it:

  --detector-eval   an eval.json scored with gym/eval_detector.py --corrupt cam_480p,cam_360p,jpeg_q30,motion_blur,low_light
                    (gym/spec_sweep.sh does that): the person recall under each camera setting, relative to clean frames,
                    replaces the assumed camera factors.
  --costs           a JSON file of your own cost units per option ({"base_rover": 100, "options": {"camera:thermal": 25, ...}}).
                    Real prices stay on this machine: with this file the results are posted members-only, never public.
                    Without it, generic relative units are used (a rover = 100) and the run is public.
"""
import argparse, copy, json, os, sys, time

HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
import numpy as np
import env as E
import zoo as Z
from ubr_rover import PLATFORM as UBR_PLATFORM

try:
    sys.path.insert(0, os.path.join(HERE, "..", "runner")); import hj
except Exception:
    hj = None

SCHEMA = "fsp.spec-sweep/0.1"
BASE_ROVERS = 3
BASE_KIT = ["camera", "radar", "lidar"]

# camera settings: (label, cost units, extra W on the computer+camera, image factor day, night, frame-rate factor, range m,
# the detector condition that measures its image quality). The current camera as calibrated is the reference. The image
# factor is replaced by the measured one when the detector sweep ran; the frame-rate factor (fewer frames per pass, frames
# correlated) and the power and range stay assumed (A) until field logs measure them.
CAMERAS = {
    "now":     ("ZED as now (720p class, 15 fps, depth on)", 0, 0.0, 1.00, 1.00, 1.00, 30.0, None),
    "hi":      ("ZED 1080p, 30 fps, depth on", 0, 9.0, 1.02, 1.02, 1.02, 34.0, None),
    "lean":    ("ZED 720p, 10 fps, depth off", 0, -5.0, 1.00, 1.00, 0.97, 30.0, "cam_720p"),
    "low":     ("480p, 5 fps, depth off", 0, -8.0, 0.90, 0.85, 0.90, 22.0, "cam_480p"),
    "budget":  ("Generic 1080p camera, compressed stream, no depth", -8, -6.0, 0.95, 0.85, 1.00, 30.0, "jpeg_q30"),
    # adaptive: low resolution and frame rate while driving, full resolution only at a look point or on an alert (A: the
    # high setting's extra power for about 30 % of the time)
    "adaptive": ("Low res while driving, high res when stopped or alerted", 0, 9.0 * 0.3, 1.02, 1.02, 1.0, 34.0, None),
}
SMALL_SENSOR = {"budget", "low"}   # dimmer at dusk: the night factor also takes the measured low_light condition
OPTIONS = {   # spec -> option -> (label, cost units per rover (or per fleet for "rovers"))
    "camera":   {k: (v[0], v[1]) for k, v in CAMERAS.items()},
    "compute":  {"low": ("Computer in low-power mode", 0), "now": ("Computer as now", 0), "max": ("Computer at full power", 0), "bigger": ("Bigger computer module", 12)},
    "battery":  {"now": ("133 Wh, two 6 Ah packs (as now)", 0), "200": ("200 Wh, three packs", 4), "266": ("266 Wh, four packs", 8)},
    "speed":    {"slow": ("Patrol speed x0.8", -3), "now": ("Patrol speed as now", 0), "fast": ("Patrol speed x1.25 (stronger motors)", 10)},
    "kit":      {"cam": ("Camera only", -18), "cam_radar": ("Camera + radar", -12), "cam_lidar": ("Camera + lidar", -6), "now": ("Camera + radar + lidar (as now)", 0)},
    # what the rover sees at night and through murk (A, except the software filter, measured on the detector when the sweep ran it)
    "night":    {"now": ("No night aid (as now)", 0), "filter": ("Software image filter before the detector", 0), "ir": ("IR illuminator + night mode", 5),
                 "thermal": ("Small thermal camera beside the ZED", 25), "ir_filter": ("IR illuminator + image filter", 5)},
    # what it hears: no microphone, one plain one, the 4-mic array raw, or with its on-board beamforming and noise suppression
    # The rover as fielded hears with the 4-mic array. "off" and "mic1" are the removals. Beamforming is software on that array.
    "hearing":  {"now": ("4-mic array, as the rover", 0), "off": ("No microphones", -3),
                 "mic1": ("1 basic microphone instead of the array", -2),
                 "dsp": ("4-mic array + beamforming and noise suppression", 0),
                 "array8": ("8-mic array (assumed)", 6),
                 "array_adv": ("8-mic array + stronger beamforming (assumed)", 8)},
    "rovers":   {"2": ("2 rovers", -100), "now": ("3 rovers (as now)", 0), "4": ("4 rovers", 100), "6": ("6 rovers", 300)},
    "charger":  {"slow": ("Charger 100 W", -2), "now": ("Charger 150 W on mains (as now)", 0), "fast": ("Fast charger 300 W", 5),
                 "station": ("Off-grid 1 kWh power station, no mains", 6), "station_solar": ("1 kWh power station + 400 W solar panel", 10)},
    "traction": {"none": ("No slip guard", 0), "now": ("IMU slip guard (as now)", 0), "better": ("Better tyres and suspension", 8)},
    "habits":   {"now": ("Looks and listens on the move", 0), "stop": ("Stops 5 s at each point to look and listen", 0)},
    "terrain":  {"none": ("No terrain memory", 0), "now": ("Learns rough ground by driving it (IMU, shared)", 0), "survey": ("Rough ground surveyed in advance", 4)},
}
# Other robots on the same sites, the same intruders and the same patrol rule (a fleet of 3 unless said). R = the maker's
# published figure, A = assumed until someone measures it. Cost stays 0 units here: list prices are shown beside, in USD.
# Each preset replaces the rover's drive table (speed m/s, W above standing, stuck chance per 100 m per surface), standing
# power, battery, charger, mass, eye height, steepest grade, camera, how it looks round, and its sensor kit.
PLATFORMS = {
    # Unitree Go2 (Pro class): 15 kg (R), stands 40 cm (R) so its head camera sits about 0.35 m up (A), 0-3.5 m/s (R) walked at
    # about 1 m/s on patrol (A), 8 Ah at 28.8 V = 230 Wh (R), 1-2 h a charge (R) so about 115-230 W walking (A: 70 W standing),
    # charger 33.6 V x 3.5 A = 117 W (R), climbs 30-40 deg and 15-16 cm steps (R), 4D lidar L2 360 x 96 deg under the chin (R, shop page; older units L1 360 x 90), one HD wide-angle
    # camera (R; 720p class and about 120 deg, A), fixed in the head: the body turns to look (A 90 deg/s). No official IP rating.
    "go2": {"label": "Unitree Go2 (Pro class, 230 Wh)", "price_usd": "1,600-2,800 (shop, Air-Pro)", "mass_kg": 15.0, "eye_m": 0.35, "max_grade": 0.58,
            "idle_w": 70.0, "battery_wh": 230.0, "charge_w": 117.0,
            "surfaces": {"asphalt": (1.0, 60.0, 0.001), "paving": (1.0, 62.0, 0.001), "grass": (0.9, 75.0, 0.003), "tall_grass": (0.6, 95.0, 0.02),
                         "bank": (0.6, 100.0, 0.02), "kerb": (0.6, 100.0, 0.02), "rubble": (0.5, 110.0, 0.04)},
            "camera": {"p": (0.9, 0.8), "range": 26.0}, "view": {"mode": "aimed", "fov_deg": 120.0}, "turn_dps": 90.0, "kit": ["camera", "lidar"],
            "notes": "camera in the head, lidar under the chin (maker photos); walking draw, camera resolution and turn rate assumed; IP54 is a reseller claim, not Unitree's"},
    "go2_long": {"base": "go2", "label": "Unitree Go2, 15 Ah battery (432 Wh)", "price_usd": "Edu: on request", "battery_wh": 432.0, "mass_kg": 16.0,
                 "notes": "15 Ah at 28.8 V (R), 2-4 h (R); the extra 1 kg assumed"},
    # Waveshare UGV Beast PT (Raspberry Pi 5 AI kit): tracked, 2.35 kg (R), 232 x 197 x 252 mm (R) so the camera sits about
    # 0.25 m up, 26 mm under the chassis (R), 0.35 m/s top (R), three 18650 cells in a 3S pack (R; not included) taken as
    # 11.1 V x 3 Ah = 33 Wh (A), 5 MP 160 deg camera on a 2-axis pan-tilt (R) with a spotlight (R), stereo microphone (R),
    # no lidar in this kit (the ROS 2 kit adds a D500 360 deg lidar under the pan-tilt and an OAK-D Lite depth camera in the
    # chassis front, R). Not waterproof (R). The camera sits on top, on the pan-tilt. A Pi 5 runs a small detector on a
    # 1280-wide stream: a 160 deg lens spreads a person over few pixels, so the camera reaches about 10 m (A, the least sure number here;
    # tiles of the full 5 MP frame would reach further).
    "beast": {"label": "Waveshare UGV Beast PT (Pi 5)", "price_usd": "368 (PT Pi 5 AI kit)", "mass_kg": 2.35, "eye_m": 0.25, "max_grade": 0.40,
              "idle_w": 7.0, "battery_wh": 33.0, "charge_w": 15.0,
              "surfaces": {"asphalt": (0.35, 4.0, 0.002), "paving": (0.33, 4.5, 0.005), "grass": (0.22, 7.0, 0.04), "tall_grass": (0.08, 9.0, 0.35),
                           "bank": (0.10, 9.0, 0.30), "kerb": (0.05, 9.0, 0.80), "rubble": (0.10, 9.0, 0.45)},
              "camera": {"p": (0.75, 0.6), "range": 10.0}, "view": {"mode": "aimed", "fov_deg": 160.0}, "turn_dps": 180.0, "kit": ["camera", "mic1"],
              "notes": "camera on the pan-tilt on top (maker); battery size, draw, stuck chances, camera reach and pan speed assumed; not waterproof (maker)"},
    "beast_ros2": {"base": "beast", "label": "UGV Beast PT + D500 lidar (Jetson Orin Nano)", "price_usd": "555-937 (ROS 2 kit)", "idle_w": 14.0, "mass_kg": 2.9,
                   "camera": {"p": (0.85, 0.65), "range": 14.0}, "kit": ["camera", "lidar", "mic1"],
                   "notes": "Orin Nano runs a larger detector (A: reach 14 m); D500 lidar 360 deg and OAK-D Lite depth camera (R), lidar range here 8 m (A)", "lidar_range": 8.0},
    "beast_x10": {"base": "beast", "label": "10 UGV Beasts (about the cost of one Go2)", "price_usd": "about 3,700 for ten", "rovers": 10,
                  "notes": "ten of the Pi 5 kit; one charger each assumed"},
    # A humanoid. Stand about 35 kg with battery, depth camera, 3D lidar, 4-mic array, a 9000 mAh 13-string pack,
    # charger 54 V 5 A, about 2 h. Watt-hours are 13 x 3.7 V x 9 Ah, calculated, not a published watt-hour figure.
    # Eye height, field of view, patrol speed, draw, stuck chances, and detection chances are assumed. Not the walker.
    "g1": {"label": "a humanoid", "price_usd": "", "mass_kg": 35.0, "eye_m": 1.15, "max_grade": 0.36,
           "idle_w": 80.0, "battery_wh": 433.0, "charge_w": 270.0,
           # Watts are above the 80 W stand. Asphalt total is 215 W, so 433 Wh lasts about 2 h, the maker's runtime.
           "surfaces": {"asphalt": (1.2, 135.0, 0.002), "paving": (1.1, 140.0, 0.003), "grass": (0.8, 150.0, 0.01), "tall_grass": (0.5, 160.0, 0.04),
                        "bank": (0.5, 160.0, 0.05), "kerb": (0.4, 155.0, 0.08), "rubble": (0.35, 170.0, 0.08)},
           "camera": {"p": (0.8, 0.5), "range": 18.0}, "view": {"mode": "aimed", "fov_deg": 90.0}, "turn_dps": 60.0,
           "kit": ["camera", "lidar", "mics"], "lidar_range": 20.0,
           "notes": "ASSUMED gait. Stand 80 W plus 135 W walking on asphalt is 215 W, so the 433 Wh pack lasts about 2 h. Eye 1.15 m, 90 deg, 1.2 m/s, camera 18 m, lidar 20 m."},
}
PLATFORMS["ubr"] = UBR_PLATFORM
for _k, _v in list(PLATFORMS.items()):
    if "base" in _v:
        PLATFORMS[_k] = {**PLATFORMS[_v["base"]], **{k: v for k, v in _v.items() if k != "base"}}
OPTIONS["platform"] = {"now": ("This rover (as calibrated)", 0), **{k: (v["label"], 0) for k, v in PLATFORMS.items()}}
# Spec values that no maker datasheet or measurement backs: every one is ASSUMED (A) until a field log or a datasheet replaces it.
# Reports carry this list (assumed_for) so a result that rests on them says so. Maker figures (R) are not listed.
ASSUMED = {
    "now": ["sensor ranges, detection chances and false-alarm rates (env.CFG sensors)", "charge power 150 W", "idle draw 15 W"],
    "go2": ["patrol speed 1.0 m/s on asphalt and paving, lower on other surfaces", "walking and standing draw (idle 70 W, 60-110 W moving)",
            "camera detection chance and 26 m reach", "head camera height 0.35 m", "stuck chances per surface",
            "sensor ranges, detection chances and false-alarm rates (env.CFG sensors)"],
    "beast": ["battery pack 33 Wh (3 x 18650, 3 Ah each, not included in the kit)", "idle draw 7 W and charge power 15 W",
              "surface speeds below the 0.35 m/s maker top speed", "driving draw per surface", "stuck chances per surface",
              "camera reach 10 m and detection chance", "mic1 false-alarm rate 2/h, range 22 m and detection chances"],
    "beast_ros2": ["battery pack 33 Wh (3 x 18650, 3 Ah each, not included in the kit)", "idle draw 14 W and charge power 15 W",
                   "surface speeds below the 0.35 m/s maker top speed", "driving draw per surface", "stuck chances per surface",
                   "camera reach 14 m and detection chance", "D500 lidar range 8 m and detection chances",
                   "mic1 false-alarm rate 2/h, range 22 m and detection chances"],
    "ubr": ["eye height 1.0 m", "forward camera 110 deg", "day camera 0.85 and 30 m range",
            "watts above standing, measured at 1 m/s, used under the 0.5 m/s cap",
            "charge power 150 W", "mass 60 kg", "max grade 0.42"],
    "g1": ["eye height 1.15 m", "camera field of view 90 deg",
           "patrol speed 1.2 m/s on asphalt, lower on other surfaces",
           "standing draw 80 W; walking adds 135 W on asphalt (215 W total, about 2 h from 433 Wh)",
           "stuck chances per surface", "camera detection chance and 18 m reach", "lidar range 20 m",
           "turn rate 60 deg/s", "max grade 0.36"],
}


def assumed_for(platform):
    """The ASSUMED spec values behind a platform's results."""
    return list(ASSUMED.get(platform, []))


NOT_UPGRADES = {"rovers", "platform"}   # whole-fleet changes: never picked into a stack of upgrades


SPEC_TITLES = {"camera": "Camera setting", "compute": "Computer power mode", "battery": "Battery", "speed": "Speed", "kit": "Sensor kit",
               "rovers": "Fleet size", "charger": "Charging", "traction": "Traction", "habits": "Look and listen habit", "terrain": "Terrain knowledge",
               "night": "Night vision", "hearing": "Hearing", "platform": "Other robots"}
NIGHT = {"filter": (1.0, 1.15, 1.0), "ir": (1.0, 1.45, 4.0), "thermal": (1.0, 1.6, 3.0), "ir_filter": (1.0, 1.55, 5.0)}   # day factor, night factor, extra W (A)
HEARING = {"off": None, "mic1": ("mic1", 1.0, 1.0), "now": ("mics", 1.0, 1.0), "array": ("mics", 1.0, 1.0), "dsp": ("mics", 1.3, 0.5),
           "array8": ("mics", 1.5, 0.7), "array_adv": ("mics", 1.6, 0.35)}   # sensor, range factor, false-alarm factor (A)
# per-option effects not covered by CAMERAS, all A
COMPUTE = {"low": (-4.0, 0.96), "now": (0.0, 1.0), "max": (6.0, 1.02), "bigger": (4.0, 1.04)}   # extra W, detection factor
SPEED = {"slow": 0.8, "now": 1.0, "fast": 1.25}
KITS = {"cam": ["camera"], "cam_radar": ["camera", "radar"], "cam_lidar": ["camera", "lidar"], "now": BASE_KIT}
CHARGER = {"slow": 100.0, "now": None, "fast": 300.0, "station": None, "station_solar": None}
STATION = {"station": {"wh": 1024.0, "eff": 0.9, "solar_w": 0.0}, "station_solar": {"wh": 1024.0, "eff": 0.9, "solar_w": 400.0 * 0.75}}   # R: EcoFlow DELTA 3 Plus class; panel at 75 % of rated (A)   # the radio link is not in the sweep: the sim models it for telemetry only
TRACTION = {"none": 1.0, "now": None, "better": 0.25}


def measured_camera(detector_eval):
    """Person recall under each camera setting / clean, on the same test images: the measured factor per setting."""
    if not detector_eval:
        return {}, None
    ev = json.load(open(detector_eval)); c = ev.get("corruptions") or {}
    clean = ((c.get("clean") or {}).get("recall") or {}).get("person")
    out = {}
    for k, v in (c.get("by") or {}).items():
        r = (v.get("recall") or {}).get("person")
        if clean and r is not None:
            out[k] = round(r / clean, 3)
    return out, {"test_set_sha256": ev.get("test_set_sha256"), "images": c.get("images"), "clean_person_recall": clean, "checkpoint": ev.get("checkpoint")}


def build(choice, meas):
    """choice: spec -> option. Returns (cfg, kit, rovers, notes)."""
    c = copy.deepcopy(E.CFG); notes = []
    pf = PLATFORMS.get(choice.get("platform", "now"))
    if pf:   # another robot: its own body, drive, power, camera and way of looking; a field calibration of this rover does not carry over
        for k in ("camera_px", "v_cap", "look_s"):
            c.pop(k, None)
        c["surfaces"] = dict(pf["surfaces"]); c["idle_w"] = pf["idle_w"]; c["battery_wh"] = pf["battery_wh"]; c["charge_w"] = pf["charge_w"]
        c["relief"] = dict(c["relief"], mass_kg=pf["mass_kg"], eye_m=pf["eye_m"], max_grade=pf["max_grade"])
        c["sensors"]["camera"] = dict(c["sensors"]["camera"], p=pf["camera"]["p"], range=pf["camera"]["range"])
        if "lidar_range" in pf:
            c["sensors"]["lidar"] = dict(c["sensors"]["lidar"], range=pf["lidar_range"])
        c["camera_view"] = dict(pf["view"]); c["motion"] = {"turn_dps": pf["turn_dps"], "wait_s": 0.0}
        c["geofence_m"] = None; c["refusal"] = {"per_km": 0.0, "operator_s": 600.0}
        notes.append(pf["notes"])
    co = choice.get("camera", "now"); cam = CAMERAS[co]; fd, fn, fps, rng, key = cam[3], cam[4], cam[5], cam[6], cam[7]
    if key and key in meas:   # measured image quality: the same factor day and night (the test set mixes both)
        fd = fn = meas[key]; notes.append(f"image factor measured ({key})")
    if co in SMALL_SENSOR and "low_light" in meas:
        fn *= meas["low_light"]; notes.append("night factor x measured low_light")
    fd *= fps; fn *= fps
    extra_w = cam[2]
    w, f = COMPUTE[choice.get("compute", "now")]; extra_w += w; fd *= f; fn *= f
    nv = choice.get("night", "now")
    if nv in NIGHT:
        d_, n_, w_ = NIGHT[nv]
        if nv in ("filter", "ir_filter") and "low_light_enh" in meas and meas.get("low_light"):   # the filter, measured on this detector
            n_ = (n_ / 1.15 if nv == "ir_filter" else 1.0) * meas["low_light_enh"] / meas["low_light"]; notes.append("image filter measured (low_light_enh)")
        fd *= d_; fn *= n_; extra_w += w_
    sp = SPEED[choice.get("speed", "now")]
    if sp != 1.0:   # drive power grows with speed (rolling resistance x speed); a faster rover blurs a little more
        c["surfaces"] = {k: (v * sp, W * sp, s) for k, (v, W, s) in c["surfaces"].items()}
        blur = 0.95 if sp > 1 else 1.0; fd *= blur; fn *= blur
    b = choice.get("battery", "now")
    if b != "now":   # a heavier pack costs a little drive power
        c["battery_wh"] = float(b); extra = (float(b) - 133.0) / 67.0 * 0.03   # each extra pack: a little more weight to carry
        c["surfaces"] = {k: (v, W * (1 + extra), s) for k, (v, W, s) in c["surfaces"].items()}
    c["idle_w"] = max(5.0, c["idle_w"] + extra_w)
    cam = c["sensors"]["camera"]
    p = cam["p"]
    lights = dict(cam.get("p_light") or {"day": p[0], "dusk": p[1], "night": p[1]})
    lights["day"] = min(0.99, lights["day"] * fd)
    lights["dusk"] = min(0.99, lights["dusk"] * fn)
    lights["night"] = min(0.99, lights["night"] * fn)
    c["sensors"]["camera"] = dict(cam, p=(lights["day"], lights["night"]), p_light=lights, range=cam["range"] if pf else rng)
    if CHARGER[choice.get("charger", "now")] is not None:
        c["charge_w"] = CHARGER[choice["charger"]]
    if choice.get("charger") in STATION:
        c["station"] = dict(STATION[choice["charger"]])
    if TRACTION[choice.get("traction", "now")] is not None:
        c["imu_slip_guard"] = TRACTION[choice["traction"]]
    if choice.get("habits") == "stop":
        c["look_s"] = 5.0
    c["terrain_memory"] = {"none": "none", "now": "imu", "survey": "oracle"}[choice.get("terrain", "now")]
    kit = list(pf["kit"]) if pf else list(KITS[choice.get("kit", "now")])
    hr = choice.get("hearing", "now")
    # Another robot keeps the ears in its own kit. This rover hears with the array unless the row removes it.
    if pf and hr == "now":
        hr = None
    if hr == "off":
        kit = [s for s in kit if s not in ("mics", "mic1")]
    elif hr in HEARING and HEARING[hr] is not None:
        sens, rf, ff = HEARING[hr]
        kit = [s for s in kit if s not in ("mics", "mic1")]
        kit.append(sens)
        c["sensors"][sens] = dict(c["sensors"][sens], range=c["sensors"][sens]["range"] * rf, fa_h=c["sensors"][sens]["fa_h"] * ff)
        if sens == "mics":   # the array is the ear (walls, loudness, bearing), not the flat 45 m coin flip
            c["audio"] = dict(c["audio"])
            c["audio"]["range_m"] = {k: v * rf for k, v in c["audio"]["range_m"].items()}
            c["audio"]["fa_h"] = c["audio"]["fa_h"] * ff
        if hr in ("array8", "array_adv"):
            c["mic_count"] = 8
    rovers = BASE_ROVERS if choice.get("rovers", "now") == "now" else int(choice["rovers"])
    if pf and pf.get("rovers"):
        rovers = int(pf["rovers"])
    return c, kit, rovers, notes


def _ep(args):
    choice, meas, site_seed, grid, terrain = args[:5]; ep = args[5] if len(args) > 5 else 0
    c, kit, rovers, _ = build(choice, meas)
    if grid != c["grid"]:
        c["grid"] = int(grid)
    site = E.Site(site_seed, cfg=c, layout="v2", terrain=terrain)
    audio = {"listen": True} if "mics" in kit else None   # mic1 has no bearing, so it stays the flat sensor
    env = E.Patrol(site, rovers, seed=site_seed * 10 + ep, sensors=kit, cfg=c, mics="mics" in kit, audio=audio)
    summ = E.run(env, Z.policy_for("rule"))[1]
    summ["rovers"] = rovers
    return summ


def _map(jobs):
    from concurrent.futures import ProcessPoolExecutor
    n = int(os.environ.get("ZOO_WORKERS", str(max(1, min(16, (os.cpu_count() or 2) - 1)))))
    if n <= 1:
        return [_ep(j) for j in jobs]
    with ProcessPoolExecutor(n) as ex:
        return list(ex.map(_ep, jobs, chunksize=2))


def per_site(S, k):
    """The shifts of one site pooled, so the paired bootstrap resamples sites, not shifts of the same site."""
    return [{"detected": sum(x["detected"] for x in S[i:i + k]), "intruders": sum(x["intruders"] for x in S[i:i + k])} for i in range(0, len(S), k)]


def cost_of(choice, costs):
    base = costs.get("base_rover", 100); opt = costs.get("options", {})
    per = sum(opt.get(f"{s}:{o}", OPTIONS[s][o][1]) for s, o in choice.items() if s != "rovers")
    n = BASE_ROVERS if choice.get("rovers", "now") == "now" else int(choice["rovers"])
    if PLATFORMS.get(choice.get("platform", "now"), {}).get("rovers"):
        n = PLATFORMS[choice["platform"]]["rovers"]
    return round(n * (base + per), 1)


def metrics(S, choice, costs):
    sc = Z.score(S); hrs = sum(s["hours"] * s.get("rovers", 1) for s in S); wh = sum(s["wh"] for s in S)
    c, _, _, _ = build(choice, {})
    mean_w = wh / max(hrs, 1e-9); usable = c["battery_wh"] * (1 - c["reserve"])
    return {"detect_rate": sc["detect_rate"], "detect_ci95": sc["detect_ci95"], "coverage": sc["coverage"], "wh_per_detection": sc["wh_per_detection"],
            "mean_w_per_rover": round(mean_w, 1), "hours_per_charge": round(usable / mean_w, 2) if mean_w else None,
            "stranded_per_6h": sc["stranded_per_6h"], "stuck_per_6h": sc["stuck_per_6h"], "false_alerts_per_h": sc["fleet_false_alerts_per_h"],
            "ttd_median_s": sc["ttd_median_s"], "cost_units": None if choice.get("platform", "now") != "now" else cost_of(choice, costs),
            **({"station_min_share": round(float(np.mean([s["station_min_share"] for s in S if "station_min_share" in s])), 3),
                "charge_denied_min_per_6h": round(float(np.mean([s["charge_denied_s"] / 60 * 6 / max(s["hours"], 1e-9) for s in S if "charge_denied_s" in s])), 1)}
               if any("station_min_share" in s for s in S) else {})}


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--detector-eval", default=None); ap.add_argument("--costs", default=None)
    ap.add_argument("--sites", type=int, default=40); ap.add_argument("--hard-sites", type=int, default=12)
    ap.add_argument("--eps-per-site", type=int, default=3, help="shifts per site (different intruder arrivals): one shift has only ~6 intruders, so one per site is too noisy")
    ap.add_argument("--out", default=os.path.expanduser("~/fsp-specs")); ap.add_argument("--pipeline", default=None)
    a = ap.parse_args(); os.makedirs(a.out, exist_ok=True); t0 = time.time()
    meas, meas_src = measured_camera(a.detector_eval)
    costs = json.load(open(a.costs)) if a.costs else {"base_rover": 100, "options": {}}
    private = bool(a.costs)
    print(f"[specs] camera factors measured: {meas or 'none (assumed)'}; costs: {'your file (results members-only)' if private else 'generic units (public)'}", flush=True)
    sites = list(range(700, 700 + a.sites)); hard = list(range(800, 800 + a.hard_sites))
    # 1. one spec at a time, everything else as now
    variants = [("base", {})] + [(f"{s}:{o}", {s: o}) for s, opts in OPTIONS.items() for o in opts if o != "now"]
    SE = [(sd, e) for sd in sites for e in range(a.eps_per_site)]; HE = [(sd, e) for sd in hard for e in range(a.eps_per_site)]
    res = _map([(ch, meas, sd, 48, 0, e) for _, ch in variants for sd, e in SE])
    by = {name: res[i * len(SE):(i + 1) * len(SE)] for i, (name, _) in enumerate(variants)}
    base_m = metrics(by["base"], {}, costs)
    rows = []
    for name, ch in variants:
        m = metrics(by[name], ch, costs)
        if name != "base":
            s, o = name.split(":")
            m.update(spec=s, option=o, label=OPTIONS[s][o][0], vs_base=Z.paired_diff(per_site(by[name], a.eps_per_site), per_site(by["base"], a.eps_per_site)), d_cost=round(m["cost_units"] - base_m["cost_units"], 1) if m["cost_units"] is not None else None,
                     d_wh_per_detection=round(m["wh_per_detection"] - base_m["wh_per_detection"], 1) if m["wh_per_detection"] and base_m["wh_per_detection"] else None,
                     **({"platform": {"price_usd": PLATFORMS[o]["price_usd"], "battery_wh": PLATFORMS[o]["battery_wh"], "mass_kg": PLATFORMS[o]["mass_kg"], "eye_m": PLATFORMS[o]["eye_m"],
                                      "camera_range_m": PLATFORMS[o].get("camera", {}).get("range"), "fov_deg": PLATFORMS[o]["view"]["fov_deg"], "kit": PLATFORMS[o]["kit"],
                                      "rovers": PLATFORMS[o].get("rovers", BASE_ROVERS), "notes": PLATFORMS[o]["notes"]}} if s == "platform" else {}),
                     measured="image measured, frame rate and power assumed" if s == "camera" and CAMERAS[o][7] in meas else "filter measured, the rest assumed" if s == "night" and o in ("filter", "ir_filter") and "low_light_enh" in meas else "maker's figures where published, the rest assumed" if s == "platform" else "assumed")
            rows.append(m)
        print(f"[specs] {name:18s} detect {m['detect_rate']} Wh/det {m['wh_per_detection']} h/charge {m['hours_per_charge']} cost {m['cost_units']}", flush=True)
    # 2. sensitivity: per spec, the spread of the detection change across its options
    sens = []
    for s in OPTIONS:
        rs = [r for r in rows if r["spec"] == s and r["vs_base"]]
        if rs:
            lo = min(rs, key=lambda r: r["vs_base"]["mean"]); hi = max(rs, key=lambda r: r["vs_base"]["mean"])
            sens.append({"spec": s, "title": SPEC_TITLES[s], "low": {"option": lo["option"], "label": lo["label"], "d": lo["vs_base"]["mean"], "ci95": lo["vs_base"]["ci95"], "d_cost": lo["d_cost"]},
                         "high": {"option": hi["option"], "label": hi["label"], "d": hi["vs_base"]["mean"], "ci95": hi["vs_base"]["ci95"], "d_cost": hi["d_cost"]}})
    sens.sort(key=lambda x: -(x["high"]["d"] - x["low"]["d"]))
    # 3. stacks: lean (cheapest per spec that loses under 2 pts), value (gains of 2+ pts at 2+ pts per 10 units, or free gains), max
    def pick(rule):
        ch = {}
        for s in OPTIONS:
            if s in NOT_UPGRADES:
                continue
            cands = [r for r in rows if r["spec"] == s and r["vs_base"] and rule(r)]
            if cands:
                best = sorted(cands, key=lambda r: (rule.__name__ == "lean" and r["d_cost"], -r["vs_base"]["mean"]))[0]
                ch[s] = best["option"]
        return ch
    # a gain counts only when its 95% range over sites stays above -1 pt; a saving only when it costs under 2 pts and its range stays above -6
    bw = base_m["wh_per_detection"] or 0
    def sure_gain(r): return r["vs_base"]["mean"] >= 0.02 and (r["vs_base"]["ci95"] or [-1])[0] > -0.01
    def lean(r): return r["vs_base"]["mean"] > -0.02 and (r["vs_base"]["ci95"] or [-1])[0] > -0.06 and (r["d_cost"] < 0 or (r["d_wh_per_detection"] or 0) < -0.05 * bw) and not (r["spec"] == "traction" and r["option"] == "none")
    def value(r): return sure_gain(r) and (r["d_cost"] <= 0 or r["vs_base"]["mean"] / r["d_cost"] >= 0.002)
    def best(r): return sure_gain(r)
    stacks = {"now": {}, "lean": pick(lean), "value": pick(value), "max": pick(best)}
    stack_titles = {"now": "As now", "lean": "Lean: cheaper or less energy, under 2 pts lost per change", "value": "Best value: clear gains of 2+ pts per 10 cost units", "max": "Most detection: every clear gain of 2+ pts"}
    stacks = {k: v for k, v in stacks.items() if k == "now" or v}   # a stack no change qualified for is the rover as now: not run
    sj = [(nm, ch, sd, g, t, e) for nm, ch in stacks.items() for (g, t, ss) in ((48, 0, SE), (96, 2, HE)) for sd, e in ss]
    sr = _map([(ch, meas, sd, g, t, e) for _, ch, sd, g, t, e in sj])
    st_out = []
    for nm, ch in stacks.items():
        b0 = [x for (n_, _, _, g, _, _), x in zip(sj, sr) if n_ == nm and g == 48]; b1 = [x for (n_, _, _, g, _, _), x in zip(sj, sr) if n_ == nm and g == 96]
        r0 = [x for (n_, _, _, g, _, _), x in zip(sj, sr) if n_ == "now" and g == 48]; r1 = [x for (n_, _, _, g, _, _), x in zip(sj, sr) if n_ == "now" and g == 96]
        st_out.append({"stack": nm, "title": stack_titles[nm], "choice": {s: {"option": o, "label": OPTIONS[s][o][0]} for s, o in ch.items()},
                       "base": dict(metrics(b0, ch, costs), vs_now=Z.paired_diff(per_site(b0, a.eps_per_site), per_site(r0, a.eps_per_site)) if nm != "now" else None),
                       "hard": dict(metrics(b1, ch, costs), vs_now=Z.paired_diff(per_site(b1, a.eps_per_site), per_site(r1, a.eps_per_site)) if nm != "now" else None)})
        print(f"[specs] stack {nm:6s} {ch} detect {st_out[-1]['base']['detect_rate']} / hard {st_out[-1]['hard']['detect_rate']} cost {st_out[-1]['base']['cost_units']}", flush=True)
    pts = [{"name": r["spec"] + ":" + r["option"], "label": r["label"], "spec": r["spec"], "cost_units": r["cost_units"], "detect_rate": r["detect_rate"], "wh_per_detection": r["wh_per_detection"]} for r in rows if r["spec"] != "platform"] \
        + [{"name": "base", "label": "As now", "spec": "base", "cost_units": base_m["cost_units"], "detect_rate": base_m["detect_rate"], "wh_per_detection": base_m["wh_per_detection"]}] \
        + [{"name": "stack:" + s["stack"], "label": s["title"].split(":")[0], "spec": "stack", "cost_units": s["base"]["cost_units"], "detect_rate": s["base"]["detect_rate"], "wh_per_detection": s["base"]["wh_per_detection"]} for s in st_out if s["stack"] != "now"]
    front = [p["name"] for p in pts if p["detect_rate"] is not None and not any(
        q is not p and q["detect_rate"] is not None and q["cost_units"] <= p["cost_units"] and q["detect_rate"] >= p["detect_rate"] and (q["cost_units"] < p["cost_units"] or q["detect_rate"] > p["detect_rate"]) for q in pts)]
    out = {"schema": SCHEMA, "label": "SIM", "assumed_parameters": True, "policy": "ground-station rule (adapts to any kit)", "sites": f"{sites[0]}-{sites[-1]} (48x48 cells, original ground), {a.eps_per_site} shifts each", "stacks_skipped": [k for k in ("lean", "value", "max") if k not in stacks],
           "hard_sites": f"{hard[0]}-{hard[-1]} (96x96 cells, very rough ground), {a.eps_per_site} shifts each", "base": base_m, "rows": rows, "sensitivity": sens, "stacks": st_out, "points": pts, "pareto": front,
           "camera_measured": meas, "camera_measured_from": meas_src, "costs": "your cost file (members-only)" if private else "generic relative units: one rover = 100",
           "spec_titles": SPEC_TITLES, "minutes": round((time.time() - t0) / 60, 1),
           "caveat": "Coverage refreshes in proportion to each sensor's detection chance at that moment, so a weaker camera at night costs gradually; there is no threshold where results jump.",
           "note": "Every variant runs on the same sites and intruder arrivals as the rover as now; vs_base is a site-paired bootstrap. Spec effects marked assumed are guesses to be replaced by measurements."}
    json.dump(out, open(os.path.join(a.out, "specs.json"), "w"), indent=1)
    print(f"[specs] done in {out['minutes']} min; written {os.path.join(a.out, 'specs.json')}", flush=True)
    if hj and os.environ.get("HJ_URL") and os.environ.get("HJ_RUNNER_TOKEN"):
        pipe = a.pipeline
        try:
            pipe = pipe or json.load(open(os.path.expanduser("~/fsp-full/current/pipeline.json"))).get("run_id")
        except Exception:
            pass
        try:
            hub = hj.Hub()
            run = hub.start_run("hardware and software spec sweep", kind="train", visibility="private" if private else "public", suite_id="fsp/patrol-sim", track=False,
                                config={"recipe": "specs", "source": "synthetic", "pipeline_run_ref": pipe, "assumed_parameters": True, "sites": a.sites, "hard_sites": a.hard_sites})
            run.finish("done", {"label": "SIM", "source": "synthetic", "kind": "specs", "specs": out})
            print(f"[specs] posted {run.id}" + (" (members-only: your cost file)" if private else ""), flush=True)
        except Exception as e:
            print("[specs] posting failed:", e)


if __name__ == "__main__":
    main()
