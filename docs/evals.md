# How we evaluate

Short version: every number on the public hub is **SIM** (rendered frames with exact labels). There is **no FIELD set yet**.
Nothing here says how the detector does on a real site. This file says what is scored today, how, what is missing, and the order in
which we would add it. The hub shows the same thing under Evaluate, "How we evaluate".

## 1. Eval sets that exist

| set | label | what it is | size today |
|---|---|---|---|
| SIM test split | SIM | Captures whose `sha1(capture name) % 100` is 90 or more (about 10 % of captures), so frames of one scene never straddle train and test. `gym/fsp_to_coco.py` writes it. | two sets: `35b657f8` (1,064 images, older, 3 models) and `d45f1db4` (512 images, cams and long) |
| Slices of the SIM test split | SIM | per class, per camera profile, per lens-height bin, per time of day x weather, per distance band | the same images, cut up |
| FIELD | FIELD | Real robot frames. Pipeline exists (`gym/ingest_robot.py`, `gym/field_eval.sh`); stays private and never reaches the public hub. | **none** |

A test set is identified by `test_set_sha256`, the hash of its COCO annotation file. Two scores are only compared when the hash is
the same. The hub refuses to draw a change between two different hashes.

## 2. The scorer

`gym/detscore.py`, scorer version 3. `gym/eval_detector.py` (hub scores) and `gym/compare.py` (model comparison) both import it, so
the same boxes always give the same number.

* hit: same class, IoU 0.5 or more, greedy by confidence, each true box used once
* true boxes shorter than `min_px` (12) are neither a miss nor a way to hit; they are never added to the count of true boxes
* AP: all-point interpolated, per class; mAP50 is the mean over classes that have true boxes
* found (recall) and false alarms use one working confidence, 0.35
* guard: more true positives than true boxes, or any value outside 0..1, raises `ScoreError` and nothing is posted
* version 1 was the earlier pair of separate copies; version 2 scored before the small-box matching change in v3. A score without `scorer.version` is v1, and the hub marks v1/v2 scores **pending rescore**
  until `FIX_SCORES=1` replaces them with v3

### The 0.907 vs 0.856 mismatch (4 Dec)

That gap was **not** the small-box bug. The small-box bug (hits on boxes shorter than 12 px counted as true positives while those
boxes were left out of the ground-truth count) once produced mAP50 1.19 on an early run; it was already fixed, and the scorer now
refuses any AP outside 0..1.

The mismatch was an input-size bug in `compare.py`: it built `RFDETRSmall(pretrain_weights=...)` with no resolution, which in
rfdetr 1.13 is the class default of 512 and does not read the checkpoint. `eval_detector.py` read the run's `config.json` and
scored cams at 640 (0.9071). The parent was trained at 512, so both tools already agreed on it. `FIX_SCORES=1` on 4 Dec confirmed
this: both tools now give 0.9071 at 640 for cams and 0.8534 at 512 for the parent, and those are the numbers that count.


### Intervals

* one rate (found per class, per slice): Clopper-Pearson exact 95 %. The hub's JavaScript (`web/hub/stats.js`) and the gym's Python
  (`eval_detector.clopper_pearson`) are both tested against `scipy.stats.binomtest`
* change between two rates: Newcombe hybrid-score 95 % (method 10, Newcombe 1998), tested against `statsmodels` and the paper's
  56/70 against 48/80 example (0.0524 to 0.3339). Run `node worker/test_hub_stats.mjs`
* caveats shown on the page: objects are counted as independent (objects in one image are correlated, so intervals are a little too
  narrow) and the two models as unpaired (they were scored on the same objects, so a paired interval would be narrower, so ours is
  cautious)
* **mAP50 has no interval.** It needs per-image scores. The headline "better than its parent" therefore uses the interval on found
  at confidence 0.35 and prints the mAP50 change next to it without one

## 3. What is missing, in the order we would add it

1. **Field set.** Real, labelled frames from a robot camera, one camera profile at a time (camera and lens height are config, never assumed).
   Everything above is simulator-on-simulator until this exists. Needs frames and labels from a robot owner. Evaluate with
   `gym/field_eval.sh`; results stay private.
2. **Unseen-site test.** Train on some sites, test on one held out whole (`fsp_to_coco.py --test-site`). Supported, not run. It is the
   cheapest honest check on whether the SIM win is memorised scenery.
3. **Latency and power on the Jetson.** Every `time per image` on the hub is HOST (the training machine). Export (TensorRT or ONNX)
   and measure on a Jetson-class board with the real camera size. Needs coordination with the robot owner; nothing is run on
   their robots without it.
4. **False alarms per hour.** The eval stores false alarms per image per condition. Alerts per hour needs hours of empty patrol
   footage (field) and the alert rule on top (for example two frames in a row).
5. **Calibration.** Expected calibration error exists, over all predictions. Missing: per class, after temperature scaling, and on
   field frames, which is where a stated 80 % has to mean 80 %.
6. **Weather and night.** Conditions are scored, but several cells have under 30 objects, so their intervals are wide. Needs more
   renders per cell, then field night footage.
7. **Interval for mAP.** A per-image bootstrap stored with each score, so the headline change gets an interval too.
8. **Paired changes.** Store per-object hit flags so the change between two models uses a paired interval (McNemar or paired bootstrap).

The order puts field data first because it is the only item that changes what we are allowed to claim. The unseen-site test is next
because it needs no one else. Jetson latency is third because it decides whether the model can ship at all. 4 to 8 sharpen what we
already have.

## 4. What the hub does with a score that is not final

* a score from scorer v1 shows a **pending rescore** badge on the run page, the compare view, the runs list and the model card
* a replaced score stays on the run page under "Superseded scores" and is never used for a headline
* the result ledger only appends; the hub keeps the latest post per (suite, scenario, model) so a re-score is not counted twice

## PR curve

eval.json carries `pr_curve`: per class, at most 41 rows `[recall, precision, score]`, raw (not interpolated), over the same
predictions that feed AP at IoU 0.5, highest score first (gym/detscore.py `pr_curve`). Labelled like the rest of the eval (SIM or FIELD).
