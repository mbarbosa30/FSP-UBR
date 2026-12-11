# Two jobs, one camera

**v22 · synthetic development experiment, 11 December 2026.** Three loading bays share two camera slots. Twenty-four sites fit the normal and the two small decision heads. One hundred new sites are scored. This is a SIM result. It is not a field trial, a human-acknowledgement study, or a release gate. The v21 campaign is a separate run and was left running.

## Finding

The learned policy delivered both notifications on time at **86 of 100** overlapping sites and raised **0** pages on quiet windows. Muting the live sound, ignoring hearing at decision time, and refitting without hearing each delivered **86** as well. The paired difference against those three arms is 0 percentage points (interval 0 to 0). The live sound changed which pair of bays was inspected at **1** site.

The same policy beat the arms that lack this site’s own normal:

| Comparison | Both notifications | Paired difference | 95% interval | Quiet-window pages |
| --- | ---: | ---: | --- | ---: |
| Learned policy | 86 | — | — | 0 |
| Live sound muted | 86 | 0 | 0 to 0 | 0 |
| Hearing removed from the fit | 86 | 0 | 0 to 0 | 0 |
| All hearing removed at decision time | 86 | 0 | 0 to 0 | 0 |
| Positive sound-change rule | 34 | 52 | 42 to 62 | 47 |
| Raw audio ranking | 27 | 59 | 49 to 68 | 58 |
| Another site’s forecast | 29 | 57 | 47 to 66 | 47 |
| No local memory | 23 | 63 | 53 to 72 | 53 |
| Camera score removed | 0 | 86 | 79 to 92 | 0 |

The predeclared gate asked for a delivery gain against the scheduler, muted hearing, no memory, the hearing-free fit, and the change rule, with the lower end of each paired interval above zero, and with no extra unmatched pages. The muted and hearing-free contrasts stay at zero, so `improvement_shown` is false. The page burden was no higher than those controls.

On the quiet windows, forecast error in training-set standard deviations was **0.41** for vision under the site normal and **0.86** under the fleet mean. Another site’s forecast was 0.86. Sound error stayed near 0.81 for the site and 0.82 for the fleet.

The fitted rank weights were bias −1.40, historical sound 0.53, historical vision **−2.91**, and current acoustic surprise 0.77. The review head’s largest weight was visual surprise, 3.37. A lower historical vision score raises the chance a bay is inspected: the head looks toward the bays that are usually empty.

## Why the live sound did not change the pair

Each site has one routine bay for the scored phase, visible in four earlier visits. The scored shift places required jobs only on the other two bays. Two camera slots can cover both of those bays. A policy that remembers the routine bay can name the pair before it uses the current sound. The camera score then decides which of the inspected bays becomes a page.

Current hearing can reorder the two slots. On this schedule it rarely changes the set. The family measures whether a site normal and a camera gate beat a memoryless audio rule. A hearing advantage needs a later family in which the routine bay can itself hold the required job, or more than two bays can hold one.

Single-job windows show the same split. The learned policy delivered 97 of 100 and left 0 unmatched. The hearing-free fit delivered 97. No local memory delivered 73, with 48 unmatched.

Removing the camera score left the same inspected pair and delivered 0 notifications. A view below 0.30, or a view that arrives more than 30 seconds after onset, earns no evidence. A page more than 60 seconds after onset earns no delivery. The operator desk is a 30-second simulated delay between pages.

## Protocol

1. Render 124 sites, seeds 322000–322023 for fitting and 323000–323099 for scoring. Each site has four routine visits and three scored branches: two jobs, one job, and quiet. Branches share one phase and are not extra normal-training samples.
2. One stationary procedural vehicle drives both modalities. Four microphones hear five seconds at 16 kHz. The shared camera sees a 640×384 procedural frame. A distant motor can sound like a delivery and is not a job. Wet weather and exposure vary. Ordinary and unscheduled vehicles use the same drawing.
3. Frozen SELDNet (`best.pt`, SHA-256 `56d573064178182385541946b37aa6e91528a84d9f96cf4e353587d61765d2f2`) supplies the vehicle-channel amplitude. Frozen RF-DETR at 512 px (`model-512.onnx`, SHA-256 `379fb405a05bf507b9e789fcd405341fb1e1c632c1649bfc9aa0fccae5cd6bde`) supplies the vehicle score. Inference used `CPUExecutionProvider`. The policy never receives pixels or audio from a bay it did not request, and it never receives job identities, counts, deadlines, or seeds.
4. `SiteMemory` stores one bounded reading per bay, channel, and phase from the routine visits. Entries expire after 24 hours. A snapshot is read only by its own site. The wrong-memory arm uses another training site’s forecast and does not import that site’s engram.
5. Two regularized logistic heads rank the three bays before the first view, then decide the page after the requested score returns. Fitting uses the 24 training sites only. Development labels are used by the evaluator after the decisions exist.
6. Service times are assumed: 8 seconds of camera travel, the recorded inference latency, 10 seconds of delivery, and 30 seconds before the desk can take the next page. The visual floor is 0.30 and the review probability floor is 0.50. The scheduler pages every view above the floor. The change rule also requires positive visual surprise.
7. Intervals are 2,000 paired whole-site bootstrap resamples with seed 22. They are conditional on the frozen models, the renderer, and these assumptions. The study receipt is unsigned. A checksum is not a signature.

The public file is `web/sim/site-v22-report.json`. Its SHA-256 is `c14f2c852d76482237a37c43cf1486809eb7242ac8b65e793d182eaf3358af82`. Per-site decisions, memory snapshots, and the fitted heads stay outside the web root. Their unsigned receipt binds `decisions.json` `2e40f469f7d50b07f0658f2eb1862cd662e4ec2a8e9a489d067e7fea6a175eb7`, `memory.json` `efcbdfd0a0cd086ecd7037c23dc9155bc0ddb17a2aa85cc405859ce95616d3ff`, and `frozen.json` `7535ff1ac0961efde216e24e2013f1b502963308cd2cfeef3e631c60a2132c3f`.

The observation bytes are `8726ef4f5db77977c0bf89355b2db6a386fbe23efd1e8e029659421dc2ef1bdc`. The answer key is `4c08cbc46de39aa4bcce32d996a1aa3f3fd17447f0be6869a14f14d049ccd972`. The generator is `e4bca5adf997a6af1295d9ea1db7252a54ed17d7c0c0cab34c7ebb30092cd6a4`.

## Reproduce on CPU

The unit tests use generated sensor values and do not download models. From the repository root:

```sh
export CUDA_VISIBLE_DEVICES="" OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 PYTHONDONTWRITEBYTECODE=1
python -B -m pytest -q fsp_patrol/test_living_site.py
node --test web/assets/living-site.test.mjs
```

The frozen-model cohort needs the matching SIM ear and the parity-checked 512 px detector. Output directories must be new. Set `CUDA_VISIBLE_DEVICES=""`.

```sh
python -B -m fsp_audio.yard_observations --ear EAR/best.pt --vision VISION_RUN --out observations --workers 3
python -B -m fsp_patrol.living_site --observations observations --out study
```

Copy only `study/site-v22-report.json` into `web/sim/`. The v21 learned-policy overlap file stays null until that campaign writes a complete result. Do not fill it from this loading-bay study.
