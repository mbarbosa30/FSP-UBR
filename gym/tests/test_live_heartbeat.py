"""Live heartbeats: the runner reports liveness while a run is going, and a failed
heartbeat never kills the run (v6: the hub still said 'running, patrol since 17:13'
hours after patrol had finished, because nothing reported between stage ends)."""
import io, json, time, urllib.error
import pytest

import hj


class _Resp:
    def __init__(self, payload=b"{}"):
        self._payload = payload

    def read(self):
        return self._payload

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


def _hub(monkeypatch, fail=False):
    h = hj.Hub(url="http://hub.invalid", token="t")
    seen = []

    def fake_urlopen(req, timeout=None):
        seen.append((req.full_url, req.data))
        if fail:
            raise urllib.error.URLError("hub down")
        return _Resp(b'{"ok": true}')

    monkeypatch.setattr("urllib.request.urlopen", fake_urlopen)
    return h, seen


def test_heartbeat_posts_run_stage_iter_metrics(monkeypatch):
    h, seen = _hub(monkeypatch)
    out = h.heartbeat("run-abc", stage="patrol", iter=99, iters_total=300, progress=0.33,
                      metrics={"detect_rate": 0.28, "stale_share": 0.66, "reward": -30.5},
                      log_tail="iter 99: detect 0.28")
    assert out == {"ok": True}
    url, data = seen[-1]
    assert url.endswith("/api/runs/run-abc/heartbeat")
    body = json.loads(data)
    assert body["kind"] == "heartbeat"
    assert body["run_id"] == "run-abc" and body["stage"] == "patrol"
    assert body["iter"] == 99 and body["iters_total"] == 300 and body["progress"] == 0.33
    assert body["metrics"]["detect_rate"] == 0.28 and body["log_tail"].endswith("detect 0.28")


def test_heartbeat_drops_non_numbers_and_bounds_log_tail(monkeypatch):
    h, seen = _hub(monkeypatch)
    h.heartbeat("run-abc", metrics={"ok": 1.0, "bad": "x", "nan": float("nan"), "inf": float("inf")},
                log_tail="x" * 5000)
    body = json.loads(seen[-1][1])
    assert body["metrics"] == {"ok": 1.0}
    assert len(body["log_tail"]) == 2048


def test_heartbeat_failure_never_raises(monkeypatch):
    h, seen = _hub(monkeypatch, fail=True)
    assert h.heartbeat("run-abc", stage="patrol", iter=1) is None
    assert h.heartbeat("") is None


def test_heartbeat_throttles_to_60s_but_force_posts(monkeypatch):
    h, seen = _hub(monkeypatch)
    hb = hj.Heartbeat(h, "run-abc", min_interval=60)
    assert hb.beat(stage="patrol", iter=1) is not None
    assert hb.beat(stage="patrol", iter=2) is None   # throttled: no second post
    assert len(seen) == 1
    assert hb.beat(stage="patrol", iter=3, force=True) is not None
    assert len(seen) == 2
    assert json.loads(seen[-1][1])["iter"] == 3


def test_heartbeat_failure_in_throttler_never_raises(monkeypatch):
    h, seen = _hub(monkeypatch, fail=True)
    hb = hj.Heartbeat(h, "run-abc", min_interval=0)
    assert hb.beat(stage="patrol", iter=1) is None
