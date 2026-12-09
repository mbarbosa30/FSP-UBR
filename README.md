# FSP × UBR

FSP (Full Self-Patrolling and Assisted Surveillance) is a patrol-intelligence layer and browser-based 3D digital twin designed to work alongside the UB Robotics (UBR) stack. It adds scenarios, data contracts, training data and closed-loop gates, and replaces nothing UBR already runs.

This is an independent project. It is not affiliated with or endorsed by UB Robotics.

## Current status (9 Dec 2026)

- Full training pipeline is live on the DGX (`curl …/get/gym.sh | FSP_FULL=1 bash`).
- Detector ONNX parity passed on all 304 synthetic test images at 512 and 640 px. At 640 px: ONNX mAP50 0.9187, PyTorch 0.9182, recall 0.9543. At 512 px: ONNX mAP50 0.7781. Prefer 640 px for qualification, subject to target hardware benchmarks.
- Full v8 run `run-5834d180` launched on 9 Dec; completion is not yet verified.
- Field recorder and shadow tooling are available for the Santa Margarida pilot; end-to-end transfer, ingestion and Jetson qualification remain unverified. Shadow inference must not control the rover. See [docs/santa-margarida-pilot.md](docs/santa-margarida-pilot.md).
- Next full-run priorities: [docs/next-full-run.md](docs/next-full-run.md).
- All public hub numbers remain SIM until labelled field data exists.

## What's here

| Folder | Contents |
| --- | --- |
| `simulator/` | The FSP 3D simulator (three.js r170, WebGL2). `src/` holds the modules, `dist/` the built static site, `tests/` the headless Playwright checks. |
| `site/` | The old UBR concept website sources. It is no longer served or linked from the public site, and `web/img/concept.jpg` is gone. |
| `web/` | What Cloudflare serves: the physical intelligence observatory at `/`, the huggingJorge gym at `/hub/`, the twin at `/sim/`, the end-to-end system at `/system/`, and a private proposal at `/ubr/` that only the Worker serves to signed-in members. `/fsp*`, `/ecosystem*`, `/build*` and `/research*` redirect with a 301 (`web/_redirects`). Shared design tokens, site bar and footer live in `web/assets/fsp.css` (story pages) and `web/hub/hub.css` (hub); one grotesk (Archivo), one 1200px column, one gutter, night-first. |
| `gym/` | Train a patrol detector on the DGX in four steps: make data, convert, set up, train (see gym/README.md). |
| `worker/`, `migrations/` | The huggingJorge API (Cloudflare Worker + D1). |
| `runner/` | `hj.py` (log runs, metrics, results, cards) and `hj_agent.py` (machine load, approved jobs) for GPU machines. |
| `docs/` | The integration spec summary (`integration-spec.md`), the research report (`research-report.md`), the Santa Margarida pilot handover (`santa-margarida-pilot.md`), next-run priorities (`next-full-run.md`) and the notes behind it (`research-notes/`). |
| `fieldkit/` | Read-only field recorder and shadow tools for UBR rovers. |
| `edge/` | Edge inference, shadow, OTA, recording and signing skeleton. |

Live site: see the Cloudflare section below. The earlier claude.ai artifacts (landing page, simulator, integration spec) are drafts and are not linked here; they should be private.

## FSP v2 — Physical Intelligence Observatory

The v2 architecture introduces the World, Fleet, Memory, Experiments and Assurance model. The live-data interface is served at `/intelligence/`. The additive implementation foundation is documented in [docs/fsp-v2-architecture.md](docs/fsp-v2-architecture.md), with versioned contracts under `contracts/`, a private-by-default D1 migration (`0005_intelligence_foundation.sql`) and runner-authenticated APIs for world snapshots, engrams, clock calibration, robot capabilities and patrol evaluations. These APIs store compact metadata only; raw sensor media stays on owner infrastructure. A passing evaluation is never deployment authorization.

## Simulator

Five site twins (port, substation, forest edge, airbase, training lab) with UGV, UAV and humanoid patrols, plus:

- seeded domain randomisation (time of day, weather, clutter, wildlife, planted changes, sensor faults)
- a ground-truth export: RGB, depth, semantic and instance masks, 2D/amodal/3D boxes, before/after change masks, KITTI-style LiDAR with labels, and a `load_fsp.py` loader
- sensor models: LiDAR material physics, IMU, wheel odometry, GNSS with multipath, jamming and spoofing
- a 2.45 GHz radio link budget with SINR tiers, relay and an on-board queue
- an optional ROS 2 bridge for lab tests, on the simulator side only: poses, LaserScan, IMU, odometry, NavSatFix, `/tf`, `/diagnostics`, events and `cmd_vel`. A JSON alert adapter for a robot or station to post alerts is planned, not built
- versioned data contracts (`fsp.event/0.1`, `fsp.scenario/0.2`, `fsp.episode/0.1` and the sensor records)

### Build and run

```sh
cd simulator
npm install          # only needed for the tests (three, three-mesh-bvh)
sh build.sh          # concatenates src/ into dist/main.js
python3 -m http.server -d dist 8766
```

Open http://localhost:8766. three.js, three-mesh-bvh and the fonts are vendored in `dist/vendor` and `dist/fonts`, so nothing loads from a CDN. After rebuilding, copy `dist/` over `web/sim/` with `cp -r` (keep `vendor/` and `fonts/`).

### Deploy to Cloudflare

The site runs as one Worker, `fsp-ubr` (https://fsp-ubr.marco-149.workers.dev). First-time setup (D1, secrets, deploys from GitHub) is in [docs/huggingjorge.md](docs/huggingjorge.md).


From the repo root, `npx wrangler deploy` serves `web/`: the physical intelligence observatory at `/` and the twin at `/sim/`. Do not upload `web/` as plain static files (for example to Cloudflare Drop): `/ubr/` is private only because the Worker gates it. After rebuilding the simulator, refresh the copy with `rm -rf web/sim && cp -r simulator/dist web/sim`.

### Connect a ROS 2 system

```sh
ros2 launch rosbridge_server rosbridge_websocket_launch.xml
```

Then connect from the simulator's Stack tab (default `ws://localhost:9090`). A rosbridge on another machine needs `wss://`; keep it behind authentication, because anyone who reaches it can drive the robot.

## huggingJorge

A lean hub for physical AI at `/hub/`: cards for robots, twins, scenarios, datasets, models and suites; live training runs; machine load; benchmark evidence with confidence intervals. Machines publish numbers only; confidential twins and data stay on their own hardware. See [docs/huggingjorge.md](docs/huggingjorge.md).

## Concept website

`site/dist/index.html` is self-contained apart from its fonts, images and HDR files. Rebuild with the `build5.sh` logic: `index5.html` with `widgets5.js` and `site5.js` inlined. The concept site's former UBR imagery was removed. The observatory uses the two rover photographs supplied for this redesign under `web/img/ubr-*.webp`. They illustrate the hardware. Field measurements are reported separately.

## Status

Research findings and open questions for UBR are in `docs/research-report.md` and the integration spec. Facts about UBR in this repo should be confirmed with UBR before any public use.

Pilot handover and next full-run priorities: [docs/santa-margarida-pilot.md](docs/santa-margarida-pilot.md) and [docs/next-full-run.md](docs/next-full-run.md).


## Reliability and deployment boundaries

The detector benchmark is synthetic until a frozen, labelled FIELD test set exists. Dataset splits are scene-disjoint across camera variants; FIELD label QA blocks scoring on failure. The hub inherits privacy from referenced datasets and hides telemetry linked to private runs.

The edge sidecar remains a laptop-tested skeleton, not a Jetson deployment. OTA is intentionally disabled from the CLI until a trusted live docked-and-idle interlock and a verified activation service exist. Do not install or start anything on a UBR robot without explicit coordination and approval.


## Current engineering controls (December 2026)

- The next full training recipe is v8: RF-DETR inference-aligned ONNX preprocessing, credential restoration and CUDA preflight, plus strict scene/provenance audit before training and a fail-closed ONNX parity gate before shadow-package creation.
- COCO merges preserve manifests, camera/condition and distance sidecars and propagate FIELD/confidentiality.
- The huggingJorge Model Lab is at [`/hub/#/lab`](https://fsp-ubr.marco-149.workers.dev/hub/#/lab); it distinguishes trainable architectures, comparison adapters, runtimes and planned research.
- Robot onboarding begins with [the compatibility contract](docs/robot-compatibility.md) and `edge/preflight.py`. A preflight candidate is not a hardware-certified robot.
