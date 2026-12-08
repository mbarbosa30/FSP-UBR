# FSP field recorder for UBR rovers

Records what a rover senses and does on a real patrol, in one documented format, and moves finished sessions to the
DGX over Tailscale for the training runs. Built for UGV-001 (Jetson Orin Nano 8 GB, Ubuntu 24.04, ROS 2 Jazzy).

It is **read-only**. It never publishes to a ROS topic, never opens the camera device (the link process owns
`/dev/video0`), and never sends a command. It subscribes, copies the MJPEG stream and the microphones, and writes files.
Stop it at any time and the robot is unaffected.

## Install (on the rover, once)

```
curl -fsSL https://fsp-ubr.marco-149.workers.dev/get/rover.sh | sudo bash
sudo nano /etc/fsp-rover.env        # robot id and upload destination; every other setting has a working default
fsp-check                            # says what it will record, at what rate, and whether the upload target answers
```

## Use

```
fsp-record start --site S01 --note "first night walk"   # or: sudo systemctl start fsp-record
fsp-tag intruder_start                                  # operator tags, any time, from any shell on the rover
fsp-tag intruder_end
fsp-record stop                                         # closes the session: manifest, hashes, CLOSED
fsp-upload                                              # also checks by itself every 5 min; sends only when charging and on Wi-Fi
fsp-record status
```

A session also closes by itself when free disk falls under `FSP_MIN_FREE_GB` (default 6 GB, above UBR's 3 GB floor)
or after `FSP_MAX_HOURS` (default 8).

### Tags that become labels

| tag | when |
|---|---|
| `sync` | a clap in view of the camera, at the start and the end (aligns audio, video and ROS clocks) |
| `intruder_start` / `intruder_end` | a person walks in as the intruder, and leaves. Add the route: `fsp-tag intruder_start fence-north` |
| `false_alarm` | the robot alerted on nothing |
| `missed` | someone was there and the robot did not alert |
| `stuck` / `freed` | the rover stopped on the ground and was freed |
| `surface asphalt` (`grass`, `tall_grass`, `gravel`, `mud`, `kerb`, `slope`) | the ground changes |
| `weather rain` / `light dusk` | conditions change |
| `note <text>` | anything else |

The robot's own `events.jsonl` (written by gcslink) is copied into the session at close.

## What it keeps, and why

An 8-hour night of everything is 30 to 40 GB, most of it frames of nothing happening, and an Orin Nano has little disk.
So by default (`FSP_MODE=clips`) the recorder splits the streams:

- **The spine, continuous, full rate:** odometry, IMU, wheel states, commanded speed, battery, vehicle state, tf, radar
  range, diagnostics. Under 0.5 GB per hour. Every stretch of ground the rover drives is in it: the navigation stage's
  time, energy and slip per stretch come from here.
- **The heavy streams, in a RAM ring:** camera (MJPEG stream copy), point clouds, microphones, as 10-second segments in
  `/dev/shm`, 90 seconds deep. Nothing heavy touches the disk unless a moment is worth it.
- **Clips:** when a moment happens, the ring's segments from 20 s before to 10 s after are saved with why:

| priority | moment | from |
|---|---|---|
| 1.00 | operator tag (walk-in, miss, false alarm, stuck) | `fsp-tag` |
| 0.95 | uncertain detection (score 0.25 to 0.60) | detections topic or the robot's events |
| 0.90 | the robot's own alert or event | gcslink `events.jsonl` |
| 0.80 | detection | detections topic |
| 0.80 | stall: told to move, not moving for 2 s | commanded speed against odometry |
| 0.70 | jolt or tilt beyond 15 degrees | IMU |
| 0.60 | a sound well above the noise floor | microphones, when fitted |
| 0.50 | the link to the DGX drops | network |
| 0.40 | voltage sag, battery crossing 30 % and 15 % | battery |
| 0.30 | random, about every 10 min | a timer: the base rate |

The random clips matter. Every other clip is chosen by a trigger, and statistics from chosen clips alone are biased
(a detector looks better on the moments that triggered it). The unconditioned sample is what lets later numbers say how
often things happen.

A budget (`FSP_CLIP_GB_PER_H`, default 1.5 GB) is spent by priority: as the hour's budget fills, only higher-priority
moments are saved; tags always are. Moments not saved are still logged in `clips.jsonl` with `kept: false`, so what was
dropped is known. Overlapping moments merge into one clip that keeps every reason. Without microphones, or without ROS
Python on the robot, the other triggers still work.

`FSP_MODE=full` records every stream continuously, for calibration sessions and short tests.

## When it uploads

The upload check runs every 5 minutes and sends only when the rover may:

- **power:** charging or full (the battery topic, `FSP_POWER_CMD`, or the Jetson's own supply). A dock that reports
  nothing counts as charging while no session is recording.
- **network:** the link that carries traffic to the DGX is Wi-Fi or wired. On a cellular or metered link only the small
  metadata goes (tags, clip index, health, session summary), so the DGX knows what is waiting without spending the data plan.
- **order:** metadata first, then clips by priority, then the spine. Between batches the check runs again: unplugged or
  off Wi-Fi, it stops and resumes from where it was. Uploads run at the lowest CPU and disk priority.

## Shadow mode: our model beside theirs

```
fsp-shadow pull      # the package the last full run made on the DGX (best detector on the shared test set, ONNX, thresholds, card)
fsp-shadow bench     # once, robot idle: builds the TensorRT FP16 engine and measures the model's speed on this Jetson
fsp-shadow status
```

With a package present, every session starts it (`FSP_SHADOW=1`). It reads the same MJPEG `/clean` stream, scores up
to 2 frames a second within a quarter of the compute, and logs every detection with its score into `shadow/logs/` of the
session. It publishes nothing and commands nothing: UBR's stack keeps every decision. Its uncertain moments and its
sightings become clips. On the DGX, `gym/divergence.py` (run by `field_session.py`) compares three things per night: what
ours saw, what the robot's own system alerted on, and what the operator's tags say happened. Every walk-in is found by both,
ours only, theirs only, or neither, with 95% intervals; every disagreement outside walk-ins is listed with its clip. The
same report sets driving measured per surface against what the simulator assumes, as a ratio.

## The format: `fsp.field-session/2`

One folder per session, named `<robot>-<YYYYMMDD-HHMMSS>`:

```
ugv-001-3-20261209-213000/
  session.json         who, where (site code only), when, versions, mode, ring and budget settings, clocks, clip summary
  spine/               ROS 2 bag, MCAP, zstd: the small topics, continuous, split every 5 min
  clips/<UTC time>-<reason>/
    clip.json          window, priority, every reason with its details (score, class, pitch, cmd vs speed...)
    video/*.mkv        camera segments (MJPEG, stream copy, wall-clock timestamps)
    heavy/*.mcap       point clouds and compressed images from ROS, uncompressed MCAP (they do not compress)
    audio/*.wav        every microphone channel, 16 kHz 16-bit
  clips.jsonl          every moment, kept or not, with its reasons
  events.jsonl         operator tags: {"t_ns", "t", "tag", "arg"} on the robot clock
  robot_events.jsonl   the robot's own event log over the session window, when present
  system.jsonl         every 10 s: load, GPU, memory, temperatures, disk, bytes written
  shadow/              our detector: card.json (which model), logs/*.jsonl (every scored frame), status.json
  MANIFEST.sha256      sha256 of every file
  CLOSED / UPLOADED    complete / verified on the DGX
```

In `full` mode `spine/` is `bag/` with every topic, and `video/` and `audio/` sit at the top, continuous.

### Which topics go where

Topics are picked by message type from `ros2 topic list -t`, so new sensors are picked up without a config change. Point clouds and images go to the ring and clips; everything else to the spine:

| for | message types | why the training needs it |
|---|---|---|
| motion | `nav_msgs/Odometry`, `sensor_msgs/JointState`, `sensor_msgs/Imu`, `geometry_msgs/Twist*` (commanded) | real pace, slip (wheels against odometry against IMU), slope from pitch: the navigation stage's ground costs |
| energy | `sensor_msgs/BatteryState`, the vehicle state topic | Wh per stretch of ground, idle draw, charge |
| geometry | `tf2_msgs/TFMessage` (`/tf`, `/tf_static`) | where each sensor sits on the body |
| range sensors | `sensor_msgs/PointCloud2`, `LaserScan`, `Range` (the XM125 radar) | lidar and radar hit rates by distance, against tagged walk-ins |
| camera | `sensor_msgs/CompressedImage`, `CameraInfo` if published | frames with ROS timestamps when they exist |
| position | `sensor_msgs/NavSatFix` | coverage of the real fence |
| health | `diagnostic_msgs/DiagnosticArray`, `rcl_interfaces/Log` (`/rosout`) | faults and stops |

Raw `sensor_msgs/Image` is left out (a 640x480 stream is about 27 MB/s); set `FSP_RAW_IMAGES=1` to include it.
`FSP_TOPICS_EXTRA` adds named topics; `FSP_TOPICS_EXCLUDE` removes any (regular expression).

### Sizes, roughly

Clips mode, an 8-hour night: the spine 2 to 4 GB, clips up to 12 GB at the default budget (most nights far less).
Full mode: add about 2 GB per hour for the camera, 1 to 3 GB for point clouds, 0.7 GB for audio. The disk guard closes
the session before UBR's floor either way. CPU: no re-encoding anywhere; the recorder processes run at lower priority.

## Where the data goes, and what stays private

Sessions go only to `FSP_UPLOAD_DEST` (the DGX over Tailscale, `/data/shared/field/incoming/`) with `rsync`,
resumable, bandwidth-limited, and verified against the manifest on arrival. Nothing goes to the public hub. On the DGX,
`gym/field_session.py` checks a session, summarises it, and turns it into training inputs:

- frames for labelling: `gym/ingest_robot.py` already reads these bags and videos;
- ground costs per stretch (time, energy, slips, pitch) for the navigation stage: `nav_obs.jsonl`;
- audio for `fieldkit/audio_analyze.py` and the hearing stage;
- walk-ins and alerts against tags for detection and false-alarm rates (FIELD numbers).

Only aggregate numbers reach the hub, as private FIELD rows. Sessions on the rover are deleted
`FSP_KEEP_DAYS` (default 7) after a verified upload, and never kept longer than 30 days.
