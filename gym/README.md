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

## 4 · Real data (planned; needs a site owner's go-ahead)
Fine-tune from the synthetic checkpoint on a partner's own labelled frames, and compare with a real-only run on the same
real validation split. That comparison answers "does FSP data help?":
```sh
python gym/train_detector.py --data <real-coco> --name "det-A real only" --epochs 30 --model-id hj/patrol-det-a
python gym/train_detector.py --data <real-coco> --init ~/fsp-runs/<date>-det-b-synth-pre-train --name "det-B real fine-tune" --model-id hj/patrol-det-b
```
(`--init` takes a checkpoint file or a run folder; with a folder it picks the best checkpoint.)

Without the HJ_ variables every script still runs and writes its files locally.
