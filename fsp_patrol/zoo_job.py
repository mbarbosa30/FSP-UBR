"""Run the optional strategy comparison in a time-bounded subprocess group."""

import json
import os
from pathlib import Path
import signal
import subprocess
import sys
import tempfile
import threading


def atomic_json(path, value):
    with tempfile.NamedTemporaryFile(mode="w", dir=path.parent, delete=False) as report:
        json.dump(value, report, allow_nan=False)
    os.replace(report.name, path)


def supervise(command, budget_s, progress_path, on_progress):
    timed_out = threading.Event()
    with subprocess.Popen(command, start_new_session=True) as process:
        def kill_group():
            try:
                os.killpg(process.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass

        def expire():
            if process.poll() is None:
                timed_out.set()
                kill_group()

        deadline = threading.Timer(budget_s, expire)
        deadline.daemon = True
        deadline.start()
        previous = None

        def report_progress():
            nonlocal previous
            if progress_path.exists():
                progress = json.loads(progress_path.read_text())
                if progress != previous:
                    on_progress(progress)
                    previous = progress

        try:
            while True:
                report_progress()
                try:
                    code = process.wait(timeout=1)
                    report_progress()
                    break
                except subprocess.TimeoutExpired:
                    continue
        finally:
            deadline.cancel()
            deadline.join()
            if process.poll() is None:
                kill_group()
        if timed_out.is_set():
            raise TimeoutError(f"strategy comparison exceeded {budget_s} seconds")
        if code:
            raise subprocess.CalledProcessError(code, command)


def run(out_dir, request, budget_s, on_progress):
    with tempfile.TemporaryDirectory(dir=out_dir, prefix=".zoo-") as directory:
        directory = Path(directory)
        atomic_json(directory / "request.json", {**request, "budget_s": budget_s})
        command = [sys.executable, "-u", str(Path(__file__).resolve()), str(directory)]
        supervise(command, budget_s, directory / "progress.json", on_progress)
        return json.loads((directory / "result.json").read_text())


def worker(directory):
    request = json.loads((directory / "request.json").read_text())

    def expire(signum, frame):
        os.killpg(os.getpgrp(), signal.SIGKILL)

    signal.signal(signal.SIGALRM, expire)
    signal.alarm(request["budget_s"] + 1)

    import torch

    import train
    import zoo

    train.E.CFG.clear()
    train.E.CFG.update(request["config"])
    train.E.AUDIO_DEFAULT = request["audio"]
    state = torch.load(request["weights"], map_location="cpu", weights_only=True)
    learned = zoo.Learned(state, seed=11, audio=request["audio"], greedy=request["greedy"])
    result = zoo.run_zoo(
        request["kit"], rovers=request["rovers"], learned=learned,
        **request["options"],
        on_episode=lambda phase, done, total: atomic_json(directory / "progress.json", {
            "phase": phase, "done": done, "total": total,
        }),
    )
    atomic_json(directory / "result.json", result)


if __name__ == "__main__":
    worker(Path(sys.argv[1]))
