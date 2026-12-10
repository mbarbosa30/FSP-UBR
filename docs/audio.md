# Audio: hearing what the camera cannot see (SIM track)

Status: simulated only. Every number this track produces is labelled **SIM** until a field recording is scored with
`fsp_audio/field_eval.py`, which labels its numbers **FIELD**. No real UBR audio has been used.

Scope: protection, surveillance, prevention and safety. The model flags intrusion cues (a fence being climbed, cutting,
footsteps, voices, glass, impacts) and their bearing so a person or the camera can look. It does not target anything,
and nothing here is a safety-critical claim.

## 1. The board

The office array is a reSpeaker with the XMOS XVF3800 (vendor spec, Seeed wiki,
https://wiki.seeedstudio.com/respeaker_xvf3800_introduction/, read 5 Dec 2026):

| item | value | source |
|---|---|---|
| microphones | 4 PDM MEMS on a 66 mm square (a 44 mm variant exists); -26 dBFS sensitivity, 64 dBA SNR, 120 dB SPL overload | vendor spec (product page, read 7 Dec 2026) |
| on-board DSP | echo cancelling, beamforming, noise suppression, direction of arrival, voice activity | vendor spec |
| USB firmware | `16k6ch` (16 kHz, 6 channels) and `48k2ch` | vendor spec |
| on-board bearing | readable over USB control (`DOA_VALUE`, `AEC_AZIMUTH_VALUES` via `xvf_host`) | vendor spec |
| mic coordinates | (±0.033, ±0.033, 0) m for mics 0-3, as the board reports them (`AEC_MIC_ARRAY_GEO` example in the wiki) | vendor wiki; check on the board |
| geometry used | `xvf3800` (the board's own positions; default), `xvf3800-44mm`, and `v2-circle` / `square-35mm` for older boards, same presets as `fieldkit/audio_analyze.py` | board-reported |
| channel map on 6 ch | XVF3800: 0 conference (processed), 1 ASR (processed), 2 to 5 raw mics 0-3. The old XVF3000 v2.0 board: 0 processed, 1 to 4 raw, 5 playback. `fieldkit` picks by device name | vendor wiki |
| sensitivity | -26 dBFS at 94 dB SPL | vendor spec |
| gain / timing mismatch between mics | 1 dB sd, 5 us sd | assumed |
| self noise | -90 dBFS (from the 64 dBA SNR) | vendor spec |
| mount | 0.30 m above ground on the top deck (the rover's camera sits at 0.15 m, its lidar at 0.19 m), facing the front, motor 0.12 m behind and 0.22 m below | assumed |
| rover motor and track noise | 52 (idle) to 70 (turning) dB SPL at 1 m | assumed until Monday |

Every assumed value lives in `fsp_audio/array.py` (`DEFAULTS`, `SOURCES`) and is written into each clip manifest with
its source tag. `ChannelModel.from_measured("monday-01/measured.json")` replaces the mount rotation and motor levels
with measured ones and retags them FIELD.

## 2. How it works

```
scenarios.py   what can happen: 10 event scenarios, 8 false-alarm traps, beds, weather, ground, rover state
sources.py     procedural sounds (offline fallback; voice is a buzz through formants, no words)
fsd50k.py      open clips (CC0 and CC-BY only) fetched on the DGX at run time, licence per clip in bank.json
scenes.py      seeded 4-channel scenes: free field image source (+ ground, + wall), air absorption (ISO 9613-1),
               barrier loss (Maekawa), moving sources with fractional delays; pyroomacoustics for a source in front
               of a wall when it is installed. One manifest per clip with every parameter and its seed.
array.py       the channel: motor and track noise (near field), wind on the capsules, mic mismatch, self noise, clipping
features.py    4 log-mel maps + 6 GCC-PHAT maps (mic pairs) -> (10, frames, 64)
model.py       compact CRNN (3 conv blocks, one GRU, ACCDOA head): about 218 k params, about 104 M MACs per second of audio
baseline.py    energy detector + SRP-PHAT bearing, the thing the model has to beat
train.py       render -> train -> score -> attest -> post to huggingJorge
field_eval.py  score a fieldkit recording (local only)
```

Scenarios that matter for a patrol: a fence climbed out of the camera's view, an angle grinder or bolt cutter, footsteps
on gravel, voices behind a building (occluded), a vehicle approaching with lights off, a drone overhead, glass, a dog,
a gate banging. Traps that a useful detector must ignore: heavy rain, wind gusts, night animals, the rover's own motor,
distant traffic, aircraft overhead, substation hum, waves on a coast.

Labels are per 100 ms: which classes are active and the bearing of each, in the rover frame (0 deg = front,
counter-clockwise positive). Field labels use clockwise bearings from the front, the way people point; `field_eval`
converts.

## 3. What gets measured (SIM)

`eval.json` carries the test set's sha256 (over all clip manifests) and is attested with `gym/provenance.py`
(`fsp-manifest-audio-eval.json`):

- per-class F1, precision and recall with Clopper-Pearson 95% intervals;
- bearing error (median and p90) by SNR bin and by range bin, for the model and for SRP-PHAT on the same frames;
- false alarms per hour on event-free background (traps included) with exact Poisson (Garwood) intervals, per trap;
- recall at a false-alarm budget of 0.5, 1, 2 and 5 per hour, with the threshold chosen on validation background and
  reported on test, for all classes, intrusion cues only, and any event; the baseline gets the same treatment. A budget
  only means something when the validation background is at least 1 / budget hours long (the full preset renders 3 h of
  validation and 4 h of test background); shorter runs mark the row "not resolvable";
- size (params, MACs) and latency, labelled with the machine (`DGX` on the Spark; anything else says so). Jetson latency
  is not measured here.

The patrol sim reads the intrusion-cue operating point at 1 false alarm per hour (`fsp_patrol/train.py --audio-eval`)
and tags its mic parameters `SIM audio ...`; range stays assumed.

## 3b. Listening changes how the rovers patrol (fsp_patrol, SIM)

Hearing is not a bolt-on detection rate. With `fsp_patrol/train.py --audio-eval <eval.json>` (on by default in FSP_FULL
once the audio stage has run) the patrol sim runs in listening mode:

- **Observations.** Each candidate move also sees: an audio cue is active, how well the move points at the cue's guessed
  fence point, how much closer it gets, how much stale fence the rover would cover by ear if it parked there, and whether
  its microphones work. Cues carry a bearing with the audio model's SIM direction error and fade if nobody hears them again.
- **Behaviours.** Turn the camera to a bearing and look (the camera has a field of view in listening episodes); drive to a
  sound out of sight; the closest free rover takes a cue another rover heard (handoff); park as a listening sentinel at low
  power instead of driving home on a low battery; at night and in bad weather, audio leads and the camera confirms.
- **Families.** Behind a wall, beyond camera range (fog, a loud event far away), noisy night (rain, gusts, animals, a
  generator), microphone fault (one dead, one 60 deg off), several sounds at once, listening sentinel (35% battery, one far dock).
- **Metrics.** Time to cue, audio-led detections (behind cover, outside the camera's view, beyond camera range, at night),
  false investigations per hour, handoffs and their delay, parked share, W parked vs driving, detections while parked,
  coverage by ear.
- **Ablation.** The same learned policy (and the rule) on the same seeds, microphones on vs off: same layouts, intruders,
  arrival times, camera field of view and parking power; only the ears differ. Plus per-look range curves (camera vs
  hearing vs fused, ASSUMED models) and rover scaling with and without ears ("how many rovers with ears match 3 without").

Listening parameters (`env.CFG["audio"]`) are ASSUMED and conservative: hearing range 60 / 30 / 12 m for loud / normal /
quiet events, 0.7x through a wall, shrunk by rain (0.7x) and wind (0.6x); camera field of view 110 deg; a parked sentinel
draws 6 W with its camera looking a quarter of the time. Only hearing recall, false alarms per hour and bearing error come
from the SIM audio model, and the run's parameter sources say which. With listening off, every episode is exactly the
original one (tested).

## 3c. Hard negatives (training only)

The posted eval (run-e23e959b) fires **6.125 false cues per hour at the 1/hour operating point** while the
validation background gave 0.333/h — the threshold does not transfer, because the model has never had to reject the
sounds that tempt it. A hard negative is a confusable sound rendered as a localised source in a training event clip
but labelled as background, so the model learns the boundary instead of firing on it:

| kind | what it is | where it comes from |
|---|---|---|
| animal | an animal that is not a dog (cat, livestock, wild animal) | FSD50K `neg:animal`, CC0/CC-BY only |
| machinery | an engine or fan that is not cutting or a vehicle | FSD50K `neg:machinery`, CC0/CC-BY only |
| rain, wind | a bed clip rendered as a point source near the rover, not a diffuse bed | FSD50K `bed:rain` / `bed:wind`, or procedural |
| footsteps | the target class rendered far away and quiet — the same sound, below the alerting condition | FSD50K event clip, or procedural |
| vehicle | the target class rendered far away and quiet, but PASSING BY (tangential, bearing drifts, range never shrinks) — a static far vehicle is not below the alerting condition, it is a `vehicle_lights_off` event at the same range and capped SNR, and the static version taught the model to suppress vehicle events (recall 0.180 → 0.15 in run-532e3b7b) | FSD50K event clip, or procedural |
| drone | a procedural drone hum (no FSD50K class) | procedural |

Rules, enforced in code, not by convention: hard negatives exist **only in the training split** — `render_split`
forces the share to 0 for val, test, val_bg and test_bg, and `make_clip` only renders one in an event clip — so
the eval that judges the experiment is exactly the eval that judged the baseline (same test set, same fingerprint).
A negative never touches the active or azimuth labels. The FSD50K fetch keeps the licence filter (CC0/CC-BY only;
CC-BY-NC and Sampling+ skipped and counted), the per-clip provenance in `bank.json`, and the clip-level split rule
(a clip's split is fixed by its id hash, so a negative clip can never appear in the eval). No MUSAN is used anywhere
here — it stays the held-out noise stress test. The model, the preset and the operating-point logic are unchanged.

Knob: `--hard-neg <share 0..1>` on `fsp_audio.train` (env `AUDIO_HARD_NEG`; `AUDIO=1` on the DGX stage passes it
through, and fetches the confusable clips with `--per-neg`, default 40 per class, only when it is set). Default 0,
off: a run without the knob renders byte-identical data to the old recipe. The share, the rendered count and the
per-kind counts are recorded in the training split's `done.json`, the dataset card, `eval.json`
(`hard_neg_share`) and the hub run config, so a later reader can tell whether a model trained with hard negatives.

**Gate:** on the same eval, false cues per hour at the 1/hour operating point fall from 6.125/h toward **≤ 2/h**
with intrusion-cue recall at that budget not below **0.32**. If the mix cannot move that number, the run's own
numbers say so — the gate is the eval, not the claim.

## 3d. Held-out noise stress test (MUSAN, test only)

Validation background underestimates test false alarms 2–3x at every threshold, because both are drawn from the
same simulated beds. `fsp_audio/musan.py` scores a trained run on MUSAN noise and music (OpenSLR SLR17,
CC BY 4.0) — genuinely unseen sound, rendered as a point source through the same SIM renderer. Every clip is
background, so every predicted event is a false alarm, reported per threshold next to the SIM test-background
rate at the same threshold. MUSAN is **never trained on**: no training-path module imports it (a test scans
for it), and `docs/musan-fence-2026-12.md` has the design and the DGX commands. Speech is a separate probe
only (voice should fire on read speech); it is never counted as false alarms.

## 4. What SIM can and cannot tell us

Can: whether the pipeline learns at all, which classes and traps are hard, how bearing error grows as SNR drops and
range grows, whether a learned model beats the energy + SRP-PHAT baseline at the same false-alarm budget, and whether it
is small enough to be worth trying on a Jetson.

Cannot: real recall or false alarm rates on a site. Those depend on things we have not measured: the real motor and
track noise, the enclosure and where the array sits (inside a shell it may be useless, on top it must not block the
lidar), real wind on the capsules, real walls, the board's true mic positions, and real site sounds. Synthetic data
from open clips also leaks the recording style of those clips. Treat SIM numbers as a ranking of designs, not a promise.

## 5. What the Monday recording replaces

`fieldkit/audio_record.py` + `audio_analyze.py` produce `measured.json`. From it:

- noise floor by rover state (off, idle, slow, fast, turning) replaces the assumed motor levels;
- claps at 5 and 15 m at known bearings give the array rotation (replacing `mount_yaw_deg = 0`) and bearing error vs SNR;
- the clap behind a wall gives a measured wall loss to check the Maekawa model;
- `field_eval.py --session monday-01 --labels labels.csv --run ~/fsp-audio/current` gives the first FIELD numbers:
  per-class recall where labelled, bearing error, and false alarms per hour on the unlabelled background. With
  `--onboard-doa board.csv` it scores the XVF3800's own bearing on the same events.

Monday's audio stays on Marco's machines or the DGX. Only measured numbers come into the repo.

## 6. Onboard bearing vs our model: a measured choice

The XVF3800 already gives a bearing and voice activity for free, with no Jetson compute. Our model costs compute but can
say *what* it heard (not only voice) and may hold up better in motor noise. Which one the robot uses is decided by
`field_eval --onboard-doa` on the same recording, not by preference. A likely outcome is both: the board's VAD and
bearing as a cheap wake-up, the model to classify and confirm.

## 7. Privacy

- The model never transcribes or classifies what is said. Speech is one class, `voice` (voice present), and the
  procedural voice has no words.
- On the robot, raw audio is meant to stay in a RAM ring buffer; only events (class, time, confidence) and bearings are
  kept or sent. This is the design rule for any deployment of this track; nothing here records on a robot.
- Field recordings are for scoring and calibration, stay local, and `field_eval` writes only a JSON of numbers.

## 8. Open clips and licences

FSD50K (Zenodo record 4060432) eval audio, fetched member by member over HTTP range requests on the DGX at run time.
Only CC0 and CC-BY clips are used by default; CC-BY-NC and Sampling+ are skipped and counted. The dataset card lists every
clip's Freesound id, licence, uploader and title (CC-BY needs that attribution). There is no drone class in FSD50K, so
drones stay procedural. `NO_OPEN_CLIPS=1` runs fully procedural, offline.

## 9. Running it

On the DGX, one paste (after the site is deployed with this gym bundle):

```
curl -fsSL https://fsp-ubr.marco-149.workers.dev/get/gym.sh | HJ_URL=https://fsp-ubr.marco-149.workers.dev HJ_RUNNER_TOKEN=... AUDIO=1 bash
```

It is resumable: run the same line again and it picks up where it stopped. On a full run that finished before hearing
existed, pasting the same `FSP_FULL=1` line again with the new bundle adds the audio stage and re-trains patrol listening
(into `patrol-listen/`, keeping the earlier patrol for comparison) on the same run page; detector and export are reused. `NEW=1` starts over (the old run is kept).
`FSP_FULL=1` includes the audio stage after the detector; `NO_AUDIO=1` skips it. Locally:
`python -m fsp_audio.train --preset tiny --out /tmp/a/run --data /tmp/a/data --no-post`.

The hard-negative run is the same line with the knob on (after this bundle is deployed):

```
curl -fsSL https://fsp-ubr.marco-149.workers.dev/get/gym.sh | HJ_URL=https://fsp-ubr.marco-149.workers.dev HJ_RUNNER_TOKEN=... NEW=1 AUDIO=1 AUDIO_HARD_NEG=1 bash
```

`NEW=1` matters: without it the stage sees the finished run in `~/fsp-audio/current` and exits. The run is judged by
the gate in section 3c (false cues per hour at the 1/hour budget toward ≤ 2/h, recall not below 0.32), on the same
test set as the baseline — if it does not move that number, the eval says so.

## 10. Open questions (unknowns, not guesses)

- Board version and firmware on the office array (XVF3800 USB `16k6ch`?), and whether raw mics are on channels 1 to 4.
- The XVF3800's real mic coordinates and its bearing convention (zero direction, clockwise or not).
- Where the array would sit on the rover (inside the shell, on top, on a mast) and what enclosure or windscreen.
- Real motor and track noise by speed and surface (Monday).
- Which sounds matter most per site type, and the false-alarm budget per hour the operators can live with.
- Whether the Jetson has compute to spare for this, or the board's own bearing and VAD are enough (section 6).
- The rover's real power draw parked with the drive off and the array on (the sentinel's 6 W is assumed).
- Real hearing range per event type on site, and how much a wall or the rover's shell costs (Monday's clap behind a wall
  is the first number).
