# A field-calibrated training environment for the UGV

What this is for, in UBR's order of priority (Francisco, 5 Dec): the rover drives smoothly by itself, follows
waypoints, gets out of trouble, recognises what should be an alert, and returns to base. Everything runs on one Jetson
Orin Nano, shared by the VLM that decides what to look at and how to move, SLAM, navigation, speech and sensor fusion.
Field tests are next week and must work with what exists. So the environment serves driving first, perception second,
sound third, the fleet fourth.

Rule for every number below: **measured** (from field data), **reported** (by UBR) or **assumed** (to replace). Nothing
assumed is presented as a result.

## 1. What we know, and from where

| Source | What it gives | Status |
|---|---|---|
| 7-min ZED 2i left-eye clip, dusk (4 Dec) | lens (f 252 px at 672x376, 110 deg unrectified), sky-metered exposure, vignetting, colour drift, motion blur, the robot's own wheel in view, body tilt and shake (pitch rate p50 5.4 deg/s), speed p50 0.22 m/s, 37% repeated frames (6.3 new frames/s), terrain mix | measured, in `gym/` and the twin |
| UBR (Francisco, Filipe, Rodrigo) | camera 0.19 m, Orin Nano, JetPack 7.2, XM125 radar, lidar, IMU, motor values, own alert link, rover variant AAD, ReSpeaker mic array in the office, about $1,500 hardware per rover (70% camera and Jetson) | reported |
| Francisco's round recordings (promised) | video of full rounds plus what his logging tool saves | coming |
| Monday office session (section 6) | sound, terrain, commands vs motion, camera calibration | to record |
| The partner's site stages and PhysX rover bench | kerbs, slab lips, slopes, real site geometry, crossing tests | exists on UBR's side; FSP adds layers, never edits it |

## 2. The environment, layer by layer

### 2.1 Sensors

- **Camera (done).** Measured lens and look, body-follow camera, per-capture tilt matching the field (`gym/lens.py`,
  `gym/look.py`, `ugv-a` profile). Next: frame drops at the measured 6.3 new frames/s for anything temporal.
- **IMU (assumed until logs).** Angular rates from the clip's measured body motion, plus a bias and noise model.
  Replace with the logged IMU when the first round recording arrives.
- **Wheel odometry and slip (assumed until Monday).** Commanded speed vs body speed per surface class. Slip is the gap
  between them: the same signal the brain needs to know it is stuck.
- **Radar (XM125, assumed).** A short-range 60 GHz presence and distance sensor: range-limited, sees people through
  grass and in the dark, no class. Modelled as a detection probability by range, with a false-alarm rate, until logged.
- **Lidar (reported).** The partner's planning puts its 2D plane at 0.19 m: it does not see kerbs lower than that.
  That is a navigation trap by itself.
- **Microphones (ReSpeaker, 4-mic array, USB).** Modelled from Monday's recordings (section 2.5).

### 2.2 Terrain and traps

Surface classes seen in the clip, each with a traversal cost, a slip probability and a stuck probability:
asphalt, cracked paving, kerb (10 to 18 cm step), gravel, grass verge, tall dry grass and weeds, steep grass bank
(up to about 30 deg), bare earth with rubble, metal stakes. The first values are assumed, then fitted to Monday's runs
and to the partner's PhysX crossing results (kerb and slab-lip angles).

A **trap** is a place where a real run slowed, slipped, stopped or needed a human. Every trap from a recording becomes
a seed in the twin: 500 variations of light, angle, speed and approach around it.

### 2.3 The rover and its brain in the loop

- Motion: the measured speed, stop and turn distributions, then the logged commands.
- **Thinking time.** The VLM's decision latency on the Orin Nano is the key unknown. Francisco wants it to drive smoothly
  and not stop to think. The twin runs the policy at the measured decision rate, so a slow decision costs distance,
  time or a collision, as on the robot.
- **Modes.** A fast mode on easy ground and a careful mode in new places, when stuck or with a dirty lens. The twin
  scores each switching rule on success, energy and time, instead of arguing it.

### 2.4 Scenarios

| Family | Examples | Scored by |
|---|---|---|
| Rounds | the reference round on a site graph; random legs weighted by risk and staleness | staleness per segment, revisit time, distance per charge |
| Waypoint legs | straight, through a gap, across a kerb at its cut, up a bank, through tall grass | reached, time, interventions, slips |
| Navigation traps | each recorded trap, varied | stuck rate, recoveries without a human |
| Threats | fence cut or hole, person at a gate after hours, person crouching or crawling near the fence, left object, decoy sign | found, time to detect, location error, no suppressed alert |
| Sensor faults | dusk glare, dirty lens, grass on the lens, GNSS loss, link loss | alert still raised, patrol continues, evidence queued |
| Sound events | impulsive sounds, breaking glass, a shout, a vehicle, at 5 to 30 m, in the open and behind a wall | detected, bearing error, false alarms per hour |

### 2.5 Sound

- **Board.** The office's ReSpeaker is a 4-microphone circular array with USB, on-board direction of arrival and
  voice activity detection, at 16 kHz at most. Check which version it is: the product page lists the XVF3800 chip and a
  35 x 86 mm board, while older v2.0 boards are round.
- **Model, once Monday's data is in.** Motor and fan noise by speed and surface, measured; spherical spreading plus a
  ground reflection; a loss for a wall in the way, measured with the clap behind a wall; direction error by signal-to-noise
  ratio, measured with the claps at known bearings. Rodrigo's points stand: inside the shell the array may be useless,
  and on top it must not block the lidar.
- **Why it earns its place, per the conversation.** It hears what the camera cannot see (behind walls, far, in the dark),
  wakes a resting rover for almost no power, and keeps working when other sensors fail. The twin will say how much it
  adds per threat scenario before anyone builds it in.

### 2.6 The fleet

Rules from the conversation, each one a parameter the twin can score:

- never go further from a charger than the battery allows with a margin;
- with more than one rover, keep another rover in view or in range;
- keep at least one rover watching each key spot;
- make routes hard to predict;
- when in doubt, choose safety over coverage;
- a rover charging at a critical spot still watches it (Francisco).

The trade-off scored for each fleet size and rule set: share of the area covered per day, share of time a key spot is
watched, and the chance of a flat battery or getting stuck. Evaluate on a synthetic site graph in the public repo, then
on real site graphs on UBR's machines only.

## 3. What gets trained, in order

1. **Round replay and triage.** From each recording: what the brain saw and decided, where it failed, and the traps it
   hit. This is Francisco's "see where it failed" and the input to everything else.
2. **Stuck and slip predictor.** From camera, IMU and odometry: will the next few metres stall or slip? Labels come for
   free from commanded vs actual motion. Trained in the twin, checked on recordings.
3. **Waypoint following,** scored in the twin on the waypoint legs and traps, then on the robot in shadow mode.
4. **Detector** (person, vehicle, fence damage, object): now trained on field-matched frames. Its first real score
   comes from the labelled clip.
5. **Sound events and bearing,** after Monday.
6. **Fleet rules,** evaluation first; learning only once the rules are scored.

One network for everything is the long-term aim. To start, several small specialists plus the VLM as the arbiter is
easier to test one at a time, and the twin can score both.

## 4. How we know it is calibrated

The twin is calibrated when the same measurement gives the same distribution in the twin and in the field:

- camera: exposure, clipping and colour statistics; lens straightness;
- motion: pitch, roll and yaw rates, speed, stop durations;
- terrain: slip and stuck rates per surface class;
- sound: noise floor by speed and surface, bearing error, wall loss;
- perception: detector recall and false alarms on labelled field frames, with Clopper-Pearson intervals.

Each check is a test with a tolerance. When a field recording shifts a number, the twin follows.

## 5. Constraints

- Nothing is installed or run on the rovers' Jetsons without Francisco's agreement. Monday's recordings use the
  rover's existing logging and a laptop for the microphones.
- Training on field recordings needs UBR's written permission. Labelling them for a test set does not.
- Site data stays on UBR's machines. The public repo has generic sites only.
- Faces are blurred before anyone labels frames.

## 6. Monday office session (60 to 90 min)

Goal: the baselines that the twin cannot extrapolate. No installs on the Jetson: the ReSpeaker goes on a laptop by USB,
taped to the rover, and the rover logs what it already logs.

1. **Sync (1 min, repeated at the end).** A sharp clap in view of the camera, with the laptop clock and the rover clock
   both noted. Every stream lines up on it.
2. **Camera (5 min).** Copy the camera's factory calibration file, if Filipe agrees, and film a checkerboard at a few
   distances and angles.
3. **Noise floor (5 min).** Rover still with motors off, then idle; then driving slowly and fast on flat ground.
4. **Bearing (10 min).** Rover still. Claps at 5 m and 15 m at 0, 90, 180 and 270 deg from the front. Note distance and
   angle for each. A voice at 5 m. The same with motors running.
5. **Behind a wall (5 min).** A clap behind a wall or corner, distance and angle noted.
6. **Terrain (30 min, 2 to 3 min each).** Flat asphalt; paving; a kerb at its cut and straight on (success and failure);
   gravel; grass verge; tall grass and weeds; a slope; mud or loose ground if there is any. Include stops, starts and
   in-place turns. Save the commands sent to the motors, the motor values, the IMU and the battery for each.
7. **Dusk or dark (10 min, if possible).** A short repeat of steps 4 and 6 at low light.
8. **Notes.** One line per segment: time, surface, what happened, anything odd.

Files stay on UBR's machines or the DGX; only the measured numbers come into the FSP repo.

## 7. What FSP builds next (generic, no site data)

- Scenario schema: waypoint legs, traps by reference, sound sources, sensor faults.
- `gym` sound model and bearing-error model, fitted to Monday's numbers.
- Round replay: recording -> timeline -> failure points -> twin seeds.
- Stuck labels from commanded vs actual motion.
- Fleet evaluation on a synthetic site graph, scored on coverage, key-spot watch time and stranding risk.
