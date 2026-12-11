# Frozen audio replay — offline SIM only

From the root of an isolated copy with NumPy, PyTorch and pytest already available:

```sh
OMP_NUM_THREADS=1 python -B -m pytest -p no:cacheprovider -q -rs fsp_audio/tests/test_site_replay.py
OMP_NUM_THREADS=1 python -B -m fsp_audio.site_replay \
  --checkpoint "${CHECKPOINT:?set to a trusted local best.pt}" \
  --threshold "${EXPERIMENT_THRESHOLD:?choose an experimental ACCDOA threshold}" \
  --seed 7 --episodes 2 --out "${REPLAY_OUT:?set a dedicated output directory}"
```

Tests generate a temporary checkpoint and synthetic fixtures; a skipped Torch test does not verify inference. The CLI requires `fsp_audio.train`’s `best.pt` with ordered `classes`, `model`, `mean` and `std`, not `last.pt`. The threshold is required, never tuned, installed or read from an evaluation report.

Each episode is a five-second procedural `scenes.make_clip` render (16 kHz, four channels, freefield). Seeds increment from `--seed`, alternating event and background requests. Frozen CPU inference uses the SIM feature precision, saved normalization and `metrics.decode`. Repeating the command re-renders audio and reuses predictions only when the full waveform, checkpoint, code, versions and per-episode settings match.

- `predictions.jsonl`: one row per episode. `frames[].t_s` is the frame centre in seconds from clip start (0.05 through 4.95). Arrays follow `classes`: `scores` are ACCDOA lengths, not probabilities; `active` is alarm-filtered; `azimuth_deg` is counter-clockwise from array front. Ignore inactive bearings.
- `labels.jsonl`: separate simulator manifests and frame truth. Join by `episode_id` and `audio_sha256`; align by frame index.
- `run.json`: settings, checkpoint and source digests, episode fingerprints, cache hits and limitations. Reuse of the output directory replaces these three files; `cache/` retains predictions only.

These are independent synthetic clips, not synchronized site episodes, field measurements, calibrated alert times or online trainer inputs. No recordings, clip banks, network or training are used by replay. Separately, `data.render_split` now fingerprints `bank.json` and the split’s referenced clip bytes when an open bank is supplied; previous bank-backed renders need one refresh.
