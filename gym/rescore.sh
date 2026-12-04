#!/bin/bash
# Re-score the two small early models with today's scoring script on one shared test set, so every model card on the hub
# is comparable: same images (the held-out split of ~/fsp-data-v2), same matching rules, same small-box handling.
#   bash gym/rescore.sh                       # finds the run folders by their hub run id, or by folder name
#   COCO=~/fsp-data-v2-coco bash gym/rescore.sh
# Their old cards were scored on 32 and 16 images with the scoring bug that was fixed on 4 Dec. Nothing is retrained.
set -uo pipefail
GYM="$(cd "$(dirname "$0")" && pwd)"
PY="${PY:-$HOME/fsp-gym/bin/python}"
COCO="${COCO:-$HOME/fsp-data-v2-coco}"
[ -f "$COCO/test/_annotations.coco.json" ] || { echo "[rescore] no test split at $COCO/test; set COCO=<the folder the long run used>"; exit 0; }
find_run() {   # $1 run id, $2 folder-name pattern
  local f
  for f in "$HOME"/fsp-runs/*/summary.json "$HOME"/fsp-gym-src/gym/runs/*/summary.json "$HOME"/FSP-UBR/gym/runs/*/summary.json; do
    [ -f "$f" ] && grep -q "\"$1\"" "$f" && { dirname "$f"; return; }
  done
  for f in "$HOME"/fsp-runs/*"$2"*/ "$HOME"/fsp-gym-src/gym/runs/"$2"/ "$HOME"/FSP-UBR/gym/runs/"$2"/; do
    [ -d "$f" ] && ls "$f"/*.pth >/dev/null 2>&1 && { echo "${f%/}"; return; }
  done
}
n=0
while read -r RID PAT MID SIZE; do
  DIR="$(find_run "$RID" "$PAT")"
  if [ -z "$DIR" ]; then echo "[rescore] $MID: no run folder found for $RID (looked in ~/fsp-runs and ~/fsp-gym-src/gym/runs); skipped"; continue; fi
  echo "[rescore] $MID <- $DIR"
  "$PY" "$GYM/eval_detector.py" --data "$COCO" --split test --ckpt "$DIR" --size "$SIZE" --model-id "$MID" --run-id "$RID" --replay 0 \
    --out "$DIR/rescore-$(date +%Y%m%d)" && n=$((n + 1))
done <<'RUNS'
run-6be83801 quick-run hj/patrol-det-quick nano
run-b1e16edc first-run hj/patrol-det-first nano
RUNS
echo "[rescore] re-scored $n of 2 small models on $(basename "$COCO")/test"
