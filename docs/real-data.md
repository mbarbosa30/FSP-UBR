# Real robot data on the DGX (FIELD)

Real frames from the rovers stay on the DGX. The hub only ever gets numbers from them, labelled FIELD, and only
members can see those numbers. This page is the whole path: logs in, labelled dataset out, models scored on it.

## What counts as FIELD

A dataset is FIELD when its `dataset_card.json` says `"source": "FIELD"` (`ingest_robot.py`, `field_gt.py` and
`dedup.py` write it), or when `FSP_SOURCE=FIELD` is set (`field_eval.sh` sets it). Then:

- no frame, crop, thumbnail or replay leaves the machine. `runner/hj.py` raises `FieldDataError` on any image blob,
  `eval_detector.py` publishes no replay, and the hub Worker refuses images tagged FIELD or filed under a FIELD run
- runs, cards and scores are private (members only), whatever `--public` says. The Worker stores FIELD runs and cards
  private, makes a run private when a FIELD score is posted to it, and hides from the public any row that says FIELD
- training needs the card's `permission.owner`, `permission.consent` and `permission.retention` filled in. They are
  null by default and nothing fills them for you. Scoring does not need them
- every number in a report says FIELD, every number from rendered frames says SIM

## 0 · Once

```sh
# fetch the current gym scripts next to the running ones (verified against the pinned SHA-256; runs nothing)
curl -fsSL https://fsp-ubr.marco-149.workers.dev/get/gym.sh | SRC=~/fsp-gym-field FETCH_ONLY=1 bash
~/fsp-gym/bin/pip install rosbags            # pure Python ROS 1 / ROS 2 bag reader, no ROS install
~/fsp-gym/bin/python ~/fsp-gym-field/gym/sign.py keygen   # ~/.fsp/signing.key (0600). Never copy it off the DGX
```

Use a separate `SRC` while a run is training: re-extracting over `~/fsp-gym-src` would change the scripts under it.

## 1 · Ingest bags or videos

```sh
G=~/fsp-gym-field/gym; PY=~/fsp-gym/bin/python
$PY $G/ingest_robot.py ~/rover-logs --out ~/fsp-field/rovers-2026-12 --camera-profile ugv-a --fps 2 --min-motion 3 --robot-id <robot>
```

- inputs: ROS 2 bag folders (`.db3` or `.mcap` with `metadata.yaml`), bare `.mcap`, ROS 1 `.bag`, and `.mp4 .mkv .mov .avi`
  (folders are searched). A video can have a sidecar `<video>.camera.json` with `robot_id`, `session`, `camera_profile`,
  `start_time`, `camera_info` (`width`, `height`, `K`), `h_m`, `pitch_deg`
- the camera topic: `--topic`, else the `real` section of `gym/camera_profiles.json` for `--camera-profile`, else the only
  image topic. Topic names of a partner robot go in `gym/camera_profiles.local.json` (git ignored, never in the bundle)
- `camera_info` gives size, intrinsics and field of view; `/tf_static` gives lens height and pitch above `base_footprint`.
  Anything the log does not carry stays null with "unknown, ask the robot owner". Nothing is guessed
- `--fps 2` keeps at most 2 frames per second of log time; `--min-motion 3` drops frames that barely changed
- re-running with more logs appends; a log already ingested (same SHA-256) is skipped

Out: `all/*.jpg`, `all/_annotations.coco.json` (no boxes yet), `all/_manifest.jsonl` (per frame: source file SHA-256,
topic, timestamp, frame index, robot id, session, camera profile, every camera value with where it came from),
`labelling/` (Label Studio tasks and config; CVAT takes `all/` plus COCO), `dataset_card.json`, and a signed
`fsp-manifest-ingest.json`. `--prelabel <run folder>` adds model boxes as `labelling/prelabels.coco.json` and Label
Studio predictions, tagged `prelabel`. They are suggestions for the labeller, never ground truth.

## 2 · Label, check, split

1. Label in CVAT or Label Studio (Label Studio: `LOCAL_FILES_SERVING_ENABLED=true LOCAL_FILES_DOCUMENT_ROOT=<out>`).
   Have a second person label a subset (50 to 100 frames) for agreement. Export COCO.
2. `$PY $G/label_qa.py --coco export.coco.json --images <out>/all --second second.coco.json`
   checks out-of-bounds, tiny, duplicate and unknown-class boxes, empty frames, per-class counts, pre-labels left in
   ground truth, and labeller agreement (F1, IoU matched). `label_qa.md` says PASS, WARN or FAIL.
3. `$PY $G/dedup.py --data <out> --labels export.coco.json --split 70,15,15`
   removes near-duplicates (pHash), keeps the labelled or sharpest frame of each cluster, and splits whole sessions or
   clips. Clips that share a near-duplicate go to the same split. Writes `train/ valid/ test/`.
4. Fill `permission.owner`, `permission.consent`, `permission.retention` in `<out>/dataset_card.json` from the
   owner's written permission. Only then does `train_detector.py` accept the folder.

## 3 · Score models on real frames (`field_eval.sh`)

```sh
curl -fsSL https://fsp-ubr.marco-149.workers.dev/get/gym.sh | SRC=~/fsp-gym-field FIELD=1 \
  FIELD_DATA=<folder> MODELS="ours=$HOME/fsp-runs/<run>:classmaps/ours-7.yaml partner=/path/model.onnx:classmaps/local/partner.yaml" bash
```

`FIELD_DATA` is a COCO folder (`test/_annotations.coco.json`, or one at its top) in our 7 classes, a YOLO folder
(`data.yaml` + `images/` + `labels/`, with `GT_CLASSMAP=<yaml>` mapping its class names to ours and `YOLO_SPLIT=val`),
or a split folder from step 2. COCO with other class names also takes `GT_CLASSMAP`. The original folder is never
written to: converted ground truth goes to `$OUT/data` with symlinked images. Output in
`~/fsp-field-evals/<date>-<name>/`: `compare.md` and `compare.json` (per model, class, camera, height bin, with 95%
intervals), `label_qa.md`, and a signed manifest. `POST_FIELD=1` (with the token) posts one private FIELD run with the
headline numbers; without it nothing leaves the DGX.

## Signing and the hash chain

Every step (ingest, split, train, eval, field-eval) writes `fsp-manifest-<step>.json` (names, sizes, SHA-256, no
absolute paths), `<step>.link.json` (in-toto style materials and products) and appends to `~/.fsp/chain.jsonl`, where
each entry carries the previous entry's hash. With a key, the manifest is signed with ed25519.

```sh
$PY $G/sign.py verify-dir ~/fsp-runs/<run>     # re-hash the artefacts, check the signature
$PY $G/sign.py chain-verify                    # an edited or removed entry breaks the chain
$PY $G/sign.py pubkey                          # the key id the hub shows on signed runs
```

The hub shows `signed` or `unsigned` on each run and model and re-checks the signature in the browser. Sigstore keyless
signing is optional (`sign.py sign <manifest> --sigstore`, needs `pip install sigstore` and an OIDC login).

## Status

| item | state |
|---|---|
| 1.1 ingest bags, mcap, video; per-frame provenance; labelling export; pre-labels | done (`gym/ingest_robot.py`) |
| 1.2 near-duplicate removal and clip/session split | done (`gym/dedup.py`) |
| 1.3 label QA and labeller agreement | done (`gym/label_qa.py`) |
| 1.4 / 1.6 FIELD dataset card, permission fields, FIELD through train/eval/hub, Worker enforcement | done |
| 2.1 / 2.2 / 2.4 artefact hashes, hash chain, ed25519 signed manifests, hub badge | done; Sigstore optional, untested against a real OIDC login |
| field scoring of ours and partner models | done (`gym/field_eval.sh`, `FIELD=1`) |
| real camera values (topics, height, pitch) | open: null until the robot owner confirms them |
| labelled real frames, permission for them | open |
| face blurring before labelling | done (`gym/blur_faces.py`: heads of pre-labelled people, plus face detectors where OpenCV ships them) |
| key trust (which key ids are ours) | open: the hub shows the key id; there is no allow-list yet |
