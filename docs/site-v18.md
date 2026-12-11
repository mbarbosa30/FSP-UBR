# Site response v18 · SIM

Question: can a site policy get visual evidence to a person sooner than a written rule, within a false-notification budget? The robot still follows a shielded patrol loop. An acknowledgement is a simulated operator response, never a field measurement.

## Reproduce locally

Use a source checkout with NumPy, PyTorch and pytest. From the repository root:

```sh
export CUDA_VISIBLE_DEVICES="" OMP_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1
python -B -m pytest -q -rs fsp_patrol/test_site_runtime.py fsp_patrol/test_site_metrics.py fsp_audio/tests/test_site_replay.py
node --test web/assets/site-run.test.mjs
python -B fsp_patrol/site_eval.py --arm all --sites 100
python -B fsp_patrol/train_site.py --iters 1 --eps 6 --seeds 0 --out "$(mktemp -d)"
```

The last command is a plumbing check, not a trained result. Even a one-step run checks all 100 development sites. For a full experiment use `--iters 120 --eps 16 --seeds 0,1,2` with a fresh directory. Each seed gets a new actor, critic and optimizer. Reusing a nonempty directory is rejected.

`--publish` explicitly sends public SIM metadata, progress and aggregate results to the configured hub. `--attest` writes a local manifest, link and hash-chain entry; it signs only with an existing configured signing key. A verified chain alone does not mean a signed run. Neither option authorizes deployment. Per-episode results and model weights stay local.

## Score and selection

- Each seed has six episodes: drone, fence, degraded communications, sub-GHz, overlapping cases and noise only. The overlap has two required cases. Count missing observations as misses. Pool by required case, not by night. Measure from each case's onset, independent of when the first cue arrived.
- `eyes30` requires visual evidence by 30 s. `review` additionally requires delivery of a page linked to that evidence by 60 s. A queued action is not delivery. Acknowledgement is later and separate. `both` requires timely evidence for both overlapping cases.
- **ASSUMED gates:** complete panel, no stranded robots, at least 90% quiet empty nights, at most 0.1 unmatched delivered pages per site-hour separately on empty and active nights, at least 50% timely reviews overall and at least one in each active family. Every action incurs its configured cost even if a page remains queued.
- Selection uses 400–499 at iterations 0, 40, 80 and the last iteration for a 120-step run. Rank eligible checkpoints by eyes30, review, both, then lower cost. Repeated selection is not independent evidence.
- Freeze and recheck the selected files for all seeds before evaluating 7100–7199. With no eligible checkpoint, `test` stays null and the final panel is skipped. Never tune on the final panel; reserve a fresh panel if it informs development. `results.json` includes per-seed outcomes, including failures. A clear eyes30 gain requires passing the test gates and a strictly positive lower endpoint of the paired 95% interval versus the hand rule. The 2,000 bootstrap resamples use whole site seeds across all families. These intervals do not estimate training-seed variance. `release` stays false.

## Development controls

SIM, 100 sites per family, 600 required cases per controller. The written rule reached 35.0% eyes30 and 21.7% timely reviews. It generated 8.814 unmatched pages per active hour despite 100% quiet empty nights. The evidence-first scheduler reached 37.0% on both measures. Neither qualified. A silent controller reached 37.2% eyes30 and zero reviews. Always paging produced 1.39 false pages per empty hour. Invalid estimates produced zero fixed-camera confirmations.

These are development checks, not a final learned comparison. The earlier 93/100 used a different scenario and scoring procedure. All arms now use three robots; `one` enables a single ear. The fixed posts are still staged for the scenario. Sites have scripted onsets, sensor probabilities, visibility assumptions, operator delays and costs. A new random seed does not establish transfer to a new site distribution or robot body. The [frozen audio replay](audio-site-replay.md) uses independent synthetic clips; it is not the site's online sensor.

## Replay and run status

Rebuild the static example with `(cd web/sim && python -B ../../fsp_patrol/site_eval.py --replay 400 --export-replay)`. Open `/sim/site-replay.html` on the web server. It compares two controls, not learned weights. The timeline is relative to first onset, covers at most the first 120 seconds after onset, and the result rows use the entire episode. The page exports no positions or recordings.

The homepage reads anonymous public run metadata. It separates training step from the latest selection point and restarts curves for each seed. The older v17 curve uses a different clock. Machine-wide GPU samples do not identify a job. A run marked finished can still have zero qualifying checkpoints.
