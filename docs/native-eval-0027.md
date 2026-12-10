# Native eval: UBR incident 0027-20261203T183331Z-estop

Source: anonymised incident bundle 0027-20261203T183331Z-estop, 2026-12-03 18:23:06 to 2026-12-03 18:34:32, UGV ugv-a, detector rfdetr_s640_10class_v5 (replay, onnxruntime CPU) (onnx sha256 `ea09029cd122...`), replay parity vs the robot: 0.95-0.96, boxes within 1 px over 180 frames (bundle README).

## What this bundle does NOT contain

- **No audio.** All 10 present video segments are video-only (ffprobe: no audio stream in any segment); the profile enables a 16 kHz audio tap, but no audio reached this bundle.
- **No lidar scans verified.** 332 `points` rows (2000 points each, 204-5975 mm) are present and plausible in range, but they were not verified against an independent source; the reflex analysis below uses only the ring summary.
- **Detections are a replay, not robot-recorded.** The per-frame perception log did not exist on the robot before 2026-12-09 (PR #230); these 1,962 rows were generated offline from the black-box video with the robot-brain's own code at 3 Hz, onnxruntime CPU instead of the TensorRT FP16 plan.
- **11 minutes indoors only** (an office, one parked robot). Not a site, not a patrol, not a training set.
- **6 of 16 video segments are missing** from the bundle (the first ~6.5 min, 18:23:06-18:29:40); the near-person passes in that period cannot be checked against frames. Present files hash OK against manifest.json.
- **No ground-truth labels.** The bundle carries detector output plus a row-to-frame truth mapping, not human labels. Recall below rests on 17 hand-labelled sampled frames (16 judged), i.e. one person-instance seen 16 times -- not a recall statistic.

## Detector output at the deployed thresholds (v5)

1962 rows at 3 Hz over 685.3 s. Every box in the file is already above its per-class threshold (the log only keeps boxes that pass), so no threshold sensitivity can be measured from this file.

| class | boxes | conf median | box height px (median / p10 / p90) | bearing deg |
|---|---|---|---|---|
| backpack | 10 | 0.76 | 86.0 / 53 / 173 | -1.9 to 24.4 |
| handbag | 31 | 0.7 | 185 / 104 / 267 | -21.2 to 5.2 |
| object | 7317 | 0.8 | 152 / 90 / 226 | -28.4 to 26.8 |
| person | 2168 | 0.86 | 128.0 / 124 / 472 | -28.5 to 26.3 |
| suitcase | 50 | 0.58 | 43.0 / 42 / 100 | -9.4 to 3.0 |
| _absent_ | person_lying, dog, car, truck, box: 0 boxes in 1,962 rows | | | |

- Rows with a person: **1817 / 1962 (92.6%)**; rows with a confirmed person (tracker K-de-N): **1801 (91.8%)**.
- Rows with no box at all: 15 (18:30:12-18:30:16), inside the 'LIVE SIGNAL OFFLINE' recorder restart.
- Longest person tracks: track 1 526 rows 18:23:06-18:26:02; track 61 422 rows 18:31:09-18:33:31; track 52 369 rows 18:27:51-18:29:54; track 21 163 rows 18:25:12-18:26:09.
- Person box height is bimodal: 124-128 px (far/seated person, half the boxes) vs 368-477 px (near person, 18:23:06-18:26:49 -- the missing-video period, unverifiable). Range proxy (distance = 1.7 m x 554 px / box height, no depth in the bundle): near cluster **2.0-2.6 m**; far/seated 124-128 px **7.4-7.6 m** if standing, **5.2-5.4 m** if seated (1.2 m). The proxy is stated plainly because there is no depth: a seated person's visible height is not 1.7 m, so the far figure is an upper range, not a measurement.
- Indoor clutter: median 4 `object` boxes per row in 19 static 40 px clusters; the largest persists the whole window (box [204, 269, 263, 360], conf 0.76). Static furniture is reported as `object` in essentially every row -- for patrol purposes this is a standing false-positive load of ~4 boxes/row, not detections of interest.
- Sampled frames (every 20 s over the available video, 18 frames, 16 judged): **person recall 16/16 (100%)** -- one seated, largely occluded person at the right-hand desk, detected in all 16 judged frames. One suitcase false positive in the sample (green bag / chair at the back wall, frame 18:31:00). The other bag classes (handbag 31 rows, backpack 10 rows) occur only in the missing-video period and cannot be checked.

## Against the SIM numbers (different test sets -- read as a sanity check, not a comparison)

- v8 detector: test mAP50 **0.9416** (CI 0.9103-0.9721, 304 images, test set `c403da4a0ba1`, scorer v3, 7 classes, 768 px). v7 on the same set: 0.9234.
- v6 10-class candidate: SIM mAP50 **0.689** (272 images, different test set, 640 px); weakest classes dog AP **0.104** (recall 0/7) and handbag **0.226**.
- Native (this bundle): person present in 92.6% of rows and confirmed in 91.8%; the one verifiable person was detected 16/16 times. Dog, car, truck, person_lying: 0 boxes -- but no such object is visible in any sampled frame either, so this is absence of the object, not a detector result. Handbag/backpack/suitcase boxes exist (31/10/50) but all but one sit in the missing-video period, so their precision here is unmeasured; the one checkable suitcase box is a false positive. The v6 dog/handbag weakness cannot be confirmed or refuted from 11 indoor minutes with no dog and no checkable handbag.

## Motion (odometry, 6,583 rows at ~10 Hz)

- The robot was parked for **99.3%** of the window (680.6 s stopped; longest stop 615.0 s). Path length **0.73 m**, net displacement 0.4 m, inside x [5.77, 6.12] / y [0.3, 0.49] m.
- It moved only **18:33:21-18:33:29** (40 odom rows, 8.2 s), max |v| **0.363 m/s** (cap 0.5 m/s, profile), max |w| **0.34 deg/s** -- it effectively never turned.
- Battery flat at idle: 12.14 V -> 12.14 V (min 12.12 V), 82.3% -> 82.3%.
- IMU: |roll| median 0.03 deg (max 0.03), |pitch| median 0.06 deg (max 0.06) -- flat indoor floor.
- Lidar ring: min forward distance median 2088 mm, p05 522 mm, min 384 mm. **Zero rows under the 250 mm reflex stop and zero under the 300 mm sonar stop; one row under the 400 mm clear line -- so zero reflex-stop events in this window.** (The robot was parked; this measures exposure, not the guard.)
- Lidar point clouds: 332 scans x 2000 points, ranges 204-5975 mm, median 1438 mm -- plausible indoor returns, not verified.
- Alerts in window: 49 (link info/closed: 6; link info/up: 6; motion clear/clear: 18; motion info/motion: 18; stop_order info/-: 1).

## The e-stop sequence

- 18:33:21-18:33:29: 22 drive goals in 8 s, each EXECUTING then ABORTED or CANCELED within ~0.2 s, feedback moves 0.0002-0.062 m each -- the robot crept in centimetre nudges (distinct goals in window: 34, final states: {'ABORTED': 20, 'CANCELED': 14}).
- 18:33:31.272: operator STOP order (`stop_order`, gcs), mono 29786.634 s. Odometry is 0 from the stop on; the window runs to 18:34:32.
- Before 18:33:21 the robot had not moved for the whole window (last motion before that: none in the 685 s). The e-stop ends an 8-second creep, not a patrol leg.

## Calibration file

`native-eval-0027-calibration.json` (schema `fsp.field-calibration/0.1`, the format `fsp_patrol/env.py:field_cfg` reads): camera_px f_px 554.3 at 640 px width, view 60 deg ahead, v_cap 0.5 m/s (reported from the profile), camera reach 12.4 m **at the px50 upper bound** (a lower bound on the true reach). Every number traces to a measured row or is marked `reported`/`extrapolated` with its `how` in `params`; the file's `limits` list what it does not contain (no fitted px50, no eye height, no power, no lidar range, no turn/look/geofence/refusal). Do not run patrol training with FIELD_MIX_P on this file alone until px50 is fitted from labelled native clips (fieldkit/testset_finalize.py).

## Still missing

- Labelled native clips: the 6 missing video segments (or a re-export), and human labels for the near-person passes, the 31 handbag / 10 backpack / 50 suitcase boxes, and any missed person (recall needs negatives, this bundle has no observed miss).
- A px50/hill fit from labelled (pixel height, detected) pairs, and an eye height for ugv-a's camera (the bundle's geometry has height_m null).
- Audio: the rover can hear (16 kHz tap, sound trigger, VAD, Whisper) but this bundle carries none; a native audio eval needs a bundle with audio.
- Motion worth calibrating against: this window is a parked robot. Patrol speeds, turn rates, stops and reflex behaviour need a driving window.
- A second incident / a driving session, to check whether the static-`object` load and the seated-person recall above generalise at all.

## Method

Bundle integrity: manifest sha256 OK for all present files; missing: video/seg-1796322159201-v.mkv, video/seg-1796322219362-v.mkv, video/seg-1796322279542-v.mkv, video/seg-1796322339733-v.mkv, video/seg-1796322400020-v.mkv, video/seg-1796322460192-v.mkv. Video: 10 segments present, 0 audio streams. Frame labels: 18 sampled frames (every 20 s over the available video). Script: `gym/native/eval_incident.py`; run it with `--labels` to reproduce the recall numbers. No bundle file is copied to the output directory.

