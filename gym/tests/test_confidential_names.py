"""The pilot site and its plan are confidential: their names must never appear in anything served or shipped (web/,
the DGX and rover bundles, fieldkit/, gym/, edge/, docs, README). Checked by hash, so this file does not name them."""
import hashlib, os, re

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
