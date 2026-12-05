# The FSP full run

One paste on the training machine runs the whole self-patrolling loop on synthetic data and shows it live on the hub:

```
curl -fsSL https://fsp-ubr.marco-149.workers.dev/get/gym.sh | FSP_FULL=1 bash
```

Stages: render images, train the detector (CAMS2 recipe), score it with operating points, export and time it on the
DGX GPU, train the multi-rover patrol policy, optional FIELD false alarms on real footage, post. The state lives in
`~/fsp-full/current/pipeline.json`; pasting the same line again skips finished stages (`NEW=1` starts a fresh run).
The hub page is `/hub/#/run/<run id>` (the gym page links the latest full run).

## What each number is

Every row on the scorecard carries one label:

| Label | Meaning |
|---|---|
| SIM | rendered frames (detector) or the patrol simulator |
| FIELD | real footage, measured on the training machine; posted private, never on the public hub |
| DGX | measured on the training GPU, not the robot computer |
| ASSUMED | a sensor value nobody has measured yet |

## Sensors: what is trained and what is modelled

- **The detector trains and is tested on camera frames only** (synthetic RGB from the three.js twin, exact boxes).
  No audio, radar, lidar or IMU data goes into it.
- **Mics, radar, lidar, IMU, battery and comms exist only in the patrol simulator**, as behavioural models with
  assumed numbers until field logs replace them:
  - mic array: direction-of-arrival bearing to the source plus Gaussian error (assumed spread); no waveform is
    simulated or stored;
  - radar and lidar: hit probability by range and line of sight; no point clouds;
  - IMU: a slip guard that catches a share of slips before the rover gets stuck;
  - odometry: distance along the route graph; battery: Wh per edge by surface plus idle and sensor draw;
  - comms: LTE with a LoRa fallback, a 2-state model.
- The camera's detection rate in the patrol sim (day, night) can come from the detector's SIM operating point
  (`--detector-eval`); its false-alarm rate per hour stays assumed, because a per-frame false-positive rate is not a
  per-hour alert rate.
- No hardware specification is assumed beyond what `fsp_patrol/env.py` lists, and each value there is tagged with its
  source. Replace them from field logs (`fieldkit/`, `gym/field_fa.py`) as they arrive.

## Simulated telemetry

`fsp_patrol/train.py` writes `telemetry.jsonl` for the learned policy on held-out sites 100 and 101: schema
`fsp.patrol-telemetry/0.1`, a header with every parameter, its value and its source (assumed, SIM detector operating
point, or field-measured), then one line per event per rover (moves with position, odometry, battery and comms state;
sensor hits with range and DoA bearing; false alerts by sensor; slip, stuck and stranded). Its sha256 is in the signed
patrol manifest (`fsp-manifest-patrol.json`). The hub shows a small summary: detections per sensor over time, DoA
error, battery per rover, slip events, odometry and comms share, all labelled SIM and ASSUMED.

## Data card

Each detector run and each full run posts a data card (`gym/datacard.py`, schema `fsp.data-card/0.1`): dataset id and
version (train manifest hash), images per split, simulator generation and build hash (sha256 of the simulator script
the captures were rendered with; older captures say "not recorded"), sites and seeds, camera profiles and the hash of
the profiles file, the test-set hash, the gym bundle hash, the patrol sites and the telemetry stream hash. It holds
counts and hashes only, never local paths or capture names.

## Scenario families and the curriculum

The patrol policy trains and is scored on six seeded scenario families (`fsp_patrol/scenarios.py`). Each episode gets a
procedural layout (buildings, internal fences with gaps, docks, key spots). Every weather, fault and battery number
below is assumed and listed in `env.py` CFG.

| Family | What happens | What it tests |
|---|---|---|
| Unseen layout | a layout never used in training | general patrol habits, not a memorised map |
| Weather degradation | two hours of rain lower camera and lidar; wind raises mic false alarms | leaning on the sensors that still work |
| Sensor fault | one rover's camera goes blind; another's battery drains faster | covering for a degraded teammate |
| Comms loss | two hours of link loss with packet loss | acting on what each rover senses itself |
| Distraction | a loud cue on one fence with nothing there while a quiet person nears a key spot | checking the cue without abandoning key spots |
| Low-battery handover | three rovers start low and the site has one dock | taking turns at the dock without leaving key spots unwatched |

Each family has a metric and a pass bar. The pass bars are targets, mostly "at least as good as the ground-station
rule on the same seeds", and the hub shows them as targets, not results. Evaluation seeds (from 20000) never overlap
training seeds (from 200000).

Curriculum: every training episode is drawn from a family; an episode that fails (missed intruder, stuck or stranded
rover, key spot unwatched too long) goes into a replay buffer and comes back mutated at 3x weight. The run logs the
failure share per family per iteration (`fail/<family>`) and a quick 2-episode check per family every `SUITE_EVERY`
iterations (`suite/<family>`). At the end it runs the full suite (`SUITE_EPS` episodes per family, Wilson 95%
intervals), rover scaling from 1 to 5 rovers on held-out sites, and the per-sensor detection-vs-distance curves.

## Detector under weather and lens effects

`eval_detector.py --corrupt fog,rain,glare` (on by default in the full run, `CORRUPT=`) scores a fixed subsample of
the same held-out test images (`CORRUPT_N`, default 300) clean and with image-space fog, lens raindrops and dusk glare
(`gym/corrupt.py`, deterministic per image, assumed strengths). Both numbers use the same scorer and the same test-set
hash, so the drop is comparable. These are synthetic effects on synthetic frames, labelled SIM, and say nothing about
real weather on a real lens.

## The full-run page as a story

`/hub/#/run/<id>` reads as six chapters, one per stage: building the world (render and data card), learning to see
(detector curves), facing bad weather (held-out scoring with fog, raindrops and glare), getting fast enough (export and
DGX latency), learning to patrol (patrol policy and the six scenario tests), and what it proves and does not. Each chapter
has one plain sentence, one hero visual, a few key numbers and a "what it learned" line once it is done; everything else
(loss and per-class curves, operating points, the six test cards, the frontier, scaling, distance, site map, energy,
telemetry, data card, full scorecard, the radar) sits in "details" inside the chapter it belongs to. A progress spine at the
top and three headline numbers (sees, speed, patrols) follow the run; the numbers glide when a refresh brings new values.
Future chapters are muted with "coming next". The only time estimates shown are the detector's (epochs so far, capped by the
training time cap) and the patrol's (iterations so far); both are labelled estimates. Every number keeps its SIM, FIELD,
DGX or ASSUMED label. The 20 s refresh swaps only chapters whose content changed and keeps open sections open, so the page
does not jump. "Presenter view" enlarges type and hides details and future chapters for a projector. Motion respects
`prefers-reduced-motion`. The page only reads `/api/runs/<id>`, the linked detector and patrol runs and the final eval; it
adds nothing to what the gym posts. The overview and the Runs page carry a small entry card that says which chapter the
latest full run is in.

## What a full run proves, and what it does not

It shows that the pipeline is reproducible end to end and how the detector and the patrol policy do on synthetic data,
with every number labelled. It does not show field performance: there is no labelled FIELD test set yet, the
robot computer is not touched, and all non-camera sensor numbers are assumed. Scenario results show how the policy
behaves under assumed conditions in the simulator; they are not a safety claim about any robot.
