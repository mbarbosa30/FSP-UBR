"""Exercise only the launcher's patrol block, with fake training and real seed selection."""
import json
import os
from pathlib import Path
import runpy
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch


GYM = Path(__file__).resolve().parents[1]
PATROL = GYM.parent / "fsp_patrol"
SCRIPT = (GYM / "fsp_full.sh").read_text()
BLOCK = SCRIPT[SCRIPT.index("# ---- 3. patrol policy:"):SCRIPT.index("# Loop and ground-station rule")]
PREFIX = r"""
set -uo pipefail
AEV=()
say() { echo "$*"; }
P() { echo "$*"; }
done_() { return 1; }
ensure_cwd() { return 0; }
python3() { :; }  # no parent detector run
timeout() { [ "$3" = 7 ] || return 99; return 124; }
"""
TRAINER = """
import hashlib, json, os, sys
from pathlib import Path
seed = int(sys.argv[sys.argv.index("--seed") + 1])
out = Path(sys.argv[sys.argv.index("--out") + 1])
with (out.parent / "calls").open("a") as calls:
    print(seed, file=calls)
policy = f"weights-{seed}".encode()
(out / "policy.pt").write_bytes(policy)
if not os.getenv("OMIT_EVAL"):
    ev = {"train_seed": seed, "learned": {"detect_rate": seed / 10},
          "data_card": {"evaluated_weights": {"sha256": hashlib.sha256(policy).hexdigest()}}}
    (out / "eval.json").write_text(json.dumps(ev))
if str(seed) == os.getenv("FAIL_SEED"):
    sys.exit(37)  # even a failed run can leave a pair of output files
"""


class PatrolSeedIntegrity(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        src = self.root / "fsp_patrol"
        src.mkdir()
        for module in ("seeds.py", "patrol_gates.py"):
            shutil.copyfile(PATROL / module, src / module)
        (src / "train.py").write_text(TRAINER)
        self.out = self.root / "patrol"
        self.out.mkdir()
        self.summary = self.root / "seeds" / "seeds.json"
        self.env = dict(PATH="/usr/bin:/bin", HOME=temp.name, PYTHONNOUSERSITE="1",
                        PYTHONDONTWRITEBYTECODE="1", PY=sys.executable, SRC=temp.name,
                        DET=str(self.root / "det"), FULL_DIR=temp.name, PATROL_TIMEOUT_S="0")

    def block(self, **env):
        result = subprocess.run(["bash", "-c", PREFIX + BLOCK + '\necho "status=$PATROL_FAIL"'],
                                env={**self.env, **env}, cwd=self.root, text=True,
                                capture_output=True, timeout=90)
        self.assertEqual(result.returncode, 0, result.stderr)
        return result.stdout

    def collect(self, expected=None):
        with patch.object(sys, "path", [str(PATROL), *sys.path]), patch.dict(sys.modules):
            collect = runpy.run_path(str(PATROL / "seeds.py"))["collect"]
        return collect(self.out, expected_seeds=expected)

    def test_failed_child_stops_loop_and_retry_reuses_only_successes(self):
        log = self.block(TRAIN_SEEDS="7,2,4", FAIL_SEED="2")
        self.assertIn("patrol failed --note Patrol trainer exited 37", log)
        self.assertIn("status=37", log)
        self.assertNotIn("patrol done", log)
        self.assertEqual((self.out / "calls").read_text().splitlines(), ["7", "2"])
        self.assertFalse((self.out / "seeds.log").exists())
        self.assertFalse((self.out / "policy.pt").exists())
        self.assertFalse(self.summary.exists())

        log = self.block(TRAIN_SEEDS="7,2,4")
        self.assertIn("patrol done", log)
        self.assertEqual((self.out / "calls").read_text().splitlines(), ["7", "2", "2", "4"])
        summary = json.loads(self.summary.read_text())
        self.assertEqual({s["seed"] for s in summary["seeds"]}, {7, 2, 4})
        self.assertEqual(summary["median_seed"], 4)
        self.assertEqual((self.out / "policy.pt").read_bytes(), b"weights-4")
        self.assertEqual(json.loads((self.out / "eval.json").read_text())["train_seed"], 4)

    def test_timeout_preserves_124_and_does_not_select(self):
        log = self.block(PATROL_TIMEOUT_S="7")
        self.assertIn("status=124", log)
        self.assertIn("patrol failed --note Patrol trainer hit 7s wall-clock timeout", log)
        self.assertFalse((self.out / "seed-1").exists())
        self.assertFalse((self.out / "seeds.log").exists())
        self.assertFalse(self.summary.exists())

    def test_success_without_fresh_evaluation_is_not_completion(self):
        directory = self.out / "seed-0"
        directory.mkdir()
        old = directory / "eval.json"
        old.write_text('{"train_seed":0,"learned":{"detect_rate":0.1}}')
        os.utime(old, (1, 1))
        log = self.block(OMIT_EVAL="1")
        self.assertIn("patrol failed", log)
        self.assertFalse((self.out / "seeds.log").exists())
        self.assertFalse(self.summary.exists())

    def test_shell_rejects_stale_extra_seed_and_duplicates(self):
        self.assertIn("patrol done", self.block(TRAIN_SEEDS="0,1"))
        for seeds in ("0", "0,1,1"):
            with self.subTest(seeds=seeds):
                self.summary.unlink(missing_ok=True)
                log = self.block(TRAIN_SEEDS=seeds)
                self.assertIn("patrol failed", log)
                self.assertNotIn("patrol done", log)
                self.assertFalse(self.summary.exists())

    def test_strict_selection_never_uses_root_fallback_but_legacy_callers_can(self):
        (self.out / "policy.pt").write_bytes(b"old")
        (self.out / "eval.json").write_text('{"train_seed":3,"learned":{"detect_rate":0.3}}')
        with self.assertRaisesRegex(SystemExit, "missing"):
            self.collect([3])
        self.assertFalse(self.summary.exists())
        rows, median = self.collect()
        self.assertEqual(rows, [median])
        self.assertEqual(median["seed"], 3)

    def test_strict_rejects_aliased_and_unfinished_seed_but_legacy_discovers(self):
        seed = self.out / "seed-1"
        seed.mkdir()
        (seed / "policy.pt").write_bytes(b"one")
        (seed / "eval.json").write_text('{"train_seed":1,"learned":{"detect_rate":0.2}}')
        alias = self.out / "seed-01"
        alias.mkdir()
        with self.assertRaisesRegex(SystemExit, "unexpected"):
            self.collect([1])
        alias.rmdir()
        (seed / ".training").touch()
        with self.assertRaisesRegex(SystemExit, "unfinished"):
            self.collect([1])
        self.assertFalse((self.out / "policy.pt").exists())
        (seed / ".training").unlink()
        (seed / "eval.json").write_text('{"learned":{"detect_rate":0.2}}')
        with self.assertRaisesRegex(SystemExit, "train_seed"):
            self.collect([1])
        self.assertEqual(self.collect()[1]["seed"], 1)

    def test_invalid_set_or_seed_never_overwrites_previous_median(self):
        self.assertIn("patrol done", self.block())
        self.summary.unlink()
        (self.out / "policy.pt").write_bytes(b"previous")
        (self.out / "eval.json").write_text("{}")
        directory = self.out / "seed-2"
        policy, evaluation = directory / "policy.pt", directory / "eval.json"
        original = evaluation.read_text()
        for expected in ("", "0,1,2,3", "0,1,02", "0,1,2,", [0, 1, 1, 2]):
            with self.subTest(expected=expected), self.assertRaises(SystemExit):
                self.collect(expected)
        evaluation.write_text("{")
        with self.assertRaisesRegex(SystemExit, "invalid"):
            self.collect([0, 1, 2])
        for bad in ({"train_seed": 1}, {"learned": {}}, {"learned": {"detect_rate": None}},
                    {"learned": {"detect_rate": float("nan")}}):
            with self.subTest(bad=bad):
                evaluation.write_text(json.dumps({**json.loads(original), **bad}))
                with self.assertRaises(SystemExit):
                    self.collect([0, 1, 2])
        evaluation.write_text(original)
        for artifact in (policy, evaluation):
            with self.subTest(artifact=artifact.name):
                valid = artifact.read_bytes()
                artifact.write_bytes(b"")
                with self.assertRaises(SystemExit):
                    self.collect([0, 1, 2])
                artifact.unlink()
                with self.assertRaises(SystemExit):
                    self.collect([0, 1, 2])
                artifact.write_bytes(valid)
        policy.write_bytes(b"wrong checkpoint")
        with self.assertRaisesRegex(SystemExit, "policy.pt does not match"):
            self.collect([0, 1, 2])
        self.assertEqual((self.out / "policy.pt").read_bytes(), b"previous")
        self.assertEqual((self.out / "eval.json").read_text(), "{}")
        self.assertFalse(self.summary.exists())


if __name__ == "__main__":
    unittest.main()
