import os
import sys

import pytest

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)

from edge import config as C, sign  # noqa: E402
from edge.common import Frame, to_jpeg  # noqa: E402
from edge.shadow import rebase_state  # noqa: E402


@pytest.fixture
def cfg(tmp_path):
    """A full config whose every path lives under tmp_path, with generated demo keys."""
    c = C.load(None, {
        "robot_id": "test-unit",
        "signing": {"key_dir": str(tmp_path / "keys"), "generate_if_missing": True},
        "store": {"key_file": str(tmp_path / "keys" / "store.key"), "generate_key_if_missing": True, "chunk_kb": 4},
        "recorder": {"ring_max_mb": 8},
        "triggers": {"random_sample": {"enabled": False}},
        "shadow": {"max_fps": 100, "gpu_duty": 1.0, "status_every_s": 0.0},
        "uploader": {"chunk_kb": 4},
    })
    return rebase_state(c, str(tmp_path / "state"))


@pytest.fixture
def seed(tmp_path):
    ks = sign.KeyStore(str(tmp_path / "k"))
    ks.generate()
    return ks.seed()


def blank_jpeg(n=0, size=(64, 48)):
    import numpy as np
    img = np.full((size[1], size[0], 3), 100 + (n % 50), np.uint8)
    return to_jpeg(img)


@pytest.fixture
def jpeg():
    return blank_jpeg()


def make_frames(n, fps=10.0, t0=1_800_000_000.0, jpeg=None):
    j = jpeg or blank_jpeg()
    return [Frame(i, t0 + i / fps, j) for i in range(n)]
