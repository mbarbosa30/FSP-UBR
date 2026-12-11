# Vehicle inspection replay — offline SIM evaluation only

This compares **vehicle sound** with **vehicle visibility** at 50 instants in one generated five-second plant-yard scene. It reports where two frozen models agree or disagree. Agreement does not establish that the same vehicle produced both signals, and silence is not proof that a yard is clear. There is no machinery-fault diagnosis or drone classification.

The repo's audio-only `site_replay` clips and camera-only renders are not synchronized pairs. Don't zip unrelated samples by seed or file order. Use the shared smoke fixture below or export a new pair from a **single generated scene and clock**. No private or field media, training, threshold search, policy integration, network access, or shadow/deployment qualification belongs in this lane.

## Run locally

From the repo root with Python 3.11 and dependencies already present. `generate` needs NumPy and Pillow. `replay` also needs PyTorch with `weights_only` support, PyYAML and ONNX Runtime with its CPU provider. Both output directories must be new.

```sh
work="$(mktemp -d)"
python -B -m fsp_audio.inspection_replay generate --seed 7 --out "$work/pair"

OMP_NUM_THREADS=1 python -B -m fsp_audio.inspection_replay replay \
  --manifest "$work/pair/manifest.json" \
  --checkpoint "${CHECKPOINT:?trusted local audio best.pt}" \
  --detector "${DETECTOR:?trusted self-contained RF-DETR ONNX}" \
  --classmap "${CLASSMAP:?verified ours-7 or det10}" \
  --threshold "${AUDIO_THRESHOLD:?experimental ACCDOA threshold}" \
  --min-score "${VISION_THRESHOLD:?experimental score floor}" \
  --out "$work/eval"
```

`generate` uses one service-vehicle pass interval to drive `edge.synth.render` and `fsp_audio.sources.vehicle` through `scenes.render_point` above procedural transformer hum. The vehicle moves left to right in the image and along decreasing array y. The blue rectangle is a **symbolic test fixture**, not realistic vehicle imagery or a calibrated camera projection. A real detector may never fire. Use this for plumbing, timing and regression checks, **not** accuracy estimates.

`replay` has no stub fallback:

- `site_replay._load` verifies the ordered SELDNet classes, weights and feature statistics in `best.pt`. `_predict` uses the frozen CPU model and existing feature precision, normalization and alarm filter. Only its `vehicle` channel is used. `--threshold` is in `(0, sqrt(2)]`; ACCDOA length is not a probability.
- `edge.detectors.OnnxDetector` runs the RF-DETR squash/ImageNet preprocessing and decoder on CPU. Use a fixed square `[1,3,S,S]` input and named `dets [1,Q,4]`, `labels [1,Q,C]` outputs. `--classmap ours-7` uses the `vehicle` channel of `gym/classmaps/ours-7.yaml`; `det10` takes the stronger of `car` and `truck` in `gym/classmaps/det10.yaml`. `--min-score` is in `(0,1]`. Only add `--unused-last-logit` if the export explicitly has one extra unused trailing channel. No automatic class-offset selection. **Verify zero-based channel order against the export beforehand**: matching widths alone do not establish class semantics. A model with a different vocabulary is unsupported.

## Generated-pair contract

One UTF-8 `manifest.json` per scene. Exactly the fields shown below; `frames` is shortened here. Replace the digest placeholders with lowercase SHA-256 of each complete file, not of the decoded samples or pixels.

```json
{
  "schema": "fsp.inspection-pair/0.1", "label": "SIM", "source": "generated",
  "split": "evaluation", "task": "vehicle", "clock": "sim_ms",
  "scene_id": "sim-0123456789abcdef",
  "audio": {
    "scene_id": "sim-0123456789abcdef", "start_ms": 0, "end_ms": 5000,
    "geometry": "xvf3800", "file": "sim-0123456789abcdef.wav", "sha256": "<wav digest>"
  },
  "frames": [
    {"scene_id": "sim-0123456789abcdef", "t_ms": 50, "file": "sim-0123456789abcdef-0050.png", "sha256": "<png digest>"}
  ]
}
```

- Use an opaque `sim-` plus 16 lowercase hex digits, identical in every record. Files are regular, non-symlink siblings of the manifest with those exact names: `<scene_id>.wav` and `<scene_id>-<four-digit-t_ms>.png`.
- Audio is `[0,5000)` ms: 80,000 sample frames of interleaved 16 kHz PCM16 WAV in the four-channel `xvf3800` preset order. Exactly 50 single RGB PNGs are required at integer frame centers `50,150,…,4950` ms. No gaps, duplicate keys/times, sorting, resampling, clock offsets, drift tolerance or nearest-neighbor substitution.
- The producer must guarantee common origin, clean pixels without overlays, generated-only media and separation from training. Hashes detect byte changes relative to the manifest; they cannot verify a producer's assertions or detect a deliberately re-labeled scene. Never adapt a field recording by changing its label.
- Keep truth outside the manifest. The generator writes `labels.json` separately with the scene ID, manifest digest, seed and nominal half-open vehicle interval `[vehicle_start_ms,vehicle_end_ms)`. Replay never opens it. Only PCM and RGB reach the respective models. To compare the fixture after replay, match `scene_id` and `manifest_sha256` against `run.json`'s `config`, select rows with the run's `fingerprint`, then check whether `t_ms` falls in the interval.

## Read the evaluation

`decisions.jsonl` contains one row per observation. `t_ms` is the sensor **frame center**, not the time of the decision. `audio_score` is vehicle ACCDOA length and `audio_active` is the alarm-filtered result, so it need not equal a per-frame threshold check. `vision_score` is the strongest returned vehicle score (null if absent); `vision_active` applies the detector floor. `decision` is `both`, `audio_only`, `vision_only` or `neither`. No annotations, raw media, bearings or other model classes are emitted as decisions.

The replay schedules **one serial CPU worker** in input-ready order. Inference durations are measured with a monotonic host clock and rounded up to milliseconds. Each `vision_available_ms` is `max(t_ms, previous finish) + vision_inference_ms`, including PNG decode and detector preprocessing/inference/decode. Audio starts at `max(5000, last vision finish)` and finishes after PCM conversion, feature extraction, SELDNet and decoding. Every `audio_available_ms` is that same finish time; `available_ms` is the later of the two results. Even the 50 ms observation cannot produce a joint decision before the entire audio window and both inferences finish. These are simulated evidence-availability times, not measured online emission latencies. They exclude model load, disk access, hashing, bookkeeping and output writes. Host load affects them.

`run.json` records the counts, schedule, effective thresholds and filter settings, manifest and model digests, class map, source hashes, runtime versions and `decisions_sha256`. Each row's `fingerprint` identifies the input/configuration, not a timing sample. Counts describe evidence, not precision, recall or validation of a real inspection.

## Test without downloaded assets

```sh
OMP_NUM_THREADS=1 python -B -m unittest -v fsp_audio.tests.test_inspection_replay
```

The standard-library tests generate PNG/WAV pairs and stub model outputs to exercise rejection, label separation, provenance and timing including a slow-detector queue. NumPy and Pillow enable the paired-render test. With the full replay dependencies plus `onnx`, an additional test generates a constant-output ONNX graph and a temporary SELDNet checkpoint and runs both real CPU adapters. Skips are not evidence of inference; even the full suite does not evaluate trained weights.
