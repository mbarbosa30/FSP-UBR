# FSP v2 — Physical Intelligence Observatory

Status: implementation foundation, additive to the existing FSP × UBR system  
Date: 9 December 2026

## Product boundary

FSP is the site-level intelligence, simulation and evidence layer that can integrate with UBR and other heterogeneous robot stacks. It does not own another vendor's navigation, firmware, motor control or station UI. The robot's local safety controller remains authoritative.

The product is organised around five operational questions:

1. **World** — what is happening, what changed, what is uncertain, and when was it observed?
2. **Fleet** — what can each robot currently perceive, reach and safely do?
3. **Memory** — what has the system learned from prior episodes, verified outcomes and failed hypotheses?
4. **Experiments** — which models and patrol strategies improve mission outcomes under matched conditions?
5. **Assurance** — what evidence exists, what remains unknown, and what is actually qualified?

## Current implementation boundary

The existing repository already provides the Three.js simulator, sensor/radio fault models, scenario and episode contracts, DGX runner, model/evaluation cards, run telemetry, private FIELD handling and a public-safe Cloudflare observatory. This v2 foundation adds typed records and read APIs without replacing those systems.

The production Wrangler configuration keeps invocation logs enabled and enables persisted Workers traces at 10% head sampling. This is intentionally sampled because Cloudflare traces contribute to account-level observability usage; increase the rate only after checking volume and cost.

The production topology remains:

- **Robot / field recorder:** capture, local perception, localisation, safe motion and signed session packaging.
- **DGX:** raw session processing, temporal calibration, labelling, training, simulation, evaluation and memory consolidation.
- **Cloudflare Worker + D1:** identity-aware API, compact metadata, public-safe projections, run registry and evidence summaries.
- **GitHub:** source of truth for contracts, migrations, tests, recipes and deployable code.
- **Cloudflare Workers Builds:** the existing single production path from `mbarbosa30/FSP-UBR:main` using `npx wrangler@4.172.1 deploy`.

No real-time robot control loop is moved to the Worker. Raw rover video, audio, ROS bags, point clouds, model weights and private site coordinates do not belong in public D1.

## Evidence classes and visibility

Evidence class and visibility are independent dimensions.

| Class | Meaning | Public default |
|---|---|---|
| SIM | Generated in a simulator or synthetic pipeline | Only when explicitly marked public |
| REPLAY | Reproducible replay of a known session/scenario | Only when explicitly marked public and safe |
| FIELD | Captured in a real environment | Private, always |
| QUALIFIED | Evidence from an exact, approved hardware/software qualification process | Private, always |

The Worker enforces this policy at ingest: FIELD and QUALIFIED records are private regardless of a caller's requested visibility. Unknown and private records are not included in anonymous read APIs. The public World, Memory, Fleet and Assurance APIs expose only explicitly public SIM/REPLAY records.

A passing patrol evaluation is not a deployment authorization. The current API always reports `release_eligible: false`; release requires a separate, signed, hardware-specific approval process and owner-authorised deployment controls.

## Canonical records introduced

### World snapshot — `fsp.world-state/0.1`

A compact, time-indexed representation of derived scene state. It records an opaque site reference, observed and event time, clock domain, time-alignment status, frame/transform version, confidence, uncertainty, source hash and provenance. It does not accept raw media.

A snapshot with `time_alignment.status=arrival_only` or `unknown` must not be used to claim capture-time multimodal synchronisation. A `calibrated` snapshot must reference a stored calibration record matching its session, clock domain and evidence class.

### Engram — `fsp.engram/0.1`

Typed, versioned memory with six categories:

- episodic: what happened;
- semantic: what is known about the site;
- spatial: where it happens and what is observable;
- procedural: what validated procedure worked;
- causal: hypotheses linking conditions, actions and outcomes;
- capability: what a robot can currently do.

Memories retain status (provisional, verified, disputed, superseded or retracted), evidence class, confidence, provenance and supersession links. A `verified` engram must include `verified_by` and source references; a memory is not promoted to verified merely because a model generated it. Conflicts remain visible; negative knowledge and failed hypotheses are retained.

### Clock calibration

Calibration records are private and keyed by session, stream and clock domain. A record can be called calibrated only when it has a measured offset and non-negative uncertainty. Transfer completion and SHA-256 integrity are not substitutes for capture-time alignment.

### Robot capability profile

Versioned capability snapshots bind the robot identity to a hardware fingerprint and an evidence class. Mobility, sensor, energy, compute and communications properties belong in the structured capability payload. A catalogue specification is not a measured capability; hardware qualification must be tied to the exact device and software profile.

### Patrol intelligence evaluation — `fsp.patrol-evaluation/0.1`

A mission-level evaluation binds suite, scenario, policy, baseline, completed run, scenario fingerprint, evaluator version, hardware profile, metrics, intervals and gate verdict. Comparisons are meaningful only when the scenario/test fingerprint, evaluator and baseline contract match.

The mission benchmark should cover perception, temporal reasoning, spatial understanding, coverage freshness, discovery/verification delay, fleet coordination, energy, adaptation, memory retrieval, reliability and human workload. Report a Pareto frontier and worst-case behaviour rather than hiding trade-offs in one score.

## Cloudflare data model

Migration `0005_intelligence_foundation.sql` adds:

- `world_snapshots`
- `engrams`
- `clock_calibrations`
- `robot_capabilities`
- `patrol_evaluations`

D1 stores compact, queryable metadata and evidence summaries only. Large approved derived artefacts may move to a private R2 bucket after a retention and access policy is agreed. Raw site footage remains on owner infrastructure by default.

## API surface

The DGX-side `runner.hj.Hub` client exposes `publish_world_snapshot`, `publish_engram`, `publish_clock_calibration`, `publish_robot_capability` and `publish_patrol_evaluation`. These are explicit publishing hooks; the existing detector/patrol jobs do not fabricate world states or engrams. Runner-authenticated writes use the existing `POST /api/ingest` endpoint with the new kinds:

- `world_snapshot` with `snapshot`
- `engram` with `engram`
- `clock_calibration` with `calibration`
- `robot_capability` with `profile`
- `patrol_evaluation` with `evaluation`

Read endpoints:

- `GET /api/world?site=&limit=`
- `GET /api/memory?site=&type=&limit=`
- `GET /api/fleet/capabilities`
- `GET /api/assurance?limit=`
- `GET /api/clock-calibrations?session=` (private roles only)

Payloads are bounded and path-scrubbed. Raw media payloads and direct personal-identifier fields are rejected at ingest. Public projections also suppress location/address and filesystem-path fields. Public reads exclude FIELD and QUALIFIED evidence. Clock calibrations are private because they can expose session/stream structure. The existing runner token can publish measurements but cannot open the private `/ubr/` proposal page.

## DGX field-session bridge

The DGX's existing `gym/field_session.py --post` path now emits a compact private FIELD world snapshot after the session has passed CLOSED, ARRIVED and full SHA-256 manifest verification. It publishes only aggregate navigation, tag, clip and stream counts; no raw media, coordinates, site names or local paths leave the DGX. The site code is converted to an opaque stable reference.

The same step records a clock-calibration assessment. Two or more sync-clap markers produce a `candidate` record only; without a fitted offset and measured uncertainty it is never called calibrated. World snapshots therefore remain `time_alignment.status=unknown` until a separate calibration implementation proves alignment. Operator tags remain labels for review, not verified ground truth. Engrams are intentionally not auto-created from one session; consolidation must associate episodes and verify outcomes first.

## Private route-memory replay

The DGX benchmark can now test whether remembered route timings predict later laps. When frozen lap inputs are supplied, the full launcher scores the timings and writes `private/lap-memory-replay.json` before detector training. To replay a completed job's timing report:

```sh
python3 gym/lap_memory.py --timing /path/to/lab-lap-timing.json --out /path/to/lap-memory-replay.json
```

The first lap seeds provisional, private FIELD engrams with archive and interval references. Later laps are scored before their observations enter the ledger. The report compares the calibrated simulator, a single correction learned from all earlier intervals, and segment-specific corrections learned from matching intervals. It records the retrieved engram IDs for each prediction. Confidence is zero because transfer confidence has not been established. This repeated-route experiment exercises memory retrieval and ablation offline. Autonomous patrol, cross-site retrieval, automatic verification and publishing to the hub are subsequent integration and validation work.

## Learning rates and safety

- Fast adaptation: local state, sensor confidence and temporary operational context.
- Medium-term learning: site memory, robot capability estimates and validated playbooks.
- Slow learning: model-weight changes through reproducible training, held-out evaluation and release gates.

No uncontrolled online weight updates are permitted on a live robot. Geofences, speed/force limits, collision constraints, emergency stop, watchdogs, operator authority and verified fallback behaviours remain outside the learned policy.

No facial recognition, biometric identity or persistent personal identity tracking is part of the design. Audio remains disabled unless specifically authorised for the deployment. Consequential incident decisions require human verification.

## Implementation sequence

1. **Truth and contracts (this branch):** additive D1 schema, versioned JSON Schemas, bounded ingest, private-by-default data handling and read APIs.
2. **Observatory UI:** the live-data interface is the observatory at `/` (Intelligence tab: `/#analysis`); extend it with the site digital twin, scene graph, coverage freshness, replay and provenance drill-down. Keep World, Fleet, Memory, Experiments and Assurance distinct, with evidence labels on every record.
3. **Field temporal calibration:** capture-time clock models for camera, ROS, UBR and audio; persist calibration evidence; fail closed when alignment is unknown.
4. **Mission benchmark:** unify scenario and episode contracts; paired policy/baseline comparisons, confidence intervals, worst-case analysis and hardware profiles.
5. **Engram consolidation:** episode association, verification, conflict detection, retention/forgetting and retrieval tests.
6. **Information-seeking patrol:** optimise observations for information gain subject to coverage, energy, reachability and risk constraints.
7. **Qualification:** shadow → supervised trials → bounded autonomy only after exact-device tests and operator approval.

## Operational rollout

This branch is additive and does not change production D1 or deploy the Worker. After CI and review, merge the migration and code, then apply migration 0005 once to remote D1 using the repository's existing Wrangler workflow. Verify the migration ledger and table/index inventory before enabling writers on the DGX. Do not start robot jobs, alter UBR robot systems or enable OTA as part of this software change.
