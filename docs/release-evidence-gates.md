# Release evidence gates

FSP separates candidate development, independent acceptance, runtime parity and robot readiness. Passing one gate does not imply passing the next.

## Dataset freeze

Before training or acceptance scoring, freeze the dataset and preserve:
- a dataset card describing source, label state, licensing/privacy scope and split rule;
- per-image manifest rows with pixel SHA-256 and stable scene/session identity;
- non-empty train, validation and test splits;
- scene/session disjointness and exact-pixel duplicate checks;
- pHash near-duplicate checks across splits;
- a reproducible test-set fingerprint.

Run the strict gate with:

```bash
python gym/dataset_audit.py --data /path/to/frozen-coco --strict
```

A missing required artifact or a failed/unavailable pHash check is a failure, not a warning.

## Model selection versus acceptance

- Train data is used for gradient updates.
- Validation data is used for early stopping, checkpoint selection and hyperparameter tuning.
- A development benchmark may be used for repeated architecture/model comparisons.
- The sealed acceptance benchmark is used only for independent release evaluation at controlled milestones.

Do not repeatedly choose a model, threshold, architecture or preprocessing variant by maximizing the same acceptance-set score. Once a result informs a design choice, that benchmark is development data for that decision process and must not be presented as an untouched acceptance result.

The deployment packager accepts one explicitly selected run. Selection must be documented as having been made using validation/development evidence before the sealed acceptance score is consulted.

## Export parity

Run parity on the complete frozen test split:

```bash
python gym/parity.py --run /path/to/run --data /path/to/frozen-coco --res 512
```

The parity report schema `fsp.parity/0.3` records:
- test-set SHA-256 and scorer version;
- total test images and images actually compared;
- requested sample limit;
- `full_test_set` and required backend verdicts.

A `--limit` run is diagnostic only. It must not produce a release PASS. ONNX must pass on the full test split for the exact package input size. DGX parity does not certify Jetson latency or hardware compatibility.

## Robot readiness

The capability manifest is an onboarding declaration, not hardware certification. A READY result requires complete on-device evidence and the validation model SHA-256 must equal `runtime.model.sha256`.

Actual device qualification still requires fresh evidence bound to robot identity and software/runtime versions, including camera/sensor connectivity, runtime provider, sustained latency/FPS, memory/thermal limits, disconnect recovery, kill-switch behaviour and operator approval.

FSP remains read-only and shadow-only. This gate does not authorize ROS commands, robot motion or OTA activation. OTA remains disabled until a trusted dock/idle interlock and owner-controlled activation path are available.


The legacy `--runs` argument to `gym/deploy_package.py` remains accepted for script compatibility, but is ignored. Only the explicitly supplied `--run` is packaged.
