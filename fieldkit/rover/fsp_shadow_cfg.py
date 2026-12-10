"""Writes the edge shadow's config for this rover and session, from edge/config.example.yaml (unknown keys are an error
there, so only existing keys are changed). Our detector watches the same MJPEG stream the robot serves; it publishes
nothing, keeps no clips of its own (the session's clipper does that) and logs every detection with its score."""
import json, os, sys
import yaml

ex, out, session, pkg = sys.argv[1:5]
E = os.environ.get
c = yaml.safe_load(open(ex)); card = json.load(open(os.path.join(pkg, "card.json")))
c["robot_id"] = E("FSP_ROBOT", "rover"); c["label"] = "FIELD"
c["source"].update(kind="mjpeg", url=E("FSP_MJPEG_URL", "http://127.0.0.1:8090/clean"), realtime=False)
c["camera"]["profile"] = E("FSP_CAMERA_PROFILE", "zed2i-19cm") or None
# CPU unless a coordinated bench trial sets FSP_SHADOW_PROVIDERS. The robot's own stack keeps the GPU.
providers = [p.strip() for p in E("FSP_SHADOW_PROVIDERS", "CPUExecutionProvider").split(",") if p.strip()]
c["detector"].update(kind="onnx", model=os.path.join(pkg, "model.onnx"), decoder=card.get("decoder", "rfdetr"), labels=card["labels"],
                     input_size=int(card.get("input_size", 512)), providers=providers,
                     intra_op_threads=int(E("FSP_SHADOW_THREADS", "2")), gpu_mem_limit_mb=int(E("FSP_SHADOW_GPU_MB", "0" if providers == ["CPUExecutionProvider"] else "768")))
c["reference"] = {"kind": "none"}
sd = os.path.join(session, "shadow")
c["shadow"].update(max_fps=float(E("FSP_SHADOW_FPS", "2")), gpu_duty=float(E("FSP_SHADOW_DUTY", "0.25")), nice=19,
                   kill_switch_file=os.path.join(sd, "KILL"), status_file=os.path.join(sd, "status.json"), log_dir=os.path.join(sd, "logs"))
th = card.get("thresholds_at_5_fp_per_1k") or {}
c["triggers"]["near_threshold"]["thresholds"] = {**{k: v["threshold"] for k, v in th.items()}, "default": 0.4}
c["triggers"]["operator_flag"]["file"] = os.path.join(sd, "FLAG")
c["recorder"].update(dir=os.path.join(E("FSP_RING_DIR", "/dev/shm/fsp-ring"), "edge-" + os.path.basename(session)), max_events_per_hour=0)
k = os.path.join(E("FSP_DATA", "/data/fsp-field"), ".edge-keys")
c["signing"].update(key_dir=k, generate_if_missing=True, required=False)
c["store"].update(dir=os.path.join(sd, "store"), key_file=os.path.join(k, "store.key"), generate_key_if_missing=True)
c["uploader"].update(queue_db=os.path.join(sd, "queue.sqlite"), link_file=os.path.join(sd, "LINK"), target={"kind": "folder", "path": os.path.join(sd, "outbox")})
c["ota"]["root"] = os.path.join(sd, "ota"); c["ota"]["docked_idle_file"] = os.path.join(sd, "DOCKED_IDLE")
os.makedirs(sd, exist_ok=True); yaml.safe_dump(c, open(out, "w"), sort_keys=False)
