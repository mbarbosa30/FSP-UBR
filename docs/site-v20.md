# Can Robot B reuse Robot A’s site history?

**v20 · synthetic development experiment, 11 December 2026.** A is the UBR proxy. B is the smaller Beast profile. Both are known hardware types; the evaluation sites are new. This measures the amount of B’s own simulated driving needed for useful **travel-time and energy forecasts**. It does not measure installation effort, actual energy savings, safe autonomy, perception or operator performance. The v19 response results remain separate.

## Finding

On the second cohort of 100 sites with independently estimated maps, B immediately met the error target at 80 sites using A’s measurements per metre, 28 using A’s errors relative to its map, and 13 using the fleet model alone. A wrong-site control passed at zero sites initially. After four hours the counts were 100, 99, 95 and 24 respectively.

With **existing** site history, physical measurements reduced B's mean capped practice budget by 1.835 h vs fleet knowledge alone (paired 95% interval 1.59–2.10), and 1.21 h vs transferring map errors (0.975–1.455). Directed stretch overlap averaged 97.5%. When A visited different stops, overlap dropped to 16.5% and the advantage over fleet alone to 0.29 h (0.17–0.415).

If A had to make two dedicated laps, those cost 2.383 simulated driving hours on average. For one B that is **0.548 more combined robot-hours** than fleet knowledge alone (0.284–0.801). This is time accounting, not a monetary ROI calculation. A’s normal work is worth retaining; a new survey solely for this handoff is not justified by these results.

## Protocol

1. Generate public v2 graph sites with alternating terrain levels 1 and 2. Choose ten common stops on each site. The two robots independently follow shortest-distance circuits, never routes selected by future time or energy. Match directed stretches by common map coordinates, not robot-specific graph indices.
2. **Cold** starts with an imperfect surface map and the hardware profile's nominal speed and power table. **Fleet** adds body-specific ridge regressions for log time and energy error fitted on 48 unrelated sites. A separate 24-site calibration set fits the cross-body regression. `navigate.site_map` supplies map errors and a coarse height map. Driving observations use independent lognormal noise with log standard deviation 0.10 and mean-one multiplier.
3. A drives two laps. `SiteMemory` stores timestamped paired measurements with a 24 h lifetime and source provenance. Measurements for each directed stretch are averaged in the memory's bounded encoding, weighted by remaining lifetime at handoff. The snapshot is read once and the resulting prior is frozen. No real site records are restored into another site.
4. The original cohort uses a shared imperfect map. Transfer the differences between A's observations and A's predictions, translated to B by a learned two-output regression. Compare the nominal map, fleet only, correct history, and a deliberately corrupted history with values resampled from a separate terrain-matched donor while preserving key availability. Probes also use untranslated errors, independent map estimates and alternate routes. In this initial cohort 99 sites met the target immediately with translated errors versus 20 with fleet only. Changing A's map estimate reduced that 99 to 29. The fleet and local forecasts are identical on the 50 unused stretches per site by construction: this is a check of **fallback**, not evidence of generalization to unseen roads.
5. The follow-up freezes a new decoder on the **same calibration sites only**, then uses 100 different sites and 100 different donors. A’s readings are normalized by known segment length in units of seconds/metre and Wh/metre. B's decoder uses those two log measurements and B’s own log prior per metre. Both prediction methods see identical A drives and the same B calibration tape. The second decoder changes the inputs as well as the representation; the result compares the two methods, not a pure causal effect of units.
6. At 0, 0.5, 1, 2 and 4 simulated driving hours B updates every arm using only completed visits and the same one-pseudo-visit prior weight. Two later, independently noisy laps are kept out of the updates. For each lap, sum absolute segment errors and divide by the sum of observed values separately for time and energy. **ASSUMED target:** each of these four errors must be ≤15% at that budget and all later checks. The two scoring laps are reused across budgets. A first pass at the final budget has no further persistence evidence.
7. Non-crossers remain `null` in each site's record. The paired comparison caps them at four hours and reports their count separately. This is a discrete, restricted budget estimate, not an estimate of eventual completion time. Intervals use 2,000 paired whole-site bootstrap resamples; they condition on the frozen models, simulator and observation assumptions.

All terrain and costs come from the same simulator family. The two robots share a static physical world with perfect coordinate registration. Routine work repeats; there is no survey alignment cost, changed terrain, charging downtime, recovery delay, payload variation, or independent physical trial. Both experiments are development evidence. A useful next check is a permissioned two-body replay with a map registered **before** evaluation and later shifts held out, including changed and unvisited roads.

## Reproduce on CPU

Use a clean Python environment with NumPy and pytest. No remote access, hub, field configuration or GPU is required. Output directories must be new.

```sh
export CUDA_VISIBLE_DEVICES="" OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 PYTHONDONTWRITEBYTECODE=1
work="$(mktemp -d)"
python -B -m pytest -q fsp_patrol/test_transfer.py fsp_patrol/test_site_engram.py fsp_patrol/test_site_platform.py
python -B fsp_patrol/transfer.py --out "$work/baseline" --workers 6
python -B fsp_patrol/portable.py --study "$work/baseline" --out "$work/physical" --workers 6
node --test web/assets/transfer.test.mjs web/assets/site-run.test.mjs
```

Only `physical/site-v20-report.json` is copied into `web/sim/`. The original and follow-up site rows, fitted parameters, and unsigned hash receipts stay outside the web root. The local report reproduced byte-for-byte with three and six workers on the DGX CPU. Its SHA-256 is `0115e8392cf851a8de86a903357535f2a0df53926c7fd66d9c4d90b553c5a003`. A checksum is not a signature.
