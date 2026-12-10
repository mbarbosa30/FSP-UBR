# Paired held-out shift replay

`/paired-replay/` is an empty static instrument, not a results page. It compares two identified model runs against the **same frozen input and shift clock**. It does not run inference, infer operator effort, or claim that a model improved.

## Open a shift locally

From the checkout, with Node 18+ and a private directory `D` **outside** the checkout:

```sh
D="$HOME/private-field/replay"
node gym/paired_replay.cjs pack --shift "$D/shift.json" \
  --baseline "$D/baseline.json" --candidate "$D/candidate.json" \
  --truth "$D/truth.json" --out "$D/pair.json"
python3 -m http.server 8765 --bind 127.0.0.1 --directory web
```

Open `http://127.0.0.1:8765/paired-replay/` and select `pair.json`. Serve **only** `web/`, never `D`. The packer writes a new owner-only file and refuses to overwrite an existing one. Omit `--truth` for alert-only inspection. The viewer reads up to 8 MiB from the file picker in memory; no upload, remote API, download, analytics or browser persistence. Arrow keys move the shared clock, Shift + arrow moves ten seconds, Home/End reach the boundaries, and marker buttons reach exact timestamps.

## Local input contract

Prepare four JSON objects. All share these **four equal fields**: `shift_id` (private alias), `source_sha256` (lowercase SHA-256 of the frozen input manifest), `start_utc` (UTC origin in `YYYY-MM-DDTHH:mm:ss.sssZ` form), and `duration_ms` (positive integer, measured from the shift record, never first/last alert). Every offset is integer milliseconds since that origin; windows are `[start,end)`.

- **Shift:** add `held_out: true` only for footage reserved before training, tuning, threshold selection and model selection. This is the operator’s attestation, not something the packer can verify.
- **Each run:** add a distinct immutable `model_id` (weight digest or pinned version), `marker_basis: "emitted"` for an operator-facing alert emission, `coverage_ms: [[start,end], …]`, and `alerts`. Each alert has `id`, `at_ms` and optional `review_ms`. Use the same evaluation scope and marker semantics for both models. Supply active operator time actually recorded for this alert, assigning each review interval only once per run; otherwise omit it or use `null`. Inference latency, clip length and a nominal cost per alert are not review times.
- **Independent truth:** add `independent: true`, `coverage_ms`, `events`, and optionally `decisions`. Review source evidence independently of model output, including intervals with **no** alerts. Each confirmed event has `id`, `start_ms`, `end_ms`: its pre-agreed matching window. Truth coverage means an exhaustive event inventory for those intervals only. Put explicit alert judgments in `decisions.baseline` / `decisions.candidate`, each shaped as `{"model_id":"<same model version>","rows":[…]}`. A row is `{"alert_id":"<id>","outcome":"event","event_id":"<id>"}`, `{"alert_id":"<id>","outcome":"false"}`, or `{"alert_id":"<id>","outcome":"unknown"}`. An omitted judgment is unknown. A timestamp overlap or an untagged stretch is **not** an adjudication.

Model coverage certifies that the model ran and **every alert was recorded** for the specified interval. `alerts: []` with full verified coverage is real zero-alert evidence; no log or unknown coverage is not. Known markers and confirmed events can still be supplied outside intervals of exhaustive coverage. Never bridge a recorder outage, a missing camera interval, or an untimed segment by treating it as quiet.

### Adapter for existing FIELD-FA output

For each model in a local `gym/field_fa.py` report, prepare a run header with the four shared fields, `model_id`, `marker_basis: "persistence_start"` and only independently verified coverage intervals; omit `alerts`. Use the model file digest if present in the report. With the original timestamped `gym/ingest_robot.py` manifest:

```sh
node gym/paired_replay.cjs field-fa --report "$D/field_fa.json" \
  --manifest "$D/all/_manifest.jsonl" --name "$MODEL_NAME" \
  --header "$D/baseline-header.json" --out "$D/baseline.json"
```

Repeat with the candidate’s name/header. The adapter verifies manifest bytes, session IDs, UTC times, processed frame count, and each alert’s start frame/clip. It uses `t_iso` at millisecond precision and numbers alert IDs `a1`, `a2`, … in the report’s original alert-array order (within each model). FIELD-FA’s first contributing persistence frame is **not** its emission timestamp; never mix marker bases. Absent-class summaries, crops, boxes, clip paths and model latency are not imported as judgments or timings. Add actual review times from an operator log if available. A `--limit` subset of the manifest or video-only ingest without a verified shift clock cannot be adapted this way; supply properly aligned run logs instead.

## Reading the result and deleting it

The first confirmed alert for an event in each model is a match; subsequent confirmed alerts are duplicates. A confirmed event is missed only if its entire matching window has model coverage, with no confirmed match or unresolved alert in that window. Incomplete evidence stays visible as unknown. Shift totals for adjudicated outcomes require complete relevant coverage; review minutes require a measured duration for **every** alert. Without measured reviews the display says **Not measured**, including for an empty queue. The default denominator is **one actual shift**; the optional 8-hour equivalent multiplies a complete total by `28,800,000 / duration_ms`. It is not an observed saving, and no partial shift is extrapolated.

Alert times, judgments, site patterns, aliases, timing ledgers and joined replay files are private derived **site memory**, even without footage. Store them only in an owner-controlled private location, outside web roots, repos, sync folders and hub uploads. Record the responsible owner and deletion deadline with the local review. On completion/expiry, clear or close the viewer, delete the bundle, ledgers and working copies, and expire trash/backups under the agreed source retention policy. Clearing the viewer does **not** erase disk files. Keep no private fixture in the public static assets.

Tests: `node --test gym/tests/test_paired_replay*.cjs`. Set `CHROME_BIN` to a locally installed Chromium executable for the browser test if it is not autodetected. All test evidence is generated solely for assertions.
