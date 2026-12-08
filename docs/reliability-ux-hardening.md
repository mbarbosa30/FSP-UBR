# FSP-UBR reliability and UX hardening

Date: 8 December 2026

This change set addresses code-level defects found in the repository review. It does not certify the detector, simulator as a physical digital twin, edge sidecar on Jetson, or any robot deployment.

## Changes

- Dataset splitting is scene-based (site, seed, scenario), independent of camera profile, capture filename and source folder. Profile holdouts move all views of affected scenes into test. Captures without site and seed fail closed.
- Scorer matches valid-size ground truth before ignoring small objects. Scorer version increments to 3; old and new results must not be mixed without version provenance.
- FIELD label-QA failure stops scoring, attestation and publication.
- Quickstart COCO output is confined to a dedicated generated-data root and refuses deletion of unmarked existing directories.
- Hub runs inherit privacy from referenced datasets; unknown dataset IDs fail closed. Public telemetry excludes private/FIELD-linked runs.
- OTA activation is mandatory; health must match release version and model hash. The CLI dock/idle gate fails closed until a trusted live robot-originated interlock exists.
- MJPEG has bounded reconnect attempts and labels timestamps as arrival time, not camera capture time.
- Hub CSS receives keyboard focus, touch target, mobile layout and reduced-motion refinements.

## Verification required before merge

1. Run `pytest gym/tests edge/tests`.
2. Run `node worker/test_field.mjs` on a Node version with `node:sqlite`.
3. Run `bash -n gym/quickstart.sh gym/field_eval.sh`.
4. Run simulator browser tests and deployed hub desktop/mobile accessibility smoke tests.
5. Rebuild COCO from all source folders with the new scene split, then retrain and rescore; old mAP figures are not a valid post-fix baseline.
6. Verify telemetry and blob access against a real D1 staging database, including legacy rows.
7. Do not enable OTA until interlock, process identity, model identity and rollback are tested on exact hardware. No robot deployment is authorized by this branch.

## Remaining product work

- Complete field-to-training: ingest, deduplicate, label, QA, freeze FIELD regression sets, compare detectors, then controlled promotion.
- Obtain per-frame UBR reference detections (class, confidence, bbox, timestamp/frame identity, model version); alerts alone are not a detector baseline.
- Reconcile Jetson SKU, L4T, JetPack, TensorRT, GPU architecture and resource budgets per unit.
- Validate MJPEG/ROS timestamp alignment and real camera capture timestamps where supported.
- Calibrate patrol simulator assumptions against measured speed, energy, slip, detection, false alarms and communications.
- Add CI for Python, Worker, shell and simulator tests; keep real hardware checks as explicit gated jobs.
- Task-test the UX with operators: find current run, distinguish SIM/FIELD, compare models on the same frozen test set, locate provenance, and understand action safety.
