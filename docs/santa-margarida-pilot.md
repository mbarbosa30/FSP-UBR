# Santa Margarida field handover

[Field status and operator steps (Português)](https://fsp-ubr.marco-149.workers.dev/field/?lang=pt) · [Session format](https://fsp-ubr.marco-149.workers.dev/field/spec/)

## Prepare the receiver and rover

On the DGX, use the receiving account with write access to `/data/shared/field`.

```bash
curl -fsSL https://fsp-ubr.marco-149.workers.dev/get/gym.sh | FIELD_WATCH=1 bash
```

The installer prepares the directories and a ten-minute processing schedule. Run the exact rover command the DGX prints. Authorize the rover's SSH key and run `fsp-check` to inspect its streams and connection. The DGX can receive files locally before hub credentials are configured. With credentials, it also posts aggregate status. Raw captures stay on UBR machines.

## Collect a session

Check `fsp-record status` first. Automatic motion capture closes its own sessions after 15 idle minutes. For manual collection, start once and close at the end.

```bash
fsp-record start --site S01 --note "Santa Margarida"
# At the end of the session
fsp-record stop
```

On a new installation, a closed session waits for an idle recorder, confirmed charging and unmetered Wi-Fi or Ethernet for full transfer. An existing power override may allow transfer while power is unknown. The timer checks every five minutes. A heartbeat confirms connectivity. Check for a verified session and inspect the DGX session report for actual duration, sensor coverage, gaps and usable video.

## Mixed human and autonomous driving

Continue the same recording through a handover. On the DGX open `fsp/pilot-review.html` inside the received session. The elapsed-minute view shows measured speed, discharge power, reported battery voltage, available memory, sample counts and retained clip links. Voltage alone cannot establish energy consumption. Missing measurements remain blank.

After the shift, mark confirmed intervals in elapsed seconds from a control log, video or operator recollection. Select the evidence source. Unmarked time remains unknown. Starting the recorder or issuing a route from the ground station does not identify who drove each interval. Export the review JSON to the session’s `fsp/` directory and reopen it there for later review. The file records the source digest and whether the session was reserved for evaluation. This is a review designation, not an automatic training split.

## Shadow and offline review

Check the current release status on Field. When the package is available, run `fsp-shadow pull && fsp-shadow bench` on the idle rover. The Jetson benchmark measures engine performance. During recording, check `fsp-shadow status` for increasing frame counts and confirm timestamped outputs on the DGX. Shadow only logs observations. Capture can proceed while the model package is pending.

Keep the rover's deployed camera resolution and frame rate in the session record. Review alert-triggered and random clips offline, retaining the reason each was sampled. Operator tags are optional. Inspect clock alignment before matching streams. For false alarms per hour, retain alert counts, review coverage and observed duration. For paired recall, retain both models' outputs on the same reviewed frames, including empty detections, version identifiers and independently labelled positives. Alert timestamps alone support event review.

## Choose the next training experiment

Review session integrity and missing streams first. Compare sensor cadence, energy and video coverage with the assumptions used in simulation. Test capture and inference costs on the real device. Reserve complete sessions for evaluation before tuning thresholds. Report field counts, observation time and uncertainty alongside each estimate. Keep simulator results and field measurements labelled separately.

### Comparing a time-aligned simulation

Open **Compare a simulator prediction** in the local review and load a JSON file with schema `fsp.sim-minute-prediction/1`, the report’s `source_manifest_sha256`, a `run_id` and a `minutes` array. Use unique elapsed `start_s` values (0, 60, 120, …). Each row can include median absolute `speed_mps`, median `discharge_w` (negative while charging), median status `voltage_v` or minimum `min_memory_mb`. Preserve the same observed route, start time and bin definitions. The view reports the number of matched minutes and mean absolute error for the selected signal. For held-out evaluation, freeze the prediction before inspecting the measured trace.
