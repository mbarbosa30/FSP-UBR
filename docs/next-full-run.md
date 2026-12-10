# Next full FSP training run on the DGX

The next recipe is **FSP full run v8**. It is a measurement run, not a robot deployment. It rebuilds the scene-disjoint dataset, audits the combined data, retrains/evaluates the detector, then requires ONNX parity on the same frozen test set before any shadow package can be created.

Use the current production bundle after the reliability PR is merged and the bundle workflow has refreshed its pinned SHA:

```bash
export HJ_URL=https://fsp-ubr.marco-149.workers.dev
export HJ_RUNNER_TOKEN=<from your secret store>
curl -fsSL "$HJ_URL/get/gym.sh" | FSP_FULL=1 NEW=1 SEED=42 bash
```

Run it inside `tmux` on the DGX. The runner detaches itself so closing the terminal does not stop the job. `NEW=1` archives any previously finished run; v8 also supersedes an unfinished older recipe automatically. Do not start a second run in the same `FULL_DIR`.

## What v8 enforces

Compared with v7, v8 aligns RF-DETR ONNX comparison preprocessing with inference, restores runner credentials and checks CUDA before starting. These changes do not establish that the DGX run has actually started or passed.

1. **Scene-disjoint data.** `fsp_to_coco.py` hashes site/seed/scenario identity, independent of camera profile and source folder. Profile/site holdouts fail if the requested holdout is absent.
2. **Provenance-preserving merges.** COCO images, labels, category IDs, distances, camera/condition metadata and per-image manifest rows move together. FIELD/confidentiality and permission metadata propagate.
3. **Dataset audit before training.** `dataset_audit.py --strict` checks all images, labels, manifest pixel hashes, scene identity, duplicate pixels across splits, dimensions and box bounds. A failure stops training.
4. **Reproducible recipe record.** The detector records the seed, RF-DETR variant, parameter count, resolution, effective batch, training settings, software version, and train/valid/test fingerprints.
5. **Current scorer.** Scorer v3 is recorded. Do not compare older scorer-v2 headline numbers as though they were the same evaluation.
6. **Fail-closed export.** ONNX must exist, compare successfully against PyTorch, and remain within `PARITY_TOL` mAP50 on the same labels+pixels test fingerprint and input size. Missing/incomplete/failing parity marks export failed.
7. **No bypass around release gating.** `deploy_package.py` independently validates scorer version, SIM label, test-set fingerprint, parity report and package input size. If the gate fails, no shadow package is built.

Default detector input/export size is 512 for the package. The parity step defaults to the package size. Change `DEPLOY_SIZE` and `PARITY_RES` together if deliberately choosing a different target size.

## Required before starting

- DGX has the current downloaded gym bundle and enough free storage for source captures, COCO output, checkpoints and exports.
- `HJ_URL` and `HJ_RUNNER_TOKEN` are exported in the same shell so the live pipeline is recorded.
- Any additional `ISAAC_COCO` source has `dataset_card.json`, all three COCO splits and complete `_manifest.jsonl` sidecars. The merge is intentionally fatal rather than silently dropping a requested source.
- No FIELD frames should be merged into a public SIM training run without explicit owner permission and private handling; mixed data becomes confidential and the FIELD permission gate applies.

## What this run does not prove

- DGX latency is not Jetson latency. The package is a shadow-mode artifact, not a robot-ready deployment.
- ONNX parity on DGX does not establish TensorRT/JetPack/GPU compatibility on every robot.
- Synthetic detector and patrol metrics remain SIM; they do not prove field accuracy or physical patrol safety.
- FSP still needs a timestamped per-frame UBR detections feed to make a proper detector-to-detector comparison. Alerts alone are not per-frame reference detections.

## Priority after the run

1. Freeze the v8 dataset fingerprint, archive the report and compare models only on identical test fingerprints, scorer versions and class maps.
2. Bring in the first FIELD sessions as a separate private, labelled regression set; do not make a public aggregate until consent/retention are verified.
3. Complete the end-to-end field-to-training pipeline: ingest, deduplicate, label, QA, freeze, compare, retrain and re-run regressions.
4. Obtain per-frame UBR detection records (frame identity/timestamp, class, confidence, bbox, model version).
5. Run the new robot capability preflight for each exact hardware/software profile, then supervised shadow validation on each device. A manifest is a candidate until measured on-device tests and operator approval are recorded.

## First field timing benchmark

The next invocation checks for the frozen three-lap benchmark on the DGX and records a private timing comparison when inputs are available. See the [benchmark method and input location](lab-lap-benchmark.md). A new, held-out shift is needed to test transfer after fitting or inspecting these laps.

## Resultado de patrulha e avaliação adicional

O treino grava `decision.json` com a comparação com a regra, a decisão e o hash dos pesos avaliados. O painel recebe a decisão antes das avaliações adicionais. O resumo completo continua em `eval.json`.

A comparação alargada de estratégias é opcional. Para a incluir, iniciar com `ZOO=1`. O limite por defeito é de 900 segundos e pode ser definido com `ZOO_TIMEOUT_S`. O painel mostra os episódios concluídos na fase atual. Se o limite for atingido, a comparação termina e a decisão já publicada continua disponível.

## First native temporal baseline

The DGX can train a private short-horizon motion baseline directly from the
`series.json` files produced by `gym/native` ingest. First freeze a reviewed
`fsp.native-motion-split/1` JSON manifest with a `recordings` array. Each entry
needs `split` (`train`, `valid` or `test`), `site`, `route`, the native
`boot` ID, the relative `series` path and its `sha256`. Use stable private
site and route IDs across exports. Confirm the ingest mapped odometry correctly
and choose independent routes before fitting. The archived three laps of one
course remain a separate calibration and repeated-route memory test.

```bash
python gym/native_motion.py --split ~/fsp-private/native-motion-split.json --out ~/fsp-full/native-motion-001
```

Set `FSP_NATIVE_MOTION_SPLIT` to that manifest when launching the full SIM pipeline to run the same private replay before detector training. A rejected split stops the requested pipeline before that training begins.

The GRU predicts distance traveled over the next three seconds from four
seconds of past odometry. Validation picks the checkpoint. The private
scorecard compares held-out routes against last-speed persistence and a
chronological replay that reuses recent prediction residuals. Every result
includes its split hash and checkpoint hash. The baseline uses no camera,
audio, lidar, control commands or fleet memory. An independently reviewed
camera/odometry time map is the next dependency for training a fused model.
The replay produces estimates only. UBR's controller retains all motion and
stopping authority.

## Public TartanDrive to private UBR motion experiment

Use the CPU in a separate Python environment. Install NumPy, PyArrow,
Pillow and CPU PyTorch in that environment, and make FFmpeg available.
The public smoke only downloads the selected shards (about 426 MB for the
three recordings below), verifies them at the pinned Hugging Face revision
and writes a new scorecard with file and checkpoint hashes.

```bash
python gym/motion_transfer.py --tartan ~/fsp-public/tartandrive \
  --fetch-public --public-train 34 --public-valid 36 --public-test 5 \
  --epochs 12 --out ~/fsp-full/tartan-smoke-001
```

This runs entirely offline once the public files are cached. Remove
`--fetch-public` for offline use. The scores on these three recordings are a
pipeline smoke test. They do not measure transfer to UBR or qualify a controller.
The first CPU run yielded 52 training, 29 validation and 52 test windows.
Three-second distance MAE on the single test recording was 1.557 m for last
speed, 1.575 m for odometry GRU and 1.576 m for camera plus odometry. This
small run gives no evidence to promote the camera model. A proper split
(2026-12-10, train 0/6/13/20/37/46, valid 7/21/43, test 8/11/49; 1,066
train, 465 valid, 501 test windows over 3 held-out episodes) says the same
thing with a CI: last-speed 1.507 m, odometry GRU 1.499 m, camera+odometry
1.500 m; camera minus odometry +0.0006 m, route 95% CI [−0.0015, +0.0032].
Full numbers and the nav-cost answer in `docs/nav-real-costs-2026-12-10.md`.
The camera arm of this experiment is dropped; do not scale it to all 55
episodes.

For a real transfer comparison, add `--ubr-split` with a private JSON manifest
using schema `fsp.native-camera-motion-split/1`. Its `recordings` entries
carry `split`, `site`, `route`, `boot`, the relative `series` path and its
`sha256`, plus `camera: {"index": "...", "sha256": "..."}`. Keep actual routes
on one side of the split and review the clock alignment. Each camera index has
schema `fsp.native-aligned-camera/1`, the matching `boot`, an
`alignment_review` evidence reference, and ordered `frames` entries with
`mono_s`, a relative `file` path and `sha256`. The time must already be on the
same monotonic clock as the native odometry. Missing or stale camera history
drops the affected windows for **every** arm.

The private comparison scores last speed, an odometry GRU, a camera-plus-odometry
model from scratch and the same model pretrained on the TartanDrive training
recordings. Each neural model learns a correction to the last-speed forecast
and selects its checkpoint on validation. The three historical laps are an
import/calibration check, and do not provide independent train, validation and
test routes. Raw UBR data and camera indexes stay on the owner machine.

## Bounded patrol validation and hearing

A 72-iteration patrol run now checks the same validation sites every 12
iterations. Once 36 iterations have completed, it can stop after two
validation checks without a meaningful gain. The checkpoint retains the
last significant gain and the early-stop decision. Longer runs keep the
25-iteration validation schedule. PPO rollout metrics remain separate from
the held-out paired policy verdict.

The audio report records the requested raw cue budget, the selected
validation threshold's budget and the observed held-out background cue rate.
The paired microphones-on/off replay reports detection change, raw false cues
per rover-hour, false investigations per fleet-hour and false confirmed
alerts per fleet-hour on the same scenario seeds. These are isolated simulator
measurements. The earlier audio point measured 6.125 raw cues/h against a
1/h validation target. A field cue budget still needs a quiet and noisy
background recording from the rover.
