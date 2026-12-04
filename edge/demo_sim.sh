#!/usr/bin/env bash
# Shadow-mode demo on a laptop: no ROS, no GPU, no robot. Everything goes to one folder (default /tmp/fsp-edge-demo).
#
#   edge/demo_sim.sh                       # a synthetic 60 s scene (made with ffmpeg if present, else generated in memory)
#   edge/demo_sim.sh path/to/video.mp4     # any video file (needs ffmpeg)
#   edge/demo_sim.sh --rosbridge ws://localhost:9090
#                                          # also read odometry/events from the FSP simulator's ROS 2 bridge
#                                          # (rosbridge_server running; the simulator's Bridge tab connected)
#
# What it shows: our detector next to a reference in a side-by-side JSONL log; clips recorded on triggers (10 s before,
# 5 s after) as MCAP; every clip hashed, signed and chained; the upload policy per link; tamper detection; an OTA install,
# a failed health check and the automatic rollback. The stub detector and reference are fixtures, not models.
set -euo pipefail
cd "$(dirname "$0")/.."
PY="${PYTHON:-python3}"
DIR="${EDGE_DEMO_DIR:-/tmp/fsp-edge-demo}"
SRC="" ; ROSBRIDGE=""
while [ $# -gt 0 ]; do
  case "$1" in
    --rosbridge) ROSBRIDGE="$2"; shift 2;;
    --help|-h) sed -n 2,14p "$0"; exit 0;;
    *) SRC="$1"; shift;;
  esac
done

"$PY" - <<'PYEOF' || { echo "missing Python packages: pip install -r edge/requirements.txt"; exit 1; }
import numpy, PIL, yaml, cryptography, mcap  # noqa
PYEOF

rm -rf "$DIR"; mkdir -p "$DIR"
CFG=edge/config.example.yaml
ARGS=(--config "$CFG" --state-dir "$DIR" --gen-keys)
[ -n "$ROSBRIDGE" ] && ARGS+=(--rosbridge "$ROSBRIDGE" --realtime)   # odometry is stamped with the wall clock, so pace the video at real time

if [ -z "$SRC" ]; then
  if command -v ffmpeg >/dev/null; then
    echo "== making a 60 s synthetic video (ffmpeg)"; "$PY" -m edge.synth --out "$DIR/demo.mp4" >/dev/null; SRC="$DIR/demo.mp4"
  else
    echo "== ffmpeg not found: using the in-memory synthetic scene"; SRC="synthetic"
  fi
fi

echo "== 1. shadow run on $SRC (the sidecar publishes nothing; it only writes files under $DIR)"
"$PY" -m edge.shadow "${ARGS[@]}" --source "$SRC" > "$DIR/run.json"
"$PY" - "$DIR" <<'PYEOF'
import json, sys
d = sys.argv[1]; r = json.load(open(d + "/run.json")); s = json.load(open(d + "/status.json"))
print(f"   frames {r['frames_seen']}, detector runs {r['frames_processed']}, events {r['events']}, triggers {r['triggers']}")
print(f"   status.json: role={s['role']} publishes={s['publishes']} p95 latency={s['p95_latency_ms']} ms")
PYEOF
echo "   side-by-side log, first frame where either detector saw something:"
"$PY" - "$(ls "$DIR"/logs/*.jsonl | head -1)" <<'PYEOF'
import json, sys
for l in open(sys.argv[1]):
    r = json.loads(l)
    if r["own"] or r["ref"]:
        print("     seq", r["seq"], "ours:", [(d["label"], d["score"]) for d in r["own"]], "reference:", [(d["label"], d["score"]) for d in r["ref"] or []]); break
PYEOF

echo; echo "== 2. clips: signed, chained, encrypted at rest"
"$PY" - "$DIR" <<'PYEOF'
import json, os, sys
from mcap.reader import make_reader
sys.path.insert(0, ".")
from edge import sign
from edge.store import Store
d = sys.argv[1]
st = Store(d + "/store", d + "/keys/store.key")
for e in st.list_events():
    m = st.manifest(e)
    ok, why = sign.verify_file(os.path.join(st.event_dir(e), "event.json"))
    p = st.decrypt_to(e, m["files"][0]["name"], d + "/last.mcap")
    s = make_reader(open(p, "rb")).get_summary()
    span = (s.statistics.message_end_time - s.statistics.message_start_time) / 1e9
    print(f"   {e}: priority {m['priority']}, {span:.0f} s, frames {m['counts'].get('/camera/compressed')}, sig: {why}, hashes: {st.verify_event(e)[1]}")
print("   chain:", sign.Chain(d + "/chain.jsonl").verify()[1])
PYEOF
if [ -f gym/sign.py ]; then echo -n "   gym/sign.py chain-verify (same format, other implementation): "; "$PY" gym/sign.py chain-verify "$DIR/chain.jsonl"; fi
echo "   open $DIR/last.mcap in Foxglove Studio to scrub the last clip (image, odometry, both detectors' boxes)"

echo; echo "== 3. upload policy: what each link may carry (target = a local folder standing in for private storage)"
for LINK in lora lte wifi_dock; do
  rm -rf "$DIR/outbox"
  "$PY" -m edge.uploader --config "$CFG" --state-dir "$DIR" heartbeat >/dev/null
  # reset sent items so every link starts from the same queue
  "$PY" - "$DIR" <<'PYEOF'
import sqlite3, sys
db = sqlite3.connect(sys.argv[1] + "/queue.sqlite"); db.execute("UPDATE items SET state='pending', sent=0"); db.commit()
PYEOF
  "$PY" -m edge.uploader --config "$CFG" --state-dir "$DIR" run --link "$LINK" > "$DIR/up.json"
  "$PY" - "$LINK" "$DIR" <<'PYEOF'
import json, os, sys
link, d = sys.argv[1], sys.argv[2]
r = json.load(open(d + "/up.json"))
kinds = {}
for _, k, _, n in r["sent"]:
    kinds[k] = kinds.get(k, 0) + 1
clips = sum(1 for a, _, fs in os.walk(d + "/outbox") for f in fs if f.endswith(".mcap"))
print(f"   {link:10s} sent {kinds or 'nothing'}; clips on the target: {clips}")
PYEOF
done

echo; echo "== 4. tamper detection on what arrived at the dock"
EV=$(ls "$DIR/outbox" | grep -v '^\.' | grep -v '^_' | head -1)
"$PY" gym/sign.py verify "$DIR/outbox/$EV/event.json" 2>/dev/null || "$PY" - "$DIR/outbox/$EV/event.json" <<'PYEOF'
import sys; sys.path.insert(0, "."); from edge import sign; print("  ", sign.verify_event(sys.argv[1]))
PYEOF
"$PY" - "$DIR/outbox/$EV" <<'PYEOF'
import sys, os; sys.path.insert(0, "."); from edge import sign
d = sys.argv[1]; clip = [f for f in os.listdir(d) if f.endswith(".mcap")][0]
b = bytearray(open(os.path.join(d, clip), "rb").read()); b[len(b)//2] ^= 1
open(os.path.join(d, clip), "wb").write(b)
print("   after flipping one bit in the clip:", sign.verify_event(os.path.join(d, "event.json")))
PYEOF

echo; echo "== 5. OTA: signed bundle, A/B slots, health check, automatic rollback"
mkdir -p "$DIR/payload"; echo "version: 1.0.0" > "$DIR/payload/config.yaml"; echo '{"components":[{"name":"edge","version":"1.0.0"}]}' > "$DIR/payload/sbom.json"
OTA=("$PY" -m edge.ota --config "$CFG" --state-dir "$DIR")
"${OTA[@]}" build --src "$DIR/payload" --out "$DIR/b1.tar" --version 1.0.0 --key-dir "$DIR/relkey" --rings shadow,canary,fleet | tail -2 | tee "$DIR/build.txt" | sed 's/^/   /'
PUB=$("$PY" -c "import base64,sys; sys.path.insert(0,'.'); from edge import sign; print(base64.b64encode(sign.KeyStore('$DIR/relkey').public()).decode())")
OTA+=(--trusted-key "$PUB")
echo "   not docked: $("${OTA[@]}" install "$DIR/b1.tar" --health-cmd true || true)"
touch "$DIR/DOCKED_IDLE"
echo "   docked, healthy: $("${OTA[@]}" install "$DIR/b1.tar" --health-cmd true)"
echo "version: 1.1.0 (broken)" > "$DIR/payload/config.yaml"; sed -i 's/1.0.0/1.1.0/' "$DIR/payload/sbom.json"
"${OTA[@]}" build --src "$DIR/payload" --out "$DIR/b2.tar" --version 1.1.0 --key-dir "$DIR/relkey" --rings shadow,canary,fleet >/dev/null
echo "   docked, health check fails: $("${OTA[@]}" install "$DIR/b2.tar" --health-cmd false)"
echo "   running release: $(cat "$DIR/ota/current/config.yaml")  (current -> $(readlink "$DIR/ota/current"))"
echo "   same bad version again: $("${OTA[@]}" install "$DIR/b2.tar" --health-cmd true || true)"
echo; echo "Done. Everything is in $DIR"
