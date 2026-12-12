"""Offline checks of preflight, stage boundaries and deterministic SIM copies."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import wide
import wide_data
import wide_perception


class Wide(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.a = SimpleNamespace(profile="smoke", out=self.root/"study", workers=2,
                                 data=None, initial=None, resume=False)

    def test_smoke_does_not_touch_field_or_publishing(self):
        jobs = wide.stages(self.a)
        self.assertEqual(len({s.name for s in jobs}), len(jobs))
        self.assertEqual(sum(s.name.startswith("matrix-") for s in jobs), 9)
        with patch.dict(os.environ, HJ_URL="unset", FSP_SITE="unused", FSP_FIELD_SIM="unused",
                        HJ_RUNNER_TOKEN="unused", FSP_PIPELINE="unused"):
            for s in jobs:
                env = wide.environment(self.a.out, s, 2)
                self.assertFalse(set(env) & {"HJ_URL","FSP_SITE","FSP_FIELD_SIM","HJ_RUNNER_TOKEN","FSP_PIPELINE"})
                self.assertEqual(env["CUDA_VISIBLE_DEVICES"], "")
                self.assertEqual(env["FSP_SHIFT_VERSION"], "21")
                self.assertNotIn("--publish", s.argv)
                self.assertNotIn("fsp_full.sh", " ".join(s.argv))

    def test_preflight_missing_input_writes_nothing(self):
        self.a.profile = "wide"
        jobs, _, report = wide.preflight(self.a)
        self.assertFalse(report["ready"])
        self.assertFalse(jobs)
        self.assertFalse(self.a.out.exists())

    def test_wide_recipe_stages_have_explicit_dependencies(self):
        self.a.profile = "wide"
        self.a.data = self.root/"data"
        self.a.initial = self.root/"verified.pth"
        self.a.initial.write_bytes(b"fixture")
        jobs = wide.stages(self.a)
        names = [s.name for s in jobs]
        self.assertGreaterEqual(len(wide.SEEDS), 3)
        self.assertEqual(len(names),47)
        self.assertEqual(len(set(names)),47)
        self.assertLess(names.index("dataset"), names.index("reward-sanity"))
        self.assertLess(names.index("reward-sanity"), names.index("ear-layout"))
        self.assertLess(names.index("ear-layout"), names.index("controls"))
        self.assertLess(names.index("controls"), names.index("vision"))
        self.assertLess(names.index("audio"), names.index("patrol-0"))
        self.assertLess(names.index("paired-replay"), names.index("site-and-motion"))
        self.assertLess(names.index("site-and-motion"), names.index("patrol-0"))
        self.assertLess(names.index("verify-shift"), names.index("patrol-0"))
        self.assertLess(names.index("ear-layout"), names.index("patrol-0"))
        self.assertIn("--detector-eval", jobs[names.index("patrol-0")].argv)
        self.assertIn("--audio-eval", jobs[names.index("patrol-0")].argv)
        self.assertLess(names.index("parity"),names.index("paired-replay"))
        self.assertLess(names.index("audio"),names.index("paired-replay"))
        self.assertLess(names.index("patrol-2"),names.index("patrol-compare"))
        self.assertEqual(sum(n.startswith("matrix-") for n in names),27)
        self.assertTrue(all("go2" not in s.argv and "--publish" not in s.argv for s in jobs))
        self.assertTrue(all(Path(s.argv[0]).name.startswith("python") for s in jobs))
        self.assertIn("--no-post", jobs[names.index("audio")].argv)
        self.assertIn("--no-publish", jobs[names.index("vision-eval")].argv)

    def test_parity_rejects_partial_test_and_mismatched_corpus(self):
        p = self.root/"vision"/"export"
        p.mkdir(parents=True)
        (self.root/"vision/eval.json").write_text('{"images":7}')
        (self.root/"audit.json").write_text('{"test_set_sha256":"frozen"}')
        report = dict(verdict="PASS", complete=True, full_test_set=True, onnx_cpu_fallback=False,
                      input=512, limit=0, backends={"onnx":{"verdict":"pass"}},
                      images_compared=7, test_images_total=7, test_set_sha256="frozen")
        for change in ({"images_compared":6}, {"limit":7}, {"test_set_sha256":"other"},
                       {"onnx_cpu_fallback":True}, {"full_test_set":False}):
            (p/"parity.json").write_text(json.dumps(dict(report,**change)))
            with self.assertRaises(ValueError):
                wide_perception.check("parity",self.root,None)
        (p/"parity.json").write_text(json.dumps(report))
        wide_perception.check("parity",self.root,None)

    def test_failure_propagates_and_stops_dependents(self):
        stages = [wide.Stage("first", [sys.executable,"-c","raise SystemExit(37)"], ["not-there"]),
                  wide.Stage("second", [], [])]
        with self.assertRaises(subprocess.CalledProcessError) as exc:
            wide.run(self.a, stages, {"recipe":"fixture"})
        self.assertEqual(exc.exception.returncode, 37)
        progress = json.loads((self.a.out/"progress.json").read_text())
        self.assertEqual((progress["stage"],progress["status"],progress["completed"]), ("first","failed",[]))
        self.assertFalse((self.a.out/"summary.json").exists())

    def test_empty_artifact_is_not_completion(self):
        s = wide.Stage("first", [sys.executable, "-c", "pass"], ["missing.json"])
        with self.assertRaisesRegex(ValueError, "missing or invalid"):
            wide.run(self.a, [s], {})
        self.assertFalse((self.a.out/"receipts/first.json").exists())

    def test_changed_receipt_rejected_on_resume(self):
        path = self.a.out/"shift"/"results.json"
        def child(stage, args, attempt, heartbeat):
            path.parent.mkdir()
            path.write_text('{"qualified_seeds":0}')
            return 0
        stage = wide.Stage("fixture", [], ["shift/results.json"])
        with patch.object(wide, "run_child", side_effect=child) as launcher:
            wide.run(self.a,[stage],{})
            self.a.resume = True
            wide.run(self.a,[stage],{})
            self.assertEqual(launcher.call_count, 1)
            path.write_text('{"qualified_seeds":1}')
            with self.assertRaisesRegex(ValueError,"changed stage"):
                wide.run(self.a,[stage],{})

    def test_private_or_non_sim_card_never_enters_copy(self):
        for flags in ({"source":"FIELD"}, {"source":"synthetic", "confidential":True}):
            (self.root/"dataset_card.json").write_text(json.dumps(dict(label="SIM", classes=wide_data.CLASSES, **flags)))
            with self.assertRaises(ValueError):
                wide_data.inventory(self.root)

    def test_no_overwrite_or_in_place_cleaning(self):
        for target in (self.root, self.root/"copy"):
            with self.assertRaises(ValueError):
                wide_data.prepare(self.root,target)
        self.assertEqual(list(self.root.iterdir()),[])

    def test_sim_copy_does_not_move_or_modify_original_frames(self):
        try:
            import numpy as np
            from PIL import Image
        except ImportError:
            self.skipTest("needs NumPy and Pillow")
        data = self.root/"original"
        data.mkdir()
        (data/"dataset_card.json").write_text(json.dumps(
            dict(source="synthetic", label="SIM", classes=wide_data.CLASSES)))
        for j,split in enumerate(("train","valid","test")):
            d = data/split
            d.mkdir()
            images, manifest, annotations = [], [], []
            for i in range(3):
                # The first image in train and test is identical.
                noise_seed = 0 if split=="test" and i==0 else j*10+i
                fn = f"{i}.png"
                Image.fromarray(np.random.default_rng(noise_seed).integers(0,256,(96,96,3),dtype=np.uint8)).save(d/fn)
                images.append(dict(id=i, file_name=fn, width=96, height=96))
                annotations.append(dict(id=i,image_id=i,category_id=0,bbox=[1,1,10,10]))
                manifest.append(dict(file=fn,sha256=wide.file_hash(d/fn),conditions=dict(site="sim",seed=j*10+i)))
            categories = [dict(id=i,name=c) for i,c in enumerate(wide_data.CLASSES)]
            (d/"_annotations.coco.json").write_text(json.dumps(dict(
                images=images,annotations=annotations,categories=categories)))
            (d/"_manifest.jsonl").write_text("".join(json.dumps(m)+"\n" for m in manifest))
        clean = self.root/"clean"
        before = wide_data.tree_hash(data,wide_data.inventory(data))
        receipt = wide_data.prepare(data,clean)
        self.assertEqual(receipt["removed"], {"train":1})
        self.assertEqual(before,wide_data.tree_hash(data,wide_data.inventory(data)))
        self.assertEqual((data/"test/0.png").read_bytes(),(clean/"test/0.png").read_bytes())
        self.assertFalse((clean/"train/0.png").exists())


if __name__ == "__main__":
    unittest.main()
