# Navigation costs from real driving — TartanDrive proper split + incident 0027 motion

**Date:** 2026-12-10
**Branch:** `codex/fsp-nav-real-costs-2026-12` (draft, not merged)
**Scope:** workstream B of the FSP review. Read-only on rover data; no raw rover
data, video or telemetry in the repo — aggregate measured numbers and code only.
No manifest 0.2 work (that is a PROPOSAL, not implemented here).

## 1. What the incident 0027 odometry actually says

Source: incident bundle `marco-2026-12-09-3_0_5ccx.zip`, incident 0027,
operator e-stop, Dec 3 2026 18:33:31 UTC, UGV ugv-a, office, 11 min window
(18:23:06 → 18:34:32). Read through `gym/native_motion.py:summarise()`, the
shared helper added here so the native-eval and nav-cost workstreams compute
the same numbers from the same `examples()` contract (4 s history, 3 s
horizon, 1 s grid). Battery numbers are from the bundle's battery rows, not
from `summarise()` (the native series carries no power stream).

| Quantity | Measured |
|---|---|
| Odometry rows / span | 6,583 rows / 685.5 s at ~10 Hz |
| Total path length | **0.73 m** |
| Net displacement | 0.40 m |
| Moving time (\|v\| > 0.05 m/s) | **~3 s of 685 s** (0.4% of samples) |
| Stopped (≥ 2 s stops) | 3 stops, **681 s stopped**, longest 615 s |
| Speed | median 0.00, p99 0.00, max 0.30 m/s |
| Turn rate | mean \|w\| 0.0 deg/s, max 0.3 deg/s; total yaw rotation 30 deg |
| 3 s windows | 218, of which **98.2% have zero distance** |
| Last-speed 3 s MAE (native) | **0.0025 m, 95% CI [0.00006, 0.0057]** — trivially small because nothing moves |
| Battery | 12.14 V flat (min 12.12, max 12.15); mean current −1.17 A |
| Idle electrical draw | **≈ 14.2 W** (12.14 V × 1.17 A), 2.70 Wh over the window |

The only motion in the whole window is one ~8 s move around 18:33:21–18:33:29,
just before the e-stop — about 0.7 m. The robot was parked in the office
with people passing; it was not driving.

**What 11 indoor minutes can say:** the idle power draw (~14 W) is a real
number — and it lands almost exactly on the patrol sim's assumed `idle_w`
(15 W, `fsp_patrol/env.py`). That assumption is now measured-consistent for
this robot at rest, not just guessed.

**What it cannot say:** anything about driving pace (s/m), energy per metre
(Wh/m), slip or stuck probability. There is 0.73 m of driving, all of it in
one 8 s burst indoors, no terrain variation, no drive orders in the window,
and no stuck/slip event. Any pace or energy-per-metre figure divided by
0.73 m is meaningless (the naive division gives −3,692 Wh/km). The native
last-speed MAE of 0.0025 m is not a result — it is what "the robot is parked"
looks like. The native-motion transfer arm (`--ubr-split`) still needs a
reviewed camera+odometry split from real driving, and this bundle does not
supply it.

## 2. TartanDrive proper split — design

### 2.1 Why the smoke split was not enough

The smoke (train 34, valid 36, test 5; one test recording, 52 windows)
reproduced exactly on this branch: last-speed **1.557 m**, odometry GRU
**1.575 m**, camera+odometry **1.576 m** (12 epochs, seed 42, CPU). With one
test route the route-level paired CI does not exist (n = 1), so "no evidence"
was the only honest verdict — but it was also a weak test: a single recording
cannot say whether the camera helps on terrain unlike the training
recordings.

### 2.2 Split

Held out by episode (recording). The LeRobot export carries **no terrain
labels** — episodes are numbered, not tagged by surface — so "held-out
terrain" is approximated by holding out whole episodes spread across the
episode index range (the index order follows the recording sessions), never
by splitting inside a recording. Episodes shorter than ~30 s were excluded
(they yield almost no 4 s + 3 s windows).

| Split | Episodes | Frames | Approx. windows |
|---|---|---|---|
| Train | 0, 6, 13, 20, 37, 46 | 32,289 | ~1,070 |
| Valid | 7, 21, 43 | 14,107 | ~470 |
| Test | 8, 11, 49 | 15,187 | ~500 over 3 routes |

Command (CPU, same recipe as the smoke — 12 epochs, seed 42, hand-rolled SGD):

```bash
python gym/motion_transfer.py --tartan ~/fsp-public/tartandrive \
  --fetch-public --public-train 0 6 13 20 37 46 --public-valid 7 21 43 \
  --public-test 8 11 49 --epochs 12 --out ~/fsp-full/tartan-split-001
```

Only the selected shards are downloaded (12 episodes ≈ 5 GB, not the full
13.3 GB). Licence CC-BY-4.0 (commercial use OK); attribution is recorded in
the scorecard's `public_source` field and no dataset data is redistributed
in the repo.

### 2.3 What changed in the code

- `gym/motion_transfer.py:benchmark()` now returns `paired_differences_m`:
  per-pair (camera−odometry, odometry−last-speed, camera−last-speed, and
  pretrained−scratch when a pretrain arm runs) the route-mean difference
  with a **route-level bootstrap 95% CI (primary — routes are the
  independent unit)** and a window-level bootstrap 95% CI (secondary —
  windows within a route are correlated, so it understates uncertainty).
  The old `paired_mean_differences_m` is kept unchanged.
- `gym/native_motion.py:summarise()` — the shared aggregate-motion helper
  described in §1, so native-eval and nav-cost numbers agree by
  construction. Verified against an independent scratch computation on
  incident 0027 (0.73 m, 218 windows, MAE 0.0025 m — identical).

## 3. Proper-split result

Run `tartan-split-001`, 12 epochs, seed 42, CPU. Train 1,066 windows,
valid 465, test **501 windows over 3 held-out episodes** (8, 11, 49).
Scorecard: `tartan-split-001/scorecard.json` (kept out of the repo with the
downloaded shards; the aggregate numbers below are the record).

| Model | 3 s distance MAE, mean over 3 test routes |
|---|---|
| Last-speed (persistence) | **1.507 m** |
| Odometry GRU | **1.499 m** |
| Camera + odometry | **1.500 m** |

Per test route (MAE, m):

| Route (episode) | Last-speed | Odometry GRU | Camera+odometry |
|---|---|---|---|
| 8 | 1.666 | 1.656 | 1.656 |
| 11 | 1.665 | 1.656 | 1.654 |
| 49 | 1.190 | 1.186 | 1.189 |

Paired differences (route-mean, primary interval is the route-level
bootstrap 95% CI over 3 routes):

| Comparison | Route-mean difference | Route 95% CI | Window 95% CI |
|---|---|---|---|
| Camera − odometry GRU | **+0.0006 m** | [−0.0015, +0.0032] | [−0.0026, +0.0022] |
| Odometry GRU − last-speed | −0.0078 m | [−0.0104, −0.0038] | [−0.0168, −0.0002] |
| Camera − last-speed | −0.0072 m | [−0.0107, −0.0006] | [−0.0153, −0.0022] |

Reading:

- **The camera adds nothing.** Camera minus odometry is +0.6 mm with a
  route CI spanning zero, and the sign flips by route (better on 11, worse
  on 49, equal on 8). No evidence to promote the camera model — same
  verdict as the smoke, now on 3 held-out routes and 501 windows instead
  of 1 route and 52.
- The odometry GRU beats last-speed by 8 mm (CI excludes zero), but that
  is 0.5% of a 1.5 m error — statistically detectable, practically
  negligible. The whole 3 s distance task is dominated by persistence:
  the ATV mostly keeps its speed for 3 s.
- Validation curves are flat and identical for both models (1.381 m at
  epoch 0 → 1.372 m at epoch 12), so more epochs on this recipe would not
  change the comparison. **No scale-up to all 55 episodes:** there is no
  signal worth chasing at 13 GB, and a narrower CI around a ~0 mm point
  estimate would not change the decision.

## 4. Can TartanDrive supply real cost inputs for the nav model?

The nav model (`fsp_patrol/navigate.py`) needs, per stretch: pace (s/m),
energy (Wh/m), and stuck hazard (per m). Against the pinned LeRobot slice
(`apairo-robotics/tartandrive_offroad`, rev `336715…`, 10 fps, pose +
front camera + action + traversability mask):

- **Pace (s/m): in principle, not in practice.** The only experiment that
  exists predicts 3 s distance, and it shows the camera contributes
  nothing over persistence. A pace-vs-visual-terrain model would need the
  camera to carry information about the ground ahead — this experiment
  says it does not, at 64×40 px and this recipe. Pace from TartanDrive
  would also be ATV pace on off-road trails, not UBR-rover pace on a
  patrol site; the transfer gap is unmeasured.
- **Energy (Wh/m): no.** The pinned slice carries no power, current or
  battery stream. The raw TartanDrive 2.0 rosbags (~100 GB per folder)
  hold more, but the repo pins the slice, and nothing in FSP reads the
  rosbags. Energy per metre cannot come from this dataset as pinned.
- **Stuck probability: no.** There are no stuck or slip labels in the
  slice, and the ATV was driven aggressively without recorded stuck
  events. The `SLIPS_PER_STUCK = 5` assumption in the nav model has no
  TartanDrive evidence behind it.
- **Traversability mask: the closest thing, but a different experiment.**
  The conversion's per-pixel traversability ground truth is the most
  direct real-driving input to navigation — which ground is actually
  drivable, from images. FSP never reads it. Using it means a new
  experiment (image → traversability, then traversability → cost), not
  the 3 s distance one. It is the one TartanDrive input still worth
  trying for nav, and it is untested.

So: **TartanDrive as used today cannot supply real cost inputs for the
nav model.** The 3 s distance experiment is a dead end for nav costs
(twice now: smoke and proper split). The nav model's costs stay
simulator-assumed until real UBR driving exists.

## 5. Verdict

- **Drop the camera arm of the 3 s distance experiment.** Two splits,
  one route and three routes, both say the camera adds ~0 mm over the
  odometry GRU. Keep last-speed as the reference and the odometry GRU as
  the (negligible) learned comparison; do not spend the 13 GB full-episode
  run or GPU time on this recipe.
- **Incident 0027 gives the nav model one real number (idle ≈ 14 W) and
  nothing else.** It cannot calibrate pace, energy or stuck risk. The
  native split for transfer still needs real driving data.
- **What is still missing before the nav model can use real costs:**
  1. Real UBR driving with pace, energy and slip/stuck recorded per
     stretch — the incident bundle has 0.73 m of driving; a patrol log
     with hours of driving is the input, and it does not exist yet.
  2. A per-rover capability record (manifest 0.2 is a PROPOSAL, not done
     here) so costs are conditioned on the rover that drove them — the
     nav model's features come from the map only, and the same stretch
     costs a Go2 and a Beast differently.
  3. A tested traversability-from-image experiment if TartanDrive is to
     contribute anything to nav at all — the mask is the only unused
     real-driving signal in the pinned slice.
  4. More nav test sites (8 is few; the 1.4 pp advantage's CI is wide)
     before any real-cost variant can claim to hold or grow the
     advantage — and the real-cost variant has to beat the map table on
     held-out sites with a CI, like PR #78 did for the sim-learned one.
