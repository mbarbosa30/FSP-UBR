# On-demand planner (twin, `/sim/#planner`)

Everything here is SIM. Parameters tagged A are assumed until field data replaces them.

## What it does

1. **Base map.** One of the five twin sites seen from above, or a blank 240 m grid. On a twin site the planner casts one
   downward ray per 5 m cell into the twin's own 3D geometry. Buildings, containers, tanks, glass and water above 1.6 m
   become blocked cells. No map tiles, no real places.
2. **What to look after.** Quick mode takes one point, a preset and an importance (1 to 5), and draws a square perimeter
   around the point (larger for higher importance, A). Draw mode takes a perimeter polygon, key spots (preset and
   importance each), docks and a fleet you choose.
3. **Recommend** (`FPP.recommend` in `simulator/src/p-plan.js`):
   - builds the site: 5 m cells, nodes every 15 m (coarser on big maps), 8-way edges that avoid blocked cells and the
     outside, fence points every 20 m along the perimeter, line-of-sight and range matrices per sensor, all-pairs paths;
   - places docks if you gave none (greedy k-centre on travel time, starting next to the most important key spot);
   - screens up to 19 fleets (1 to 5 rovers, 0 to 2 overwatch rovers if there are Protect spots, 0 or 1 drone, at most 6)
     on your layout plus the weather family, 4 seeds each;
   - rehearses the best fleet plus the best smaller and larger ones across all six families, 4 seeds each, day and
     night, for the chosen length (60, 120 or 240 min);
   - recommends the smallest option that meets the targets (A: fence seen in the last X min >= 75%, key spots over
     their revisit target <= 10% of the time, >= 60% of intruders detected, nobody stranded), else the best score;
   - splits the fence into one contiguous sector per patrol rover and proposes a loop through it (and its non-Protect key spots).
4. **Rehearse live.** Plays the chosen option minute by minute, with any family's scripted events, plus buttons that
   trigger rain, wind, a sensor fault, comms loss, a distraction cue or low battery now.
5. **Assisted surveillance.** The rehearsal pauses on uncertain moments: an alert from one non-camera sensor, a decoy cue,
   or (about a third of) false alarms. The operator approves the suggested look, dismisses it, or takes over a robot
   (click the map or arrow keys). Approving or rejecting a suggested loop is logged too. The log downloads as jsonl.

## The simulation

A port of `fsp_patrol/env.py` (`Patrol`, `policy_target`): the mirrored CFG values and source tags are listed in
`exportPlan`'s `params.cfg.mirrored`, and the blocks the rehearsal does NOT model (terrain/relief, off-grid station,
camera_view/motion/geofence/refusal, audio, telemetry) are listed in `params.cfg.not_mirrored` with the reason each
time. Sensors (camera 30 m LoS 0.85/0.45 per look, 0.3 FA/h; mics 45 m no LoS 0.30/0.40, 1.0 FA/h; radar 10 m 0.70,
0.5 FA/h; lidar 15 m 0.55, 0.2 FA/h), 133 Wh battery, 150 W charging, 15 W idle, 20% reserve, surface
speed/draw/stuck risk, intruders at once an hour per 880 m of fence staying 15 min, confirmation by the camera or two
sensors within 120 s, weather and fault multipliers. Coverage refresh is gradual in P(detect) like the trainer
(`WATCH_P` 0.4), and night is time-based (night from 1.5 h in, `night_from_s` 5400 s). The scenario families and their
events follow `fsp_patrol/scenarios.py` (`make`), with times as fractions of the horizon (rain and comms loss last
H/3, i.e. 2 h of the trainer's 6 h episode); the six audio families are trainer-only and the planner lists them as
such instead of running them. The planner rehearses 2 h by default, not the trainer's 6 h.

Planner additions (A): robot types (ground rover: camera, lidar, mics, IMU; overwatch rover: adds radar and holds the most
important Protect or Watch spot; aerial drone: planner only, 8 m/s, 30 min flights, 60 min recharge, 40 m camera range
over buildings, flies a first look at unconfirmed alerts), key-spot presets with revisit targets (Protect 2 to 6 min,
Watch 5 to 25, Prevent 10 to 40 and the fence within 60 m weighs more, Care 15 to 75; higher importance is shorter),
spreading out (fence near another robot or its target counts a fifth, nearer fence preferred). A test checks the sensor
and battery values still match `env.py`, and that every family name exists in `scenarios.py`.

Indicators: share of fence seen in the last X min (time average, weighted), share of time key spots are over their
revisit target and the longest gap, intruders detected with a 95% Wilson interval, median time to detect, Wh per hour
(and per km2), false alerts per hour for the whole site, robots stranded. Per family and overall.

## Plan file: `fsp.plan/v1`

```
{ "schema": "fsp.plan/v1", "label": "SIM", "created": ISO time, "base_map": "grid" | twin site id,
  "map": { "width_m", "height_m", "cell_m": 5, "blocked": [cell index = row * ceil(width/5) + col] },
  "ground": "asphalt" | "paving" | "grass" | "tall_grass" | "bank",
  "perimeter": [[x_m, y_m], ...],                    # x right, y down, metres from the map's top-left corner
  "key_spots": [{ "id", "x_m", "y_m", "preset": "protect"|"watch"|"prevent"|"care", "importance": 1..5, "revisit_s" }],
  "docks": [{ "x_m", "y_m" }],
  "fleet": [{ "type": "rover"|"overwatch"|"drone", "count", "kit": [...], "trainer": "supported"|"planner only" }],
  "params": { "cfg", "sources", "drone" }, "routes": { "UGV-1": [[x_m, y_m], ...] },
  "rehearsal": null | { "label": "SIM", "policy", "horizon_s", "overall", "families", "alternatives" },
  "sha256": hex }
```

`sha256` is over the rest of the object in canonical form: keys sorted, no spaces, UTF-8, floats rounded to 4 decimals
before writing (Python: `json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False)`).

Load it in the trainer with `fsp_patrol/plan_site.py`: `load_plan` checks schema and hash, `PlanSite.from_plan` returns a
site with the same attributes as `env.Site` plus the rover count and kit (ground robots only; drones are skipped). It is a
new file; `env.py` and `train.py` are unchanged, so wiring it into training (for example a `--plan` flag) is a later step.

## Intervention log: `fsp.intervention/v1` (jsonl, one per line)

`{ schema, label: "SIM", kind: "uncertain"|"route"|"takeover", t_s, family, state: { robots: [{ id, type, x_m, y_m, battery,
doing, stranded }], fence_seen_share, active_events }, alert?, truth?, suggested, operator, outcome }`. `truth` is the
simulator's ground truth (intruder, decoy, false alarm), which a real site would only learn afterwards. Nothing is uploaded.

## Tests

`node --test simulator/tests/planner.test.js` (CFG parity with env.py, sha256, graph, line of sight, determinism,
scaling, overwatch, families, recommend, export) and `python fsp_patrol/test_plan_site.py` (the committed fixture loads,
runs an env episode, and a tampered plan is refused). Regenerate the fixture with `node simulator/tests/make_plan_fixture.js`.

## Open

- Real perimeters and docks come from the client; scores stay SIM until field logs replace the assumed parameters.
- The drone and the overwatch hold behaviour exist only in the planner; the trainer has neither yet.
- Revisit targets per preset and the recommendation targets are placeholders to agree with an operator.
