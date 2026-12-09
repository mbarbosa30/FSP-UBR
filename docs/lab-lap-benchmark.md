# Three-lap motion benchmark

This private development benchmark compares three completed nine-stop laps of the same lab course. It measures elapsed time. The Field team uses the usual record, close and dock workflow.

## What is compared

The order log supplies execution and completion times. The independent journal supplies the path boundaries, stop order, arrival times, scheduled dwell and stop poses. The importer requires matching boundaries within one second, nine distinct stop indices and the same checkpoint sequence across all three orders. Each pair of consecutive arrivals yields an interval with a measured duration, a straight-line distance between reported poses, and the scheduled dwell at its start. The approach to the first stop and the tail after the last stop are recorded separately.

| Comparison | Prediction inputs | Coverage |
| --- | --- | --- |
| Default flat travel and dwell | Native simulator edge time on level paving at its default surface speed, plus scheduled dwell | Eight intervals per lap |
| Archived speed cap | Same calculation with the central cap from the archive’s calibration file | The same eight intervals |
| Archived cap, body turn and wait | Same calculation plus the simulator’s body-turn and completion-wait time, with the archived central turn rate and wait | Seven interior intervals per lap with an incoming chord |

Each travel interval uses a straight lane with nominal 0.1 m cells, adjusted to preserve the measured chord length. This isolates the native edge calculation from route choice. The report includes the difference from analytic flat travel time at the same speed. The turn estimate uses the angle between consecutive chords. Actual wheel travel, heading at departure, acceleration, target-facing rotations and actual dwell may differ. The nominal dwell is a command. Its full duration cannot be verified from arrival timestamps alone.

The timing report contains field and simulated seconds per interval, signed errors (SIM minus FIELD), absolute error and per-lap totals. Compare variants on common intervals. The calibrated variant uses values derived from UBR work on the same robot. Three laps of one course support development and regression checking. Generalization needs a held-out shift. No independent power or control-authority claim follows from a timing match.

## Run on the DGX

The prepared private bundle contains `lab-laps.json`. Place it in `~/fsp-private/lab-laps.json` or point `FSP_LAP_INPUTS` to it. The next full run writes `private/lab-lap-timing.json` inside its run directory. It reports a skip when no private inputs are installed. An explicitly configured missing or invalid input stops the run with an error. The benchmark can also run independently:

```sh
python gym/lap_benchmark.py --inputs ~/fsp-private/lab-laps.json --out ~/fsp-private/lab-lap-timing.json
```

To regenerate the frozen input from the original December archive, pass `--archive PATH`, `--orders ID1 ID2 ID3` in chronological order, `--freeze-to PATH` and `--out PATH`. Use the three completed repeated orders in the operator handover. The importer reduces private poses to chord lengths and unsigned changes in direction. Keep inputs and results on the owner’s infrastructure.

## What the next full run needs

1. Install the private input on the DGX and retain the output alongside that run. Compare the same 21 interior intervals when judging the contribution of turns and waits.
2. Reserve a fresh whole session before tuning. Freeze the simulator version, surface assumptions and prediction before looking at its measured times. Check per-lap error and the largest individual residual.
3. For an energy claim, verify simultaneous timestamps for current, voltage and motion. For a human/autonomous comparison, mark confirmed handovers offline. Record missing evidence as unknown.

A Jetson shadow benchmark, independently reviewed perception labels and a verified pilot upload remain separate evidence requirements. Repeating the lab course or adding tags during driving is optional.
