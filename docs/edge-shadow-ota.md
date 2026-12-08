# Edge: shadow mode, key clips, upload and OTA

Status: design plus a laptop-tested skeleton (`edge/`). Nothing here has run on a Jetson or on a robot, and nothing in it has been deployed. Date: 4 December 2026 (revised the same day to put Francisco's answers in a Known table, not in Open questions).

Scope is protection and safety of the patrol: finding out how our detector behaves next to the robot's own, and collecting the frames that teach us something. It is a shadow: it never controls the robot, never raises an alert on the robot's alert path, and makes no safety-critical claim. Every threshold below is a placeholder until it is measured on real frames.

**Contents:** [what we know](#1-what-we-know-about-the-robot) ([known, with source and date](#known-source-date)) · [architecture](#2-architecture) · [ADR-1 shadow sidecar](#adr-1-shadow-sidecar-that-cannot-act) · [ADR-2 sources](#adr-2-frame-and-reference-sources) · [ADR-3 recorder](#adr-3-event-recorder-ring-buffer-and-mcap) · [ADR-4 triggers](#adr-4-triggers) · [ADR-5 integrity](#adr-5-hashes-signatures-and-the-hash-chain) · [ADR-6 store](#adr-6-encrypted-local-store-and-30-day-retention) · [ADR-7 upload](#adr-7-upload-policy) · [ADR-8 OTA](#adr-8-ota-layered-on-their-deploy) · [ADR-9 engines](#adr-9-tensorrt-engines-per-jetpack) · [ADR-10 later](#adr-10-later-full-os-updates-and-containers) · [failure modes](#failure-modes) · [open questions](#open-questions) · [running on a Jetson](#running-it-on-a-jetson-shadow-only) · [tests](#what-is-tested-and-what-is-not)

## 1. What we know about the robot

Facts come from two places. Answers Francisco gave Marco in chat on 4 December 2026 are cited as "Francisco, 4 Dec 2026 chat" (or "Marco Barbosa, 4 Dec 2026 chat" for Marco's reply). Everything else is read-only from UBR's `robot-brain` repo at commit `62072ea` (their private repo; paths below are inside it unless stated). Nothing was copied from it beyond the facts in these tables. Camera and mount height are a selectable config profile, not a constant: they are not final (Francisco, 4 Dec 2026 chat).

### Known (source, date)

| Fact | Source, date |
| --- | --- |
| The ZED is model **2i**. The lens sits **19 cm** from the ground. | Francisco, 4 Dec 2026 chat |
| UGV-001-3's geometry file still has `camera_height_m: 0.15` and `camera_pitch_deg: -0.3`. Its own evidence says those values "are UGV-001-1's D455 values, not measured here", and "no camera or body measurement on UGV-001-3". Use 19 cm; do not use the copied 0.15 m for the ZED unit. Pitch stays unknown. | `deploy/rover/hardware/ubr-ugv-001-3-geometry.json:10,67,71`; `docs/ugv-001-2.md:320-321` (height and pitch "are UGV-001-1's"); Francisco, 4 Dec 2026 chat |
| Jetson is an **Orin Nano**. JetPack is **7.2** (first "a versão mais recente", then "JetPack 7.2"). See the L4T note below; do not treat that as the same number. | Francisco, 4 Dec 2026 chat |
| Marco has read access to `ubr-ugv-001-1` and `ubr-ugv-001-3` over Tailscale, and may go in to confirm what he needs. **Nothing may be installed or run** on either without coordinating: they were running tests on both that day. | Francisco, 4 Dec 2026 chat |
| Radar on the RADAR connector: **XM125**. robot-brain has a `radar_range` field on the ROS 2 adapter and does not name the unit. | Francisco, 4 Dec 2026 chat; `docs/protocol/rover1-ros2.md:286` |
| Alerts go over **their own link**, with the details in robot-brain: newline JSON on TCP port **8781** to the GCS host (documented address `100.98.93.84:8781`, reached over Tailscale). `AlertHub` fans notifications out to gcslink, then the operator console; the firmware halt is the safety mechanism. | Francisco, 4 Dec 2026 chat; `deploy/rover/profile.yaml:446-448`; `shared/rover/brain/gcs_link/protocol.py:1-5`; `docs/rover-deployment.md:140-141,173`; `docs/ugv-001-2.md:13,30`; `shared/rover/brain/alerts.py:1-17` |
| No good ZED recordings yet. Francisco thought he could share 1 to 2 minutes by the end of that day. | Francisco, 4 Dec 2026 chat |
| Cameras and mount height are **not final**. They are still deciding which cameras stay. A second rover identical to this ZED 2i unit is already being built. Another similar rover with smaller wheels uses a RealSense at a different height. | Francisco, 4 Dec 2026 chat |
| Camera and height are treated as configurable. When the RealSense model and height are known, that becomes a second profile. | Marco Barbosa, 4 Dec 2026 chat |
| robot-brain says UGV-001-1 has a RealSense **D455**. The operator measured that lens at **0.15 m** on that unit. That is not a default for the smaller-wheel rover Francisco described, and it is not copied into the `realsense-tbd` profile. | `README.md:158`; `docs/ugv-001-2.md:31,276`; `docs/ugv-geometry-calibration.md:7`; `deploy/rover/hardware/ubr-ugv-001-1-geometry.json` (`perception.camera_height_m`, `evidence.operator_measurements_m.camera_lens_height`) |
| UGV-001-3's body carries a ZED 2i used as a plain UVC webcam, not a D455. Capture is 1344x376 side by side; with `camera.stereo_eye: left` every consumer gets the **left eye, 672x376**. Served as MJPEG: `/stream` has boxes burned in for people; `/clean` is the same picture without boxes and is what machine readers use. Port 8090; plain `http` on units that lack a Tailscale certificate. The link process owns `/dev/video0`; nothing else should open it. | `docs/ugv-001-2.md:31,96-100,112-113,276-278`; `docs/rover-deployment.md:289-298`; `shared/rover/brain/camera/preview.py:8-9,14-21`; `shared/rover/scripts/search_live.py:10-12` |
| Config profiles in `edge/`: `zed2i-19cm` (model ZED 2i, height 19 cm, 672x376 left eye, MJPEG `/clean` :8090; pitch and intrinsics null) and `realsense-tbd` (every field null). Selecting a profile never fills unknown fields with a guessed value. | `edge/config.example.yaml`, `edge/config.py`; test `test_realsense_tbd_unknown_fields_stay_null` |

### JetPack 7.2 and the L4T numbers in the repo

These are both on the record. **There is no published mapping here from JetPack 7.2 to an L4T version, and this doc does not invent one.**

| What | Where |
| --- | --- |
| Francisco: Orin Nano, JetPack 7.2. | Francisco, 4 Dec 2026 chat |
| robot-brain, once, says "ROS 2 Jazzy on JetPack 7 / Ubuntu 24.04" (no minor version). | `docs/protocol/rover1-ros2.md:310` |
| UGV-001-1 is an Orin Nano Developer Kit Super (P3767-0005 on P3768). UGV-001-2 and UGV-001-3 are Seeed reComputer J3011 Classic units (Orin Nano 8 GB, P3767-0003 on J401), Ubuntu 24.04, Python 3.12, flashed with Seeed Jetson Linux **39.2.0**. The supported installer baseline elsewhere is L4T **39.2.1**. So units on the same hardware family may run different L4T versions. | `docs/host-provisioning.md:24-26,34-35,61,77`; `docs/jetson-setup.md:17-18`; `docs/ugv-001-2.md:36` |
| The Seeed massflash package filename itself contains both `7.2.0` and `39.2.0` (`mfi_recomputer-orin-nano-8g-j401-7.2.0-39.2.0-2026-06-18.tar.gz`). That is suggestive, not a stated mapping. | `docs/host-provisioning.md:34-35` |
| Their v5 TensorRT plan was built on one unit (Orin SM87, L4T R39.2) with TensorRT 10.16.1.11. Plans are tied to the platform; another JetPack or GPU may need rebuilt engines. | `docs/detector-rfdetr-v5.md:42-48`; `docs/rover-deployment.md:147` |

Marco can read the running versions on a unit (read-only commands in [Open questions](#open-questions)) and record them in the unit's facts file. Until that is done, treat JetPack 7.2 and L4T 39.2.0 / 39.2.1 as facts that have not been reconciled.

### Also in robot-brain

| Fact | Where |
| --- | --- |
| UGV-001 / UBR-001 (Rover1) runs the rover application against a ROS 2 **Jazzy** vehicle gateway. The same sentence in the protocol doc pairs Jazzy with JetPack 7 / Ubuntu 24.04 (see the note above). | `README.md:48`, `docs/protocol/rover1-ros2.md:5,310`, `docs/room-search-design.md:11`, `docs/ugv-001-2.md:251` |
| Platforms: rover0 / UBR-BETA (mecanum, ESP32 bridge, D500 lidar, Jetson Orin Nano; reference rover until 2026-10-16), Rover1 / UBR-001 (skid-steer, D455 and a lidar, Jetson Orin Nano), X500 UAV / UBR-003 (Pixhawk, ESP32 bridge). No other ROS distro is named for rover0 or the UAV. | `README.md:157-161` |
| Their YOLO detector's boxes are published to an overlay sidecar that the MJPEG server merges into `/stream`. It is "a viewing aid, not a perception channel". The brain's RF-DETR v5 plan runs in-process. No detections topic is documented. There is an on-robot event index (`events.jsonl`) of what the robot noticed (the same dict that goes over the link), written by gcslink; that is an alert/event log, not a per-frame box list. | `shared/rover/scripts/label_stream.py:6-9,19-22`; `shared/rover/brain/perception/detector.py:7-10`; `shared/rover/brain/av/event_log.py:1-16,79` |
| Colour frames the brain sees lag the V4L2 capture time by about 0.4 s, so MJPEG consumers see stale frames. The MJPEG feed itself has no capture timestamp. No ROS `camera_info` topic or factory intrinsics are documented. UGV-001-3's evidence says there is "no lens distortion or intrinsics calibration" and the FOV is a datasheet value, unverified on that unit. | `docs/ugv-depth-ranging.md:74`; `deploy/rover/hardware/ubr-ugv-001-3-geometry.json:67,71` |
| A patrol round is a PATH order with `stops`; a stop with `scan: true` is a 360 degree look as four quarter turns, then an optional dwell. After the stop it logs `path_stop` (pose, error) via `journal_event`. That is a post-hoc log line, not a live "scan in progress" signal we can subscribe to. | `docs/patrol-orders.md:12,25,39,53`; `shared/rover/brain/gcs_link/executor.py:1158,1188` |
| An incident recorder already exists (merged, not deployed): a separate read-only user unit that keeps a 10 minute ring of ROS 2 topics (`/odom`, `/imu`, `/joint_states`, `/vehicle/state`), system load and logs, and saves on e-stop, crash, comms loss or manual request. It holds no camera frames; the camera black box (30 GB, H.264) is added to a saved incident. Limits: 200 MB ring, 2,048 MB of incidents, 3,072 MB free-disk floor. | `docs/incident-recorder.md:5,7,15-16,29,55-58,64`; `shared/rover/brain/av/blackbox.py:23-26` |
| On-board disk: UGV-001-2 and UGV-001-3 have a 128 GB NVMe with an 80 GB APP partition. UGV-001-1's disk size is not recorded. The black box floor on UGV-001-1 and UGV-001-3 is 5 GB free (`blackbox.min_free_gb`). Free space on a given unit is not in the repo; it is a `df -h` on the unit. | `docs/host-provisioning.md:61-62`; `docs/ugv-001-2.md:36`; `docs/rover-deployment.md:249` |
| LTE telemetry through an ESP32 bridge carries battery, basic health and parked state; it is documented and accepted for the UAV (`ubr-uav-001-1`, 2026-10-11), and is not a clip channel. The rover profile defaults `tlm.transport` to `wifi`. The UGV target files do not override that. A data cap is not stated, and whether the UGVs have an LTE modem is not stated. | `docs/lte-telemetry.md:6,30`; `deploy/rover/profile.yaml:440-441` |
| LoRa (the radio) is not in robot-brain. Hits for "LoRA" are the language-model adapter, not a radio. The LoRa row of our upload policy is a design intent, not a checked capability. | (not found as a radio) |
| Docking: there is docking code and a dry-run. As of that doc, "no dock, no contact plates, no ESP-NOW dock state" exist in robot-brain yet. LTE `parked` is a UAV flight-controller state. Protocol `state: idle` means motion idle, not docked. No live "docked and idle" field we can read is documented. | `docs/ugv-dock-dry-run.md:3,17`; `docs/lte-telemetry.md:23,30`; `docs/protocol/rover-v0.md` (`STATUS` / `state`) |
| The 8 GB board is tight (the YOLO choice was driven by a memory budget of about 200 MB; one unit's whisper server held about 610 MB). No share is reserved for a third-party sidecar. | `docs/detector-rfdetr-v5.md:50`; `shared/rover/brain/perception/detector.py:7`; `docs/rover-deployment.md:228` |
| Their deploy: an operator SSHes from a controller, `deploy.py --stage` verifies source and artifact bytes (sha256 manifests), installs hash-locked dependencies into `~/ubr-rover/releases/<release-id>` and writes a `stage-receipt.json`; `service.py install/start/check` follow; `rollback` restores the previous release while stopped and never starts it. A different release refuses to install while a sensor overlay exists. | `docs/rover-deployment.md:82-83,114-123,230`; `docs/ugv-001-2.md:174-199` |
| Rules for touching a robot: deploy only on the user's explicit go, pinned host identity first, treat any robot command or service restart as a write; never put private keys or live config in Git. Combined with Francisco, 4 Dec 2026 chat: do not install or start anything on these two units without coordinating. | `AGENTS.md:5,10`; Francisco, 4 Dec 2026 chat |
| The robot's own Ed25519 identity key is enrolled in their GCS and is theirs. | `README.md:97`; `docs/rover-deployment.md:218` |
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

8. **Scan stops.** A patrol stop with `scan: true` is a 360 degree look round, then a dwell (`docs/patrol-orders.md:25,39`), and is where a log-only detector run is most useful. The sidecar has no live signal that a stop is in progress (their brain logs `path_stop` after the stop, not during it), so today detector frames are spread evenly in time under `max_fps`. A live in-progress signal is not documented; denser frames at stops wait until one exists.

**Consequences.** If the sidecar misbehaves, the worst case is that it uses CPU, GPU and memory that the brain needs. The brain's behaviour is otherwise independent of us. Because the GPU is shared and we cannot prove a bound from the outside, the first runs are on a bench unit with the robot immobilised, and a latency regression in the brain is a stop condition.

## ADR-2: Frame and reference sources

**Decision.** A frame source is one of: a synthetic scene (tests), a video file (read through ffmpeg, frames kept as their original JPEG), an MJPEG URL, or a rosbridge websocket (a `CompressedImage` topic). Odometry, `camera_info` and events come from a separate read-only rosbridge subscription so the clips can carry them.

- On a UBR rover the MJPEG source reads `/clean`, never `/stream`: `/stream` has boxes burned in and a detector reading it would detect their drawings (`shared/rover/scripts/label_stream.py:12-14`, `preview.py:14-21`). The link process owns the camera device and nothing else should open it (`shared/rover/scripts/search_live.py:10-12`), so the stream is the way in. It is stale by about 0.4 s and has no capture timestamp, so clip timestamps are our receive times. That is fine for side-by-side logging and not fine for precise timing; if timing matters we need a stamped feed (not documented; still in the open questions).
- The FSP simulator's ROS 2 bridge publishes pose, scan, IMU, odometry, fix, tf and diagnostics (`docs/integration-spec.md`), and **no images yet**. Until it does, demos use a video file or the synthetic scene, with the bridge optionally supplying odometry and weather context.
- **Reference detections** come from one of: a JSONL file (their detector's output logged next to the same video), a second ONNX model (their detector exported, or our previous release), a topic carrying JSON (if UBR has one; none is documented), or a stub for the demo. Which of these UBR can give us is still an open question for Francisco (detections source).

**Consequences.** Everything runs without ROS. The one thing the simulator cannot give us yet is frames, and the one thing the robot cannot give us (as far as the docs show) is a timestamped detections topic.

## ADR-3: Event recorder, ring buffer and MCAP

**Decision.** Every frame goes into a time-based ring (last 10 s plus a margin, capped at 64 MB) as the original JPEG bytes, with our detections, the reference's and any odometry. A trigger opens an event: copy the last `pre_s = 10` s, keep collecting until `post_s = 5` s after the last trigger, at most `max_event_s = 30` s after the first. Then write one MCAP file and a sidecar manifest.

- MCAP channels (JSON messages, Foxglove opens them directly): `/camera/compressed` (`foxglove.CompressedImage`), `/camera_info`, `/odom` (as received), `/detections/own`, `/detections/ref`, `/event` (the triggers). Only frames that were recorded are in the clip; JPEGs are never re-encoded.
- Time is the frames' own timestamps, so replaying a video yields the same clips as a live run.
- Guards: at most 30 events per hour (an operator flag is never limited); per-trigger cooldowns (ADR-4); refusing to write an unsigned event when signing is required.
- **Why not reuse their recorder.** Theirs records telemetry and logs, not frames, and is built around e-stop, crash and comms loss (`docs/incident-recorder.md:29,31-40`). Ours records frames and both detectors' outputs on perception triggers. They are complementary. The clean way to join them is to attach our clip to their incident bundle when both fire; that needs their bundle format and is still an open question for Francisco.
- Disk: their ring and incident budgets (`docs/incident-recorder.md:55-58`) and the 30 GB black box share the disk. Our store has its own quota (2 GB default) and deletes oldest first when full, writing the deletion to the chain. Actual free space per unit is a read-only `df -h` on the Jetson (see Open questions).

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
- **What this proves, and what it does not.** A valid signature says the holder of that key signed those exact bytes. Trust in the key is a separate step (pin the key id on the receiving side). The chain shows that an entry was edited, removed or reordered; it cannot show that the whole file was deleted, so ship the head off the device with each heartbeat. A private key on the same disk as the data protects against edits by someone without the key, not against someone who has the box. Hardware-backed keys (a TPM or secure element) are better; whether a TPM is present is a read-only check on the unit (`ls /dev/tpm*`).
- Signing is required by default: the sidecar refuses to start without a key, and the recorder refuses to write an unsigned event.

## ADR-6: Encrypted local store and 30 day retention

**Decision.** Clips are encrypted at rest with AES-256-GCM in 1 MiB chunks. Each chunk has its own nonce and its index and a last-chunk flag in the authenticated data, so truncation, reordering and bit flips all fail to open. Plaintext exists only in the recorder's scratch folder (tmpfs on a robot) and is deleted once encrypted. The manifest and signature stay plain (they hold hashes, trigger names and times, not imagery).

- **Retention:** every manifest carries `retention_until = created + 30 days`; a sweep deletes expired events and writes each deletion to the chain. 30 days is the ceiling in our spec (`docs/integration-spec.md:33-35`), and 72 hours is what that spec recommends; the value is a config key and the right number is still a policy question (clip export and retention).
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
- **Budget:** a byte budget per link per UTC day (placeholders: LTE 20 MB, LoRa 50 KB, Wi-Fi unlimited). Operator-flag items may use a small reserve beyond it. The real LTE number, and whether the UGVs have LTE at all, is still an open question for Francisco.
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
3. **Install only docked and idle.** A gate hook decides. The shipped default refuses unless a marker file says so (`DOCKED_IDLE`), because the real signal (their dock state and no active order) is not something we have established how to read (still an open question for Francisco; the dry-run says no dock state exists in robot-brain yet). It never installs mid-patrol.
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

Answered items (ZED model and 19 cm height, Orin Nano and JetPack 7.2, XM125, their own alert link, camera and height as a config, the "do not install or run without coordinating" rule) are in [Known (source, date)](#known-source-date). What is left is either a policy decision, something the repo does not say, or a figure Marco can read on the unit. Francisco already said Marco may enter `ubr-ugv-001-1` and `ubr-ugv-001-3` over Tailscale to confirm what he needs, and also: do not install or start anything without coordinating, because they were testing both. The commands below are read-only. Do not open `/dev/video0`, do not install packages, and do not start or restart a service.

### Marco can check himself (read-only, after coordinating)

| # | Question | What we already know | Read-only command |
| --- | --- | --- | --- |
| J1 | L4T / JetPack actually running, per unit | Francisco: JetPack 7.2. Repo: L4T 39.2.0 on the Seeed units, 39.2.1 as the installer baseline. No mapping is stated. Also useful: TensorRT version and GPU arch for a facts file. | `hostname; cat /etc/nv_tegra_release; dpkg-query -W nvidia-l4t-core nvidia-jetpack nvidia-tensorrt 2>/dev/null; uname -r` |
| J2 | ROS distro on that unit | Jazzy is documented for UGV-001 / Rover1. No other distro is named for rover0 or the UAV. | `echo "$ROS_DISTRO"; ros2 --version` (if `ros2` is on `PATH`) |
| J3 | Topics that actually exist (detections, camera, camera_info, dock) | No detections topic or `camera_info` topic is documented. `ros2 topic list` only lists; it does not echo a topic and does not open the camera. | `ros2 topic list` |
| J4 | Free disk | 128 GB NVMe / 80 GB APP on UGV-001-2 and -3; UGV-001-1's size is not recorded; black box floor 5 GB on -1 and -3. | `df -h; df -h ~/ubr-rover/state/logs/blackbox` |
| J5 | Memory pressure at rest | The 8 GB board is tight; no sidecar budget is reserved. This is a snapshot, not the budget itself. | `free -h` |
| J6 | TPM or secure element present | Their identity key is a file enrolled in their GCS. Whether a TPM exists is not in the repo. | `ls /dev/tpm* 2>/dev/null` |

### Still for Francisco

These are the ones the repo does not answer and that Marco cannot close with a read-only command. A short Portuguese draft, ready to paste, is at the end of this section.

| # | Question | What we already know | Why only Francisco |
| --- | --- | --- | --- |
| 1 | Detections source for the reference | No detections topic is documented. Boxes go to the overlay sidecar for `/stream`. The brain detector runs in-process. `events.jsonl` is an alert/event index, not per-frame boxes. | We need a per-frame log, a topic, or a model export so the sidecar can compare. Marco can only list topics (J3). |
| 2 | Clip export approval, storage location, and whether our clips should attach to their incident bundles | Our spec says nothing leaves the site (`docs/integration-spec.md:33-35`); default upload link is offline. Their recorder saves on e-stop, crash and comms loss and can bundle video minutes, but holds no frames itself. | Policy: site owner, UBR and Marco. Their bundle format is theirs. |
| 3 | Whether the UGVs have LTE, the data cap, and whether there is a LoRa radio | LTE telemetry is accepted on the UAV. The rover profile defaults `tlm.transport` to `wifi`. No data cap is stated. LoRa the radio is not in robot-brain. | Hardware and contract, not visible from a `df` or a topic list. |
| 4 | How to tell "docked and idle" from a read-only signal | Docking code and a dry-run exist; as of that doc there is no dock and no ESP-NOW dock state in robot-brain. `idle` in the motor protocol is motion idle; LTE `parked` is a UAV state. | We need a field, file or topic we can read without writing, so OTA never installs mid-patrol. |
| 5 | RAM and GPU budget for a sidecar on the 8 GB board, and who yields when it is tight | Their own numbers show it is tight (about 200 MB drove the YOLO choice; whisper held about 610 MB on one unit). | A budget and a yield rule are a decision, not a `free -h` snapshot. |

Who may install, and when, is already answered in writing: `AGENTS.md:5` (explicit go, pinned identity first) and Francisco, 4 Dec 2026 chat (nothing installed or started on these two units without coordinating). A live "scan stop in progress" signal is not documented (`path_stop` is logged after the stop); the sidecar stays on an even `max_fps` until one exists. Intrinsics and a stamped camera feed are not in the repo (UGV-001-3's evidence says there is no factory calibration); we do not invent them, and we do not block a first shadow run on MJPEG `/clean` without them. The RealSense model and height wait until they know; the `realsense-tbd` profile stays all-null.

Draft for Francisco (casual Portuguese):

```
boas, mais 5 coisas, se puderes (o resto já deu para fechar com o que me disseste e com o repo):

1. para o sidecar comparar com o vosso detector, há algum tópico, um log por frame, ou um export do modelo que eu possa ler? (não encontrei um tópico de deteções no repo)

2. posso exportar clips do robot (10 s antes + 5 s depois de um desacordo)? para onde, e quem é que aprova? e esses clips devem ir para os vossos incident bundles, ou ficam à parte?

3. os UGVs têm LTE? se sim, qual é o tecto de dados? e há rádio LoRa no robot?

4. como é que eu sei que o robot está docked e idle, só a ler (ficheiro, campo, tópico)? preciso disso para não instalar nada a meio de uma ronda

5. no Jetson de 8 GB, que orçamento de RAM e GPU posso usar para o sidecar, e quem cede se estiver apertado?

não vou instalar nem pôr nada a correr sem coordenar contigo.
```

## Running it on a Jetson, shadow only

Nothing in this repo touches a Jetson. Francisco, 4 Dec 2026 chat: Marco may enter `ubr-ugv-001-1` and `ubr-ugv-001-3` over Tailscale to confirm what he needs, and must not install or start anything without coordinating. The read-only checks are in the table above. A first shadow run is still only after that coordination, on a bench unit first.

1. **Agreement:** a go from Francisco for the specific unit and window. Answers to the five questions still for Francisco, in writing, especially detections (1), clip export (2) and the resource budget (5). The "do not install or run without coordinating" rule already covers who may install and when.
2. **Platform facts:** record the unit's L4T (and JetPack, if the package is present), TensorRT and GPU architecture from the read-only commands, in a facts file. Do not assume JetPack 7.2 equals L4T 39.2.0 or 39.2.1. An ONNX export of our detector, and a TensorRT plan built for that exact platform if we want it.
3. **Runtime:** Python 3.12 (already on the units) with the packages in `edge/requirements.txt`; `onnxruntime` for aarch64 with the CUDA provider if the GPU is used (NVIDIA's Jetson build, not the PyPI wheel). ffmpeg is not needed for a live stream.
4. **Keys:** an FSP edge signing key and a store key provisioned onto the unit (not generated by the sidecar), the release public key pinned in config. Nothing from UBR's key material is used.
5. **Config:** `camera.profile: zed2i-19cm` (or `realsense-tbd` once that rig is known); `source.kind: mjpeg` with `https://<unit>:8090/clean` or the plain `http` form the unit serves (never `/stream`); `label: FIELD`; a conservative `max_fps` (start at 1), `gpu_duty` 0.15, `gpu_mem_limit_mb` set, `reference` set to whatever UBR can give; `uploader.default_link: offline`.
6. **Process:** a user unit with `Nice=19`, `Restart=on-failure`, a memory limit, writing under its own folder; the kill-switch file path documented to the operators. No change to any UBR unit.
7. **Bench acceptance (robot stationary, wheels off the ground or docked):** run for an hour; record the brain's own frame latency and the incident recorder's resource numbers with and without the sidecar; require no regression beyond an agreed margin; test the kill switch, a kill of the process, and a power cycle; check `status.json` and a clip end to end including `verify_event`.
8. **Only then** a supervised patrol with the sidecar in shadow. Uploading and OTA stay off until clip export (question 2), the link questions (3) and docked-and-idle (4) are answered, and the OTA is exercised on the bench.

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


## OTA safety status (8 December 2026)

**OTA install is deliberately disabled from the CLI.** The previous implementation treated the existence of a persistent local marker file as proof of docked-and-idle. That is not a valid interlock: it can be stale and does not prove that the robot has no active order. The robot repository does not document a trusted live docked-and-idle signal. The CLI now fails closed until UBR supplies a fresh, authenticated, robot-originated signal and the adapter is reviewed.

The activation command is mandatory; a no-op can no longer make an install appear activated. The default health probe also requires the running sidecar status to report the exact `release_version` and `model_sha256` expected by the staged slot, in addition to fresh status, FPS, latency and restart limits. The activation service must load those values from that slot's `release.json` into `FSP_RELEASE_VERSION` and `FSP_MODEL_SHA256` for the process. A status file updated by the old process is not sufficient.

This hardening does **not** make OTA production-ready. Keep OTA off until UBR has supplied and reviewed the live interlock; the activation service is version/hash-bound and tested on the bench; rollback and power-loss recovery are tested on the exact Jetson SKU/L4T/TensorRT combination; and UBR has explicitly approved the maintenance window. No robot was contacted or changed by this repository update.
