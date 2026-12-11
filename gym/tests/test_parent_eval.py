"""The recall gate reads the init run, not whichever baseline-* sorts last."""
import json
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import deploy_package as D


def _ev(path, recall, sha="abc"):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    json.dump({"test_set_sha256": sha, "operating_points": {"by_class": {"person": {"1": {"recall": recall, "allowed_fp": 0}, "5": {"recall": recall, "allowed_fp": 0}}}}}, open(path, "w"))


class ParentEval(unittest.TestCase):
    def test_ignores_a_leftover_baseline_and_reads_the_init_run(self):
        import tempfile
        root = tempfile.mkdtemp()
        parent = os.path.join(root, "parent-run")
        run = os.path.join(root, "candidate")
        os.makedirs(parent)
        os.makedirs(run)
        json.dump({"init": parent}, open(os.path.join(run, "config.json"), "w"))
        _ev(os.path.join(run, "eval.json"), 0.50, "pin")
        _ev(os.path.join(run, "baseline-zzzz-other", "eval.json"), 0.10, "pin")
        _ev(os.path.join(parent, "eval.json"), 0.674, "pin")
        ev, path = D.find_parent_eval(run)
        self.assertEqual(ev["operating_points"]["by_class"]["person"]["1"]["recall"], 0.674)
        self.assertTrue(path.endswith(os.path.join("parent-run", "eval.json")))

    def test_prefers_the_rescore_named_for_that_parent(self):
        import tempfile
        root = tempfile.mkdtemp()
        parent = os.path.join(root, "parent-run")
        run = os.path.join(root, "candidate")
        os.makedirs(parent)
        os.makedirs(run)
        json.dump({"init": parent}, open(os.path.join(run, "config.json"), "w"))
        _ev(os.path.join(run, "eval.json"), 0.50, "pin")
        _ev(os.path.join(parent, "eval.json"), 0.40, "pin")
        _ev(os.path.join(run, "baseline-parent-run", "eval.json"), 0.674, "pin")
        ev, path = D.find_parent_eval(run)
        self.assertEqual(ev["operating_points"]["by_class"]["person"]["1"]["recall"], 0.674)
        self.assertIn("baseline-parent-run", path)

    def test_a_baseline_named_for_the_checkpoint_file_counts(self):
        import tempfile
        root = tempfile.mkdtemp()
        parent = os.path.join(root, "parent-run")
        ckpt = os.path.join(parent, "checkpoint_best_total.pth")
        run = os.path.join(root, "candidate")
        os.makedirs(parent)
        os.makedirs(run)
        json.dump({"size": "small"}, open(os.path.join(parent, "config.json"), "w"))
        json.dump({"init": ckpt}, open(os.path.join(run, "config.json"), "w"))
        _ev(os.path.join(run, "eval.json"), 0.50, "pin")
        _ev(os.path.join(run, "baseline-checkpoint_best_total.pth", "eval.json"), 0.674, "pin")
        _ev(os.path.join(parent, "eval.json"), 0.20, "pin")
        ev, path = D.find_parent_eval(run)
        self.assertEqual(ev["operating_points"]["by_class"]["person"]["1"]["recall"], 0.674)
        self.assertIn("baseline-checkpoint_best_total.pth", path)

    def test_a_different_split_is_not_the_parent(self):
        import tempfile
        root = tempfile.mkdtemp()
        parent = os.path.join(root, "parent-run")
        run = os.path.join(root, "candidate")
        os.makedirs(parent)
        os.makedirs(run)
        json.dump({"init": parent}, open(os.path.join(run, "config.json"), "w"))
        _ev(os.path.join(run, "eval.json"), 0.50, "pin")
        _ev(os.path.join(parent, "eval.json"), 0.90, "other-split")
        ev, path = D.find_parent_eval(run)
        self.assertIsNone(ev)
        self.assertIsNone(path)


if __name__ == "__main__":
    unittest.main()
