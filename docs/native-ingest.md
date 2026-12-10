# Native ingest for UBR robot-brain exports (S01)

Offline adapter that reads what robot-brain writes on the rover and prepares it for review on the DGX. Code: `gym/native/`.
It is stdlib only (ffmpeg and ffprobe are optional), has no network code and no link to the hub or workers.dev, and does not
import anything else from `gym/`, so the folder can move into UBR's private robot-gym repo as it is.

Status: written from UBR's description, tested on **synthetic fixtures only**. No real file has been read yet. Every field name
below is an assumption until the first real export is checked. The ingest never fails on a surprise: it keeps what it can read
and logs every key it did not expect.

## Run

On the DGX, no copying needed (the scripts come from GitHub through Cloudflare, checked against a pinned SHA-256; the only network call is that download):

```sh
curl -fsSL https://fsp-ubr.marco-149.workers.dev/get/gym.sh | NATIVE=2026-12-10 bash
```

`NATIVE=<date folder>`, `NATIVE=/full/path` or `NATIVE=latest`. It reads `/data/shared/field/s01-native/<date>/` (read only; `NATIVE_ROOT=` changes the root),
writes `~/fsp-native/<date>/` (`OUT=` changes it), uses `~/fsp-gym/bin/python` when present and `python3` otherwise (3.9 or newer), runs ingest with `--replay`, and prints the replay files
and one private command for the laptop: `ssh -L 8765:127.0.0.1:8765 USER@DGX 'cd ~/fsp-native/<date> && python3 -m http.server 8765 --bind 127.0.0.1'`, then open
`http://127.0.0.1:8765/replay/` (or `scp -r USER@DGX:~/fsp-native/<date> .`). Nothing is exposed publicly; the server binds to 127.0.0.1 only.
It needs no hub token and posts nothing. If the date folder is not there it says "data not rsynced yet"; if the input cannot be read or the output folder is not writable it
says which and stops before downloading. ffmpeg is optional (no clips or video frames without it) and numpy is optional (without it the SIM column is a labelled estimate).
The scripts are unpacked in `~/fsp-native-src`, separate from the training copy.

Or, with the single file:

```sh
python3 native-ingest.pyz ingest /data/shared/field/s01-native/<date>        # or: cd gym && python3 -m native ingest <folder>
python3 native-ingest.pyz score --labels ~/fsp-native/<date>/labelset/annotations.json /data/shared/field/s01-native/<date>/detections.jsonl
```

- Input is read only. The output goes to `~/fsp-native/<date>/` (never inside the input folder; the run refuses that).
- Nothing is uploaded. Raw files, frames and clips stay on the DGX. Review clips are cut without audio unless `--keep-audio`.
- `sh gym/native/build_pyz.sh` builds the single file `native-ingest.pyz`. Python 3.9 or newer.

## What it writes

| file | content |
|---|---|
| `ingest_report.json`, `ingest_report.txt` | inventory (size, sha256), time span per boot_id, gaps, unknown keys, anomalies, counts |
| `timeline.jsonl` | everything merged on (boot_id, mono_s); `wall_utc` only where a synced clock allows it |
| `timeline_unordered.jsonl` | records with no boot_id or no mono_s, left in file order |
| `clip_plan.json`, `clips/*.mp4` | review windows around incidents, alert events and detection bursts, and the clips (if ffmpeg) |
| `labelset/annotations.json` | COCO skeleton, 10 classes, no annotations, `images[].fsp.reviewed=false` |
| `labelset/images/`, `labelset/frames.jsonl` | frames and the provenance of each (source file, sha256, member, boot_id, mono_s, basis) |
| `dataset_card.md`, `dataset_card.json` | card with every source file hash and every frame |
| `ingest.log` | the run log, including each unknown key the first time it was seen |

## Rules the code keeps

- Order is `(boot_id, mono_s)`. Wall time is never used to order. Boots are separate tracks; their order comes from the wall estimate of each boot start where one exists, otherwise the order first seen.
- Wall time is mapped only per boot, from records that carry their own `ts` (which is None before NTP sync) or from an incident manifest with `clock_set: true` and a `trigger_epoch`. Nothing is extrapolated to before the first synced sample. A wall-minus-mono spread above 1 s is flagged.
- Detector output is never copied into the labels. The baseline scorer reads `detections.jsonl` itself.
- Scores are FIELD numbers. They are reported as counts with Clopper-Pearson 95% intervals and are never mixed with simulator numbers. The scorer is a stub (one working confidence, IoU 0.5, no mAP).
- No result of this tool is a safety claim.

## Format assumptions (confirm against the first real files)

| # | Assumption | If it is wrong |
|---|---|---|
| A1 | Names: `seg-<n>-av.mkv` (also `-v`, `-open`), `seg-*.ndjson[.gz]`, `events|status|runs|detections*.jsonl[.gz]`, `*.tar` for bundles. Files may sit in subfolders. | the file lands in kind `other` and is listed, not parsed |
| A2 | Ring lines are JSON objects. The line type is under `type`, `kind`, `stream`, `topic` or `k`, and is one of odom, imu, wheels, battery, lidar, power, sys (aliases such as odometry, wheel, scan are mapped). Payload fields are not interpreted, only counted and logged. | lines without a type go to `ring.header_or_untyped`; unexpected type values are logged |
| A3 | Time keys: `boot_id` (or boot), `mono_s` (or mono, monotonic_s, t_mono, uptime_s, and as a last resort t), wall under `ts` (or wall_ts, timestamp, time, epoch). Wall is an ISO string, epoch seconds or epoch milliseconds. The report counts which mono key each stream used. | records without both boot_id and mono_s go to the unordered file |
| A4 | `mono_s` is one monotonic clock per boot_id, shared by ring, logs, detections and the incident `uptime_s_at_trigger`. | cross-source ordering inside a boot would be wrong; check the backwards-jump and spread warnings |
| A5 | A ring header line, or any line with a boot_id, sets the boot_id for the lines after it in the same file. | lines before it have no boot and go to the unordered file |
| A6 | Detections: `frame_t` is on the same monotonic clock as `mono_s` (an earlier incident export implied it) and is when the frame was captured. The report prints the median of `frame_t - mono_s`. | frame matching to video and labels is off by that offset |
| A7 | Detection boxes sit under `boxes`, `detections`, `dets`, `objects` or `boxes_px`. A box is a dict (class under cls/class/class_id/label/name/category, score under conf/score/confidence, coordinates under xyxy/bbox/box as x1,y1,x2,y2 or xywh or x1..y2 or x,y,w,h) or a list `[x1,y1,x2,y2,conf,cls]`. Coordinates are pixels of `frame_size`, not normalised. | boxes counted as `bad_box`; unknown classes counted as UNKNOWN |
| A8 | Class given as an integer is a 0-based index into the 10-class order: person, person_lying, backpack, handbag, suitcase, dog, car, truck, box, object. A string is matched by name. | class counts and scores would be wrong; confirm against the model metadata first |
| A9 | `frame_size` is `[w, h]`, `{w, h}` or `"WxH"`. | scaling to labelled images falls back to 1.0 |
| A10 | Detections log one line per processed frame, including frames with no objects. | if only frames with objects are logged, keep `--missing-as-empty` off (the default): a frame with no matching line is then skipped, not scored as empty |
| A11 | Incident manifest has `boot_id`, `uptime_s_at_trigger`, `clock_set` (bool), either top level or under `timestamps` (as in an earlier export), optionally `trigger_epoch`, `pre_s`, `post_s`, `files`. `uptime_s_at_trigger` is mono_s at the trigger. The window is `[uptime - pre_s, uptime + post_s]`, default 30 and 15. | the incident gets no window; it is listed with the problem |
| A12 | Alert JPEGs are at most 480x360. Their capture time is not in the file; if the name has no `mono<seconds>`, the frame is placed at the trigger and marked APPROXIMATE. Frames larger than 480x360 are flagged, not dropped. | provenance says approximate; scoring by time needs the true capture time |
| A13 | A bundle may hold more than a manifest and JPEGs (for example a video or ring excerpt). Other members are listed and hashed in the report, never extracted and not used for clips. | |
| A14 | Where a video segment sits on the mono clock is not known from the description. Tried in order: a container tag containing "mono" (strong), a 13 digit epoch-millisecond number in the file name mapped through the boot's clock offset (medium; matches an earlier export), the ring segment with the same counter (weak). The anchor basis is recorded on every clip and frame. | the video is listed as not anchored and the time ranges are still planned |
| A15 | Video is 10 fps (an earlier export was). Frame index in the provenance is `round(offset_s * 10)`. Frames are cut with `ffmpeg -ss` on a re-encode, so the picture is the frame nearest the time asked. | frame index is only informative; the time is the key |
| A16 | An alert event in events.jsonl has a name, type, kind or event containing "alert", or `alert: true`. Alert windows are 10 s before and 5 s after (not UBR's numbers). | alerts are not used for windows; incidents and bursts still are |
| A17 | A detection burst is lines with at least one box, no more than 2 s apart, at least 3 lines, padded by 3 s, split at 60 s. These are review choices, not UBR numbers. | tune with the options in `clips.py` |
| A18 | Gaps are reported above max(5 s, 5 times the median spacing) per stream. Missing segment numbers are reported when the numbers look like a small counter. | |
| A19 | For scoring, boxes in `frame_size` pixels are scaled to the labelled image with one factor per axis (alert JPEGs are a plain downscale, no crop or letterbox). The working confidence default 0.30 is ours, not UBR's deployed threshold. | set `--conf` to the deployed value once known |
| A20 | Odom lives in ring lines of kind odom/odometry/pose. Position is x,y (or px,py, pos_x,pos_y, position_x/y, or under a pose or position object), heading yaw/theta/heading, speed under speed/v/vx/linear_x or twist.linear.x. The keys that matched are recorded in `series.json` keys_used and shown as ASSUMED in the replay. Units are metres and radians in a local odom frame. The replay uses positions only and derives its own speed over a 1 s window. | no path in the replay for that boot (the CLI says so); fix the key tuples in `series.py` |
| A21 | Battery or power lines (kind battery/power/bms) carry voltage V under v/volt/voltage/pack_v/battery_v and current A under a/amp/current/pack_a. Positive current is discharge. Energy is the integral of V times A, shown as a signed Wh and labelled ASSUMED. | the battery chart is empty or the energy sign is flipped; the replay prints the signed value so a flip is visible |
| A22 | The replay stand-in fence is the convex hull of the real path plus 20 m. It is not the real fence. Ground is uniform paving in the sim run. Both are labelled ASSUMED and decide the coverage numbers. | coverage and expected-alert numbers are only comparable between runs on the same stand-in |

Known gaps in this version: ring payloads are read only for odom and battery V/A (A20, A21), not IMU; no frame-accurate video
index (needs the real container timestamps); no audio handling; no mAP; the incident bundle's own video is not read.

## Replay (post-patrol, one HTML per boot)

`replay` turns ingest output into one self-contained HTML per boot (`<out>/replay/replay-<boot>.html`). All data is inlined, there are
no network calls, no fonts, no map tiles, no GPS and no site name. Nothing is uploaded. Open it on the DGX or copy the file to a laptop.
The page can hold base64 video and thumbnails, so treat the file like the raw data it was built from.

    python3 native-ingest.pyz ingest /data/shared/field/s01-native/<date> --replay      # ingest, then replay at the end
    python3 native-ingest.pyz replay ~/fsp-native/<date>                                # replay only, from ingest output

What it shows (every block carries a label: FIELD = from the robot files, SIM = from the simulator, ASSUMED = a format or stand-in assumption):

1. Path in the odom frame, origin shifted to the boot's first odom sample, coloured by time; alerts and incidents as markers; detection bursts as class coloured marks at the robot position of the burst.
2. Scrubber (drag, arrow keys, or `#t=<mono_s>` in the URL): nearest alert JPEG or review clip, detections at that moment (boxes drawn only when the frame time is known; an alert JPEG placed at the trigger is APPROXIMATE and gets no boxes), battery V and A, speed from positions, stops (red) and odom gaps (grey).
3. FIELD vs SIM table: lap time, route length, mean moving speed, stops, energy per km, alerts in this run, coverage of the stand-in fence, detection bursts.
4. Assumptions block listing what was guessed.

Simulator side. The simulator in `fsp_patrol/` takes a site plan plus a policy, not a route, so it cannot replay an arbitrary route as is.
What the replay does instead: snap the real track to the sim's 15 m node graph, run a route-following policy through the sim's own physics for 30 seeds
(batch A at the real duration for lap, energy and stops; batch B at 7200 s for rates, coverage, detections, false alerts), on a stand-in fence and uniform ground (A22).
It needs numpy and the `fsp_patrol` folder; the folder is found from `--sim-dir`, `$FSP_PATROL_DIR`, or `~/fsp-gym-src`, `~/fsp-field-src`, `~/fsp-gym-post`, `~/fsp-ubr`.
Without them the SIM column is plain arithmetic on the stand-in fence and is labelled SIM-ESTIMATE (no simulation was run).
Cannot do: know the real fence, ground, buildings or slopes; follow the route closer than the node spacing (snapping error up to about 10 m); model camera frames, so detection bursts have no SIM counterpart; say anything about safety.
Distance across an odom gap is a straight line over the gap, so it is a lower bound.

## First real run: what to check

1. `ingest_report.txt`, section UNKNOWN KEYS: the real field names. Map the real names into `parsers.py` (the key tuples at the top).
2. `detections.frame_t_minus_mono_s` and `videos[].anchor`: confirm A6 and A14 before trusting any clip time.
3. `model_sha256` list: one value per deployed detector; the baseline score must name it.
4. Open two clips and two frames by hand and compare with the boot and mono_s in `frames.jsonl`.

## Moving into robot-gym

Copy `gym/native/` and this file. Nothing else is needed. The shared scorer in the repo's `gym/detscore.py` is intentionally not
imported; swap `score.py` for it when the folder lands next to it.

## Incident 0027 eval (2026-12-10)

`gym/native/eval_incident.py` evaluates one incident bundle (detector output,
motion, bundle integrity) and writes `docs/native-eval-0027.md` plus the field
calibration `docs/native-eval-0027-calibration.json` -- aggregate numbers only,
no frames, no video, no raw telemetry. Human labels for the sampled frames live
in `docs/native-eval-0027-labels.csv` and are the `--labels` input that
reproduces the recall numbers. Run it with:

    python3 gym/native/eval_incident.py <bundle-dir> --out <dir> --labels docs/native-eval-0027-labels.csv
