# Matched patrol benchmark

The Observatory compares the full crossing of the selected FSP reference, Go2 Pro and UGV Beast PT simulation profiles, two sensor configurations, two site sizes, two terrain levels, two fleet sizes and three patrol rules. Version 2 uses 40 site seeds per cell (version 1, kept as patrol-crossed-v1.json, used six). Within a site and terrain stratum, the simulator runs the same layout seed and independent arrival stream for each robot, sensor suite, fleet and strategy.

The configured sensor suite differs by platform. Camera-only is the common sensor restriction. Profile settings represent simulation assumptions. The comparison evaluates the ground-station rule, loop with alerts and sectors. Learned-policy evaluations and measurements from physical devices are separate evidence.

Reproduce the published simulation result:

```sh
OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 python3 fsp_patrol/crossed_benchmark.py --workers 8 --out /tmp/patrol-crossed-v2.json
```

The output includes code hashes, planned and completed episode counts, site-seed order and per-site detection counts. Every shift uses the same fixed six-hour evaluation window. If every robot strands, later events still count as missed. A cell enters the report only once all its sites have completed. The runner rejects duplicate episodes and unequal event counts within a matched stratum.

Detection share pools events across the cell. The paired difference averages site-level detection-share differences against the rule on the same platform, sensor configuration, grid, terrain and fleet size. The paired bootstrap resamples sites. With six sites (v1), treat the intervals as screening evidence; v2 runs 40. Energy per detection is unavailable for zero-detection cells. The Observatory also shows fresh coverage, fleet false alerts, stuck and stranded events, and energy-normalized coverage.

## Version 2 changes

- **Feasibility.** Each cell carries a best-case lap time: lap_s = fence_m / (asphalt speed x charge duty) / rovers, where charge duty = C / (C + P) for charger power C and driving plus standing power P. It ignores detours, slopes, turns and sensor power, so it is a lower bound. When the median lap over the cell's sites exceeds max_stale_s (900 s), the cell is flagged infeasible and the Observatory shows "cannot hold the fence at this site" instead of a low detection rate.
- **Confirmed alerts.** confirmed_rate (share of intruders a second sensor or the camera confirmed) and false_confirmed_per_h (false alerts that survived confirmation) join the metrics. fleet_false_alerts_per_h stays in the file and is labelled "raw sensor false alarms": per-sensor alarms before any confirmation or fusion.
- **ASSUMED specs.** specs.ASSUMED lists the values no datasheet or measurement backs (Beast pack, idle and charge power, surface speeds, camera reach, D500 lidar, mic1 rates, Go2 patrol speed). The output JSON carries them as assumed_specs per platform, and the Observatory shows them.
- Every number is SIM.
