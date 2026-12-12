"""Patrol simulator: the decision layer of full self-patrolling, trainable now.

Each rover drives on a route graph and, every time it reaches a node, chooses where to go next (or to stay, which
charges it at a charger). The robot's own stack does the driving between nodes; this layer decides where to be.

What it models, and where each number comes from (M = measured in the field clip, R = reported by the robot owner,
A = assumed until field data replaces it; every value lives in CFG so a field log can overwrite it):
- a generated site: perimeter fence, buildings, roads, paving, grass, tall grass, banks, kerb lines with gaps;
- per-surface speed, energy and stuck risk (A, to fit from round recordings: commanded vs actual motion);
- battery and chargers; a rover with an empty battery is stranded (A: capacity, draw);
- perimeter segments that go stale until a rover sees them (line of sight, range);
- key spots that should be watched;
- intruders that arrive at the fence and stay a while; a rover detects them with a probability set by distance and
  light (A, replace with field_eval.sh recall by distance band), or hears them with the microphone array (A, replace
  with fieldkit/audio_analyze.py numbers);
- a rover that gets stuck is out until a human recovers it.

Site generation is seeded; no real site is used. A real site graph can be loaded on the owner's machines only.
"""
import json
import math
import os

import numpy as np

CFG = {
    "cell_m": 5.0, "grid": 48,
    "v_cap": 0.5,   # robot profile: 0.5 m/s forward. Planning 1.0 and the 0.22 m/s rough-ground median stay in the surface notes.
    "surfaces": {   # speed m/s (R planning 1.0 patrol; M field clip 0.22 median on rough test ground), W draw, stuck prob per 100 m
        # draw (W above standing) R: UBR's rough-ground runs, 4 Dec, 1 m/s: 32 W total on the easy stretch, 45 W on average,
        # 56 W on the roughest, 15 W standing (so 17 / 30 / 41 W above standing); surfaces in between are interpolated (A).
        # A lab measurement at 0.29 m/s gave 4.2 W above standing (14.5 W per m/s), in line with the easy stretch.
        "asphalt": (1.0, 17.0, 0.001), "paving": (0.8, 20.0, 0.003), "grass": (0.5, 30.0, 0.01),
        "tall_grass": (0.25, 38.0, 0.06), "bank": (0.3, 41.0, 0.08), "kerb": (0.2, 41.0, 0.25),
        "rubble": (0.18, 41.0, 0.15),   # A: broken ground, ruts, debris, soft soil (terrain levels 1 and 2 only)
        "sand": (0.35, 36.0, 0.08), "mud": (0.15, 44.0, 0.35), "snow": (0.22, 40.0, 0.12),  # A: only painted when a site asks
    },
    # terrain irregularities (A): level 0 = the original sites; 1 = rough; 2 = very rough. Rough patches of rubble, banks and
    # tall grass grow with the level, and routes get blocked without warning mid-shift (a parked truck, a fallen fence
    # panel, a flooded track) for 20 to 60 min; a rover that runs into one loses detour_s and must find another way.
    "terrain": {"patches_per_level": 5, "scatter_per_level": 0.025, "blocks_per_h": [0.0, 1.5, 4.0], "block_s": [1200.0, 3600.0], "detour_s": 90.0},
    # relief (A): every site has a height map, never a flat plane. Fractal hills, mounds and ditches, amplitude by terrain
    # level (0 = gentle, 1 = rough, 2 = very rough); roads stay smoother. Slope slows a rover uphill and on steep descents,
    # climbing costs energy (m g dh / efficiency), steep ground raises the risk of getting stuck, ground above max_grade is
    # impassable (tipping), a crest or a ditch wall blocks the line of sight of camera, radar and lidar (eye height to a
    # person's head), and a rover standing on a slope shakes: its camera detects less per look.
    "relief": {"amp_m": [2.5, 7.0, 13.0], "mounds_per_level": [2, 5, 9], "ditches_per_level": [1, 3, 6], "ditch_m": [0.8, 2.2],
               "mass_kg": 60.0, "eta": 0.55, "max_grade": 0.42, "steep_grade": 0.18, "steep_stuck_per_100m": 0.06,
               "shake_grade": 0.14, "shake_cam": 0.85, "eye_m": 1.0, "target_m": 1.6},
    # R (UBR, 4 Dec): two 6 Ah 3S packs in parallel, 133 Wh, used from full to 20 %; 15 W standing (a lab log measured 16.1 W).
    # Bumps pull 150-240 W peaks for a moment (voltage sags about 1 V): not modelled. charge_w stays assumed (about 1C).
    "idle_w": 15.0, "battery_wh": 133.0, "charge_w": 150.0, "reserve": 0.20,
    # an off-grid charging station (A until chosen): None = mains, unlimited. {"wh": 1024, "eff": 0.9, "solar_w": 0} is a
    # 1 kWh power station (EcoFlow DELTA 3 Plus class: 1024 Wh LFP, 500 W solar input); solar_w charges it by day only.
    "station": None,
    "terrain_memory": "imu",   # see Patrol.risk: rough ground is learned by driving it (IMU), not known from the map
    "see_m": 30.0, "key_m": 25.0, "mic_m": 45.0,
    "p_det_day": 0.85, "p_det_night": 0.45, "p_mic": 0.35,
    # the rover's sensor kit (R: camera, radar, lidar, IMU, motor values reported; mic array being added). Per sensor:
    # range m, needs line of sight, P(detect) day / night per look, false alarms per hour of operation, extra W. All A until field data.
    "sensors": {
        "camera": {"range": 30.0, "los": True, "p": (0.85, 0.45),
                   "p_light": {"day": 0.85, "dusk": 0.45, "night": 0.45}, "fa_h": 0.30, "w": 0.0},
        "mics":   {"range": 45.0, "los": False, "p": (0.30, 0.40),
                   "p_light": {"day": 0.30, "dusk": 0.35, "night": 0.40}, "fa_h": 1.00, "w": 0.5},
        # one plain microphone instead of the 4-mic array (A): no beamforming gain (about 6 dB, so half the range in free
        # field), no direction, so more false alarms get through and a cue cannot steer the camera
        "mic1":   {"range": 22.0, "los": False, "p": (0.22, 0.30), "fa_h": 2.00, "w": 0.2},
        "radar":  {"range": 10.0, "los": True, "p": (0.70, 0.70), "fa_h": 0.50, "w": 1.0},
        "lidar":  {"range": 15.0, "los": True, "p": (0.55, 0.55), "fa_h": 0.20, "w": 0.0},
    },
    "imu_slip_guard": 0.5,    # IMU + wheel odometry: slip seen early and backed off, so stuck risk x 0.5 (A)
    "fa_cost": 1.0,           # an unconfirmed alert costs operator time
    "confirm_s": 120.0,       # a second sensor within this time confirms an alert
    "intruder_rate_per_h": 1.0, "intruder_dwell_s": 900.0, "stuck_recover_s": 1800.0,
    "max_stale_s": 900.0, "horizon_s": 6 * 3600.0,
    # Dusk is its own hour, the half hour before night. It does not borrow the night rate.
    "dusk_from_s": 1.0 * 3600.0, "night_from_s": 1.5 * 3600.0,
    # simulated telemetry only (fsp_patrol/telemetry.py), all A: a mic array reports a bearing, never audio; the error
    # is Gaussian with this spread. The link is LTE with a LoRa fallback; a 2-state model per decision step.
    "telemetry": {"doa_sigma_deg": 12.0, "lte_drop_p": 0.03, "lora_recover_p": 0.4},
    # scenario effects (fsp_patrol/scenarios.py), all A: multipliers on detection probability or false alarms per hour
    "weather": {"rain": {"camera": 0.6, "lidar": 0.5, "radar": 1.0, "mics": 0.8},
                "wind": {"mics_fa": 3.0, "mics": 0.8}},
    "faults": {"battery_drain_factor": 2.5, "quiet_mics_factor": 0.2},
    # How a robot looks and drives between checkpoints. The defaults are the sim's original assumptions (every way at once,
    # turns free, anywhere on site, nothing refused); a field calibration sets what a real robot does.
    # camera_view.mode: "all" sees every way at each stop; "ahead" only within fov_deg of the way it drove in; "aimed" turns
    # at each stop to face the stalest fence it can see (a checkpoint's heading), paying the turn; "round" turns a full circle
    # at each stop and looks while turning. fov_deg gives way to the camera model's own when camera_px has width_px.
    "camera_view": {"mode": "all", "fov_deg": 110.0},
    # motion.turn_dps None: turns cost no time. wait_s: the pause after each turn and each move before the next command.
    "motion": {"turn_dps": None, "wait_s": 0.0},
    # geofence_m: rovers drive only within this distance (a square box) of a dock, as a robot steering on wheel odometry
    # must stay near where it started. None: anywhere.
    "geofence_m": None,
    # refusal: a move the robot's own guards refuse ends its route there; it stands until an operator restarts it.
    "refusal": {"per_km": 0.0, "operator_s": 600.0},
}
# Listening (fsp_patrol/listening.py): what a 4-mic array adds to patrol behaviour. Off unless a Patrol gets audio=...
# Every value is ASSUMED and conservative; train.py --audio-eval replaces p, fa_h and doa_sigma_deg with the audio model's
# SIM operating point. Ranges are per-look hearing ranges for a loud event (cutting, glass, a bang), a normal one (a fence
# rattle, voices) and a quiet one (footsteps), shrunk by rain, wind and a running generator.
CFG["audio"] = {
    "p": 0.60, "fa_h": 1.0, "doa_sigma_deg": 12.0,
    "range_m": {"loud": 60.0, "normal": 30.0, "quiet": 12.0}, "loudness_mix": {"loud": 0.25, "normal": 0.5, "quiet": 0.25},
    "occluded_factor": 0.7,                          # a wall or building in the way (sound bends round, light does not)
    "noise_range": {"rain": 0.7, "wind": 0.6, "generator": 0.8},
    "noise_fa": {"rain": 1.5, "wind": 2.0, "animals": 1.5, "generator": 2.0},   # combined additively: 1 + sum(m - 1)
    "false_cue_ttl_s": 180.0,                        # a transient noise is not heard again; a cue nobody re-hears fades
    "tdoa_sigma_s": 0.005,                           # ASSUMED clock error on a fleet time-difference fix, seconds
    "cam_fov_deg": 110.0,                            # camera field of view in listening episodes (both arms of an ablation)
    "sentinel_w": 6.0,                               # a parked rover: drive off, compute low, mics on (both arms)
    "sentinel_cam_duty": 0.25,                       # its camera looks a quarter of the time
    "moving_ear": 0.6,                               # hearing range while driving, against standing: the rover's own motors (A; fsp_audio models 52-70 dB SPL at 1 m)
    "fog": {"camera": 0.5, "lidar": 0.6},
}
AUDIO_NF = 5          # the listening columns a seed has always had
SITE_NF = 4           # confidence, class, a crossed fix, cue age: only with FSP_SITEBRAIN=1


def light_name(t, cfg):
    """The light the sensors use at time t. Dusk is not night and not day."""
    import patrol_gates as PG
    return PG.light_at(t, cfg.get("dusk_from_s", cfg["night_from_s"]), cfg["night_from_s"], cfg.get("horizon_s"))


def rate_at(cfg, key, light):
    """Per-look detection probability for one sensor and one light. A missing dusk slot does not copy night."""
    sensor = cfg["sensors"][key]
    by = sensor.get("p_light")
    if isinstance(by, dict) and light in by:
        return float(by[light])
    pair = sensor["p"]
    if light == "day":
        return float(pair[0])
    if light == "night":
        return float(pair[1])
    raise KeyError("no dusk rate on %s" % key)


def sitebrain_enabled():
    """The site picture, the response menu, and the extra columns. Off, a listening episode keeps the old width."""
    return os.environ.get("FSP_SITEBRAIN", "") == "1"


def listening_nf():
    return AUDIO_NF + (SITE_NF if sitebrain_enabled() else 0)
BODY_SENSORS = ("camera", "radar", "lidar", "mics", "mic1")
BODY_NF = 12          # five sensors, then fov, eye height, top speed, mic count, battery, fleet, thermal
CFG["two_sensor_confirm"] = os.environ.get("FSP_TWO_SENSOR", "") == "1"
CFG["camera_slew"] = os.environ.get("FSP_SLEW", "") == "1"


def body_enabled():
    """The next run tells the policy which body it is steering. Off, the observation stays the old width."""
    return os.environ.get("FSP_BODY", "") == "1"


def two_sensor_on():
    """Confirm needs two sensors on a multi-sensor kit. Off, one sensor confirms, which is the older rule."""
    return bool(CFG.get("two_sensor_confirm"))


def slew_on():
    """A sound turns the camera. Off, a cue is heard and the camera keeps its heading."""
    return bool(CFG.get("camera_slew"))


def body_vector(env):
    """Fixed record of the body this episode is. Missing sensors are zeros. Appended to every candidate."""
    c = env.c
    kit = set(env.kit)
    present = [1.0 if s in kit else 0.0 for s in BODY_SENSORS]
    fov = float(env._fov()) / 180.0
    eye = float((c.get("relief") or {}).get("eye_m", 1.0)) / 2.0
    speeds = [v[0] for v in (c.get("surfaces") or {}).values() if v]
    cap = c.get("v_cap")
    top = float(cap if cap else (max(speeds) if speeds else 0.5)) / 2.0
    mic_n = float(c.get("mic_count") or (4.0 if "mics" in kit else (1.0 if "mic1" in kit else 0.0)))
    wh = float(c.get("battery_wh", 133.0)) / 300.0
    fleet = float(env.n) / 6.0
    thermal = 1.0 if c.get("thermal") else 0.0
    return np.asarray(present + [fov, eye, top, mic_n / 4.0, wh, fleet, thermal], np.float32)
REFRESH_S = 120.0     # a fence point watched less than this long ago is still fresh: looking again is a re-watch, not new watching
WATCH_P = 0.4         # coverage refresh is gradual in P(detect); this only marks when a point counts as watched in the gap log
REF_FENCE_M = 11 * 4 * 4 * 5.0   # fence length of the default 48 x 48 site: intruders arrive at intruder_rate_per_h per this much fence
TEACHER = None       # train.py sets policy_loop: the residual prior's pick comes from this policy (default: policy_target)
NAV = None           # train.py sets navigate.apply with the learned model: the risk believed before driving comes from it
PRIOR = False         # train.py sets True: every Patrol adds the rule's pick as a last input column (residual policy)
AUDIO_DEFAULT = None  # train.py sets {"listen": True} so every Patrol it builds (suite, scaling, telemetry) listens
SOURCES_AUDIO = {k: "assumed" for k in CFG["audio"]}
SURF = list(CFG["surfaces"])
_SPEED_STATE = {"scaled": None, "blurred_from": None}

def _speed_model():
    """FSP_SPEED=1.25 is the faster patrol from the spec sweep: surface speed and draw scale, and the camera loses 5% for blur.

    Called again after a detector recall overwrites camera.p, so the blur still applies to the measured recall.
    """
    raw = os.environ.get("FSP_SPEED")
    if not raw:
        return
    sp = float(raw)
    if sp != 1 and _SPEED_STATE["scaled"] != sp:
        CFG["surfaces"] = {k: (a * sp, b * sp, c_) for k, (a, b, c_) in CFG["surfaces"].items()}
        _SPEED_STATE["scaled"] = sp
    if sp > 1:
        cam = CFG["sensors"]["camera"]
        p = tuple(cam["p"])
        lights = dict(cam.get("p_light") or {})
        mark = (p, tuple(sorted(lights.items())))
        if _SPEED_STATE["blurred_from"] != mark:
            new = (min(0.99, round(p[0] * 0.95, 4)), min(0.99, round(p[1] * 0.95, 4)))
            lights = {k: min(0.99, round(float(v) * 0.95, 4)) for k, v in lights.items()}
            CFG["sensors"]["camera"] = dict(cam, p=new, p_light=lights or cam.get("p_light"))
            _SPEED_STATE["blurred_from"] = (new, tuple(sorted(lights.items())))

_speed_model()

# Field calibration (optional, private): a JSON file kept off the repo, {"source", "measured", "cfg": {...}}.
# field_check.py compares the sim with and without it. FSP_FIELD_SIM=<file> merges its cfg into CFG at import, so every
# Site, Patrol, training run and sweep in the process runs as fielded (FSP_FIELD alone does not: training stays as
# assumed). Its numbers come from a robot's own logs and stay on the machines that hold them; the repo carries only the model. Keys it may set beyond the existing ones:
#   camera_px: {"f_px", "person_m", "px50", "hill", "looks"} -- detection chance from the person's height in pixels at the
#              detector's input (a Hill curve in px: half at px50), over `looks` effectively independent frames of one stop. Replaces the
#              flat per-look P inside a fixed camera range: far people are small, and small people are missed.
#   look_s:    seconds a rover stands still at each node to look (the robot's checkpoint dwell); costs time and idle power.
#   v_cap:     the robot's speed cap in m/s; no surface is driven faster.
#   relief.eye_m below 0.6: tall grass and banks block the camera's and lidar's line of sight.
FIELD = None


def _merge(a, b):
    for k, v in b.items():
        if isinstance(v, dict) and isinstance(a.get(k), dict):
            _merge(a[k], v)
        else:
            a[k] = v


def _set(d, dotted, v):
    ks = dotted.split("."); x = d
    for k in ks[:-1]:
        x = x.setdefault(k, {})
    x[ks[-1]] = v


def _get(d, dotted, default=None):
    x = d
    for k in dotted.split("."):
        if not isinstance(x, dict) or k not in x:
            return default
        x = x[k]
    return x


def field_cfg(F, rng=None):
    """The cfg overlay a field calibration file asks for. Two parts, both optional:
      cfg     plain values, merged as they are;
      params  [{"key": "camera_px.f_px", "value": 360, "range": [270, 450], "source": "measured" | "reported" | "extrapolated", "how": ...}]
              one entry per uncertain number. Without rng each takes its value; with rng each is drawn uniformly from its range,
              so a sweep over sites also sweeps what is not known for sure (field_check.py does this)."""
    out = json.loads(json.dumps(F.get("cfg", {})))
    for p in F.get("params", []):
        v = p["value"]
        if rng is not None and p.get("range"):
            lo, hi = p["range"]; v = float(rng.uniform(lo, hi))
        _set(out, p["key"], v)
    return out


def load_field(path, cfg=CFG):
    """Merge a field calibration file into cfg (in place), at its central values. Returns the file's contents."""
    global FIELD
    F = json.load(open(path)); _merge(cfg, field_cfg(F)); FIELD = {k: v for k, v in F.items() if k not in ("cfg",)}
    return F


if os.environ.get("FSP_FIELD_SIM") and os.path.exists(os.environ["FSP_FIELD_SIM"]):
    load_field(os.environ["FSP_FIELD_SIM"])


def cam_px_p(cp, d_m):
    """P(one stop alerts on a person d_m away): per-frame chance from the person's pixel height at the detector,
    pf = 1 / (1 + (px50 / px) ** hill), over cp['looks'] effectively independent frames of the stop."""
    px = cp["person_m"] * cp["f_px"] / max(float(d_m), 0.5)
    pf = 1.0 / (1.0 + (cp["px50"] / px) ** cp["hill"])
    return 1.0 - (1.0 - pf) ** cp["looks"]


def cam_px_range(cp, floor=0.03):
    """Distance in m beyond which one stop alerts less than `floor` of the time."""
    pf = 1.0 - (1.0 - floor) ** (1.0 / cp["looks"]); px = cp["px50"] * (pf / (1.0 - pf)) ** (1.0 / cp["hill"])
    return cp["person_m"] * cp["f_px"] / max(px, 1.0)


def _angdiff(a, b):
    return abs((a - b + 180.0) % 360.0 - 180.0)


class Site:
    """A seeded synthetic site on a grid: obstacles, surfaces, a node graph, perimeter segments, chargers, key spots."""
    cam_fall = cam_key_fall = None   # set only under a field camera model (camera_px)

    def __init__(self, seed, cfg=CFG, layout="v1", n_chargers=2, n_keys=3, terrain=0, ground=None, season=None):
        """layout v1: the original generator. v2: also internal fence lines with gaps (blind corners), and the caller
        picks the number of docks and key spots. Both are seeded; no real site is used."""
        r = np.random.default_rng(seed); G = cfg["grid"]; self.cfg = cfg; self.G = G; self.seed, self.layout = seed, layout
        surf = np.full((G, G), SURF.index("grass")); obst = np.zeros((G, G), bool)
        A = (G / 48) ** 2; n_ = lambda lo, hi: r.integers(max(1, round(lo * A)), max(2, round(hi * A)))   # a larger site has more of everything
        for _ in range(n_(3, 7)):   # buildings
            w, h = r.integers(3, 8, 2); x, y = r.integers(6, G - 6 - w), r.integers(6, G - 6 - h)
            obst[y:y + h, x:x + w] = True
        for _ in range(r.integers(2, 4) if A <= 1 else n_(2, 4) // max(1, round(A ** .5))):   # roads (they span the site: grow with its side)
            if r.random() < .5:
                y = r.integers(4, G - 4); surf[y:y + 2, 3:G - 3] = SURF.index("asphalt")
            else:
                x = r.integers(4, G - 4); surf[3:G - 3, x:x + 2] = SURF.index("asphalt")
        for _ in range(n_(4, 9)):   # paving, tall grass and banks
            k = r.choice(["paving", "tall_grass", "bank"]); w, h = r.integers(3, 9, 2); x, y = r.integers(2, G - 2 - w), r.integers(2, G - 2 - h)
            surf[y:y + h, x:x + w] = SURF.index(k)
        road = surf == SURF.index("asphalt")   # kerbs along roads, with gaps
        edge = road & ~np.roll(road, 1, 0) | road & ~np.roll(road, -1, 0)
        gaps = r.random((G, G)) < .25
        surf[edge & ~gaps] = SURF.index("kerb")
        if layout == "v2":
            r2 = np.random.default_rng(seed + 50021)
            for _ in range(int(r2.integers(1, 4)) if A <= 1 else int(r2.integers(max(1, round(A)), max(2, round(3 * A))))):   # internal fence lines with one gap: blind corners and choke points
                if r2.random() < .5:
                    y = int(r2.integers(10, G - 10)); x0, x1 = sorted(r2.integers(4, G - 4, 2)); g = int(r2.integers(x0, max(x0 + 1, x1)))
                    obst[y, x0:x1] = True; obst[y, max(x0, g - 2):g + 2] = False
                else:
                    x = int(r2.integers(10, G - 10)); y0, y1 = sorted(r2.integers(4, G - 4, 2)); g = int(r2.integers(y0, max(y0 + 1, y1)))
                    obst[y0:y1, x] = True; obst[max(y0, g - 2):g + 2, x] = False
        self.terrain = int(terrain)
        if self.terrain:   # terrain irregularities on their own random stream: level 0 sites are unchanged
            T = cfg["terrain"]; r3 = np.random.default_rng(seed + 77017)
            for _ in range(int(round(T["patches_per_level"] * self.terrain * A))):
                k = str(r3.choice(["rubble", "rubble", "bank", "tall_grass"])); w, h = r3.integers(2, 7, 2); x, y = r3.integers(2, G - 2 - w), r3.integers(2, G - 2 - h)
                surf[y:y + h, x:x + w] = SURF.index(k)
            surf[(r3.random((G, G)) < T["scatter_per_level"] * self.terrain) & (surf != SURF.index("asphalt"))] = SURF.index("rubble")
        self.ground = ground if ground in ("sand", "mud", "snow") else None
        self.season = season
        if self.ground:   # own stream: a site that does not ask for this ground is unchanged
            rg = np.random.default_rng(seed + 88011)
            for _ in range(6):
                w, h = rg.integers(4, 12, 2); x, y = rg.integers(2, max(3, G - 2 - int(w))), rg.integers(2, max(3, G - 2 - int(h)))
                surf[int(y):int(y) + int(h), int(x):int(x) + int(w)] = SURF.index(self.ground)
        if season == "winter":
            rg = np.random.default_rng(seed + 88021)
            grass = surf == SURF.index("grass")
            surf[grass & (rg.random((G, G)) < 0.45)] = SURF.index("snow")
        obst[:2, :] = obst[-2:, :] = obst[:, :2] = obst[:, -2:] = True   # fence band
        self.surf, self.obst = surf, obst
        self.h = self._relief(seed, G, A, surf) if cfg.get("relief") else None
        if self.h is not None:   # a rover on a steep spot: its camera shakes (per node, used by Patrol._p)
            gy, gx = np.gradient(self.h, cfg["cell_m"]); self.grade = np.hypot(gy, gx)
        step = 3; pts = [(y, x) for y in range(3, G - 3, step) for x in range(3, G - 3, step) if not obst[y, x]]
        self.nodes = np.array(pts); idx = {p: i for i, p in enumerate(pts)}
        self.nbr = [[] for _ in pts]; self.edge = {}
        for i, (y, x) in enumerate(pts):
            for dy in (-step, 0, step):
                for dx in (-step, 0, step):
                    j = idx.get((y + dy, x + dx))
                    if j is None or j == i:
                        continue
                    line = self._line((y, x), (y + dy, x + dx))
                    if any(obst[a, b] for a, b in line):
                        continue
                    e_ = self._edge_cost(line, (y, x))
                    if e_ is None:   # too steep to drive: no edge
                        continue
                    self.nbr[i].append(j); self.edge[(i, j)] = e_
        self._keep_largest()
        # perimeter segments: points along the inner fence line. A ground the caller asked for may inset that ring.
        inset = int(np.random.default_rng(seed + 88031).integers(1, 4)) if self.ground else 0
        if inset:
            y0, x0 = 2 + inset, 2 + inset; y1, x1 = G - 3 - inset, G - 3 - inset
            ring = [(y0, x) for x in range(x0, max(x0 + 1, x1), 4)] + [(y, x1) for y in range(y0, max(y0 + 1, y1), 4)] + [(y1, x) for x in range(x1, x0, -4)] + [(y, x0) for y in range(y1, y0, -4)]
        else:
            ring = [(2, x) for x in range(2, G - 2, 4)] + [(y, G - 3) for y in range(2, G - 2, 4)] + [(G - 3, x) for x in range(G - 3, 1, -4)] + [(y, 2) for y in range(G - 3, 1, -4)]
        self.segs = np.array(ring)
        self.vis_seg = self._visibility(self.segs, cfg["see_m"])
        free = [i for i in range(len(self.nodes))]
        self.chargers = list(r.choice(free, size=2, replace=False))[:n_chargers] if layout == "v1" else list(r.choice(free, size=n_chargers, replace=False))
        self.keys = self.nodes[r.choice(free, size=3, replace=False)] if layout == "v1" else self.nodes[r.choice(free, size=n_keys, replace=False)]
        self.inside = self.seg_ok = None
        if cfg.get("geofence_m"):   # only nodes within the box round a dock can be driven to; fence seen only from outside is out of reach
            d = np.abs(self.nodes[:, None, :] - self.nodes[self.chargers][None, :, :]).max(2).min(1) * cfg["cell_m"]
            self.inside = inside = d <= cfg["geofence_m"]
            self.nbr = [[j for j in nb if inside[i] and inside[j]] for i, nb in enumerate(self.nbr)]
            self.edge = {k: v for k, v in self.edge.items() if inside[k[0]] and inside[k[1]]}
            self.seg_ok = self.vis_seg[inside].any(0)
        self.fence_m = len(ring) * 4 * cfg["cell_m"]   # perimeter length the segments stand for
        cp = cfg.get("camera_px"); rng = {k: v["range"] for k, v in cfg["sensors"].items()}
        if cp:   # pixels on target decide the camera's reach, not a fixed range
            rng["camera"] = min(rng["camera"], cam_px_range(cp))
        self.vis_key = self._visibility(self.keys, min(cfg["key_m"], rng["camera"]) if cp else cfg["key_m"])
        self.hear_seg = self._within(self.segs, cfg["mic_m"])
        self.cover = {k: (self._visibility(self.segs, rng[k]) if v["los"] else self._within(self.segs, rng[k])) for k, v in cfg["sensors"].items()}
        self.cam_fall = self.cam_key_fall = None
        if cp:   # per node and target: the share of the camera's near-range chance left at that distance
            def fall(T, V):
                F = np.zeros(V.shape)
                for a_, b_ in zip(*np.nonzero(V)):
                    F[a_, b_] = cam_px_p(cp, math.dist(self.nodes[a_], T[b_]) * cfg["cell_m"])
                return F
            self.cam_fall = fall(self.segs, self.cover["camera"]); self.cam_key_fall = fall(self.keys, self.vis_key)
        self.dist_charger = self._dijkstra(self.chargers)
        if NAV is not None:
            NAV(self)

    def _line(self, a, b):
        n = max(abs(b[0] - a[0]), abs(b[1] - a[1])) * 2 + 1
        return {(int(round(a[0] + (b[0] - a[0]) * t)), int(round(a[1] + (b[1] - a[1]) * t))) for t in np.linspace(0, 1, n)}

    def _relief(self, seed, G, A, surf):
        """Height map in metres on its own random stream: fractal hills, mounds, ditches; roads smoothed."""
        R = self.cfg["relief"]; lv = min(self.terrain, len(R["amp_m"]) - 1); r = np.random.default_rng(seed + 31337)
        def octave(cells):
            n = max(2, int(G / cells) + 2); z = r.standard_normal((n, n)); xs = np.linspace(0, n - 1, G)
            zi = np.array([np.interp(xs, np.arange(n), row) for row in z]); return np.array([np.interp(xs, np.arange(n), col) for col in zi.T]).T
        h = octave(14) + 0.5 * octave(6) + 0.25 * octave(3)
        h = (h - h.mean()) / (np.ptp(h) or 1.0) * R["amp_m"][lv]
        yy, xx = np.mgrid[0:G, 0:G]
        for _ in range(int(round(R["mounds_per_level"][lv] * A))):
            cy, cx, rad = r.uniform(4, G - 4), r.uniform(4, G - 4), r.uniform(1.5, 4.5)
            h += r.uniform(0.6, 1.2) * R["amp_m"][lv] * 0.25 * np.exp(-((yy - cy) ** 2 + (xx - cx) ** 2) / (2 * rad ** 2))
        for _ in range(int(round(R["ditches_per_level"][lv] * A))):   # a drainage ditch or a rut line: narrow, steep-sided
            y0, x0, ang, L = r.uniform(4, G - 4), r.uniform(4, G - 4), r.uniform(0, np.pi), r.uniform(8, 25)
            d = np.abs((yy - y0) * np.cos(ang) - (xx - x0) * np.sin(ang)); along = (yy - y0) * np.sin(ang) + (xx - x0) * np.cos(ang)
            h -= r.uniform(*R["ditch_m"]) * np.exp(-(d / 0.9) ** 2) * ((along > 0) & (along < L))
        road = surf == SURF.index("asphalt")
        if road.any():   # roads are graded: replace them by a local mean
            k = 3; pad = np.pad(h, k, mode="edge"); sm = sum(pad[k + dy:k + dy + G, k + dx:k + dx + G] for dy in range(-k, k + 1) for dx in range(-k, k + 1)) / (2 * k + 1) ** 2
            h = np.where(road, sm, h)
        return h

    def _ordered(self, line, a):
        return sorted(line, key=lambda q: (q[0] - a[0]) ** 2 + (q[1] - a[1]) ** 2) if a is not None else sorted(line)

    def _edge_cost(self, line, a=None):
        c = self.cfg; L = math.dist(*[min(line), max(line)]) * c["cell_m"] or c["cell_m"]
        pts = self._ordered(line, a); per = L / max(1, len(pts) - 1) if len(pts) > 1 else L; t = e = 0.0; p_ok = p_ok0 = 1.0
        H = getattr(self, "h", None); R = c.get("relief")
        for k_, (y, x) in enumerate(pts):
            v, w, s = c["surfaces"].get(SURF[self.surf[y, x]]) or c["surfaces"].get("grass") or (0.5, 30.0, 0.01); s0 = s
            if c.get("v_cap"):
                v = min(v, c["v_cap"])
            if H is not None and R and k_:   # slope from the previous point: uphill slows and costs, steep is risky, too steep is a wall
                py, px = pts[k_ - 1]; dh = float(H[y, x] - H[py, px]); g = dh / per
                if abs(g) > R["max_grade"]:
                    return None
                v = v * (1 - min(0.75, 2.5 * max(0.0, g))) * (0.8 if g < -R["steep_grade"] else 1.0)
                if dh > 0:
                    e += R["mass_kg"] * 9.81 * dh / R["eta"] / 3600
                if abs(g) > R["steep_grade"]:
                    s = s + R["steep_stuck_per_100m"] * (abs(g) - R["steep_grade"]) / (R["max_grade"] - R["steep_grade"])
            dt = per / v; t += dt; e += (w + c["idle_w"]) * dt / 3600; p_ok *= (1 - min(0.95, s)) ** (per / 100); p_ok0 *= (1 - min(0.95, s0)) ** (per / 100)
        # p_stuck0: what the map alone says (surface type); slopes, ruts and ditches only show once a rover drives there (IMU)
        return {"t": t, "wh": e, "p_stuck": 1 - p_ok, "p_stuck0": 1 - p_ok0, "m": L, "climb_m": float(max(0.0, H[pts[-1]] - H[pts[0]])) if H is not None else 0.0}

    def _keep_largest(self):
        n = len(self.nodes); seen = [-1] * n; comp = 0
        for s in range(n):
            if seen[s] >= 0:
                continue
            st = [s]; seen[s] = comp
            while st:
                u = st.pop()
                for v in self.nbr[u]:
                    if seen[v] < 0:
                        seen[v] = comp; st.append(v)
            comp += 1
        big = np.bincount(seen).argmax(); keep = [i for i in range(n) if seen[i] == big]; m = {o: k for k, o in enumerate(keep)}
        self.nodes = self.nodes[keep]
        self.edge = {(m[i], m[j]): v for (i, j), v in self.edge.items() if i in m and j in m}
        self.nbr = [[m[j] for j in self.nbr[o] if j in m] for o in keep]

    def _visibility(self, targets, rng_m):
        V = np.zeros((len(self.nodes), len(targets)), bool); c = self.cfg["cell_m"]
        low = {SURF.index("tall_grass"), SURF.index("bank")} if (self.cfg.get("relief") or {}).get("eye_m", 1.0) < 0.6 else set()
        for i, p in enumerate(self.nodes):
            for k, q in enumerate(targets):
                if math.dist(p, q) * c > rng_m:
                    continue
                ln = self._line(tuple(p), tuple(q))
                if any(self.obst[a, b] for a, b in ln if (a, b) != tuple(q) and not (a < 2 or b < 2 or a >= self.G - 2 or b >= self.G - 2)):
                    continue
                if low and any(self.surf[a, b] in low for a, b in ln if (a, b) not in (tuple(p), tuple(q))):   # a low camera sees into the grass, not over it
                    continue
                V[i, k] = self._terrain_clear(tuple(p), tuple(q), ln)
        return V

    def _terrain_clear(self, p, q, ln):
        """Line of sight over the ground: from the sensor (eye height) to a person's head at the target."""
        H = getattr(self, "h", None)
        if H is None:
            return True
        R = self.cfg["relief"]; G = self.G; cl = lambda y, x: (min(G - 1, max(0, y)), min(G - 1, max(0, x)))
        z0 = H[cl(*p)] + R["eye_m"]; z1 = H[cl(*q)] + R["target_m"]; D = math.dist(p, q) or 1.0
        for a, b in ln:
            if (a, b) in (p, q):
                continue
            f = math.dist(p, (a, b)) / D
            if H[cl(a, b)] > z0 + (z1 - z0) * f:
                return False
        return True

    def _within(self, targets, rng_m):
        c = self.cfg["cell_m"]
        return np.array([[math.dist(p, q) * c <= rng_m for q in targets] for p in self.nodes])

    def _dijkstra(self, srcs):
        import heapq
        d = np.full(len(self.nodes), np.inf); h = []
        for s in srcs:
            d[s] = 0; heapq.heappush(h, (0, s))
        while h:
            du, u = heapq.heappop(h)
            if du > d[u]:
                continue
            for v in self.nbr[u]:
                w = self.edge[(v, u)]["wh"]
                if du + w < d[v]:
                    d[v] = du + w; heapq.heappush(h, (d[v], v))
        return d   # Wh needed to reach the nearest charger


LOCATE_M = 30.0
# Source strength at 1 m, ASSUMED. The robot never sees the class. It hears a level,
# assumes a normal source, and keeps the nearest of 12, 30 and 60 m.
_SOURCE_DB = {"quiet": 70.0, "normal": 82.0, "loud": 94.0}
_NOMINAL_DB = 82.0


def estimate_band(true_loud, distance_m, noise_db, source_shift_db=0.0):
    """Coarse range from received level. Noise is in dB. The true distance is not returned.

    source_shift_db moves the physical source levels and leaves the robot's normal-source
    assumption where it is. A shift of 6 dB is enough to change the band.
    """
    source = _SOURCE_DB.get(true_loud, _NOMINAL_DB) + float(source_shift_db)
    level = source - 20.0 * math.log10(max(float(distance_m), 1.0)) + float(noise_db)
    guessed = 10 ** ((_NOMINAL_DB - level) / 20.0)
    if guessed < math.sqrt(12.0 * 30.0):
        return "quiet", 12.0
    if guessed < math.sqrt(30.0 * 60.0):
        return "normal", 30.0
    return "loud", 60.0


def _ray(doa_deg):
    rad = math.radians(float(doa_deg))
    return math.sin(rad), math.cos(rad)


def _crossing(a_xy, a_doa, b_xy, b_doa):
    """Where two forward rays meet. Parallel rays and crossings behind either array return nothing."""
    adx, ady = _ray(a_doa)
    bdx, bdy = _ray(b_doa)
    dot = min(1.0, abs(adx * bdx + ady * bdy))
    if math.degrees(math.acos(dot)) < 15.0:
        return None
    det = adx * bdy - ady * bdx
    if abs(det) < 1e-9:
        return None
    ax, ay = a_xy
    bx, by = b_xy
    t = ((bx - ax) * bdy - (by - ay) * bdx) / det
    s = ((bx - ax) * ady - (by - ay) * adx) / det
    if t < 0 or s < 0:
        return None
    return (ax + t * adx, ay + t * ady)


def _bearing_sender(bearing):
    return bearing[3] if len(bearing) > 3 else None


def _pair_kind(a, b):
    """same_place is two samples from one spot. Those rays meet at the microphone."""
    moved = math.hypot(a[0][0] - b[0][0], a[0][1] - b[0][1])
    sa, sb = _bearing_sender(a), _bearing_sender(b)
    if sa is not None and sb is not None and sa != sb:
        return "two_senders"
    if moved < 1.0:
        return "same_place"
    return "one_sender_moved"


def crossing_kind(bearings, truth_xy, locate_m=LOCATE_M):
    """Kind of the closest crossing inside locate_m. None when no crossing lands."""
    best = None
    for i in range(len(bearings)):
        for j in range(i + 1, len(bearings)):
            hit = _crossing(bearings[i][0], bearings[i][1], bearings[j][0], bearings[j][1])
            if hit is None:
                continue
            err = math.hypot(hit[0] - truth_xy[0], hit[1] - truth_xy[1])
            if err <= locate_m and (best is None or err < best[0]):
                best = (err, _pair_kind(bearings[i], bearings[j]))
    return None if best is None else best[1]


def fix_method(bearings, truth_xy, locate_m=LOCATE_M):
    """How a fix was made. A crossing within locate_m wins. A band is used only when no crossing lands."""
    best_cross = None
    for i in range(len(bearings)):
        for j in range(i + 1, len(bearings)):
            hit = _crossing(bearings[i][0], bearings[i][1], bearings[j][0], bearings[j][1])
            if hit is None:
                continue
            err = math.hypot(hit[0] - truth_xy[0], hit[1] - truth_xy[1])
            if err <= locate_m and (best_cross is None or err < best_cross):
                best_cross = err
    if best_cross is not None:
        return "crossing", best_cross
    best_band = None
    for bearing in bearings:
        xy, doa, band = bearing[0], bearing[1], bearing[2]
        reach = {"quiet": 12.0, "normal": 30.0, "loud": 60.0}.get(band)
        if reach is None:
            continue
        dx, dy = _ray(doa)
        hit = (xy[0] + reach * dx, xy[1] + reach * dy)
        err = math.hypot(hit[0] - truth_xy[0], hit[1] - truth_xy[1])
        if err <= locate_m and (best_band is None or err < best_band):
            best_band = err
    if best_band is not None:
        return "band", best_band
    return None, None


def band_sensitivity(shift_db=6.0):
    """How often a ±dB error in the assumed source level changes the band or a within-30 m call."""
    out = {}
    for shift in (float(shift_db), -float(shift_db)):
        flips = calls = 0
        for loud in ("quiet", "normal", "loud"):
            for distance in (8.0, 12.0, 20.0, 30.0, 45.0, 60.0):
                _, base = estimate_band(loud, distance, 0.0)
                _, moved = estimate_band(loud, distance, 0.0, source_shift_db=shift)
                calls += 1
                if (abs(base - distance) <= LOCATE_M) != (abs(moved - distance) <= LOCATE_M):
                    flips += 1
        out[f"{shift:+.0f}"] = {"calls": calls, "locate_flips": flips}
    return out


SLEW_S = 3.0      # matches response.MENU slew latency; a post that already covers the segment needs this long to look


def fastest_eyes_s(env, seg):
    """Soonest a camera can be on this segment from the posts and robots already placed.

    A covering post costs the slew. A robot already on a covering node costs nothing.
    Otherwise the cost is the drive to the nearest covering node. None when no node can see it.
    """
    import heapq
    site = env.s
    cover = [int(n) for n in np.flatnonzero(site.cover["camera"][:, seg])]
    if not cover:
        return None
    targets = set(cover)
    best = None
    posts = [int(p["node"]) for p in (getattr(env, "posts", None) or [])
             if p.get("kind") == "camera" and int(p["node"]) in targets]
    if posts:
        best = SLEW_S
    for i in range(env.n):
        if env.stranded[i]:
            continue
        src = int(env.pos[i])
        if src in targets:
            return 0.0
        dist = {src: 0.0}
        heap = [(0.0, src)]
        found = None
        while heap:
            du, u = heapq.heappop(heap)
            if du != dist.get(u):
                continue
            if u in targets:
                found = du
                break
            for v in site.nbr[u]:
                nd = du + float(site.edge[(u, v)]["t"])
                if nd < dist.get(v, math.inf):
                    dist[v] = nd
                    heapq.heappush(heap, (nd, v))
        if found is not None:
            best = found if best is None else min(best, found)
    return None if best is None else float(best)


class Patrol:
    """Event-driven episode. obs(i) -> candidate features for rover i; step(i, a) -> reward. Candidates: neighbours + stay."""
    NF = 15

    def __init__(self, site, n_rovers=2, seed=0, mics=False, cfg=CFG, sensors=None, imu=True, telemetry=None, events=None, start_bat=1.0, audio=None, start_parked=None, start_nodes=None, radio="lte", hardware=None, posts=None, horizon_s=None, rate_h=None):
        _speed_model()   # if the launch asked for the faster patrol, blur the camera after a detector recall overwrites it
        if horizon_s is not None:
            cfg = dict(cfg); cfg["horizon_s"] = float(horizon_s)
        self.s, self.c, self.n = site, cfg, n_rovers
        self.posts = [dict(p) for p in (posts or [])]
        self.post_mics = ()
        self._rate_override = rate_h
        self.radio = radio or "lte"
        import comms as _comms
        self.hardware = tuple(hardware or _comms.ROVER)
        # events (fsp_patrol/scenarios.py): weather windows, faults, comms loss, a decoy cue, a quiet key-spot intruder.
        # They use their own random stream; with no events an episode is exactly the original one.
        self.events = list(events or []); self.re = np.random.default_rng(seed + 31337); self._spawned = set()
        self._red_wait = []
        kept = []
        for e in self.events:
            if e.get("kind") in ("charge_window", "gap_wait"):
                e = dict(e); e["deadline"] = float(e.get("t0", 0.0)) + float(e.get("wait_s", 7200.0)); self._red_wait.append(e)
            else:
                kept.append(e)
        self.events = kept
        # telemetry: a list that gets one dict per simulated sensor event. It draws from its own random stream, so the
        # episode (and every score) is identical with or without it.
        self.tel = telemetry; self.rt = np.random.default_rng(seed + 104729); self.odom = np.zeros(n_rovers); self.comms = ["lte"] * n_rovers
        self.kit = list(sensors) if sensors else ["camera", "radar", "lidar"] + (["mics"] if mics else [])
        self.mics = "mics" in self.kit; self.imu = imu
        self._seed = seed
        self.r = np.random.default_rng(seed); self.ri = np.random.default_rng(seed + 7919)   # intruders on their own stream: kits compare paired
        self.rw = np.random.default_rng(seed + 48011)   # wildlife only, so the learned policy and the loop stay paired
        self._srngs = {}
        self.t = 0.0; self.free_at = np.zeros(n_rovers)
        if start_nodes:
            import robot_brain as RB
            self.pos = np.array(RB.roster(start_nodes, n_rovers, site.chargers, len(site.nodes)))
        else:
            self.pos = np.array(self.r.choice(site.chargers, n_rovers))
        self.bat = np.full(n_rovers, cfg["battery_wh"] * start_bat)
        st = cfg.get("station")   # one off-grid station shared by the site's chargers (None: mains)
        self.station = {"wh": float(st["wh"]), "cap": float(st["wh"]), "eff": float(st.get("eff", 0.9)), "solar_w": float(st.get("solar_w", 0.0)), "t": 0.0, "min": float(st["wh"]), "denied_s": 0.0} if st else None
        self.known_pos = self.pos.copy()   # where the others are as the fleet last heard (frozen during a comms loss)
        self.still = np.ones(n_rovers, bool)   # standing (or stopped to look) at its last observation: hears without its own motors
        self.felt = set(); site._env = self   # route planning uses what this fleet knows about the ground   # route edges whose real roughness the fleet has felt (IMU while driving, shared), see risk()
        self.rate_h = cfg["intruder_rate_per_h"] * getattr(site, "fence_m", 0) / REF_FENCE_M if getattr(site, "fence_m", 0) else cfg["intruder_rate_per_h"]
        if self._rate_override is not None:
            self.rate_h = float(self._rate_override)
        self.gaps = None   # set to a list per segment (record_gaps) to collect revisit gaps for the attacker analysis
        self.path = None   # set to a list to collect (rover, from node, to node) decisions for the route-entropy metric
        self.rb = np.random.default_rng(seed + 271828); self.blocks = {}; site._blocked = set()   # unexpected blocked routes (terrain >= 1)
        self.block_rate = cfg["terrain"]["blocks_per_h"][min(2, getattr(site, "terrain", 0))] if getattr(site, "terrain", 0) else 0.0
        self.stuck_until = np.zeros(n_rovers); self.stranded = np.zeros(n_rovers, bool)
        self.last_seen = np.zeros(len(site.segs)); self.key_seen = np.zeros(len(site.keys))
        self.local_seen = np.zeros((n_rovers, len(site.segs)))   # what each rover has seen itself; used when the link is down
        self.intr = []; self._next_intr = self.ri.exponential(3600 / self.rate_h) if self.rate_h else float("inf")
        self.stats = {"intruders": 0, "detected": 0, "heard": 0, "ttd": [], "stuck": 0, "stranded": 0, "stale_area": 0.0, "key_area": 0.0, "m": 0.0,
                      "by_sensor": {k: 0 for k in self.kit}, "confirmed": 0, "false_alerts": 0, "false_confirmed": 0,
                      "scored_eyes": [], "eyes_floor": [], "pages": [], "team_alerts": 0,
                      "wh": 0.0, "key_gap_max": 0.0, "key_stale_area": 0.0, "detours": 0, "blocks": 0, "key_intruders": 0, "key_caught": 0, "decoys": 0, "decoys_cleared": 0,
                      # how the fleet spends itself: fence metres freshly watched, re-watched while still fresh (by itself or
                      # by another rover), time moving / standing / charging, energy moving / standing / sensors, spacing
                      "fresh_m": 0.0, "rewatch_self_m": 0.0, "rewatch_other_m": 0.0, "moving_t": 0.0, "standing_t": 0.0, "charging_t": 0.0,
                      "wh_moving": 0.0, "wh_standing": 0.0, "wh_sensors": 0.0, "spacing": [],
                      "scripted_intruders": 0, "scripted_detected": 0}
        self.last_by = np.full(len(site.segs), -1); self.last_watch = np.full(len(site.segs), -1e9)   # who watched each point last, and when
        self.heading = np.zeros(n_rovers); self.rf = np.random.default_rng(seed + 99991)   # where each camera points; refusals on their own stream
        self.stats.update({"refusals": 0, "turn_s": 0.0})
        # listening mode: audio=None takes AUDIO_DEFAULT; False forces the original episode; a dict turns on the camera field
        # of view, sentinel power and (with "listen" and mics in the kit) audio cues, slewing and investigating. All its
        # random draws use their own stream, so the two arms of an ablation share layout, intruders and arrivals.
        audio = AUDIO_DEFAULT if audio is None else (audio or None)
        self.au = audio is not None; self.listen = bool(self.au and audio.get("listen") and "mics" in self.kit)
        self.prior = bool(PRIOR); self._nf_base = Patrol.NF + (listening_nf() if self.au else 0)
        self.NF = Patrol.NF + (listening_nf() if self.au else 0)
        if self.au:
            self.A = cfg["audio"]; self.ra = np.random.default_rng(seed + 65537); self.heading = np.zeros(n_rovers); self.parked = np.zeros(n_rovers, bool)
            self.stats.update({"cue_s": [], "located_s": [], "located_alerts": 0, "audio_led": 0, "audio_led_night": 0, "audio_led_occluded": 0, "audio_led_out_of_fov": 0, "audio_led_beyond_camera": 0,
                               "false_cues": 0, "false_investigations": 0, "false_cue_clears": 0, "handoffs": 0, "handoff_s": [], "parked_handoff_s": [],
                               "slew_looks": 0, "slew_confirms": 0, "slew_misses": 0,
                               "parked_s": 0.0, "parked_wh": 0.0, "moving_s": 0.0, "moving_wh": 0.0, "parked_detections": 0, "ear_area": 0.0,
                               "heard_by_distance": [], "seen_by_distance": [],
                               "alert_s": [], "eyes_s": [], "cross_m": [], "responses": [],
                               "moment_detect_s": [], "moment_alert_s": [], "moment_eyes_s": [], "moment_cross_m": [], "moment_parked": 0})
            self.orders = {}
            self.hold_park = set()
            for i in start_parked or []:
                if 0 <= int(i) < n_rovers:
                    self.parked[int(i)] = True
                    self.hold_park.add(int(i))
            site.__dict__.setdefault("seg_m", np.linalg.norm(site.nodes[:, None, :] - site.segs[None, :, :], axis=2) * cfg["cell_m"])
        self.site_runtime = None
        if self.au and sitebrain_enabled():
            from site_runtime import SiteRuntime
            self.site_runtime = SiteRuntime(self)
        for i in range(n_rovers):
            self._observe(i)

    # ---- listening helpers (only used when self.au)
    def _noise(self):
        rf, ff = 1.0, 1.0
        for k in ("rain", "wind", "generator", "animals"):
            if self._on(k):
                rf *= self.A["noise_range"].get(k, 1.0); ff += self.A["noise_fa"].get(k, 1.0) - 1.0
        return rf, ff

    def risk(self, u, v, e=None):
        """The stuck risk a rover believes for the edge u-v. terrain_memory: "imu" (default) knows the surface type from the
        map and learns slopes and rough patches once any rover has driven the edge (IMU vibration and tilt, shared with the
        fleet); "none" never learns; "oracle" knows everything (the sim's old behaviour)."""
        e = e or self.s.edge.get((u, v)) or {}; mode = self.c.get("terrain_memory", "imu")
        if mode == "oracle" or (u, v) in self.felt or u == v:
            return e.get("p_stuck", 0.0)
        return e.get("p_stuck0", e.get("p_stuck", 0.0))

    def _ears(self, i):
        only = getattr(self, "ear_rovers", None)
        if only is not None and i not in only:
            return False
        return self.listen and not self._on("mic_dead", i)

    def _ear_pose(self, i):
        if hasattr(self, "capture_position"):
            return self.capture_position(i)
        return self.s.nodes[self.pos[i]]

    def _ear_reach(self, i, loud, rf):
        reach = self.A["range_m"].get(loud, self.A["range_m"]["normal"]) * rf
        if not self.parked[i] and not self.still[i]:
            reach *= self.A.get("moving_ear", 0.6)
        return reach

    def _ears_covering(self, seg, loud):
        """How many arrays are inside hearing range of one fence segment right now."""
        rf, _ = self._noise()
        n = 0
        for i in range(self.n):
            if self.stranded[i] or not self._ears(i):
                continue
            d = float(np.linalg.norm(self.s.segs[seg] - self._ear_pose(i))) * self.c["cell_m"]
            if d <= self._ear_reach(i, loud, rf):
                n += 1
        base = self.A["range_m"].get(loud, self.A["range_m"]["normal"]) * rf
        for node in getattr(self, "post_mics", ()) or ():
            d = float(np.linalg.norm(self.s.segs[seg] - self.s.nodes[int(node)])) * self.c["cell_m"]
            if d <= base:
                n += 1
        return n

    def _note_ear_overlap(self):
        """Share of the fence that two or more arrays can hear at this instant."""
        rf, _ = self._noise()
        bands = self.A["range_m"]
        poses = []
        for i in range(self.n):
            if self.stranded[i] or not self._ears(i):
                continue
            reach = {name: self._ear_reach(i, name, rf) for name in bands}
            poses.append((self._ear_pose(i), reach))
        for node in getattr(self, "post_mics", ()) or ():
            reach = {name: bands[name] * rf for name in bands}
            poses.append((self.s.nodes[int(node)], reach))
        nseg = int(len(self.s.segs))
        if nseg == 0 or not poses:
            return
        names = list(bands)
        dist = np.linalg.norm(self.s.segs[:, None, :] - np.asarray([p for p, _ in poses], float)[None, :, :], axis=2) * self.c["cell_m"]
        reach = np.asarray([[item[1][name] for item in poses] for name in names], float)
        ge2 = {name: float(np.mean(np.sum(dist <= reach[k][None, :], axis=1) >= 2)) for k, name in enumerate(names)}
        st = self.stats
        st["overlap_samples"] = st.get("overlap_samples", 0) + 1
        acc = st.setdefault("overlap_ge2", {name: 0.0 for name in bands})
        for name in names:
            acc[name] = acc.get(name, 0.0) + ge2[name]

    def _fov(self):
        """The camera's horizontal field of view in degrees: from the camera model's focal length and image width when the
        field calibration gives both, else camera_view.fov_deg."""
        cp = self.c.get("camera_px") or {}
        if cp.get("width_px") and cp.get("f_px"):
            return 2 * math.degrees(math.atan(cp["width_px"] / 2 / cp["f_px"]))
        return (self.c.get("camera_view") or {}).get("fov_deg", 110.0)

    def _cam_masks(self, i, v):
        """Fence points and key spots inside the camera's view from node v at the rover's heading; (None, None) when it
        sees every way (camera_view "all" or "round", or a listening episode, which has its own field of view)."""
        mode = (self.c.get("camera_view") or {}).get("mode", "all")
        # listen_narrows_camera is the old ablation: only the listening arm loses the all-round view.
        # Leave it off to add ears to the same camera the silent arm uses.
        if mode in ("all", "round") or (self.au and self.c.get("listen_narrows_camera", True)):
            return None, None
        s = self.s; h = self.heading[i]; half = self._fov() / 2; y, x = s.nodes[v]
        f = lambda P: np.abs((np.degrees(np.arctan2(P[:, 1] - x, P[:, 0] - y)) - h + 180) % 360 - 180) <= half
        return f(s.segs), f(s.keys)

    def _known_seen(self, i):
        """Coverage this rover is allowed to use. During a link drop it only has what it saw itself."""
        if self.events and self._on("comms_loss"):
            return self.local_seen[i]
        return self.last_seen

    def _aim(self, i, v, b):
        """A checkpoint's heading: the direction from node v whose view holds the most stale fence (weighted by the chance of
        seeing it there). b, the way the rover drove in, when it sees no fence from v."""
        s = self.s; idx = np.flatnonzero(s.cover["camera"][v])
        if not len(idx):
            return b
        y, x = s.nodes[v]; brg = np.degrees(np.arctan2(s.segs[idx, 1] - x, s.segs[idx, 0] - y)); half = self._fov() / 2
        w = (self.t - self._known_seen(i)[idx]) * (s.cam_fall[v, idx] if s.cam_fall is not None else 1.0) + 1e-6
        sc = [w[np.abs((brg - h + 180) % 360 - 180) <= half].sum() for h in brg]
        return float(brg[int(np.argmax(sc))])

    def _turns(self, i, u, v):
        """Seconds spent turning and waiting on the way from u to v and at the stop there (motion, camera_view), and where the
        camera then points. Zero with the defaults (turns free, no waits, sees every way)."""
        c = self.c; M = c.get("motion") or {}; mode = (c.get("camera_view") or {}).get("mode", "all")
        tdps, w = M.get("turn_dps"), float(M.get("wait_s") or 0.0)
        b = self._bearing_nodes(u, v); sec = w   # the wait after the move
        turn = _angdiff(self.heading[i], b)
        if turn > 1.0:   # turn on the spot towards the next point, then wait for the vehicle to report it done
            sec += (turn / tdps if tdps else 0.0) + w
        h = b
        if mode == "aimed" and not self.au:   # face the checkpoint's heading
            h = self._aim(i, v, b); t2 = _angdiff(b, h)
            if t2 > 1.0:
                sec += (t2 / tdps if tdps else 0.0) + w
        elif mode == "round":   # a full turn looking all round: four quarter turns, each waited for
            sec += (360.0 / tdps if tdps else 0.0) + 4 * w
        if not self.au or not self.c.get("listen_narrows_camera", True):
            self.heading[i] = h
        self.stats["turn_s"] += sec
        return sec

    def _fov_ok(self, i, seg):
        """The camera this body is wearing. Listening uses that field of view, not a fixed 110 degrees."""
        return _angdiff(self._bearing(i, seg), self.heading[i]) <= self._fov() / 2

    def _profile_factor(self, profile, sensor):
        """How hard this arrival is to see. A crawl is small. A vehicle returns more. A drone is above the ground sensors."""
        if profile == "crawl":
            return 0.35
        if profile == "vehicle" and sensor in ("radar", "lidar", "camera"):
            return 1.25
        if profile == "drone" and sensor != "camera":
            return 0.0
        if profile == "drone":
            return 0.5
        return 1.0

    def _spawn_intruder(self, e):
        row = {"t0": e["t0"], "seg": int(e["seg"]), "found": False, "loud": e.get("loud", "normal"), "iid": self.stats["intruders"], "scripted": True, "sure": bool(e.get("sure"))}
        if e.get("profile"):
            row["profile"] = e["profile"]
        if e.get("path"):
            row["path"] = [int(x) for x in e["path"]]
        if e.get("sure"):
            row["sure"] = True
        if e.get("profile") in ("drone", "person"):
            row["scored"] = True
            self.stats["scored_eyes"].append(None)
            self.stats["pages"].append(None)
            self.stats["eyes_floor"].append(fastest_eyes_s(self, row["seg"]))
            row["score_i"] = len(self.stats["scored_eyes"]) - 1
            if self.site_runtime:
                self.site_runtime.ledger.append(dict(t=float(e["t0"]), ev="onset", case=row["score_i"]+1))
            loud = row.get("loud") or "normal"
            got = self.stats.setdefault("arrivals_by", {})
            got[loud] = got.get(loud, 0) + 1
        self.intr.append(row); self.stats["intruders"] += 1; self.stats["scripted_intruders"] += 1
        self._t(t=e["t0"], r=-1, ev="intruder_arrive", iid=row["iid"], seg=int(e["seg"]))

    def _release_red(self, t_new):
        """An arrival that waits for the fleet to charge, or for a fence gap, then comes. A deadline still releases it."""
        if not self._red_wait:
            return
        still = []
        charging = sum(int(self.pos[i] in self.s.chargers) for i in range(self.n))
        gap = self.t - self.last_seen
        for e in self._red_wait:
            go = False; seg = e.get("seg", 0)
            if e["kind"] == "charge_window" and charging >= max(1, (self.n + 1) // 2):
                go = True
                dock = self.s.nodes[self.s.chargers[0]]
                seg = int(np.argmin(np.linalg.norm(self.s.segs - dock, axis=1)))
            elif e["kind"] == "gap_wait" and len(gap) and float(gap.max()) >= float(e.get("gap_s", 600)):
                go = True; seg = int(np.argmax(gap))
            if not go and self.t >= e.get("deadline", t_new):
                go = True
                if not isinstance(seg, (int, np.integer)):
                    seg = int(self.ri.integers(len(self.s.segs)))
            if go:
                self._spawn_intruder(dict(e, seg=int(seg), t0=self.t))
            else:
                still.append(e)
        self._red_wait = still

    def _seg_on_bearing(self, i, deg, rng_m):
        """The fence point the rover would guess from a bearing: the one closest in angle within the hearing range."""
        v = self.pos[i]; near = np.flatnonzero(self.s.seg_m[v] <= rng_m * 1.2)
        near = near if len(near) else np.arange(len(self.s.segs))
        return int(min(near, key=lambda g: _angdiff(self._bearing(i, g), deg)))

    def obey(self, i, F):
        """A committed site order outranks the patrol habit. None when this rover is free."""
        seg = getattr(self, "orders", {}).get(i)
        if seg is None:
            return len(self.candidates(i)) - 1 if self._holding(i) else None
        cand = self.candidates(i); u = self.pos[i]
        if self.s.cover["camera"][u, seg]:
            self.heading[i] = self._bearing(i, seg)
            return len(cand) - 1
        nxt = _path_next(self.s, u, np.flatnonzero(self.s.cover["camera"][:, seg]))
        if nxt == u or nxt not in cand:
            return len(cand) - 1 if nxt == u else None
        return cand.index(nxt)

    def _holding(self, i):
        """ASSUMED fixed watch shift, independent of hidden future arrivals."""
        return bool(self.site_runtime and i in self.hold_park and self.t < 180.)

    def _move_targets(self):
        """A drone steps along its path every 30 seconds. The first step is the segment it was heard on."""
        for it in self.intr:
            path = it.get("path")
            if not path:
                continue
            step = int(max(0.0, self.t - it["t0"]) // 30.0)
            it["seg"] = int(path[min(step, len(path) - 1)])

    def _since_sound(self, it, t):
        """Common SIM event onset; a late or missing cue never restarts the clock."""
        latency = float(t) - float(it["t0"])
        if latency < 0:
            raise ValueError("observation before event onset")
        return latency

    def _peer_m(self, i):
        best = None
        for j in range(self.n):
            if j == i:
                continue
            d = float(np.linalg.norm(self.s.nodes[self.pos[i]] - self.s.nodes[self.pos[j]])) * self.c["cell_m"]
            if best is None or d < best:
                best = d
        return best

    def _release_posts(self):
        """A fixed camera can be aimed again after it has held the last aim. ASSUMED dwell."""
        import response
        dwell = float(response.MENU["slew"]["latency_s"] + response.MENU["slew"]["dwell_s"])
        if not dwell:
            return
        for post in self.posts:
            held = post.get("slewed")
            if held is not None and self.t - float(held) >= dwell:
                post["slewed"] = None

    def _score_bearing(self, it, xy_m, doa, band, sender=None):
        """Count one located alert. A later crossing replaces a band so the band's class bias is not called a crossing.

        A same-place pair meets at the microphone. It stays in the crossing tally and does not
        by itself make the event locatable for a page reward. A band, or a crossing from a moved
        sender or from two senders, does.
        """
        if it.get("decoy") or it.get("false_audio") or it.get("score_i") is None:
            return
        rec = it.setdefault("_fix_bearings", [])
        rec.append(((float(xy_m[0]), float(xy_m[1])), float(doa), band, sender))
        truth = self.s.segs[it["seg"]] * self.c["cell_m"]
        truth_xy = (float(truth[1]), float(truth[0]))
        method, err = fix_method(rec, truth_xy)
        if method is None:
            return
        kind = crossing_kind(rec, truth_xy) if method == "crossing" else "band"
        credit = kind != "same_place"
        loud = it.get("loud") or "normal"
        prev = it.get("locate_method")
        bucket = self.stats.setdefault("located_by", {})
        kinds = self.stats.setdefault("locate_kinds", {})
        if prev is None:
            it["locate_method"] = method
            it["locate_kind"] = kind
            it["located_t"] = self.t
            it["locate_m"] = round(err, 1)
            it["located_credit"] = bool(credit)
            self.stats["located_alerts"] += 1
            self.stats["located_s"].append(self.t - it["t0"])
            if credit:
                self.stats["locatable"] = self.stats.get("locatable", 0) + 1
            key = method + "|" + loud
            bucket[key] = bucket.get(key, 0) + 1
            kinds[kind] = kinds.get(kind, 0) + 1
            if kind == "one_sender_moved":
                self.stats.setdefault("moved_locate_m", []).append(float(err))
        elif method == "crossing" and prev != "crossing":
            bucket[prev + "|" + loud] = bucket.get(prev + "|" + loud, 1) - 1
            bucket["crossing|" + loud] = bucket.get("crossing|" + loud, 0) + 1
            kinds[it.get("locate_kind")] = kinds.get(it.get("locate_kind"), 1) - 1
            kinds[kind] = kinds.get(kind, 0) + 1
            it["locate_method"] = "crossing"
            it["locate_kind"] = kind
            it["locate_m"] = round(err, 1)
            if credit and not it.get("located_credit"):
                it["located_credit"] = True
                self.stats["locatable"] = self.stats.get("locatable", 0) + 1
            if kind == "one_sender_moved":
                self.stats.setdefault("moved_locate_m", []).append(float(err))

    def _hear_fixed(self, node, sender, night):
        """PROPOSED fixed array. Its draws are not the robot stream."""
        s, A = self.s, self.A
        rf, _ = self._noise()
        rng = self.__dict__.setdefault("_post_rng", np.random.default_rng(int(self._seed) + 8811))
        pose = s.nodes[int(node)]
        for it in list(self.intr):
            if it.get("false_audio") and not sitebrain_enabled():
                continue
            if it.setdefault("_sampled", {}).get(sender) == self.t:
                continue
            it["_sampled"][sender] = self.t
            seg = it["seg"]
            delta = s.segs[seg] - pose
            d = float(np.linalg.norm(delta)) * self.c["cell_m"]
            R = A["range_m"].get(it.get("loud", "normal"), A["range_m"]["normal"]) * rf
            if d > R:
                continue
            los = bool(s.vis_seg[int(node), seg])
            p = A["p"] * (1 - 0.5 * (d / R) ** 2) * (1.0 if los else A["occluded_factor"])
            if rng.random() >= p:
                continue
            true = math.degrees(math.atan2(delta[1], delta[0]))
            est = (true + float(rng.normal(0, A["doa_sigma_deg"])) + 180) % 360 - 180
            band, _reach = estimate_band(it.get("loud"), d, float(rng.normal(0.0, 4.0)),
                                          source_shift_db=float(getattr(self, "source_shift_db", 0.0)))
            xy_m = (float(pose[1]) * self.c["cell_m"], float(pose[0]) * self.c["cell_m"])
            if "cue" not in it:
                it["cue"] = {"t": self.t, "by": int(sender), "deg": est, "p": round(float(p), 3),
                             "occluded": not los, "out_of_fov": False, "beyond_camera": d > self.c["sensors"]["camera"]["range"],
                             "parked": True, "klass": it.get("profile") or "intruder"}
                it["band"] = band
                self.stats["cue_s"].append(self.t - it["t0"])
                if it.get("score_i") is not None:
                    self.stats.setdefault("heard_cases", []).append((float(it["t0"]), int(it["seg"]), float(self.t)))
                self._t(t=self.t, r=int(sender), ev="cue", seg=seg, band=band, doa_deg=est, true_deg=true, occluded=not los)
            self._score_bearing(it, xy_m, est, band, sender="post:%d" % int(sender))
            it.setdefault("hits", {}).setdefault("mics", self.t)
            if self.site_runtime:
                self.site_runtime.hear_at(int(sender), tuple(float(x) for x in pose), est, p, d, event=it)

    def _listen(self, i, night, pose=None):
        """Hear unconfirmed intruders in range (no line of sight needed, a wall costs some), raise a cue with a noisy
        bearing, slew the camera to it, and look."""
        s, A = self.s, self.A; v = self.pos[i]; rf, _ = self._noise(); bias = (self._on("doa_bias", i) or {}).get("deg", 0.0)
        for it in self.intr:
            if it.get("decoy") and not self.site_runtime:
                continue
            # A false cue stays out of the old patrol. On the site picture it is a sound the ears can cross.
            if it.get("false_audio") and not sitebrain_enabled():
                continue
            if not sitebrain_enabled():
                if it.get("confirmed"):
                    continue
            elif it.setdefault("_sampled", {}).get(i) == self.t:
                continue
            else:
                it["_sampled"][i] = self.t
            seg = it["seg"]; d = float(s.seg_m[v, seg]); R = self._ear_reach(i, it.get("loud", "normal"), rf)
            if pose is not None:
                delta = s.segs[seg] - pose
                d = float(np.linalg.norm(delta)) * self.c["cell_m"]
            if d > R:
                continue
            los = bool(s.vis_seg[v, seg]); p = A["p"] * (1 - 0.5 * (d / R) ** 2) * (1.0 if los else A["occluded_factor"])
            force = bool(sitebrain_enabled() and it.get("sure") and self.parked[i] and d <= R and i not in [b["by"] for b in it.get("bearings", [])])
            if not force and self.ra.random() >= p:
                continue
            self.stats["heard_by_distance"].append(round(d, 1))
            true = self._bearing(i, seg) if pose is None else math.degrees(math.atan2(delta[1], delta[0]))
            est = (true + bias + self.ra.normal(0, A["doa_sigma_deg"]) + 180) % 360 - 180
            moving = not self.parked[i] and not self.still[i]
            rng = self.__dict__.setdefault("_band_rng", np.random.default_rng(int(self._seed) + 8801))
            band, _reach = estimate_band(it.get("loud"), d, float(rng.normal(0.0, 8.0 if moving else 4.0)),
                                          source_shift_db=float(getattr(self, "source_shift_db", 0.0)))
            origin = pose if pose is not None else s.nodes[v]
            xy_m = (float(origin[1]) * self.c["cell_m"], float(origin[0]) * self.c["cell_m"])
            if "cue" not in it:
                it["cue"] = {"t": self.t, "by": i, "deg": est, "p": round(float(p), 3), "occluded": not los, "out_of_fov": not self._fov_ok(i, seg),
                             "beyond_camera": d > self.c["sensors"]["camera"]["range"], "parked": bool(self.parked[i]),
                             "klass": it.get("profile") or "intruder"}
                it["cue_seg"] = self._seg_on_bearing(i, est, R); self.stats["cue_s"].append(self.t - it["t0"])
                it["band"] = band
                if it.get("score_i") is not None:
                    self.stats.setdefault("heard_cases", []).append((float(it["t0"]), int(it["seg"]), float(self.t)))
                self._t(t=self.t, r=i, ev="cue", seg=seg, band=band, doa_deg=est, true_deg=true, occluded=not los)
            self._score_bearing(it, xy_m, est, band, sender="robot:%d" % int(i))
            it.setdefault("hits", {}).setdefault("mics", self.t)
            if self.site_runtime:
                self.site_runtime.hear(i, est, p, d, event=it)
            if slew_on() and "camera" in self.kit and not self._on("camera_blind", i):   # slew to the bearing and look
                self.heading[i] = est
                self.stats["slew_looks"] += 1
                look = self._srng("slew") if self.c.get("split_sensor_rng") else self.r
                saw = False
                if s.cover["camera"][v, seg] and self._fov_ok(i, seg) and look.random() < self._p("camera", night, i, d) * (s.cam_fall[v, seg] if s.cam_fall is not None else 1.0):
                    if "camera" not in it["hits"]:
                        it["hits"]["camera"] = self.t; self.stats["slew_confirms"] += 1; saw = True
                if not saw and "camera" not in it.get("hits", {}):
                    self.stats["slew_misses"] += 1
                self._t(t=self.t, r=i, ev="slew", seg=seg, doa_deg=est, confirmed=saw)
            self._t(t=self.t, r=i, ev="hit", sensor="mics", seg=seg, range_m=d, night=bool(night), doa_deg=est, true_deg=true)

    def _audio_obs(self, i, cand):
        s, c = self.s, self.c; u = self.pos[i]; X = np.zeros((len(cand), listening_nf()), np.float32)
        ac = [it.get("cue_seg", it["seg"]) for it in self.intr if it.get("cue") is not None and not it.get("confirmed")
              and (it.get("shared", True) or it["cue"]["by"] == i)]
        ears = self._ears(i); rf, _ = self._noise(); R = self.A["range_m"]["normal"] * rf
        stale = np.clip((self.t - self._known_seen(i)) / c["max_stale_s"], 0, 3)
        open_cues = [it for it in self.intr if it.get("cue") is not None and not it.get("confirmed")
                     and (it.get("shared", True) or it["cue"]["by"] == i)]
        held = min(open_cues, key=lambda it: s.seg_m[u, it.get("cue_seg", it["seg"])]) if open_cues else None
        tgt = held.get("cue_seg", held["seg"]) if held is not None else (min(ac, key=lambda g: s.seg_m[u, g]) if ac else None)
        for k, v in enumerate(cand):
            if tgt is not None:
                d = (s.segs[tgt] - s.nodes[u]).astype(float); d /= (np.linalg.norm(d) or 1); mv = (s.nodes[v] - s.nodes[u]).astype(float); mv /= (np.linalg.norm(mv) or 1)
                X[k, 0] = 1.0; X[k, 1] = float(mv @ d); X[k, 2] = (s.seg_m[u, tgt] - s.seg_m[v, tgt]) / 100
            X[k, 3] = float(v == u and v not in s.chargers) * (float(stale[s.seg_m[v] <= R].sum()) / 10 if ears else 0.0)
            X[k, 4] = float(ears)
            if held is not None and sitebrain_enabled():
                X[k, 5] = float(held["cue"].get("p") or 0.0)
                X[k, 6] = 0.0  # no trained class prediction in the probability lane
                X[k, 7] = 1.0 if held.get("cross") else 0.0
                X[k, 8] = float(np.clip((self.t - held["cue"]["t"]) / 600.0, 0, 1))
        return X

    def cues(self, i=None):
        """Unconfirmed alerts a rover knows about. During comms loss a rover only knows its own, plus the ones whose
        message got through (packet loss decided once per alert)."""
        return [it.get("cue_seg", it["seg"]) for it in self.intr if it["found"] and not it.get("confirmed") and (i is None or it.get("shared", True) or it.get("by") == i)]

    def _on(self, kind, rover=None, t=None):
        t = self.t if t is None else t
        for e in self.events:
            if e["kind"] == kind and e["t0"] <= t < e.get("t1", float("inf")) and (e.get("rover") is None or rover is None or e["rover"] == rover):
                return e
        return None

    def _p(self, k, night, i, distance_m=None):
        light = light_name(self.t, self.c)
        p = rate_at(self.c, k, light)
        table = self.c["sensors"][k].get("p_range") if k == "camera" else None
        if table and distance_m is not None:
            for (lo, hi), name in (((0, 10), "0-10m"), ((10, 20), "10-20m"), ((20, 35), "20-35m"), ((35, 1000), "35m+")):
                if lo <= float(distance_m) < hi and (name, light) in table:
                    p = table[(name, light)]
                    break
        if k == "camera" and self._on("camera_blind", i):
            return 0.0
        if k == "camera" and light == "night" and self.c.get("thermal"):
            p *= 1.6   # ASSUMED. The night multiplier on the camera still applies on its own.
        if self._on("rain"):
            p *= self.c["weather"]["rain"].get(k, 1.0)
        if self._on("fog"):
            p *= self.c["audio"]["fog"].get(k, 1.0)
        if k == "camera" and getattr(self.s, "h", None) is not None:   # standing on a slope: the camera shakes
            y, x = self.s.nodes[self.pos[i]]
            if self.s.grade[y, x] > self.c["relief"]["shake_grade"]:
                p *= self.c["relief"]["shake_cam"]
        if k == "camera" and self.au and self.parked[i]:
            p *= self.A["sentinel_cam_duty"]
        if k in ("mics", "mic1") and self._on("wind"):
            p *= self.c["weather"]["wind"]["mics"]
        if k in ("mics", "mic1") and not self.au and not self.still[i]:   # heard on the move: motor noise masks quieter sounds
            p *= self.c["audio"].get("moving_ear", 0.6)
        return p

    def _srng(self, k):
        """Detection draws. With split_sensor_rng, each sensor has its own stream so adding one does not move the others' coins or the stuck rolls."""
        if not self.c.get("split_sensor_rng"):
            return self.r
        slot = self._srngs.get(k)
        if slot is None:
            h = 0
            for ch in str(k):
                h = (h * 131 + ord(ch)) % 1000003
            slot = np.random.default_rng(self._seed + 100003 * (h + 1))
            self._srngs[k] = slot
        return slot

    def _fa(self, i):
        tot = 0.0
        for k in self.kit:
            if k == "mics" and self.au:   # listening: false audio cues are simulated as cues (_advance), not counted here
                continue
            f = self.c["sensors"][k]["fa_h"]
            if k == "camera" and self._on("camera_blind", i):
                f = 0.0
            if k in ("mics", "mic1") and self._on("wind"):
                f *= self.c["weather"]["wind"]["mics_fa"]
            tot += f
        return tot

    def _sensor_w(self):
        return sum(self.c["sensors"][k]["w"] for k in self.kit)

    def done(self):
        return self.t >= self.c["horizon_s"] or self.stranded.all()

    def next_rover(self):
        i = int(np.argmin(np.where(self.stranded, np.inf, np.maximum(self.free_at, self.stuck_until))))
        self._advance(max(self.free_at[i], self.stuck_until[i])); return i

    def candidates(self, i):
        u = self.pos[i]; return list(self.s.nbr[u]) + [u]

    def obs(self, i):
        s, c = self.s, self.c; u = self.pos[i]; cand = self.candidates(i); F = np.zeros((len(cand), Patrol.NF), np.float32)
        stale = np.clip((self.t - self._known_seen(i)) / c["max_stale_s"], 0, 3); kstale = np.clip((self.t - self.key_seen) / c["max_stale_s"], 0, 3)
        others = [self.known_pos[k] for k in range(self.n) if k != i and not self.stranded[k]]   # last known, not true, positions
        night = float(self.t >= c["night_from_s"])
        # long-range pull: towards fence that is stale and not near another rover (so rovers spread out)
        w = stale.copy()
        for o in others:
            w[np.linalg.norm(s.segs - s.nodes[o], axis=1) * c["cell_m"] < 60] *= 0.2
        cues = self.cues(i)
        if cues:   # an unconfirmed alert (sound, radar, lidar): go and look, the camera confirms
            tgt = s.segs[min(cues, key=lambda g: np.linalg.norm(s.segs[g] - s.nodes[u]))].astype(float); pull = tgt - s.nodes[u]
        else:
            tgt = s.segs[int(np.argmax(w))].astype(float); pull = (w[:, None] * (s.segs - s.nodes[u])).sum(0)
        pull = pull / (np.linalg.norm(pull) or 1)
        for k, v in enumerate(cand):
            e = s.edge.get((u, v), {"t": 60.0, "wh": c["idle_w"] / 60, "p_stuck": 0.0, "m": 0.0})
            margin = (self.bat[i] - e["wh"] - s.dist_charger[v]) / c["battery_wh"]
            od = min([np.linalg.norm(s.nodes[v] - s.nodes[o]) for o in others], default=20) * c["cell_m"] / 100
            mv = (s.nodes[v] - s.nodes[u]).astype(float); mv /= (np.linalg.norm(mv) or 1)
            F[k] = [stale[s.vis_seg[v]].sum() / 10, stale[s.vis_seg[v]].max(initial=0), kstale[s.vis_key[v]].sum(), e["t"] / 60, self.risk(u, v, e) * 10,
                    margin, float(v == u), float(v in s.chargers), self.bat[i] / c["battery_wh"], od, night, float(sum(stale[s.cover[k][v]].sum() for k in self.kit if k != "camera")) / 20,
                    float(mv @ pull), (s.dist_charger[v] - s.dist_charger[u]) / 10, float(np.linalg.norm(s.nodes[v] - tgt)) * c["cell_m"] / 100]
        if self.au:
            F = np.concatenate([F, self._audio_obs(i, cand)], 1)
        if self.prior:   # residual learning: the ground-station rule's own pick as one more input (1 on that candidate)
            col = np.zeros((len(cand), 1), np.float32); col[self.rule_choice(i, F), 0] = 1.0; F = np.concatenate([F, col], 1)
        if body_enabled():
            b = body_vector(self)
            F = np.concatenate([F, np.repeat(b[None, :], len(F), axis=0)], 1)
        return F

    def rule_choice(self, i, F):
        """The rule's pick for rover i now (shielded, listening variant when the rovers listen), computed once per decision:
        the rule keeps its own plans on the env, so asking it twice must not change them twice."""
        key = (round(float(self.t), 3), i, len(F)); cache = self.__dict__.setdefault("_rule_cache", {})
        if key not in cache:
            if len(cache) > 64:
                cache.clear()
            cache[key] = shielded(TEACHER or (policy_target_audio if self.listen else policy_target))(np.asarray(F)[:, :self._nf_base], self, i)
        return cache[key]

    def _t(self, **kw):
        if self.tel is not None:
            self.tel.append({k: (round(float(v), 3) if isinstance(v, (float, np.floating)) else int(v) if isinstance(v, np.integer) else v) for k, v in kw.items()})

    def _bearing(self, i, seg):
        d = self.s.segs[seg] - self.s.nodes[self.pos[i]]; return math.degrees(math.atan2(float(d[1]), float(d[0])))

    def _bearing_nodes(self, u, v):
        d = self.s.nodes[v] - self.s.nodes[u]; return math.degrees(math.atan2(float(d[1]), float(d[0])))

    def _doa(self, true_deg):
        return (true_deg + self.rt.normal(0, self.c["telemetry"]["doa_sigma_deg"]) + 180) % 360 - 180

    def step(self, i, a):
        s, c = self.s, self.c; u = self.pos[i]; v = self.candidates(i)[a]; rew = 0.0
        if self.tel is not None:
            T = c["telemetry"]; flip = self.rt.random()
            if self.comms[i] == "lte" and flip < T["lte_drop_p"]:
                self.comms[i] = "lora"
            elif self.comms[i] == "lora" and flip < T["lora_recover_p"]:
                self.comms[i] = "lte"
        drain = c["faults"]["battery_drain_factor"] if self.events and self._on("battery_drain", i) else 1.0
        if v != u and self.blocks.get((u, v), -1) > self.t:   # an unexpected block: time and energy lost, the route is now known blocked
            dt = c["terrain"]["detour_s"]; use = (c["idle_w"] + self._sensor_w()) * dt / 3600 * drain
            self.bat[i] -= use; self.stats["wh"] += use; self.stats["detours"] += 1; rew -= 1.0
            s._blocked.add((u, v)); s._blocked.add((v, u))
            self._t(t=self.t + dt, r=i, ev="blocked", node=int(u), to=int(v))
            self.free_at[i] = self.t + dt
            if self.bat[i] <= 0:
                self.stranded[i] = True; self.stats["stranded"] += 1; rew -= 50.0
            return rew
        self.still[i] = v == u or c.get("look_s", 0.0) > 0
        if v == u:   # stay: charge if at a charger, else wait a minute watching
            dt = 60.0
            if self.site_runtime and (self._holding(i) or i in self.orders):
                dt = 5.0  # ASSUMED duty cycle independent of the event schedule
            if u in s.chargers:
                want = min(c["battery_wh"] - self.bat[i], c["charge_w"] * dt / 3600)
                if self.station is not None:   # an off-grid station: solar tops it up by day, every charge draws on it
                    S_ = self.station; day = max(0.0, min(self.t + dt, c["night_from_s"]) - max(S_["t"], 0.0)) if self.t < c["night_from_s"] else 0.0
                    S_["wh"] = min(S_["cap"], S_["wh"] + S_["solar_w"] * day / 3600); S_["t"] = max(S_["t"], self.t + dt)
                    got = min(want, S_["wh"] * S_["eff"]); S_["wh"] -= got / S_["eff"]; S_["min"] = min(S_["min"], S_["wh"])
                    if got < want * 0.5:
                        S_["denied_s"] += dt
                    want = got
                self.bat[i] = self.bat[i] + want; self.stats["charging_t"] += dt
                if self.au:
                    self.parked[i] = True
            elif self.au:   # a parked sentinel: low power, mics on, camera duty-cycled
                use = self.A["sentinel_w"] * dt / 3600 * drain; self.bat[i] -= use; self.stats["wh"] += use
                self.parked[i] = True; self.stats["parked_s"] += dt; self.stats["parked_wh"] += use; self.stats["standing_t"] += dt; self.stats["wh_standing"] += use
            else:
                use = (c["idle_w"] + self._sensor_w()) * dt / 3600 * drain; self.bat[i] = min(c["battery_wh"], self.bat[i] - use); self.stats["wh"] += use
                self.stats["standing_t"] += dt; self.stats["wh_standing"] += c["idle_w"] * dt / 3600 * drain; self.stats["wh_sensors"] += self._sensor_w() * dt / 3600 * drain
        else:
            e = s.edge[(u, v)]; lk = c.get("look_s", 0.0) + self._turns(i, u, v); dt = e["t"] + lk   # look_s: the stop at the node to look (field: the checkpoint dwell); turns and waits count as standing
            use = (e["wh"] + c["idle_w"] * lk / 3600 + self._sensor_w() * dt / 3600) * drain; self._wh_pred = e["wh"] + c["idle_w"] * lk / 3600 + self._sensor_w() * dt / 3600
            self.stats["moving_t"] += e["t"]; self.stats["standing_t"] += lk; self.stats["wh_moving"] += e["wh"] * drain
            self.stats["wh_standing"] += c["idle_w"] * lk / 3600 * drain; self.stats["wh_sensors"] += self._sensor_w() * dt / 3600 * drain
            if self.n > 1:   # how far this rover is from its nearest teammate when it decides: spread or bunched
                self.stats["spacing"].append(float(min(np.linalg.norm(s.nodes[v] - s.nodes[self.pos[j]]) for j in range(self.n) if j != i)) * c["cell_m"])
            self.bat[i] -= use; self.stats["wh"] += use; self.stats["m"] += e["m"]; self.stats["climb_m"] = self.stats.get("climb_m", 0.0) + e.get("climb_m", 0.0); self.odom[i] += e["m"]
            if self.au:
                self.parked[i] = False; self.stats["moving_s"] += dt; self.stats["moving_wh"] += use; self.heading[i] = self._bearing_nodes(u, v)
            x = self.r.random()
            # obstacle_stuck_factor is 1 unless a run is testing a sensor the route model does not have.
            # Below 1 means "assume this sensor refuses some of the stuck events." It is not a measurement.
            sense = float(c.get("obstacle_stuck_factor", 1.0))
            wet = 1.4 if os.environ.get("FSP_WORLDS") == "1" and self._on("rain") else 1.0
            if x < e["p_stuck"] * (c["imu_slip_guard"] if self.imu else 1.0) * sense * wet:
                self.stuck_until[i] = self.t + dt + c["stuck_recover_s"]; self.stats["stuck"] += 1; rew -= 5.0
                self._t(t=self.t + dt, r=i, ev="stuck", node=v)
            elif self.imu and x < e["p_stuck"]:   # the same draw: a slip the IMU caught and backed off from
                self._t(t=self.t + dt, r=i, ev="slip_caught", node=v)
            if self.c.get("terrain_memory", "imu") == "imu" and (self.imu or self.stuck_until[i] > self.t):   # felt it: the fleet now knows
                self.felt.add((u, v)); self.felt.add((v, u))
            self.stats["risk_m"] = self.stats.get("risk_m", 0.0) + e["m"] * (e["p_stuck"] > 0.01)   # metres driven on risky ground
            R = c.get("refusal") or {}
            if R.get("per_km") and self.stuck_until[i] <= self.t and self.rf.random() < 1 - math.exp(-R["per_km"] * e["m"] / 1000):
                self.stuck_until[i] = self.t + dt + R["operator_s"]; self.stats["refusals"] += 1; rew -= 2.0   # the route ended there: an operator restarts it
                self._t(t=self.t + dt, r=i, ev="refused", node=v)
            self.pos[i] = v
        if self.path is not None:
            self.path.append((i, int(u), int(v)))
        if not (self.events and self._on("comms_loss")):
            self.known_pos[:] = self.pos
        self.free_at[i] = self.t + dt
        if self.tel is not None:
            nd = s.nodes[self.pos[i]] * c["cell_m"]
            self._t(t=self.t + dt, r=i, ev="charge" if v == u and u in s.chargers else "stay" if v == u else "move", node=self.pos[i], x_m=nd[1], y_m=nd[0],
                    odom_m=self.odom[i], bat_wh=max(0.0, self.bat[i]), comms=self.comms[i],
                    **({"wh_pred": self.__dict__.pop("_wh_pred"), "wh_used": use} if v != u and "_wh_pred" in self.__dict__ else {}))
        if self.bat[i] <= 0:
            self.stranded[i] = True; self.stats["stranded"] += 1; rew -= 50.0
            self._t(t=self.t + dt, r=i, ev="stranded", node=self.pos[i])
        return rew

    def _observe(self, i):
        self._move_targets()
        s, c = self.s, self.c; v = self.pos[i]; rew = 0.0
        night = self.t >= c["night_from_s"]
        # a fence point counts as watched only through a sensor that works here and now (P(detect) >= WATCH_P): a blind
        # camera, night rain or a dead sensor no longer refreshes coverage just because the rover stands in range
        # gradual, not a cliff: each working sensor refreshes a fence point in proportion to its P(detect) here and now
        # (the combined miss chance shrinks the time since the point was last watched). Before, a sensor counted fully
        # above WATCH_P and not at all below it, so results jumped when night or rain pushed the camera across 0.4.
        miss = np.ones(len(s.segs)); cm, km = self._cam_masks(i, v)   # cm, km: what the camera's view holds (None: every way)
        for k in self.kit:
            if k != "mics" or not self.au:
                p_ = self._p(k, night, i)
                if p_ > 0:
                    if k == "camera" and s.cam_fall is not None:   # far fence points get the smaller chance their pixel size allows
                        miss *= 1 - p_ * (s.cam_fall[v] if cm is None else s.cam_fall[v] * cm)
                    else:
                        miss[s.cover[k][v] if (k != "camera" or cm is None) else s.cover[k][v] & cm] *= (1 - p_)
        seen = (1 - miss) >= WATCH_P   # for the gap log only: a point counts as watched once its combined chance passes WATCH_P
        if self.gaps is not None:
            for g in np.flatnonzero(seen):
                if self.t - self.last_seen[g] > 60:
                    self.gaps[g].append((float(self.last_seen[g]), float(self.t)))
        hit = miss < 1
        seg_m = getattr(s, "fence_m", 0.0) / max(1, len(s.segs))
        if seen.any():   # each fence point this look counts as watched: new watching, or a look at a point still fresh
            age = self.t - self.last_watch[seen]; who = self.last_by[seen]
            fresh = age > REFRESH_S
            self.stats["fresh_m"] += seg_m * float(fresh.sum())
            self.stats["rewatch_self_m"] += seg_m * float((~fresh & (who == i)).sum())
            self.stats["rewatch_other_m"] += seg_m * float((~fresh & (who != i) & (who >= 0)).sum())
            self.last_by[seen] = i; self.last_watch[seen] = self.t
        self.last_seen[hit] = self.t - (self.t - self.last_seen[hit]) * miss[hit]
        self.local_seen[i][hit] = self.t - (self.t - self.local_seen[i][hit]) * miss[hit]
        if "camera" in self.kit:   # key spots need eyes, refreshed the same gradual way
            pc = self._p("camera", night, i); kv = s.vis_key[v] if km is None else s.vis_key[v] & km
            if pc > 0 and kv.any():
                pk_ = pc * s.cam_key_fall[v, kv] if s.cam_key_fall is not None else pc
                self.key_seen[kv] = self.t - (self.t - self.key_seen[kv]) * (1 - pk_)
        if self.au and self._ears(i):
            self._listen(i, night)
        for it in self.intr:
            if it.get("confirmed"):
                if self.site_runtime and not it.get("false_audio") and not it.get("decoy") and it.get("eyes_t") is None and "camera" in self.kit and s.cover["camera"][v, it["seg"]] and self._fov_ok(i, it["seg"]):
                    pk = self._p("camera", night, i, float(s.seg_m[v, it["seg"]])) * self._profile_factor(it.get("profile"), "camera")
                    if s.cam_fall is not None:
                        pk *= s.cam_fall[v, it["seg"]]
                    if self._srng("camera").random() < pk:
                        self.site_runtime.observed(it, robot=i)
                continue
            if it.get("false_audio"):   # a false audio cue: cleared when a camera looks there; a drive there is a false investigation
                if "camera" in self.kit and s.cover["camera"][v, it["seg"]] and not self._on("camera_blind", i):
                    it["confirmed"] = True; self.stats["false_investigations"] += int(v != it["heard_node"]); self.stats["false_cue_clears"] += 1
                continue
            if it.get("decoy"):   # a loud cue with nothing behind it: cleared when a camera looks at that fence
                if "camera" in self.kit and s.cover["camera"][v, it["seg"]] and not self._on("camera_blind", i):
                    it["confirmed"] = True; self.stats["decoys_cleared"] += 1
                continue
            for k in self.kit:
                if self.au and k == "mics":   # listening: hearing is _listen (range by loudness, walls, bearing)
                    continue
                if it.get("key") is not None:   # a quiet approach to a key spot: seen like the key spot, barely heard
                    sees = bool(s.vis_key[v, it["key"]]) if c["sensors"][k]["los"] else float(np.linalg.norm(s.keys[it["key"]] - s.nodes[v])) * c["cell_m"] <= c["sensors"][k]["range"]
                    pk = self._p(k, night, i) * (c["faults"]["quiet_mics_factor"] if k in ("mics", "mic1") else 1.0)
                else:
                    sees = s.cover[k][v, it["seg"]]; pk = self._p(k, night, i)
                if sees and k == "camera" and cm is not None:   # outside the camera's view this stop
                    sees = bool(cm[it["seg"]] if it.get("key") is None else km[it["key"]])
                if sees and k == "camera" and s.cam_fall is not None:   # a far person is small in the image: less chance
                    pk *= s.cam_key_fall[v, it["key"]] if it.get("key") is not None else s.cam_fall[v, it["seg"]]
                if sees and k == "camera" and self.au and self.c.get("listen_narrows_camera", True) and not self._fov_ok(i, it["seg"]):
                    sees = False
                pk *= self._profile_factor(it.get("profile"), k)
                if sees and self._srng(k).random() < pk:
                    it.setdefault("hits", {})[k] = self.t
                    if k == "camera" and self.site_runtime:
                        self.site_runtime.observed(it, robot=i)
                    elif k == "camera" and it.get("score_i") is not None and self.stats["scored_eyes"][it["score_i"]] is None:
                        it["eyes_t"] = self.t
                        self.stats.setdefault("eyes_s", []).append(self.t - it["t0"])
                        self.stats["scored_eyes"][it["score_i"]] = self._since_sound(it, self.t)
                    if self.au and k == "camera":
                        self.stats["seen_by_distance"].append(round(float(s.seg_m[v, it["seg"]]), 1))
                        if it.get("cue") and it.get("eyes_t") is None:
                            it["eyes_t"] = self.t
                            self.stats["eyes_s"].append(self.t - it["t0"])
                            self.orders.pop(i, None)
                            if it.get("profile") == "drone":
                                self.stats["moment_eyes_s"].append(self.t - it["t0"])
                            self._t(t=self.t, r=i, ev="eyes", seg=it["seg"])
                    if self.tel is not None:
                        rng_m = float(np.linalg.norm(s.segs[it["seg"]] - s.nodes[v])) * c["cell_m"]
                        extra = {"doa_deg": self._doa(self._bearing(i, it["seg"])), "true_deg": self._bearing(i, it["seg"])} if k == "mics" else {}
                        self._t(t=self.t, r=i, ev="hit", sensor=k, seg=it["seg"], range_m=rng_m, night=bool(night), p=pk, iid=it.get("iid", -1), **extra)
            hits = it.get("hits", {})
            if hits and not it["found"]:
                it["found"] = True; self.stats["detected"] += 1; self.stats["scripted_detected"] += int(bool(it.get("scripted"))); self.stats["heard"] += int(set(hits) == {"mics"}); it["by"] = i
                if self.events and self._on("comms_loss"):   # the alert reaches the other rovers only if its message gets through
                    it["shared"] = bool(self.re.random() >= self._on("comms_loss").get("packet_loss", 1.0))
                if it.get("key") is not None:
                    self.stats["key_caught"] += 1
                first = min(hits, key=hits.get); self.stats["by_sensor"][first] += 1
                self._t(t=self.t, r=i, ev="detect", iid=it.get("iid", -1), seg=it["seg"], first=first, ttd_s=self.t - it["t0"], key=it.get("key", -1))
                self.stats["ttd"].append(self.t - it["t0"])
                if self.au and self.parked[i]:
                    self.stats["parked_detections"] += 1
            recent = [k for k, t in hits.items() if self.t - t <= c["confirm_s"]]
            need = 2 if two_sensor_on() and len(self.kit) > 1 else 1
            if hits and len(recent) >= need:
                it["confirmed"] = True; self.stats["confirmed"] += 1; rew += 10.0   # pay for a confirmed find, not for the first unconfirmed hit
                self._t(t=self.t, r=i, ev="confirm", iid=it.get("iid", -1), sensors=sorted(hits))
                cue = it.get("cue")
                if self.au and cue and min(hits, key=hits.get) == "mics":   # audio led, vision (or a second sensor) confirmed
                    st = self.stats; st["audio_led"] += 1; st["audio_led_night"] += int(night); st["audio_led_occluded"] += int(cue["occluded"])
                    st["audio_led_out_of_fov"] += int(cue["out_of_fov"]); st["audio_led_beyond_camera"] += int(cue["beyond_camera"])
                    if cue["by"] != i:
                        st["handoffs"] += 1; st["handoff_s"].append(self.t - cue["t"])
                        if cue["parked"]:
                            st["parked_handoff_s"].append(self.t - cue["t"])
        return rew

    def _advance(self, t_new):
        if self.site_runtime:
            t_new = min(t_new, self.c["horizon_s"])
            self.site_runtime.flush(t_new)
        c = self.c; dt = max(0.0, t_new - self.t)
        if dt:
            stale = np.clip((self.t - self.last_seen) / c["max_stale_s"], 0, None)
            self.stats["stale_area"] += float((stale > 1).mean()) * dt
            if len(self.key_seen):   # a site with no key spots (a plan with none) has no key stats to accumulate
                self.stats["key_area"] += float(((self.t - self.key_seen) < 120).mean()) * dt
                self.stats["key_stale_area"] += float(((self.t - self.key_seen) > c["max_stale_s"]).mean()) * dt
            if self.au:   # fence within normal-voice hearing range of a listening rover
                rf, _ = self._noise(); ears = [self.pos[k] for k in range(self.n) if not self.stranded[k] and self._ears(k)]
                if ears:
                    self.stats["ear_area"] += float((self.s.seg_m[ears] <= self.A["range_m"]["normal"] * rf).any(0).mean()) * dt
        if self.tel is not None:   # fence staleness every 10 min, for the coverage heatmap
            while getattr(self, "_snap", 0.0) <= t_new:
                ts = getattr(self, "_snap", 0.0); self._snap = ts + 600.0
                self._t(t=ts, r=-1, ev="stale", stale_min=[int(max(0.0, ts - x) // 60) for x in self.last_seen])
        if dt and len(self.key_seen):
            self.stats["key_gap_max"] = max(self.stats["key_gap_max"], float((t_new - self.key_seen).max()))
        if self.block_rate and dt:   # routes blocked without warning; they clear after a while (and are forgotten)
            for _k in range(self.rb.poisson(self.block_rate * dt / 3600)):
                keys = list(self.s.edge); u0, v0 = keys[int(self.rb.integers(len(keys)))]; until = t_new + self.rb.uniform(*c["terrain"]["block_s"])
                self.blocks[(u0, v0)] = self.blocks[(v0, u0)] = until; self.stats["blocks"] += 1
            done_ = [e for e, t in self.blocks.items() if t <= t_new]
            for e in done_:
                self.blocks.pop(e, None); self.s._blocked.discard(e)
        self._release_red(t_new)
        if self._on("wildlife") and dt and "camera" in self.kit:   # the camera's false animal, on its own stream
            self.stats["false_alerts"] += int(self.rw.poisson(1.2 * dt / 3600))
        for e in self.events:   # scenario spawns: a decoy cue on a fence, a quiet intruder heading for a key spot
            if e["kind"] in ("decoy", "key_intruder", "intruder_at") and e["t0"] <= t_new and id(e) not in self._spawned:
                self._spawned.add(id(e))
                if e["kind"] == "intruder_at":   # listening families: an intruder at a chosen fence point, with a loudness
                    self._spawn_intruder(e)
                elif e["kind"] == "decoy":
                    self.intr.append({"t0": e["t0"], "seg": e["seg"], "found": True, "decoy": True, "hits": {"mics": e["t0"]}}); self.stats["decoys"] += 1
                else:
                    seg = int(np.argmin(np.linalg.norm(self.s.segs - self.s.keys[e["key"]], axis=1)))
                    self.intr.append({"t0": e["t0"], "seg": seg, "key": e["key"], "found": False, "iid": self.stats["intruders"]}); self.stats["intruders"] += 1; self.stats["key_intruders"] += 1
                    self._t(t=e["t0"], r=-1, ev="intruder_arrive", iid=self.intr[-1]["iid"], seg=seg, key=int(e["key"]))
        for ri in range(self.n):
            if self.stranded[ri]:   # a stranded rover is off: it raises nothing
                continue
            lam = self._fa(ri) * dt / 3600   # _fa skips the mics when listening (their false cues are simulated as cues)
            if self.c.get("split_sensor_rng") and dt:
                nfa = 0
                for k in self.kit:
                    if k == "mics" and self.au:
                        continue
                    f = self.c["sensors"][k]["fa_h"]
                    if k == "camera" and self._on("camera_blind", ri):
                        f = 0.0
                    if k in ("mics", "mic1") and self._on("wind"):
                        f *= self.c["weather"]["wind"]["mics_fa"]
                    nfa += int(self._srng(k).poisson(f * dt / 3600))
            else:
                nfa = self.r.poisson(lam) if dt else 0
            self.stats["false_alerts"] += nfa
            if self.tel is not None and nfa:   # which sensor raised it, in proportion to its assumed false-alarm rate
                ks = [k for k in self.kit if not (k == "mics" and self.au)]
                w = np.array([self.c["sensors"][k]["fa_h"] for k in ks]); w = w / w.sum()
                for _k in range(nfa):
                    k = ks[int(self.rt.choice(len(ks), p=w))]
                    self._t(t=self.t + self.rt.random() * dt, r=ri, ev="false_alert", sensor=k, **({"doa_deg": float(self.rt.uniform(-180, 180))} if k == "mics" else {}))
            self.stats["false_confirmed"] += self._srng("false_confirm").poisson(lam * 0.02) if nfa else 0   # two sensors wrong together: rare (A)
        if self.au and self.listen:   # false audio cues: wind, rain, animals, a generator; each points somewhere with a bearing
            _, ff = self._noise(); gen = self._on("generator")
            for ri in range(self.n):
                if self.stranded[ri] or not self._ears(ri) or not dt:
                    continue
                for _k in range(self.ra.poisson(self.A["fa_h"] * ff * dt / 3600)):
                    deg = self._bearing(ri, int(gen["seg"])) if gen and self.ra.random() < 0.6 else float(self.ra.uniform(-180, 180))
                    seg = self._seg_on_bearing(ri, deg, self.A["range_m"]["normal"])
                    self.intr.append({"t0": self.t, "seg": seg, "cue_seg": seg, "found": True, "false_audio": True, "by": ri, "heard_node": int(self.pos[ri]),
                                      "hits": {"mics": self.t}, "cue": {"t": self.t, "by": ri}}); self.stats["false_cues"] += 1
                    if slew_on() and "camera" in self.kit and not self._on("camera_blind", ri):   # a false cue slews the camera too
                        self.heading[ri] = deg; self.stats["slew_looks"] += 1
        while self._next_intr <= t_new:
            self.intr.append({"t0": self._next_intr, "seg": int(self.ri.integers(len(self.s.segs))), "found": False, "iid": self.stats["intruders"]}); self.stats["intruders"] += 1
            self._t(t=self._next_intr, r=-1, ev="intruder_arrive", iid=self.intr[-1]["iid"], seg=self.intr[-1]["seg"])
            if self.au:
                mix = self.A["loudness_mix"]; self.intr[-1]["loud"] = str(self.ra.choice(list(mix), p=np.array(list(mix.values())) / sum(mix.values())))
            self._next_intr += self.ri.exponential(3600 / self.rate_h) if self.rate_h else float("inf")
        if self.au:
            self.intr = [x for x in self.intr if not (x.get("false_audio") and not x.get("confirmed") and t_new - x["t0"] > self.A["false_cue_ttl_s"])]
        keep = [x for x in self.intr if t_new - x["t0"] < c["intruder_dwell_s"] or (x["found"] and not x.get("confirmed") and t_new - x["t0"] < 2 * c["intruder_dwell_s"])]
        if self.tel is not None:
            for x in self.intr:
                if "iid" in x and x not in keep:
                    self._t(t=t_new, r=-1, ev="intruder_leave", iid=x["iid"], found=bool(x["found"]))
        self.intr = keep
        self.t = t_new
        self.pending = sum(self._observe(i) for i in range(self.n) if not self.stranded[i] and self.free_at[i] <= self.t and self.stuck_until[i] <= self.t)

    def summary(self):
        st, T = self.stats, max(self.t, 1)
        return {"hours": round(T / 3600, 2), "intruders": st["intruders"], "detected": st["detected"], "heard_only": st["heard"],
                "detect_rate": round(st["detected"] / st["intruders"], 3) if st["intruders"] else None,
                "scripted_intruders": st.get("scripted_intruders", 0), "scripted_detected": st.get("scripted_detected", 0),
                "scripted_detect_rate": round(st.get("scripted_detected", 0) / st["scripted_intruders"], 3) if st.get("scripted_intruders") else None,
                "ttd_median_s": round(float(np.median(st["ttd"])), 0) if st["ttd"] else None,
                "stale_share": round(st["stale_area"] / T, 3), "key_watched_share": round(st["key_area"] / T, 3),
                "stuck": st["stuck"], "stranded": st["stranded"], "km": round(st["m"] / 1000, 2),
                "kit": "+".join(self.kit) + ("+imu" if self.imu else ""), "first_by_sensor": dict(st["by_sensor"]),
                "confirmed_rate": round(st["confirmed"] / st["intruders"], 3) if st["intruders"] else None,
                "false_alerts_per_h": round(st["false_alerts"] / (T / 3600) / self.n, 2), "false_confirmed": st["false_confirmed"],
                "scored_eyes_s": [None if x is None else round(float(x), 2) for x in st.get("scored_eyes") or []],
                "matched_pages_s": list(st["pages"]),
                "false_pages": self.site_runtime.false_pages if self.site_runtime else None,
                "response_cost": st.get("response_cost", 0.),
                "team_alerts": int(st.get("team_alerts") or 0),
                "alerts_busy": int(st.get("alerts_busy") or 0),
                "team_alerts_per_h": round(int(st.get("team_alerts") or 0) / (T / 3600), 3),
                "decisions": int(st.get("decisions") or 0),
                "agree_hand": int(st.get("agree_hand") or 0),
                "wh": round(st["wh"], 1), "key_gap_max_s": round(st["key_gap_max"], 0), "key_intruders": st["key_intruders"], "key_caught": st["key_caught"],
                "decoys": st["decoys"], "decoys_cleared": st["decoys_cleared"], "ttd_s": [round(x, 0) for x in st["ttd"]],
                "wh_per_km": round(st["wh"] / (st["m"] / 1000), 1) if st["m"] > 50 else None,
                "wh_per_detection": round(st["wh"] / st["detected"], 1) if st["detected"] else None,
                "key_stale_share": round(st["key_stale_area"] / T, 3), "fleet_false_alerts_per_h": round(st["false_alerts"] / (T / 3600), 2),
                "fence_m": round(float(getattr(self.s, "fence_m", 0)), 0), "rovers": self.n,
                "terrain": int(getattr(self.s, "terrain", 0)), "detours": st["detours"], "blocks": st["blocks"], "climb_m": round(st.get("climb_m", 0.0), 1),
                "relief_m": round(float(np.ptp(self.s.h)), 1) if getattr(self.s, "h", None) is not None else 0.0,
                **self._usage_summary(T),
                **({"refusals": st["refusals"], "turn_h": round(st["turn_s"] / 3600, 2)} if st["refusals"] or st["turn_s"] else {}),
                **({"reachable_fence_share": round(float(self.s.seg_ok.mean()), 3)} if getattr(self.s, "seg_ok", None) is not None else {}),
                **({"station_min_share": round(self.station["min"] / self.station["cap"], 3), "station_end_share": round(self.station["wh"] / self.station["cap"], 3),
                    "charge_denied_s": round(self.station["denied_s"], 0)} if self.station else {}), **(self._audio_summary(T) if self.au else {})}

    def _usage_summary(self, T):
        """How the fleet spent itself: watching delivered per rover-hour and per Wh, re-watching (own and teammates'), time and energy split."""
        st = self.stats; rh = max(1e-9, T / 3600 * self.n); look = st["fresh_m"] + st["rewatch_self_m"] + st["rewatch_other_m"]
        tt = max(1e-9, st["moving_t"] + st["standing_t"] + st["charging_t"]); wh = max(1e-9, st["wh_moving"] + st["wh_standing"] + st["wh_sensors"])
        return {"fresh_m_per_rover_h": round(float(st["fresh_m"] / rh), 1), "fresh_m_per_wh": round(st["fresh_m"] / max(1e-9, st["wh"]), 2),
                "rewatch_share": round((st["rewatch_self_m"] + st["rewatch_other_m"]) / look, 3) if look else None,
                "overlap_share": round(st["rewatch_other_m"] / look, 3) if look else None,
                "moving_share": round(st["moving_t"] / tt, 3), "standing_share": round(st["standing_t"] / tt, 3), "charging_share": round(st["charging_t"] / tt, 3),
                "wh_moving_share": round(st["wh_moving"] / wh, 3), "wh_sensors_share": round(st["wh_sensors"] / wh, 3),
                "spacing_m": round(float(np.median(st["spacing"])), 1) if st["spacing"] else None,
                "risky_km": round(st.get("risk_m", 0.0) / 1000, 2), "edges_felt_share": round(len(self.felt) / max(1, len(self.s.edge)), 3)}

    def _pointer(self):
        """A cue turns the camera. confirms is a real person seen after that turn. misses is a turn that did not see one.
        false_cue_clears is a camera look that dismissed a cue with nobody there. The ratio is confirmed finds per such look."""
        st = self.stats
        clears = st.get("false_cue_clears", 0)
        confirms = st.get("slew_confirms", 0)
        return {"slews": st.get("slew_looks", 0), "confirms": confirms, "misses": st.get("slew_misses", 0),
                "false_cues": st.get("false_cues", 0), "false_cue_clears": clears,
                "false_confirmations": st.get("false_confirmed", 0),
                "confirmed_finds_per_false_clear": round(confirms / clears, 3) if clears else None}

    def _audio_summary(self, T):
        st = self.stats; h = T / 3600; med = lambda x: round(float(np.median(x)), 0) if x else None
        return {"listening": self.listen, "time_to_cue_median_s": med(st["cue_s"]), "cue_s": [round(x, 0) for x in st["cue_s"]],
                "located_alerts": st.get("located_alerts", 0), "located_s": [round(x, 1) for x in st.get("located_s") or []],
                "located_by": dict(st.get("located_by") or {}), "arrivals_by": dict(st.get("arrivals_by") or {}),
                "time_to_located_median_s": med(st.get("located_s") or []),
                "audio_led": st["audio_led"], "audio_led_night": st["audio_led_night"], "audio_led_occluded": st["audio_led_occluded"],
                "audio_led_out_of_fov": st["audio_led_out_of_fov"], "audio_led_beyond_camera": st["audio_led_beyond_camera"],
                "false_cues_per_h": round(st["false_cues"] / h / self.n, 3), "false_investigations_per_h": round(st["false_investigations"] / h, 3),
                "handoffs": st["handoffs"], "handoff_median_s": med(st["handoff_s"]), "parked_handoff_median_s": med(st["parked_handoff_s"]),
                "slew_confirms": st["slew_confirms"], "pointer": self._pointer(),
                "parked_share": round(st["parked_s"] / (T * self.n), 3),
                "parked_w": round(st["parked_wh"] / (st["parked_s"] / 3600), 2) if st["parked_s"] else None,
                "moving_w": round(st["moving_wh"] / (st["moving_s"] / 3600), 2) if st["moving_s"] else None,
                "parked_detections": st["parked_detections"], "ear_coverage": round(st["ear_area"] / T, 3),
                "heard_by_distance": st["heard_by_distance"], "seen_by_distance": st["seen_by_distance"],
                "time_to_alert_s": med(st["alert_s"]), "time_to_eyes_s": med(st["eyes_s"]), "cross_bearing_m": med(st["cross_m"]),
                "moment": {"time_to_detect_s": med(st["moment_detect_s"]), "time_to_alert_s": med(st["moment_alert_s"]),
                           "time_to_eyes_s": med(st["moment_eyes_s"]), "cross_bearing_m": med(st["moment_cross_m"]),
                           "heard_parked": bool(st["moment_parked"]), "responses": st["responses"],
                           "stored_cues": st.get("stored_cues", 0), "delivered": st.get("delivered") or {}}}


STALE_W = 2.0   # reward per hour of the whole fence being over max_stale (shaping)
KEY_DUE = 2.0   # the rule sends a rover to a key spot once it has been unwatched for this share of max_stale
KEY_W = 2.0     # reward per hour of all key spots being over max_stale (shaping): key spots were ignored before


def run(env, policy, trace=None):
    total = 0.0
    def pol(F, env, i):
        order = env.obey(i, F) if hasattr(env, "obey") else None
        if order is not None and getattr(env, "site_runtime", None) and not safe_mask(F)[order]:
            env.stats["refusals"] += 1
            env.site_runtime.log("refusal")
            if i in env.site_runtime.tickets:
                env.site_runtime.release(i, env.site_runtime.tickets[i][0])
            order = None
        return order if order is not None else policy(F, env, i)
    while not env.done():
        sa, ka = env.stats["stale_area"], env.stats["key_stale_area"]; i = env.next_rover()
        r = env.pending - STALE_W * (env.stats["stale_area"] - sa) / 3600 - KEY_W * (env.stats["key_stale_area"] - ka) / 3600
        if trace is not None and trace:
            trace[-1][3] += r
        total += r
        if env.done():
            break
        F = env.obs(i); a = pol(F, env, i)
        if env.tel is not None:   # the decision: candidates, choice, and (learned policies) the chosen probability and the entropy
            d = env.__dict__.pop("_last_decision", None) or {}
            env._t(t=env.t, r=i, ev="decide", node=int(env.pos[i]), n_cand=len(F), a=int(a), margin=float(F[a, 5]), **d)
        r = env.step(i, a); total += r
        if trace is not None:
            trace.append([F, a, i, r])
    return total, env.summary()


def safe_mask(F, reserve=None):
    """Deterministic safety layer under every policy, learned or rule: never take a move that leaves less battery than
    the reserve to reach a charger; when low at a charger, charge; when every move is below the reserve, only the moves
    that keep the most margin (towards a charger) are allowed. A function of the features alone, so PPO can use it in
    both acting and the loss. Columns: 5 margin after the move, 6 stay, 7 candidate is a charger, 8 battery share."""
    r = CFG["reserve"] if reserve is None else reserve
    F = np.asarray(F); n = len(F); m = F[:, 5] >= r
    at_charger, bat = bool(F[-1, 7]) and bool(F[-1, 6]), float(F[0, 8])
    if at_charger and bat < r + 0.15:
        m = np.zeros(n, bool); m[-1] = True                      # charge before leaving
    elif not m.any():
        m = F[:, 5] >= F[:, 5].max() - 1e-6                      # head for the charger
    return m


def shielded(policy):
    """Wrap any policy with the safety layer: an unsafe pick is replaced by the safe candidate with the most margin."""
    def pol(F, env, i):
        a = policy(F, env, i); m = safe_mask(F)
        return a if m[a] else int(np.flatnonzero(m)[np.argmax(np.asarray(F)[m, 5])])
    return pol


def policy_random(F, env, i):
    return int(env.r.integers(len(F)))


def policy_greedy(F, env, i):
    """The heuristic a ground station would use: go where the stalest fence and key spots are, avoid risky edges,
    head back to charge when the battery margin falls to the reserve, and charge to 95% before leaving."""
    c = env.c; ret = env.__dict__.setdefault("_ret", set()); bat = F[0, 8]
    at_charger = bool(F[-1, 7])
    if at_charger and (i in ret or bat < c["reserve"] + 0.15) and bat < 0.95:
        ret.add(i); return len(F) - 1
    ret.discard(i) if bat >= 0.95 else None
    if F[:, 5].max() < c["reserve"] + 0.05 or i in ret:
        ret.add(i); return int(np.argmax(F[:, 5] - F[:, 6] * 9))   # largest margin left = closest to a charger
    score = F[:, 0] * 3 + F[:, 2] - F[:, 4] * 2 - F[:, 3] * 0.2 - (F[:, 5] < c["reserve"] + 0.05) * 10 - F[:, 6] * 1.0
    return int(np.argmax(score))


def _path_next(site, u, goals, cost="t"):
    """First step on the cheapest path from u to any goal node (time cost, stuck risk weighted)."""
    import heapq
    goals = set(goals)
    if u in goals:
        return u
    d = {u: 0.0}; prev = {}; h = [(0.0, u)]; ev = getattr(site, "_env", None)
    while h:
        du, x = heapq.heappop(h)
        if x in goals:
            while prev.get(x, u) != u:
                x = prev[x]
            return x
        if du > d[x]:
            continue
        bl = getattr(site, "_blocked", None)
        for y in site.nbr[x]:
            if bl and (x, y) in bl:
                continue
            e = site.edge[(x, y)]; w = e["t"] * (1 + 20 * (ev.risk(x, y, e) if ev is not None else e["p_stuck"]))   # the risk the fleet believes
            if du + w < d.get(y, np.inf):
                d[y] = du + w; prev[y] = x; heapq.heappush(h, (d[y], y))
    return u


def policy_target(F, env, i):
    """Stronger baseline, like a ground station's risk x staleness legs: pick the stalest fence segment no other rover
    is heading to, drive the cheapest path to a node that sees it; return to charge at the reserve; charge to 95%."""
    s, c = env.s, env.c; u = env.pos[i]; cand = env.candidates(i); bat = env.bat[i] / c["battery_wh"]
    st = env.__dict__.setdefault("_tgt", {}); ret = env.__dict__.setdefault("_ret", set())
    if u in s.chargers and (i in ret or bat < c["reserve"] + 0.15) and bat < 0.95:
        ret.add(i); return len(cand) - 1
    if bat >= 0.95:
        ret.discard(i)
    if (env.bat[i] - s.dist_charger[u]) / c["battery_wh"] < c["reserve"] + 0.05 or i in ret:
        ret.add(i); nxt = _path_next(s, u, s.chargers); return cand.index(nxt)
    if env.events and env._on("comms_loss"):   # during a comms loss a rover only knows the others' plans from before it
        known = env.__dict__.setdefault("_tgt_known", {})
    else:
        known = env.__dict__["_tgt_known"] = {k: v for k, v in st.items()}
    cues = env.cues(i)
    # A single unconfirmed cue used to pull the rover off the fence. That lowered the find-rate.
    # FSP_CUE_DRIVE=0 keeps the route; the ear can still slew the camera when listening is on.
    if os.environ.get("FSP_CUE_DRIVE", "1") != "0" and cues and not any(v in cues for k, v in known.items() if k != i):
        seg = min(cues, key=lambda g: np.linalg.norm(s.segs[g] - s.nodes[u])); st[i] = seg
        nxt = _path_next(s, u, np.flatnonzero(s.cover["camera"][:, seg]))
        if nxt != u:
            return cand.index(nxt)
    taken = {v for k, v in known.items() if k != i}
    kst = env.t - env.key_seen   # key spots first when one is close to stale and nobody is on it
    due = [k for k in np.argsort(-kst) if kst[k] > KEY_DUE * c["max_stale_s"] and ("key", int(k)) not in taken]
    if due and (st.get(i) is None or isinstance(st.get(i), tuple) or not cues):
        k = int(due[0]); st[i] = ("key", k)
        if not s.vis_key[u, k]:
            nxt = _path_next(s, u, np.flatnonzero(s.vis_key[:, k]))
            if nxt != u:
                return cand.index(nxt)
        st.pop(i, None)
    elif isinstance(st.get(i), tuple):
        st.pop(i, None)
    stale = env.t - env.last_seen
    ok = getattr(s, "seg_ok", None)   # behind a geofence: fence seen only from outside it is out of reach
    order = [k for k in np.argsort(-stale) if k not in taken and (ok is None or ok[k])]
    seg = st.get(i)
    if seg is None or s.vis_seg[u, seg] or seg in taken:
        seg = order[0] if order else int(np.argmax(stale)); st[i] = seg
    goals = np.flatnonzero(s.vis_seg[:, seg])
    nxt = _path_next(s, u, goals)
    if nxt == u:
        st.pop(i, None); return int(np.argmax(F[:-1, 0])) if len(cand) > 1 else 0
    return cand.index(nxt)


def policy_target_audio(F, env, i):
    """The ground-station rule plus listening habits: when the battery is low and the dock is far, park as a listening
    sentinel (if the battery covers the rest of the shift at sentinel power with a margin) instead of driving home; else
    the plain rule, whose cue handling sends the closest free rover to the guessed fence point and lets it slew to look."""
    if getattr(env, "au", False) and env._ears(i):
        c, s = env.c, env.s; u = env.pos[i]; cand = env.candidates(i)
        left_h = max(0.0, c["horizon_s"] - env.t) / 3600; need = env.A["sentinel_w"] * left_h * 1.3
        low = (env.bat[i] - s.dist_charger[u]) / c["battery_wh"] < c["reserve"] + 0.05
        if low and u not in s.chargers and env.bat[i] > need and s.dist_charger[u] > 0.03 * c["battery_wh"]:
            return len(cand) - 1
    return policy_target(F, env, i)


# ---- UBR's own plan: one loop just inside the fence, rovers evenly phased (the site plan's reference round). On held-out generated sites it
# finds 71 % of intruders against 29 % for policy_target, and on the real-site twin about twice as many at 2 to 6 rovers.
def loop_nodes(site):
    """The loop UBR drives: for each fence point in perimeter order, the nearest node that sees it; consecutive repeats
    dropped. Distances from every loop node are cached on the site (Dijkstra on the trainer's own edge costs)."""
    if getattr(site, "_loop", None) is not None:
        return site._loop, site._loop_d
    L = []
    for k in range(len(site.segs)):
        ok = np.flatnonzero(site.cover["camera"][:, k])
        if not len(ok):
            continue
        j = int(ok[np.argmin(np.linalg.norm(site.nodes[ok] - site.segs[k], axis=1))])
        if not L or L[-1] != j:
            L.append(j)
    if len(L) > 1 and L[0] == L[-1]:
        L.pop()
    site._loop = L; site._loop_d = {j: site._dijkstra([j]) for j in set(L)}
    return site._loop, site._loop_d


def policy_loop(F, env, i):
    """Follow the loop; rover i starts i/n of the way round, so the rovers stay evenly phased. Charging is left to the
    shield (it sends a rover home at the reserve and charges it), after which the rover rejoins the loop where it is."""
    s = env.s; L, D = loop_nodes(s); cand = env.candidates(i); u = env.pos[i]
    ptr = env.__dict__.setdefault("_loop_ptr", {})
    if i not in ptr:
        ptr[i] = (i * len(L)) // max(1, env.n)
    if u == L[ptr[i]]:
        ptr[i] = (ptr[i] + 1) % len(L)
    elif u in s.chargers and F[0, 8] < 0.95:   # at a dock and not full: charge (the shield decides when it must)
        return len(cand) - 1
    d = D[L[ptr[i]]]
    return int(np.argmin([d[c] for c in cand]))


def policy_stackelberg(F, env, i):
    """Randomized patrol: each rover draws a start and a direction on the loop and follows that.

    The draw uses its own seed, so intruder arrivals stay paired with the fixed loop.
    This is a mixed strategy over pure loop patrols. It is not a computed equilibrium.
    """
    import patrol_gates as PG
    s = env.s; L, D = loop_nodes(s); cand = env.candidates(i); u = env.pos[i]
    if len(L) < 2:
        return policy_loop(F, env, i)
    plan = env.__dict__.setdefault("_stack_plan", {})
    if i not in plan:
        start, direction = PG.stackelberg_draw(getattr(env, "_seed", 0), i, len(L))
        plan[i] = {"at": start, "dir": direction}
    if u in s.chargers and F[0, 8] < 0.95:
        return len(cand) - 1
    if u == L[plan[i]["at"]]:
        plan[i]["at"] = (plan[i]["at"] + plan[i]["dir"]) % len(L)
    d = D[L[plan[i]["at"]]]
    return int(np.argmin([d[c] for c in cand]))



def rule_actor(F, env, i):
    """The ground-station rule as a policy that reuses the pick already made for the observation (env.prior)."""
    return env.rule_choice(i, F) if getattr(env, "prior", False) else shielded(TEACHER or (policy_target_audio if getattr(env, "listen", False) else policy_target))(F, env, i)
