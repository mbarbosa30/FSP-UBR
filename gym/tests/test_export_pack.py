"""The v23 brain pack is a rule, unsigned or signed, and it contains no engine."""
import json, os, shutil, sys, tempfile, unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
import export_pack
import rule_core


class PackTests(unittest.TestCase):
    def test_pack_is_the_rule_and_has_no_engine(self):
        out = tempfile.mkdtemp(prefix="fsp-pack-")
        try:
            manifest = export_pack.build(out)
            self.assertEqual(manifest["schema"], "fsp.brainpack/v1")
            self.assertEqual(manifest["policy_kind"], "rule")
            self.assertFalse(manifest["release"])
            self.assertIn(manifest["signature"], ("unsigned", "ed25519"))
            self.assertTrue(os.path.exists(os.path.join(out, "rule.json")))
            self.assertFalse(os.path.exists(os.path.join(out, "policy.onnx")))
            engines = [n for n in os.listdir(out) if n.endswith(".engine")]
            self.assertEqual(engines, [])
            with open(os.path.join(out, "detector.int8.calib", "README.txt")) as fh:
                note = fh.read()
            self.assertIn("1400 to 1999", note)
            self.assertIn("2600 to 2899", note)
            with open(os.path.join(out, "scores.json")) as fh:
                scores = json.load(fh)
            self.assertFalse(scores["release"])
            self.assertFalse(scores["int8"]["enabled"])
            self.assertFalse(scores["onnx_score_gate"]["ran"])
            self.assertEqual(scores["onnx_score_gate"]["status"], "PROPOSED")
            with open(os.path.join(out, "sensors.json")) as fh:
                sensors = json.load(fh)
            self.assertTrue(all(sensors[k]["tag"] == "ASSUMED" for k in ("camera", "mics", "imu", "latency_ms")))
            listed = manifest["files"]
            for rel, digest in listed.items():
                h = export_pack.sha256_file(os.path.join(out, rel))
                self.assertEqual(h, digest, rel)
        finally:
            shutil.rmtree(out)

    def test_golden_matches_the_rule(self):
        graph, rows = rule_core.golden()
        self.assertGreaterEqual(len(rows), 6)
        for row in rows:
            again = rule_core.decide(graph, row["state"])
            self.assertEqual(again, row["decision"])
            self.assertIn(row["decision"]["why"], ("charging", "going to charge", "stalest fence", "checking an alert", "key spot", "watching"))


if __name__ == "__main__":
    unittest.main()
