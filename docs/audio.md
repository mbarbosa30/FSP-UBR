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
| microphones | 4 PDM MEMS, circular layout | vendor spec |
| on-board DSP | echo cancelling, beamforming, noise suppression, direction of arrival, voice activity | vendor spec |
| USB firmware | `16k6ch` (16 kHz, 6 channels) and `48k2ch` | vendor spec |
| on-board bearing | readable over USB control (`DOA_VALUE`, `AEC_AZIMUTH_VALUES` via `xvf_host`) | vendor spec |
| mic coordinates | not published | unknown |
| geometry used | `v2-circle` (radius 32 mm, mics at 45/135/225/315 deg) or `square-35mm`, same presets as `fieldkit/audio_analyze.py` | assumed |
| channel map on 6 ch | channel 0 processed, 1 to 4 raw mics, 5 reference | assumed (fieldkit default) |
| sensitivity | -26 dBFS at 94 dB SPL | assumed |
| gain / timing mismatch between mics | 1 dB sd, 5 us sd | assumed |
| self noise | -78 dBFS | assumed |
| mount | 0.35 m above ground, facing the rover's front, motor 0.12 m behind and 0.22 m below | assumed |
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

It is resumable: run the same line again and it picks up where it stopped. `NEW=1` starts over (the old run is kept).
`FSP_FULL=1` includes the audio stage after the detector; `NO_AUDIO=1` skips it. Locally:
`python -m fsp_audio.train --preset tiny --out /tmp/a/run --data /tmp/a/data --no-post`.

## 10. Open questions (unknowns, not guesses)

- Board version and firmware on the office array (XVF3800 USB `16k6ch`?), and whether raw mics are on channels 1 to 4.
- The XVF3800's real mic coordinates and its bearing convention (zero direction, clockwise or not).
- Where the array would sit on the rover (inside the shell, on top, on a mast) and what enclosure or windscreen.
- Real motor and track noise by speed and surface (Monday).
- Which sounds matter most per site type, and the false-alarm budget per hour the operators can live with.
- Whether the Jetson has compute to spare for this, or the board's own bearing and VAD are enough (section 6).
