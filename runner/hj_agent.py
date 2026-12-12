"""huggingJorge agent: reports this machine's load and runs approved jobs from the hub's queue.

    export HJ_URL=https://fsp-ubr.marco-149.workers.dev
    export HJ_RUNNER_TOKEN=...            # from your secret store, never in git
    python3 hj_agent.py --node dgx-a --jobs jobs.json

The agent only calls out (HTTPS); nothing on the machine is exposed. It runs only the job types listed in jobs.json,
each a fixed command template whose parameters are checked against an allow-list. There is no shell access through it.
Standard library only; GPU stats come from nvidia-smi when present.
"""
import argparse, json, os, re, shlex, shutil, subprocess, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from hj import Hub, current_run

SAFE = re.compile(r"^[\w./:=,+-]{1,200}$")   # plus: no leading "-" (flag injection) and no ".." (path traversal), see build_cmd


def gpu_sample():
    s = {}
    if shutil.which("nvidia-smi"):
        try:
            out = subprocess.run(["nvidia-smi", "--query-gpu=utilization.gpu,memory.used,power.draw,temperature.gpu", "--format=csv,noheader,nounits"],
                                 capture_output=True, text=True, timeout=10).stdout.strip().splitlines()
            if out:
                v = [x.strip() for x in out[0].split(",")]
                num = lambda x: float(x) if re.match(r"^[\d.]+$", x) else None
                s = {"gpu_util": num(v[0]), "mem_gb": num(v[1]) / 1024 if num(v[1]) is not None else None, "power_w": num(v[2]), "temp_c": num(v[3])}
        except Exception:
            pass
    if s.get("mem_gb") is None:   # unified memory (e.g. GB10): fall back to system memory in use
        try:
            m = dict(l.split(":", 1) for l in open("/proc/meminfo"))
            kb = lambda k: int(m[k].split()[0])
            s["mem_gb"] = round((kb("MemTotal") - kb("MemAvailable")) / 1048576, 1)
        except Exception:
            pass
    try:
        st = os.statvfs("/")
        s["disk_used_pct"] = round(100 * (1 - st.f_bavail / st.f_blocks), 1)
    except Exception:
        pass
    return s


def replay_from_log(path, before):
    """The new bytes of a patrol job's log, if they end in one SIM replay and no weights."""
    if not path or not os.path.isfile(path):
        return None
    with open(path, "r", errors="replace") as handle:
        handle.seek(max(0, int(before)))
        fresh = handle.read()
    found = None
    for line in fresh.splitlines():
        line = line.strip()
        if not line.startswith("{"):
            continue
        try:
            data = json.loads(line)
        except json.JSONDecodeError:
            continue
        if data.get("schema") == "fsp.patrol-replay/0.1" and data.get("label") == "SIM" and "weights" not in data and "error" not in data:
            found = data
    return found


def build_cmd(spec, params):
    """spec: {"cmd": ["python3", "train.py", "--share", "{synth_share}"], "params": {"synth_share": ["0", "0.25"]}, "cwd": "...", "timeout_h": 12}"""
    allowed = spec.get("params", {})
    vals = {}
    for k, v in (params or {}).items():
        if k not in allowed:
            raise ValueError(f"parameter {k!r} not allowed")
        v = str(v)
        if not SAFE.match(v) or v.startswith("-") or ".." in v or v.startswith("/") or (allowed[k] != "*" and v not in [str(a) for a in allowed[k]]):
            raise ValueError(f"value {v!r} not allowed for {k}")
        vals[k] = v
    return [os.path.expanduser(part.format(**vals)) for part in spec["cmd"]]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--node", required=True)
    ap.add_argument("--jobs", default=os.path.join(os.path.dirname(__file__), "jobs.json"))
    ap.add_argument("--every", type=int, default=300, help="telemetry interval, seconds")
    ap.add_argument("--no-jobs", action="store_true", help="report load only")
    a = ap.parse_args()
    hub = Hub()
    specs = json.load(open(a.jobs)) if os.path.exists(a.jobs) and not a.no_jobs else {}
    print(f"[hj-agent] node {a.node}; job types: {', '.join(specs) or 'none (telemetry only)'}")
    proc, job, deadline, nxt = None, None, 0, 0
    while True:
        now = time.time()
        if now >= nxt:
            rid = (job or {}).get("run_id") or current_run()   # a queued job's run, else the run train_detector.py announced
            hub.ingest({"kind": "telemetry", "sample": {"node": a.node, "run_id": rid, **gpu_sample()}})
            nxt = now + a.every
        if proc is not None:
            rc = proc.poll()
            if rc is not None or now > deadline:
                if rc is None:
                    proc.terminate()
                st = "done" if rc == 0 else "failed"
                payload = {"status": st, "note": f"exit {rc}", "node": a.node}
                if job.get("type") == "patrol_experiment":
                    replay = replay_from_log(job.get("_log"), job.get("_log_before") or 0)
                    if replay:
                        payload["result"] = replay
                hub._req("POST", f"/api/jobs/{job['id']}/status", payload)
                print(f"[hj-agent] job {job['id']} {st} (exit {rc})")
                proc, job = None, None
        elif specs:
            r = hub._req("POST", "/api/jobs/next", {"node": a.node}) or {}
            j = r.get("job")
            if j:
                spec = specs.get(j["type"])
                try:
                    if not spec:
                        raise ValueError("job type not enabled on this node")
                    cmd = build_cmd(spec, j.get("params"))
                    env = dict(os.environ, HJ_JOB_ID=j["id"], HJ_NODE=a.node)
                    os.makedirs(os.path.dirname(os.path.expanduser(spec.get("log", "~/x"))), exist_ok=True)
                    log_path = os.path.expanduser(spec.get("log", f"~/hj-{j['id']}.log"))
                    log_before = os.path.getsize(log_path) if os.path.exists(log_path) else 0
                    proc = subprocess.Popen(cmd, cwd=os.path.expanduser(spec.get("cwd", ".")), env=env,
                                            stdout=open(log_path, "a"), stderr=subprocess.STDOUT)
                    job, deadline = j, now + 3600 * float(spec.get("timeout_h", 12))
                    job["_log"] = log_path
                    job["_log_before"] = log_before
                    hub._req("POST", f"/api/jobs/{j['id']}/status", {"status": "running", "note": " ".join(shlex.quote(c) for c in cmd)[:400], "node": a.node})
                    print(f"[hj-agent] job {j['id']} started: {cmd}")
                except Exception as e:
                    hub._req("POST", f"/api/jobs/{j['id']}/status", {"status": "failed", "note": str(e), "node": a.node})
                    print(f"[hj-agent] job {j['id']} refused: {e}")
        time.sleep(20)


if __name__ == "__main__":
    main()
