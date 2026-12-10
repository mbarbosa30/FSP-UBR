# huggingJorge

The gym for physical AI: models, training and data pipelines: cards for robots, twins, scenarios, datasets, models and benchmark suites, plus live
training runs, machine load and benchmark evidence. It runs as one Cloudflare Worker at
`https://fsp-ubr.marco-149.workers.dev`:

| Path | What |
| --- | --- |
| `/` | Physical Intelligence Observatory: perception, autonomy, evidence, pipeline state and DGX telemetry (`web/index.html`) |
| `/story/` | Original FSP mission narrative, preserved from the previous homepage (`web/story/index.html`) |
| `/system/` | The end-to-end loop powered by huggingJorge, why it is different, the robot reference stack, evidence rules and sources (`web/system/`) |
| `/ubr/` | Private proposal page (`web/ubr/`); kept unlinked publicly and fail-closed until Access membership is configured. Anonymous visitors get a minimal gated landing page (still 404, no private content, no sub-page links) instead of a bare 404 |
| `/sim/` | FSP twin (`web/sim/`) |
| `/hub/` | The huggingJorge gym: cards, training runs, benchmarks, machines, Connect (`web/hub/`) |
| `/fsp*`, `/ecosystem*`, `/build*`, `/research*` | 301 to `/` or `/system/` (`web/_redirects`; the old pages are in git history) |
| `/api/*` | the API (`worker/index.js`), backed by Cloudflare D1 |

Until a D1 database is bound and holds at least one run, the API serves **public-safe demo data** and the hub shows a
**Demo data** badge. Demo numbers are made up; nothing in them comes from customer sites.

## Current integration boundary (2026-12-09)\n\nThe DGX runner authenticates to the Worker with `RUNNER_TOKEN` and publishes run metadata, heartbeats, metrics, results, model cards and host telemetry into D1. This is not a raw-file tunnel: rover video, audio, ROS bags and session folders stay on rover/DGX storage. The public observatory reads a compact, public-only projection; it never exposes private FIELD runs. Host GPU telemetry is not a proxy for rover compute or physical performance. Manifest hashes and `CLOSED` / `ARRIVED` markers prove file integrity and transfer completion, not cross-sensor capture-time synchronisation; video timestamps remain arrival-based until camera, ROS, UBR and audio offsets are calibrated.\n\n## Principle: the tests go to the data

Confidential twins, raw images and weights never leave the owner's machines. A runner on those machines trains and
evaluates there and publishes only cards, fingerprints and numbers (curves, results, machine load). Keep site names,
coordinates and file paths out of everything you publish.

## Setup status

- **Deploys:** Cloudflare Workers Builds native Git integration is connected to `mbarbosa30/FSP-UBR`, watching `main` from the repository root and running `npx wrangler deploy`. This is the production deployment path. A separate GitHub Actions deploy workflow is redundant and failed because the repository secret `CLOUDFLARE_API_TOKEN` is not configured; do not keep a second deployment path or duplicate long-lived token. Preview deployments are disabled in the Cloudflare build configuration until a separate preview D1 database and isolated Worker environment exist; do not re-enable previews against production `hugging-jorge`.
- **Database:** D1 `hugging-jorge` is created, migrated and seeded with the public robot, twin, scenario and suite
  cards; it is bound in `wrangler.jsonc`.
- **Secrets (Cloudflare dashboard → Workers & Pages → `fsp-ubr` → Settings → Variables and Secrets):** `RUNNER_TOKEN`
  lets machines post measurements; `ADMIN_TOKEN` (a different value) queues and cancels jobs and seeds the catalogue.
  The runner token never grants admin. Keep both in a password manager; rotate the runner token if it was ever shared.
- **Access:** Cloudflare Access is not enabled on this account. The Worker has no `ACCESS_TEAM` / `ACCESS_AUD` bindings, so do not claim that `/ubr/` is protected by Access membership yet. The private route remains fail-closed for ordinary public requests; configure a Zero Trust organization, Access application and matching Worker variables before relying on member sessions.
- **Object storage:** R2 is not enabled and no R2 bucket is bound. Raw rover sessions and large artifacts remain on rover/DGX storage; D1 stores metadata and compact evidence only. Enable R2 only after agreeing a private artifact-retention design and access policy.
- **Observability:** Worker invocation logs are enabled and persistent; traces are currently disabled. No Queue or Durable Object binding is configured yet.

## Connect a machine (DGX or any GPU box)

```sh
scp -r runner/ user@machine:~/hj/                    # standard library only, no installs
export HJ_URL=https://fsp-ubr.marco-149.workers.dev
export HJ_RUNNER_TOKEN=...                            # from your secret store
python3 ~/hj/hj_agent.py --node dgx-a --no-jobs      # machine load every 5 min
```

Log a training run from any script:

```python
import sys; sys.path.insert(0, "/home/me/hj")
from hj import Hub
hub = Hub()
run = hub.start_run("det-B synth→real", kind="train", model_id="hj/patrol-det-b", dataset_id="fsp/patrol-synth-v1", config=cfg)
for epoch in range(cfg["epochs"]):
    ...
    run.log(epoch, {"train/loss": loss, "val/map50": m, "throughput/img_s": ips})
run.finish(summary={"best_map50": best, "gpu_hours": hours})
hub.publish("model", "hj/patrol-det-b", "Patrol detector B", {"family": "detector", "base": "roboflow/rf-detr-nano", "map50": best})
hub.result("fsp/threat-suite-v0", "fsp/t1-fence-cut", "hj/patrol-det-b", trials=160, passes=149)
```

### Jobs (optional)

`hj_agent.py --jobs jobs.json` also claims queued jobs. Only job types listed in `jobs.json` run, each a fixed command
whose parameters must match an allow-list (`runner/jobs.example.json`). There is no shell access through the hub.
Queue a job with the admin token:

```sh
curl -X POST $HJ_URL/api/jobs -H "authorization: Bearer $ADMIN_TOKEN" -d '{"type":"detector_ab","params":{"synth_share":"0.25","seed":"3"}}'
```

Get the machine owner's approval before running the agent with jobs on shared hardware.

## API

| Method | Path | Auth | What |
| --- | --- | --- | --- |
| GET | `/api/health` | none | status, whether D1 is bound |
| GET | `/api/observatory` | none | compact public homepage payload: counts, selected robot/model cards, active pipeline, primary-node telemetry downsampled to 30-minute buckets with raw peaks and coverage; excludes FIELD/private data and full run/result archives |
| GET | `/api/home` | none | compact story-page counts and latest-run label; does not parse the full run archive |
| GET | `/api/summary` | none | counts, recent runs, jobs, nodes, telemetry, results, items |
| GET | `/api/items?type=` · `/api/items/:type/:id` | none | cards (private ones only for Access members or tokens) |
| GET | `/api/runs` · `/api/runs/:id` | none | runs; one run with its metric series and `step_t` (when each epoch was logged), plus live fields (`live_status`, `last_heartbeat_at`, `heartbeat_age_s`, `live_stage`, `live_iter`, `live_progress`, `live_metrics`, `log_tail`) — a `running` run with no heartbeat for > 300 s reads `stalled`, a finished run never does |
| GET | `/api/runs/:id/telemetry` | none | machine load for one run: samples tagged with it, or from its node inside its time window |
| GET | `/api/evals?run=&sha=&full=1` | none | scored tests (eval.json) per run and test set; compact unless `full=1`; SIM only for the public, FIELD never public |
| GET | `/api/results?suite=` · `/api/telemetry?hours=` · `/api/jobs` | none | evidence, machine load, queue |
| POST | `/api/ingest` | runner | `kind`: `item`, `run_start`, `metrics`, `run_end` (merges the summary; optional `ended`, `parent_id` fills a missing link), `telemetry`, `result`, `blob` (evals go to `evals/<run_id>/<test-set-sha12>.json`) |
| POST | `/api/runs/:id/heartbeat` | runner | live heartbeat: `{run_id?, stage?, iter?, iters_total?, epoch?, progress?, metrics?, log_tail?, ts?}`; log_tail ≤ 2 KB, metrics ≤ 4 KB, body ≤ 64 KB; run must already exist, never changes its status; a FIELD heartbeat flips the run private |
| GET | `/api/runs/:id/live` | none | lightweight live status: `live_status` (running · stalled · finished · failed), `last_heartbeat_at`, `heartbeat_age_s`, `live_stage`, `live_iter`, `live_progress`, `live_metrics`, `log_tail`, `live_series` (last 200 points); never cached; FIELD/private runs 404 for the public |
| POST | `/api/jobs` | admin | queue a job of an allowed type |
| POST | `/api/jobs/next` · `/api/jobs/:id/status` | runner | claim a job; report its status |
| POST | `/api/admin/seed-catalog` | admin | copy the public robot/twin/scenario/suite cards into D1 |

## Card types

| Type | Key fields |
| --- | --- |
| robot | form, size, speeds, slope limit, sensors with mount heights and fields of view, compute, radio |
| twin | renderers, frame, layers, sources and licences, classification, fingerprint, status |
| scenario | `fsp.scenario` schema, placement by network reference, conditions, expected finding, pass criterion |
| dataset | source (synthetic or real), renderer, frames, classes, conditions coverage grid, labels, licence, seeds |
| model | family, base, adapter or quantisation, training data, scores, on-robot latency and power |
| suite | scenarios, metrics, evidence targets, gate rules |

## Provenance: know what you know

Any card may carry `provenance`, a map from a field name to where its value came from: `measured` (sensor, survey, field
trial), `derived` (computed from measured data by a stated method), `mapped` (map or registry), `assumed` (placeholder
until confirmed), `simulated` (from a twin) or `decided` (agreed with the owner). The hub marks each field and counts the
assumptions on every card, so a simulated or assumed value is never read as a measured one.

```json
"provenance": { "radius_m": "assumed", "mount_h_m": "measured", "keep_out": "decided" }
```

## Evidence

Pass rates show two-sided 95% Clopper–Pearson intervals. A claim ("detection ≥ 95%") passes when the one-sided 95%
lower bound clears the target: zero misses in 59 trials for 95%, in 299 for 99%.


## How the hub is organised

The hub follows the path a model takes, not a list of tools:

| Tab | What it holds | Old pages it replaces |
|---|---|---|
| Overview | The pipeline strip (data → train → evaluate → machines → on the robot), the next step, and the latest of everything | Gym |
| Explore | Cards: robots, worlds, scenarios, datasets, models, suites. A model's page brings together its architecture, training curve, scores, replay and lineage | Hub |
| Train | Recipes (architecture + data + budget + tests), the live run, all runs | Runs |
| Evaluate | Five levels of evidence (per frame, distance, unseen site, closed loop, field), leaderboards, replays | Benchmarks, Watch |
| Machines | GPU machines, load, energy per day | Compute |
| Start | One-line commands and the API | Connect |

Old links (`#/runs`, `#/watch`, `#/bench/…`, `#/compute`, `#/docs`) redirect to the new places.

### Recipes

A recipe fixes the architecture, the data, the epochs and the tests, so runs from the same recipe can be compared. Ready today: quick check, proper run, overnight, unseen site, camera profiles (`CAMS=1`, about 2 h, see `docs/gym-cameras.md`) (all RF-DETR). Waiting for real data: real fine-tune. Planned: change detection, thermal anomaly, event writer (compact VLM with LoRA), patrol policy (RL in simulation). The command for a recipe puts the preset on the `bash` side of the pipe: `curl -fsSL …/get/gym.sh | FULL=1 bash`.

### Evaluation design

Every model is scored on held-out data it never trained on, and every number is found ÷ tried with a Clopper–Pearson interval. The five levels: per frame (class × light × weather), distance (against the robot's claimed ranges), unseen site, closed-loop patrol scenarios (T1–T7), field trials. Only field numbers decide deployment.

## Run analytics and comparisons

- **Run page** (`/hub/#/run/<id>`): validation mAP50, mAP75 and mAP 50 to 95 per epoch with the best epoch, training loss and its parts,
  minutes per epoch, learning rate, elapsed time against the `max_minutes` cap with an ETA, the exact recorded host/software profile (GPU, driver, CUDA, cuDNN, PyTorch, RF-DETR, parameter dtype and device), and the machine's GPU busy,
  power, memory, temperature and disk for the run's window. Derived: kWh (GPU board power integrated), GPU hours,
  images per second, best epoch and the drop from best to last epoch. Then the test score: AP50 per class, recall per
  class, per camera profile and per lens height with Clopper-Pearson 95 % intervals, a profile x height heatmap,
  recall per condition (robustness), a calibration diagram and range, each against the parent model scored on the same
  test images, with Newcombe 95 % intervals on the change. Then the architecture, lineage and dataset split counts.
- **Compare** (`/hub/#/compare`): every model scored on the same test images (same `test_set_sha256`), side by side.
- Load samples carry the run id: `hj.py` writes `~/.hj_current_run` when a run starts and `hj_agent.py` tags samples with it.
  Older samples are matched by machine and time window.
- `gym/post_run.py <run folder>` posts a run trained without the token (or what older scripts did not send). No D1
  migration is needed: evals live in the existing `blobs` table.
- Everything on this public hub is SIM. Field or partner models are compared only in the members-only viewer, never here.


## Model Lab and architecture status

The dashboard's `#/lab` page is the architecture and model-selection view. The catalog at `web/hub/architectures.json` distinguishes:
- detector architectures with current training entrypoints (RF-DETR variants),
- comparison-only adapters (for example an externally trained YOLO model),
- deployment runtimes (ONNX Runtime and target-specific TensorRT),
- separately trained FSP components (audio and high-level patrol policy),
- research plans that are not yet runnable recipes (change detection, thermal anomaly and VLM event writing).

Do not select a model from mAP50 alone. Direct plots require the same test-set fingerprint, scorer version and class set. The model card and training run should preserve architecture ID, model size/parameter count, input resolution, seed, effective batch, learning rate, checkpoint lineage and dataset fingerprints. Latency is labelled by measurement host; new evals record synchronized per-image p50/p95, exact hardware/runtime identity, parameter dtype and batch size. A latency frontier is suppressed unless the test/scorer/class/input contract and hardware/backend/dtype/batch identity match. DGX numbers are not robot numbers. The RF-DETR wrapper currently does not expose resolved optimizer/scheduler hyperparameters or effective kernel precision; these remain explicit unknowns in the run record rather than inferred defaults.

Robot onboarding uses `edge/robot-capabilities.example.json` and `python3 -m edge.preflight`. Static compatibility is a candidate status only. READY requires measured on-device latency, memory, kill-switch and disconnect-recovery tests for the exact device and a robot-owner approval.


### D1 query indexes (migration 0004)

The hub's catalogue, run history, telemetry windows and queued-job claim paths have dedicated indexes in `migrations/0004_query_indexes.sql`. This migration is additive and does not change application semantics.

After merging, apply it to the remote database once from an authenticated Cloudflare/Wrangler session:

```bash
npx wrangler d1 migrations apply hugging-jorge --remote
```

The migration is included in the repository and the Worker test harness. A green GitHub CI run validates the SQLite query plans locally; it does not prove that the remote D1 migration has been applied. **Remote state verified 2026-12-09 02:10 UTC:** the D1 ledger contains `0001_init.sql`, `0002_blobs.sql`, `0004_query_indexes.sql` and `0003_live.sql`. The nine live-run columns and all 15 indexes defined by `0004_query_indexes.sql` were verified in the remote schema. Note that the ledger timestamps show `0004` applied before `0003`; both are already recorded and their schema objects exist, so do not reapply or manually reorder them. Check the live ledger and schema before future migrations.


### Public Observatory read model

`GET /api/observatory` is the public read model for the root dashboard. It returns aggregate registry counts, selected public robot/model cards, the latest public pipeline summary, and the primary public telemetry node over a 72-hour window. Telemetry is plotted at one sample per 30-minute bucket; the response preserves raw sample count, exact GPU/temperature peaks and coverage. FIELD-run telemetry and private cards are excluded before aggregation. The full run, results and job archives remain on their dedicated endpoints and are not sent to the landing page.


## Production integration audit (2026-12-09)

- **DGX → Worker → D1:** live run heartbeats and DGX telemetry are arriving through the runner API. The registry currently shows one telemetry node; this is not evidence that field rovers are connected.
- **Field evidence:** no FIELD-labelled run or dataset was present in the D1 registry at audit time. Keep SIM, ASSUMED and FIELD data explicitly separated.
- **Binary artefacts:** the current `blobs` table stores base64 payloads in D1. Enable R2 before moving larger replay frames, audio examples, session media or other binary artefacts out of D1; keep searchable metadata and provenance in D1.
- **Private member access:** the Worker code supports Cloudflare Access JWT validation when `ACCESS_TEAM` and `ACCESS_AUD` are configured. Those bindings were not present in the inspected Worker settings; until configured, private access relies on the separate runner/admin bearer tokens.
- **Observability:** Worker invocation logs are enabled and persisted; traces were disabled at audit time. Add traces deliberately after checking retention and usage implications.


## FSP v2 intelligence foundation

Architecture and implementation boundaries: [docs/fsp-v2-architecture.md](fsp-v2-architecture.md). Versioned contracts are under `contracts/fsp.world-state`, `contracts/fsp.engram` and `contracts/fsp.patrol-evaluation`. Migration `0005_intelligence_foundation.sql` adds compact World, Engram, clock calibration, robot capability and patrol-evaluation records.

Runner-authenticated writes use `POST /api/ingest` with kinds `world_snapshot`, `engram`, `clock_calibration`, `robot_capability` and `patrol_evaluation`. Read APIs are `GET /api/world`, `/api/memory`, `/api/fleet/capabilities` and `/api/assurance`. Clock calibration details are private at `GET /api/clock-calibrations`. Public endpoints expose only explicitly public SIM/REPLAY records; FIELD and QUALIFIED are always private. Every assurance response has `release_eligible: false`: evidence records do not authorize deployment.

The migration is additive. Apply it to remote D1 only after the branch has passed CI and been merged; inspect the remote migration ledger first. Do not apply it from an unreviewed branch or enable robot-side jobs as part of this migration.
