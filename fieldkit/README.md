# Field kit

Tools for recording sessions with the robot that install nothing on the robot. Data stays on the laptop or on UBR's
machines; only measured numbers come into this repo. The session plan is in
[docs/field-calibrated-training-env.md](../docs/field-calibrated-training-env.md), section 6.

## Microphone array on a laptop

```
pip install sounddevice numpy
python3 fieldkit/audio_record.py --list            # find the array (ReSpeaker shows up as a USB audio input)
python3 fieldkit/audio_record.py --out monday-01   # records every channel; type tags while it runs
```

Tags (type and press Enter; each is stamped with the laptop clock):

| tag | when |
|---|---|
| `sync` | the sync clap, in view of the robot camera, at the start and at the end |
| `seg asphalt idle` | each new segment: surface, then motors_off / idle / slow / fast / turn / kerb_ok / kerb_fail |
| `clap 5 90` | a clap at 5 m, 90 deg clockwise from the robot's front |
| `wall 10 45` | a clap behind a wall |
| `voice 5 0` | a voice |
| `note ...` | anything odd |
| `q` | stop |

Type the tag right after the clap: the analyser looks for the event in the 4 s before each tag.

```
python3 fieldkit/audio_analyze.py monday-01        # -> monday-01/measured.json
```

It gives the noise floor per segment (overall and per octave band), each event's peak-to-noise ratio, bearings from
the raw microphone channels with the array's mounting rotation fitted from the tagged claps, the bearing error, and the
sync clap times. If the board records fewer than 4 raw channels, bearings are skipped: switch the board to its raw
multi-channel firmware if it has one.

The reSpeaker XVF3800 board: flash its 6-channel USB firmware (16 kHz: channel 0 conference, 1 ASR, 2-5 raw mics 0-3)
and, on Linux, switch the raw channels on (`amixer -c <card> cset numid=8 on,on,on,on,on,on`, as the vendor wiki
shows). The analyser takes channels 2-5 and the board's own mic positions (`xvf3800`, a 66 mm square) when the device
name says 3800; the older XVF3000 Mic Array v2.0 gets channels 1-4 and `v2-circle`. Record raw channels for anything
measured: the processed channels carry noise suppression and a 60 dB automatic gain, so their levels mean nothing.

Tested on a synthetic 6-channel session: `python3 fieldkit/test_audio.py`.

## Frames with people

From a robot's black-box video, without the ingest step (runs where the video is):

```
python3 fieldkit/blackbox_testset.py --blackbox <folder of seg-*.mkv> --scores scores.csv,low_scores.csv --frames frames.csv --out field-testset
open field-testset/label.html            # in Chrome; Save labels file when done (it also keeps progress in the browser)
python3 fieldkit/testset_finalize.py field-testset labels.json --out field-coco --cam-h 0.15
python3 gym/eval_detector.py --data field-coco --ckpt <run> --no-publish     # on the data owner's machine
```

The builder pixelates the head of every box the robot drew before anyone sees a frame; the labeller marks any face it
missed (F + drag) and the finalizer pixelates those too. `robot_baseline.json` scores the robot's own detector from its
own boxes and refits the pixel-height curve for a field calibration file (`fsp_patrol/field_check.py`).

From an ingested folder:

Before anyone labels robot frames: `python3 gym/blur_faces.py --data <ingest out>` (after `ingest_robot.py --prelabel`),
then `--check` to list frames with a person and no blur region.
