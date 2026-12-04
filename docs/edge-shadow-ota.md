# Edge: shadow mode, key clips, upload and OTA

Status: design plus a laptop-tested skeleton (`edge/`). Nothing here has run on a Jetson or on a robot, and nothing in it has been deployed. Date: 4 December 2026.

Scope is protection and safety of the patrol: finding out how our detector behaves next to the robot's own, and collecting the frames that teach us something. It is a shadow: it never controls the robot, never raises an alert on the robot's alert path, and makes no safety-critical claim. Every threshold below is a placeholder until it is measured on real frames.

**Contents:** [what we know](#1-what-we-know-about-the-robot) · [architecture](#2-architecture) · [ADR-1 shadow sidecar](#adr-1-shadow-sidecar-that-cannot-act) · [ADR-2 sources](#adr-2-frame-and-reference-sources) · [ADR-3 recorder](#adr-3-event-recorder-ring-buffer-and-mcap) · [ADR-4 triggers](#adr-4-triggers) · [ADR-5 integrity](#adr-5-hashes-signatures-and-the-hash-chain) · [ADR-6 store](#adr-6-encrypted-local-store-and-30-day-retention) · [ADR-7 upload](#adr-7-upload-policy) · [ADR-8 OTA](#adr-8-ota-layered-on-their-deploy) · [ADR-9 engines](#adr-9-tensorrt-engines-per-jetpack) · [ADR-10 later](#adr-10-later-full-os-updates-and-containers) · [failure modes](#failure-modes) · [open questions](#open-questions) · [running on a Jetson](#running-it-on-a-jetson-shadow-only) · [tests](#what-is-tested-and-what-is-not)

## 1. What we know about the robot

Read-only from UBR's `robot-brain` repo at commit `62072ea` (their private repo; paths below are inside it, `docs/` unless stated). Nothing was copied from it beyond the facts in this table. Anything not in this table is an open question, not a guess.

| Fact | Where |
| --- | --- |
| UGV-001 runs the rover application against a ROS 2 **Jazzy** vehicle gateway. | `README.md:48`, `docs/protocol/rover1-ros2.md:5`, `docs/room-search-design.md:11` |
| Platforms: rover0 (Jetson Orin Nano), Rover1 (UBR-001, Jetson Orin Nano, D455 and a lidar), X500 UAV (Pixhawk, ESP32 bridge). | `README.md:157-159` |
| Jetson modules are Orin Nano 8 GB, Ubuntu 24.04, Python 3.12. UGV-001-1 is a developer kit; UGV-001-2 and -3 are Seeed reComputer J3011 units flashed with Jetson Linux **39.2.0**; the supported baseline elsewhere is L4T **39.2.1**. So units on the same hardware run different L4T versions. | `docs/host-provisioning.md:24-26,61,77`, `docs/jetson-setup.md:17` |
| TensorRT plans are tied to the platform; another JetPack/GPU may need rebuilt engines. Their v5 plan was built on one unit (Orin SM87, L4T R39.2) with TensorRT 10.16.1.11. | `docs/rover-deployment.md:147`, `docs/detector-rfdetr-v5.md:42-48` |
| The camera is opened once by the link process (V4L2 through OpenCV) and served as MJPEG: `/stream` has boxes burned in for people; `/clean` is the same picture without boxes and is what machine readers use. Port 8090, plain `http` on the units that lack a Tailscale certificate. | `shared/rover/brain/camera/preview.py:8-9,14-21`, `docs/ugv-001-2.md:96-100`, `shared/rover/scripts/label_stream.py:12-14` |
| Their YOLO detector's boxes are published to an overlay sidecar that the MJPEG server merges into `/stream`. It is "a viewing aid, not a perception channel". No detections topic is documented. | `shared/rover/scripts/label_stream.py:6-9,19-22`, `shared/rover/brain/perception/detector.py:7-10` |
| The brain's RF-DETR v5 plan runs in-process; the 8 GB board is tight (the YOLO choice was driven by a memory budget of about 200 MB; one unit's whisper server held about 610 MB). | `docs/detector-rfdetr-v5.md:50`, `shared/rover/brain/perception/detector.py:7`, `docs/rover-deployment.md:228` |
| Colour frames the brain sees lag the V4L2 capture time by about 0.4 s, so MJPEG consumers see stale frames. | `docs/ugv-depth-ranging.md:74` |
| A patrol round is a PATH order with `stops`; a stop with `scan: true` is a 360 degree look as four quarter turns, then an optional dwell. | `docs/patrol-orders.md:12,25,39` |
| Alerts are notifications to the operator console and the event log (an `AlertHub` fan-out), separate from motion. The firmware's own halt is the safety mechanism. | `shared/rover/brain/alerts.py:1-17`, `shared/rover/brain/operator_alerts.py:59` |
| An incident recorder already exists (merged, not deployed): a separate read-only user unit that keeps a 10 minute ring of ROS 2 topics (`/odom`, `/imu`, `/joint_states`, `/vehicle/state`), system load and logs, and saves on e-stop, crash, comms loss or manual request. It holds no camera frames; the camera black box (30 GB, H.264) is added to a saved incident. Limits: 200 MB ring, 2,048 MB of incidents, 3,072 MB free-disk floor. | `docs/incident-recorder.md:5,7,15-16,29,55-58,64`, `shared/rover/brain/av/blackbox.py:23-26` |
| Their deploy: an operator SSHes from a controller, `deploy.py --stage` verifies source and artifact bytes (sha256 manifests), installs hash-locked dependencies into `~/ubr-rover/releases/<release-id>` and writes a `stage-receipt.json`; `service.py install/start/check` follow; `rollback` restores the previous release while stopped and never starts it. A different release refuses to install while a sensor overlay exists. | `docs/rover-deployment.md:82-83,114-123,230`, `docs/ugv-001-2.md:174-199` |
| Rules for touching a robot: deploy only on the user's explicit go, pinned host identity first, treat any robot command or service restart as a write; never put private keys or live config in Git. | `AGENTS.md:5,10` |
| The robot's own Ed25519 identity key is enrolled in their GCS and is theirs. | `README.md:97`, `docs/rover-deployment.md:218` |
| LTE telemetry through an ESP32 bridge carries battery, basic health and parked state; it is documented and accepted for the UAV, and is not a clip channel. | `docs/lte-telemetry.md:6,30` |
| Our own spec says raw data stays on the robot and nothing leaves the site, with 30 days retention at most in Portugal. | `docs/integration-spec.md:33-35` (this repo) |

## 2. Architecture

```mermaid
flowchart LR
  subgraph robot["Robot (Jetson Orin Nano 8 GB), UBR stack untouched"]
    CAM["camera /clean MJPEG :8090"]:::ubr
    BRAIN["UBR brain + their detector"]:::ubr
    ROS["ROS 2 Jazzy topics (odom, state)"]:::ubr
    CAM --> BRAIN
  end
  subgraph edge["FSP edge: own user unit, nice 19, GPU duty budget, kill switch file"]
    SRC["source: MJPEG / video / rosbridge"] --> SH["shadow loop"]
    DET["our detector (ONNX now, TensorRT later)"] --> SH
    REF["reference: their output (file, 2nd model or topic)"] --> SH
    SH --> LOG["side-by-side JSONL log"]
    SH --> TRG["triggers (pure functions)"]
    SH --> RING["ring buffer 10 s"]
    TRG --> REC["recorder: MCAP pre 10 s / post 5 s"]
    RING --> REC
    REC --> SIG["sha256 + ed25519 + hash chain"]
    SIG --> STORE["encrypted store, 30 day retention"]
    STORE --> UP["uploader: policy, budget, priority, resumable"]
    OTA["ota: verify, A/B slots, health, rollback"]
  end
  CAM -. "read only (GET)" .-> SRC
  ROS -. "subscribe only" .-> SRC
  BRAIN -. "detections: file, 2nd model or topic (open question)" .-> REF
  UP -- "LTE: event record only; LoRa: heartbeat + health alerts only" --> CLOUD["private storage (never the public Worker)"]
  UP -- "dock Wi-Fi or operator approval: clip" --> CLOUD
  classDef ubr fill:#eee,stroke:#999,color:#333
```

Arrows into the edge box are reads. There is no arrow from the edge box to the control, command or alert side, and no code path for one (ADR-1).

One event, end to end:

```mermaid
sequenceDiagram
  participant S as shadow loop
  participant T as triggers
  participant R as recorder
  participant X as sign + chain
  participant K as store
  participant U as uploader
  S->>R: every frame into the ring (JPEG bytes as received)
  S->>S: detector + reference on a budgeted subset of frames
  S->>T: frame record (own, ref, brightness, context)
  T-->>S: [priority_class, disagreement], cooldowns applied
  S->>R: trigger at t
  Note over R: snapshot of the last 10 s, keep collecting until t + 5 s (at most 30 s after the first trigger)
  R->>R: write MCAP (images, camera_info, odom, both detections, trigger)
  R->>X: sha256 of clip, event.json, ed25519 signature, chain entry
  X->>K: encrypt clip, delete plaintext
  K->>U: enqueue event record (small) and clip (large)
  U->>U: send by link policy, budget and priority
```

## ADR-1: Shadow sidecar that cannot act

**Status:** proposed. **Context.** We want our detector's output next to the robot's on real frames (roadmap M2: detector at the scan stops, log only), without the robot's behaviour depending on us. UBR already runs a read-only recorder as a separate unit that "can be stopped at any time" (`docs/incident-recorder.md:5`), which is the shape to copy.

**Decision.**

1. A separate process (a user unit like theirs), not a thread or plugin inside the brain.
2. **No publisher exists.** The package has no ROS client library. The rosbridge client class has `subscribe` and `unsubscribe` only; the MJPEG client does a GET. The sidecar writes only files under its own state folder (log, clips, status). A test fails if any module contains a publish, advertise or service-call path (`test_no_module_contains_a_publish_or_advertise_path`) and another records every operation sent to a fake rosbridge.
3. **It never raises an alert on the robot's path.** "Alert" in the uploader means an edge health alert (sidecar stopped, OTA rolled back, clip waiting for approval). A detection is a log row and maybe a clip, never an operator alert. Turning a shadow detection into an alert is a separate decision after the shadow period, made by UBR's operators with the numbers.
4. **Low priority, bounded resources.** `nice 19`; a detector frame rate cap (`max_fps`); a duty budget (`gpu_duty`: the detector may use that share of wall time, enforced by skipping frames, never by queueing); a one-thread ONNX session; a GPU memory cap on the CUDA provider. `nice` does not arbitrate the GPU, so the real controls are the duty budget and the memory cap, and the acceptance test is measuring the brain's own latency with and without us (see [running on a Jetson](#running-it-on-a-jetson-shadow-only)).
5. **Kill switch.** A file (`KILL`): checked before every frame, so it stops within one frame; SIGTERM and SIGINT stop it too. An open event is flushed first. Starting it again is deleting the file and starting the unit.
6. **It says what it is.** `status.json` is rewritten every few seconds with `role: shadow`, `publishes: 0`, fps, p95 latency, restart count, ring size and event counts. The OTA health check reads it.
7. **Both detectors' outputs are logged** side by side, one JSON line per detector frame: our detections, the reference's, brightness features and context. Boxes are normalised xyxy so logs do not depend on input size.

8. **Scan stops.** A patrol stop with `scan: true` is a 360 degree look round, then a dwell (`docs/patrol-orders.md:25,39`), and is where a log-only detector run is most useful. The sidecar has no live signal that a stop is in progress (their brain logs `path_stop`, which we cannot read), so today detector frames are spread evenly in time under `max_fps`. Denser frames at stops need that signal: open question 14.

**Consequences.** If the sidecar misbehaves, the worst case is that it uses CPU, GPU and memory that the brain needs. The brain's behaviour is otherwise independent of us. Because the GPU is shared and we cannot prove a bound from the outside, the first runs are on a bench unit with the robot immobilised, and a latency regression in the brain is a stop condition.

## ADR-2: Frame and reference sources

**Decision.** A frame source is one of: a synthetic scene (tests), a video file (read through ffmpeg, frames kept as their original JPEG), an MJPEG URL, or a rosbridge websocket (a `CompressedImage` topic). Odometry, `camera_info` and events come from a separate read-only rosbridge subscription so the clips can carry them.

- On a UBR rover the MJPEG source reads `/clean`, never `/stream`: `/stream` has boxes burned in and a detector reading it would detect their drawings (`shared/rover/scripts/label_stream.py:12-14`, `preview.py:14-21`). The link process owns the camera device and nothing else should open it (`shared/rover/scripts/search_live.py:10-12`), so the stream is the way in. It is stale by about 0.4 s and has no capture timestamp, so clip timestamps are our receive times. That is fine for side-by-side logging and not fine for precise timing; if timing matters we need a stamped feed (open question).
- The FSP simulator's ROS 2 bridge publishes pose, scan, IMU, odometry, fix, tf and diagnostics (`docs/integration-spec.md`), and **no images yet**. Until it does, demos use a video file or the synthetic scene, with the bridge optionally supplying odometry and weather context.
- **Reference detections** come from one of: a JSONL file (their detector's output logged next to the same video), a second ONNX model (their detector exported, or our previous release), a topic carrying JSON (if UBR has one; none is documented), or a stub for the demo. Which of these UBR can give us is open question 3.

**Consequences.** Everything runs without ROS. The one thing the simulator cannot give us yet is frames, and the one thing the robot cannot give us (as far as the docs show) is a timestamped detections topic.

## ADR-3: Event recorder, ring buffer and MCAP

**Decision.** Every frame goes into a time-based ring (last 10 s plus a margin, capped at 64 MB) as the original JPEG bytes, with our detections, the reference's and any odometry. A trigger opens an event: copy the last `pre_s = 10` s, keep collecting until `post_s = 5` s after the last trigger, at most `max_event_s = 30` s after the first. Then write one MCAP file and a sidecar manifest.

- MCAP channels (JSON messages, Foxglove opens them directly): `/camera/compressed` (`foxglove.CompressedImage`), `/camera_info`, `/odom` (as received), `/detections/own`, `/detections/ref`, `/event` (the triggers). Only frames that were recorded are in the clip; JPEGs are never re-encoded.
- Time is the frames' own timestamps, so replaying a video yields the same clips as a live run.
- Guards: at most 30 events per hour (an operator flag is never limited); per-trigger cooldowns (ADR-4); refusing to write an unsigned event when signing is required.
- **Why not reuse their recorder.** Theirs records telemetry and logs, not frames, and is built around e-stop, crash and comms loss (`docs/incident-recorder.md:29,31-40`). Ours records frames and both detectors' outputs on perception triggers. They are complementary. The clean way to join them is to attach our clip to their incident bundle when both fire; that needs their bundle format and is open question 8.
- Disk: their ring and incident budgets (`docs/incident-recorder.md:55-58`) and the 30 GB black box share the disk. Our store has its own quota (2 GB default) and deletes oldest first when full, writing the deletion to the chain. Actual free space per unit is open question 5.

## ADR-4: Triggers

Pure functions over one frame record and a config block (`edge/triggers.py`), so each case is a one-line test. Priority 0 is the most urgent and orders the upload queue.

| Trigger | Fires when | Priority | Cooldown |
| --- | --- | --- | --- |
| `operator_flag` | a file `FLAG` appears (its text becomes the event note; reading consumes it) | 0 | none |
| `priority_class` | `person_lying` or `anomaly` at score >= 0.3 (or any box with a lying posture) | 1 | 20 s |
| `disagreement` | our detections and the reference's differ under a class-aware IoU >= 0.5 match: one sees something the other does not, or the labels differ | 2 | 30 s |
| `near_threshold` | a score within 0.05 of the deployed threshold for its class (person 0.45 per `docs/detector-rfdetr-v5.md:6`) | 3 | 60 s |
| `rare_class` | `fence_damage`, `animal` or `robot` | 3 | 60 s |
| `ood` | image statistics (brightness, contrast, colour) beyond 3 sigma of a training reference. A cheap baseline; replace it with an embedding distance when we have one | 3 | 120 s |
| `night_rain` | dark frame or rain in the event context, with at least one detection | 4 | 120 s |
| `random_sample` | a deterministic hash of the frame number falls under 1%, so the clip set is not only the interesting frames | 5 | none |

Notes. The 1% sample is a hash, not a random number generator, so it is reproducible and testable. The number of detections needed, the margins and the OOD reference are placeholders. `person_lying` is a class in their deployed detector profile (`deploy/rover/profile.yaml:146`, and `docs/detector-rfdetr-v5.md:62` evaluates it). Our own seven classes have no such class today, so until a model of ours emits it (or the reference does) the trigger only fires on `anomaly`. The 1% sample exists so the recorded set can be used to estimate recall on quiet frames, not only precision on interesting ones.

## ADR-5: Hashes, signatures and the hash chain

**Decision.** Every event is hashed (sha256 of the clip, listed in `event.json`), signed (ed25519 over the exact bytes of `event.json`, written next to it as `event.json.sig`, schema `fsp.signature/0.1`) and appended to a hash chain (`chain.jsonl`, each entry carries the hash of the one before). Retention deletions, quota deletions and OTA switches, commits and rollbacks go in the same chain.

- **Same formats as the gym** (`gym/sign.py`, `gym/provenance.py`, landed on main): same signature file, same hex-seed key file, same chain entry and canonical JSON. A test verifies each side's output with the other, and `python gym/sign.py chain-verify edge-state/chain.jsonl` verifies a robot's chain. `edge/sign.py` is a small copy rather than an import because the edge package ships to a robot on its own; unify them into one package when the gym and edge release together.
- **Key.** The FSP edge key lives under `~/.fsp-edge` (0600), is provisioned per robot, and is never the robot's own identity key (`README.md:97`: that one is enrolled in their GCS and is theirs). Nothing here reads, copies or creates it. `--gen-keys` exists for demos only and puts the keys in the demo folder.
- **What this proves, and what it does not.** A valid signature says the holder of that key signed those exact bytes. Trust in the key is a separate step (pin the key id on the receiving side). The chain shows that an entry was edited, removed or reordered; it cannot show that the whole file was deleted, so ship the head off the device with each heartbeat. A private key on the same disk as the data protects against edits by someone without the key, not against someone who has the box. Hardware-backed keys (a TPM or secure element) are better and are open question 9.
- Signing is required by default: the sidecar refuses to start without a key, and the recorder refuses to write an unsigned event.

## ADR-6: Encrypted local store and 30 day retention

**Decision.** Clips are encrypted at rest with AES-256-GCM in 1 MiB chunks. Each chunk has its own nonce and its index and a last-chunk flag in the authenticated data, so truncation, reordering and bit flips all fail to open. Plaintext exists only in the recorder's scratch folder (tmpfs on a robot) and is deleted once encrypted. The manifest and signature stay plain (they hold hashes, trigger names and times, not imagery).

- **Retention:** every manifest carries `retention_until = created + 30 days`; a sweep deletes expired events and writes each deletion to the chain. 30 days is the ceiling in our spec (`docs/integration-spec.md:33-35`), and 72 hours is what that spec recommends; the value is a config key and the right number is open question 10.
- **Quota:** oldest events go first when the store passes its size cap, also logged.
- **Honest limit:** this protects the data if the storage leaves the robot (a pulled SSD, an RMA). If the key is a file on the same disk, whoever holds the disk holds the key. Keep it on separate media or use full-disk encryption with a sealed key.

## ADR-7: Upload policy

**Decision.** A persistent queue (SQLite) with a policy per link, enforced in code and tested:

| Link | Heartbeat | Edge health alert | Event record (ids, hashes, trigger names, scores, signature; at most 4 KB) | Clip |
| --- | --- | --- | --- | --- |
| LoRa | yes, at most 200 bytes | yes, at most 200 bytes | never | never |
| LTE | yes | yes | yes | **never**, even if approved |
| Wi-Fi (not the dock) | yes | yes | yes | only if an operator approved that event |
| Dock Wi-Fi | yes | yes | yes | yes, no approval needed |
| Offline | nothing | nothing | nothing | nothing |

```mermaid
flowchart TD
  Q["next queue item, most urgent first"] --> L{"current link"}
  L -->|offline| N["skip"]
  L -->|lora| LO{"heartbeat or health alert, <= 200 B?"}
  L -->|lte| LT{"clip?"}
  L -->|wifi| WF{"clip?"}
  L -->|wifi_dock| B1{"daily budget left?"}
  LO -->|yes| B1
  LO -->|no| N
  LT -->|yes| N
  LT -->|no| B1
  WF -->|"yes, not approved"| N
  WF -->|"yes, approved, or not a clip"| B1
  B1 -->|no| N
  B1 -->|yes| S["send in chunks, resume from the stored offset, verify sha256 on the target, then mark done"]
```

- **Priority queue:** heartbeat, then health alerts, then events by trigger priority (operator flag first), then arrival order.
- **Budget:** a byte budget per link per UTC day (placeholders: LTE 20 MB, LoRa 50 KB, Wi-Fi unlimited). Operator-flag items may use a small reserve beyond it. The real LTE number is open question 6.
- **Resumable:** the target reports how many bytes it holds; the uploader skips those and sends the rest. The target verifies the sha256 on commit and discards a corrupt partial. The receiver can verify signature and hashes by itself (`sign.verify_event`).
- **Private storage only.** `assert_private_target` refuses `*.workers.dev`, `*.pages.dev`, GitHub Pages and similar hosts, and no target other than a local folder is implemented. The public Worker never receives clips, logs or event records. The folder target stands in for a private bucket or an on-site NAS.
- **Tension with our own spec.** The integration spec says raw data stays on the robot and nothing leaves the site (`docs/integration-spec.md:35`). Clips leaving the robot, even to private storage the operator controls and only with approval or at the dock, is a change to that statement and probably needs UBR's and the site owner's agreement and a data-protection view (CNPD is named in our spec). Until that is decided the shipped default is `default_link: offline`, so nothing is sent.

## ADR-8: OTA layered on their deploy

**Context.** Their deploy is an SSH push from a controller: verified source and artifact bytes, hash-locked environments, a receipt, `service.py install/start/check`, and a stop-then-`rollback` path (`docs/rover-deployment.md:114-123,230`, `docs/ugv-001-2.md:174-199`). It is a release of their whole runtime, run by their operators on an explicit go (`AGENTS.md:5`). We do not replace it and we do not touch their release directory, services or units.

**Decision.** The FSP edge payload (our engine, our config, a manifest and an SBOM) is updated under its own root (`<root>/slots/A`, `slots/B`, `current` symlink, `state.json`), by a signed bundle.

```mermaid
stateDiagram-v2
  [*] --> Idle
  Idle --> Verified: verify bundle
  Verified --> Refused: bad signature, bad hash, wrong ring, not newer, known-bad version, no engine for this unit, unsafe path
  Verified --> Gated: not docked and idle
  Gated --> Verified: retry later
  Verified --> Staged: docked and idle, extract into the inactive slot and re-hash
  Staged --> Switched: pending recorded, then atomic symlink rename
  Switched --> Healthy: activate hook, health check passes (fps, latency, crashes)
  Switched --> RolledBack: health check fails or hook raises
  Switched --> RolledBack: power cut or crash, recover() at next start
  Healthy --> Idle: commit, previous slot kept for rollback
  RolledBack --> Idle: switch back, restart old slot, version marked bad
  Refused --> Idle
```

1. **Signed bundle:** a tar holding `manifest.json`, its ed25519 signature and the payload. The manifest lists every file with sha256 and size, the rings it is enabled for, the engines with the platform each was built for, and requires an `sbom.json`.
2. **Verify on the device**, before anything is written: signature against **pinned** release keys (none pinned means every bundle is refused); every file re-hashed against the signed manifest; no absolute paths, `..` or links in the tar; the version is numerically newer than the installed one (no downgrade unless allowed); the version has not failed a health check here before; the ring allows this unit; an engine exists for this unit's TensorRT version and GPU (ADR-9).
3. **Install only docked and idle.** A gate hook decides. The shipped default refuses unless a marker file says so (`DOCKED_IDLE`), because the real signal (their dock state and no active order) is not something we have established how to read (open question 11). It never installs mid-patrol.
4. **A/B slots, atomic switch.** Extract into the inactive slot, re-hash on disk, then build a new `current` symlink beside the old one and `rename` it over (atomic on POSIX, so a power cut leaves the old or the new, never neither). The pending state is written before the switch so a crash is recoverable.
5. **Health check and automatic rollback.** After the activate hook (restart the sidecar from the new slot) the health hook decides. The default reads the new sidecar's `status.json` after a settle period and requires: written after the switch (so a dead sidecar fails), fps >= 0.5, p95 latency <= 400 ms, no restarts. Failure or any exception switches back, restarts the old slot, marks the version bad and records everything in the chain. If there is no previous release (a first install), `current` is removed and the sidecar stays off. `recover()` runs at start and rolls back any switch that never reached healthy.
6. **Staged rollout** with three rings: `shadow` (one robot, shadow only), `canary` (a few), `fleet`. The ring list is inside the signed manifest; promotion is a new release signed with a wider list over the same payload hashes. A unit configured as `canary` refuses a bundle that is only enabled for `shadow`.

```mermaid
flowchart LR
  A["release signed: rings = shadow"] --> B["one robot in shadow, docked, observed"]
  B -->|"health + log review OK"| C["re-sign: rings = shadow, canary"]
  C --> D["canary robots"]
  D -->|"OK over an agreed period"| E["re-sign: rings = shadow, canary, fleet"]
  E --> F["fleet"]
  B -->|"rollback or bad numbers"| X["stop, version marked bad, fix forward with a newer version"]
  D -->|"rollback or bad numbers"| X
```

**Consequences.** Their rollback is manual and needs the services stopped; ours is automatic and per slot, which is safe here because we only own an observer. If we ever ship anything that acts on the robot, this design is not sufficient and needs their release process. Their `deploy.py` refuses to proceed on dirty trees and demands the user's go; our installs on a robot still need Marco's and their go, even though they are small.

## ADR-9: TensorRT engines per JetPack

A TensorRT plan only loads on the GPU architecture and TensorRT version it was built for (`docs/detector-rfdetr-v5.md:48`, `docs/rover-deployment.md:147`). The fleet is mixed (L4T 39.2.0 and 39.2.1 on the same Orin Nano 8 GB). The bundle therefore carries an ONNX export (portable, the source of truth) plus one plan per platform (`engines: [{file, tensorrt, gpu_arch, l4t}]`). On install the device picks the entry whose TensorRT version and GPU architecture match its own facts (from the provisioning record, `/etc/nv_tegra_release` and the installed TensorRT) and records the choice in `selected_engine.json`; plans for other platforms are not extracted. No match is a refusal, not a fallback: a plan that cannot be shown to fit is not installed. Building plans is outside this package (it needs the device or an identical one, as UBR does for v5); the ONNX path runs on the Jetson's CPU or CUDA provider meanwhile, slower and with a different memory profile than a plan.

## ADR-10: Later: full-OS updates and containers

Not built, not needed for the first shadow period. For when the base OS needs updating from outside:

- **NVIDIA Jetson image-based OTA** (A/B rootfs through NVIDIA's OTA tooling): the vendor path, works with the bootloader's A/B redundancy. UBR notes early-boot automatic rollback is not provided on their kernel setup (`docs/jetson-setup.md:19-20`) and the J3011 units use Seeed's own flash package (`docs/host-provisioning.md:35-37`), so this needs a reviewed recipe per board type.
- **Mender** or **RAUC**: generic A/B update clients with signed artifacts and rollback. Either could carry both the OS and our payload, replacing this package's slot logic with a maintained one. Both need a bootloader integration on the Jetson that nobody has validated here.
- **Containers:** if we ship the sidecar as an image, sign it with **cosign** and verify the signature and digest on the device before running; pin by digest, never by tag. The GPU runtime on JetPack adds its own compatibility constraints.
Choosing among these is an architecture decision with UBR, since it touches the base image they provision.

## Failure modes

| What goes wrong | What happens |
| --- | --- |
| Sidecar crashes or hangs | Nothing on the robot depends on it. systemd restarts it (restart count shows in `status.json`); the health check and the heartbeat show it. |
| Sidecar uses too much GPU or memory | Duty budget and memory cap limit it; the kill switch stops it; brain latency regression is a stop condition in the rollout. |
| Disk fills | Store quota deletes the oldest clips; the recorder's scratch is tmpfs; a full disk degrades to no new clips, not to a crash. |
| Link drops mid-upload | Resumes from the stored offset; the target discards a partial whose hash is wrong. |
| Power cut during an OTA | `pending` is on disk before the switch; `recover()` rolls back at the next start. |
| Tampered clip, manifest, bundle or chain | Hash, signature or chain verification fails and says which. |
| Key lost | Past signatures still verify against the old public key; rotate and re-pin. A lost store key makes stored clips unreadable by design. |
| Camera frames are stale or unstamped | Timestamps are receive times; documented limit, good enough for logging, not for sub-second timing. |
| Bad trigger thresholds | Too many clips are capped (30 per hour, cooldowns, budget); too few is caught by the 1% sample. |

## Open questions

Nothing here is guessed in the code or the docs; each item is an input we need. Where robot-brain answers part of it, that is said.

| # | Question | What we found | Needed from |
| --- | --- | --- | --- |
| 1 | ROS version per platform | Jazzy on UGV-001 (`README.md:48`). Nothing stated for the UAV or the older rover. | UBR |
| 2 | Jetson model and JetPack/L4T **per unit** | Orin Nano 8 GB everywhere stated; L4T 39.2.0 on the Seeed units, 39.2.1 as the baseline, one plan built on R39.2 (see section 1). No full per-unit list, and the UAV Jetson is not described. | UBR (a facts file per unit: L4T, TensorRT, GPU arch) |
| 3 | Detections source for the reference | No detections topic is documented. Their boxes go to an overlay sidecar for the MJPEG viewer; the brain's detector runs in-process. | UBR: a log of their detections per frame, a topic, or a model export |
| 4 | Camera access and `camera_info` | MJPEG on 8090 is documented; no ROS camera topic or `camera_info` is. The new unit's ZED 2i delivers a side-by-side frame and its left eye is 672x376 (`docs/ugv-001-2.md:112`). Also: no capture timestamps on MJPEG. | UBR: intrinsics per camera, ideally a stamped feed |
| 5 | On-board storage | Recorder budgets and the 30 GB black box are documented; free space per unit is not. 128 GB NVMe on the J3011 units (`docs/host-provisioning.md:61`). | UBR |
| 6 | LTE data cap and whether UGVs have LTE | LTE telemetry is documented for the UAV only (`docs/lte-telemetry.md:6`). Cap not stated. | UBR |
| 7 | LoRa on real robots | Not found in robot-brain. Our research notes describe a radio fallback that works in simulation. The LoRa row of the policy is a design intent, not a checked capability. | UBR |
| 8 | How our clips relate to their incident bundles | Their recorder saves on e-stop, crash and comms loss and bundles video minutes. | UBR: attach ours to their bundle, or keep separate |
| 9 | Key custody on the robot | Their identity key is theirs; ours is a file. TPM or secure element availability unknown. | UBR + Marco |
| 10 | **Clip export approval and storage location** | Not decided. Our spec says nothing leaves the site; retention ceiling 30 days, 72 h recommended. | Marco, UBR, site owner; data-protection view |
| 11 | How to tell "docked and idle" | They have docking code and a dry-run (`docs/ugv-dock-dry-run.md`); no status field we can read is established. | UBR |
| 12 | Resource budget on the 8 GB board | Their own numbers show it is tight. We need a number for our RAM and GPU share and a rule for who yields. | UBR |
| 13 | Who may install, and when | `AGENTS.md:5`: explicit go, pinned identity first. | Marco and UBR |
| 14 | A live "scan stop in progress" signal | The brain logs `path_stop` and the stop's `scan` flag (`docs/patrol-orders.md:25,39`); nothing live that we can subscribe to is documented. | UBR |

## Running it on a Jetson, shadow only

We have no Jetson access and nothing in this repo touches one. This is what would be needed, in order, coordinated with Marco and UBR, on a bench unit first.

1. **Agreement:** answers to open questions 2, 3, 4, 10, 12 and 13, in writing. A go from UBR for the specific unit.
2. **Platform facts:** the unit's L4T, TensorRT and GPU architecture in a facts file; an ONNX export of our detector, and a TensorRT plan built for that exact platform (on the unit or an identical one) if we want it.
3. **Runtime:** Python 3.12 (already on the units) with the packages in `edge/requirements.txt`; `onnxruntime` for aarch64 with the CUDA provider if the GPU is used (NVIDIA's Jetson build, not the PyPI wheel). ffmpeg is not needed for a live stream.
4. **Keys:** an FSP edge signing key and a store key provisioned onto the unit (not generated by the sidecar), the release public key pinned in config. Nothing from UBR's key material is used.
5. **Config:** `source.kind: mjpeg` with `https://<unit>:8090/clean` or the plain `http` form the unit serves; `label: FIELD`; a conservative `max_fps` (start at 1), `gpu_duty` 0.15, `gpu_mem_limit_mb` set, `reference` set to whatever UBR can give; `uploader.default_link: offline`.
6. **Process:** a user unit with `Nice=19`, `Restart=on-failure`, a memory limit, writing under its own folder; the kill-switch file path documented to the operators. No change to any UBR unit.
7. **Bench acceptance (robot stationary, wheels off the ground or docked):** run for an hour; record the brain's own frame latency and the incident recorder's resource numbers with and without the sidecar; require no regression beyond an agreed margin; test the kill switch, a kill of the process, and a power cycle; check `status.json` and a clip end to end including `verify_event`.
8. **Only then** a supervised patrol with the sidecar in shadow. Uploading and OTA stay off until open questions 6, 10 and 11 are answered and the OTA is exercised on the bench.

## What is tested and what is not

Tested on a laptop (`python -m pytest edge/tests`): every trigger rule and cooldown; ring buffer pre and post roll to the frame; MCAP written and read back with the expected channels; signature, manifest, clip and chain tamper detection, and compatibility with `gym/sign.py` and `gym/provenance.py`; encrypted store round trips, tamper, truncation, wrong key, retention and quota; upload policy for every kind and link, no clip over LTE or LoRa end to end, budget, priority, resumable transfer and corrupt-partial rejection, refusal of public hosts; OTA verification (signature, hashes, traversal, links, ring, version, engine), A/B install, rollback on failed health and on exceptions, interrupted-switch recovery, the docked-and-idle gate, staged rings; the shadow loop end to end, the kill switch, the duty budget, the status file; the MJPEG client against a local server; the rosbridge client against fakes (and, once by hand, a local websocket server that confirmed only `subscribe` is sent).

**Not tested:** anything on a Jetson; a real rosbridge or the FSP simulator (it publishes no images yet); a real UBR stream; TensorRT; any real model's accuracy (the stub finds coloured boxes and measures nothing about a model); a real ONNX export from the gym (a tiny hand-built graph checks the decoder layout shared with `gym/compare.py`); GPU contention with the brain; LTE or LoRa hardware; the approval path (there is a function and a CLI, no operator UI); thresholds on real frames.

## Code map

| Part | File |
| --- | --- |
| Config, defaults, strict keys | `edge/config.py`, `edge/config.example.yaml` |
| Shadow loop, status, kill switch | `edge/shadow.py` |
| Sources, rosbridge (subscribe only) | `edge/sources.py`, `edge/synth.py` |
| Detectors and references | `edge/detectors.py` |
| Triggers (pure) | `edge/triggers.py` |
| Ring buffer and MCAP recorder | `edge/recorder.py` |
| ed25519, hash chain, event verify | `edge/sign.py` |
| Encrypted store, retention | `edge/store.py` |
| Upload queue, policy, targets | `edge/uploader.py` |
| OTA bundles, slots, health, rollback | `edge/ota.py` |
| Tests | `edge/tests/` |
| Demo | `edge/demo_sim.sh` |
