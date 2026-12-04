"""Upload queue with a link-aware policy, a daily byte budget, priorities and resumable clip transfer.

The rules (design doc, ADR-6), enforced by `allowed()` and tested:

  lora       heartbeat and health alerts only, each at most `lora_max_bytes`. Never event records, never clips.
  lte        heartbeat, health alerts and the small event record (ids, hashes, trigger names, scores, signature). Never clips.
  wifi       the same as lte, plus a clip only when an operator approved that event.
  wifi_dock  everything. A clip needs no approval at the dock.
  offline    nothing.

"Alert" here means an edge health alert (sidecar stopped, OTA rolled back, a clip waiting for approval). The sidecar never raises
a detection alert on the robot's own alert path: it is a shadow (ADR-1).

Targets are private storage only. `assert_private_target` refuses the public Worker and other public hosts. A folder target
(for tests and the dock) is the only one implemented; an object store with ranged PUTs implements the same three calls.
"""
from __future__ import annotations

import base64
import hashlib
import json
import os
import sqlite3
import time
import urllib.parse
from typing import Callable, Iterator, List, Optional, Tuple

from .common import atomic_write, sha256_bytes, sha256_file

LINKS = ("lora", "lte", "wifi", "wifi_dock", "offline")
KINDS = ("heartbeat", "alert", "meta", "clip")
PUBLIC_HOST_SUFFIXES = (".workers.dev", ".pages.dev", ".github.io", ".herokuapp.com", ".vercel.app", ".netlify.app")


class TargetError(Exception):
    pass


def assert_private_target(url: str) -> None:
    """Raise if `url` points at something public. The FSP site and its Worker are public and never receive clips or logs."""
    host = (urllib.parse.urlparse(url).hostname or "").lower()
    if not host or host.endswith(PUBLIC_HOST_SUFFIXES):
        raise ValueError(f"{url!r} is not a private storage target (the public Worker and static hosts never receive edge data)")


def allowed(kind: str, link: str, approved: bool, size: int, cfg: dict) -> Tuple[bool, str]:
    u = cfg["uploader"]
    if link not in LINKS or link == "offline":
        return False, "offline"
    if kind not in KINDS:
        return False, f"unknown kind {kind}"
    if link == "lora":
        if kind in ("heartbeat", "alert"):
            return (size <= u["lora_max_bytes"], "ok" if size <= u["lora_max_bytes"] else "too big for LoRa")
        return False, f"{kind} is never sent over LoRa"
    if kind == "clip":
        if link == "lte":
            return False, "clips are never sent over LTE"
        if link == "wifi" and not approved:
            return False, "clip on non-dock Wi-Fi needs operator approval"
        return True, "ok"
    if kind == "meta" and link == "lte" and size > u["meta_max_bytes"]:
        return False, "event record too big for LTE"
    return True, "ok"


def meta_record(manifest: dict, manifest_sha: str, sig: Optional[dict], max_bytes: int) -> dict:
    """The small record that may go over LTE: no imagery, no boxes, only ids, hashes, trigger kinds and a few scores."""
    rec = {"v": 1, "id": manifest["event_id"], "robot": manifest["robot_id"], "label": manifest["label"],
           "t": manifest["trigger_t"], "kind": manifest["kind"], "prio": manifest["priority"],
           "trig": [{"k": t["kind"], "d": t["detail"]} for t in manifest["triggers"][:4]],
           "frames": manifest["counts"].get("/camera/compressed", 0),
           "clip_bytes": manifest["files"][0]["bytes"], "clip_sha256": manifest["files"][0]["sha256"],
           "manifest_sha256": manifest_sha, "key_id": sig and sig["key_id"], "sig": sig and sig["sig"]}
    if len(json.dumps(rec, separators=(",", ":"))) > max_bytes:
        rec["trig"] = [{"k": t["kind"]} for t in manifest["triggers"][:4]]
    return rec


# ------------------------------------------------------------------ targets
class FolderTarget:
    """Partial files under `.partial/`, committed by rename after the sha256 matches. Resume = the partial's size."""

    def __init__(self, root: str):
        self.root = os.path.abspath(os.path.expanduser(root))
        os.makedirs(os.path.join(self.root, ".partial"), exist_ok=True)

    def _part(self, event_id, name):
        return os.path.join(self.root, ".partial", f"{event_id}__{name}.part")

    def begin(self, event_id: str, name: str, total: int, sha256: str) -> int:
        p = self._part(event_id, name)
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p + ".meta", "w") as f:
            json.dump({"total": total, "sha256": sha256}, f)
        size = os.path.getsize(p) if os.path.exists(p) else 0
        return size if size <= total else 0

    def write(self, event_id: str, name: str, offset: int, data: bytes) -> None:
        p = self._part(event_id, name)
        have = os.path.getsize(p) if os.path.exists(p) else 0
        if offset != have:
            raise TargetError(f"offset {offset} does not continue the {have} bytes stored")
        with open(p, "ab") as f:
            f.write(data)

    def commit(self, event_id: str, name: str) -> bool:
        p = self._part(event_id, name)
        meta = json.load(open(p + ".meta"))
        if os.path.getsize(p) != meta["total"] or sha256_file(p) != meta["sha256"]:
            os.remove(p)                  # a corrupt partial is not resumable
            raise TargetError(f"{name}: size or sha256 mismatch after transfer; restarting it")
        d = os.path.join(self.root, event_id)
        os.makedirs(d, exist_ok=True)
        os.replace(p, os.path.join(d, name))
        os.remove(p + ".meta")
        return True

    def put_small(self, event_id: str, name: str, data: bytes) -> None:
        self.begin(event_id, name, len(data), sha256_bytes(data))
        p = self._part(event_id, name)
        if os.path.exists(p):
            os.remove(p)
        self.write(event_id, name, 0, data)
        self.commit(event_id, name)


def build_target(spec: dict):
    if spec["kind"] == "folder":
        return FolderTarget(spec["path"])
    raise NotImplementedError(f"target kind {spec['kind']!r} is not implemented; use folder, or add a class with begin/write/commit "
                              "and call assert_private_target on its URL")


# ------------------------------------------------------------------ the queue
SCHEMA = """CREATE TABLE IF NOT EXISTS items(
  id INTEGER PRIMARY KEY AUTOINCREMENT, event_id TEXT, kind TEXT, priority INTEGER, size INTEGER, state TEXT,
  created REAL, sent INTEGER DEFAULT 0, attempts INTEGER DEFAULT 0, approved INTEGER DEFAULT 0, payload TEXT, reason TEXT);
CREATE TABLE IF NOT EXISTS usage(day TEXT, link TEXT, bytes INTEGER, PRIMARY KEY(day, link));"""


class Uploader:
    def __init__(self, cfg: dict, store=None, target=None, clock: Callable[[], float] = time.time):
        self.cfg, self.store, self.clock = cfg, store, clock
        u = cfg["uploader"]
        path = os.path.abspath(os.path.expanduser(u["queue_db"]))
        os.makedirs(os.path.dirname(path), exist_ok=True)
        self.db = sqlite3.connect(path)
        self.db.executescript(SCHEMA)
        self.target = target or build_target(u["target"])
        self.chunk = int(u["chunk_kb"]) * 1024
        self.log: List[tuple] = []

    # ---- enqueue
    def _add(self, event_id, kind, priority, size, payload=None):
        self.db.execute("INSERT INTO items(event_id,kind,priority,size,state,created,payload) VALUES(?,?,?,?,?,?,?)",
                        (event_id, kind, priority, size, "pending", self.clock(), json.dumps(payload) if payload is not None else None))
        self.db.commit()

    def enqueue_event(self, event_id: str) -> None:
        """Queue the small record and the clip for a stored event."""
        m = self.store.manifest(event_id)
        sigp = os.path.join(self.store.event_dir(event_id), "event.json.sig")
        sig = json.load(open(sigp)) if os.path.exists(sigp) else None
        msha = sha256_file(os.path.join(self.store.event_dir(event_id), "event.json"))
        rec = meta_record(m, msha, sig, self.cfg["uploader"]["meta_max_bytes"])
        self._add(event_id, "meta", m["priority"], len(json.dumps(rec, separators=(",", ":"))), rec)
        self._add(event_id, "clip", m["priority"], m["files"][0]["bytes"])

    def enqueue_heartbeat(self, payload: dict) -> None:
        self._add("-", "heartbeat", -1, len(json.dumps(payload, separators=(",", ":"))), payload)

    def enqueue_alert(self, payload: dict) -> None:
        self._add("-", "alert", 0, len(json.dumps(payload, separators=(",", ":"))), payload)

    def approve(self, event_id: str) -> int:
        """An operator approved this event's clip for upload."""
        c = self.db.execute("UPDATE items SET approved=1 WHERE event_id=? AND kind='clip' AND state!='done'", (event_id,))
        self.db.commit()
        return c.rowcount

    # ---- link and budget
    def current_link(self) -> str:
        u = self.cfg["uploader"]
        try:
            v = open(os.path.expanduser(u["link_file"])).read().strip()
            if v in LINKS:
                return v
        except OSError:
            pass
        return u["default_link"]

    def _day(self, now):
        return time.strftime("%Y-%m-%d", time.gmtime(now))

    def used(self, link: str, now: Optional[float] = None) -> int:
        r = self.db.execute("SELECT bytes FROM usage WHERE day=? AND link=?", (self._day(now or self.clock()), link)).fetchone()
        return r[0] if r else 0

    def _spend(self, link, n, now):
        self.db.execute("INSERT INTO usage(day,link,bytes) VALUES(?,?,?) ON CONFLICT(day,link) DO UPDATE SET bytes=bytes+?",
                        (self._day(now), link, n, n))
        self.db.commit()

    def budget_left(self, link: str, priority: int, now: float) -> Optional[int]:
        """Bytes still allowed today on `link`, or None when unlimited. Priority 0 (operator) may use the reserve too."""
        u = self.cfg["uploader"]
        mb = u["budget_mb_per_day"].get(link, 0)
        if not mb:
            return None
        cap = int(mb * 1024 * 1024) + (int(u["reserve_mb"] * 1024 * 1024) if priority <= 0 else 0)
        return max(0, cap - self.used(link, now))

    # ---- run
    def pending(self) -> List[tuple]:
        return self.db.execute("SELECT id,event_id,kind,priority,size,sent,approved,payload,attempts FROM items "
                               "WHERE state='pending' ORDER BY priority, created, id").fetchall()

    def counts(self) -> dict:
        return dict(self.db.execute("SELECT state||':'||kind, COUNT(*) FROM items GROUP BY 1").fetchall())

    def run_once(self, link: Optional[str] = None, now: Optional[float] = None) -> dict:
        """Send what the policy and the budget allow on the current link, most urgent first. Stops at the first transfer error."""
        now = self.clock() if now is None else now
        link = link or self.current_link()
        res = {"link": link, "sent": [], "skipped": [], "error": None}
        for (iid, eid, kind, prio, size, sent, approved, payload, attempts) in self.pending():
            ok, why = allowed(kind, link, bool(approved), size, self.cfg)
            if not ok:
                res["skipped"].append((iid, kind, why))
                continue
            left = self.budget_left(link, prio, now)
            if left is not None and left < (size - sent if kind == "clip" else size):
                res["skipped"].append((iid, kind, "daily budget"))
                continue
            try:
                n = self._send(iid, eid, kind, size, sent, payload, link, now)
            except (TargetError, OSError) as e:
                self.db.execute("UPDATE items SET attempts=attempts+1, reason=? WHERE id=?", (str(e), iid))
                self.db.commit()
                res["error"] = f"{kind} {eid}: {e}"
                break
            res["sent"].append((iid, kind, eid, n))
        return res

    def _send(self, iid, eid, kind, size, sent, payload, link, now) -> int:
        if kind in ("heartbeat", "alert", "meta"):
            data = json.dumps(json.loads(payload), separators=(",", ":")).encode()
            name = f"{kind}-{iid}.json" if kind != "meta" else f"{eid}.meta.json"
            self.target.put_small(eid if eid != "-" else "_health", name, data)
            self._spend(link, len(data), now)
            self._done(iid)
            return len(data)
        return self._send_clip(iid, eid, link, now)

    def _send_clip(self, iid, eid, link, now) -> int:
        d = self.store.event_dir(eid)
        m = self.store.manifest(eid)
        total_sent = 0
        for fname in ("event.json", "event.json.sig"):             # the manifest and signature travel with the clip
            p = os.path.join(d, fname)
            if os.path.exists(p):
                b = open(p, "rb").read()
                self.target.put_small(eid, fname, b)
                self._spend(link, len(b), now)
                total_sent += len(b)
        f = m["files"][0]
        offset = self.target.begin(eid, f["name"], f["bytes"], f["sha256"])
        pos, left = 0, self.budget_left(link, m["priority"], now)
        for plain in self.store.read_chunks(eid, f["name"]):
            for i in range(0, len(plain), self.chunk):
                piece = plain[i:i + self.chunk]
                end = pos + len(piece)
                if end <= offset:                                   # already on the target: skip, do not resend
                    pos = end
                    continue
                piece = piece[max(0, offset - pos):]
                if left is not None and left < len(piece):
                    self.db.execute("UPDATE items SET sent=? WHERE id=?", (offset, iid))
                    self.db.commit()
                    return total_sent                               # budget ran out; resumes tomorrow from `offset`
                self.target.write(eid, f["name"], offset, piece)
                offset += len(piece)
                total_sent += len(piece)
                self._spend(link, len(piece), now)
                if left is not None:
                    left -= len(piece)
                pos = end
        self.target.commit(eid, f["name"])
        self._done(iid)
        return total_sent

    def _done(self, iid):
        self.db.execute("UPDATE items SET state='done' WHERE id=?", (iid,))
        self.db.commit()


def main(argv=None) -> int:
    import argparse
    import sys
    from . import config as C
    from .shadow import rebase_state
    from .store import Store
    ap = argparse.ArgumentParser(prog="python -m edge.uploader", description=__doc__.split("\n")[0])
    ap.add_argument("--config")
    ap.add_argument("--state-dir")
    sub = ap.add_subparsers(dest="cmd", required=True)
    r = sub.add_parser("run", help="send what the policy allows on the current link")
    r.add_argument("--link", choices=LINKS, help="override the link (otherwise the LINK file, then the default)")
    sub.add_parser("status")
    ap_ = sub.add_parser("approve", help="an operator approves one event's clip"); ap_.add_argument("event_id")
    sub.add_parser("heartbeat")
    a = ap.parse_args(argv)
    cfg = C.load(a.config)
    if a.state_dir:
        cfg = rebase_state(cfg, a.state_dir)
    st = cfg["store"]
    store = Store(st["dir"], st["key_file"], st["retention_days"], st["max_mb"], st["chunk_kb"], st["generate_key_if_missing"])
    up = Uploader(cfg, store)
    if a.cmd == "run":
        print(json.dumps(up.run_once(a.link), indent=1, default=str))
    elif a.cmd == "status":
        print(json.dumps({"link": up.current_link(), "counts": up.counts(), "pending": len(up.pending()),
                          "used_today_bytes": {l: up.used(l) for l in LINKS}}, indent=1))
    elif a.cmd == "approve":
        print(f"approved {up.approve(a.event_id)} clip(s) for {a.event_id}")
    elif a.cmd == "heartbeat":
        up.enqueue_heartbeat({"robot": cfg["robot_id"], "t": int(time.time()), "role": "shadow"})
        print("heartbeat queued")
    return 0


if __name__ == "__main__":
    import sys
    sys.exit(main())
