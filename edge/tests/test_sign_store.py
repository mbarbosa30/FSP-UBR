import importlib.util
import json
import os
import shutil

import pytest

from edge import sign
from edge.store import Store, StoreError

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))


def mk_manifest(tmp_path):
    p = tmp_path / "m.json"
    p.write_text(json.dumps({"files": [], "a": 1}))
    return str(p)


def test_sign_verify_roundtrip_and_tamper(tmp_path, seed):
    m = mk_manifest(tmp_path)
    sign.sign_file(m, seed)
    assert sign.verify_file(m)[0]
    open(m, "a").write(" ")                                  # one byte changed after signing
    ok, why = sign.verify_file(m)
    assert not ok and "sha256 mismatch" in why


def test_signature_bytes_tampered_or_wrong_key_pinned(tmp_path, seed):
    m = mk_manifest(tmp_path)
    s = sign.sign_file(m, seed)
    other = sign.KeyStore(str(tmp_path / "other"))
    other.generate()
    import base64
    assert not sign.verify_file(m, pubkey_b64=base64.b64encode(other.public()).decode())[0]
    assert sign.verify_file(m, pubkey_b64=s["pubkey"])[0]
    bad = dict(s, sig=base64.b64encode(b"\x00" * 64).decode())
    json.dump(bad, open(m + ".sig", "w"))
    assert sign.verify_file(m)[1] == "bad signature"
    os.remove(m + ".sig")
    assert sign.verify_file(m)[1].startswith("unsigned")


def test_event_verify_detects_edited_file(tmp_path, seed):
    d = tmp_path / "ev"
    d.mkdir()
    (d / "clip.mcap").write_bytes(b"A" * 1000)
    man = {"files": [{"name": "clip.mcap", "sha256": sign.sha256_file(str(d / "clip.mcap")), "bytes": 1000}]}
    (d / "event.json").write_text(json.dumps(man))
    sign.sign_file(str(d / "event.json"), seed)
    assert sign.verify_event(str(d / "event.json"))[0]
    (d / "clip.mcap").write_bytes(b"A" * 999 + b"B")
    ok, why = sign.verify_event(str(d / "event.json"))
    assert not ok and "does not match" in why


def test_chain_detects_edit_removal_and_reorder(tmp_path):
    c = sign.Chain(str(tmp_path / "c.jsonl"))
    for i in range(4):
        c.append("edge.event", f"{i:064x}", f"ev{i}", "SIM")
    assert c.verify()[0]
    lines = open(c.path).read().splitlines()
    open(c.path, "w").write("\n".join(lines[:1] + lines[2:]) + "\n")           # drop entry 1
    assert "does not link" in c.verify()[1]
    edited = json.loads(lines[1])
    edited["subject"] = "other"
    open(c.path, "w").write("\n".join([lines[0], json.dumps(edited)] + lines[2:]) + "\n")
    assert "was edited" in c.verify()[1]
    open(c.path, "w").write("\n".join([lines[0], lines[2], lines[1], lines[3]]) + "\n")
    assert not c.verify()[0]


def _load_gym(name):
    p = os.path.join(ROOT, "gym", f"{name}.py")
    if not os.path.exists(p):
        pytest.skip("gym/ not present")
    import sys
    sys.path.insert(0, os.path.join(ROOT, "gym"))
    spec = importlib.util.spec_from_file_location(f"gym_{name}", p)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def test_compatible_with_gym_sign_and_provenance(tmp_path, seed):
    gsign, gprov = _load_gym("sign"), _load_gym("provenance")
    m = mk_manifest(tmp_path)
    sign.sign_file(m, seed)
    assert gsign.verify_file(m)[0]                            # gym verifies what the edge signed
    m2 = tmp_path / "g.json"
    m2.write_text("{}")
    key = tmp_path / "gk" / "signing.key"
    gsign.keygen(str(key))
    gsign.sign_file(str(m2), str(key))
    assert sign.verify_file(str(m2))[0]                       # and the other way round
    c = sign.Chain(str(tmp_path / "c.jsonl"))
    c.append("edge.event", "0" * 64, "e", "SIM")
    c.append("edge.event", "1" * 64, "f", "SIM")
    assert gprov.chain_verify(c.path)[0]


# ------------------------------------------------------------------ store
@pytest.fixture
def store(tmp_path):
    return Store(str(tmp_path / "store"), str(tmp_path / "store.key"), 30, 512, 1, True,
                 sign.Chain(str(tmp_path / "chain.jsonl")), clock=lambda: 1_800_000_000.0)


@pytest.mark.parametrize("n", [0, 1, 1023, 1024, 1025, 5000])
def test_encrypt_roundtrip_around_chunk_boundaries(store, tmp_path, n):
    src = tmp_path / "p.bin"
    data = os.urandom(n)
    src.write_bytes(data)
    dst = str(tmp_path / "p.enc")
    store.encrypt_file(str(src), dst)
    assert b"".join(store.decrypt_chunks(dst)) == data


def test_ciphertext_tamper_truncation_and_wrong_key_all_fail(store, tmp_path):
    src = tmp_path / "p.bin"
    src.write_bytes(os.urandom(4000))
    dst = str(tmp_path / "p.enc")
    store.encrypt_file(str(src), dst)
    raw = open(dst, "rb").read()
    flipped = bytearray(raw)
    flipped[len(raw) // 2] ^= 1
    open(dst + ".1", "wb").write(flipped)
    with pytest.raises(StoreError):
        b"".join(store.decrypt_chunks(dst + ".1"))
    open(dst + ".2", "wb").write(raw[:-1100])                 # drop the last chunk: no final-chunk marker
    with pytest.raises(StoreError):
        b"".join(store.decrypt_chunks(dst + ".2"))
    other = Store(str(tmp_path / "s2"), str(tmp_path / "k2.key"), 30, 512, 1, True)
    with pytest.raises(StoreError):
        b"".join(other.decrypt_chunks(dst))


def put(store, tmp_path, name, created, size=3000, until=None):
    work = tmp_path / "w"
    work.mkdir(exist_ok=True)
    clip = work / f"{name}.mcap"
    clip.write_bytes(os.urandom(size))
    man = {"event_id": name, "label": "SIM", "created": created, "retention_until": until,
           "files": [{"name": clip.name, "sha256": sign.sha256_file(str(clip)), "bytes": size}]}
    mp = work / f"{name}.event.json"
    mp.write_text(json.dumps(man))
    store.put_event(name, [str(clip)], str(mp), None)


def test_retention_purges_after_30_days_and_logs_to_chain(store, tmp_path):
    put(store, tmp_path, "20261001-a", "2026-10-01T00:00:00Z", until="2026-10-31T00:00:00Z")
    put(store, tmp_path, "20261120-b", "2026-11-20T00:00:00Z", until="2026-12-20T00:00:00Z")
    # clock is 1_800_000_000 = 2027-01-15; both are past. Use an earlier "now" for the first check.
    import calendar, time
    now = calendar.timegm(time.strptime("2026-11-05", "%Y-%m-%d"))
    assert store.purge_expired(now) == ["20261001-a"]
    assert store.list_events() == ["20261120-b"]
    assert store.purge_expired(now + 50 * 86400) == ["20261120-b"]
    assert store.list_events() == []
    ok, why = store.chain.verify()
    assert ok and "2 entries" in why
    assert json.loads(open(store.chain.path).readline())["why"] == "retention"


def test_default_retention_when_manifest_has_no_until(store, tmp_path):
    import calendar, time
    put(store, tmp_path, "e1", "2026-10-01T00:00:00Z", until=None)
    t = calendar.timegm(time.strptime("2026-10-01", "%Y-%m-%d"))
    assert store.purge_expired(t + 29 * 86400) == []
    assert store.purge_expired(t + 31 * 86400) == ["e1"]


def test_quota_drops_oldest_first(tmp_path):
    st = Store(str(tmp_path / "store"), str(tmp_path / "k.key"), 30, max_mb=0.01, chunk_kb=1, generate_key_if_missing=True,
               chain=sign.Chain(str(tmp_path / "c.jsonl")))
    for i in range(5):
        put(st, tmp_path, f"2026120{i}-x", "2026-12-01T00:00:00Z", size=4000, until="2027-01-01T00:00:00Z")
    left = st.list_events()
    assert left and left[-1] == "20261204-x" and "20261200-x" not in left
    assert st.size_bytes() <= int(0.01 * 1024 * 1024) + 4200


def test_missing_key_is_an_error_unless_demo(tmp_path):
    with pytest.raises(StoreError, match="missing"):
        Store(str(tmp_path / "s"), str(tmp_path / "nokey"), 30, 10, 1, False)
