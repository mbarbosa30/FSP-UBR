# Site and robot learning · v19 development study

The product question is whether the same inspection service can be set up on a new fleet with less engineering and review time. This study measures simulated service and mobility under fixed budgets. It is **not** an acceptance test, physical autonomy demonstration or release. Its `review` metric means timely delivery of a linked notification. It does not mean that a person opened a usable image, understood it, or resolved a case.

## Reproduce

Use a clean Linux or macOS checkout with Python, NumPy, SciPy and CPU PyTorch. Use separate output directories **outside the source tree**. No hub, owner configuration, recordings, keys, training downloads or GPU are required. The trainer rejects incompatible ambient patrol flags and has no acceptance or publication path.

```sh
export CUDA_VISIBLE_DEVICES="" OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 PYTHONDONTWRITEBYTECODE=1
work="$(mktemp -d)"
python -B fsp_patrol/shift_eval.py --workers 8 --minutes 60 --sites 100 \
  --arms scheduler hand silent always_page idle invalid_fix --out "$work/controls"
python -B fsp_patrol/train_shift.py --workers 6 --iters 3 --eps 6 --minutes 15 \
  --sites 4 --seeds 0,1 --crossed --out "$work/pilot"
python -B fsp_patrol/verify_shift.py "$work/pilot"
python -B fsp_patrol/train_shift.py --workers 10 --iters 120 --eps 12 --every 40 \
  --minutes 60 --sites 100 --fleet 3 --seeds 0,1,2 --crossed --out "$work/study"
python -B fsp_patrol/verify_shift.py "$work/study"
```

The legacy `gym/fsp_full.sh` pipeline does not run the v19 experiment. Its detector, export and legacy patrol stages have different artifacts and meanings. Do not reuse legacy policies with this trainer.

Inspect `progress.json` for the local stage and seed; it updates at stage boundaries, not as a machine heartbeat. Each `seed-N/history.json` includes policy losses, gradient norm, teacher loss, entropy, action counts, timings and scheduled validation points. To restart an **interrupted** run, repeat its command with `--resume`. Two rotating, atomically replaced model/optimizer snapshots and a digest-bound cursor protect against partial writes. Training RNGs are keyed by update and episode; worker count may change. Changed code or recipe requires a fresh directory. A resumed study recomputes the controls and crossed checks. Never treat snapshots as selected weights.

`verify_shift.py` checks the file set, source and row hashes, seed set, updates, checkpoint ranking, matched worlds, confidence intervals, gate decisions and public report without unpickling weights. Its unsigned receipt detects inconsistent local files, not malicious replacement. A completed job with zero qualifying candidates is a valid negative result. `site-v19-report.json` is a small aggregate for `web/sim/`; never copy the study directory into a web root. A static report is not a live registry entry.

## What changes compared with v18

- **Two policies.** A site actor and value model see only delivered sensor summaries, opportunity cost, workload, memory, light and body features. A second shared network scores feasible route candidates from the robot's graph state and body description. The action mask and battery reserve remain deterministic. Requested work can override the local route, subject to the simulator's feasibility check. No actuator commands are implemented. Neither model is the legacy movement policy.
- **Learning.** CPU workers roll out frozen NumPy weights. A parent PyTorch process performs one on-policy update per batch, with time-discounted ticket returns, a critic for each model, entropy, gradient clipping and a decaying imitation loss. The teacher is not an input. Site training balances routine, sensor and visual decisions by observed type. The motion signal includes changes in fleet coverage, stale time, energy and stranding plus subsequent service rewards. This is approximate credit assignment, not causal proof about an individual rover.
- **Work and memory.** Fixed assets are set before sampling required cases. A timer reviews outstanding inspection requests in silence. Only a completed exposure can earn the routine inspection credit, once per asset per five-minute window. A frame is not a clearance. Expiring `SiteMemory` entries summarize delivered signals and exposure history within a shift. The no-memory comparison zeros those features at evaluation; it is not a separately retrained model. Snapshots are local SIM records, not registry engrams. Nothing here establishes cross-shift memory transfer.
- **World.** Development seeds 2400–2499 use matched terrain, nodes, chargers, key spots, demand and weather across radio modes. Independent clocks vary event onset and overlap. Each consecutive pair has one light and one dark shift. Faults, weather, roughness, varying ground, background observations and temporary route closures are simulated. Robot positions commit on arrival. Changing actions still changes when sensors are sampled. Comparisons are matched on exogenous conditions, not identical sensor streams.
- **Communications.** Simulated packet size, losses, delivery delays and shared per-minute byte budgets apply. Visual receipts retry until expiry. A receipt is a small message, not a transferred image. Retry state is in-process; durable reconnect, clock calibration and measured per-device throughput remain separate work.
- **Vision and sound.** Both valid and nuisance visual observations can cause a page. Their confidence distributions and the operating costs are ASSUMED. In this lane perception remains stochastic; do not call these detector results. The [paired vehicle fixture](inspection-replay.md) exercises frozen audio and vision with independent availability times. It is a separate offline adapter check. The standard seven-class detector cannot classify drones. The [ear-only replay](audio-site-replay.md) remains independent.

## Evidence and gates

Each evaluation covers six shifts per development site, with one empty shift and five active families containing six required cases in total. Misses stay in the denominator. The primary service share counts evidence within 30 seconds and a linked page delivered after that evidence by 60 seconds, both from the case onset. The overlap metric counts both cases with timely evidence. Activity includes unmatched pages per empty/active site-hour, acknowledgement count, unfinished requests, simulated attention time, energy, staleness, bytes, sensor-decision opportunities, motion refusals, stranded robots and routine exposure. An anonymous decision in a case window does not imply correct attribution.

ASSUMED screening criteria: 100 complete sites, at least 60 minutes per shift, at least 50% timely deliveries overall, 25% in every active family and in each lighting condition, at least 90% quiet empty shifts, one-sided 95% Poisson upper limits ≤0.1 false pages per hour separately for empty and active shifts, no stranded robots and no undelivered page backlog. The count bound assumes independent arrivals; review clustering before using it for capacity planning. Short pilots cannot qualify.

A qualifying candidate is selected by timely delivery, overlap, visual share, then lower attention and energy. Comparisons use the **last iterate** of every seed including failed seeds, paired against the scheduler, hand rule, site-only with fixed loop, motion-only with scheduler and memory ablation. Whole-site bootstrap intervals measure site variation, not seed variation. The default study performs 4,320 training shifts, 7,200 validation shifts, 1,200 control shifts and 5,400 crossed shifts. Repeated evaluations reuse development sites. The 18,120 total episodes are not independent sites.

## Hardware, calibration and transfer

`shift_eval.py --profile reference|ubr_proxy|beast --motion loop|mixed|coverage --fleet 1…6` runs a single combination. For a compact hardware comparison use `--arms scheduler --sites 12 --minutes 60` and separate outputs for all nine profile/strategy pairs. A small comparison is descriptive only. The reference includes an assumed four-mic array. The UBR proxy follows public camera and battery aggregates; no installed array is presumed. The compact robot uses its own energy and sensor assumptions. The field clip’s 0.22 m/s moving median is an aggregate, not an all-surface speed limit. Consult `site_platform.describe` for the evidence boundary. Each simulated fleet uses one profile. The walking platform is deliberately absent from training and model selection.

Before making a portability claim: freeze the candidate; evaluate a separately reserved site and body, including both together; adapt copies on chronological, permissioned inputs; score later untouched shifts. Measure commissioning labor, operator minutes, verified closure, unresolved cases, and hours until the service level holds. Unreached competence is unknown, not zero. Keep raw media, owner configs and private maps on owner infrastructure. Require per-device calibration, sustained shadow evidence, owner review and signed provenance before any release consideration.

## Development result · 11 Dec 2026

`development-v2` completed on the DGX CPU, with 10 workers and the crossed recipe above. All 39 files verified against the local unsigned receipt. The aggregate SHA-256 is `eaa174564d3200c8e8ea70c19f2b8207d12048dd2ecb53b59c5706bf97b200f4`. An earlier attempt stopped on inconsistent floating-point summation between NumPy and JSON; its weights were not carried forward. The completed recipe also balances observed request types in training.

**No seed qualified.** In order of training seed 0, 1, 2, the joint policies obtained timely visual evidence for 20, 17 and 13 of 600 cases and sent zero pages. Disabling memory did not change those outcomes. Keeping the same learned motion and substituting the scheduler delivered 17, 15 and 9 timely notifications. That comparison isolates the notification failure in this SIM; it does not establish that the scheduler is suitable for a real site. The scheduler with loop movement delivered 5/600 and the hand rule 9/600. None of these clears the gate.

The joint policies left about 40–41% of coverage stale versus 22% with scheduler plus loop. Only 8.8–9.7% of required cases had any sensor-driven decision in their first 30 seconds, including anonymous decisions potentially unrelated to that case. A routine timer tick does not count. This is a feasibility warning in addition to the learned abstention problem. Check service capacity and separate the value of a late review from the cost of a mistaken one before spending more training time. Do not use the sealed panel to tune those choices.

The separate 12-site, three-profile, three-strategy screen completed 648 shifts with no stranded robots. Its fleet energy use ranged from about 31 to 164 Wh per simulated hour; the lowest-energy configuration had about 62% stale coverage. This is not a hardware recommendation. The frozen SELDNet and historical parity-passing RF-DETR 512 export were also exercised on the same five-second generated vehicle fixture. At experimental thresholds 0.5 and 0.3 neither reported a vehicle in the 50 paired samples. The fixture is symbolic and this is only an adapter and timing check. Neither checkpoint was installed or used as a sensor in the policy study.
