"""ed25519 signatures, a hash chain and signed event manifests, on the device.

Formats are the same as gym/sign.py and gym/provenance.py (schema `fsp.signature/0.1`, hex seed key file, the same
chain entries and canonical JSON), so the hub tooling can verify what a robot produced:

    python gym/sign.py chain-verify <chain.jsonl>

Why a copy and not an import: the edge package ships to a robot on its own, without gym/. A test cross-checks both
implementations when gym/ is present. Unify into one package when the gym and edge release together (see the design doc).

The device key is the FSP edge key. It is never the UBR robot identity key (robot-brain README:97 says that key is the
robot's own, enrolled in their GCS); nothing here reads, copies or generates that one.
"""
from __future__ import annotations

import base64
import hashlib
import json
import os
import sys
from typing import Optional, Tuple

from .common import atomic_write, canonical, sha256_bytes, sha256_file, utc_iso

ALG = "ed25519"
SCHEMA = "fsp.signature/0.1"


def _ed():
    try:
        from cryptography.hazmat.primitives.asymmetric import ed25519
        return ed25519
    except Exception as e:  # pragma: no cover
        raise SystemExit("edge.sign needs the `cryptography` package (pip install cryptography)") from e


def key_id(pub: bytes) -> str:
    return hashlib.sha256(pub).hexdigest()[:16]


def public_from_seed(seed: bytes) -> bytes:
    from cryptography.hazmat.primitives import serialization
    return _ed().Ed25519PrivateKey.from_private_bytes(seed).public_key().public_bytes(
        serialization.Encoding.Raw, serialization.PublicFormat.Raw)


def sign_bytes(seed: bytes, msg: bytes) -> bytes:
    return _ed().Ed25519PrivateKey.from_private_bytes(seed).sign(msg)


def verify_bytes(pub: bytes, msg: bytes, sig: bytes) -> bool:
    try:
        _ed().Ed25519PublicKey.from_public_bytes(pub).verify(sig, msg)
        return True
    except Exception:
        return False


class KeyStore:
    """key_dir/signing.key (hex seed, 0600) and signing.pub (base64)."""

    def __init__(self, key_dir: str):
        self.dir = os.path.expanduser(key_dir)
        self.key_path = os.path.join(self.dir, "signing.key")
        self.pub_path = os.path.join(self.dir, "signing.pub")

    def exists(self) -> bool:
        return os.path.exists(self.key_path)

    def generate(self, force: bool = False) -> bytes:
        if self.exists() and not force:
            raise FileExistsError(f"{self.key_path} exists; not overwriting")
        os.makedirs(self.dir, mode=0o700, exist_ok=True)
        seed = os.urandom(32)
        atomic_write(self.key_path, (seed.hex() + "\n").encode(), 0o600)
        pub = public_from_seed(seed)
        atomic_write(self.pub_path, (base64.b64encode(pub).decode() + "\n").encode(), 0o644)
        return pub

    def seed(self) -> Optional[bytes]:
        try:
            st = os.stat(self.key_path)
        except OSError:
            return None
        if st.st_mode & 0o077:
            print(f"[edge.sign] warning: {self.key_path} is readable by others; chmod 600", file=sys.stderr)
        seed = bytes.fromhex(open(self.key_path).read().strip())
        if len(seed) != 32:
            raise ValueError(f"{self.key_path} is not a 32-byte seed")
        return seed

    def public(self) -> Optional[bytes]:
        s = self.seed()
        return None if s is None else public_from_seed(s)


def sign_file(path: str, seed: bytes, sig_path: Optional[str] = None) -> dict:
    data = open(path, "rb").read()
    pub = public_from_seed(seed)
    sig = {"schema": SCHEMA, "alg": ALG, "key_id": key_id(pub), "pubkey": base64.b64encode(pub).decode(),
           "manifest_sha256": sha256_bytes(data), "sig": base64.b64encode(sign_bytes(seed, data)).decode()}
    atomic_write(sig_path or path + ".sig", json.dumps(sig, indent=1).encode(), 0o644)
    return sig


def verify_file(path: str, sig_path: Optional[str] = None, pubkey_b64: Optional[str] = None,
                trusted: Tuple[str, ...] = ()) -> Tuple[bool, str]:
    """-> (ok, reason). With `pubkey_b64` or `trusted` the key is pinned; without either only self-consistency is checked
    (which proves nothing about who signed). Edits to the file after signing fail on the sha256."""
    sp = sig_path or path + ".sig"
    if not os.path.exists(sp):
        return False, "unsigned (no .sig file)"
    try:
        s = json.load(open(sp))
        data = open(path, "rb").read()
        if s.get("alg") != ALG:
            return False, f"unknown alg {s.get('alg')}"
        if sha256_bytes(data) != s.get("manifest_sha256"):
            return False, "file changed after signing (sha256 mismatch)"
        pub = base64.b64decode(s["pubkey"])
        pins = [p for p in ([pubkey_b64] if pubkey_b64 else []) + list(trusted) if p]
        if pins and base64.b64encode(pub).decode() not in pins:
            return False, "signed by a key that is not trusted"
        if not verify_bytes(pub, data, base64.b64decode(s["sig"])):
            return False, "bad signature"
        return True, f"good signature, key {key_id(pub)}"
    except (ValueError, KeyError, OSError) as e:
        return False, f"unreadable signature: {e}"


# ------------------------------------------------------------------ hash chain (gym/provenance.py format)
class Chain:
    """Append-only JSONL. Each entry carries the hash of the one before, so removing, editing or reordering an entry
    breaks verification. It shows tampering; it does not prevent deleting the whole file (ship the head off-device)."""

    def __init__(self, path: str):
        self.path = os.path.expanduser(path)

    def head(self) -> Optional[str]:
        last = None
        try:
            with open(self.path) as f:
                for line in f:
                    if line.strip():
                        last = json.loads(line)
        except OSError:
            return None
        return last and last.get("hash")

    def append(self, step: str, manifest_sha256: str, subject: str, label: str, extra: Optional[dict] = None,
               t: Optional[str] = None) -> dict:
        os.makedirs(os.path.dirname(self.path) or ".", mode=0o700, exist_ok=True)
        with open(self.path, "a+") as f:
            try:
                import fcntl
                fcntl.flock(f, fcntl.LOCK_EX)
            except Exception:  # pragma: no cover
                pass
            f.seek(0)
            prev, seq = None, 0
            for line in f:
                if line.strip():
                    x = json.loads(line)
                    prev, seq = x.get("hash"), x.get("seq", 0) + 1
            e = {"seq": seq, "t": t or utc_iso(), "step": step, "subject": subject, "label": label,
                 "manifest_sha256": manifest_sha256, "prev": prev, **(extra or {})}
            e["hash"] = hashlib.sha256(canonical(e)).hexdigest()
            f.seek(0, 2)
            f.write(json.dumps(e, sort_keys=True) + "\n")
            f.flush()
            os.fsync(f.fileno())
        return e

    def verify(self) -> Tuple[bool, str]:
        if not os.path.exists(self.path):
            return False, f"no chain at {self.path}"
        prev, n = None, 0
        for i, line in enumerate(open(self.path)):
            if not line.strip():
                continue
            e = json.loads(line)
            h = e.pop("hash", None)
            if hashlib.sha256(canonical(e)).hexdigest() != h:
                return False, f"entry {i} (seq {e.get('seq')}) was edited: its hash does not match its content"
            if e.get("prev") != prev:
                return False, f"entry {i} (seq {e.get('seq')}) does not link to the entry before it (removed or reordered)"
            prev, n = h, n + 1
        return True, f"{n} entries, head {prev[:16] if prev else '-'}"


# ------------------------------------------------------------------ event directories
def verify_event(event_json_path: str, pubkey_b64: Optional[str] = None) -> Tuple[bool, str]:
    """Check an event manifest's signature, then re-hash every file it lists (next to it)."""
    ok, why = verify_file(event_json_path, pubkey_b64=pubkey_b64)
    if not ok:
        return False, why
    m = json.load(open(event_json_path))
    base = os.path.dirname(event_json_path)
    for f in m.get("files", []):
        p = os.path.join(base, f["name"])
        if not os.path.exists(p):
            return False, f"missing file {f['name']}"
        if sha256_file(p) != f["sha256"]:
            return False, f"{f['name']} does not match its recorded sha256"
    return True, why
