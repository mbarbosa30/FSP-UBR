"""Regression tests for the strategy comparison deadline and progress."""

import json
import os
from pathlib import Path
import sys
import time

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "fsp_patrol"))
import zoo_job


@pytest.mark.skipif(os.name != "posix", reason="uses POSIX process groups")
def test_deadline_kills_descendant_and_preserves_saved_decision(tmp_path):
    decision = tmp_path / "decision.json"
    zoo_job.atomic_json(decision, {"ships": "rule"})
    descendant_marker = tmp_path / "worker-survived"
    progress = tmp_path / "progress.json"
    descendant = f"import time; from pathlib import Path; time.sleep(2); Path({str(descendant_marker)!r}).touch()"
    script = (
        "import subprocess, sys, time; from pathlib import Path; "
        f"subprocess.Popen([sys.executable, '-c', {descendant!r}]); "
        f"Path({str(progress)!r}).write_text('{{\"done\": 1}}'); time.sleep(30)"
    )
    start = time.monotonic()
    with pytest.raises(TimeoutError):
        zoo_job.supervise([sys.executable, "-c", script], 1, progress, lambda point: None)
    assert time.monotonic() - start < 3
    assert progress.exists()
    assert json.loads(decision.read_text()) == {"ships": "rule"}
    time.sleep(1.25)
    assert not descendant_marker.exists()


@pytest.mark.skipif(os.name != "posix", reason="uses POSIX process groups")
def test_reports_progress_even_when_worker_exits_quickly(tmp_path):
    progress = tmp_path / "progress.json"
    script = f"from pathlib import Path; Path({str(progress)!r}).write_text('{{\"done\": 2}}')"
    points = []
    zoo_job.supervise([sys.executable, "-c", script], 2, progress, points.append)
    assert points == [{"done": 2}]
