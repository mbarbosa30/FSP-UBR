# MUSAN stress test + detector weak-class checks (workstream D, 2026-12-10)

## 1. MUSAN held-out stress test — harness built, no MUSAN numbers yet

`fsp_audio/musan.py` (new) fetches MUSAN (OpenSLR SLR17, CC BY 4.0, official tarball
`https://www.openslr.org/resources/17/musan.tar.gz`, md5-checked) and scores a trained audio run on it.
MUSAN is **test-only, never trained on**: no training-path module mentions it (enforced by
`fsp_audio/tests/test_musan.py::test_training_code_never_mentions_musan`, which scans train.py, data.py,
scenes.py, scenarios.py, sources.py, fsd50k.py, features.py, model.py, metrics.py, baseline.py, array.py
and field_eval.py), the fetcher only writes a manifest, and the scorer only reads a run directory.

Design, and why each choice was made:

- **Subsets:** `noise` (~6 h, technical + ambient noise) is the stress test; `music` is a second,
  confusable background (music is not one of our classes, so it is background too). `speech` is offered
  only as a separate probe — MUSAN speech is read speech, so the voice class *should* fire on it; the
  report gives the share of voice-active frames, never counted as false alarms.
- **Rendering:** each clip is one 20 s excerpt (the SIM background-clip length), normalised to −25 dBFS
  RMS so the test measures the sound, not how loud the file happens to be, then rendered as a point
  source at a seeded bearing and 5–20 m range through the same free-field renderer and channel model the
  SIM scenes use (`scenes.render_point` + `ChannelModel`, rover off, calm wind). Direction is **not**
  scored: a false alarm has no true bearing, and this is a classifier test, not a localisation test.
- **Scoring:** the run's own model at its working threshold and at every operating-point threshold in its
  eval.json; every clip is background, so every predicted event is a false alarm, counted with the same
  `metrics.decode` + segments logic as the SIM eval, with exact Poisson intervals. The report carries the
  SIM test-background false-alarm rate at the same threshold alongside, so the gap is one comparison.
- **Licence:** CC BY 4.0 overall (OpenSLR listing); per-clip sources are Freesound/SoundBible with their
  own terms in the corpus LICENSE files, which the fetcher keeps. Clips are used locally for scoring only,
  never redistributed.

Run it on the DGX (needs a trained run dir; the full tarball is ~11 GB, the noise subset ~6 h):

```
python -m fsp_audio.musan fetch --out ~/fsp-musan            # noise only, the stress test
python -m fsp_audio.musan fetch --out ~/fsp-musan --subsets noise,music
python -m fsp_audio.musan score --run ~/fsp-audio/current --musan ~/fsp-musan --max-hours 2
```

**No MUSAN numbers exist yet.** Scoring needs a trained run (`best.pt` + `eval.json`) and the download,
both DGX-side; this workstream ran no DGX runs. The question it answers: run-532e3b7b's threshold transfer
(val 1.0/h vs test 3.25/h at the 1/h budget, threshold 0.9) is measured on SIM beds the model was built
around — MUSAN says whether the false alarms are a SIM-bed artefact or the model firing on genuinely
unseen noise. PROPOSAL: run it against the current hard-negative model and the pre-hard-negative baseline
on the same MUSAN hours; if MUSAN FA/h at 0.9 is near the SIM test 3.25/h, the transfer gap is a SIM
artefact; if it is much higher, the model has learned SIM-bed texture, not noise rejection.

Tests: `fsp_audio/tests/test_musan.py` (8 passed, 1 skipped — the real-model path needs torch, absent on
this machine; the counting is tested with stub predictors, fetch with a synthetic tarball).

## 2. Fence-damage (7-class detector, v7) — rare by construction; threshold vs ranking undecided

Numbers (v7 eval, 304-image frozen test set c403da4a0ba1): **AP50 0.57, recall 0.652 at working
confidence 0.35**, against test mAP50 0.923 overall — the weakest class by a wide margin.

What the data says (from the simulator and the dataset code, not from a guess):

- A fence cut is one planted change among 1–3 changes per scene (`simulator/src/m-train.js`: `P.changes`
  is 1–3, the kind is uniform over 5 change kinds plus `fence_cut`), and the placement can fail
  (`fencePlace` returns null → skipped). Expected value ≈ **0.3 cuts per scene**, and a cut is visible in
  only some of a scene's 8 frames — so the test split holds on the order of tens of fence-damage boxes,
  against hundreds of person boxes. Repeat-factor sampling repeats images containing it up to 3× in train
  (`RFS_T=0.1, RFS_MAX=3`), which caps the compensation the pipeline already gives it.
- The box itself is hard: an irregular cut ellipse on a fence line 6–35 m from a low robot camera
  (`fencePlace`: 6–35 m), thin, often partly occluded by the fence it sits on, and dropped entirely when
  under 4 px or under 15% visible (`gym/fsp_to_coco.py`). The eval already slices it ("fence damage
  within 15 m", range-50 day/night in `gym/eval_detector.py`), so the distance story is measurable.
- **Threshold vs ranking is undecided from the repo alone.** The v7 eval.json (with `per_image_scores`
  and `pr_curve`) lives on the DGX, not here, and only it can separate "the model ranks fence damage
  fine but 0.35 is too high for it" from "true cuts are never ranked above false positives".

The tool for that decision is in this PR: `gym/per_class_threshold.py` reads any detector eval.json and
reports, per class, best achievable F1 and its threshold, F1/recall at the working confidence, max recall
at any threshold, and a verdict (`threshold` / `ranking` / `too_few_gt` / `ok`). Run on the DGX:

```
python gym/per_class_threshold.py --eval ~/fsp-runs/<v7-run>/eval.json --classes fence_damage
```

- If it says **threshold**: PROPOSAL is a per-class confidence for fence_damage (near the reported
  best-F1 threshold), not more data — a one-line eval/config change, verifiable on the same eval.
- If it says **ranking**: PROPOSAL is data — raise the planted-cut rate (more changes per scene, or a
  dedicated fence-cut scenario) and add closer cuts, since the current 0.3/scene at 6–35 m starves it.
- If it says **too_few_gt** (< 10 test boxes): collect more test boxes first; the AP 0.57 itself is noise.

No code change follows from the analysis alone, so none is made here beyond the tool.

## 3. Dog / handbag (v6 10-class candidate) — data-starved on the synthetic side

Numbers (v6 candidate eval, 272-image **SIM-only** test set — NOT comparable to v8's 0.9416 on the frozen
304-image set): **dog AP50 0.104, recall 0; handbag AP50 0.2255**; candidate SIM mAP50 0.6892. The test
set is synthetic only, so these scores measure the synthetic side, not real photos.

What the data says:

- **Dog:** animals are 0–3 per scene, kind uniform over dog/fox/boar (`m-train.js`), placed 8–50 m away;
  only `dog` is labelled in v6 — fox and boar boxes are dropped (`gym/v6_classes.py`). Expected value
  ≈ **0.5 labelled dogs per scene**, often small and distant, and each scene contributes 8 frames of which
  only some show the animal. COCO rehearsal serves the rarest classes first (`gym/v6_coco.py::pick`),
  so train-side dog coverage from real photos should be the *best* of any class — but the test that
  produced 0.104/0 is SIM-only, so COCO coverage cannot rescue the score. **Recall 0 means not one
  synthetic test dog was matched at confidence 0.35.**
- **Handbag:** synthetic handbags exist only with the v6 extras (which *were* on in `gym/v6_run.sh`):
  0 left items with p=0.25, else 1–3, each a 50/50 suitcase/handbag (`drExtras`), placed 4–30 m.
  Expected value ≈ **0.75 handbags per scene**. The model itself is a 0.32 × 0.22 m box — at 30 m from
  a low camera it is a few pixels, and boxes under 4 px are dropped (`fsp_to_coco.py`); COCO rehearsal
  drops boxes under 6 px on a side (`v6_coco.py`), and handbags in COCO are frequently small, held, or
  occluded. Handbag is a small-box problem on both sides.
- **Most likely cause: data-starved on the synthetic side, for both classes** — half a dog and three
  quarters of a handbag per scene, at distances where the boxes are small, with the test split holding
  only a few dozen such boxes at most. A threshold problem cannot be ruled out (dog recall 0 at 0.35
  could still be a threshold sitting above every dog score), and neither can confusion (dog vs the
  unlabelled fox/boar the model may have learned as "animal"; handbag vs backpack/suitcase, which share
  the left-item rendering). The tool separates the first two:

```
python gym/per_class_threshold.py --eval ~/fsp-v6/run/eval.json --classes dog,handbag
```

  - **threshold** → per-class confidence, as for fence-damage.
  - **ranking** → data: PROPOSAL is a dedicated synthetic boost — more animals per scene with the kind
    forced to dog (or a dog-only scenario), and more left items with the kind forced to handbag at closer
    ranges (4–15 m instead of 4–30 m), plus a check of the exact per-split box counts in
    `~/fsp-v6/data/v6_data_report.json` (the 300-box floor in `gym/v6_data.py` already flags classes
    below it — read that report before changing anything).
  - **too_few_gt** → the 272-image SIM test set may hold < 10 dog/handbag boxes; enlarge the test split
    for these classes before trusting either AP.
- Confusion (dog vs fox/boar, handbag vs backpack) is **not** answered by this tool — it needs the
  per-image predictions matched against the unlabelled boxes, which the eval does not store. PROPOSAL for
  a follow-up: a confusion check that scores the v6 checkpoint on the SIM test frames and reports what
  the dog/handbag false positives actually overlap.

Tests: `gym/tests/test_per_class_threshold.py` (7 passed) covers threshold / ranking / ok / too_few_gt /
coarse-curve fallback / missing class / CLI, on synthetic evals built with the repo's own scorer.

## What is still missing

- MUSAN numbers: fetch + score on the DGX against run-532e3b7b (and the pre-hard-negative baseline).
- The per-class-threshold verdicts for fence_damage (v7 eval), dog and handbag (v6 eval) — one command
  each on the DGX, listed above; the verdicts decide between a per-class threshold and a data change.
- The exact per-split box counts (`v6_data_report.json`, v7 dataset card) — on the DGX, not in this repo.
- A confusion analysis for dog/handbag (PROPOSAL above); the threshold tool does not do confusion.
