"""The scenario library: what the array should hear on a patrol, and what it must not alert on.

Protection, surveillance, prevention and safety only: every scenario is something a site guard would want to be told
about (or a nuisance that must not wake anyone). Placement numbers are SIM choices, not measurements; the camera field of
view used for 'out of camera view' is an assumed +/-55 degrees around the rover's front.
"""
CAMERA_HALF_FOV_DEG = 55.0   # assumed; only used to place 'out of camera view' sources

CLASSES = ["fence_rattle", "cutting", "footsteps", "voice", "vehicle", "drone", "glass_break", "dog_bark", "impact"]
INTRUSION_CUES = ["fence_rattle", "cutting", "footsteps", "voice", "glass_break", "impact"]   # pooled for the patrol sim's mic sensor

# event scenarios: class, where, how it moves, how long, at what signal-to-background ratio
EVENTS = {
    "fence_climb_out_of_view": {"cls": "fence_rattle", "range": (3, 30), "bearing": "out_of_camera", "height": (0.5, 2.2), "motion": "static", "dur": (1.0, 4.0)},
    "cutting_grinding":        {"cls": "cutting", "range": (5, 70), "bearing": "any", "height": (0.3, 1.5), "motion": "static", "dur": (1.5, 4.0)},
    "footsteps_gravel":        {"cls": "footsteps", "range": (2, 18), "bearing": "any", "height": (0.0, 0.1), "motion": "walk", "dur": (1.5, 4.0)},
    "voices_behind_building":  {"cls": "voice", "range": (8, 40), "bearing": "any", "height": (1.4, 1.8), "motion": "static", "dur": (1.0, 3.5), "occluded": 0.7},
    "voice_in_the_open":       {"cls": "voice", "range": (3, 25), "bearing": "any", "height": (1.4, 1.8), "motion": "walk", "dur": (1.0, 3.5)},
    "vehicle_lights_off":      {"cls": "vehicle", "range": (20, 150), "bearing": "any", "height": (0.4, 1.0), "motion": "approach", "speed": (3, 12), "dur": (2.5, 4.5)},
    "drone_overhead":          {"cls": "drone", "range": (10, 60), "bearing": "any", "height": (15, 60), "motion": "fly", "speed": (2, 8), "dur": (2.0, 4.5)},
    "glass_break":             {"cls": "glass_break", "range": (5, 45), "bearing": "any", "height": (0.5, 3.0), "motion": "static", "dur": (0.5, 1.5), "occluded": 0.3},
    "dog_barking":             {"cls": "dog_bark", "range": (8, 90), "bearing": "any", "height": (0.3, 0.7), "motion": "static", "dur": (1.0, 4.0)},
    "gate_or_door_bang":       {"cls": "impact", "range": (5, 60), "bearing": "any", "height": (0.5, 2.0), "motion": "static", "dur": (0.5, 1.5), "occluded": 0.3},
}

# background beds: 'diffuse' ones come from many directions at once, 'point' ones from one place (a transformer, a plane)
BEDS = {
    "rain": {"kind": "diffuse", "level": (40, 62)}, "wind": {"kind": "diffuse", "level": (35, 58)},
    "traffic": {"kind": "diffuse", "level": (35, 55)}, "sea": {"kind": "diffuse", "level": (40, 60)},
    "insects": {"kind": "diffuse", "level": (30, 48)}, "birds": {"kind": "point", "level": (35, 55), "range": (5, 40), "height": (2, 12)},
    "hum": {"kind": "point", "level": (35, 55), "range": (10, 80), "height": (1, 4)},
    "aircraft": {"kind": "moving", "level": (40, 60), "range": (500, 3000), "height": (300, 2000), "speed": (60, 200)},
    "frogs": {"kind": "point", "level": (30, 50), "range": (5, 40), "height": (0, 0.3)},
}

# false-alarm traps: background-only clips that look like trouble to an energy detector; counted in false alarms per hour
TRAPS = {
    "rain_heavy":       {"beds": ["rain", "wind"], "wind": ["moderate", "strong"], "rover": ["off", "idle"]},
    "wind_gusts":       {"beds": ["wind", "traffic"], "wind": ["strong"], "rover": ["off", "idle", "slow"]},
    "animals_night":    {"beds": ["insects", "frogs", "birds"], "wind": ["calm", "light"], "rover": ["off", "idle"]},
    "rover_own_motor":  {"beds": ["traffic"], "wind": ["calm", "light"], "rover": ["fast", "turn"]},
    "distant_traffic":  {"beds": ["traffic", "birds"], "wind": ["calm", "light"], "rover": ["idle", "slow"]},
    "aircraft_over":    {"beds": ["aircraft", "traffic"], "wind": ["calm", "light"], "rover": ["off", "idle"]},
    "substation_hum":   {"beds": ["hum", "insects"], "wind": ["calm", "light"], "rover": ["off", "idle"]},
    "coast":            {"beds": ["sea", "wind", "birds"], "wind": ["light", "moderate"], "rover": ["idle", "slow"]},
}

ROVER_STATES = {"off": 0.35, "idle": 0.3, "slow": 0.2, "fast": 0.1, "turn": 0.05}   # parked sentry listening is the main use
WIND = {"calm": 0.4, "light": 0.3, "moderate": 0.2, "strong": 0.1}
GROUND = {"grass": 0.5, "gravel": 0.3, "asphalt": 0.2}


def by_class():
    out = {c: [] for c in CLASSES}
    for k, v in EVENTS.items():
        out[v["cls"]].append(k)
    return out
