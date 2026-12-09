# Matched patrol benchmark

The Observatory compares the full crossing of the selected FSP reference, Go2 Pro and UGV Beast PT simulation profiles, two sensor configurations, two site sizes, two terrain levels, two fleet sizes and three patrol rules. Each cell uses the same six held-out seed identifiers. Within a site and terrain stratum, the simulator runs the same layout seed and independent arrival stream for each robot, sensor suite, fleet and strategy.

The configured sensor suite differs by platform. Camera-only is the common sensor restriction. Profile settings represent simulation assumptions. The comparison evaluates the ground-station rule, loop with alerts and sectors. Learned-policy evaluations and measurements from physical devices are separate evidence.

Reproduce the published simulation result:

```sh
OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 python3 fsp_patrol/crossed_benchmark.py --sites 6 --workers 8 --out /tmp/patrol-crossed-v1.json
```

The output includes code hashes, planned and completed episode counts, site-seed order and per-site detection counts. Every shift uses the same fixed six-hour evaluation window. If every robot strands, later events still count as missed. A cell enters the report only once all its sites have completed. The runner rejects duplicate episodes and unequal event counts within a matched stratum.

Detection share pools events across the cell. The paired difference averages site-level detection-share differences against the rule on the same platform, sensor configuration, grid, terrain and fleet size. The paired bootstrap resamples sites. With six sites, treat the intervals as screening evidence. Energy per detection is unavailable for zero-detection cells. The Observatory also shows fresh coverage, fleet false alerts, stuck and stranded events, and energy-normalized coverage.
