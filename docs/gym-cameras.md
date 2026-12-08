# Gym: camera profiles, per-camera scoring and the 2 hour recipe

Status: 4 Dec 2026. Every number produced by this pipeline is **SIM** (rendered frames with exact labels). There are
0 field results. Field numbers, when they exist, are reported separately and decide deployment.

## Why
The detector so far was trained from one assumed camera (0.25 m, 79.2 deg). Real robots differ: one variant reports a
wide webcam at roughly 19 cm (its own config says 0.15 m, neither measured), another uses an RGB-D colour stream at a
different, unknown height, and more variants are being built. A detector that only ever saw one height is a guess
about every other height. So the camera is a per-robot profile, and the score is broken down by profile and height.

## Camera profiles (`gym/camera_profiles.json`)
| profile | image | lens height | h. field of view | pitch | where the numbers come from |
| --- | --- | --- | --- | --- | --- |
| `low-025-rgbd` | 1280x720 | 0.25 m | 79.2 deg | fixed | assumed (legacy default, kept) |
| `ugv-a` | 672x376 | 0.19 m | 110 deg unrectified (lens model, f 247 to 257 px) | -3 to +3 deg | size and height reported by the owner; lens, FOV and pitch estimated by FSP from a field clip, see [field-calibration-ugv-a.md](field-calibration-ugv-a.md) |
| `ugv-b` | 1280x800 | 0.10 to 0.60 m | 90 deg | -6 to +3 deg | FOV and native size vendor spec; height and stream mode unknown; pitch unknown |
| `sweep` | 1280x720 | 0.10 to 0.60 m | 75 to 110 deg | -6 to +3 deg | design range for robots that do not exist yet |

The simulator saves frames at most 960 px wide (aspect kept), so 1280x720 profiles land at 960x540 and 1280x800 at
960x600; the detector squashes to 640x640 either way.

A range is sampled once per capture from a hash of (profile, site, seed), so a capture is reproducible. Pitch becomes
an aim point 40 m ahead (`lookH = h + 40 tan(pitch)`). The profiles are registered in the simulator page at run time
(`fspBatch.cams[name] = {...}`), so the live simulator needs no change. When a robot owner publishes a measured value,
replace its range with the number and set its status to `measured`. The file is shipped in the public gym bundle, so it
names no robot owner and no vendor; the mapping from profile to robot is kept privately.

## Provenance
* `make_dataset.py` writes `<zip>.cam.json` next to each capture (camera actually rendered, simulator camera, zip
  SHA-256, renderer) and `manifest.jsonl` for the folder.
* `fsp_to_coco.py` writes `<split>/_manifest.jsonl` (one line per frame: SHA-256 of the RGB frame, source capture and its
  SHA-256, camera profile, lens height, height bin, conditions) and `dataset_card.json` (counts per split, profile and
  height bin, the split rule, manifest hashes, the profile file's hash). Older captures without a sidecar get their
  camera from the file name (`ubr001` = `low-025-rgbd`). A scene rendered under both legacy names is kept once.
* Splits are `sha1(site|seed|scenario) % 100` (80/10/10), independent of camera profile, capture filename and source folder.
  Every camera view of a scene shares one split. Profile holdouts move all views of every affected scene into test; a missing
  requested profile/site fails closed. The strict dataset audit then checks per-frame hashes and cross-split scene identities.

## Scoring (`eval_detector.py`)
New in `eval.json` and on the hub (suite `fsp/detector-camera-v0`):
* `by_camera.profile.<name>` and `by_camera.hbin.<bin>`: images, mAP50, AP50 per class, recall at the working
  threshold (conf 0.35, IoU 0.5) per class and overall, each with an exact Clopper-Pearson 95 % interval.
* `recall_ci95` per class over the whole split.
* `size` and `resolution` the model was scored at. The input size comes from the run's `config.json` (written by
  `train_detector.py`), so a model trained at 640 is scored at 640 and old runs at their default.
* `--no-publish` writes the file only (used for the baseline score of an earlier model on a new test split).
* Input size is decided in `gym/rfdetr_load.py` (run `config.json`, then the checkpoint, then a warning). On 4 Dec `compare.py` scored the 640 cams run at the class default of 512 (0.856 vs 0.907). That was not the small-box bug. `FIX_SCORES=1` confirmed 0.9071 at 640 and 0.8534 at 512 for the parent.

Height bins: 10-15, 15-20, 20-30, 30-45, 45-61 cm.

## The two small early models
`hj/patrol-det-quick` (0.5837 on 32 images) and `hj/patrol-det-first` (0.7544 on 16 images) were scored before the
small-box fix, on tiny test sets. `gym/rescore.sh` re-scores both with today's script on the held-out split of
`~/fsp-data-v2` (the same 1,064 images as the long model). Caveat: the first run was trained on an older render set whose
split rule differed, so some of its training scenes may sit in that test split; read its new number as optimistic.

## Training (`train_detector.py`)
* `--resolution 640`: the target robot squashes frames to 640x640, so train and score there. RF-DETR needs a multiple
  of 32 for nano/small/medium. The COCO and 512 checkpoints load at 640 (positional encodings are interpolated).
* `--max-minutes N`: a wall-clock cap; training stops cleanly, the checkpoints so far are kept and scored, and
  `summary.json` says `time_capped: true` and how many epochs finished.
* `config.json` in the run folder records size, resolution, data, init and the rfdetr version.

## The `CAMS=1` recipe and its time budget
Measured on the DGX on 3 and 4 Dec (SIM data): rendering about 20 captures per minute with 4 workers (1,440 captures in
under 73 min); training RF-DETR small at 512 on about 9,600 images took 5.55 min per epoch (60 epochs, 5.55 h).
Estimates for `CAMS=1`, not measured yet:

| step | what | estimate |
| --- | --- | --- |
| render | 400 captures, 3,200 images, profiles ugv-a:2, ugv-b:2, sweep:3 | 20 to 25 min |
| convert | + 300 older captures (seeds 1 to 60 of `~/fsp-data-v2`), about 5,600 images | 2 to 4 min |
| baseline | long model scored on the new test split, local only | 1 to 3 min |
| train | small, 640, batch 16, 15 epochs from the long checkpoint, cap 70 min | 60 to 70 min |
| eval | new model, by condition, distance, profile and height | 2 to 4 min |
| rescore | the two small models on the shared test set | 2 to 4 min |
| total | | about 1 h 30 to 1 h 50 |

640 costs about 1.6 times 512 per image, so an epoch on about 4,500 training images should take about 4 to 5 min. If it
is slower, the 70 min cap stops it; nothing else changes.

## Open questions (not assumed anywhere)
* Class map. FSP trains 7 classes (person, vehicle, robot, clutter, animal, anomaly, fence_damage). The target robot's
  detector reportedly has 10 classes; we do not know their names, so no mapping is assumed. Until the list is shared,
  FSP scores are for FSP's classes only.
* Measured lens height, pitch and field of view per robot; the lens variant on the wide camera; the stream mode of the
  RGB-D colour camera; frame rate.
* Whether the target robot letterboxes or squashes to 640x640 matters for aspect ratio: we assume squash, as reported.
