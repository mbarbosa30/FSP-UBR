#!/usr/bin/env python3
"""Sign and verify FSP artefact manifests with a local ed25519 key (optional: Sigstore keyless).

    python gym/sign.py keygen                       # once per machine: ~/.fsp/signing.key (0600) and ~/.fsp/signing.pub
    python gym/sign.py pubkey                       # print the public key and its key id
    python gym/sign.py sign <manifest.json>         # writes <manifest>.sig next to it
    python gym/sign.py verify <manifest.json>       # checks the signature
    python gym/sign.py verify-dir <dir>             # re-hashes every artefact a manifest in <dir> lists, then checks signatures
    python gym/sign.py chain-verify [chain.jsonl]   # checks the hash chain (default ~/.fsp/chain.jsonl)
    python gym/sign.py sign <manifest> --sigstore   # also a Sigstore bundle, if sigstore-python is installed (needs OIDC)

The private key never leaves the machine: it is never committed, never posted and never printed. What the hub gets is the
manifest (artefact names and SHA-256 sums, no paths), its SHA-256, the signature and the public key. A signature only
says "the holder of this key signed these hashes"; trusting the key is a separate decision (compare the key id).

Ed25519 comes from the `cryptography` package when it is installed, else from a small pure-Python RFC 8032
implementation in this file (slow, fine for a few signatures).
"""
import argparse, base64, hashlib, json, os, shutil, subprocess, sys

KEY_DIR = os.path.expanduser(os.environ.get("FSP_KEY_DIR", "~/.fsp"))
KEY_FILE = os.path.join(KEY_DIR, "signing.key")
PUB_FILE = os.path.join(KEY_DIR, "signing.pub")
ALG = "ed25519"


# ------------------------------------------------------------------ pure-Python ed25519 (RFC 8032, section 6)
_p = 2 ** 255 - 19
_q = 2 ** 252 + 27742317777372353535851937790883648493
_inv = lambda x: pow(x, _p - 2, _p)
_d = -121665 * _inv(121666) % _p
_sqrt_m1 = pow(2, (_p - 1) // 4, _p)


def _recover_x(y, sign):
    if y >= _p:
        return None
    x2 = (y * y - 1) * _inv(_d * y * y + 1)
    if x2 == 0:
        return None if sign else 0
    x = pow(x2, (_p + 3) // 8, _p)
    if (x * x - x2) % _p:
        x = x * _sqrt_m1 % _p
    if (x * x - x2) % _p:
        return None
    if (x & 1) != sign:
        x = _p - x
    return x


_gy = 4 * _inv(5) % _p
_gx = _recover_x(_gy, 0)
_G = (_gx, _gy, 1, _gx * _gy % _p)


def _add(P, Q):
    A = (P[1] - P[0]) * (Q[1] - Q[0]) % _p
    B = (P[1] + P[0]) * (Q[1] + Q[0]) % _p
    C = 2 * P[3] * Q[3] * _d % _p
    D = 2 * P[2] * Q[2] % _p
    E, F, G, H = B - A, D - C, D + C, B + A
    return (E * F % _p, G * H % _p, F * G % _p, E * H % _p)


def _mul(s, P):
    Q = (0, 1, 1, 0)
    while s > 0:
        if s & 1:
            Q = _add(Q, P)
        P = _add(P, P)
        s >>= 1
    return Q


def _eq(P, Q):
    return (P[0] * Q[2] - Q[0] * P[2]) % _p == 0 and (P[1] * Q[2] - Q[1] * P[2]) % _p == 0


def _compress(P):
    zi = _inv(P[2]); x, y = P[0] * zi % _p, P[1] * zi % _p
    return int.to_bytes(y | ((x & 1) << 255), 32, "little")


def _decompress(s):
    if len(s) != 32:
        return None
    y = int.from_bytes(s, "little"); sign = y >> 255; y &= (1 << 255) - 1
    x = _recover_x(y, sign)
    return None if x is None else (x, y, 1, x * y % _p)


def _expand(seed):
    h = hashlib.sha512(seed).digest()
    a = int.from_bytes(h[:32], "little"); a &= (1 << 254) - 8; a |= 1 << 254
    return a, h[32:]


def _h_modq(b):
    return int.from_bytes(hashlib.sha512(b).digest(), "little") % _q


def py_public(seed):
    return _compress(_mul(_expand(seed)[0], _G))


def py_sign(seed, msg):
    a, prefix = _expand(seed); A = _compress(_mul(a, _G))
    r = _h_modq(prefix + msg); Rs = _compress(_mul(r, _G))
    s = (r + _h_modq(Rs + A + msg) * a) % _q
    return Rs + int.to_bytes(s, 32, "little")


def py_verify(pub, msg, sig):
    if len(sig) != 64:
        return False
    A, R = _decompress(pub), _decompress(sig[:32])
    if not A or not R:
        return False
    s = int.from_bytes(sig[32:], "little")
    if s >= _q:
        return False
    h = _h_modq(sig[:32] + pub + msg)
    return _eq(_mul(s, _G), _add(R, _mul(h, A)))


# ------------------------------------------------------------------ backend: cryptography if present
def _crypto():
    if os.environ.get("FSP_SIGN_PURE"):
        return None
    try:
        from cryptography.hazmat.primitives.asymmetric import ed25519
        return ed25519
    except Exception:
        return None


def public_from_seed(seed):
    ed = _crypto()
    if ed:
        from cryptography.hazmat.primitives import serialization
        return ed.Ed25519PrivateKey.from_private_bytes(seed).public_key().public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw)
    return py_public(seed)


def sign_bytes(seed, msg):
    ed = _crypto()
    return ed.Ed25519PrivateKey.from_private_bytes(seed).sign(msg) if ed else py_sign(seed, msg)


def verify_bytes(pub, msg, sig):
    ed = _crypto()
    if ed:
        try:
            ed.Ed25519PublicKey.from_public_bytes(pub).verify(sig, msg)
            return True
        except Exception:
            return False
    return py_verify(pub, msg, sig)


def key_id(pub):
    return hashlib.sha256(pub).hexdigest()[:16]


# ------------------------------------------------------------------ key files
def keygen(path=KEY_FILE, force=False):
    if os.path.exists(path) and not force:
        raise SystemExit(f"[sign] {path} already exists; not overwriting it (pass --force to replace, old signatures stay valid only with the old public key)")
    os.makedirs(os.path.dirname(path), mode=0o700, exist_ok=True)
    seed = os.urandom(32)
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as f:
        f.write(seed.hex() + "\n")
    os.chmod(path, 0o600)
    pub = public_from_seed(seed)
    with open(os.path.splitext(path)[0] + ".pub", "w") as f:
        f.write(base64.b64encode(pub).decode() + "\n")
    return pub


def load_seed(path=KEY_FILE):
    """The private seed, or None when this machine has no key (then artefacts are hashed and chained, not signed)."""
    try:
        st = os.stat(path)
    except OSError:
        return None
    if st.st_mode & 0o077:
        print(f"[sign] warning: {path} is readable by others; run chmod 600 {path}", file=sys.stderr)
    seed = bytes.fromhex(open(path).read().strip())
    if len(seed) != 32:
        raise SystemExit(f"[sign] {path} is not a 32-byte ed25519 seed")
    return seed


# ------------------------------------------------------------------ manifests
def sign_file(manifest_path, key_path=KEY_FILE, sig_path=None):
    seed = load_seed(key_path)
    if seed is None:
        return None
    data = open(manifest_path, "rb").read()
    pub = public_from_seed(seed)
    sig = {"schema": "fsp.signature/0.1", "alg": ALG, "key_id": key_id(pub), "pubkey": base64.b64encode(pub).decode(),
           "manifest_sha256": hashlib.sha256(data).hexdigest(), "sig": base64.b64encode(sign_bytes(seed, data)).decode()}
    with open(sig_path or manifest_path + ".sig", "w") as f:
        json.dump(sig, f, indent=1)
    return sig


def verify_file(manifest_path, sig_path=None, pubkey_b64=None):
    """-> (ok, reason). pubkey_b64 pins the key; without it the key inside the .sig is used (self-consistency only)."""
    sp = sig_path or manifest_path + ".sig"
    if not os.path.exists(sp):
        return False, "unsigned (no .sig file)"
    s = json.load(open(sp)); data = open(manifest_path, "rb").read()
    if s.get("alg") != ALG:
        return False, f"unknown alg {s.get('alg')}"
    if hashlib.sha256(data).hexdigest() != s.get("manifest_sha256"):
        return False, "manifest changed after signing (sha256 mismatch)"
    pub = base64.b64decode(pubkey_b64 or s["pubkey"])
    if pubkey_b64 and base64.b64decode(s["pubkey"]) != pub:
        return False, "signed by a different key"
    if not verify_bytes(pub, data, base64.b64decode(s["sig"])):
        return False, "bad signature"
    return True, f"good signature, key {key_id(pub)}"


def sigstore_sign(manifest_path):
    """Keyless Sigstore signing; needs `pip install sigstore` and an OIDC login (browser or CI token). Optional."""
    exe = shutil.which("sigstore")
    cmd = [exe] if exe else [sys.executable, "-m", "sigstore"]
    try:
        r = subprocess.run(cmd + ["sign", "--bundle", manifest_path + ".sigstore.json", manifest_path])
    except FileNotFoundError:
        r = None
    if not r or r.returncode:
        print("[sign] sigstore signing did not run (pip install sigstore; it needs an OIDC identity). The ed25519 signature still stands.", file=sys.stderr)
        return None
    return manifest_path + ".sigstore.json"


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    sub = ap.add_subparsers(dest="cmd", required=True)
    g = sub.add_parser("keygen"); g.add_argument("--key", default=KEY_FILE); g.add_argument("--force", action="store_true")
    g = sub.add_parser("pubkey"); g.add_argument("--key", default=KEY_FILE)
    g = sub.add_parser("sign"); g.add_argument("manifest"); g.add_argument("--key", default=KEY_FILE); g.add_argument("--sigstore", action="store_true")
    g = sub.add_parser("verify"); g.add_argument("manifest"); g.add_argument("--sig"); g.add_argument("--pubkey", help="base64 public key to pin")
    g = sub.add_parser("verify-dir"); g.add_argument("dir"); g.add_argument("--pubkey")
    g = sub.add_parser("chain-verify"); g.add_argument("chain", nargs="?")
    a = ap.parse_args()
    if a.cmd == "keygen":
        pub = keygen(a.key, a.force)
        print(f"[sign] new key {key_id(pub)} at {a.key} (keep it private; it is never posted). public key: {base64.b64encode(pub).decode()}")
    elif a.cmd == "pubkey":
        seed = load_seed(a.key)
        if seed is None:
            sys.exit(f"[sign] no key at {a.key}; run: python gym/sign.py keygen")
        pub = public_from_seed(seed); print(f"{base64.b64encode(pub).decode()}  key_id {key_id(pub)}")
    elif a.cmd == "sign":
        s = sign_file(a.manifest, a.key)
        if not s:
            sys.exit(f"[sign] no key at {a.key}; run: python gym/sign.py keygen")
        print(f"[sign] signed {a.manifest} with key {s['key_id']} -> {a.manifest}.sig")
        if a.sigstore:
            sigstore_sign(a.manifest)
    elif a.cmd == "verify":
        ok, why = verify_file(a.manifest, a.sig, a.pubkey); print(f"[sign] {'OK' if ok else 'FAIL'}: {why}"); sys.exit(0 if ok else 1)
    elif a.cmd == "verify-dir":
        sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
        import provenance
        ok, lines = provenance.verify_dir(a.dir, a.pubkey)
        print("\n".join(lines)); sys.exit(0 if ok else 1)
    elif a.cmd == "chain-verify":
        sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
        import provenance
        ok, why = provenance.chain_verify(a.chain); print(f"[chain] {'OK' if ok else 'FAIL'}: {why}"); sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
