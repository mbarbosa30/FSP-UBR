# Observatory learning dynamics

The public homepage exposes a compact, public-safe view of the current physical-intelligence loop.

## Data contract

`GET /api/observatory` returns:

- public registry counts and the selected public robot/model cards;
- the latest public full-system pipeline and its stage state;
- only linked child runs that pass the public/non-FIELD visibility predicate;
- selected checkpoint metrics for those public child runs;
- a downsampled primary-node DGX telemetry series and raw telemetry coverage statistics.

The endpoint deliberately does not return the full run archive, result matrix, job archive, private FIELD rows, private child identifiers, or metrics belonging to private runs. Checkpoint series are bounded to at most 65 points per metric.

## Learning metrics

| Metric | Meaning | Direction |
|---|---|---|
| Detection rate | Fraction of simulated intruders detected | Higher is better |
| Stale fence share | Fraction of perimeter outside its freshness window | Lower is better |
| Median time-to-detect | Median simulated seconds from intrusion to first detection | Lower is better |
| False alerts per hour | False alerts per simulated hour | Lower is better |
| Policy reward | Task-specific training objective | Compare only within the same recipe |
| Navigation regret | Route cost relative to the reference planner | Lower is better |

The homepage labels these as training/checkpoint diagnostics. They are not held-out evaluation results and must not be used as evidence of model promotion.

## Evidence lanes

- **SIM**: synthetic scenes, simulated patrol missions, navigation experiments and generated acoustic scenes.
- **DGX**: training-host GPU utilisation, memory, power, temperature and host-side model execution measurements.
- **FIELD**: real rover capture sessions, verified manifests, arrival markers, sensor-clock alignment, calibration, on-device runtime and field outcomes.

These lanes must never be merged into a single score. A DGX GPU sample is not a rover power measurement. A synthetic detector score is not a field detection rate. A session transfer hash is not proof of capture-time synchronization.

## Promotion interpretation

The live patrol checkpoint is compared with the last published policy card only as an operational warning. A checkpoint that looks better does not become a model improvement until a matched held-out evaluation, regression checks, export/runtime parity and hardware qualification all pass.

A failed export-parity stage keeps deployment blocked even if the simulation and training loop continue. Robot actuation and OTA authority remain outside this public dashboard.
