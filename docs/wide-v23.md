# Wide v23

Recipe `fsp-wide-v23`. New directory `~/fsp-next/wide-v23-01`. Do not resume v21 or v22.

A page pays +1 when a located hearing alert exists at or before the page and the page is inside 60 s. Eyes inside 30 s add 0.25. A matched page with neither pays 0. An unmatched page costs `2 * (1 + lambda)`. Lambda adapts to a false-page budget of 0.1 per hour. The 1 per hour figure is reported beside it and is not the training target.

The review gate uses events a camera could reach, and only when that set has at least 100 events. Page recall on locatable alerts must be at least 0.30, with a Clopper-Pearson lower bound of at least 0.20. Zero pages cannot pass. Reward sanity runs before patrol and site training. It stops the campaign if never-page earns at least as much as the scheduler, the teacher training imitates. On a 20-site check the hand rule false-pages at about 0.7 per hour and loses to silence; the scheduler does not. That hand comparison is recorded and is not the abort.

Patrol receives this run's vision and hearing eval files. This run kept an assumed camera rate whenever a cell had fewer than 100 trials. Day person recall is 5 of 14, interval 0.1276–0.6486, which excludes the assumed 0.85, so the patrol and site scores in this run use an optimistic day camera. The next run keeps an assumed rate only when that interval contains it, and otherwise uses the bound nearest the assumption. For this day cell that bound is 0.6486. The pooled night cell is 59 of 117, interval 0.4103–0.5980, which still contains 0.45, so the next run keeps that assumption. This run installed 0.504 because the count was past 100.

The 14 day person boxes sit on 13 frames from three clips: energy seed 67 (five frames, one person at 17.6 m), energy seed 71 (five frames, six boxes from 4.1 m to 18.8 m), and forest seed 44 (three frames, 15.8 m to 21.2 m). All are clear weather on a 19 cm camera, and 12 of the 14 are in the 10–20 m band. The test set has 40 day frames; the other day clips have no person box tall enough to count. Day recall sitting under the pooled night figure is that sample, not a lighting result.

Hearing uses one detection probability for day and night. The simulated scenes in this run have no day/night difference, so a night hearing edge is not in this run. No range band reached 100 trials, so the range table stayed empty.

## Next run

The instance interval is too narrow. Frames from one clip are one draw, so a rate moves only when the clip-level interval excludes the assumption. Five of fourteen boxes in three clips does not rule 0.85 out.

Dusk is its own light, the half hour before night. It is not pooled into night. The camera and the ear each keep a day, dusk and night rate.

The camera calibration set is twelve cells: four range bands times day, dusk and night, 100 clips each. Each cell mixes a walk in the open, a crouch, and a person sitting half behind a fence, and the row records the pose and the occlusion. A pass is a detection at 0.59, the patrol threshold, not at 0.35. The vision-clean training yards are airbase, energy, forest, lab and port, seeds 1–80. Those are blocked. Calibration seeds start at 1000, on sites named at render time, and the COCO build keeps the captures out of train, valid and test. That render has not been started.

Night beds are an assumed −10 dB and dusk beds an assumed −4 dB. The event keeps its level, so the signal-to-noise ratio rises by that amount. Both offsets are swept by ±6 dB. An ear eval that is not split by light does not copy its recall onto dusk or night. A split eval still labels the bed offset as assumed.

## Run note

```
# wide-v23-01 run note (SIM)
recipe / commit / seeds: fsp-wide-v23 / local tree before publish / 0, 1, 2
reward version: evidence page +1, eyes bonus +0.25, false cost 2*(1+lambda), B=0.1, eta=0.05
gates (pre-registered): review_possible >= 0.50, page_recall_locatable >= 0.30, lower bound >= 0.20, quiet >= 0.90, false bound <= 0.1 per hour
reward sanity: filled by reward-sanity/sanity.json
```

Fence-damage and vehicle labelled-example additions are not in this launch. The same vision-clean set is the input. Those class scores stay a data gap.
