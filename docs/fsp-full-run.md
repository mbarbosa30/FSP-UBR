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

`fsp_patrol/train.py` writes `telemetry.jsonl` for the learned policy on development sites 100 and 101: schema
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

## Can you trust this patrol? (recipe v3)

After training, the patrol stage runs `fsp_patrol/zoo.py` and writes a proof-of-patrol certificate into `eval.json`, which the
run's signed attestation covers. The full-run page shows it as its own chapter.

- **Strategy zoo.** Eight strategies on the same 40 unseen sites (layout v2) with the same intruder arrivals: random, fixed loop, loop + alerts, sectors,
  randomized coverage, information gain (Bayesian search), the ground-station rule and the learned policy. Every one runs under
  the same battery safety layer. Each is compared with the rule site by site, with a bootstrap 95% range.
- **A watching attacker.** It watches 4 shifts on a site, picks the fence point most often left unwatched for 10 minutes,
  then strikes right after a rover leaves it on 4 fresh shifts. Its success rate is the strategy's *exploitability*. A naive
  attacker (random point, random time) is shown beside it.
- **Predictability.** Route entropy is the bits of choice per decision, H(next node | current node); revisit-gap
  regularity is the coefficient of variation of revisit gaps.
- **Cost and capacity.** Wh per km driven, Wh per intruder found and detections per rover-hour. The zoo also runs at 1x, 4x and about
  10x the area with 3 to 9 rovers. Bigger sites get more obstacles, and intruders scale with fence length.
- **Pareto front.** The strategies no other strategy beats on detection, exploitability and Wh per detection at once.
- **Honest coverage.** A fence point counts as watched only through a sensor whose detection probability there and then is at
  least 0.4. A blind camera or night rain no longer counts as watching.
- **Comms loss is real.** During an outage, rovers keep their last picture of each other's positions and plans.
- **Telemetry 0.2.** Each intruder's arrival, detection, confirmation and departure. Each decision, with the learned policy's
  probability and the entropy of its choice. Predicted vs used energy. An offline scorer recomputes detection from the stream
  and checks it against the sim.
- **Export parity.** `gym/parity.py` scores PyTorch, ONNX and TensorRT FP16 on the same test frames. An export that loses more
  than 0.01 mAP50 is flagged.
- **Sim-to-real gap (optional).** With `FIELD_SIG=<field_sig.json>`, `gym/clip_signature.py` measures how far the rendered
  training frames are from a real clip's aggregate signature (shake, blur, exposure, skyline, clutter).

Everything here is SIM with assumed sensor and energy values. FIELD replaces it claim by claim as field logs arrive.

## What a full run proves, and what it does not

It shows that the pipeline is reproducible end to end and how the detector and the patrol policy do on synthetic data,
with every number labelled. It does not show field performance: there is no labelled FIELD test set yet, the
robot computer is not touched, and all non-camera sensor numbers are assumed. Scenario results show how the policy
behaves under assumed conditions in the simulator; they are not a safety claim about any robot.

### Light charts (v2)

The hub now uses a light briefing style: off-white paper, hairline grids, 1.5 px data strokes, one accent blue with a warm orange as the colourblind-safe second colour, tabular numbers. Presenter view is the high-contrast mode (darker ink and lines, larger type).

Charts live in `web/hub/viz.js` (no dependencies, plain SVG strings):

- Scales fit the data with padding instead of always 0 to 1. Wherever a zoomed axis could mislead, a faint 0-to-1 strip under the chart shows where the window sits.
- Training: per-epoch line plus a smoothed line, best-epoch marker, change since epoch 1; loss and per-class small multiples in the fold.
- Weather: dumbbell per class, clean against fog, rain and glare.
- Operating points: recall at 1, 5 and 10 false positives per 1,000 frames with Clopper-Pearson bars. There is no PR curve in the eval output, so this stands in for one.
- Speed: p50 to p95 per engine against a 30 fps budget (assumed camera rate); INT8 shows as not built yet.
- Patrol: detection per iteration against the ground-station rule, a scenario matrix with Wilson intervals, efficiency frontier, scaling with gain per added rover, detection against distance per sensor, time-to-detect curves, a shift clock (the sim shift has no day and night split), energy per rover, site coverage and the curriculum.
- The chapter spine doubles as a pipeline diagram with a small live state per step (frames, epoch and score, worst weather, p95, patrol iteration, posted).
- Hearing slots show "coming next" until the audio stage posts data.

### Story page v3: hearing chapter, illustrations, motion

- Seven chapters now: hearing ("Learning to listen", the `audio` stage) sits between speed and patrol. A run without an audio stage shows it as skipped.
- Hearing charts (`web/hub/viz.js`): a direction fan (median and 90th percentile bearing error around the true direction, against the simple SRP-PHAT baseline) with small fans by distance; hearing against distance (the patrol sim's assumed camera, hearing and fused curves, plus the hearing model's measured recall by range); microphones on vs off per listening family on the same seeds with Wilson whiskers; sentinel power against detections. All SIM; range and power models ASSUMED.
- Every main chart carries a "how to read" line and a "what it means" line written from the posted numbers. Glossary terms (mAP50, recall, DoA, Wilson interval, operating point, p95, F1, epoch, ablation) have plain-words tooltips on hover and keyboard focus.
- `web/hub/illus.js`: original line illustrations per chapter (no robot photos or real imagery), a hero mini-map that replays the posted rover tracks from the patrol telemetry (rings mark logged microphone bearings) or, before telemetry exists, an illustrative loop labelled "Illustration, not data". Numbers count up on first view, lines draw in once, the active chapter pulses; all motion is off under prefers-reduced-motion.
- Theme: page #f4f5f7, white cards with a soft shadow, ink #14171f, body #2b303a, accent #1d4ed8, secondary #c2410c, 2 px data strokes.

### Story page v4: real twin hero, filmstrip, less text

- Hero: a still of our own simulated airbase twin (`web/hub/twin-airbase.jpg`, rendered from /sim/#airbase-1), slow pan (off under reduced motion). "Explore the 3D twin" swaps in the live /sim/ iframe on click only. Patrol telemetry, when posted, shows as a small replay inset. Only headline numbers that exist are shown; the rest are one line.
- Learning to see: a filmstrip of the same synthetic test frame as scored by earlier detectors, matched by scene from the replay manifests the eval already posts (`card.replay`). Each model had its own test set, so it is one frame, not a score. Per-epoch samples of the current run appear when the detector run's config carries `samples_key` pointing at a blob `{frames:[{epoch,key,w,h,gt,pred}]}` (same box format as `hj.replay/0.1`); until then a labelled placeholder says so.
- Hearing: the direction fan is the hero chart, ears on vs off and the sentinel beside it; the F1 curve and range chart moved into a fold.
- Chapters that have not started collapse into one "Coming tonight" row. "How to read" text moved into a tooltip; the data-driven "what it means" line stays. What it shows / does not show is always on the page.

## Epoch filmstrip (SIM only)

From the 6 Dec bundle the detector picks one fixed synthetic validation frame (most countable boxes), posts it once as
`samples/<run>/f.jpg`, names `samples/<run>/index.json` as `samples_key` in the run config, and every `SAMPLE_EVERY` epochs
(default 2, plus the last one) re-scores that frame with the newest checkpoint in a low-priority CPU-only child process and
re-posts the index (hj.replay/0.1 boxes). It never touches the GPU, a failed sample is skipped, and `SAMPLES=0` turns it off.
FIELD datasets never get samples (the trainer skips them, `epoch_sample.pick` refuses them, and the hub refuses FIELD frames).
A run already in progress keeps the bundle it started with, so this only takes effect on the next paste.
