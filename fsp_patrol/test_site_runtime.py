"""Adversarial *measurement* controls. All worlds here are public SIM fixtures."""
from importlib.util import find_spec
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))

import env as E
import scenarios as SC
from site_eval import episode, panel, replay_pair
from site_runtime import in_view


class SiteTests(unittest.TestCase):
    def setUp(self):
        switches = patch.dict(os.environ, FSP_SITEBRAIN="1", RESIDUAL="0")
        switches.start()
        self.addCleanup(switches.stop)
        self.e = SC.build("drone_watch", 400, 3, ["camera", "radar", "lidar", "mics"],
                          audio={"listen": True})
        self.rt = self.e.site_runtime

    def test_bad_estimate_and_opposite_view(self):
        self.assertIsNone(self.rt.camera((1e6, 1e6)))
        self.assertIsNone(self.rt.camera((float("nan"), 0)))
        self.assertFalse(in_view((0, 0), (1, 0), (-1, 0), 90))
        self.assertTrue(in_view((0, 0), (1, 0), (1, 0), 90))
        for family in ("drone_watch", "fence_walker"):
            row, _ = episode(400, family, "invalid_fix")
            self.assertEqual(row["fixed_eyes"], 0)

    def test_clock_is_independent_of_hearing(self):
        self.assertEqual(self.e._since_sound({"t0": 1, "cue": {"t": 50}}, 55), 54)
        self.assertEqual(self.e._since_sound({"t0": 1}, 55), 54)
        with self.assertRaises(ValueError):
            self.e._since_sound({"t0": 55}, 54)

    def test_no_prearrival_decisions_or_true_class(self):
        features = []
        self.e.response_policy = lambda f: features.append(f) or "listen"
        with patch.object(self.rt, "send", return_value={"link": "lte", "arrive_s": 1.}):
            self.rt.hear(0, 15., .4, 12.)
        self.rt.flush(.99)
        self.assertEqual(features, [])
        self.rt.flush(1.)
        self.assertEqual(len(features), 1)
        self.assertEqual(features[0][1], 0)
        self.assertEqual(self.rt.samples[0.][0]["cue"]["class"], "unknown")

    def test_dropped_packet_produces_no_observation(self):
        with patch.object(self.rt, "send", return_value=None):
            self.rt.hear(0, 15., .4, 12.)
        self.rt.flush(10.)
        self.assertEqual(self.rt.rewards, [])
        self.assertEqual(self.e.stats["stored_cues"], 1)

    def test_busy_operator_queues_two_evidence_backed_pages(self):
        e, rt = self.e, self.rt
        e.response_policy = lambda f: "alert"
        for i in range(2):
            e._spawn_intruder({"t0": 0., "seg": i, "profile": "person"})
            rt.observed(e.intr[-1])
        rt.flush(9.)
        self.assertEqual(e.stats["team_alerts"], 0)
        rt.flush(10.)
        self.assertEqual(e.stats["pages"], [10., None])
        rt.flush(40.)
        self.assertEqual(e.stats["pages"], [10., 40.])
        self.assertEqual(e.stats["alerts_busy"], 1)
        self.assertEqual(rt.false_pages, 0)
        self.assertEqual(sum(x["ev"] == "ack" for x in rt.ledger), 1)

    def test_no_credit_for_a_page_before_evidence(self):
        self.e.response_policy = lambda f: "alert"
        self.rt.decide(0, .4, 1, None, 0.)
        self.rt.flush(11.)
        self.assertEqual(self.rt.false_pages, 1)
        self.assertLess(self.rt.rewards[0], 0.)

    def test_credit_only_goes_to_the_responsible_look(self):
        self.e._spawn_intruder({"t0": 0., "seg": 0, "profile": "person"})
        self.rt.rewards = [-.05, -.05]
        self.rt.observed(self.e.intr[-1], ticket=1)
        self.assertEqual(self.rt.rewards[0], -.05)
        self.assertGreater(self.rt.rewards[1], 0.)

    def test_selected_robot_must_have_its_own_reserve(self):
        self.e.bat[:] = 0.
        self.assertIsNone(self.rt.select_robot(0))
        self.e.bat[1] = self.e.c["battery_wh"]
        self.assertEqual(self.rt.select_robot(0), 1)
        self.e.orders[1] = 0
        self.assertIsNone(self.rt.select_robot(0))

    def test_controls_fail_and_no_panel_shrinks(self):
        for name in ("always_page", "silent"):
            result, rows = panel(name, [400])
            self.assertFalse(result["qualified"])
            self.assertEqual(result["events"], 6)
            self.assertEqual(len(rows), 6)
        with patch.object(SC, "_second_seg", return_value=None):
            row, _ = episode(400, "two_at_once", "silent")
            self.assertEqual(len(row["eyes"]), 2)

    def test_replay_has_no_locations_and_is_repeatable(self):
        pair = replay_pair(400)
        self.assertEqual(pair, replay_pair(400))
        for arm in pair["arms"]:
            for event in arm["events"]:
                self.assertLessEqual(set(event), {"t", "ev", "case", "action", "link", "cost"})

    @unittest.skipUnless(find_spec("torch"), "checkpoint tests need PyTorch")
    def test_no_qualification_never_reads_a_checkpoint_or_runs_a_test(self):
        import train_site as train
        with tempfile.TemporaryDirectory() as root:
            p = Path(root)
            (p/"policy.pt").write_bytes(b"stale")
            result = {"seed": 0, "best": None, "test": None}
            with patch.object(train, "panel", side_effect=AssertionError("touched final split")):
                self.assertEqual(train.final_tests([result], p, "cpu", None, 1), {})
            self.assertIsNone(result["test"])
            with self.assertRaises(FileExistsError):
                train.run_seed(None, None, "cpu", 0, 1, 1, p, None, 0, 1)

    @unittest.skipUnless(find_spec("torch"), "checkpoint tests need PyTorch")
    def test_frozen_selection_and_verdict_with_fabricated_metrics_only(self):
        import train_site as train
        import torch
        val = dict(qualified=True, sites=100, eyes30=.75, review=.55, both=.25, cost_per_h=1.)
        self.assertIsNone(train.checkpoint_rank(dict(val, sites=99)))
        skipped = dict(seed=1, best=None, status="no-qualified-checkpoint", test=None)
        self.assertEqual(train.verdict([skipped]), "no-qualified-checkpoint")
        with tempfile.TemporaryDirectory() as root:
            out = Path(root)
            ckpt = out/"seed-0"/"policy.pt"
            ckpt.parent.mkdir()
            torch.save(dict(seed=0, iter=40, benchmark=train.BENCHMARK, features=train.FEATURES,
                            actions=train.ACTIONS, validation=val, state=train.Head().state_dict()), ckpt)
            item = dict(seed=0, best=dict(iteration=40, sha256=train.digest(ckpt), validation=val))
            with patch.object(train, "panel", return_value=({}, [])) as refs, \
                    patch.object(train, "evaluate", return_value=(val, [])), \
                    patch.object(train.site_metrics, "paired", return_value={"eyes30": {"ci95": [0., .2]}}):
                train.final_tests([item, skipped], out, "cpu", None, 1)
                self.assertEqual(refs.call_count, len(train.BASELINES))
                self.assertFalse(item["clear_eyes30_gain_vs_hand"])
                self.assertEqual(train.verdict([item]), "evaluated")
                self.assertEqual(train.verdict([item, skipped]), "partial-qualification")
                self.assertEqual(train.verdict([dict(item, status="test-gate-failed")]), "test-gate-failed")
                refs.reset_mock()
                ckpt.write_bytes(b"changed")
                with self.assertRaisesRegex(ValueError, "checkpoint changed"):
                    train.final_tests([item], out, "cpu", None, 1)
                refs.assert_not_called()


if __name__ == "__main__":
    unittest.main()
