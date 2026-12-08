# Next full FSP training run on the DGX

Priorities after the Santa Margarida pilot data lands. The one-liner remains:

```bash
curl -fsSL https://fsp-ubr.marco-149.workers.dev/get/gym.sh | FSP_FULL=1 bash
```

## Priority order

1. **Measurement first**
   Finish the yardstick fixes before scaling maps or adding more Isaac rendering:
   - shielded baselines (random and rule under the same safety layer)
   - proper confidence intervals (not point estimates from 8 episodes)
   - telemetry that can recompute the detection rate offline
   - real comms-loss behaviour (rovers keep last known positions)
   - consistent site layouts between training and the headline test
   - detector "same test set" check that hashes pixels, not only annotations

2. **Consume the first field sessions**
   Once sessions appear under `/data/shared/field/incoming/`:
   - feed `nav_obs.jsonl` (Wh/km, slip, pitch per surface) into the patrol energy model
   - replace assumed false-alarm rates with measured ones
   - use labelled frames as a private FIELD regression set

3. **Stay calibrated to the real camera**
   Francisco confirmed the low-resolution / low-FPS regime is intentional and that more pixels or frames currently show limited cost/benefit. Keep the training distribution matched to it unless a measured detection/energy delta at a higher sustainable point is shown.

4. **Isaac / Santa Margarida twin**
   Once Isaac Sim 6.2 access is available on the DGX, render detector frames from the real-site twin (headless Replicator, everything stays on the DGX).

5. **Audio**
   Still SIM-only. A real mic array (or measured DoA) remains high leverage but is not required for a vision-first pilot.

## What a measurement run proves

It shows that the evaluation is honest and that the first field numbers can replace assumed values. It does not yet prove field performance on a full site. Only after the yardstick is solid and the first field sessions are consumed should the next run be treated as a scale-up run.
