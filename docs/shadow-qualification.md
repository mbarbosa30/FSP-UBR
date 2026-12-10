# Check one candidate in shadow

`posted: done` means the pipeline wrote a scorecard. It does **not** mean robot-qualified. A matched ONNX parity check, a DGX latency figure, a public COCO comparison and a held-out MUSAN noise check each answer different questions. None measures this model on this target. The public pipeline always reports `field_qualified: false`.

## Audio stress (training machine)

`audio` is SIM training/evaluation; `musan` is a separate check. This check uses the resolved validation operating point for 1 any-event false alarm/hour. It scores **noise only**, never speech, at that frozen threshold using the existing MUSAN scorer. Pass means the *observed* rate on ≥1 hour of excerpts is ≤1/h, not that a confidence upper bound or a field microphone meets that budget. MUSAN recordings pass through a simulated array. The budget and exposure are engineering checks, not acceptance criteria for a site.

```bash
# Standard public MUSAN fetch/manifest is expected. It is never training input.
python -m fsp_audio.musan fetch --out "$HOME/fsp-musan"
python gym/musan_gate.py run --run "$FULL_DIR/audio" --musan "$HOME/fsp-musan" --hours 2
python gym/musan_gate.py summary --run "$FULL_DIR/audio"
python gym/pipeline.py scorecard "$FULL_DIR"
```

`pass`/`fail` means a measured check. `not_measured` means no verified report, insufficient exposure, an unresolved threshold, or a scoring error; `reason` distinguishes these. `skipped` means audio was disabled. A missing optional corpus does not fail SIM training. Once supplied, re-pasting the same bound run retries the check. A requested measurement that fails or is unusable fails `musan`, leaving the other independent stages available. The gate checks `best.pt` and `eval.json` against their shared training product manifest. Raw per-clip reports stay local; `musan_gate.json` binds the scorer output to those bytes, the local corpus and run settings. These are hash checks, not a signature/trust claim. A standalone old stress JSON with no binding is not evidence.

## Hardware evidence (local only)

`gym/shadow_qualification.py` never publishes a report or connects to a control or OTA endpoint. Its `review`/`verify` commands are offline, including on an already **closed** fieldkit `/2` session: no `ARRIVED` marker or upload required. `observe` is a bounded foreground sidecar for the owner’s scheduled **shadow-only** test on the target, not a way to install or activate a release. It uses `edge.shadow`'s actual decoder, detector, throttling, recorder and kill switch; the uploader is disabled. Start on an immobilised bench per [the edge procedure](edge-shadow-ota.md#running-it-on-a-jetson-shadow-only). This recipe does not restart the robot stack, install software, change a slot or issue robot commands.

1. Select the parity-checked `model.onnx` by its **full SHA-256**, not `current`, a run nickname, or the parent’s benchmark. Use an existing local package whose bytes match that SHA. Before observing, create a private JSON policy `$POLICY` with agreed values: `robot`, `device_sha256` (`python gym/shadow_qualification.py device-fingerprint` on the known target hashes its device-tree model and serial), `model_sha256`, `l4t` (exact first line from `/etc/nv_tegra_release`), `ort` (actual onnxruntime version), `provider`, `max_age_hours`, `min_window_s`, `min_completed_frames`, `max_p95_ms`, `max_clock_error_ms`, `max_drop_fraction` (0–1, includes budget skips), `thermal_zone`, `throttle_counter` (absolute sysfs counter path, or null if unavailable), `max_temperature_c`, `max_thermal_gap_s`, `min_shift_s`. No target budgets are supplied by the pipeline. Choose a representative sustained window/shift, not a microbenchmark. The observation freezes this policy in the session. Use the checkout with the full `edge/` package or the equivalent provisioned fieldkit runtime; the downloadable DGX training bundle is not a rover installation.
2. Use an already provisioned fieldkit and edge environment on the target. In its private config, disable automatic uploading, set `FSP_SHADOW=off` for the recorder (the instrumented observer will be the **only** shadow), and confirm the candidate model path and existing scratch/state configuration. `KIT` below is the fieldkit rover directory, `PKG` is the frozen package directory, and `FSP_ROBOT`, `FSP_DATA` and any other site config must be set to their recorder values. Local-only means **no external watchdog/auto-upload job** is running for this session. Keep all files inside the owner’s approved storage, outside a served web directory.

```bash
umask 077
"$KIT/fsp-record" start
S="$(cat "$FSP_DATA/.current")"
mkdir -p "$S/shadow"
python "$KIT/fsp_shadow_cfg.py" "$KIT/edge/config.example.yaml" "$S/shadow/config.yaml" "$S" "$PKG"
python gym/shadow_qualification.py observe --session "$S" --config "$S/shadow/config.yaml" \
  --policy "$POLICY" --max-frames "$MAX_FRAMES" --throttle-counter "$THERMAL_EVENT_COUNTER"
```

   Size `MAX_FRAMES` to cover the agreed shift and drill. `THERMAL_EVENT_COUNTER` must be a **documented cumulative thermal-throttling event count** from sysfs on that SKU, not GPU clock, utilization, a frequency cap, or temperature. If no such counter is exposed, omit that option: temperatures alone cannot prove absence of throttling.

3. End-to-end timing needs a source-side ledger independent of the sidecar. From the owner's capture instrumentation save `qualification/camera.jsonl` **before the session is closed**, with a header `{"schema":"fsp.camera-capture/1","robot":"<same private ID>","clock":"capture_unix_ns","max_clock_error_ms":<measured bound>}`. Each following row contains integer `seq`, integer `capture_ns` and `jpeg_sha256` for the exact JPEG payload as served; one row for **every** camera frame, on a capture clock aligned to the observer's UNIX clock. The observer hashes received bytes and records completion after the shadow finishes processing, including decode, inference and logging. The verifier joins the two logs, requires unambiguous matches and contiguous camera sequence, and measures between the first and last matched source frames. Frames not received and frames skipped by the cadence/duty budget count as unprocessed. It compares nearest-rank p95 plus the supplied clock-error bound to the budget. The ordinary MJPEG `/clean` feed only has arrival timestamps: **there is no camera ledger adapter for that unstamped feed here.** If the owner cannot supply capture-clock evidence, do not manufacture a ledger from arrivals; end-to-end delay and source drops remain unknown.
4. The policy must also predeclare `rollback_target`: either `"shadow_off"` if that was the baseline or the full hash of a known-good **previous shadow** model. In the approved bench drill, isolate **only the shadow's read-side feed**; never disconnect the robot's primary camera or control link. In a separate shell record the markers at the actual events (`"$KIT/fsp-tag" shadow_disconnect`, then `"$KIT/fsp-tag" shadow_reconnect`). Once new candidate results arrive after reconnect, `"$KIT/fsp-tag" shadow_rollback` followed by `"$KIT/fsp-shadow" stop` requests the observer's kill switch. Wait for `observe` to exit. If the baseline was off, this completes the drill. If a previous model was pinned, stopping alone is **not** restoration. Observe the already-present previous package for a bounded run on the same live read-only feed, still inside this session:

   ```bash
   python "$KIT/fsp_shadow_cfg.py" "$KIT/edge/config.example.yaml" "$S/shadow/fallback.yaml" "$S" "$PREVIOUS_PKG"
   python gym/shadow_qualification.py observe --rollback-baseline --session "$S" \
     --config "$S/shadow/fallback.yaml" --policy "$POLICY" --max-frames "$BASELINE_FRAMES"
   ```

   Only then run `"$KIT/fsp-record" stop`. Verification checks a real increment in the stream reconnect counter, new completed results, ordering and the stopped candidate's kill-switch status. For a model fallback it also checks fresh results from the exact previous model on the same device/runtime after the stop. These are **shadow** rollback checks, not evidence for a prior **active** model, reboot recovery or OTA A/B rollback. If the receiver ended instead of reconnecting, the drill did not pass.
5. On the same held-out operator shift, compare the pinned candidate and reference offline against independent, adjudicated events. Include nuisance incidents, missed events and zero-notification cases. Count notifications per incident per arm, not frames. Record actual review seconds for each arm on the identical interval. The review attests complete annotation, holdout and physical target provenance; the tool cannot infer any of those from a file hash. One session checks one shift; it cannot establish population performance or another site's transfer.

```bash
# MODEL is the selected ONNX file. PRIVATE is outside the frozen session.
MODEL="$PKG/model.onnx"
python gym/shadow_qualification.py review --session "$S" --model "$MODEL" --out "$PRIVATE/review.json"
# Fill the nulls and the events list in review.json from the operator's adjudication.
# Use the existing authorized reviewer key, whose PUBLIC key is independently pinned.
python gym/sign.py sign "$PRIVATE/review.json" --key "$REVIEWER_SIGNING_KEY"
python gym/shadow_qualification.py verify --session "$S" --model "$MODEL" \
  --review "$PRIVATE/review.json" --trusted-pubkey "$TRUSTED_REVIEWER_PUBLIC_KEY_FILE" --out "$PRIVATE/check.json"
```

The public-key file contains the base64 Ed25519 public key, not the short key ID. The verifier re-hashes the entire fieldkit manifest, current candidate bytes and signed review on **each** run. The review covers the manifest SHA (and therefore the frozen policy, traces and device identity). Missing, stale, SIM, DGX-replay, inconsistent, unsigned or wrong-key evidence cannot pass. Read per-check `pass`/`fail`/`unknown`; a complete private pass requires lower review minutes and duplicate notifications without more missed events on that paired shift and explicit shadow-only operator approval. `verify` exits nonzero otherwise. It is an evidence check, **never authorization for deployment**, and does not sign anything automatically.

Retain the camera hashes, traces, operator notes, event identities, signatures, temperatures, paperwork and reports only under the same local retention/deletion rules as the private session. Remove derived copies alongside the source on expiry. Do not copy any of these into a website, public scorecard or training bundle. Only public COCO aggregates and rendered MUSAN noise aggregates can enter the respective benchmark layers; no private qualification file is an input to the public pipeline.
