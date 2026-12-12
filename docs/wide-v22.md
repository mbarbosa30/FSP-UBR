# Wide v22

The next campaign is `fsp-wide-v22`. Write it to a new directory. v21 finished at `~/fsp-next/wide-v21-01` with zero qualified seeds. Do not resume that folder.

```sh
PY="$HOME/fsp-gym/bin/python"
WORK="$HOME/fsp-next/wide-v22-01"
```

Keep v21's vision eval (map50 0.667, 216 images), hearing eval, and `nav/eval.json`. Cold-start the patrol and site policies. Do not load a v21 policy checkpoint.

## Order

Run ear-layout on its own before the rest. It is scheduler-only: the same worlds and seeds, robot ears against proposed microphones on the posts that are already installed.

```sh
FSP_SHIFT_VERSION=21 "$PY" -B fsp_patrol/ear_layout.py \
  --sites 100 --minutes 60 --workers 4 --out "$WORK/ear-layout"
```

Read `verdict` before reading the point estimates. Post ears pass only when all of these hold:

- Located share is higher, and the 95% Clopper-Pearson intervals do not overlap.
- False pages per hour do not rise.
- Quiet-window share does not fall.

At 185 events, 3 hits against 12 still overlap. It takes 16 hits in 185 for the intervals to separate. The report names the count for the run's own denominator. If that number is out of reach for the event count, the comparison is not powered and is not a pass. One training seed is not a call. The wide profile already plans seeds 0, 1 and 2. v21 qualified none of them.

Each yard now keeps one routine across visits: a traffic level, a wet or dry bed, a machine bay and phase, and a gate bay and phase. Those levels are assumed. They are what a site forecast can learn. Post mics do not create that. They only change where a sound is heard.

A fresh cue holds the inspection clock. That arm is `cue_first`. It is a scheduler rule, not a trained policy. The other arms still let a routine inspection slew the camera.

Source levels are assumed. Shifting them by 6 dB, while the robot still assumes a normal source, changes some within-30 m band calls. The ear-layout note records that. If a later conclusion flips under that shift, the constants did the work.

The shared clock groups captures inside 20 ms. Sound travels about 7 m in that time. A crossing of bearings is still valid. A time-difference fix across posts is not finer than that window, and this run does not claim one.

Run outputs are hashed into a manifest. They are signed only when a local signing key exists. A missing key leaves `signed` false. Do not treat an unsigned manifest as a signature.

The full recipe places ear-layout before the control arms and before patrol. Those later stages still use robot ears only. `cue_first` is one of the control arms.

## This run

`wide-v22-01` stays on robot ears through patrol. Post ears passed the rule written above, and they are the headline of the next run, not a switch inside this one. A recipe change cannot resume.

The saved comparison is `docs/ear-layout-v22.json`. Posts located 391 of 600, robots 336 of 600. The 95% intervals are 0.612–0.690 and 0.519–0.600. False pages per hour stayed 0.073 and the quiet-window share stayed 0.90. `same_worlds` is true.

A replay of those worlds, `docs/ear-layout-v22-replay.json`, matches that tally and splits the mechanism. On robot ears, 325 of the 336 fixes are a loudness band first (median 324.5 s). A later sample relabels 283 of them as crossings. Of the 294 final crossings, 273 are one robot that moved a median 5.3 m, 14 are two samples from the same spot whose rays meet at the microphone, and 7 are two different ears. Post mics are faster on the first fix (median 66.6 s) and have 61 two-ear crossings. Dropping only the same-spot fixes leaves 322 robot locates against 279 post locates. That cut was not in the pre-registered rule. The next run reports the first fix separately from the relabel, and it does not call a fix at the microphone a crossing.

Vision training on this run stopped at epoch 15 of 30. The best validation mAP50 was 0.597 at epoch 9. The test eval is map50 0.656 on the same 216 images. v21 stopped at epoch 6 and its test map50 was 0.667. Hearing training started after export parity.

## What changed from v21

Hearing no longer treats the true distance as a range. A location is a crossing of two bearings within 30 m, or one bearing plus a loudness band of 12, 30, or 60 m estimated from received level. The band assumes a normal source. Quiet and loud sit 12 dB to either side, so a loud sound far away can be placed about four times too near. Crossings and bands are counted separately, and each is split by the true loudness.

A slew log records why the camera moved. That line stays off the public replay. A clone more than 0.08 below the rule on validation does not start PPO. v21 seed 0 was 0.392 against 0.535 and spent those hours.

## Stop gates

- Ear-layout refuses a result whose two layouts do not share a world hash.
- PPO does not start when the clone is more than 0.08 under the rule. The clone is what gets evaluated.
- After iteration 60 of 120, a policy more than 0.08 under the rule stops. The best checkpoint, which starts as the clone, is kept.
- A policy that loses to the rule on the held-out sites does not ship.

## Scores

Located share is `located / arrivals` inside `located_by_method_and_loudness`, for `crossing` and `band`, and for quiet, normal, and loud. Eyes within 30 seconds are reported against the events a camera could physically reach (`eyes30_possible`), not against all 600. Misses split into out of earshot, ear in range but missed, cue ignored, wrong segment, and cone missed. The v21 scheduler's 93 unslewed misses were all out of earshot. Two arrays covered under 1% of the fence at once.
