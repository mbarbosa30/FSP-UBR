# edge/: shadow sidecar, key-clip recorder, signed store, uploader and OTA

A skeleton that runs on a laptop with no ROS and no GPU. Design, decisions, what we know about UBR's robots (with file and line citations) and the open questions: [docs/edge-shadow-ota.md](../docs/edge-shadow-ota.md). Nothing here has run on a Jetson, and nothing deploys itself anywhere.

```bash
pip install -r edge/requirements.txt          # numpy Pillow PyYAML cryptography mcap (+ onnxruntime, websocket-client if used)
python -m pytest edge/tests                   # about 20 s; add `pip install onnx pytest`
edge/demo_sim.sh                              # the whole story on a synthetic scene, into /tmp/fsp-edge-demo
edge/demo_sim.sh clip.mp4                     # on your own video (needs ffmpeg)
edge/demo_sim.sh --rosbridge ws://localhost:9090   # also read odometry and weather from the FSP simulator's ROS 2 bridge
```

Pieces (each is a module with a `python -m edge.<name>` entry point where it makes sense):

| Module | Does |
| --- | --- |
| `shadow` | frames in, our detector next to a reference, side-by-side JSONL log, triggers, clips. Publishes nothing. Kill switch file. |
| `triggers` | pure functions: disagreement, near threshold, person_lying/anomaly, rare class, night/rain, OOD, operator flag, 1% sample |
| `recorder` | ring buffer, MCAP clip with 10 s pre-roll and 5 s post-roll, event manifest |
| `sign` | ed25519 signatures and a hash chain, same formats as `gym/sign.py` |
| `store` | AES-GCM encrypted clips, 30 day retention, quota |
| `uploader` | priority queue, per-link policy (no clip over LTE or LoRa), daily budget, resumable transfer to private storage |
| `ota` | signed bundles, A/B slots, atomic switch, health check, automatic rollback, staged rings |

Configuration is one YAML file ([config.example.yaml](config.example.yaml)); an unknown key is an error. Camera and mount height are a selectable profile, because they are not final (Francisco, 4 Dec 2026 chat): `zed2i-19cm` (ZED 2i, lens 19 cm from the ground, left eye 672x376, MJPEG `/clean` on port 8090) and `realsense-tbd` (every field null until the model and height are confirmed). Unknown fields stay null; nothing is filled in with a guessed value. The stub detector and reference are test fixtures: they find coloured boxes in the synthetic scene and say nothing about any model.
