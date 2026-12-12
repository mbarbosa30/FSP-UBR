# Wide training · v21 SIM development

The next campaign is [wide v22](wide-v22.md). This page is the finished v21 run.

Use `gym/wide.py` for the new campaign. It **checks only** unless `--execute` is present. Nothing here publishes to the registry, deploys weights, contacts robots, reads a private site or selects a release. The legacy `FSP_FULL` installer runs a different pipeline.

## Run from the repository or a freshly unpacked gym

Use an isolated checkout and an already provisioned Linux environment. The DGX checks used `~/fsp-gym/bin/python`. Keep output outside the source tree and separate from the input dataset. No tokens are needed. Do not run a second campaign on the same GPU.

```sh
PY="$HOME/fsp-gym/bin/python"
WORK="$HOME/fsp-wide-v21"
"$PY" -B gym/wide.py --profile smoke --out "$WORK/smoke" --workers 4
"$PY" -B gym/wide.py --profile smoke --out "$WORK/smoke" --workers 4 --execute
```

This runs a **17-stage CPU smoke** with real small model updates, navigation, all nine control arms, a generated paired fixture, a two-seed joint pilot, receipt verification, a small hardware/strategy screen, and both route-transfer studies. It does not train or export RF-DETR. A short pilot cannot qualify. Smoke needs NumPy, SciPy, Torch, Pillow and PyYAML. Keep at least 2 GiB free.

For a wide campaign, choose a development-only seven-class SIM COCO dataset and a trusted local RF-DETR Small initialization. Verify training rights, initialization lineage and absence of benchmark contamination independently. Do not use a field dataset, a private site, or a sealed customer acceptance panel. The initial weights are loaded by the detector library as trusted input. A content hash alone does not establish trust.

```sh
# Optional when the original has cross-split near copies. Always use a new path.
"$PY" -B gym/wide_data.py --source "${SIM_COCO:?SIM source required}" --out "$WORK/clean"

# Read-only preflight. Replace DATA with a clean, strictly audited SIM folder if one already exists.
DATA="$WORK/clean"
INIT="${RFDETR_SMALL_PTH:?trusted local initialization required}"
"$PY" -B gym/wide.py --profile wide --data "$DATA" --initial "$INIT" --out "$WORK/study" --workers 6
```

The dataset preparer copies only declared images and recognized sidecars. It removes cross-split near copies from training/validation in the **copy**, verifies the test files and fingerprint, and requires a strict audit. It neither repairs missing provenance nor certifies the representativeness of the data. Review the `wide-input.json` counts before accepting a different mix. The 11 December check found 51 cross-split clusters in a 3,271-image synthetic source. The new copy passed with 2,623 images after removing 529 training and 119 validation examples. The original remained unchanged; the 216-image test fingerprint stayed `1b37b9b083b4…`. A separate 5,537-image dataset also passed the strict check.

The wide plan requires CUDA in PyTorch and ONNX Runtime, an unoccupied GPU reported by `nvidia-smi`, the detector and export packages, and a writable volume with at least 64 GiB free. That is a floor, not a guarantee: budget space for all requested inputs, intermediates and recovery. Preflight does not load the detector, establish model quality or guarantee that all backends will train successfully. The launcher never installs missing libraries. When ready for a long run, use the same command with explicit execution:

```sh
"$PY" -B gym/wide.py --profile wide --data "$DATA" --initial "$INIT" --out "$WORK/study" --workers 6 --execute
```

## What the 46 stages cover

1. Navigation cost learning and nine control arms, including camera-only, single-array, muted sensors, silence, constant notifications and invalid estimates. Negative controls and missing sensor-path coverage can stop the campaign before the expensive stages. The ear-layout stage then compares robot ears with proposed microphones on the posts that are already installed, on the same worlds and seeds. Located alerts are split by crossing versus loudness band, and by quiet, normal and loud.
2. Strict dataset audit, RF-DETR Small training and evaluation at 512, ONNX export and full test-split parity on the GPU. Only matching class order, test and checkpoint identities can continue.
3. Full procedural SELDNet audio training and evaluation, followed by the [paired vehicle fixture](inspection-replay.md) using both frozen checkpoints. Fixture agreement measures adapter behavior, not accuracy. No model is installed as a live sensor. The supplied thresholds are experimental. External stress corpora stay separate.
4. Three patrol seeds with the learned navigation prior and body and terrain variation. The collector requires exactly the requested seed set. The patrol, site and robot learners use **simulated sensor probabilities**, not detector test scores as training targets. The new vision and hearing runs connect through replay, not through a claim of end-to-end policy training.
5. Three joint site/motion seeds, each with 120 updates of 12 shifts. Each control and evaluation covers 100 development sites × six scenario families. Separate site-only, movement-only, memory-off and audio-message-muted comparisons isolate component contributions. Each pilot and wide run has its own weights. A process finishing with zero eligible seeds remains a failed model qualification.
6. The 27-cell scheduler screen crosses three profiles (reference, UBR proxy, compact rover), three route strategies (loop, mixed, coverage) and fleets of 1, 3 and 6. It covers ordinary and rough terrain, lighting, weather, faults, multiple simultaneous jobs, communications variants and quiet shifts. These cells are **scheduler controls**, not 27 independent learned policies. The walker and private acceptance sites remain outside selection.
7. [Route transfer and physical-unit handoff](site-v20.md), with separate calibration, development and donor sites. These forecast studies measure a different outcome than the response policies.

## Timing and evidence

`FSP_SHIFT_VERSION=21` is set by the launcher for its children. The original standalone shift CLI defaults to v19. In v21 a shared simulated sampling clock is independent of graph arrivals. Transit positions interpolate along an edge; the planning state still commits only at arrival. Visibility is approximated at a graph node. Capture groups have bounded time spread and reject future/stale data. Visual history is indexed by the reporting device type or mobile source, not by a hidden case ID. Sensor counts and receipt, expiry, queue and notification outcomes remain separate. This is not a measured physical sensor configuration.

Check `progress.json` for local stage, completion list, Unix heartbeat and exit state. Child output is in `logs/`. `shift/progress.json` and each seed’s `history.json` distinguish rollout, validation and comparisons. `recipe.json` records pinned inputs and command arguments and may contain local paths: **never publish the run directory**. Hash receipts are local and unsigned. A completed `summary.json` is not a release verdict. The observatory's historical registry, frozen v19 response report and v20 transfer report are separate from these local jobs.

With an interrupted campaign use the identical command plus `--resume`. Completed stages are revalidated. Only the joint trainer can resume midway from optimizer snapshots; verification can be repeated. A partial non-resumable stage, changed recipe or altered receipt requires a new output directory. Preserve the old evidence. No release package is built.

## Launch check · 11 December 2026

The DGX CPU ran all 17 smoke stages from a clean archive extraction and rechecked the 17 receipts on resume. Both pilot seeds were ineligible. The final seed-zero pilot recorded 369 decisions following audio, including 17 with multiple receivers. Its message-muted control recorded zero audio decisions. In a separate 20-site scheduler probe, 58 of 1,606 audio decisions had multiple receivers and 18 of 127 visual receipts had prior device history. That probe still delivered **zero timely notifications**. These checks establish that the input paths run, not that they improve the policy.

The 45-stage wide **preflight** passed with the isolated 2,623-image development copy and a byte-verified local SIM checkpoint. The full GPU campaign was not executed. Check that the unpacked download contains `gym/wide.py`, `gym/wide_perception.py`, `fsp_patrol/observation_clock.py` and `edge/synth.py` before launch; an older bundle is not the v21 recipe.
