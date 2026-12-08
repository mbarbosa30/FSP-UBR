#!/bin/bash
# Score detectors on real robot frames (FIELD), on this machine only. Every number is labelled FIELD.
#
#   FIELD_DATA=<folder> MODELS="ours=$HOME/fsp-runs/<run>:classmaps/ours-7.yaml partner=/path/best.onnx:classmaps/local/partner.yaml" bash gym/field_eval.sh
#   FIELD_DATA=<folder> COMPARE_CONFIG=my-models.yaml bash gym/field_eval.sh       # compare.py config (rfdetr_size, arch per model)
#   curl -fsSL .../get/gym.sh | FIELD=1 FIELD_DATA=<folder> MODELS="..." bash     # the same through the bootstrap
#
# FIELD_DATA can be:
#   * a COCO folder: <folder>/test/_annotations.coco.json (+ images), or _annotations.coco.json at its top,
#     with categories in our 7 classes (person vehicle robot clutter animal anomaly fence_damage);
#     other class names need GT_CLASSMAP (name -> our class, null to drop), as for YOLO
#   * a YOLO folder: data.yaml (names) + images/<split>/ + labels/<split>/*.txt; set GT_CLASSMAP and YOLO_SPLIT (default val)
#   * an ingested + labelled + split folder from ingest_robot.py and dedup.py (it has its own FIELD dataset card)
# Model paths: an RF-DETR run folder or .pth, an .onnx, or a TensorRT plan (only on the device that built it), each with a
# class map, relative to gym/ or absolute (compare.py refuses a map with UNKNOWN classes). Class maps of models that are not ours go in classmaps/local/.
#
# Output (OUT, default ~/fsp-field-evals/<date>-<name>): compare.json + compare.md (per model, per class, per camera, with
# 95% intervals), label_qa.json + .md on the ground truth, fsp-manifest-field-eval.json (hashed, chained, signed if a key
# exists). The original folder is never written to. Nothing is posted unless POST_FIELD=1 (with HJ_URL, HJ_RUNNER_TOKEN):
# then one private FIELD run with the headline numbers only, never frames.
set -euo pipefail
GYM="$(cd "$(dirname "$0")" && pwd)"
PY="${PY:-$HOME/fsp-gym/bin/python}"; [ -x "$PY" ] || PY=python3
: "${FIELD_DATA:?set FIELD_DATA to the folder with the labelled real frames}"
[ -n "${MODELS:-}" ] || [ -n "${COMPARE_CONFIG:-}" ] || { echo "[field] set MODELS=\"name=path:classmap ...\" or COMPARE_CONFIG=<yaml>"; exit 1; }
FIELD_DATA="$(cd "$FIELD_DATA" && pwd)"; NAME="${NAME:-$(basename "$FIELD_DATA")}"
OUT="${OUT:-$HOME/fsp-field-evals/$(date +%Y%m%d-%H%M)-$NAME}"
[ -n "${COMPARE_CONFIG:-}" ] && COMPARE_CONFIG="$(cd "$(dirname "$COMPARE_CONFIG")" && pwd)/$(basename "$COMPARE_CONFIG")"
[ -n "${GT_CLASSMAP:-}" ] && GT_CLASSMAP="$(cd "$(dirname "$GT_CLASSMAP")" && pwd)/$(basename "$GT_CLASSMAP")"
mkdir -p "$OUT"; OUT="$(cd "$OUT" && pwd)"; chmod 700 "$OUT" 2>/dev/null || true
export FSP_SOURCE=FIELD   # every script labels its numbers FIELD and refuses to post frames
say() { printf '\n\033[1m[field] %s\033[0m\n' "$*"; }

if [ -f "$FIELD_DATA/test/_annotations.coco.json" ] && [ -z "${GT_CLASSMAP:-}" ]; then DATA="$FIELD_DATA"; SPLIT=test
elif [ -f "$FIELD_DATA/_annotations.coco.json" ] && [ -z "${GT_CLASSMAP:-}" ]; then DATA="$FIELD_DATA"; SPLIT=.
elif [ -f "$FIELD_DATA/test/_annotations.coco.json" ] || [ -f "$FIELD_DATA/_annotations.coco.json" ]; then
  J="$FIELD_DATA/test/_annotations.coco.json"; [ -f "$J" ] || J="$FIELD_DATA/_annotations.coco.json"
  say "renaming the ground-truth classes through $GT_CLASSMAP (a copy in $OUT/data; the original is untouched)"
  "$PY" "$GYM/field_gt.py" --src "$J" --classmap "$GT_CLASSMAP" --out "$OUT/data"; DATA="$OUT/data"; SPLIT=test
elif [ -f "$FIELD_DATA/data.yaml" ] || [ -f "$FIELD_DATA/dataset.yaml" ] || [ -d "$FIELD_DATA/labels" ]; then
  : "${GT_CLASSMAP:?a YOLO folder needs GT_CLASSMAP=<yaml mapping its class names to ours>}"
  say "converting YOLO split ${YOLO_SPLIT:-val} to COCO in $OUT/data (images are symlinks)"
  "$PY" "$GYM/field_gt.py" --src "$FIELD_DATA" --split "${YOLO_SPLIT:-val}" --classmap "$GT_CLASSMAP" --out "$OUT/data"; DATA="$OUT/data"; SPLIT=test
else
  echo "[field] $FIELD_DATA is not a labelled set I can read. It needs one of:"
  echo "  COCO: test/_annotations.coco.json (or _annotations.coco.json) next to the images"
  echo "  YOLO: data.yaml with names, images/<split>/*.jpg and labels/<split>/*.txt (then set GT_CLASSMAP)"
  echo "  or: unlabelled frames -> gym/ingest_robot.py, label them, then gym/dedup.py --split"
  ls -la "$FIELD_DATA" | head -20
  exit 1
fi
GT="$DATA/$SPLIT/_annotations.coco.json"

say "label QA on the ground truth ($GT)"
if ! "$PY" "$GYM/label_qa.py" --coco "$GT" --images "$DATA/$SPLIT" --out "$OUT"; then
  echo "[field] REFUSED: label QA failed. No scoring, attestation or publication was performed." >&2
  [ -f "$OUT/label_qa.md" ] && cat "$OUT/label_qa.md" >&2
  exit 1
fi
grep -m1 "^# Label QA" "$OUT/label_qa.md"

say "scoring on $(basename "$DATA")/$SPLIT (FIELD, this machine only)"
ARGS=()
for m in ${MODELS:-}; do ARGS+=(--model "$m"); done
( cd "$GYM" && "$PY" compare.py ${COMPARE_CONFIG:+--config "$COMPARE_CONFIG"} --data "$DATA" --split "$SPLIT" --label FIELD --out "$OUT" \
    ${CONF:+--conf "$CONF"} ${LIMIT:+--limit "$LIMIT"} --dump-frames "${DUMP_FRAMES:-0}" "${ARGS[@]}" )

"$PY" -c "
import os, sys; sys.path.insert(0, '$GYM'); import provenance
out, gt = sys.argv[1], sys.argv[2]
att = provenance.attest(out, 'field-eval', [os.path.join(out, f) for f in ('compare.json', 'compare.md', 'label_qa.json')], [gt], label='FIELD')
print('[field] results hashed' + (' and signed (key ' + att['key_id'] + ')' if att['signed'] else '') + ': manifest ' + att['manifest_sha256'][:16])
" "$OUT" "$GT"

if [ -n "${POST_FIELD:-}" ] && [ -n "${HJ_URL:-}" ] && [ -n "${HJ_RUNNER_TOKEN:-}" ]; then
  say "posting the headline numbers as a private FIELD run (no frames)"
  "$PY" -c "
import json, os, sys; sys.path.insert(0, '$GYM/../runner'); sys.path.insert(0, '$GYM')
from hj import Hub; import provenance
out = sys.argv[1]; r = json.load(open(os.path.join(out, 'compare.json')))
hub = Hub(source='FIELD')
heads = {m['name']: {'map50_common': m['common']['map50'], 'recall_common': m['common']['recall'], 'ci95': m['common']['ci95'], 'false_alarms_per_image': m['common']['false_alarms_per_image'], 'file_sha256': m['file_sha256']} for m in r['models']}
run = hub.start_run('field eval ' + os.path.basename(out), kind='eval', source='FIELD', config={'label': 'FIELD', 'images': r['images'], 'test_set_sha256': r['test_set_sha256'], 'common_classes': r['common_classes'], 'models': list(heads)}, track=False)
run.finish('done', {'label': 'FIELD', 'source': 'field', 'images': r['images'], 'test_set_sha256': r['test_set_sha256'], 'models': heads, 'attestation': provenance.public_attestation(out, 'field-eval')})
print('[field] posted private run', run.id)
" "$OUT"
fi
say "done (FIELD, local): $OUT/compare.md"
echo "  keep $OUT private: it describes real frames. frames.json (DUMP_FRAMES=N) holds thumbnails; open it in the private compare viewer locally."
