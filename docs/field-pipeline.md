# Field data: format and pipeline

For UBR and FSP engineers. What the rover records, in what format, how it reaches the DGX, and what each training stage
reads from it. Format version `fsp.field-session/2`. Recorder 2.2: it reuses UBR's own recorders where they exist.

## 1. Rules

- **Read-only on the robot.** The recorder subscribes to ROS 2 topics and reads the MJPEG stream `/clean` (port 8090). It
  never publishes, never opens `/dev/video0`, never sends a command. Our detector (shadow mode) logs only.
- **Data stays on UBR machines.** Sessions go to the DGX over Tailscale. Raw sessions and video stay on UBR machines. The hub receives private FIELD summaries and exposes aggregate counts. Record the site code (`S01`) in session metadata.
- **Retention.** A session is deleted from the rover 7 days after a verified upload, and never kept more than 30 days.

## 2. What the rover already records, and what we add

The recorder looks for UBR's own recorders first and copies from them; it records a stream itself only when the robot
does not already keep it. On UGV-001-3 (Jetson Orin Nano 8 GB, JetPack 7.2 per operator; ROS 2 Jazzy; data copied 5 Dec 2026):

| Stream | UBR already keeps | Measured size | FSP does |
|---|---|---|---|
| Camera (left eye 672 × 376, 10 fps, H.264) | black box: `seg-<start ms>-v.mkv`, one minute each | ~0.4 GB an hour | copies the minutes around each moment into a clip; never opens the camera or the stream |
| Odometry 20 Hz, IMU 44 Hz, wheels 50 Hz, battery V and A 5 Hz, cliff and proximity, lidar (points 0.5 Hz, 36-sector ring), status, health | incident ring: `seg-<n>-<ms>.ndjson.gz`, 30 s each, ~10 min deep | ~20 MB an hour | copies every closed segment as it appears: the continuous spine |
| Alerts (motion with the VLM's label, person, tilt, failed orders), orders, 1 Hz status | link logs: `events.jsonl`, `runs.jsonl`, `status.jsonl` | a few MB a day | copies the session's lines at stop; triggers clips from them |
| Operator tags | none | | `fsp tag` |
| Our detector | none | | shadow on the robot when memory allows (≥ 2.5 GB free), else on the DGX over the clips |

Not on UGV-001-3: microphones, radar, GNSS. The camera finds a seated person at about 5 to 6 m (person boxes need ~90 px).
Memory: the robot's Cosmos vision model holds ~4.3 GB; ~1.5 GB was free, so check for scored frames and use offline DGX replay when the package and clips are available.
Disk: 128 GB NVMe (80 GB app partition); the black box keeps 5 GB free. No ffmpeg on the robot, and none is needed.

A robot without these recorders gets the same session format from the FSP recorder itself: a ROS 2 bag spine (MCAP) and,
where ffmpeg exists, the MJPEG stream in a RAM ring.

## 3. Pipeline

| Step | Where | What | Output |
|---|---|---|---|
| Record | rover | UBR's ring copied continuously; black-box minutes around moments; link-log lines at stop | session folder |
| Shadow | rover or DGX | our detector on the same camera, logging every detection (on the DGX over the clips when the rover has no memory to spare) | `shadow/logs/*.jsonl` |
| Close | rover | end time, clip summary, SHA-256 of every file | `MANIFEST.sha256`, `CLOSED` |
| Upload | rover → DGX | only when charging and on Wi-Fi or wired; metadata first, clips by priority, then spine; resumable | `/data/shared/field/incoming/<session>/` |
| Verify | DGX | `sha256sum -c` on the complete manifest; the processor independently re-hashes every declared file and rejects missing, modified, unsafe or undeclared raw files | `ARRIVED` (DGX), `UPLOADED` (rover) |
| Check | DGX | `gym/field_session.py` processes only `CLOSED` + `ARRIVED` sessions and re-verifies integrity before decoding or publishing | `fsp/check.json` |
| Ground | DGX | per 15 m stretch: time, metres, discharge/charge Wh, command tracking, pitch and surface tags; wheel slip is withheld until wheel radius, wheel mapping and turn-aware odometry are calibrated | `fsp/nav_obs.jsonl` |
| Labels | DGX | tagged windows and kept clips, to label | `fsp/labels.jsonl` |
| Divergence | DGX | ours vs the robot's alerts vs the operator's tags; measured ground vs the simulator | `fsp/divergence.json` |
| Train (next) | DGX | not yet: the full run does not read field sessions today. Next: ground costs from `nav_obs`, labelled frames for the detector, measured false-alarm rates and simulator parameters | hub runs (FIELD rows) |
| Package | DGX → rover | the best detector as ONNX + thresholds + card; the rover pulls it on the dock | `/data/shared/field/models/current/` |

## 4. Session folder

```
<robot>-<YYYYMMDD-HHMMSS>/          UTC start time
  session.json
  ubr-ring/                         UBR's incident-ring segments, copied as they close (the spine on UBR robots)
  ubr-logs/                         UBR's events, runs, status and turns lines over the session window
  spine/                            robots without UBR's ring: ROS 2 bag, MCAP, zstd_fast, split every 300 s
  clips/<YYYYMMDDTHHMMSSZ>-<reason>/
    clip.json
    video/seg-<start ms>-v.mkv       UBR black-box minutes (H.264, 10 fps); or, without a black box, MJPEG 10 s segments
    heavy/bag_<n>.mcap               point clouds and images from ROS, MCAP, uncompressed, 10 s segments
    audio/<UTC start>.wav            every microphone channel, S16_LE, 16 kHz, 10 s segments
  clips.jsonl                       every moment, kept or not
  events.jsonl                      operator tags
  robot_events.jsonl                the robot's own event log (gcslink events.jsonl) over the session window
  system.jsonl                      every 10 s: load, GPU %, free memory, temperatures, free disk, bytes written
  shadow/                           card.json (which model), config.yaml, logs/*.jsonl, status.json
  MANIFEST.sha256                   "<sha256>  <relative path>" for every file
  CLOSED                            written last on the rover\n  ARRIVED                           written on the DGX only after the complete remote manifest verifies
```

`FSP_MODE=full` (calibration days) records every stream continuously: `bag/` with all topics, and `video/` and `audio/`
at the top level in 300 s segments.

### session.json

| Field | Meaning |
|---|---|
| `format` | `fsp.field-session/2` |
| `robot`, `host`, `site`, `note` | robot id, hostname, site code, free text |
| `started`, `started_ns`, `ended`, `ended_ns`, `duration_s` | UTC times (ISO and ns since epoch, robot clock) |
| `mode` | `clips` or `full` |
| `ring` | `segment_s`, `ring_s`, `pre_s`, `post_s`, `budget_gb_per_h`, `random_min` |
| `streams` | `spine` (topics), `heavy` (topics), `video` (source URL, codec, timestamp note), `audio` (device, channels, rate) |
| `clocks` | NTP / chrony state at start: how far the clocks can be trusted |
| `versions` | OS, L4T, kernel, ROS distro, ROS_DOMAIN_ID, Python, recorder version |
| `clips` | at close: moments, kept, by reason, bytes |
| `files`, `tags`, `recorder_logs_tail` | counts at close; the last lines of any recorder error |

### events.jsonl (operator tags)

One JSON object per line: `{"t_ns": 1796731319617575765, "t": "2026-12-09T21:30:12Z", "tag": "intruder_start", "arg": "20m-north"}`.

| Tag | Use |
|---|---|
| `sync` | clap in view of the camera at start and end: candidate anchors for later video/audio/ROS clock calibration; automatic offset estimation is not yet implemented |
| `intruder_start` / `intruder_end` | a person walks in and leaves; `arg` = distance and route |
| `false_alarm`, `missed` | the robot alerted on nothing; someone was there and it did not alert |
| `stuck`, `freed` | the rover stopped on the ground; it was freed |
| `surface <kind>`, `weather <kind>`, `light <kind>` | conditions from now on |
| `note <text>` | anything else |
| `session_start`, `session_stop` | written by the recorder |

### clip.json and clips.jsonl

```json
{"id": "20261209T221412Z-uncertain", "t0": 1796766832.1, "t1": 1796766862.4, "prio": 0.95, "kept": true, "bytes": 18734211,
 "reasons": [{"reason": "uncertain", "t": 1796766852.1, "detail": {"source": "shadow", "class": "person", "score": 0.41}},
             {"reason": "stall", "t": 1796766855.0, "detail": {"cmd": 0.4, "v": 0.01}}]}
```

`t0` to `t1` is 20 s before the first moment to 10 s after the last one; overlapping moments merge into one clip.
`clips.jsonl` has one line per moment window, including those not kept (`kept: false`, `bytes: 0`).

## 5. Topics (robots without UBR's recorders)

Picked by message type from `ros2 topic list -t`, so new sensors are included without a config change.

| Spine (continuous, full rate) | Ring (saved as clips) |
|---|---|
| `nav_msgs/Odometry`, `sensor_msgs/JointState`, `sensor_msgs/Imu` | `sensor_msgs/PointCloud2` |
| `geometry_msgs/Twist`, `TwistStamped` (commanded) | `sensor_msgs/CompressedImage` |
| `sensor_msgs/BatteryState`, the vehicle state topic | `sensor_msgs/Image` (only with `FSP_RAW_IMAGES=1`) |
| `tf2_msgs/TFMessage`, `sensor_msgs/Range` (XM125 radar), `LaserScan` | the MJPEG stream `/clean` (ffmpeg, not ROS) |
| `sensor_msgs/NavSatFix`, `diagnostic_msgs/DiagnosticArray`, `/rosout` | the microphones (ALSA, not ROS) |
| custom types whose name says state, status, battery, mode, goal, route, alert, event | |

`FSP_TOPICS_EXTRA` adds topics, `FSP_TOPICS_EXCLUDE` (regular expression) removes them. Custom message definitions are
stored inside the MCAP files, so the DGX reads them without UBR's workspace.

## 6. What becomes a clip

| Priority | Moment | Source |
|---|---|---|
| 1.00 | operator tag | `events.jsonl` |
| 0.95 | uncertain detection: score 0.25 to 0.60 | shadow log, a detections topic, or the robot's events |
| 0.90 | the robot's own alert (motion labelled `nothing` is one of its false alarms: 778 of 808 motion alerts in the 5 Dec copy) | UBR `events.jsonl` |
| 0.80 | detection (person, vehicle, animal, anomaly, fence damage), at most one per 20 s | shadow log or a detections topic |
| 0.80 | stall: status says moving or turning, measured speed near zero for 3 s | UBR `status.jsonl` (or Twist against Odometry) |
| 0.70 | tilt beyond 15° (or a jolt, from the IMU on robots without UBR's status) | UBR `status.jsonl` |
| 0.60 | sound 6 times above the running noise floor | microphones |
| 0.50 | the DGX stops answering | TCP to port 22 |
| 0.40 | voltage sag of 1 V, battery crossing 30 % and 15 % | BatteryState |
| 0.30 | random, about every 10 min | timer: the unconditioned base rate for honest statistics |

Disk budget: `FSP_CLIP_GB_PER_H` (1.5 GB) per hour, spent by priority: as it fills, only higher-priority moments are kept.
Tags are always kept.

## 7. Uploads

| Condition | Rule |
|---|---|
| Power | charging: `FSP_POWER_CMD`, else a positive battery current in UBR's ring (the pack reports status 0, so the current decides), else `BatteryState.power_supply_status`, else a mains supply. New installations wait for a positive power reading before sending full sessions. An existing installation can explicitly allow unknown power while idle with `FSP_UPLOAD_UNKNOWN_POWER=1`. |
| Network | the interface to the DGX (under Tailscale, the default route) is Wi-Fi (`wl*`) or wired (`en*`, `eth*`) and not metered. Cellular (`wwan*`, `ppp*`, `usb*`, `rmnet*`): metadata only. |
| Order | `session.json`, tags, clip index and health → clips by priority → shadow logs → UBR logs and incident ring → spine/video/audio → any future manifest-listed streams → manifest + CLOSED last. Every manifest entry is planned exactly once; the gate is checked again between batches. |
| Transfer | `rsync --partial --append-verify` over SSH, bandwidth limit 20 MB/s, lowest CPU and disk priority, every 5 min (systemd timer). |

## 8. Shadow mode

The package (`/data/shared/field/models/current/`, pulled to `/etc/fsp-rover/shadow/` on the dock):

| File | Content |
|---|---|
| `model.onnx` | RF-DETR detector, input 512 × 512, outputs `dets` and `labels` |
| `card.json` | `fsp.shadow-package/1`: model SHA-256, labels, input size, source run, why this model, test mAP50 and recall intervals on the shared test set, thresholds per class at 5 false positives per 1,000 frames |
| `labels.json` | class names in output order |
| `build_engine.sh` | `trtexec --fp16` on the Jetson (engines are tied to the device) |
| `MANIFEST.sha256` | checked before the package replaces the one in use |

On the DGX, `gym/shadow_replay.py` runs the same package over every uploaded camera minute (2 frames a second) when the
rover ran no shadow, and writes the same log. On a rover with memory to spare it scores at most 2 frames a second within 25 % of the compute (nice 19, GPU memory cap 768 MB). Each
scored frame is one line in `shadow/logs/*.jsonl`:
`{"seq": 412, "t": 1796766852.1, "own": [{"label": "person", "score": 0.41, "box": [0.31, 0.42, 0.38, 0.71]}], "ref": null, "meta": {"luma": 38.2, ...}, "latency_ms": 640}`.
Boxes are normalised xyxy.

## 9. On the DGX: outputs

**`fsp/nav_obs.jsonl`**, one line per ~15 m driven: `t0_ns`, `t1_ns`, `s`, `m`, `wh` (discharge energy), `wh_discharge`, `wh_charge`,
`pitch_abs_deg`, `roll_abs_deg`, `v_cmd`, `v_act`, `command_tracking_error_mps`, and `slip: null` with an explicit calibration reason. Current is normalized so positive means charging and negative means discharging. `tag_surface`, `tag_weather`, `tag_light`, `label: FIELD` are retained. Do not treat command tracking error as wheel slip.

**`fsp/labels.jsonl`**: tagged windows `{"kind": "intruder", "t0_ns", "t1_ns", "arg"}` and kept clips
`{"kind": "clip", "clip", "t0_ns", "t1_ns", "prio", "reasons"}`.

**`fsp/divergence.json`**:
- `perception`: per tagged walk-in, found by both, ours only, theirs only, neither; each detection rate with a 95 % Wilson
  interval; outside walk-ins, sightings and alerts per hour from each, and every disagreement with its clip; shadow speed.
- `world`: per surface tag, measured pace and discharge Wh per km against simulator assumptions. Wheel slip is explicitly not measured until wheel radius, wheel mapping and turn-aware odometry are calibrated.

**`fsp/check.json`**: verified arrival marker, source-manifest SHA-256, integrity result, topic rates and largest gaps, km, stretches, walk-ins, clips by reason, what is missing, and explicit clock-alignment caveats. A verified file transfer is not proof that camera frame time is aligned to ROS/sensor time.

## 10. Commands

DGX, once, by anyone with an account there: `curl -fsSL https://fsp-ubr.marco-149.workers.dev/get/gym.sh | FIELD_WATCH=1 bash`.
It prints the rover command with that account in it. Hub keys are optional (they only fill the status page). It
creates `/data/shared/field/{incoming,models,status}` and a 10-minute schedule that runs
`gym/field_session.py --all /data/shared/field/incoming --post`: it checks new sessions, runs the divergence report and
posts aggregate counts to the [Field status page](/field/) when hub credentials are configured.
Rover, once: `curl -fsSL https://fsp-ubr.marco-149.workers.dev/get/rover.sh | sudo FSP_DGX=<user>@<dgx> bash`. It asks for
the DGX password once (to authorise the rover's key). The `fsp-auto` service then starts a session when UBR's status says
moving or turning and closes it after 15 minutes without motion; it stops only sessions it started. For manual capture, run `fsp-record start --site S01 --note "Santa Margarida"` and close the session with `fsp-record stop`.
Each rover sends a heartbeat (`fsp.rover-status/1`: recording, upload gate, disk, memory, the robot's recorders found,
shadow model, sessions waiting) to `status/<robot>.json` on the DGX whenever it can reach it.
Settings: `/etc/fsp-rover.env` on the rover; every setting has a working default except the robot id and the DGX.
