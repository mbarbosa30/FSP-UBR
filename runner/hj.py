"""huggingJorge client: log runs, metrics, results and cards from any Python training script.

Standard library only. Usage:

    from hj import Hub
    hub = Hub("https://fsp-ubr.marco-149.workers.dev", token=os.environ["HJ_RUNNER_TOKEN"])
    run = hub.start_run("det-B synth->real", kind="train", model_id="hj/patrol-det-b", config=cfg)
    run.log(epoch, {"train/loss": loss, "val/map50": m})
    run.finish(summary={"best_map50": best})

Only numbers, names and configs are sent. Never pass images, paths to confidential data, or site coordinates.
FIELD (real robot data): Hub(source="FIELD"), start_run(..., source="FIELD") or FSP_SOURCE=FIELD makes every run and card
private and makes blob() refuse images, so frames of a real site cannot be posted by mistake; the hub enforces the same.
Results can carry an attestation (gym/provenance.py: manifest sha256, ed25519 signature, public key) for the signed badge.
Network errors are retried a few times and then dropped with a warning, so a hub outage never stops training.
"""
import json, os, socket, sys, time, urllib.error, urllib.request, uuid

# The run this machine is training right now, so hj_agent.py can tag its load samples with it (it starts before the run exists).
CURRENT_RUN = os.path.expanduser(os.environ.get("HJ_CURRENT_RUN_FILE", "~/.hj_current_run"))


def _set_current(run_id, node):
    try:
        with open(CURRENT_RUN, "w") as f:
            json.dump({"run_id": run_id, "node": node, "pid": os.getpid(), "t": time.time()}, f)
    except OSError:
        pass


def _clear_current(run_id):
    try:
        with open(CURRENT_RUN) as f:
            if json.load(f).get("run_id") != run_id:
                return
        os.remove(CURRENT_RUN)
    except (OSError, ValueError):
        pass


def current_run(max_age_h=24):
    """The run id another process on this machine is training, or None (stale or dead owner)."""
    try:
        with open(CURRENT_RUN) as f:
            x = json.load(f)
        if time.time() - float(x.get("t", 0)) > max_age_h * 3600:
            return None
        pid = int(x.get("pid") or 0)
        if pid:
            os.kill(pid, 0)   # raises if that process is gone
        return x.get("run_id")
    except (OSError, ValueError, TypeError):
        return None


def _is_field(x):
    return str(x or "").upper() == "FIELD"


class FieldDataError(PermissionError):
    """Raised when something would post FIELD frames or images."""


class Hub:
    def __init__(self, url=None, token=None, timeout=10, retries=3, source=None):
        self.field = _is_field(source) or _is_field(os.environ.get("FSP_SOURCE"))
        self.url = (url or os.environ.get("HJ_URL", "")).rstrip("/")
        self.token = token or os.environ.get("HJ_RUNNER_TOKEN", "")
        self.timeout, self.retries = timeout, retries
        if not self.url:
            raise ValueError("set HJ_URL or pass url=")

    def _req(self, method, path, body=None):
        data = json.dumps(body).encode() if body is not None else None
        headers = {"content-type": "application/json", "user-agent": "hj-client/0.1"}
        if self.token:
            headers["authorization"] = "Bearer " + self.token
        for attempt in range(self.retries):
            try:
                req = urllib.request.Request(self.url + path, data=data, method=method, headers=headers)
                with urllib.request.urlopen(req, timeout=self.timeout) as r:
                    return json.loads(r.read() or b"{}")
            except urllib.error.HTTPError as e:
                if e.code < 500:
                    if e.code == 404 and method == "GET":
                        return None
                    print(f"[hj] {method} {path}: {e.code} {e.read()[:200]!r}", file=sys.stderr)
                    return None
            except (urllib.error.URLError, socket.timeout, ConnectionError) as e:
                if attempt == self.retries - 1:
                    print(f"[hj] {method} {path}: {e} (dropped)", file=sys.stderr)
            time.sleep(1.5 * (attempt + 1))
        return None

    # reads
    def get(self, type_, id_):
        r = self._req("GET", f"/api/items/{type_}/{id_}")
        return r and r.get("item")

    def items(self, type_=None):
        r = self._req("GET", "/api/items" + (f"?type={type_}" if type_ else ""))
        return (r or {}).get("items", [])

    def evals(self, run_id=None, full=True):
        """Posted evals as [{key, posted, run_id, run, eval}]; [] when there are none or the hub cannot be read."""
        r = self._req("GET", "/api/evals" + (f"?run={run_id}&full=1" if run_id and full else f"?run={run_id}" if run_id else "?full=1" if full else ""))
        return (r or {}).get("evals", [])

    # writes (runner token)
    def ingest(self, body):
        return self._req("POST", "/api/ingest", body)

    def heartbeat(self, run_id, stage=None, iter=None, iters_total=None, epoch=None, progress=None, metrics=None, log_tail=None):
        """One live heartbeat for a run: POST /api/runs/<id>/heartbeat. Single attempt, no retry,
        never raises — a hub outage or a bad heartbeat must never kill a training run (v6: the hub
        still said 'running, patrol since 17:13' hours after patrol had finished, because nothing
        reported liveness between stage boundaries). Metrics are numbers only; log_tail is the last
        ~2 KB of log text, with home-folder paths stripped by the Worker. FIELD runs stay private:
        only metrics and log lines are ever sent here, never frames, paths to confidential data,
        or site coordinates (same rule as the rest of this client)."""
        if not run_id:
            return None
        body = {"kind": "heartbeat", "run_id": run_id}   # kind, so hub test stubs that filter posted bodies by kind skip it cleanly
        if stage is not None:
            body["stage"] = str(stage)[:80]
        if iter is not None:
            body["iter"] = int(iter)
        if iters_total is not None:
            body["iters_total"] = int(iters_total)
        if epoch is not None:
            body["epoch"] = int(epoch)
        if progress is not None:
            try:
                body["progress"] = min(1.0, max(0.0, float(progress)))
            except (TypeError, ValueError):
                pass
        if metrics:
            body["metrics"] = {str(k)[:64]: float(v) for k, v in list(metrics.items())[:32]
                               if isinstance(v, (int, float)) and v == v and abs(v) != float("inf")}
        if log_tail:
            body["log_tail"] = str(log_tail)[-2048:]
        try:
            req = urllib.request.Request(self.url + f"/api/runs/{run_id}/heartbeat",
                                         data=json.dumps(body).encode(), method="POST",
                                         headers={"content-type": "application/json",
                                                  "user-agent": "hj-client/0.1",
                                                  **({"authorization": "Bearer " + self.token} if self.token else {})})
            with urllib.request.urlopen(req, timeout=5) as r:
                return json.loads(r.read() or b"{}")
        except Exception as e:
            print(f"[hj] heartbeat {run_id}: {e} (dropped)", file=sys.stderr)
            return None

    def publish_intelligence(self, kind, record):
        """Publish one compact FSP v2 intelligence record through the runner API.

        The Worker performs authoritative schema, size and privacy checks. This client
        additionally forces FIELD/QUALIFIED data private and never upgrades evidence class.
        """
        allowed = {
            "world_snapshot": "snapshot",
            "engram": "engram",
            "clock_calibration": "calibration",
            "robot_capability": "profile",
            "patrol_evaluation": "evaluation",
        }
        if kind not in allowed:
            raise ValueError(f"unsupported intelligence kind: {kind}")
        item = dict(record or {})
        evidence = str(item.get("evidence_class") or "").upper()
        if self.field:
            item["evidence_class"] = "FIELD"
            item["visibility"] = "private"
        elif evidence in ("FIELD", "QUALIFIED"):
            item["visibility"] = "private"
        return self.ingest({"kind": kind, allowed[kind]: item})

    def publish_world_snapshot(self, snapshot):
        return self.publish_intelligence("world_snapshot", snapshot)

    def publish_engram(self, engram):
        return self.publish_intelligence("engram", engram)

    def publish_clock_calibration(self, calibration):
        return self.publish_intelligence("clock_calibration", calibration)

    def publish_robot_capability(self, profile):
        return self.publish_intelligence("robot_capability", profile)

    def publish_patrol_evaluation(self, evaluation):
        return self.publish_intelligence("patrol_evaluation", evaluation)

    def publish(self, type_, id_, name, card, summary="", visibility="public"):
        if self.field or _is_field((card or {}).get("source")) or _is_field((card or {}).get("label")):
            visibility = "private"; card = dict(card or {}, label="FIELD")
        return self.ingest({"kind": "item", "item": {"type": type_, "id": id_, "name": name, "card": card, "summary": summary, "visibility": visibility}})

    def start_run(self, name, kind="train", run_id=None, node=None, visibility=None, source=None, **refs):
        run_id = run_id or "run-" + uuid.uuid4().hex[:8]
        cfg = refs.pop("config", {})
        if _is_field(source) or _is_field(cfg.get("source")) or _is_field(cfg.get("label")):
            self.field = True
        if self.field:   # real robot data: members only, whatever the caller asked for
            visibility = "private"; cfg = dict(cfg, source="field", label="FIELD")
        elif visibility is None:
            # Public by default only for reproducible synthetic/SIM training. Unclassified
            # or real hardware runs remain private unless the caller explicitly opts in.
            src = str(source or cfg.get("source") or "").strip().lower()
            label = str(cfg.get("label") or "").strip().upper()
            visibility = "public" if src in ("synthetic", "sim") or label == "SIM" else "private"
        track = refs.pop("track", True)
        node = node or os.environ.get("HJ_NODE") or socket.gethostname()
        self.ingest({"kind": "run_start", "run": {"id": run_id, "name": name, "kind": kind, "node": node,
                                                  "visibility": visibility, "config": cfg, **refs}})
        if track:
            _set_current(run_id, node)
        return Run(self, run_id)

    def run(self, run_id):
        """The run as the hub has it (config, summary, series, step_t), or None."""
        r = self._req("GET", f"/api/runs/{run_id}")
        return r and r.get("run")

    def post_eval(self, run_id, ev, role="final", for_run=None, tag=None):
        """Publish one scored test (the eval.json eval_detector.py writes) for a run, keyed by its test set's fingerprint.
        The hub draws per-class, per-camera, robustness and calibration charts from it and compares runs on the same test set."""
        sha = (ev.get("test_set_sha256") or "nosha")[:12]
        body = dict(ev, role=role, for_run=for_run, run_id=run_id, posted=time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()))
        body.pop("checkpoint_path", None); body.pop("data", None)
        if self.field or _is_field(ev.get("label")) or ev.get("source") == "field":
            body.update(label="FIELD", source="field"); body.pop("frames", None)
        key = f"evals/{run_id}/{sha}" + (f"-{tag}" if tag else "") + ".json"
        return self.blob(key, json.dumps(body, separators=(",", ":")).encode(), "application/json")

    def blob(self, key, data, ctype="image/jpeg"):
        """Publish a small file on purpose (synthetic sample frames, replay manifests). Served at /api/blob/<key>.
        Refused for FIELD: no frame, crop or replay of real robot data ever leaves the machine."""
        import base64
        if self.field and (not ctype.startswith("application/json") or key.startswith("replays/")):
            raise FieldDataError(f"FIELD data: refusing to post {key} ({ctype}); only metrics may leave this machine")
        return self.ingest({"kind": "blob", "blob": {"key": key, "ctype": ctype, "b64": base64.b64encode(data).decode()}})

    def result(self, suite_id, scenario_id, model_id, trials, passes, run_id=None, **extra):
        return self.ingest({"kind": "result", "result": {"suite_id": suite_id, "scenario_id": scenario_id, "model_id": model_id, "run_id": run_id,
                                                         "trials": int(trials), "passes": int(passes), "extra": extra}})


class Heartbeat:
    """Throttled live reporting for one run: at most one heartbeat per min_interval seconds
    unless forced. Never raises — every failure is logged to stderr and the run goes on.
    Create it once per run (patrol, detector, pipeline) and call beat() from the training loop."""

    def __init__(self, hub, run_id, min_interval=60):
        self.hub, self.id, self.min_interval = hub, run_id, min_interval
        self._last = 0.0

    def beat(self, stage=None, iter=None, iters_total=None, epoch=None, progress=None, metrics=None, log_tail=None, force=False):
        now = time.time()
        if not force and now - self._last < self.min_interval:
            return None
        self._last = now
        try:
            return self.hub.heartbeat(self.id, stage=stage, iter=iter, iters_total=iters_total,
                                      epoch=epoch, progress=progress, metrics=metrics, log_tail=log_tail)
        except Exception as e:
            print(f"[hj] heartbeat {self.id}: {e} (dropped)", file=sys.stderr)
            return None


class Run:
    def __init__(self, hub, run_id):
        self.hub, self.id = hub, run_id

    def heartbeat(self, **kw):
        return self.hub.heartbeat(self.id, **kw)

    def log(self, step, values):
        clean = {k: float(v) for k, v in values.items() if isinstance(v, (int, float))}
        return self.hub.ingest({"kind": "metrics", "run_id": self.id, "step": int(step), "values": clean, "t": time.time()})

    def finish(self, status="done", summary=None, ended=None):
        _clear_current(self.id)
        body = {"kind": "run_end", "run_id": self.id, "status": status, "summary": summary or {}}
        if ended:
            body["ended"] = ended
        return self.hub.ingest(body)

    def __enter__(self):
        return self

    def __exit__(self, et, ev, tb):
        self.finish("failed" if et else "done")
        return False
