"""The frozen test split is the only one a real training run may score."""
import json
from pathlib import Path

import pytest

import detscore

PIN = json.loads((Path(__file__).parents[1] / "pinned_test_split.json").read_text())


def test_repo_pin_is_the_v10_realmix_split():
    assert PIN["schema"] == "fsp.pinned-test-split/1"
    assert PIN["kind"] == "labels+pixels" and PIN["images"] == 272
    assert len(PIN["sha256"]) == 64 and all(c in "0123456789abcdef" for c in PIN["sha256"])


def test_require_pinned_test_accepts_only_the_frozen_split(tmp_path):
    split = tmp_path / "test"
    split.mkdir()
    (split / "_annotations.coco.json").write_text('{"images":[]}')
    (split / "_manifest.jsonl").write_text('{"file":"a.jpg","sha256":"ab"}\n')
    sha, kind = detscore.test_set_fingerprint(str(split))
    pin = tmp_path / "pin.json"
    pin.write_text(json.dumps({"sha256": sha, "kind": kind}))
    assert detscore.require_pinned_test(str(split), str(pin)) == sha
    pin.write_text(json.dumps({"sha256": "0" * 64, "kind": kind}))
    with pytest.raises(SystemExit, match="REFUSED"):
        detscore.require_pinned_test(str(split), str(pin))
