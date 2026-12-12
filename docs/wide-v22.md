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

Read `located_by_method_and_loudness` and `ears_at_event`. If post mics do not move located share or the out-of-earshot count, leave training on robot ears. If they do, turn post mics on for the control arms and the patrol seeds and keep a robot-only arm beside them. That switch is not on yet.

The full recipe places ear-layout before the nine control arms and before patrol. Those later stages still use robot ears only.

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
