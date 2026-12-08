# Santa Margarida pilot handover (2026-12-09)

Practical notes for the UBR team and the next full FSP training run on the DGX.

## Current status (8 Dec 2026)

- Full training pipeline is live and self-installing on the DGX.
- Latest detector package is built and ready at `~/fsp-field/models/current` on the DGX (mAP50 0.818 on the shared held-out set). ONNX export works; the Jetson must build its own TensorRT FP16 engine.
- Field recorder (`fieldkit/rover`) is read-only: it never publishes, never opens the camera device, and never sends commands.
- Shadow mode is ready to sit beside UBR's detector and only log.
- All public hub numbers remain SIM until labelled field data exists.

## Camera operating point

Francisco confirmed the low-resolution / low-FPS video is intentional: it saves compute, and the current training shows limited cost/benefit from more pixels or frames. The training distribution is calibrated to this regime. Do not expect the model to outperform the camera's actual delivery.

## Pilot checklist (on the rover)

```bash
# once
curl -fsSL https://fsp-ubr.marco-149.workers.dev/get/rover.sh | sudo bash
sudo nano /etc/fsp-rover.env          # robot id + DGX destination
fsp-check
fsp-shadow pull && fsp-shadow bench   # builds TensorRT and measures speed on this Jetson

# during the pilot
fsp-record start --site S01 --note "Santa Margarida pilot"
# tag every walk-in, false alarm, miss, stuck, surface, weather
# do a sync clap in camera view at start and end
fsp-record stop
# plug in; upload happens automatically when charging + on Wi-Fi, or run fsp-upload
```

Raw data stays on UBR machines. Only aggregate FIELD numbers ever reach the private hub page.

## What the next full DGX run should do

1. **Measurement first** — finish the yardstick fixes (shielded baselines, proper confidence intervals, telemetry that can recompute detection, real comms-loss behaviour, consistent site layouts) before scaling maps or adding more Isaac rendering.
2. **Consume field sessions** — once Santa Margarida sessions land on the DGX, feed `nav_obs`, measured false-alarm rates, and labelled frames into the pipeline.
3. **Stay calibrated to the real camera** — keep the training distribution matched to the intentional low-res / low-FPS operating point unless a measured detection/energy delta at a higher sustainable point is shown.
4. **Isaac / Santa Margarida twin** — once Isaac Sim 6.2 access is available on the DGX, render detector frames from the real-site twin (headless, stays on the DGX).
5. **Audio** — still SIM-only. A real mic array (or measured DoA) remains high leverage but is not required for this vision pilot.

## After the pilot

On the DGX:
```bash
# sessions appear under /data/shared/field/incoming/
# gym/field_session.py produces nav_obs, divergence reports, and labelling queues
```

Then decide, with the new field numbers in hand, whether the next full run is a measurement run or a scale-up run.
