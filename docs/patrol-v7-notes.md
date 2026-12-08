# Patrol v7 notes — what to change, what to measure, what to sweep

Written after the v6 patrol run (run-97f98328) and the metric fixes in
`fsp_patrol/scenarios.py` / `fsp_patrol/patrol_gates.py` (branch
`codex/fsp-patrol-metrics-fix`). All numbers below are from the sim (SIM, assumed
parameters) unless marked FIELD. Nothing here changes the detector or the training
hyper-parameters — those are decisions for the v7 run, listed as such.

## What v6 actually showed (read straight, not through the fixed metrics)

- Training detect 0.19–0.39, stale_share 0.60–0.76, stopped at iter 99/300.
- The stop was the early-stopping rule working as designed, not a crash: the clone
  was never beaten by MIN_GAIN (0.005) on validation, so the first legal stop
  (MIN_ITERS 100, PATIENCE 4 validations x VAL_EVERY 25) fired at iter 99.
  The question for v7 is why nothing beat the clone, not why it stopped.
- Learned vs rule paired difference 0.0, so the rule shipped — correct under the
  ships rule (a clear gain needs mean > 0 and the 95% interval above -0.01).
- Two metric bugs made v6 look worse than it was and hid signal:
  - `suite/low_battery` was the median longest key-spot gap in **seconds**
    (9088, 7722) posted next to 0–1 detection shares. It is now the pass share
    (0–1); the gap in seconds lives in `median_gap_s` / `gap_s`.
  - `fail/*` was 1.0 for almost every stress case because *any* missed intruder
    counted as failure, and with ~6 intruders per 6 h shift at detect < 0.5 a miss
    is near-certain. `failed()` now means catastrophic only (stranded, stuck,
    false confirmation, or zero detections despite intruders arriving). Side
    effect that matters for training: the old definition filled the replay buffer
    to its cap (120) and left fresh episodes ~2% of curriculum draws
    (3·120 / (3·120 + 6)); the fixed definition should restore mostly-fresh draws
    with genuinely bad episodes replayed. Watch `replay_buffer` in the v7 history:
    if it sits at the cap again, the failure definition is still too broad.

## v7 patrol config — what to change

- **Iters / early stopping.** Keep `--iters 300` but do not trust a 99-iteration
  stop as "no gain": with the fixed `failed()` the curriculum mix changes, so the
  clone-vs-PPO comparison changes too. Before raising MIN_ITERS or PATIENCE, run
  one v7 with the current values and read *why* nothing gained: log the validation
  detect of the clone vs each PPO validation (already in history.json as
  `val_detect_rate`), and check whether the KL anchor (BC_BETA 0.5 -> 0.1) or the
  entropy bonus is pinning the policy to the clone. If PPO still never beats the
  clone by 0.005 after ~150 iterations, that is evidence the residual prior leaves
  nothing to learn on these sites — change the *task* (see sweeps), not the
  patience.
- **Replay buffer.** Leave the cap at 120 and the weight at 3.0 for v7; the
  `failed()` fix is the change. Revisit only if `replay_buffer` still saturates
  (see above) — then the knob is the *definition* of failure per family
  (e.g. distraction should arguably fail on a missed key intruder), not the cap.
- **Validation frequency / patience.** Keep VAL_EVERY 25 / PATIENCE 4 for v7.
  Validating more often (every 10) would stop a no-gain run sooner but adds
  ~2.5x validation cost per run; the saving only matters if runs are
  compute-bound, and v6's problem was not the stopping point.
- **BC episodes.** Keep `--bc-eps 40` for the first v7. The clone *is* the shipped
  policy whenever PPO gains nothing, so BC quality is the floor: check the clone's
  own validation detect before PPO starts (printed as "validation of the clone").
  If the clone itself is far below the rule on validation sites, BC — not PPO —
  is broken (e.g. the residual smoothing, or the teacher). Do not raise BC eps to
  compensate without that check.
- **Budget.** A v7 run that stops at ~100 iterations costs roughly a third of a
  300-iteration run; budget for *two* v7 runs (one baseline repeat, one change)
  rather than one long run. The expensive parts are the final eval, zoo and
  suite — keep them, they are the only numbers that decide shipping.

## What to measure in tomorrow's Santa Margarida pilot (2026-12-09, shadow mode)

Shadow mode decides nothing; the pilot's job is to replace assumed numbers with
measured ones. Log, per rover and per shift (FIELD):

- **Real detection range.** Distance at first detection vs distance at closest
  approach, by light (day/dusk/night) and by sensor. The sim assumes camera
  30 m at p 0.85 day / 0.45 night and a flat per-look chance; the field numbers
  decide whether `camera_px` (pixels-on-target falloff) is needed before v7
  training, or the flat model survives.
- **Battery drain.** Wh per km by surface, idle W, and Wh per hour parked as a
  listening sentinel. The sim assumes 133 Wh usable to 20%, 15 W standing,
  17–41 W above standing by surface. If the real drain is higher, the
  low_battery family is *easier* than reality (its 30% start is generous).
- **Stale times.** Longest time any fence segment / key spot goes unwatched,
  and the median revisit gap — the real counterparts of `key_gap_max_s` and the
  suite's `median_gap_s`. Compare with the sim's thousands-of-seconds gaps: if
  the real rover revisits faster (shorter loop, faster driving), the sim's
  stale_share 0.60–0.76 is pessimistic; if slower, the 15-min key-spot bar is
  unachievable and needs re-barring, not re-training.
- **Whether the 1.0 fail cases are even possible.** In the sim, sensor_fault
  (camera blind + 2.5x battery drain on a teammate) and comms_loss (2 h, up to
  100% packet loss) fail nearly every episode — mostly because a miss is
  counted, which is now fixed, but also because the stresses are severe. In the
  field, note: did any camera actually go blind, any battery drain 2.5x, any
  comms loss over minutes? If a stress never occurs in a real shift, its family
  is a robustness drill, not a pass/fail gate for shipping.
- **False alarms per hour, per sensor.** The sim assumes camera 0.30/h, mics
  1.00/h, radar 0.50/h, lidar 0.20/h. Count real unconfirmed alerts per hour —
  this is the cheapest field number to collect and it feeds straight into
  `fa_cost` and the operator-load story.

## Sweep vs single run

- **Single run first:** v7 with the metric fixes and nothing else changed
  (same iters/eps/BC, same teacher `loop`, same kit). This is the baseline that
  tells us whether the `failed()` fix changed training at all. Do not stack
  config changes onto it.
- **Sweep (only after that baseline):** the two things v6 cannot distinguish.
  1. **Teacher / prior:** `TEACHER=loop` vs `TEACHER=target` (the old rule).
     The loop finds far more intruders on held-out sites, so the residual policy
     may have nothing to add to it — if v7 still gains nothing, try cloning the
     weaker `target` teacher and see whether PPO can beat *that*.
  2. **Detection probability:** the sim's camera p (0.85/0.45) is assumed and
     drives everything downstream (detect 0.19–0.39 is downstream of it).
     Sweep camera p_day/p_night at the pilot-measured values vs the assumed
     ones. If detect barely moves, the bottleneck is patrol geometry (stale
     fence, loop coverage), not the sensor — and the fix is routing, not sensing.
- **Not a sweep:** replay cap/weight, VAL_EVERY, PATIENCE, MIN_GAIN. Those are
  one-at-a-time changes with a reason written down, or they stay. Changing them
  together with the teacher makes the result unreadable.

## Deliberately not fixed here (v7 or later)

- **Training detect 0.19–0.39 / stale_share 0.60–0.76.** Performance, not a
  metric bug. The pilot numbers above decide whether it is a sensor problem, a
  routing problem, or a sim-pessimism problem.
- **Learned vs rule 0.0.** The ships rule handled it correctly (rule shipped).
  The fix is a better learner or a weaker teacher (see sweep), not a looser
  ships bar.
- **Replay cap 120 / weight 3.0.** Left untouched; re-evaluate after the
  `failed()` fix changes the fill rate.
- **Anything robot-side** (OTA gate, preflight signing, capability contract,
  OTA interlock, shell hooks). Still open blockers before any autonomous patrol;
  unrelated to these metric fixes and not touched.
