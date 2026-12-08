"""Signed OTA bundles installed into A/B slots, with a health check and automatic rollback.

This layers on the robot's own deploy (SSH push of a release, sha256 manifests, one-step rollback: robot-brain
docs/rover-deployment.md:114-121,230) and never replaces it: it updates only the FSP edge payload (our engine, config,
manifest, SBOM) under its own root, and never touches their release directory, services or units.

Flow of `OtaManager.install()`:
  1 verify     signature against pinned keys, every file's sha256 and size, SBOM present, ring allows this unit, version is newer,
               an engine exists for this unit's TensorRT version and GPU (a plan only runs where it was built)
  2 gate       install only when docked and idle (a hook; refuses when it cannot tell)
  3 stage      extract into the inactive slot, re-hash on disk
  4 switch     atomic: symlink `current` is replaced by rename, so a power cut leaves the old or the new, never neither
  5 activate   hook (restart the sidecar from the new slot)
  6 health     hook (fps, latency, crashes); failure or exception means rollback: switch back, activate the old slot, mark the
               version bad so it is not retried
`recover()` runs at start: a switch that never reached "healthy" (crash, power cut) is rolled back.

Bundle = a tar: `manifest.json`, `manifest.json.sig` (fsp.signature/0.1), `payload/<path>` files.
"""
from __future__ import annotations

import argparse
import base64
import json
import os
import shutil
import sys
import tarfile
import time
from typing import Callable, Dict, List, Optional, Tuple

from . import sign
from .common import atomic_write, sha256_bytes, utc_iso

SCHEMA = "fsp.edge.bundle/0.1"
RINGS = ("shadow", "canary", "fleet")


class OtaError(Exception):
    pass


def vkey(v: str) -> tuple:
    return tuple(int(x) for x in v.split("."))


# ------------------------------------------------------------------ device facts
def read_tegra_release(path: str = "/etc/nv_tegra_release") -> Optional[str]:
    """`# R39 (release), REVISION: 2.1, ...` -> '39.2.1'."""
    try:
        line = open(path).readline()
        major = line.split("R")[1].split(" ")[0]
        rev = line.split("REVISION:")[1].split(",")[0].strip()
        return f"{major}.{rev}"
    except (OSError, IndexError):
        return None


def device_facts(cfg: dict) -> dict:
    """{"l4t", "tensorrt", "gpu_arch"} from the facts file (the robot's provisioning record), else probed where possible."""
    f = {}
    p = cfg["ota"].get("device_facts_file")
    if p and os.path.exists(os.path.expanduser(p)):
        f = json.load(open(os.path.expanduser(p)))
    if "l4t" not in f and (v := read_tegra_release()):
        f["l4t"] = v
    if "tensorrt" not in f:
        try:
            from importlib.metadata import version
            f["tensorrt"] = version("tensorrt")
        except Exception:
            pass
    return f


# ------------------------------------------------------------------ building (the release side, run on a workstation or CI)
def build_bundle(src_dir: str, out_path: str, version: str, seed: bytes, rings=("shadow",), engines: Optional[List[dict]] = None,
                 requires: Optional[dict] = None, notes: str = "") -> dict:
    """Pack `src_dir` as the payload. `sbom.json` must be in it. `engines` entries: {"file", "tensorrt", "gpu_arch", "l4t"}."""
    files = []
    for a, _, fs in os.walk(src_dir):
        for f in sorted(fs):
            p = os.path.join(a, f)
            rel = os.path.relpath(p, src_dir).replace(os.sep, "/")
            files.append({"path": rel, "sha256": sign.sha256_file(p), "bytes": os.path.getsize(p)})
    files.sort(key=lambda x: x["path"])
    if not any(f["path"] == "sbom.json" for f in files):
        raise OtaError("the payload needs an sbom.json")
    for e in engines or []:
        if not any(f["path"] == e["file"] for f in files):
            raise OtaError(f"engine {e['file']} is not in the payload")
    manifest = {"schema": SCHEMA, "version": version, "created": utc_iso(), "rings": list(rings), "files": files,
                "engines": engines or [], "requires": requires or {}, "notes": notes}
    mbytes = json.dumps(manifest, indent=1, sort_keys=True).encode()
    tmp_m, tmp_s = out_path + ".manifest.json", out_path + ".manifest.json.sig"
    atomic_write(tmp_m, mbytes, 0o600)
    sign.sign_file(tmp_m, seed, tmp_s)
    with tarfile.open(out_path, "w") as t:
        t.add(tmp_m, arcname="manifest.json")
        t.add(tmp_s, arcname="manifest.json.sig")
        for f in files:
            t.add(os.path.join(src_dir, f["path"]), arcname="payload/" + f["path"])
    os.remove(tmp_m)
    os.remove(tmp_s)
    return manifest


# ------------------------------------------------------------------ verifying (on the robot)
def _safe(name: str) -> bool:
    return bool(name) and not name.startswith(("/", "\\")) and ".." not in name.split("/") and "\\" not in name


def _read_member(t: tarfile.TarFile, name: str) -> bytes:
    try:
        m = t.getmember(name)
    except KeyError:
        raise OtaError(f"bundle has no {name}")
    if not m.isreg():
        raise OtaError(f"{name} is not a regular file")
    return t.extractfile(m).read()


def select_engine(manifest: dict, facts: dict) -> Optional[dict]:
    """The engine built for this unit's TensorRT version and GPU architecture, or None if the bundle has engines but none fit."""
    if not manifest.get("engines"):
        return {}
    for e in manifest["engines"]:
        if e.get("gpu_arch") == facts.get("gpu_arch") and e.get("tensorrt") == facts.get("tensorrt") \
                and (not e.get("l4t") or e.get("l4t") == facts.get("l4t")):
            return e
    return None


def verify_bundle(path: str, trusted: List[str], facts: dict, current_version: Optional[str], ring: str,
                  allow_downgrade: bool = False, bad_versions=()) -> Tuple[dict, Optional[dict]]:
    """-> (manifest, selected_engine). Raises OtaError with the reason. Nothing is extracted."""
    if not trusted:
        raise OtaError("no trusted public keys configured (signing.trusted_pubkeys); refusing every bundle")
    with tarfile.open(path, "r") as t:
        for m in t.getmembers():
            if not _safe(m.name) or not m.isreg():
                raise OtaError(f"unsafe member in bundle: {m.name!r}")
        mb, sb = _read_member(t, "manifest.json"), _read_member(t, "manifest.json.sig")
        tmp = path + ".verify"
        os.makedirs(tmp, exist_ok=True)
        try:
            atomic_write(os.path.join(tmp, "m"), mb)
            atomic_write(os.path.join(tmp, "m.sig"), sb)
            ok, why = sign.verify_file(os.path.join(tmp, "m"), os.path.join(tmp, "m.sig"), trusted=tuple(trusted))
        finally:
            shutil.rmtree(tmp, ignore_errors=True)
        if not ok:
            raise OtaError(f"signature: {why}")
        man = json.loads(mb)
        if man.get("schema") != SCHEMA:
            raise OtaError(f"unknown bundle schema {man.get('schema')}")
        if ring not in man.get("rings", []):
            raise OtaError(f"this release is not enabled for ring {ring!r} (enabled: {man.get('rings')})")
        if man["version"] in bad_versions:
            raise OtaError(f"version {man['version']} failed its health check on this unit before; not retrying it")
        if current_version and not allow_downgrade and vkey(man["version"]) <= vkey(current_version):
            raise OtaError(f"version {man['version']} is not newer than the installed {current_version}")
        if not any(f["path"] == "sbom.json" for f in man["files"]):
            raise OtaError("the bundle has no SBOM")
        import hashlib
        for f in man["files"]:
            if not _safe(f["path"]):
                raise OtaError(f"unsafe path in manifest: {f['path']!r}")
            h, n = hashlib.sha256(), 0
            try:
                src = t.extractfile(t.getmember("payload/" + f["path"]))
            except KeyError:
                raise OtaError(f"payload file missing: {f['path']}")
            for b in iter(lambda: src.read(1 << 20), b""):
                h.update(b)
                n += len(b)
            if h.hexdigest() != f["sha256"] or n != f["bytes"]:
                raise OtaError(f"{f['path']} does not match the signed manifest")
    eng = select_engine(man, facts)
    if eng is None:
        raise OtaError("no engine in this bundle matches this unit "
                       f"(needs tensorrt {facts.get('tensorrt')!r}, gpu {facts.get('gpu_arch')!r}, l4t {facts.get('l4t')!r}); "
                       "a TensorRT plan only runs where it was built")
    return man, eng


# ------------------------------------------------------------------ slots
class OtaManager:
    def __init__(self, root: str, trusted: List[str], ring: str = "shadow", facts: Optional[dict] = None,
                 allow_downgrade: bool = False, chain=None, label: str = "FIELD", clock: Callable[[], float] = time.time):
        self.root = os.path.abspath(os.path.expanduser(root))
        self.slots = os.path.join(self.root, "slots")
        os.makedirs(self.slots, exist_ok=True)
        self.trusted, self.ring, self.facts, self.allow_downgrade = list(trusted), ring, facts or {}, allow_downgrade
        self.chain, self.label, self.clock = chain, label, clock
        self.state_path = os.path.join(self.root, "state.json")

    # state
    def state(self) -> dict:
        try:
            return json.load(open(self.state_path))
        except OSError:
            return {"active": None, "previous": None, "slots": {}, "pending": None, "bad_versions": []}

    def _save(self, st: dict) -> None:
        atomic_write(self.state_path, json.dumps(st, indent=1, sort_keys=True).encode())

    def current_version(self) -> Optional[str]:
        st = self.state()
        return st["slots"].get(st["active"], {}).get("version") if st["active"] else None

    def current_path(self) -> Optional[str]:
        p = os.path.join(self.root, "current")
        return os.path.realpath(p) if os.path.islink(p) else None

    def _switch(self, slot: Optional[str]) -> None:
        """Atomic: build the new symlink beside the old one and rename it over."""
        link = os.path.join(self.root, "current")
        if slot is None:
            if os.path.islink(link):
                os.remove(link)
            return
        tmp = link + ".new"
        if os.path.lexists(tmp):
            os.remove(tmp)
        os.symlink(os.path.join("slots", slot), tmp)
        os.replace(tmp, link)

    def _note(self, step, subject, extra):
        if self.chain:
            self.chain.append(step, sha256_bytes(subject.encode()), subject, self.label, extra)

    # operations
    def install(self, bundle: str, docked_idle: Callable[[], Tuple[bool, str]], activate: Callable[[str], None],
                health: Callable[[str], Tuple[bool, dict]]) -> dict:
        st = self.state()
        man, eng = verify_bundle(bundle, self.trusted, self.facts, self.current_version(), self.ring, self.allow_downgrade,
                                 st.get("bad_versions", []))
        ok, why = docked_idle()
        if not ok:
            raise OtaError(f"not installing now: {why} (installs only when docked and idle)")
        if st.get("pending"):
            raise OtaError("a previous switch is still pending health confirmation; run recover() first")
        target = "B" if st["active"] == "A" else "A"
        final, staging = os.path.join(self.slots, target), os.path.join(self.slots, target + ".new")
        for d in (staging, final):
            shutil.rmtree(d, ignore_errors=True)
        skip = {e["file"] for e in man.get("engines", []) if eng and e is not eng and e.get("file") != eng.get("file")}
        self._extract(bundle, man, staging, skip)
        if eng:
            atomic_write(os.path.join(staging, "selected_engine.json"), json.dumps(eng, indent=1).encode())
        model_file = (eng or {}).get("file") or next((f["path"] for f in man["files"] if f["path"].lower().endswith((".onnx", ".plan"))), None)
        model_sha256 = next((f["sha256"] for f in man["files"] if f["path"] == model_file), None)
        atomic_write(os.path.join(staging, "release.json"), json.dumps(
            {"version": man["version"], "model_file": model_file, "model_sha256": model_sha256,
             "installed": utc_iso(self.clock()), "rings": man["rings"]}, indent=1).encode())
        os.replace(staging, final)
        previous = st["active"]
        st["slots"][target] = {"version": man["version"], "installed": utc_iso(self.clock())}
        st["pending"] = {"slot": target, "previous": previous, "since": self.clock()}
        self._save(st)                                    # pending is recorded BEFORE the switch, so a crash is recoverable
        self._switch(target)
        self._note("edge.ota.switch", man["version"], {"slot": target, "previous": previous})
        try:
            activate(final)
            healthy, detail = health(final)
        except Exception as e:                            # activation or the check itself blew up: same as unhealthy
            healthy, detail = False, {"error": repr(e)}
        if healthy:
            st = self.state()
            st.update({"active": target, "previous": previous, "pending": None})
            self._save(st)
            self._note("edge.ota.commit", man["version"], {"slot": target, "health": detail})
            return {"result": "installed", "version": man["version"], "slot": target, "health": detail}
        res = self._rollback(f"health check failed: {detail}", activate, bad_version=man["version"])
        res["health"] = detail
        return res

    def _rollback(self, reason: str, activate: Optional[Callable[[str], None]], bad_version: Optional[str] = None) -> dict:
        st = self.state()
        pend = st.get("pending")
        bad_slot = pend["slot"] if pend else st["active"]
        back = (pend["previous"] if pend else st["previous"])
        self._switch(back)
        if bad_version is None and pend:
            bad_version = st["slots"].get(pend["slot"], {}).get("version")
        if bad_version and bad_version not in st["bad_versions"]:
            st["bad_versions"].append(bad_version)
        st.update({"active": back, "pending": None, "previous": None})
        self._save(st)
        self._note("edge.ota.rollback", bad_version or "?", {"to": back, "reason": reason[:200]})
        if back and activate:
            try:
                activate(os.path.join(self.slots, back))
            except Exception:                              # old slot failing to start is reported, never hidden
                return {"result": "rolled_back", "to": back, "reason": reason, "warning": "activate of the previous slot failed"}
        return {"result": "rolled_back", "to": back, "reason": reason if back else reason + " (no previous release: sidecar stays off)",
                "bad_slot": bad_slot}

    def rollback(self, activate: Optional[Callable[[str], None]] = None, reason: str = "manual") -> dict:
        return self._rollback(reason, activate)

    def recover(self, activate: Optional[Callable[[str], None]] = None) -> Optional[dict]:
        """At start: a switch that never reached healthy (crash or power cut mid-update) is rolled back."""
        if self.state().get("pending"):
            return self._rollback("interrupted before the health check confirmed it", activate)
        return None

    def _extract(self, bundle: str, man: dict, dest: str, skip: set) -> None:
        import hashlib
        os.makedirs(dest, exist_ok=True)
        with tarfile.open(bundle, "r") as t:
            for f in man["files"]:
                if f["path"] in skip:
                    continue
                out = os.path.join(dest, *f["path"].split("/"))
                os.makedirs(os.path.dirname(out), exist_ok=True)
                h = hashlib.sha256()
                src = t.extractfile(t.getmember("payload/" + f["path"]))
                with open(out, "wb") as fo:
                    for b in iter(lambda: src.read(1 << 20), b""):
                        h.update(b)
                        fo.write(b)
                if h.hexdigest() != f["sha256"]:
                    raise OtaError(f"{f['path']} changed between verification and extraction")


# ------------------------------------------------------------------ default hooks
class ProbeHealth:
    """Reads the sidecar's status file (written by edge.shadow) after `settle_s` and checks fps, latency and crashes."""

    def __init__(self, status_file: str, health_cfg: dict, sleep: Callable[[float], None] = time.sleep,
                 clock: Callable[[], float] = time.time):
        self.path, self.cfg, self.sleep, self.clock = os.path.expanduser(status_file), health_cfg, sleep, clock

    def __call__(self, slot_dir: str) -> Tuple[bool, dict]:
        started = self.clock()
        self.sleep(self.cfg["settle_s"])
        try:
            s = json.load(open(self.path))
        except (OSError, ValueError):
            return False, {"error": "no status file from the new sidecar"}
        d = {"fps": s.get("fps"), "p95_latency_ms": s.get("p95_latency_ms"), "crashes": s.get("restarts", 0)}
        try:
            expected = json.load(open(os.path.join(slot_dir, "release.json")))
        except (OSError, ValueError):
            return False, {**d, "error": "slot has no readable release identity"}
        if s.get("updated", 0) < started:
            return False, {**d, "error": "status is stale: the new sidecar is not running"}
        if s.get("release_version") != expected.get("version"):
            return False, {**d, "error": "status release_version does not match the activated slot"}
        if not expected.get("model_sha256") or s.get("model_sha256") != expected.get("model_sha256"):
            return False, {**d, "error": "status model_sha256 does not match the activated slot"}
        bad = []
        if (s.get("fps") or 0) < self.cfg["min_fps"]:
            bad.append("fps")
        if (s.get("p95_latency_ms") or 1e9) > self.cfg["max_p95_latency_ms"]:
            bad.append("latency")
        if s.get("restarts", 0) > self.cfg["max_crashes"]:
            bad.append("crashes")
        return (not bad), {**d, **({"failed": bad} if bad else {})}


def docked_idle_from_file(path: str) -> Callable[[], Tuple[bool, str]]:
    """Fail closed: a persistent local marker is not proof of docked-and-idle.

    OTA remains disabled until UBR provides a fresh, authenticated, robot-originated interlock.
    """
    def refuse() -> Tuple[bool, str]:
        return False, "trusted live docked-and-idle signal is not integrated; OTA is disabled"
    return refuse


def _cmd_hook(cmd: Optional[str], what: str) -> Callable[[str], None]:
    """A shell command run with the slot directory as its argument; a non-zero exit is a failure."""
    import subprocess
    if not cmd:
        raise OtaError(f"{what} command is required; refusing a no-op activation")

    def run(d: str) -> None:
        r = subprocess.run(f"{cmd} {d}", shell=True)
        if r.returncode:
            raise RuntimeError(f"{what} command exited {r.returncode}")
    return run


def main(argv=None) -> int:
    from . import config as C
    from .shadow import rebase_state
    ap = argparse.ArgumentParser(prog="python -m edge.ota", description=__doc__.split("\n")[0])
    ap.add_argument("--config")
    ap.add_argument("--state-dir", help="put every edge-state/ path here")
    ap.add_argument("--trusted-key", action="append", default=[], help="base64 release public key to accept (adds to the config)")
    ap.add_argument("--facts-json", help='device facts, e.g. \'{"l4t":"39.2.1","tensorrt":"10.16.1.11","gpu_arch":"sm87"}\'')
    sub = ap.add_subparsers(dest="cmd", required=True)
    b = sub.add_parser("build", help="pack a payload folder into a signed bundle")
    b.add_argument("--src", required=True); b.add_argument("--out", required=True); b.add_argument("--version", required=True)
    b.add_argument("--key-dir", default="~/.fsp-edge-release"); b.add_argument("--rings", default="shadow")
    b.add_argument("--engine", action="append", default=[], help="file:tensorrt:gpu_arch[:l4t] (repeat for each platform)")
    v = sub.add_parser("verify"); v.add_argument("bundle")
    i = sub.add_parser("install"); i.add_argument("bundle")
    i.add_argument("--activate-cmd", required=True, help="command run with the slot dir to (re)start the sidecar from it")
    i.add_argument("--health-cmd", help="command run with the slot dir; exit 0 = healthy (default: read the sidecar status file)")
    sub.add_parser("status")
    r = sub.add_parser("rollback"); r.add_argument("--activate-cmd", required=True)
    a = ap.parse_args(argv)
    cfg = C.load(a.config)
    cfg["signing"]["trusted_pubkeys"] = list(cfg["signing"]["trusted_pubkeys"]) + a.trusted_key
    if a.state_dir:
        cfg = rebase_state(cfg, a.state_dir)
    if a.cmd == "build":
        ks = sign.KeyStore(a.key_dir)
        if not ks.exists():
            ks.generate()
            print(f"[ota] new release signing key {sign.key_id(ks.public())} in {ks.dir}; "
                  f"public key to pin on robots: {base64.b64encode(ks.public()).decode()}")
        engines = []
        for e in a.engine:
            p = e.split(":")
            engines.append({"file": p[0], "tensorrt": p[1], "gpu_arch": p[2], **({"l4t": p[3]} if len(p) > 3 else {})})
        m = build_bundle(a.src, a.out, a.version, ks.seed(), a.rings.split(","), engines)
        print(json.dumps({"version": m["version"], "files": len(m["files"]), "out": a.out}))
        return 0
    chain = sign.Chain(os.path.join(os.path.dirname(os.path.expanduser(cfg["store"]["dir"])), "chain.jsonl"))
    facts = json.loads(a.facts_json) if a.facts_json else device_facts(cfg)
    mgr = OtaManager(cfg["ota"]["root"], cfg["signing"]["trusted_pubkeys"], cfg["ota"]["ring"], facts,
                     cfg["ota"]["allow_downgrade"], chain, cfg["label"])
    if a.cmd == "verify":
        try:
            man, eng = verify_bundle(a.bundle, mgr.trusted, mgr.facts, mgr.current_version(), mgr.ring, mgr.allow_downgrade,
                                     mgr.state().get("bad_versions", []))
        except OtaError as e:
            print(f"[ota] REFUSED: {e}")
            return 1
        print(f"[ota] OK version {man['version']}, engine {eng or 'none'}")
        return 0
    if a.cmd == "status":
        print(json.dumps({"state": mgr.state(), "current": mgr.current_path(), "facts": mgr.facts}, indent=1))
        return 0
    act = _cmd_hook(getattr(a, "activate_cmd", None), "activate")
    if a.cmd == "rollback":
        print(json.dumps(mgr.rollback(act)))
        return 0
    if a.health_cmd:
        hook = _cmd_hook(a.health_cmd, "health")

        def health(d):
            try:
                hook(d)
                return True, {"health_cmd": "ok"}
            except RuntimeError as e:
                return False, {"health_cmd": str(e)}
    else:
        health = ProbeHealth(cfg["shadow"]["status_file"], cfg["ota"]["health"])
    try:
        print(json.dumps(mgr.install(a.bundle, docked_idle_from_file(cfg["ota"]["docked_idle_file"]), act, health), default=str))
    except OtaError as e:
        print(f"[ota] REFUSED: {e}")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
