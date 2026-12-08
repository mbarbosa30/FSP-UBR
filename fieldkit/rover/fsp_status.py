"""The rover's heartbeat for the status page: what it found, what it holds, what is waiting. Counts only, no data."""
import glob, json, os, shutil, sys, time
E = os.environ.get; D = E("FSP_DATA", "/data/fsp-field"); H = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, H)
try:
    gate = json.loads(sys.argv[1]) if len(sys.argv) > 1 else {}
except Exception:
    gate = {}
ses = []
for S in sorted(glob.glob(os.path.join(D, "*", "session.json")))[-30:]:
    d = os.path.dirname(S)
    try:
        s = json.load(open(S))
    except Exception:
        continue
    size = sum(os.path.getsize(p) for p in glob.glob(d + "/**/*", recursive=True) if os.path.isfile(p))
    ses.append({"name": os.path.basename(d), "closed": os.path.exists(d + "/CLOSED"), "uploaded": os.path.exists(d + "/UPLOADED"), "bytes": size,
                "clips": (s.get("clips") or {}).get("kept"), "hours": round((s.get("duration_s") or 0) / 3600, 2)})
cur = open(os.path.join(D, ".current")).read().strip() if os.path.exists(os.path.join(D, ".current")) else None
try:
    import fsp_ubr; ubr = fsp_ubr.discover()
except Exception:
    ubr = {}
pkg = os.path.join(E("FSP_SHADOW_PKG", "/etc/fsp-rover/shadow"), "card.json")
card = json.load(open(pkg)) if os.path.exists(pkg) else {}
mem = {k: int(v.split()[0]) // 1024 for k, v in (l.split(":", 1) for l in open("/proc/meminfo")) if k in ("MemTotal", "MemAvailable")}
du = shutil.disk_usage(D)
print(json.dumps({"schema": "fsp.rover-status/1", "robot": E("FSP_ROBOT"), "t": time.time(), "recording": os.path.basename(cur) if cur else None,
                  "gate": {k: gate.get(k) for k in ("power", "net", "verdict", "why")}, "disk_free_gb": round(du.free / 1e9, 1), "mem_avail_mb": mem.get("MemAvailable"),
                  "ubr_sources": {k: bool(v) for k, v in ubr.items()}, "shadow_package": (card.get("model_sha256") or "")[:8] or None,
                  "recorder": open(os.path.join(H, "VERSION")).read().strip() if os.path.exists(os.path.join(H, "VERSION")) else None,
                  "sessions": ses, "pending": sum(1 for x in ses if x["closed"] and not x["uploaded"]), "pending_bytes": sum(x["bytes"] for x in ses if x["closed"] and not x["uploaded"])}))
