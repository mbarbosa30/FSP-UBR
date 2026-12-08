# Robot compatibility and onboarding

FSP integrates as a **read-only shadow observer**. It does not publish ROS motion commands, replace navigation, operate brakes, change patrol orders or use its own OTA to update UBR software.

## Capability contract

Each robot supplies a versioned `fsp.robot-capabilities/0.1` JSON manifest. Start with `edge/robot-capabilities.example.json` and fill it from measured device values. Run:

```sh
python3 -m edge.preflight --manifest /etc/fsp/robot-capabilities.json --out preflight.json
```

The report has three states:

- **BLOCKED**: a required interface, inference runtime or safety invariant is missing.
- **CANDIDATE_NEEDS_ON_DEVICE_VALIDATION**: the interface is structurally compatible, but its model/runtime/resource budget has not been validated on that hardware.
- **READY**: the manifest includes complete measured on-device performance, memory, kill-switch, reconnect and operator-approval evidence tied to a specific model hash.

A successful static preflight is not a hardware certification. Do not mark the device READY by copying another robot's measurements.

## Supported input adapters

- Video files for offline replay and bench validation.
- HTTP MJPEG with JPEG frames. When the source provides no capture timestamp, the edge labels timestamps as arrival time.
- ROS 2 `sensor_msgs/CompressedImage` through the subscribe-only bridge. Distribution/topic compatibility still needs an end-to-end check on the specific robot.

Other transports (RTSP, GigE, USB SDKs, thermal, stereo depth, lidar/radar) need explicit adapters and tests before they can be called supported. They are not inferred from a similar camera.

## What must be measured per robot

1. **Identity and platform:** manufacturer/model, CPU architecture, JetPack/L4T, TensorRT, GPU architecture, shared memory and thermal/power envelope.
2. **Sensors:** transport, encoding, resolution/FPS, capture timestamp semantics, camera frame ID, intrinsics, stereo eye selection, lens height and pitch. Unknown calibration stays null.
3. **Runtime:** ONNX Runtime providers, model hash, decoder and input size; measured latency, FPS, peak memory and thermal throttling on the device.
4. **Operations:** kill-switch response, bounded reconnect after network loss, storage/retention, clocks, and operator-visible health.
5. **Safety:** read-only permissions, no ROS command publisher, no automatic model activation, explicit robot-owner approval for every install or service restart.

## Model compatibility matrix

| Layer | Portable contract | Must be validated on the target |
|---|---|---|
| Input and pre-processing | frame format, resize/normalisation, timestamps | camera calibration, decode load, clock offset |
| PyTorch checkpoint | training/evaluation reference | not a robot runtime artifact |
| ONNX | model graph + decoder/labels + input size | ONNX Runtime provider, operators, latency, memory |
| TensorRT engine | engine tied to explicit platform facts | exact GPU architecture, TensorRT/L4T and FP16/INT8 parity |
| Shadow service | read-only logs, kill switch, retention | process supervision, resources, reconnect and recovery |

A TensorRT plan is not a universal robot model. Keep ONNX as the exchange format, build target-specific engines on the target device, and run parity against the same frozen labelled set before that engine is accepted.

## Current support boundary

FSP's edge source adapters and capability preflight are software interfaces, not proof that arbitrary robots are ready. The current edge system remains a laptop-tested skeleton until it has been run under supervision on each exact hardware/software combination. FSP's OTA CLI remains disabled until a trustworthy robot-originated dock/idle interlock exists. No robot is changed by the preflight.
