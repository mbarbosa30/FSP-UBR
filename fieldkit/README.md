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
multi-channel firmware if it has one. The microphone geometry presets are assumed until the board is measured.

Tested on a synthetic 6-channel session: `python3 fieldkit/test_audio.py`.

## Frames with people

Before anyone labels robot frames: `python3 gym/blur_faces.py --data <ingest out>` (after `ingest_robot.py --prelabel`),
then `--check` to list frames with a person and no blur region.
