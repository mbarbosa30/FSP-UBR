"""The pilot site and its plan are confidential: their names must never appear in anything served or shipped (web/,
the DGX and rover bundles, fieldkit/, gym/, edge/, docs, README). Checked by hash, so this file does not name them."""
import hashlib, io, os, re, tarfile

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..")
BANNED = {"d96125576933e78d", "7aa1d78c877f8f97"}   # sha256[:16] of two lowercase words
SCAN = ["web", "fieldkit", "gym", "edge", "docs", "README.md", "fsp_patrol", "runner", "worker"]
SKIP_EXT = (".png", ".jpg", ".woff2", ".gz", ".mkv", ".pth", ".onnx", ".ico")


def words(text):
    return set(re.findall(r"[a-zà-ÿ]{5,}", text.lower()))


def test_no_confidential_site_names():
    bad = []
    for top in SCAN:
        p0 = os.path.join(ROOT, top)
        paths = [p0] if os.path.isfile(p0) else [os.path.join(d, f) for d, _, fs in os.walk(p0) for f in fs]
        for p in paths:
            if p.endswith(SKIP_EXT) or "/node_modules/" in p:
                continue
            try:
                t = open(p, errors="ignore").read()
            except OSError:
                continue
            if any(hashlib.sha256(w.encode()).hexdigest()[:16] in BANNED for w in words(t)):
                bad.append(os.path.relpath(p, ROOT))
    assert not bad, f"confidential site name found in: {bad}"


def banned_tar_members(path, banned=BANNED):
    """Members of a tarball (by name or text) holding a word whose hash is in banned."""
    hits = []
    with tarfile.open(path) as tar:
        for m in tar.getmembers():
            texts = [m.name]
            if m.isfile() and not m.name.endswith(SKIP_EXT):
                texts.append(tar.extractfile(m).read().decode("utf-8", "ignore"))
            if any(hashlib.sha256(w.encode()).hexdigest()[:16] in banned for t in texts for w in words(t)):
                hits.append(m.name)
    return hits


def test_no_confidential_site_names_inside_served_tarballs():
    """The DGX and rover bundles in web/get are served as-is: unpack them and scan every member (names and text), by hash."""
    get = os.path.join(ROOT, "web", "get")
    bundles = sorted(f for f in os.listdir(get) if f.endswith((".tar.gz", ".tgz")))
    assert bundles, "no tarballs found in web/get: the guard would scan nothing"
    bad = [f"{name}:{m}" for name in bundles for m in banned_tar_members(os.path.join(get, name))]
    assert not bad, f"confidential site name found in served tarball members: {bad}"


def test_tarball_scan_catches_a_planted_word(tmp_path):
    """Prove the scanner fires: a member holding a word whose hash is in the banned set is reported."""
    probe = "probeword"
    p = tmp_path / "x.tar.gz"
    with tarfile.open(p, "w:gz") as tar:
        data = f"hello {probe} world".encode()
        info = tarfile.TarInfo("a/readme.txt"); info.size = len(data)
        tar.addfile(info, io.BytesIO(data))
    assert banned_tar_members(p, {hashlib.sha256(probe.encode()).hexdigest()[:16]}) == ["a/readme.txt"]
    assert banned_tar_members(p) == []
