# Patrol decision policy

The part of full self-patrolling that decides **where each rover should be next**: which fence to look at, when to
watch a key spot, when to avoid risky ground, when to go back and charge. The robot's own stack drives between the
points it picks. It trains now, on synthetic sites, and every assumed number gets replaced as field logs arrive.

```
python3 fsp_patrol/test_patrol.py                          # simulator checks
python3 fsp_patrol/train.py --out runs/patrol-01            # behaviour cloning, then PPO; eval.json at the end
curl -fsSL https://fsp-ubr.marco-149.workers.dev/get/gym.sh | PATROL=1 bash          # on the DGX (CPU)
curl -fsSL https://fsp-ubr.marco-149.workers.dev/get/gym.sh | PATROL=1 ROVERS=3 MICS=1 bash
```

## The simulator (`env.py`)

- **Sites.** Generated from a seed: fence, buildings, roads with kerbs and gaps, paving, grass, tall grass, banks; a
  route graph of about 180 nodes; 44 fence segments; 2 chargers; 3 key spots. No real site. A real site graph can be
  loaded on the owner's machines only.
- **Rovers.** Speed, energy and stuck risk per surface; a battery; charging at a charger; stranded at 0; out of action
  for 30 minutes when stuck (a human recovers it).
- **Watching.** A fence segment is seen from a node within 30 m with line of sight past buildings; a key spot within
  25 m. Seeing resets its staleness.
- **Intruders.** About one an hour, at a random fence segment, for 15 minutes. A rover that sees the segment detects
  them with a probability for day or night; with microphones it can also hear them within 45 m, through buildings.
- **Sensors.** Each rover carries a kit: camera (30 m, line of sight, day/night), microphones (45 m, through
  buildings), radar (10 m), lidar (15 m), each with its own detection probability, false alarms per hour and power, all
  assumed until measured. Any sensor raises an alert; the camera, or two sensors within 2 minutes, confirms it. An
  unconfirmed alert cues the nearest free rover to go and look. IMU plus wheel odometry halves stuck risk by catching
  slip early (assumed).
- **Telemetry (`telemetry.py`, SIM).** With `Patrol(..., telemetry=[])` the sim logs, per rover and per step:
  position, odometry, battery Wh and comms state (LTE or LoRa fallback); every sensor hit with range, and for the mic
  array a direction-of-arrival bearing with Gaussian error (a bearing only: no audio is simulated or stored); false
  alerts by sensor; IMU slip-guard catches, stuck and stranded events. It draws from its own random stream, so scores
  are identical with it on. `train.py` writes `telemetry.jsonl` (schema `fsp.patrol-telemetry/0.1`, header with every
  parameter and its source) for the learned policy on development sites 100 and 101, and its sha256 goes into the signed
  run manifest. These are behavioural models with assumed numbers; the detector itself trains on camera frames only.
- **Reward.** +10 per detection, -5 per stuck, -50 per stranded rover, and a cost for fence left stale.

| value | now | replaced by |
|---|---|---|
| speed per surface | planning 1.0 m/s on asphalt; 0.25 to 0.5 on rough ground (field clip median 0.22 m/s) | round recordings: commanded vs actual |
| stuck risk per surface | assumed | round recordings, Monday's terrain runs, the partner's crossing tests |
| energy | assumed 220 Wh battery, 40 to 90 W driving plus 15 W compute | battery logs |
| detection | assumed 0.85 day, 0.45 night | `field_eval.sh` recall by distance band and light on labelled field frames |
| hearing | assumed 0.35 within 45 m | `fieldkit/audio_analyze.py` on Monday's recordings |

## The policy (`train.py`)

One small network scores every candidate move from its features (staleness it would see, key spots, travel time,
stuck risk, battery margin after the move, distance to the other rovers, night, microphones, and a pull towards the
stalest unwatched fence). It is the same network for any site and any number of rovers. It starts by copying the
ground-station rule (the baseline: stalest unclaimed fence, cheapest path, charge at the reserve), then improves with
PPO. Evaluation is on 20 sites it never trained on, against the UBR loop, map/ground-station rule and random moves, with paired 95% intervals.

## Scenario families (`scenarios.py`)

Six seeded families: unseen layout, weather degradation, sensor fault, comms loss, distraction and low-battery
handover. Each has a plain-words description, the metric and a pass bar that is a target (mostly "at least the
ground-station rule on the same seeds"), not a result. Training draws episodes from the families and replays failed
seeds, mutated, at 3x weight (`--curriculum`, default on); it logs `fail/<family>` and a quick `suite/<family>` check
every `--suite-every` iterations. The final evaluation runs `--suite-eps` episodes per family on evaluation seeds that
never overlap training seeds, plus rover scaling (1 to 5) and detection-vs-distance curves. Weather and fault numbers
are assumed (`CFG["weather"]`, `CFG["faults"]`).

Everything here is **synthetic**. A learned policy goes on a robot only in shadow mode first, and only with the robot
owner's agreement.

## Audio comparison (`listening.py`, `audio_ablation.py`)

Three-way patrol comparison on identical scenarios: audio OFF vs one listening arm per audio model, same policy,
same seeds. Each listening arm differs only in the mic parameters its `fsp_audio` eval measured (detection
probability, false alarms per hour, bearing error at the 1.0/h operating point). The on/off ablation alone could not
do this: it ran with whichever audio parameters were already loaded, so comparing two models meant training the whole
patrol twice with a different learned policy each time.

```
python3 fsp_patrol/audio_ablation.py --out runs/audio-ablation-01 \
    --audio-eval ~/fsp-audio/<current>/eval.json --audio-eval-hardneg ~/fsp-audio/current/eval.json
```

Default policy is the ground-station rule (no weights needed); `--policy patrol-listen/policy.pt` runs it against a
trained listening policy instead. Writes `audio_ablation.json`: per listening family and arm the detection rate
(with 95% interval), false alerts per hour, stale share / coverage, confirmed share and false confirmations per
fleet hour, plus a pooled overall per arm and the deltas. A full run can record the same comparison in
`eval.json["listening"]["audio_comparison"]` with `train.py --audio-eval-hardneg <eval.json>`. Every number SIM.
