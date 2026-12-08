# FSP field recorder for UBR rovers

Records what a rover senses and does on a real patrol, in one documented format, and moves finished sessions to the
DGX over Tailscale for the training runs. Built for UGV-001 (Jetson Orin Nano 8 GB, Ubuntu 24.04, ROS 2 Jazzy).

It is **read-only**. It never publishes to a ROS topic, never opens the camera device (the link process owns
`/dev/video0`), and never sends a command. It subscribes, copies the MJPEG stream and the microphones, and writes files.
Stop it at any time and the robot is unaffected.

## Install (on the rover, once)

```
curl -fsSL https://fsp-ubr.marco-149.workers.dev/get/rover.sh | sudo bash
sudo nano /etc/fsp-rover.env        # robot id, upload destination; everything else has a working default
fsp-check                            # says what it will record, at what rate, and whether the upload target answers
```

## Use

```
fsp-record start --site S01 --note "first night walk"   # or: sudo systemctl start fsp-record
fsp-tag intruder_start                                  # operator tags, any time, from any shell on the rover
fsp-tag intruder_end
fsp-record stop                                         # closes the session: manifest, hashes, CLOSED
fsp-upload                                              # also runs by itself every 15 min (systemd timer)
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

## The format: `fsp.field-session/1`

One folder per session, named `<robot>-<YYYYMMDD-HHMMSS>`:

```
ugv-001-3-20261209-213000/
  session.json         who, where (site code only), when, versions, settings, clocks
  bag/                 ROS 2 bag, MCAP storage, zstd chunks, split every 5 min (bag_0.mcap, bag_1.mcap, ...)
  video/               the MJPEG /clean stream, stream-copied (no re-encode), 5-min .mkv segments, wall-clock timestamps
  audio/               the microphone array, all raw channels, 16 kHz 16-bit WAV, 5-min segments
  events.jsonl         operator tags: {"t_ns": ..., "tag": "...", "arg": "..."} (robot clock, CLOCK_REALTIME)
  robot_events.jsonl   the robot's own event log over the session window, when present
  system.jsonl         every 10 s: CPU, GPU, RAM, temperature, disk, battery from the vehicle state
  MANIFEST.sha256      sha256 of every file above
  CLOSED               written last: the session is complete and may be uploaded
  UPLOADED             written after the DGX has verified every hash
```

### What goes in the bag

Topics are picked by message type from `ros2 topic list -t`, so new sensors are picked up without a config change:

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

MCAP with zstd for motion, energy, tf and health: under 0.5 GB per hour. Lidar point clouds: 1 to 3 GB per hour. MJPEG
672x376 at 15 fps: about 2 GB per hour. Audio, 6 channels at 16 kHz: 0.7 GB per hour. An 8-hour night with lidar
needs about 40 GB; the disk guard stops it before UBR's floor.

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
