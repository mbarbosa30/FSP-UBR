# huggingJorge

The gym for physical AI: models, training and data pipelines: cards for robots, twins, scenarios, datasets, models and benchmark suites, plus live
training runs, machine load and benchmark evidence. It runs as one Cloudflare Worker at
`https://fsp-ubr.marco-149.workers.dev`:

| Path | What |
| --- | --- |
| `/` | The FSP story: three proofs, the training loop, the gym (`web/index.html`) |
| `/build/` | How FSP fits a robot stack: layers, robot and camera profiles, plug-in points (`web/build/`) |
| `/research/` | Where physical AI is going, new measures, rules, sources (`web/research/`) |
| `/ubr/` | Private proposal page. Served by the Worker only to signed-in members (Cloudflare Access) and never linked publicly (`web/ubr/`) |
| `/sim/` | FSP twin (`web/sim/`) |
| `/hub/` | The huggingJorge gym: cards, training runs, benchmarks, machines, Connect (`web/hub/`) |
| `/fsp*`, `/ecosystem*` | 301 to `/` and `/build/` (`web/_redirects`) |
| `/api/*` | the API (`worker/index.js`), backed by Cloudflare D1 |

Until a D1 database is bound and holds at least one run, the API serves **public-safe demo data** and the hub shows a
**Demo data** badge. Demo numbers are made up; nothing in them comes from customer sites.

## Principle: the tests go to the data

Confidential twins, raw images and weights never leave the owner's machines. A runner on those machines trains and
evaluates there and publishes only cards, fingerprints and numbers (curves, results, machine load). Keep site names,
coordinates and file paths out of everything you publish.

## Setup status

- **Deploys:** the `fsp-ubr` Worker deploys automatically from GitHub on every push to `main`.
- **Database:** D1 `hugging-jorge` is created, migrated and seeded with the public robot, twin, scenario and suite
  cards; it is bound in `wrangler.jsonc`.
- **Secrets (Cloudflare dashboard → Workers & Pages → `fsp-ubr` → Settings → Variables and Secrets):** `RUNNER_TOKEN`
  lets machines post measurements; `ADMIN_TOKEN` (a different value) queues and cancels jobs and seeds the catalogue.
  The runner token never grants admin. Keep both in a password manager; rotate the runner token if it was ever shared.
- **Optional:** Cloudflare Access on `/hub*` for your team (Zero Trust → Access → Applications).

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
| GET | `/api/summary` | none | counts, recent runs, jobs, nodes, telemetry, results, items |
| GET | `/api/items?type=` · `/api/items/:type/:id` | none | cards (private ones only for Access members or tokens) |
| GET | `/api/runs` · `/api/runs/:id` | none | runs; one run with its metric series |
| GET | `/api/results?suite=` · `/api/telemetry?hours=` · `/api/jobs` | none | evidence, machine load, queue |
| POST | `/api/ingest` | runner | `kind`: `item`, `run_start`, `metrics`, `run_end`, `telemetry`, `result` |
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
