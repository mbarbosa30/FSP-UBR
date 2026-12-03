# Gym: train a patrol detector on the DGX

Four steps. Everything stays on your machines; the hub only receives numbers.

**1. Make synthetic data** (on your Mac is fastest; it needs Chrome):
```sh
pip install playwright && python -m playwright install chromium
python gym/make_dataset.py --out ~/fsp-data --seeds 1-100 --frames 8
```
About 500 captures × 8 frames. Stop and rerun any time: finished captures are skipped.

**2. Copy it to the DGX and convert it to COCO:**
```sh
rsync -aP ~/fsp-data gym runner user@dgx:~/fsp/
ssh user@dgx 'python3 ~/fsp/gym/fsp_to_coco.py ~/fsp/fsp-data ~/fsp/coco-synth'
```

**3. Set up once on the DGX:** `TORCH_ENV=<shared torch venv> sh ~/fsp/gym/setup.sh`

**4. Train, in tmux so it survives disconnects:**
```sh
tmux new -s gym
source ~/fsp-gym/bin/activate && cd ~/fsp
export HJ_URL=https://fsp-ubr.marco-149.workers.dev HJ_RUNNER_TOKEN=...   # optional: live curves in the Gym
python gym/train_detector.py --data coco-synth --name "det-B synth pre-train" --epochs 30
```
Then fine-tune on real images (UBR's COCO split) from the synthetic checkpoint, and compare with a real-only run:
```sh
python gym/train_detector.py --data <real-coco> --name "det-A real only" --epochs 30
python gym/train_detector.py --data <real-coco> --init runs/det-b-synth-pre-train/checkpoint_best_total.pth --name "det-B real fine-tune" --epochs 30
```
The better validation mAP on the same real split answers "does FSP data help?". Without the HJ_ variables the
scripts still work and write `runs/<name>/hj_metrics.jsonl` and `summary.json`.
