# Gym: train a patrol detector on the DGX

Synthetic frames from the FSP simulator → a COCO dataset → RF-DETR on the DGX → a score per class and per
condition, with confidence intervals in the Gym. Everything stays on your machines; the hub only receives numbers.

**What the data looks like.** Each capture is one site and one seed: time of day, weather, lens faults, people,
vehicles, animals and planted changes (left bags, jerrycans, ladders, spills, parked vans, and **fence damage**: a
crawl hole or a cut slit in the real fence line, with torn wire ends and a bent-back flap). Frames are rendered from a
small ground robot's RGB camera (`--cam low-025-rgbd`, the default: about 0.25 m up, 79.2° horizontal field of view; an assumption to be
confirmed against any real robot; `low-019`, `tall-060` and `fsp` are the other profiles). Labels are exact: boxes, masks, depth, LiDAR. Classes for the detector: person, vehicle, robot,
clutter, animal, anomaly, fence_damage.

## 1 · Make captures (on the Mac: it has a GPU and Chrome)
```sh
git clone https://github.com/mbarbosa30/FSP-UBR && cd FSP-UBR
python3 -m pip install playwright && python3 -m playwright install chromium
python3 gym/make_dataset.py --out ~/fsp-data --seeds 1-60 --workers 3 --no-pairs
```
5 sites × 60 seeds × 8 frames = 2,400 images. It prints the time left; stop and rerun any time (finished captures are skipped).

## 2 · Copy to the DGX
```sh
rsync -a --progress ~/fsp-data ~/FSP-UBR <you>@<dgx-tailscale-ip>:~/
```

## 3 · Train and score, one command, in tmux
```sh
ssh <you>@<dgx-tailscale-ip>
tmux new -s gym
export HJ_URL=https://fsp-ubr.marco-149.workers.dev
export HJ_RUNNER_TOKEN=…            # paste from your password manager; optional, gives live curves in the Gym
TORCH_ENV=<shared torch venv> bash ~/FSP-UBR/gym/quickstart.sh
```
`quickstart.sh` sets up `~/fsp-gym` the first time, converts the captures (`fsp_to_coco.py`), trains RF-DETR small for
40 epochs (`train_detector.py`) and scores it on the held-out captures (`eval_detector.py`). Detach with Ctrl-b d;
reattach with `tmux attach -t gym`. Knobs: `SIZE=nano|small|medium EPOCHS=… NAME=… MODEL_ID=…` (see the script header).
`GEN=here` renders the captures on the DGX instead (headless Chrome over EGL; try `GL=vulkan` if that fails).

What you get in `~/fsp-runs/<date>-<name>/` (one folder per run): checkpoints, `metrics.csv`, `summary.json`, and `eval.json` with mAP50, recall per
class and per time of day × weather, false alarms per image and milliseconds per image. In the Gym: the training curve
live, and the leaderboard **Benchmarks → Detector by condition** with one row per class × condition.

## 3b · Camera profiles, about 2 hours (`CAMS=1`)
Real robots differ in camera height, lens and image size, and none of those is measured yet. `CAMS=1` renders 400 new
captures from the profiles in `gym/camera_profiles.json` (variant A: wide webcam at about 15 to 21 cm, 672x376;
variant B: RGB-D colour stream, height unknown so 10 to 60 cm; a 10 to 60 cm sweep), adds 300 older fixed-camera
captures, fine-tunes the long model at 640x640 (a common deploy input size) with a 70 minute training cap,
and scores the result per camera profile and per lens-height bin with Clopper-Pearson 95 % intervals. Before training
it scores the long model on the same test split (locally, nothing posted) so you get a before/after. At the end it
re-scores the two small early models on the shared test set. Details, timings and open questions: `docs/gym-cameras.md`.
```sh
curl -fsSL https://fsp-ubr.marco-149.workers.dev/get/gym.sh | CAMS=1 bash
```
Every score is SIM (rendered frames). Unknown camera values are ranges in the profile file, never guesses.

## 3c · Post a run afterwards (`post_run.py`)

A run trained without `HJ_URL` and `HJ_RUNNER_TOKEN` still writes everything locally. Post it later (safe to repeat; it
skips epochs the hub already has):

```bash
export HJ_URL=https://fsp-ubr.marco-149.workers.dev HJ_RUNNER_TOKEN=...
python3 gym/post_run.py ~/fsp-runs/<folder>            # or: curl -fsSL $HJ_URL/get/gym.sh | SRC=~/fsp-gym-post POST_RUN=~/fsp-runs/<folder> bash
```

It sends the curves, the final test score, the parent's baseline on the same test split, the dataset split counts and
the summary. Machine load is only recorded live. `quickstart.sh` runs it at the end of every run with the token.

## 3d · One scorer, correct input size, and the next run (`FIX_SCORES=1`, `CAMS2=1`)
**One scorer.** `detscore.py` holds the matching rules, the small-box rule and the AP. `eval_detector.py` (the hub's score)
and `compare.py` (the model comparison) both import it, and `tests/test_detscore.py` checks they give the same number on the
same predictions. AP above 1, or more hits than ground truth, raises `ScoreError` and nothing is posted.

**Input size.** `rfdetr_load.py` decides it once: `resolution:` in the compare config, else the run's `config.json`, else what
the checkpoint records, else the class default with a warning. On 4 Dec `compare.py` built `RFDETRSmall(pretrain_weights=...)`
with no resolution, which gives the class default of 512 and does not read the checkpoint, so the 640 run was scored at 512
(0.856) while `eval_detector.py` scored it at its own 640 (0.907). The parent was trained at 512, so it agreed. Any .pth that
was trained at another size and compared this way was scored too low.

**Terminal noise.** torch, rfdetr and transformers warnings (jit deprecations, TracerWarnings, `loss_type=None`, and "Model is not optimized for inference" which fires on the source model even after `inference(compile)`) are hidden by default. Our `[eval]`/`[fix]`/`[post]` lines and real errors still print. `VERBOSE=1` restores everything.

**Inference path.** `.pth` models run through `model.inference()` (rfdetr's optimized predictor) when it exists, checked against
plain `predict` on the first test image, with a clean fallback (`--no-optimize` turns it off). The mode used is in `eval.json`
and in the compare table. ONNX tries TensorRT, then CUDA, then CPU (`--ort-providers`), and the table shows what ran. All
latency is HOST (the machine that ran it), never a robot-computer number.

**Re-score a finished run** (the old score stays, marked superseded; the run page lists both):
```
HJ_URL=https://fsp-ubr.marco-149.workers.dev HJ_RUNNER_TOKEN=<your token> FIX_SCORES=1 bash -c 'curl -fsSL $HJ_URL/get/gym.sh | bash' 2>&1 | tee ~/fix-scores.log
```
It scores the run and its parent on the run's own test split, runs `compare.py` on the same checkpoints and stops if the two
tools differ by more than 0.002 mAP50, then posts with `post_run.py --rescore`.

**Next run** (`CAMS2=1`): reuses the cams captures, renders 200 more from the sweep profile (`ADD_CAPTURES=sweep@81-120`), keeps
only 20 seeds of the old fixed-camera set so the train split stays near the same size, repeat factor sampling on train
(`RFS_T=0.1`, `RFS_MAX=3`: fence_damage and anomaly repeat more, valid and test never repeat), starts from the better of the last
cams run and its parent (`INIT=best`, `pick_init.py`), sizes the epochs to the 70 min cap (`EPOCHS=auto`), scores the model it started
from on the new test split, and compares the new model with its start and the long run at the end (`COMPARE=1`, local, sim only).
It writes a new COCO folder (`~/fsp-data-v4-cams2-coco`), so the cams run's test split stays intact.

## 4 · Real data (planned; needs a site owner's go-ahead)
Fine-tune from the synthetic checkpoint on a partner's own labelled frames, and compare with a real-only run on the same
real validation split. That comparison answers "does FSP data help?":
```sh
python gym/train_detector.py --data <real-coco> --name "det-A real only" --epochs 30 --model-id hj/patrol-det-a
python gym/train_detector.py --data <real-coco> --init ~/fsp-runs/<date>-det-b-synth-pre-train --name "det-B real fine-tune" --model-id hj/patrol-det-b
```
(`--init` takes a checkpoint file or a run folder; with a folder it picks the best checkpoint.)

Without the HJ_ variables every script still runs and writes its files locally.

## 5 · Compare detectors (sim only)
`compare.py` scores N detectors on the same held-out synthetic frames and writes `compare.json` + `compare.md`. Every number is labelled
SIM. Latency is measured on the machine you run it on and labelled HOST, so it says nothing about the robot computer.
```sh
python gym/compare.py --config gym/compare.models.example.yaml --out ~/fsp-runs/compare-1 --dump-frames 80
```
It reports mAP50 per model (over its own classes and over the classes every model can name), AP50 and recall per class with
Clopper-Pearson 95% intervals, false alarms per image, and all of that by camera profile (`ugv-a`, `ugv-b`, `sweep`, plus
legacy names such as `low-025-rgbd`) and by camera height bin (`10-15cm` … `45-61cm`, the same labels as `eval_detector.py`).
Profile, height and height bin come from `_manifest.jsonl` (preferred) or `_conditions.json` (`profile`, `cam_h`, `hbin`),
or from `--meta file.json`. Images with neither stay out of the bins and are counted in the notes.

Class maps (`classmaps/*.yaml`) say which output channel is which class and how it maps onto our 7. A template with `UNKNOWN`
names is refused. Use `classmaps/import_classes.py` to read a model's list from its own profile file; the result goes under
`classmaps/local/`, which is git ignored. The map onto our classes is a proposal until the model owner confirms it.

`--dump-frames N` also writes `frames.json` (thumbnails and boxes of every model). Open the private compare viewer from the repo
(from disk, or the gated path on the hub) and load that file in the browser to flip through frames with each model in its own
colour. Keep `frames.json` and the model files private. `compare_smoke.py` is the CPU smoke test (no real model needed).

## 4 · Real robot data (FIELD)

Bags, `.mcap` and rover videos become a FIELD dataset on the DGX with `ingest_robot.py` (frames, unlabelled COCO,
per-frame provenance, a Label Studio / CVAT task), then `label_qa.py` and `dedup.py --split`. `field_eval.sh` (or
`FIELD=1` through `gym.sh`) scores our checkpoints and partner `.pth` / `.onnx` models on labelled real frames, locally.
FIELD frames never leave the machine and FIELD numbers are private. Every step is hashed, chained and, with
`sign.py keygen`, signed. Full guide: `docs/real-data.md`. Tests: `python -m pytest gym/tests` (needs `rosbags`,
`opencv`, `pyyaml`; skips what is missing).

## Full FSP training run on the DGX

Run inside `tmux` on the DGX. The launcher verifies and downloads the pinned bundle, restores
`HJ_URL` / `HJ_RUNNER_TOKEN` from the private `~/.fsp/hub.env` created by `FIELD_WATCH=1`,
bootstraps `~/fsp-gym` from the shared CUDA PyTorch environment if needed, and checks CUDA before
starting the full pipeline. `REPLACE=1` stops a leftover full-run process if one is still alive; `NEW=1` archives the previous
`~/fsp-full/current` state and starts a new run rather than resuming it.

```sh
curl -fsSL https://raw.githubusercontent.com/mbarbosa30/FSP-UBR/main/web/get/gym.sh | REPLACE=1 NEW=1 FSP_FULL=1 bash
```

The runner detaches itself and follows the log. You can safely close this terminal; follow progress with
`tail -f ~/fsp-full/current.log`. The hub receives live stage/metric updates when the saved runner token is present.
The full run still blocks shadow packaging unless ONNX passes parity on the complete frozen test split.
