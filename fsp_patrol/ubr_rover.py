"""The UBR rover as the patrol sim knows it, beside the field clips that do not match the sim.

Speed and pack figures that are marked reported come from the rover profile and the 4 Dec power log.
The 5 Dec indoor clip is a field measurement of one parked look. It is not a new day-camera rate.
Real site layouts stay on the machines that hold them and are not in this module.
"""

PLATFORM = {
    "label": "UBR rover",
    "price_usd": "",
    "mass_kg": 60.0,
    "eye_m": 1.0,
    "max_grade": 0.42,
    "idle_w": 15.0,
    "battery_wh": 133.0,
    "charge_w": 150.0,
    "v_cap": 0.5,
    # Profile forward cap is 0.5 m/s. Watts above standing were measured at 1 m/s and are not rescaled.
    "surfaces": {
        "asphalt": (0.5, 17.0, 0.001), "paving": (0.5, 20.0, 0.003), "grass": (0.4, 30.0, 0.01),
        "tall_grass": (0.25, 38.0, 0.06), "bank": (0.3, 41.0, 0.08), "kerb": (0.2, 41.0, 0.25),
        "rubble": (0.18, 41.0, 0.15), "sand": (0.35, 36.0, 0.08), "mud": (0.15, 44.0, 0.35),
        "snow": (0.22, 40.0, 0.12),
    },
    "camera": {"p": (0.85, 0.45), "range": 30.0},
    "view": {"mode": "ahead", "fov_deg": 110.0},
    "turn_dps": 90.0,
    "kit": ["camera", "radar", "lidar", "mics"],
    "notes": (
        "UBR rover. Forward cap 0.5 m/s and reverse 0.2 m/s are the robot profile. "
        "133 Wh and 15 W standing are the 4 Dec pack note; a lab log measured 16.1 W standing. "
        "Draw above standing was measured at 1 m/s, not at the 0.5 m/s cap. "
        "Eye height and the 110 deg forward camera are the sim defaults, not a measured mount. "
        "Day camera 0.85 is still the sim assumption."
    ),
}

FIELD = {
    "label": "FIELD",
    "when": "2026-12-05",
    "where": "indoor",
    "seated_person": "about 5 to 6 m, parked",
    "frames_at_or_above_0_50": 0.17,
    "frames_at_or_above_0_30": 0.24,
    "tyre_boxes": "1470 of 2199 person boxes at or above 0.30 were the rover's own tyre",
    "laps": 3,
    "motion_events": 8,
    "stop_only_replay_events": 0,
    "profile_forward_mps": 0.5,
    "profile_reverse_mps": 0.2,
    "sim_asphalt_mps": 1.0,
    "rough_ground_median_mps": 0.22,
    "person_threshold_on_robot": 0.45,
    "checkpoint_look": 0.50,
}
