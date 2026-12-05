"""fsp_audio tests: repo root on the path (run from anywhere), and every test gets its own key dir and hash chain."""
import os, sys
import pytest

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
for p in (ROOT, os.path.join(ROOT, "gym"), os.path.join(ROOT, "runner")):
    if p not in sys.path:
        sys.path.insert(0, p)


@pytest.fixture(autouse=True)
def fsp_home(tmp_path, monkeypatch):
    monkeypatch.setenv("FSP_CHAIN", str(tmp_path / "fsp" / "chain.jsonl"))
    monkeypatch.setenv("FSP_KEY_DIR", str(tmp_path / "fsp"))
    monkeypatch.delenv("HJ_URL", raising=False)
    monkeypatch.delenv("HJ_RUNNER_TOKEN", raising=False)
    monkeypatch.delenv("FSP_PIPELINE", raising=False)
    import sign
    monkeypatch.setattr(sign, "KEY_FILE", str(tmp_path / "fsp" / "signing.key"))
    return tmp_path / "fsp"
