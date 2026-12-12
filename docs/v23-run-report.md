# FSP wide v23 run report

Recorded run `fsp-wide-v23` on the training machine, output directory `wide-v23-01/run`.
Status in `summary.json`: **completed**. Stage `portable`. 47 of 47 stages. Finished 2026-12-12 09:28:05 UTC.
Evidence class on every score below is **SIM** unless the field itself says otherwise. Nothing here is a field measurement.
Qualified seeds on the site-and-motion shift: **0**. That gate is the shift, not the patrol seeds. The three patrol seeds finished.
Release: no. Field qualified: no. Acceptance run: no. Signed manifest: signed, key not yet trusted.
Manifest sha256: `6ff47b94557c0d5fa78cc00aaf039b2096e3e2ff4407a6e5c789fbe0c882ea8b`.
Recipe sha256: `d0eaf907785dbab5f59ea528e22d269d335adba6151a8d445d1b06ccb868eeb8`.

A range-and-light cell with fewer than 100 trials keeps its assumed rate.

## 1. What shipped

Every patrol seed shipped the rule. Learned minus rule:

| Seed | Paired difference | Paired interval | Verdict | Ships |
| --- | --- | --- | --- | --- |
| 0 | -16.3% | -24.7% to -8.0% | worse (95% CI below 0) | rule |
| 1 | -32.4% | -42.4% to -22.6% | worse (95% CI below 0) | rule |
| 2 | -19.2% | -29.0% to -9.2% | worse (95% CI below 0) | rule |

Both sides share the assumed day camera and the environment leaks, so the absolute detect rates are withheld.

Sites 100 to 139 are a development panel, not a sealed result. Training sites are 1000 to 1399. Listening and rover scaling still score sites 100 to 105 after the weights are chosen. The sealed patrol panel is 2600 to 2899 and has not been opened. Calibration tuning is 1400 to 1999, because training sites 1000 to 1399 share that namespace. Sealed calibration is 9000 to 9999. While this repository is public, no seed is treated as held out. Intruders per seed: 254. Layout v2.

## 2. Stage clock

Receipts are the time each stage file was written, UTC.

| # | Stage | Receipt time |
| --- | --- | --- |
| 1 | navigation | 2026-12-12T06:00:22Z |
| 2 | dataset | 2026-12-12T06:00:34Z |
| 3 | reward-sanity | 2026-12-12T06:00:45Z |
| 4 | ear-layout | 2026-12-12T06:02:31Z |
| 5 | controls | 2026-12-12T06:04:47Z |
| 6 | vision | 2026-12-12T06:15:25Z |
| 7 | vision-eval | 2026-12-12T06:15:56Z |
| 8 | export | 2026-12-12T06:16:08Z |
| 9 | parity | 2026-12-12T06:17:36Z |
| 10 | audio | 2026-12-12T06:54:00Z |
| 11 | fixture | 2026-12-12T06:54:00Z |
| 12 | paired-replay | 2026-12-12T06:54:29Z |
| 13 | site-and-motion | 2026-12-12T07:22:14Z |
| 14 | verify-shift | 2026-12-12T07:22:15Z |
| 15 | patrol-0 | 2026-12-12T08:06:26Z |
| 16 | patrol-1 | 2026-12-12T08:38:22Z |
| 17 | patrol-2 | 2026-12-12T09:22:01Z |
| 18 | patrol-compare | 2026-12-12T09:22:01Z |
| 19 | matrix-reference-loop-1 | 2026-12-12T09:22:12Z |
| 20 | matrix-reference-loop-3 | 2026-12-12T09:22:27Z |
| 21 | matrix-reference-loop-6 | 2026-12-12T09:22:49Z |
| 22 | matrix-reference-mixed-1 | 2026-12-12T09:23:00Z |
| 23 | matrix-reference-mixed-3 | 2026-12-12T09:23:15Z |
| 24 | matrix-reference-mixed-6 | 2026-12-12T09:23:37Z |
| 25 | matrix-reference-coverage-1 | 2026-12-12T09:23:48Z |
| 26 | matrix-reference-coverage-3 | 2026-12-12T09:24:03Z |
| 27 | matrix-reference-coverage-6 | 2026-12-12T09:24:35Z |
| 28 | matrix-ubr_proxy-loop-1 | 2026-12-12T09:24:44Z |
| 29 | matrix-ubr_proxy-loop-3 | 2026-12-12T09:24:56Z |
| 30 | matrix-ubr_proxy-loop-6 | 2026-12-12T09:25:12Z |
| 31 | matrix-ubr_proxy-mixed-1 | 2026-12-12T09:25:22Z |
| 32 | matrix-ubr_proxy-mixed-3 | 2026-12-12T09:25:33Z |
| 33 | matrix-ubr_proxy-mixed-6 | 2026-12-12T09:25:49Z |
| 34 | matrix-ubr_proxy-coverage-1 | 2026-12-12T09:25:59Z |
| 35 | matrix-ubr_proxy-coverage-3 | 2026-12-12T09:26:11Z |
| 36 | matrix-ubr_proxy-coverage-6 | 2026-12-12T09:26:31Z |
| 37 | matrix-beast-loop-1 | 2026-12-12T09:26:38Z |
| 38 | matrix-beast-loop-3 | 2026-12-12T09:26:47Z |
| 39 | matrix-beast-loop-6 | 2026-12-12T09:26:57Z |
| 40 | matrix-beast-mixed-1 | 2026-12-12T09:27:05Z |
| 41 | matrix-beast-mixed-3 | 2026-12-12T09:27:14Z |
| 42 | matrix-beast-mixed-6 | 2026-12-12T09:27:24Z |
| 43 | matrix-beast-coverage-1 | 2026-12-12T09:27:32Z |
| 44 | matrix-beast-coverage-3 | 2026-12-12T09:27:40Z |
| 45 | matrix-beast-coverage-6 | 2026-12-12T09:27:52Z |
| 46 | transfer | 2026-12-12T09:27:59Z |
| 47 | portable | 2026-12-12T09:28:05Z |

## 3. Dataset audit

Images: 2623. Audit ok: True. Strict gate passed: True. Errors: none. Warnings: none.
Test set sha256: `1b37b9b083b40f80b8975a84bcc4ff87214d66aa94366584a638b602b4b38082`.

| Split | Images | Annotations | Scenes |
| --- | --- | --- | --- |
| train | 2262 | 9038 | 301 |
| valid | 145 | 467 | 27 |
| test | 216 | 940 | 27 |

Test conditions: dusk/rain 40, night/rain 32, night/clear 32, dusk/fog 16, day/clear 32, day/rain 8, dusk/clear 32, night/fog 24.
Test classes: clutter 410, person 195, anomaly 89, animal 52, vehicle 140, fence_damage 15, robot 39.

## 4. Vision

RF-DETR small, 31.8M parameters, 512 px, seed 42. Epochs run: 9. GPU hours: 0.18. Time capped: True.
Stopped because: validation mAP50 has not beaten 0.590 by 0.005 in the last 5 epochs (best 0.590 at epoch 3 of 8; recent trend -0.00032/epoch).
Best validation mAP50 on the trainer curve: 0.5903 (this is not the gym scorer).

Gym scorer on the held-out test set, 216 images. mAP50 **0.6507**, 95% interval 0.61 to 0.691. Confidence 0.35, IoU 0.5.
Host latency, not the robot computer: median 5.9 ms/image, p50 5.76 ms, p95 6.45 ms.
Calibration error 0.079. Worst condition dusk-fog. Best condition day-clear. Robustness 0.672. Joules per image 0.2. Train images cited on the card: 2262.
Range at which recall stays near 50%: person day 10 m, person night 35 m, vehicle day beyond 35 m, vehicle night beyond 35 m, fence_damage night 0 m.

### 4.1 Recall and AP50 by class

| Class | Recall | AP50 |
| --- | --- | --- |
| person | 55.7% | 0.5502 |
| vehicle | 89.9% | 0.9231 |
| robot | 93.1% | 0.9574 |
| clutter | 85.6% | 0.8582 |
| animal | 87.5% | 0.8795 |
| anomaly | 42.4% | 0.3803 |
| fence_damage | 0.0% | 0.0067 |

### 4.2 False alarms per image by light and weather

| Condition | False alarms per image |
| --- | --- |
| dusk-rain | 1.125 |
| night-rain | 0.938 |
| night-clear | 0.281 |
| dusk-fog | 1.438 |
| day-clear | 0.531 |
| day-rain | 0.5 |
| dusk-clear | 0.438 |
| night-fog | 0.917 |

### 4.3 Named range checks

| Check | Passes | Trials | Recall |
| --- | --- | --- | --- |
| person within 30 m by day | 7 | 14 | 50.0% |
| person within 15 m at night | 35 | 43 | 81.4% |
| fence damage within 15 m | 0 | 15 | 0.0% |

Day person boxes are 5 of 14 at the patrol operating threshold (below). The named check above is a different cut: 7 of 14 within 30 m by day at the evaluation confidence.

### 4.4 Person operating point

Budgets of 1, 5 and 10 false positives per 1,000 negative frames. Person never left the zero-false-positive threshold, so the three budgets match.

Threshold 0.5888. True positives 64 of 131 (recall 48.9%, interval 40.0% to 57.7%). False positives 0 on 88 negative frames.

| Light | Found | Ground truth | Recall | 95% interval |
| --- | --- | --- | --- | --- |
| day | 5 | 14 | 35.7% | 12.8% to 64.9% |
| dusk | 33 | 78 | 42.3% | 31.2% to 54.0% |
| night | 26 | 39 | 66.7% | 49.8% to 80.9% |

camera p ASSUMED, contradicted by SIM day 5 of 14, from 3 clips, interval 0.13 to 0.65. 0.13, 0.36 and 0.65 are a sensitivity sweep, not a measured rate. The day interval 12.8% to 64.9% does not contain the assumed day camera rate 0.85. Night 26 of 39 is not the headline. Dusk is 33 of 78 (42.3%). The patrol still installed day camera probability 0.85. Night camera probability installed from the pooled night measurement is 0.5043.

### 4.5 Person recall by height in the input

Hill curve px50 30.0 px, hill 2.1, 131 people. person recall at the working threshold by height in input pixels; Hill curve fitted, weighted by people per bin.

| Height px | Found | Trials | Recall |
| --- | --- | --- | --- |
| 18.1 | 5 | 19 | 26.3% |
| 22.5 | 15 | 31 | 48.4% |
| 28.5 | 16 | 38 | 42.1% |
| 35.6 | 1 | 7 | 14.3% |
| 46.0 | 1 | 1 | 100.0% |
| 58.8 | 3 | 3 | 100.0% |
| 84.6 | 28 | 28 | 100.0% |
| 103.6 | 1 | 1 | 100.0% |
| 131.2 | 1 | 1 | 100.0% |
| 225.6 | 1 | 1 | 100.0% |
| 330.5 | 1 | 1 | 100.0% |

### 4.6 Recall by range band and light

Every band the eval recorded. Empty bands are absent, not zero.

| Class | Band | Light | Passes | Trials | Recall |
| --- | --- | --- | --- | --- | --- |
| animal | 0-10m | day | 5 | 5 | 100.0% |
| animal | 0-10m | dusk | 2 | 2 | 100.0% |
| animal | 10-20m | dusk | 7 | 9 | 77.8% |
| anomaly | 0-10m | day | 0 | 1 | 0.0% |
| anomaly | 0-10m | dusk | 10 | 17 | 58.8% |
| anomaly | 0-10m | night | 2 | 4 | 50.0% |
| anomaly | 10-20m | dusk | 2 | 4 | 50.0% |
| anomaly | 20-35m | dusk | 0 | 7 | 0.0% |
| clutter | 0-10m | day | 5 | 6 | 83.3% |
| clutter | 0-10m | dusk | 14 | 14 | 100.0% |
| clutter | 0-10m | night | 17 | 21 | 81.0% |
| clutter | 10-20m | day | 29 | 31 | 93.5% |
| clutter | 10-20m | dusk | 44 | 46 | 95.7% |
| clutter | 10-20m | night | 7 | 15 | 46.7% |
| clutter | 20-35m | day | 5 | 7 | 71.4% |
| clutter | 20-35m | dusk | 32 | 32 | 100.0% |
| clutter | 20-35m | night | 1 | 8 | 12.5% |
| fence_damage | 0-10m | dusk | 0 | 1 | 0.0% |
| fence_damage | 0-10m | night | 0 | 3 | 0.0% |
| fence_damage | 10-20m | dusk | 0 | 9 | 0.0% |
| fence_damage | 10-20m | night | 0 | 2 | 0.0% |
| person | 0-10m | day | 1 | 1 | 100.0% |
| person | 0-10m | dusk | 2 | 2 | 100.0% |
| person | 0-10m | night | 6 | 6 | 100.0% |
| person | 10-20m | day | 5 | 12 | 41.7% |
| person | 10-20m | dusk | 19 | 19 | 100.0% |
| person | 10-20m | night | 8 | 16 | 50.0% |
| person | 20-35m | day | 1 | 1 | 100.0% |
| person | 20-35m | dusk | 14 | 33 | 42.4% |
| person | 20-35m | night | 12 | 17 | 70.6% |
| person | 35m+ | dusk | 5 | 24 | 20.8% |
| robot | 0-10m | night | 7 | 8 | 87.5% |
| robot | 10-20m | day | 2 | 2 | 100.0% |
| robot | 10-20m | dusk | 2 | 2 | 100.0% |
| robot | 10-20m | night | 0 | 1 | 0.0% |
| robot | 20-35m | night | 15 | 15 | 100.0% |
| robot | 35m+ | night | 1 | 1 | 100.0% |
| vehicle | 0-10m | day | 4 | 4 | 100.0% |
| vehicle | 0-10m | dusk | 16 | 16 | 100.0% |
| vehicle | 0-10m | night | 8 | 8 | 100.0% |
| vehicle | 10-20m | day | 2 | 2 | 100.0% |
| vehicle | 10-20m | dusk | 8 | 8 | 100.0% |
| vehicle | 10-20m | night | 16 | 17 | 94.1% |
| vehicle | 20-35m | day | 6 | 6 | 100.0% |
| vehicle | 20-35m | night | 9 | 12 | 75.0% |
| vehicle | 35m+ | day | 6 | 7 | 85.7% |
| vehicle | 35m+ | dusk | 8 | 14 | 57.1% |
| vehicle | 35m+ | night | 33 | 35 | 94.3% |

### 4.7 Export parity

216 test images. PyTorch mAP50 0.6507, recall 0.7467, 398 of 533 boxes, 0.7593 false alarms per image, host median 6.17 ms, p95 6.83 ms on NVIDIA GB10.
ONNX mAP50 0.6508, same recall 0.7467, same 398 of 533, same 0.7593 false alarms per image, host median 21.62 ms, p95 22.54 ms.
The parity note on the PyTorch side: 6 against 6 detections, largest box difference 0.00 px.

## 5. Hearing

How often each intrusion is heard, and how far the bearing is off, at the threshold that keeps validation false alarms within 1 per hour.

Patrol budget 1.0 false alarm per hour on the validation set. Threshold 0.35. Resolvable: True.
Pooled intrusion recall **94.4%** on n=1547, 95% interval 93.2% to 95.5%.
Background-only false alarms 2.0 per hour, interval 1.143 to 3.248. The budget was 1 per hour. The held-out background test is over that budget.
Median direction error 7.79 degrees, n=1840.
Macro F1, the per-class scores, and the false-alarm count at the classification threshold are a different question. The patrol installs this block.

At the classification threshold, pooled recall 85.5% (n=2151, interval 84.0% to 87.0%), macro F1 0.8289.
False alarms at that threshold: 16 in 8.0 hours, 2.0 per hour, interval 1.143 to 3.248.
Direction median 7.79 degrees, 90th percentile 25.15 degrees, n=1840.

### 5.1 Per class at the classification threshold

| Class | Recall | 95% interval | Precision | F1 | n |
| --- | --- | --- | --- | --- | --- |
| fence_rattle | 98.8% | 96.5% to 99.8% | 91.0% | 0.948 | 247 |
| cutting | 98.5% | 96.2% to 99.6% | 96.7% | 0.976 | 268 |
| footsteps | 96.9% | 93.4% to 98.9% | 96.4% | 0.967 | 194 |
| voice | 95.3% | 91.9% to 97.5% | 89.6% | 0.923 | 253 |
| vehicle | 0.5% | 0.0% to 2.9% | 50.0% | 0.011 | 187 |
| drone | 74.1% | 65.8% to 81.2% | 92.6% | 0.823 | 135 |
| glass_break | 97.1% | 94.6% to 98.7% | 99.0% | 0.981 | 312 |
| dog_bark | 98.6% | 96.4% to 99.6% | 94.2% | 0.964 | 282 |
| impact | 81.0% | 75.8% to 85.4% | 93.6% | 0.868 | 273 |

Vehicle recall is 1 of 187. That class does not enter the patrol-hearing block.

### 5.2 Patrol-hearing classes

| Class | Recall | 95% interval | n | Median direction deg | Direction n |
| --- | --- | --- | --- | --- | --- |
| fence_rattle | 98.8% | 96.5% to 99.8% | 247 | 7.16 | 244 |
| cutting | 98.5% | 96.2% to 99.6% | 268 | 4.42 | 264 |
| footsteps | 96.9% | 93.4% to 98.9% | 194 | 5.46 | 188 |
| voice | 95.3% | 91.9% to 97.5% | 253 | 7.82 | 241 |
| glass_break | 97.1% | 94.6% to 98.7% | 312 | 10.48 | 303 |
| impact | 81.0% | 75.8% to 85.4% | 273 | 13.36 | 221 |

### 5.3 Recall by signal-to-noise, range, and scenario

| Slice | Recall | 95% interval | n |
| --- | --- | --- | --- |
| SNR -30..0 | 81.4% | 79.4% to 83.4% | 1487 |
| SNR 0..10 | 93.6% | 91.0% to 95.6% | 481 |
| SNR 20..40 | 100.0% | 86.8% to 100.0% | 26 |
| SNR 10..20 | 97.5% | 93.6% to 99.3% | 157 |
| Range 30..60 | 82.0% | 78.8% to 84.9% | 640 |
| Range >=60 | 55.1% | 48.9% to 61.3% | 263 |
| Range 10..30 | 91.9% | 90.0% to 93.6% | 929 |
| Range 0..10 | 99.1% | 97.3% to 99.8% | 319 |
| cutting_grinding | 98.5% | 96.2% to 99.6% | 268 |
| dog_barking | 98.6% | 96.4% to 99.6% | 282 |
| drone_overhead | 74.1% | 65.8% to 81.2% | 135 |
| fence_climb_out_of_view | 98.8% | 96.5% to 99.8% | 247 |
| footsteps_gravel | 96.9% | 93.4% to 98.9% | 194 |
| gate_or_door_bang | 81.0% | 75.8% to 85.4% | 273 |
| glass_break | 97.1% | 94.6% to 98.7% | 312 |
| vehicle_lights_off | 0.5% | 0.0% to 2.9% | 187 |
| voice_in_the_open | 93.8% | 88.2% to 97.3% | 130 |
| voices_behind_building | 96.8% | 91.9% to 99.1% | 123 |

## 6. Navigation

learned minus map table -2.4% [-2.9%, -1.9%]; 95% interval bootstrapped by site; 2000 missions on 100 unseen sites
Held: True. Missions scored: 2000.

| Planner | n | Mean regret | 95% interval | Median | Best share | km | Minutes | Wh | Stucks / km |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| shortest | 2000 | 22.2% | 21.3% to 23.2% | 16.2% | 10.0% | 299.1 | 18251.7 | 18500.6 | 0.472 |
| map table | 2000 | 9.0% | 8.6% to 9.5% | 5.8% | 18.3% | 327.4 | 17000.4 | 16940.5 | 0.281 |
| learned | 2000 | 6.6% | 6.3% to 7.0% | 4.0% | 23.9% | 323.5 | 16666.2 | 16454.5 | 0.282 |
| map blend | 2000 | 6.8% | 6.4% to 7.2% | 4.1% | 23.5% | 323.8 | 16684.6 | 16502.2 | 0.28 |
| best possible | 2000 | 0.0% | 0.0% to 0.0% | 0.0% | 100.0% | 330.8 | 15868.2 | 15422.8 | 0.224 |

## 7. Reward sanity

Pass: **True**. Reasons: none. Sites 20, 60 minutes, 120 episodes. Budget 0.1 per hour. Hand below never-page: True. Alert allowed on a cue: True.

| Arm | Return per hour | False alarms per hour | Pages | Episodes |
| --- | --- | --- | --- | --- |
| always_page | -248.194 | 119.467 | 14400 | 120 |
| hand | -8.456 | 0.675 | 114 | 120 |
| idle | -0.683 | 0 | 0 | 120 |
| scheduler | 2.467 | 0.125 | 60 | 120 |

## 8. Fixed controls

Perception on this block: assumed probabilities. Benchmark site-v21. 100 sites, 600 events.

| Arm | Eyes by 30s | Review | Quiet | False / h empty | False / h active | Stale | Wh/h | Qualified |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| scheduler | 1.0% | 0.8% | 90.0% | 0.1 | 0.068 | 22.1% | 160 | no |
| hand | 1.7% | 1.3% | 48.0% | 0.78 | 0.724 | 44.5% | 157.1 | no |
| idle | 0.8% | 0.0% | 100.0% | 0 | 0 | 22.1% | 160 | no |
| silent | 1.0% | 0.0% | 100.0% | 0 | 0 | 22.1% | 160 | no |
| always_page | 0.8% | 0.7% | 0.0% | 120 | 119.378 | 22.1% | 160 | no |
| invalid_fix | 0.8% | 0.0% | 100.0% | 0 | 0 | 22.1% | 160 | no |
| see | 1.0% | 0.8% | 90.0% | 0.1 | 0.068 | 26.8% | 155.6 | no |
| no_audio | 1.0% | 0.8% | 90.0% | 0.1 | 0.068 | 22.2% | 158.5 | no |
| one | 1.0% | 0.8% | 90.0% | 0.1 | 0.068 | 22.1% | 160 | no |
| cue_first | 1.0% | 0.8% | 90.0% | 0.1 | 0.068 | 22.1% | 160 | no |

## 9. Site and motion, trained together

Benchmark site-v21. Verdict: development-only. Completed seeds: 3. Qualified seeds: 0.
All three joint seeds sent **0 pages**. Review is 0. Both-notification rate is 0. Quiet nights are 100%. None qualified. The failed checks on every joint seed are review, page recall, pages sent, families, and lighting.

### 9.1 Joint seeds, final check

| Seed | Eyes 30s | Eyes 60s | Review | Both | Pages | Locatable | Locatable paged | Quiet | False / h | Stale | Stuck | Wh/h | km/h |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | 3.5% | 8.7% | 0.0% | 0.0% | 0 | 265 | 0 | 100.0% | 0 | 40.8% | 188 | 161.19 | 3.61 |
| 1 | 4.5% | 7.8% | 0.0% | 0.0% | 0 | 228 | 0 | 100.0% | 0 | 40.0% | 216 | 160.76 | 3.51 |
| 2 | 2.0% | 4.8% | 0.0% | 0.0% | 0 | 275 | 0 | 100.0% | 0 | 41.0% | 234 | 159.75 | 3.51 |

### 9.2 Every named arm

| Arm | eyes30 | review | both | quiet | false_per_h | mixed_false_per_h | stale_share | wh_per_h | pages_sent | qualified |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| hand | 1.7% | 1.3% | 0.0% | 48.0% | 0.78 | 0.724 | 44.5% | 157.089 | 601 | no |
| joint seed 0 | 3.5% | 0.0% | 0.0% | 100.0% | 0 | 0 | 40.8% | 161.194 | 0 | no |
| joint seed 1 | 4.5% | 0.0% | 0.0% | 100.0% | 0 | 0 | 40.0% | 160.761 | 0 | no |
| joint seed 2 | 2.0% | 0.0% | 0.0% | 100.0% | 0 | 0 | 41.0% | 159.751 | 0 | no |
| motion only seed 0 | 3.5% | 3.0% | 0.0% | 90.0% | 0.1 | 0.074 | 40.8% | 161.194 | 243 | no |
| motion only seed 1 | 4.5% | 3.5% | 0.0% | 90.0% | 0.1 | 0.066 | 40.0% | 160.761 | 200 | no |
| motion only seed 2 | 2.0% | 1.0% | 0.0% | 90.0% | 0.1 | 0.076 | 41.0% | 159.751 | 233 | no |
| muted seed 0 | 2.7% | 0.0% | 0.0% | 100.0% | 0 | 0 | 40.8% | 161.194 | 0 | no |
| muted seed 1 | 3.7% | 0.0% | 0.0% | 100.0% | 0 | 0 | 40.0% | 160.761 | 0 | no |
| muted seed 2 | 1.8% | 0.0% | 0.0% | 100.0% | 0 | 0 | 41.0% | 159.751 | 0 | no |
| no memory seed 0 | 3.5% | 0.0% | 0.0% | 100.0% | 0 | 0 | 40.8% | 161.194 | 0 | no |
| no memory seed 1 | 4.5% | 0.0% | 0.0% | 100.0% | 0 | 0 | 40.0% | 160.761 | 0 | no |
| no memory seed 2 | 2.0% | 0.0% | 0.0% | 100.0% | 0 | 0 | 41.0% | 159.751 | 0 | no |
| scheduler | 1.0% | 0.8% | 0.0% | 90.0% | 0.1 | 0.068 | 22.1% | 160.015 | 218 | no |
| site only seed 0 | 1.0% | 0.0% | 0.0% | 100.0% | 0 | 0 | 22.1% | 160.015 | 0 | no |
| site only seed 1 | 1.0% | 0.0% | 0.0% | 100.0% | 0 | 0 | 22.1% | 160.015 | 0 | no |
| site only seed 2 | 1.0% | 0.0% | 0.0% | 100.0% | 0 | 0 | 22.1% | 160.015 | 0 | no |

### 9.3 Paired difference versus each control, joint seed

Mean difference on 100 sites. A negative review difference means the joint seed reviewed fewer events than that control.

| Seed | Control | Eyes 30s mean | Eyes 30s interval | Review mean | Review interval |
| --- | --- | --- | --- | --- | --- |
| 0 | hand | 1.8% | -1.2% to 5.0% | -1.3% | -3.0% to -0.2% |
| 0 | motion only | 0.0% | 0.0% to 0.0% | -3.0% | -5.3% to -1.2% |
| 0 | muted | 0.8% | 0.0% to 2.3% | 0.0% | 0.0% to 0.0% |
| 0 | no memory | 0.0% | 0.0% to 0.0% | 0.0% | 0.0% to 0.0% |
| 0 | scheduler | 2.5% | 0.3% to 5.3% | -0.8% | -1.7% to -0.2% |
| 0 | site only | 2.5% | 0.3% to 5.3% | 0.0% | 0.0% to 0.0% |
| 1 | hand | 2.8% | -0.5% to 6.5% | -1.3% | -3.0% to -0.2% |
| 1 | motion only | 0.0% | 0.0% to 0.0% | -3.5% | -6.2% to -1.5% |
| 1 | muted | 0.8% | 0.0% to 2.3% | 0.0% | 0.0% to 0.0% |
| 1 | no memory | 0.0% | 0.0% to 0.0% | 0.0% | 0.0% to 0.0% |
| 1 | scheduler | 3.5% | 0.8% to 6.8% | -0.8% | -1.7% to -0.2% |
| 1 | site only | 3.5% | 0.8% to 6.8% | 0.0% | 0.0% to 0.0% |
| 2 | hand | 0.3% | -2.3% to 3.0% | -1.3% | -3.0% to -0.2% |
| 2 | motion only | 0.0% | 0.0% to 0.0% | -1.0% | -1.8% to -0.3% |
| 2 | muted | 0.2% | 0.0% to 0.5% | 0.0% | 0.0% to 0.0% |
| 2 | no memory | 0.0% | 0.0% to 0.0% | 0.0% | 0.0% to 0.0% |
| 2 | scheduler | 1.0% | -0.7% to 3.2% | -0.8% | -1.7% to -0.2% |
| 2 | site only | 1.0% | -0.7% to 3.2% | 0.0% | 0.0% to 0.0% |

## 10. Patrol policies, development panel, sites 100 to 139

The detect rate column is the raw SIM ledger. It is not the claim. Section 1 withholds those rates because both sides share the assumed day camera and the environment leaks. Same 254 intruders for every policy in a seed. Layout v2. The rule and the loop numbers repeat across seeds because those policies are not retrained.

### Seed 0

Ships the rule. worse (95% CI below 0). Best validation iteration -1.
Early stop: at_iter 59, reason collapsed_below_loop, detect 0.505, rule 0.594, drop 0.08.

| Policy | detect_rate | ttd_median_s | stale_share | coverage | confirmed_rate | false_alerts_per_h | stuck_per_6h | km_per_6h | wh_per_km | key_stale_share | key_watched_share |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| learned | 49.2% | 337.82 | 44.9% | 55.1% | 42.5% | 0.94 | 1.85 | 18.15 | 38.07 | 65.1% | 5.6% |
| greedy | 21.7% | 267.96 | 73.5% | 26.5% | 19.2% | 1.02 | 0.9 | 9.16 | 37.68 | 80.9% | 4.3% |
| rule | 64.2% | 362.85 | 31.5% | 68.5% | 58.1% | 0.98 | 2.15 | 16.95 | 39.74 | 60.8% | 4.9% |
| loop | 59.4% | 319.26 | 34.9% | 65.1% | 50.3% | 0.95 | 2.23 | 16.91 | 39.54 | 63.0% | 4.6% |
| random | 15.0% | 280.64 | 80.5% | 19.5% | 9.0% | 1.01 | 2.45 | 16.02 | 40.36 | 73.9% | 5.7% |

Scenario families:

| Family | Result |
| --- | --- |
| unseen_layout | worse, proven |
| weather | worse, proven |
| sensor_fault | worse, proven |
| comms_loss | not met |
| distraction | worse, proven |
| low_battery | met |
| behind_wall | met |
| far_hearing | met |
| noisy_night | not met |
| mic_fault | worse, proven |
| multi_source | met |
| sentinel | worse, proven |

Listening, audio on versus off, same seeds:

- sentinel: detect_on 0.392, detect_off 0.378, parked_detections 19, ear_coverage 0.15, parked_w 6, moving_w 56.418, parked_share 0, parked_handoff_median_s 1084, stranded_on 0, stranded_off 0
- behind_wall: detect_on 0.456, detect_off 0.382, audio_led 157, audio_led_occluded 15, audio_led_out_of_fov 72, time_to_cue_median_s 304
- far_hearing: detect_on 0.425, detect_off 0.35, audio_led_beyond_camera 15, time_to_cue_median_s 224
- noisy_night: detect_on 0.374, detect_off 0.367, audio_led_night 56, slew_confirms 41, false_investigations_per_h 2.675
- fleet: reference_value 0.486, rovers_with_ears_to_match 2, rovers_without 3

### Seed 1

Ships the rule. worse (95% CI below 0). Best validation iteration -1.
Early stop: at_iter -1, reason clone_below_rule, detect 0.327, rule 0.594, drop 0.08.

| Policy | detect_rate | ttd_median_s | stale_share | coverage | confirmed_rate | false_alerts_per_h | stuck_per_6h | km_per_6h | wh_per_km | key_stale_share | key_watched_share |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| learned | 34.6% | 296.63 | 54.1% | 45.9% | 29.0% | 0.98 | 1.57 | 13.76 | 38.61 | 72.5% | 4.6% |
| greedy | 21.3% | 337 | 74.1% | 25.9% | 16.9% | 0.98 | 1.05 | 7.18 | 38.61 | 81.7% | 3.0% |
| rule | 64.2% | 362.85 | 31.5% | 68.5% | 58.1% | 0.98 | 2.15 | 16.95 | 39.74 | 60.8% | 4.9% |
| loop | 59.4% | 319.26 | 34.9% | 65.1% | 50.3% | 0.95 | 2.23 | 16.91 | 39.54 | 63.0% | 4.6% |
| random | 15.0% | 280.64 | 80.5% | 19.5% | 9.0% | 1.01 | 2.45 | 16.02 | 40.36 | 73.9% | 5.7% |

Scenario families:

| Family | Result |
| --- | --- |
| unseen_layout | worse, proven |
| weather | worse, proven |
| sensor_fault | worse, proven |
| comms_loss | worse, proven |
| distraction | worse, proven |
| low_battery | worse, proven |
| behind_wall | met |
| far_hearing | met |
| noisy_night | not met |
| mic_fault | worse, proven |
| multi_source | met |
| sentinel | worse, proven |

Listening, audio on versus off, same seeds:

- sentinel: detect_on 0.296, detect_off 0.356, parked_detections 30, ear_coverage 0.115, parked_w 6, moving_w 56.749, parked_share 0, parked_handoff_median_s 103, stranded_on 0, stranded_off 0
- behind_wall: detect_on 0.324, detect_off 0.366, audio_led 121, audio_led_occluded 10, audio_led_out_of_fov 52, time_to_cue_median_s 264
- far_hearing: detect_on 0.314, detect_off 0.35, audio_led_beyond_camera 15, time_to_cue_median_s 222
- noisy_night: detect_on 0.275, detect_off 0.306, audio_led_night 30, slew_confirms 37, false_investigations_per_h 1.912
- fleet: reference_value 0.343, rovers_with_ears_to_match 2, rovers_without 3

### Seed 2

Ships the rule. worse (95% CI below 0). Best validation iteration 19.
Early stop: at_iter 59, last_gain_iter 19, patience_validations 2, min_gain 0.005, saved_iters 60.

| Policy | detect_rate | ttd_median_s | stale_share | coverage | confirmed_rate | false_alerts_per_h | stuck_per_6h | km_per_6h | wh_per_km | key_stale_share | key_watched_share |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| learned | 47.2% | 307 | 46.1% | 53.9% | 42.0% | 0.99 | 2.58 | 16.32 | 39.3 | 70.3% | 4.6% |
| greedy | 25.6% | 288.77 | 71.5% | 28.5% | 20.8% | 0.98 | 1.07 | 8.14 | 39.45 | 81.9% | 3.3% |
| rule | 64.2% | 362.85 | 31.5% | 68.5% | 58.1% | 0.98 | 2.15 | 16.95 | 39.74 | 60.8% | 4.9% |
| loop | 59.4% | 319.26 | 34.9% | 65.1% | 50.3% | 0.95 | 2.23 | 16.91 | 39.54 | 63.0% | 4.6% |
| random | 15.0% | 280.64 | 80.5% | 19.5% | 9.0% | 1.01 | 2.45 | 16.02 | 40.36 | 73.9% | 5.7% |

Scenario families:

| Family | Result |
| --- | --- |
| unseen_layout | worse, proven |
| weather | worse, proven |
| sensor_fault | worse, proven |
| comms_loss | not met |
| distraction | not met |
| low_battery | worse, proven |
| behind_wall | met |
| far_hearing | met |
| noisy_night | not met |
| mic_fault | worse, proven |
| multi_source | met |
| sentinel | worse, proven |

Listening, audio on versus off, same seeds:

- sentinel: detect_on 0.38, detect_off 0.319, parked_detections 16, ear_coverage 0.147, parked_w 6, moving_w 56.585, parked_share 0, parked_handoff_median_s 1002, stranded_on 0, stranded_off 0
- behind_wall: detect_on 0.433, detect_off 0.333, audio_led 155, audio_led_occluded 14, audio_led_out_of_fov 51, time_to_cue_median_s 340
- far_hearing: detect_on 0.434, detect_off 0.321, audio_led_beyond_camera 12, time_to_cue_median_s 328
- noisy_night: detect_on 0.355, detect_off 0.321, audio_led_night 52, slew_confirms 41, false_investigations_per_h 2.768
- fleet: reference_value 0.486, rovers_with_ears_to_match 3, rovers_without 3

## 11. Patrol telemetry, sites 100 to 103

Public summary of the recorded streams. Each learned stream is also hashed.

| Seed | Events | sha256 | Offline scorer agrees | Ships |
| --- | --- | --- | --- | --- |
| 0 | 11153 | dba983b88ef11282c989643e0f51dc349c0286dad0b75d8d3ed39a47776a9e73 | yes | rule |
| 1 | 11034 | 51c3c96366ae16c24d5b127481d8c5f784734226be867c9fd8e375ca4e0e9b1d | yes | rule |
| 2 | 10847 | e01e208cd4e6b3674c55b45e71f9cf35242f693fbefec54ee802d7834cd111fb | yes | rule |

| Seed | Strategy | Site | Detected | Intruders | Detect rate | Median time s | Wh | Stuck | km |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | learned | 100 | 2 | 3 | 66.7% | 230.0 | 684.6 | 1 | 19.16 |
| 0 | learned | 101 | 5 | 12 | 41.7% | 133.0 | 694.4 | 2 | 17.3 |
| 0 | learned | 102 | 2 | 6 | 33.3% | 417.0 | 694 | 2 | 18.41 |
| 0 | learned | 103 | 2 | 4 | 50.0% | 489.0 | 681.7 | 2 | 17.87 |
| 0 | rule | 100 | 3 | 3 | 100.0% | 68.0 | 649.3 | 2 | 17.86 |
| 0 | rule | 101 | 8 | 12 | 66.7% | 415.0 | 670.9 | 2 | 16.2 |
| 0 | rule | 102 | 4 | 6 | 66.7% | 70.0 | 673.9 | 1 | 17.26 |
| 0 | rule | 103 | 2 | 4 | 50.0% | 231.0 | 630.4 | 5 | 15.63 |
| 1 | learned | 100 | 3 | 3 | 100.0% | 264.0 | 475.8 | 2 | 13.31 |
| 1 | learned | 101 | 7 | 12 | 58.3% | 338.0 | 633 | 0 | 16.08 |
| 1 | learned | 102 | 4 | 6 | 66.7% | 384.0 | 647.8 | 1 | 17.2 |
| 1 | learned | 103 | 3 | 4 | 75.0% | 726.0 | 679.5 | 1 | 17.34 |
| 1 | rule | 100 | 3 | 3 | 100.0% | 68.0 | 649.3 | 2 | 17.86 |
| 1 | rule | 101 | 8 | 12 | 66.7% | 415.0 | 670.9 | 2 | 16.2 |
| 1 | rule | 102 | 4 | 6 | 66.7% | 70.0 | 673.9 | 1 | 17.26 |
| 1 | rule | 103 | 2 | 4 | 50.0% | 231.0 | 630.4 | 5 | 15.63 |
| 2 | learned | 100 | 3 | 3 | 100.0% | 356.0 | 592.6 | 2 | 16.54 |
| 2 | learned | 101 | 5 | 12 | 41.7% | 460.0 | 650.9 | 5 | 15.93 |
| 2 | learned | 102 | 3 | 6 | 50.0% | 349.0 | 620.9 | 2 | 16.18 |
| 2 | learned | 103 | 2 | 4 | 50.0% | 604.0 | 709.6 | 2 | 18.5 |
| 2 | rule | 100 | 3 | 3 | 100.0% | 68.0 | 649.3 | 2 | 17.86 |
| 2 | rule | 101 | 8 | 12 | 66.7% | 415.0 | 670.9 | 2 | 16.2 |
| 2 | rule | 102 | 4 | 6 | 66.7% | 70.0 | 673.9 | 1 | 17.26 |
| 2 | rule | 103 | 2 | 4 | 50.0% | 231.0 | 630.4 | 5 | 15.63 |

Learned-stream decision probability, 5th / 50th / 95th percentile, entropy, energy-model error, and the share of decisions under 0.5:

Seed 0: decision p quantiles [0.101, 0.899, 1.0], entropy bits [0.002, 0.526, 1.901], energy model error Wh [0.0, 0.0, 0.0], share of decisions with p under 0.5: 0.209.
Seed 1: decision p quantiles [0.199, 0.974, 1.0], entropy bits [0.0, 0.186, 1.5462], energy model error Wh [0.0, 0.0, 0.0], share of decisions with p under 0.5: 0.14.
Seed 2: decision p quantiles [0.113, 0.926, 1.0], entropy bits [0.0, 0.427, 1.8968], energy model error Wh [0.0, 0.0, 0.0], share of decisions with p under 0.5: 0.202.

## 12. The 27 matrix cells

Each cell is one scheduler run. Perception is recorded on the report. Qualified is no on every cell.

| Cell | Eyes 30s | Review | Quiet | False / h empty | False / h active | Stale | Wh/h | Bytes | Qualified |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| beast-coverage-1 | 0.0% | 0.0% | 96.0% | 0.04 | 0.03 | 70.5% | 10.47 | 4832 | no |
| beast-coverage-3 | 0.0% | 0.0% | 90.0% | 0.1 | 0.092 | 64.1% | 32.74 | 13216 | no |
| beast-coverage-6 | 0.0% | 0.0% | 73.0% | 0.31 | 0.252 | 60.6% | 67.76 | 28320 | no |
| beast-loop-1 | 0.0% | 0.0% | 96.0% | 0.04 | 0.026 | 66.4% | 13.78 | 4288 | no |
| beast-loop-3 | 0.2% | 0.2% | 90.0% | 0.1 | 0.084 | 65.6% | 40.11 | 13376 | no |
| beast-loop-6 | 0.0% | 0.0% | 73.0% | 0.31 | 0.242 | 57.3% | 78.86 | 28736 | no |
| beast-mixed-1 | 0.0% | 0.0% | 96.0% | 0.04 | 0.026 | 67.0% | 13.24 | 4352 | no |
| beast-mixed-3 | 0.2% | 0.2% | 90.0% | 0.1 | 0.082 | 65.5% | 38.76 | 13184 | no |
| beast-mixed-6 | 2.3% | 1.8% | 73.0% | 0.31 | 0.232 | 57.1% | 77.43 | 28832 | no |
| reference-coverage-1 | 0.5% | 0.3% | 96.0% | 0.04 | 0.024 | 63.3% | 52.92 | 46472 | no |
| reference-coverage-3 | 2.2% | 1.3% | 90.0% | 0.1 | 0.072 | 46.2% | 159.03 | 197440 | no |
| reference-coverage-6 | 5.3% | 4.0% | 73.0% | 0.31 | 0.234 | 36.2% | 310.52 | 688548 | no |
| reference-loop-1 | 0.5% | 0.5% | 96.0% | 0.04 | 0.028 | 50.8% | 53.95 | 53360 | no |
| reference-loop-3 | 1.0% | 0.8% | 90.0% | 0.1 | 0.068 | 22.1% | 160.01 | 236664 | no |
| reference-loop-6 | 3.8% | 2.2% | 73.0% | 0.31 | 0.236 | 7.7% | 315.47 | 674964 | no |
| reference-mixed-1 | 1.0% | 0.5% | 96.0% | 0.04 | 0.026 | 51.6% | 49.74 | 56108 | no |
| reference-mixed-3 | 4.2% | 3.3% | 90.0% | 0.1 | 0.072 | 29.6% | 151.26 | 269592 | no |
| reference-mixed-6 | 5.7% | 3.8% | 73.0% | 0.31 | 0.244 | 13.2% | 294.59 | 711400 | no |
| ubr_proxy-coverage-1 | 1.3% | 0.8% | 96.0% | 0.04 | 0.024 | 69.4% | 51.2 | 4832 | no |
| ubr_proxy-coverage-3 | 1.7% | 1.5% | 90.0% | 0.1 | 0.078 | 61.1% | 156.67 | 14592 | no |
| ubr_proxy-coverage-6 | 4.7% | 2.8% | 73.0% | 0.31 | 0.24 | 55.2% | 306.62 | 30208 | no |
| ubr_proxy-loop-1 | 0.7% | 0.7% | 96.0% | 0.04 | 0.028 | 55.4% | 53.44 | 5312 | no |
| ubr_proxy-loop-3 | 1.0% | 0.8% | 90.0% | 0.1 | 0.07 | 31.0% | 157.64 | 17312 | no |
| ubr_proxy-loop-6 | 5.3% | 3.2% | 73.0% | 0.31 | 0.242 | 14.7% | 311.48 | 34656 | no |
| ubr_proxy-mixed-1 | 1.7% | 0.8% | 96.0% | 0.04 | 0.026 | 55.7% | 49.54 | 5696 | no |
| ubr_proxy-mixed-3 | 4.2% | 3.3% | 90.0% | 0.1 | 0.072 | 36.8% | 150.14 | 16832 | no |
| ubr_proxy-mixed-6 | 3.3% | 1.8% | 73.0% | 0.31 | 0.23 | 19.5% | 295.25 | 33792 | no |

## 13. Transfer and the portable copy

Benchmark site-v20-transfer. Source label `ubr_proxy`, destination `beast`. Sites 100. Target error 0.15. Shared fraction 0.979. Mean source hours 2.35.
Release: False.

Hours saved against the named baseline. Positive means less driving on the destination robot.

| Baseline | Mean hours saved | 95% interval |
| --- | --- | --- |
| cold | 3.995 | 3.985 to 4 |
| fleet | 2.145 | 1.84 to 2.45 |
| wrong_site | 3.47 | 3.28 to 3.65 |

If the source driving was a new survey, extra hours: mean -0.203, interval -0.475 to 0.077.

Sites reaching the forecast target at 0 hours of destination driving:

| Arm | Reached at 0 h | Capped hours | Censored |
| --- | --- | --- | --- |
| cold | 0/100 | 4 | 75 |
| fleet | 20/100 | 2.15 | 3 |
| site | 99/100 | 0.005 | 0 |
| wrong_site | 0/100 | 3.475 | 26 |

Portable follow-up, mean source hours 2.38, shared fraction 0.975, other-route fraction 0.165.

| Follow-up | Mean hours saved | 95% interval |
| --- | --- | --- |
| different_route | 1.545 | 1.29 to 1.82 |
| fleet | 1.835 | 1.59 to 2.1 |
| map_error | 1.21 | 0.975 to 1.455 |
| wrong_site | 3.665 | 3.5 to 3.81 |
Follow-up, if the source driving was a new survey: mean -0.548 hours, interval -0.801 to -0.284.

## 14. What this report does not contain

The line-by-line patrol logs (`telemetry.jsonl`, about 11 thousand lines per seed, learned and rule) stayed on the training machine. The page at `/sim/v23-telemetry` is the public summary of those files: tracks, hit counts, battery, and the episode ends in section 11.
The GPU samples on the public site are `gym-node-1`. They are not samples from this run. This campaign did not register a hub run and did not send training heartbeats, so there is no iteration-by-iteration loss curve on the site.
Per-image detector scores and the full precision-recall curve are in `vision/eval.json` on the training machine and are not copied here.

