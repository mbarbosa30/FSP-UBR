"""Encrypted local event store with a retention sweep.

Each event is a folder `<dir>/<event_id>/` holding `<clip>.mcap.enc` (AES-256-GCM, chunked), the event manifest
(`event.json`, plain: hashes, trigger names, times, no imagery) and its `.sig`. Plain clips exist only in the recorder's
scratch folder and are deleted once encrypted.

File format: `FSPE1\\n` | 8-byte random nonce prefix | 4-byte chunk size | chunks. Chunk i is sealed with nonce
prefix||i (4 bytes, big endian) and AAD = header || flag || i, where flag is `N` or `L` (last). Every file ends with an `L`
chunk (possibly empty), so a truncated file, a reordered chunk or a flipped bit all fail to open.

Honest limit: this protects clips when the storage leaves the robot (a pulled SD card or SSD, an RMA). If the key sits on the
same disk, anyone with the disk has the key. Keep the key on a separate medium or use full-disk encryption with a sealed key
(open question in the design doc). Retention and quota deletions are written to the hash chain.
"""
from __future__ import annotations

import datetime
import json
import os
import shutil
import struct
import time
from typing import Callable, Iterator, List, Optional

from .common import atomic_write, sha256_bytes, utc_iso

MAGIC = b"FSPE1\n"


def _aes():
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    return AESGCM


def _parse_iso(s: str) -> float:
    return datetime.datetime.strptime(s, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=datetime.timezone.utc).timestamp()


class StoreError(Exception):
    pass


class Store:
    def __init__(self, dir: str, key_file: str, retention_days: float = 30, max_mb: float = 2048, chunk_kb: int = 1024,
                 generate_key_if_missing: bool = False, chain=None, clock: Callable[[], float] = time.time):
        self.dir = os.path.abspath(os.path.expanduser(dir))
        os.makedirs(self.dir, exist_ok=True)
        self.retention_s = float(retention_days) * 86400
        self.max_bytes = int(max_mb * 1024 * 1024)
        self.chunk = int(chunk_kb) * 1024
        self.chain, self.clock = chain, clock
        kf = os.path.expanduser(key_file)
        if not os.path.exists(kf):
            if not generate_key_if_missing:
                raise StoreError(f"store key {kf} is missing (provision it; generate_key_if_missing is for demos)")
            os.makedirs(os.path.dirname(kf), mode=0o700, exist_ok=True)
            atomic_write(kf, os.urandom(32).hex().encode() + b"\n", 0o600)
        self.key = bytes.fromhex(open(kf).read().strip())
        if len(self.key) != 32:
            raise StoreError("store key must be 32 bytes (64 hex characters)")

    # ---- encryption
    def encrypt_file(self, src: str, dst: str) -> int:
        AESGCM = _aes()
        aes, prefix = AESGCM(self.key), os.urandom(8)
        header = MAGIC + prefix + struct.pack(">I", self.chunk)
        tmp = dst + ".part"
        n = 0
        with open(src, "rb") as fi, open(tmp, "wb") as fo:
            fo.write(header)
            i = 0
            while True:
                block = fi.read(self.chunk)
                last = len(block) < self.chunk          # a full block is never last: an empty final chunk always follows
                nonce = prefix + struct.pack(">I", i)
                fo.write(aes.encrypt(nonce, block, header + (b"L" if last else b"N") + struct.pack(">I", i)))
                n += len(block)
                i += 1
                if last:
                    break
            fo.flush()
            os.fsync(fo.fileno())
        os.replace(tmp, dst)
        return n

    def decrypt_chunks(self, path: str) -> Iterator[bytes]:
        AESGCM = _aes()
        aes = AESGCM(self.key)
        with open(path, "rb") as f:
            header = f.read(len(MAGIC) + 8 + 4)
            if len(header) < len(MAGIC) + 12 or header[:len(MAGIC)] != MAGIC:
                raise StoreError(f"{os.path.basename(path)}: not an FSP encrypted file")
            prefix = header[len(MAGIC):len(MAGIC) + 8]
            cs = struct.unpack(">I", header[-4:])[0]
            i = 0
            while True:
                block = f.read(cs + 16)
                last = len(block) < cs + 16
                nonce = prefix + struct.pack(">I", i)
                try:
                    yield aes.decrypt(nonce, block, header + (b"L" if last else b"N") + struct.pack(">I", i))
                except Exception as e:
                    raise StoreError(f"{os.path.basename(path)}: chunk {i} failed authentication (tampered, truncated or wrong key)") from e
                i += 1
                if last:
                    return

    # ---- events
    def event_dir(self, event_id: str) -> str:
        return os.path.join(self.dir, event_id)

    def put_event(self, event_id: str, plain_files: List[str], manifest_path: str, sig_path: Optional[str]) -> str:
        """Encrypt `plain_files` into the store, copy the manifest and signature, delete the plaintext."""
        d = self.event_dir(event_id)
        os.makedirs(d, exist_ok=True)
        for p in plain_files:
            self.encrypt_file(p, os.path.join(d, os.path.basename(p) + ".enc"))
        shutil.copy2(manifest_path, os.path.join(d, "event.json"))
        if sig_path and os.path.exists(sig_path):
            shutil.copy2(sig_path, os.path.join(d, "event.json.sig"))
        for p in plain_files + [manifest_path] + ([sig_path] if sig_path else []):
            try:
                os.remove(p)
            except OSError:
                pass
        self.enforce_quota()
        return d

    def list_events(self) -> List[str]:
        return sorted(e for e in os.listdir(self.dir) if os.path.isfile(os.path.join(self.dir, e, "event.json")))

    def manifest(self, event_id: str) -> dict:
        return json.load(open(os.path.join(self.event_dir(event_id), "event.json")))

    def read_chunks(self, event_id: str, name: str) -> Iterator[bytes]:
        return self.decrypt_chunks(os.path.join(self.event_dir(event_id), name + ".enc"))

    def decrypt_to(self, event_id: str, name: str, dest: str) -> str:
        with open(dest, "wb") as f:
            for c in self.read_chunks(event_id, name):
                f.write(c)
        return dest

    def verify_event(self, event_id: str) -> tuple:
        """Decrypt and re-hash every file against the manifest (the signature is checked with sign.verify_file)."""
        import hashlib
        m = self.manifest(event_id)
        for f in m["files"]:
            h = hashlib.sha256()
            try:
                for c in self.read_chunks(event_id, f["name"]):
                    h.update(c)
            except (StoreError, OSError) as e:
                return False, str(e)
            if h.hexdigest() != f["sha256"]:
                return False, f"{f['name']} does not match its recorded sha256"
        return True, "ok"

    def size_bytes(self, event_id: Optional[str] = None) -> int:
        root = self.dir if event_id is None else self.event_dir(event_id)
        return sum(os.path.getsize(os.path.join(a, f)) for a, _, fs in os.walk(root) for f in fs)

    def delete_event(self, event_id: str, why: str) -> None:
        m = self.manifest(event_id) if os.path.exists(os.path.join(self.event_dir(event_id), "event.json")) else {}
        shutil.rmtree(self.event_dir(event_id), ignore_errors=True)
        if self.chain:
            self.chain.append("edge.delete", sha256_bytes(json.dumps(m, sort_keys=True).encode()), event_id,
                              m.get("label", "FIELD"), {"why": why})

    def purge_expired(self, now: Optional[float] = None) -> List[str]:
        now = self.clock() if now is None else now
        gone = []
        for e in self.list_events():
            m = self.manifest(e)
            until = _parse_iso(m["retention_until"]) if m.get("retention_until") else _parse_iso(m["created"]) + self.retention_s
            if now >= until:
                self.delete_event(e, "retention")
                gone.append(e)
        return gone

    def enforce_quota(self) -> List[str]:
        gone = []
        events = self.list_events()                      # names sort by time, oldest first
        while len(events) > 1 and self.size_bytes() > self.max_bytes:
            e = events.pop(0)
            self.delete_event(e, "quota")
            gone.append(e)
        return gone
