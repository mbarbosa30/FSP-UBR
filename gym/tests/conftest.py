"""Shared fixtures: every test gets its own key dir and hash chain, so nothing touches ~/.fsp."""
import os, sys
import pytest

GYM = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, GYM)
sys.path.insert(0, os.path.join(GYM, "..", "runner"))


@pytest.fixture(autouse=True)
def fsp_home(tmp_path, monkeypatch):
    monkeypatch.setenv("FSP_CHAIN", str(tmp_path / "fsp" / "chain.jsonl"))
    monkeypatch.setenv("FSP_KEY_DIR", str(tmp_path / "fsp"))
    monkeypatch.delenv("FSP_SOURCE", raising=False)
    monkeypatch.delenv("HJ_URL", raising=False)
    monkeypatch.delenv("HJ_RUNNER_TOKEN", raising=False)
    import sign
    monkeypatch.setattr(sign, "KEY_FILE", str(tmp_path / "fsp" / "signing.key"))
    return tmp_path / "fsp"
