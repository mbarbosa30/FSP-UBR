# v6 candidate: a 10-class, 640 px detector run

Status: SIM + REAL-PUBLIC (COCO 2017) only. No field frames. Nothing here is a release; `release_ready` is always false in the report.

## What it is

One detector-only run on the DGX: RF-DETR small at 640x640, 10 classes in this order (ASSUMED from the integration partner's description, to be confirmed against the deployed model's own metadata):

`person, person_lying, backpack, handbag, suitcase, dog, car, truck, box, object`

Single source of truth: `gym/v6_classes.py` (a test keeps `gym/classmaps/det10.yaml` equal to it).

## Data

| part | source | label |
|---|---|---|
| synthetic train/valid/test | five site twins x seeds 1-100 x 8 frames, scene-disjoint 80/10/10 (sha1 of site, seed, scenario) | SIM |
| rehearsal | COCO 2017 train subset, picked rarest-class-first with a seeded order, crowd images skipped | REAL-PUBLIC |
| valid add-on | 300 more COCO train2017 images, disjoint from the rehearsal | REAL-PUBLIC |
| COCO val slice | 700 val2017 images, scored once, never trained on | REAL-PUBLIC |
| test | held-out synthetic scenes only | SIM |

Mix: COCO is 0.4 of the train images (ASSUMED, `--share`). `v6_data_report.json` records the share actually reached.

### Class coverage

| class | synthetic | COCO |
|---|---|---|
| person | yes | yes |
| person_lying | yes (opt-in extras: a lying figure in about 60% of scenes) | no |
| backpack, handbag, suitcase | suitcase and handbag from opt-in left-behind items, backpack from anomaly "bag" | yes |
| dog | animals tagged dog | yes |
| car | vehicles tagged car or van | yes |
| truck | vehicles tagged truck | yes |
| box | clutter tagged box | no |
| object | pallet, cone, barrel, bin, tyre, jerrycan, ladder | no |

person_lying, box and object are synthetic-only until real labels exist. The run says so in its report and the dataset card. The meaning of "object" in the deployed model is unknown, so the synthetic mapping is a placeholder.

Extras are off unless `--v6-extras` is passed, and use their own RNG stream, so existing scenes and old datasets do not change.

## Run

`gym/v6_run.sh` stages: render, data, train, eval, export, report. Each writes a marker; `SKIP=render,data` and `NEW=1` work. Patrol, audio, nav and specs are skipped. Keys are created before the first artefact. The hub is off and `FSP_CONFIDENTIAL=1` is set.

Training: 640, batch 8, accumulation 2, seed 42, epochs auto-sized to `MAX_MIN` (default 240) at `SEC_PER_IMG=0.044` (the constant the gym already uses for a 640 run on the DGX).

## Gates (`gym/v6_gates.py`)

Required, exit code 2 if any fails: strict dataset audit, COCO val disjoint from rehearsal and holdout, 640 input with labelled test support for all 10 classes, ONNX parity at 640 tied to the same frozen SIM test set, and verified train, SIM eval, COCO eval and export signatures and local artefact hashes. The launcher checks class coverage before training and writes the terminal exit code to `outcome.json`.

Info only: SIM eval, COCO val eval, class floor of 300 boxes per class (ASSUMED), TensorRT note.

Native gate: BLOCKED until a labelled native clip set exists. `V6_NATIVE_DATA` points at it; `V6_V5_EVAL` points at the incumbent eval on the same frames (`rfdetr_s640_10class_v5_fp16.plan`). Even then, `gym/v6_pass_rule.json` stays `locked: false` and the scores are not read. ML Architect locks that file, including `candidate_minus_incumbent_min`, before a winner can be named. The two arms are `sim_pretrained` and `real_only`.

## TensorRT

The rover engine is not built here. robot-brain, on the Orin Nano 8 GB with JetPack 7.2, builds the FP16 TensorRT engine from `model-640.onnx` and loads it. `gym/trt_build_jetson.sh` can build a copy only on an idle bench unit with `CONFIRM_BENCH_UNIT=1`, never on a robot, and it does not install a sidecar. `gym/robot_brain_handoff.py` copies the pack and refuses an engine or a `.plan` already inside it.

## What stays blocked

- Any claim that v6 beats the incumbent (needs labelled native clips and an agreed pass rule).
- Training person_lying, box and object on real data.
- The confirmed class order and id offset.
- The TensorRT engine and its latency on the target.
