"""The patrol bench loads a checkpoint and steps the deployed sampler. No torch required for the fixture."""
import hashlib
import os
import sys
import tempfile
import types
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import experiment as EX


class T(unittest.TestCase):
    def test_ubr_rover_uses_the_profile_speed_cap(self):
        from ubr_rover import PLATFORM, FIELD
        cfg = {"surfaces": {}, "sensors": {"camera": {"p": (0.85, 0.45), "range": 30.0}}, "relief": {}}
        out = EX._apply_body(cfg, PLATFORM)
        self.assertEqual(out["v_cap"], 0.5)
        self.assertEqual(out["surfaces"]["asphalt"][0], 0.5)
        self.assertEqual(out["camera_view"]["mode"], "ahead")
        self.assertEqual(FIELD["frames_at_or_above_0_50"], 0.17)
        self.assertEqual(FIELD["motion_events"], 8)
        self.assertEqual(FIELD["stop_only_replay_events"], 0)

    def test_day_interval_outside_085_is_the_assumed_line(self):
        import patrol_gates as PG
        self.assertEqual(PG.day_camera_line(0.85, 0.13, 0.65, 5, 14),
                         "camera p ASSUMED, contradicted by SIM day 5 of 14")
        self.assertIsNone(PG.day_camera_line(0.36, 0.13, 0.65, 5, 14))

    def test_confidential_twin_and_missing_checkpoint_are_refused(self):
        os.environ["FSP_SITE"] = "/data/shared/twins/secret"
        try:
            with self.assertRaises(EX.PatrolError):
                EX.run_request({"run": "v23-seed-0", "site": 100, "checkpoint": __file__})
        finally:
            del os.environ["FSP_SITE"]
        with self.assertRaises(EX.PatrolError):
            EX.resolve_checkpoint("v23-seed-0", root=None, explicit=None)
        with self.assertRaises(EX.PatrolError):
            EX.run_request({"run": "not-a-run", "site": 100, "checkpoint": __file__})

    def test_fixture_checkpoint_steps_because_the_policy_returned_an_action(self):
        calls = {}

        def act(net, greedy=False, seed=None):
            calls["greedy"] = greedy
            calls["eval"] = getattr(net, "training", None)
            def pol(F, env, i):
                calls["actions"] = calls.get("actions", 0) + 1
                return 0
            return pol

        class Net:
            training = True
            def load_state_dict(self, state):
                calls["state"] = state
            def eval(self):
                self.training = False

        class Torch:
            @staticmethod
            def load(path, map_location=None, weights_only=None):
                return {"w": 1}

        sys.modules["torch"] = Torch
        sys.modules["train"] = types.SimpleNamespace(Net=Net, act=act)
        fd, path = tempfile.mkstemp(suffix=".pt")
        os.write(fd, b"fixture-checkpoint")
        os.close(fd)
        try:
            replay = EX.run_request({
                "run": "v23-seed-0", "site": 100, "checkpoint": path, "horizon": 90,
                "fleet": 2, "scenario": "none", "light": "day", "platform": "rover",
            }, policy=None)
        finally:
            os.remove(path)
            sys.modules.pop("torch", None)
            sys.modules.pop("train", None)
        self.assertFalse(calls["greedy"])
        self.assertFalse(calls["eval"])
        self.assertGreater(calls["actions"], 0)
        self.assertEqual(replay["label"], "SIM")
        self.assertEqual(replay["sampler"], "deployed")
        self.assertEqual(replay["checkpoint_sha256"], hashlib.sha256(b"fixture-checkpoint").hexdigest())
        self.assertNotIn("weights", replay)
        learned = replay["learned"]
        moved = sum(len(v) for v in learned["tracks"].values())
        decided = len(learned["decisions"])
        self.assertGreater(moved + decided, 0)
        self.assertTrue(all(d["a"] == 0 for d in learned["decisions"]))
        self.assertIn("known environment leaks", replay["leaks"])


if __name__ == "__main__":
    unittest.main()
