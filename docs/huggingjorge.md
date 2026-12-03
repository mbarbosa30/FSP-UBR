# huggingJorge

A lean hub for physical AI: cards for robots, twins, scenarios, datasets, models and benchmark suites, plus live
training runs, machine load and benchmark evidence. It runs as one Cloudflare Worker at
`https://fsp-ubr.marco-149.workers.dev`:

| Path | What |
| --- | --- |
| `/` | FSP landing page (`web/index.html`) |
| `/sim/` | FSP simulator (`web/sim/`) |
| `/hub/` | huggingJorge: dashboard, explore, runs, benchmarks, compute, connect (`web/hub/`) |
| `/api/*` | the API (`worker/index.js`), backed by Cloudflare D1 |

Until a D1 database is bound and holds at least one run, the API serves **public-safe demo data** and the hub shows a
**Demo data** badge. Demo numbers are made up; nothing in them comes from customer sites.

## Principle: the tests go to the data

Confidential twins, raw images and weights never leave the owner's machines. A runner on those machines trains and
evaluates there and publishes only cards, fingerprints and numbers (curves, results, machine load). Keep site names,
coordinates and file paths out of everything you publish.

## One-time Cloudflare setup (about 15 minutes)

1. **Database.** From a clone of the repo:
   ```sh
   npx wrangler login
   npx wrangler d1 create hugging-jorge
   ```
   Paste the `d1_databases` block it prints into `wrangler.jsonc` (the commented line shows where), with
   `"binding": "DB"` and `"migrations_dir": "migrations"`. Then:
   ```sh
   npx wrangler d1 migrations apply hugging-jorge --remote
   ```
2. **Secrets.** Two random tokens, one for runners (write measurements) and one for admin (queue jobs, seed cards):
   ```sh
   openssl rand -hex 32 | npx wrangler secret put RUNNER_TOKEN
   openssl rand -hex 32 | npx wrangler secret put ADMIN_TOKEN
   ```
   Keep the values in your password manager. They are never committed and never pasted into chats.
3. **Deploys from GitHub.** Cloudflare dashboard → Workers & Pages → `fsp-ubr` → Settings → Builds → Connect
   repository `mbarbosa30/FSP-UBR`, branch `main`, build command empty, deploy command `npx wrangler deploy`.
   Every push to `main` then redeploys. (Or deploy by hand: `npx wrangler deploy`.)
4. **Seed the public cards** (robots, twins, scenarios, suite) once:
   ```sh
   curl -X POST https://fsp-ubr.marco-149.workers.dev/api/admin/seed-catalog -H "authorization: Bearer $ADMIN_TOKEN"
   ```
5. **Optional: restrict access.** Zero Trust → Access → Applications → add a self-hosted app for
   `fsp-ubr.marco-149.workers.dev/hub*` and `/api/*` with an email policy for your team. Signed-in members also see
   items and runs marked `private`. Runners still use their token (add a service-token bypass for `/api/ingest`,
   `/api/jobs*` if you protect `/api/*`).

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

## Evidence

Pass rates show two-sided 95% Clopper–Pearson intervals. A claim ("detection ≥ 95%") passes when the one-sided 95%
lower bound clears the target: zero misses in 59 trials for 95%, in 299 for 99%.
