"""Content hashes, a hash chain and signed manifests for every gym artefact (dataset, checkpoint, onnx, eval.json).

    from provenance import attest
    att = attest(out_dir, "train", products=[ckpt, cfg], materials=[train_json], label="SIM")

attest() does four things, all local:
  1. SHA-256 of every product (what this step made) and material (what it read)
  2. <out_dir>/fsp-manifest-<step>.json: names relative to out_dir, sizes and hashes, no absolute paths
  3. <out_dir>/<step>.link.json: in-toto style link metadata (materials, products, command)
  4. one entry appended to the hash chain (~/.fsp/chain.jsonl, or $FSP_CHAIN); each entry carries the previous
     entry's hash, so editing or dropping an old entry breaks every later one
and, when ~/.fsp/signing.key exists (gym/sign.py keygen), signs the manifest (fsp-manifest-<step>.json.sig).
It returns the public part (manifest, its hash, signature, public key) for hj.py to post with the results.
"""
import base64, datetime, glob, hashlib, json, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import sign as _sign

SCHEMA = "fsp.manifest/0.1"


def chain_path():
    return os.path.expanduser(os.environ.get("FSP_CHAIN", "~/.fsp/chain.jsonl"))


def sha256_file(path, chunk=1 << 20):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for b in iter(lambda: f.read(chunk), b""):
            h.update(b)
    return h.hexdigest()


def canonical(obj):
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()


def _now():
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _entry(path, base=None, sha=None):
    """{path or name, sha256, bytes}; paths inside base are stored relative to it, anything else by file name only."""
    if isinstance(path, dict):
        return path
    rel = os.path.relpath(path, base) if base and os.path.abspath(path).startswith(os.path.abspath(base) + os.sep) else os.path.basename(path)
    return {"path": rel, "sha256": sha or sha256_file(path), "bytes": os.path.getsize(path)}


# ------------------------------------------------------------------ hash chain
def _lock(f):
    try:
        import fcntl
        fcntl.flock(f, fcntl.LOCK_EX)
    except Exception:
        pass


def chain_head(path=None):
    path = path or chain_path()
    last = None
    try:
        with open(path) as f:
            for line in f:
                if line.strip():
                    last = json.loads(line)
    except OSError:
        return None
    return last and last.get("hash")


def chain_append(step, manifest_sha256, subject, label, path=None, extra=None):
    path = path or chain_path()
    os.makedirs(os.path.dirname(path) or ".", mode=0o700, exist_ok=True)
    with open(path, "a+") as f:
        _lock(f)
        f.seek(0)
        prev, seq = None, 0
        for line in f:
            if line.strip():
                x = json.loads(line); prev, seq = x.get("hash"), x.get("seq", 0) + 1
        e = {"seq": seq, "t": _now(), "step": step, "subject": subject, "label": label, "manifest_sha256": manifest_sha256, "prev": prev, **(extra or {})}
        e["hash"] = hashlib.sha256(canonical(e)).hexdigest()
        f.seek(0, 2); f.write(json.dumps(e, sort_keys=True) + "\n"); f.flush()
    return e


def chain_verify(path=None):
    """-> (ok, reason). Recomputes every entry's hash and checks it links to the one before."""
    path = path or chain_path()
    if not os.path.exists(path):
        return False, f"no chain at {path}"
    prev, n = None, 0
    for i, line in enumerate(open(path)):
        if not line.strip():
            continue
        e = json.loads(line); h = e.pop("hash", None)
        if hashlib.sha256(canonical(e)).hexdigest() != h:
            return False, f"entry {i} (seq {e.get('seq')}) was edited: its hash does not match its content"
        if e.get("prev") != prev:
            return False, f"entry {i} (seq {e.get('seq')}) does not link to the entry before it (an entry was removed or reordered)"
        prev, n = h, n + 1
    return True, f"{n} entries, head {prev[:16] if prev else '-'}"


# ------------------------------------------------------------------ manifests
def attest(out_dir, step, products, materials=(), label="SIM", command=None, extra=None, key=None, chain=None):
    """Hash, link, chain and (if a key exists) sign one step. Returns the public attestation (safe to post).
    A named artefact that does not exist is an error, not a silent drop: before, a missing product or material was
    filtered out of the manifest, so an attestation could claim coverage it never had."""
    os.makedirs(out_dir, exist_ok=True)
    missing = [p for p in list(products) + list(materials) if isinstance(p, str) and not os.path.isfile(p)]
    if missing:
        raise ValueError(f"attest({step}): missing artefact(s), refusing a manifest that omits them: {missing}")
    prods = [_entry(p, out_dir) for p in products if isinstance(p, dict) or os.path.isfile(p)]
    mats = [_entry(m, out_dir) for m in materials if isinstance(m, dict) or os.path.isfile(m)]
    man = {"schema": SCHEMA, "step": step, "label": label, "created": _now(), "subject": os.path.basename(os.path.abspath(out_dir)),
           "products": prods, "materials": mats, "chain_prev": chain_head(chain), **({"extra": extra} if extra else {})}
    mp = os.path.join(out_dir, f"fsp-manifest-{step}.json")
    data = json.dumps(man, indent=1, sort_keys=True).encode()
    with open(mp, "wb") as f:
        f.write(data)
    msha = hashlib.sha256(data).hexdigest()
    link = {"_type": "link", "spec": "in-toto-style (fsp)", "name": step, "command": command or [os.path.basename(sys.argv[0])] + sys.argv[1:],
            "materials": {m["path"]: {"sha256": m["sha256"]} for m in mats}, "products": {p["path"]: {"sha256": p["sha256"]} for p in prods},
            "byproducts": {}, "environment": {"label": label}}
    with open(os.path.join(out_dir, f"{step}.link.json"), "w") as f:
        json.dump(link, f, indent=1, sort_keys=True)
    sig = _sign.sign_file(mp, key or _sign.KEY_FILE)
    e = chain_append(step, msha, man["subject"], label, chain, extra={"signed": bool(sig), **({"key_id": sig["key_id"]} if sig else {})})
    return public_attestation(out_dir, step, chain_entry=e)


def public_attestation(out_dir, step, chain_entry=None):
    """What hj.py posts: the manifest itself (names and hashes only), its SHA-256 and the signature if any. None if missing."""
    mp = os.path.join(out_dir, f"fsp-manifest-{step}.json")
    if not os.path.exists(mp):
        return None
    data = open(mp, "rb").read()
    out = {"schema": "fsp.attestation/0.1", "step": step, "manifest_sha256": hashlib.sha256(data).hexdigest(), "signed": False}
    if len(data) <= 24000:
        out["manifest_b64"] = base64.b64encode(data).decode()
    sp = mp + ".sig"
    if os.path.exists(sp):
        s = json.load(open(sp))
        if s.get("manifest_sha256") == out["manifest_sha256"]:
            out.update({"signed": True, "alg": s["alg"], "key_id": s["key_id"], "pubkey": s["pubkey"], "sig": s["sig"]})
    if chain_entry:
        out["chain"] = {"seq": chain_entry["seq"], "hash": chain_entry["hash"], "prev": chain_entry["prev"]}
    return out


def verify_dir(d, pubkey_b64=None):
    """Re-hash every product AND material listed by every manifest in d, check each signature, and check the hash
    chain the manifests were appended to. Before, materials were never checked (a manifest could list a training file
    that was swapped or deleted) and the chain was never checked (a dropped or reordered entry went unnoticed).
    -> (ok, report lines)."""
    lines, ok = [], True
    mans = sorted(glob.glob(os.path.join(d, "fsp-manifest-*.json")))
    if not mans:
        return False, [f"[verify] no fsp-manifest-*.json in {d}"]
    for mp in mans:
        man = json.load(open(mp))
        for p in man.get("products", []):
            fp = os.path.join(d, p["path"])
            if not os.path.exists(fp):
                ok = False; lines.append(f"[verify] {os.path.basename(mp)}: MISSING {p['path']}")
            elif sha256_file(fp) != p["sha256"]:
                ok = False; lines.append(f"[verify] {os.path.basename(mp)}: TAMPERED {p['path']} (sha256 differs from the manifest)")
        # materials: re-hash every one that resolves inside this dir; a material stored by bare name lives outside
        # the dir (a dataset file, a checkpoint) and cannot be resolved from the manifest alone, so it is reported
        # as unchecked rather than failed — failing it would reject every real attestation.
        for p in man.get("materials", []):
            fp = os.path.join(d, p["path"])
            if os.path.exists(fp):
                if sha256_file(fp) != p["sha256"]:
                    ok = False; lines.append(f"[verify] {os.path.basename(mp)}: TAMPERED material {p['path']} (sha256 differs from the manifest)")
            elif os.sep in p["path"]:
                ok = False; lines.append(f"[verify] {os.path.basename(mp)}: MISSING material {p['path']}")
            else:
                lines.append(f"[verify] {os.path.basename(mp)}: material {p['path']} stored by name only (outside this dir); not re-hashed")
        good, why = _sign.verify_file(mp, pubkey_b64=pubkey_b64)
        if not good and why.startswith("unsigned"):
            lines.append(f"[verify] {os.path.basename(mp)}: {len(man.get('products', []))} products hashed; {why}")
        else:
            ok = ok and good
            lines.append(f"[verify] {os.path.basename(mp)}: {len(man.get('products', []))} products; signature {'OK' if good else 'FAIL'}: {why}")
    if os.path.exists(chain_path()):
        cok, cwhy = chain_verify()
        ok = ok and cok
        lines.append(f"[verify] hash chain: {'OK' if cok else 'FAIL'}: {cwhy}")
    else:
        lines.append("[verify] hash chain: no chain file found; chain not checked (attestations made here do not link to one)")
    return ok, lines
