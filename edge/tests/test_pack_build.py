"""The device build exits while Jetson model, JetPack, or ROS version is empty."""
import json, os, sys, tempfile, unittest
from pathlib import Path

EDGE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(EDGE))
import pack_build


def _pack(root):
    with open(os.path.join(root, "manifest.json"), "w") as f:
        json.dump({"policy_kind": "rule"}, f)
    return root


class PackBuildTests(unittest.TestCase):
    def test_empty_slots_do_not_build(self):
        root = tempfile.mkdtemp(prefix="fsp-device-")
        code, message = pack_build.build(_pack(root), {})
        self.assertEqual(code, 2)
        self.assertIn("jetson_model", message)
        self.assertIn("jetpack", message)
        self.assertIn("ros_version", message)
        self.assertFalse(any(name.endswith(".engine") for name in os.listdir(root)))

    def test_one_empty_slot_still_exits(self):
        root = tempfile.mkdtemp(prefix="fsp-device-")
        code, message = pack_build.build(_pack(root), {"jetson_model": "unspecified", "jetpack": "7", "ros_version": ""})
        self.assertEqual(code, 2)
        self.assertIn("ros_version", message)

    def test_filled_rule_pack_writes_no_engine(self):
        root = tempfile.mkdtemp(prefix="fsp-device-")
        code, message = pack_build.build(_pack(root), {"jetson_model": "orin", "jetpack": "6.2", "ros_version": "jazzy"})
        self.assertEqual(code, 0)
        self.assertIn("No engine was built", message)
        self.assertFalse(any(name.endswith(".engine") for name in os.listdir(root)))
        self.assertFalse(os.path.exists(os.path.join(root, "engines")))


if __name__ == "__main__":
    unittest.main()
