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

    def publish(self, type_, id_, name, card, summary="", visibility="public"):
        if self.field or _is_field((card or {}).get("source")) or _is_field((card or {}).get("label")):
            visibility = "private"; card = dict(card or {}, label="FIELD")
        return self.ingest({"kind": "item", "item": {"type": type_, "id": id_, "name": name, "card": card, "summary": summary, "visibility": visibility}})

    def start_run(self, name, kind="train", run_id=None, node=None, visibility="private", source=None, **refs):
        run_id = run_id or "run-" + uuid.uuid4().hex[:8]
        cfg = refs.pop("config", {})
        if _is_field(source) or _is_field(cfg.get("source")) or _is_field(cfg.get("label")):
            self.field = True
        if self.field:   # real robot data: members only, whatever the caller asked for
            visibility = "private"; cfg = dict(cfg, source="field", label="FIELD")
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


class Run:
    def __init__(self, hub, run_id):
        self.hub, self.id = hub, run_id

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
