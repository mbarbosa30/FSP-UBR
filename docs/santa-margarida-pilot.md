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

## Shadow and offline review

Check the current release status on Field. When the package is available, run `fsp-shadow pull && fsp-shadow bench` on the idle rover. The Jetson benchmark measures engine performance. During recording, check `fsp-shadow status` for increasing frame counts and confirm timestamped outputs on the DGX. Shadow only logs observations. Capture can proceed while the model package is pending.

Keep the rover's deployed camera resolution and frame rate in the session record. Review alert-triggered and random clips offline, retaining the reason each was sampled. Operator tags are optional. Inspect clock alignment before matching streams. For false alarms per hour, retain alert counts, review coverage and observed duration. For paired recall, retain both models' outputs on the same reviewed frames, including empty detections, version identifiers and independently labelled positives. Alert timestamps alone support event review.

## Choose the next training experiment

Review session integrity and missing streams first. Compare sensor cadence, energy and video coverage with the assumptions used in simulation. Test capture and inference costs on the real device. Reserve complete sessions for evaluation before tuning thresholds. Report field counts, observation time and uncertainty alongside each estimate. Keep simulator results and field measurements labelled separately.
