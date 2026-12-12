# Wide v23

Recipe `fsp-wide-v23`. New directory `~/fsp-next/wide-v23-01`. Do not resume v21 or v22.

A page pays +1 when a located hearing alert exists at or before the page and the page is inside 60 s. Eyes inside 30 s add 0.25. A matched page with neither pays 0. An unmatched page costs `2 * (1 + lambda)`. Lambda adapts to a false-page budget of 0.1 per hour. The 1 per hour figure is reported beside it and is not the training target.

The review gate uses events a camera could reach, and only when that set has at least 100 events. Page recall on locatable alerts must be at least 0.30, with a Clopper-Pearson lower bound of at least 0.20. Zero pages cannot pass. Reward sanity runs before patrol and site training. It stops the campaign if never-page earns at least as much as the scheduler, the teacher training imitates. On a 20-site check the hand rule false-pages at about 0.7 per hour and loses to silence; the scheduler does not. That hand comparison is recorded and is not the abort.

Patrol receives this run's vision and hearing eval files. Empty range or light cells stay on the assumed camera table.

## Run note

```
# wide-v23-01 run note (SIM)
recipe / commit / seeds: fsp-wide-v23 / local tree before publish / 0, 1, 2
reward version: evidence page +1, eyes bonus +0.25, false cost 2*(1+lambda), B=0.1, eta=0.05
gates (pre-registered): review_possible >= 0.50, page_recall_locatable >= 0.30, lower bound >= 0.20, quiet >= 0.90, false bound <= 0.1 per hour
reward sanity: filled by reward-sanity/sanity.json
```

Fence-damage and vehicle labelled-example additions are not in this launch. The same vision-clean set is the input. Those class scores stay a data gap.
