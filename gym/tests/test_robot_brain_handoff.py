"""The robot-brain handoff copies a pack and refuses an engine. No sidecar."""
import json
import os
import shutil
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
import robot_brain_handoff


class HandoffTests(unittest.TestCase):
    def test_handoff_has_no_engine_and_names_robot_brain(self):
        root = tempfile.mkdtemp(prefix="fsp-handoff-")
        pack = os.path.join(root, "pack")
        out = os.path.join(root, "out")
        os.makedirs(os.path.join(pack, "golden"))
        with open(os.path.join(pack, "manifest.json"), "w") as fh:
            json.dump({"policy_kind": "rule", "signature": "unsigned"}, fh)
        with open(os.path.join(pack, "golden", "parity.json"), "w") as fh:
            json.dump({"cases": []}, fh)
        try:
            result = robot_brain_handoff.prepare(pack, out)
            self.assertFalse(result["sidecar"])
            self.assertFalse(result["engine_built_here"])
            with open(os.path.join(out, "HANDOFF.txt")) as fh:
                letter = fh.read()
            self.assertIn("robot-brain", letter)
            self.assertIn("does not install a sidecar", letter)
            self.assertNotIn("fsp-shadow", letter)
            with open(os.path.join(out, "device.json")) as fh:
                device = json.load(fh)
            self.assertEqual(device["jetpack"], "7.2")
            self.assertEqual(device["ros_version"], "jazzy")
            self.assertFalse(device["sidecar"])
            self.assertTrue(os.path.exists(os.path.join(out, "golden", "parity.json")))
        finally:
            shutil.rmtree(root)

    def test_an_engine_in_the_pack_is_refused(self):
        root = tempfile.mkdtemp(prefix="fsp-handoff-")
        pack = os.path.join(root, "pack")
        os.makedirs(pack)
        with open(os.path.join(pack, "model.plan"), "w") as fh:
            fh.write("engine")
        try:
            with self.assertRaises(SystemExit):
                robot_brain_handoff.prepare(pack, os.path.join(root, "out"))
        finally:
            shutil.rmtree(root)


if __name__ == "__main__":
    unittest.main()
