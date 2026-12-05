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

## What a full run proves, and what it does not

It shows that the pipeline is reproducible end to end and how the detector and the patrol policy do on synthetic data,
with every number labelled. It does not show field performance: there is no labelled FIELD test set yet, the
robot computer is not touched, and all non-camera sensor numbers are assumed.
