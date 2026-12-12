"""Small deterministic industrial SIM fixtures, never the acceptance panel."""
from importlib.util import find_spec
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import shift_eval as ev
import shift_world as world
import shift_learner as learner
import train_shift as train


class ShiftTests(unittest.TestCase):
    def setUp(self):
        env = patch.dict(os.environ, FSP_SITEBRAIN="1")
        env.start()
        self.addCleanup(env.stop)
        ev.configure()

    def test_reproducible_radio_arms_and_variable_onset(self):
        names = ("drone_watch", "comms_stress", "subghz")
        cases = [world.build(2402, f, 10) for f in names]
        self.assertEqual(len({e.world_sha for e in cases}), 1)
        self.assertEqual(len({e.radio for e in cases}), 3)
        plans = [world.plan(s, names[0], 60)[0] for s in ev.DEV]
        self.assertEqual(sum(p["night"] for p in plans), 50)
        self.assertEqual({p["terrain"] for p in plans}, {0,1,2})
        self.assertGreater(len({int(p["cases"][0]["t0"]) for p in plans}), 80)
        self.assertEqual(world.plan(2402, "two_at_once", 60)[0]["cases"][0]["t0"], plans[2]["cases"][0]["t0"])

    def test_clock_is_not_a_false_detection(self):
        e = world.build(2400, "noise_only", 10)
        rt = e.site_runtime
        seen = []
        e.response_policy = lambda f: seen.append(f) or "listen"
        rt.flush(15.)
        self.assertTrue(seen[-1][25])
        self.assertFalse(seen[-1][13])
        self.assertEqual(len(seen[-1]), len(world.SHIFT_FEATURES))
        self.assertEqual(rt.sensor_times, [])
        self.assertEqual(e.stats["scored_eyes"], [])

    def test_mistaken_visual_is_an_actual_page_and_has_no_case(self):
        e = world.build(2401, "noise_only", 10)
        rt = e.site_runtime
        features = []
        e.response_policy = lambda f: features.append(f) or "alert"
        with patch.object(rt, "send", return_value={"arrive_s": 1.}):
            rt.false_visual(0)
        rt.flush(.99)
        self.assertFalse(features)
        rt.flush(11.)
        self.assertEqual(len(features), 1)
        self.assertEqual(features[0][13], 1.)
        self.assertLess(rt.rewards[0], 0)
        self.assertEqual(rt.false_pages, 1)
        self.assertFalse(e.stats["pages"])
        self.assertLess(rt.page_credit(48.,58.), rt.page_credit(3.,13.))

    def test_expiry_and_byte_accounting(self):
        e = world.build(2403, "noise_only", 10)
        rt = e.site_runtime
        e.c["link_bytes_per_min"] = dict.fromkeys(world.LINK_BUDGET, 0)
        e.response_policy = lambda f: "listen"
        rt.false_visual(0)
        rt.flush(46.)
        self.assertGreaterEqual(rt.counts["expired_evidence"], 1)
        self.assertGreater(e.stats.get("budget_drops", 0), 0)
        self.assertEqual(rt.counts["visual_receipts"], 0)
        self.assertEqual(e.stats.get("attempt_bytes", 0), 0)

    def test_arrival_not_visible_at_departure(self):
        e = world.build(2401, "fence_walker", 10)
        origin = e.pos[0]
        target = e.candidates(0)[0]
        self.assertNotEqual(origin, target)
        e.step(0, 0)
        e.site_runtime.flush(e.free_at[0]-.001)
        self.assertEqual(e.pos[0], origin)
        e.site_runtime.flush(e.free_at[0])
        self.assertEqual(e.pos[0], target)

    def test_episode_replay_and_complete_jobs(self):
        a = ev.episode(2402, "two_at_once", "scheduler", 10)
        self.assertEqual(a, ev.episode(2402, "two_at_once", "scheduler", 10))
        self.assertEqual(len(a["eyes"]), 2)
        self.assertEqual(a["planned_checks"], 10)
        self.assertLessEqual(a["exposed_checks"], a["planned_checks"])
        self.assertIsNone(ev.episode(2402, "noise_only", "silent", 10, memory=False)["memory"])
        with self.assertRaises(ValueError):
            ev.report([a])

    def test_gate_rejects_single_family_collapse_even_with_high_mean(self):
        rows = []
        for seed in ev.DEV:
            for f in ev.FAMILIES:
                n = 0 if f == "noise_only" else 2 if f == "two_at_once" else 1
                rows.append(dict(seed=seed, family=f, world=str(seed), minutes=60, hours=1.,
                    night=bool(seed%2), eyes=[2.]*n, pages=[10.]*n, eyes_floor=[0.]*n, cost=0., actions={},
                    planned_checks=60, locatable=n, locatable_paged=n, pages_sent=n,
                    **dict.fromkeys(("busy","decisions","agree_hand","false_pages",
                    "wh","km","stale_share","attention_s","stranded","stuck","refusals","attempted_bytes",
                    "budget_drops","receipts","nuisance","ack","backlogged","expired","retries","exposures",
                    "fixed_eyes","exposed_checks","windows_with_decision"), 0)))
        self.assertTrue(ev.report(rows)["qualified"])
        saved = os.environ.get("FSP_SHIFT_VERSION")
        os.environ["FSP_SHIFT_VERSION"] = "21"
        try:
            with patch.object(ev, "WIDE", True):
                self.assertTrue(ev.report(rows)["qualified"])
        finally:
            if saved is None:
                os.environ.pop("FSP_SHIFT_VERSION", None)
            else:
                os.environ["FSP_SHIFT_VERSION"] = saved
        for row in rows:
            if row["family"] == "comms_stress" and row["seed"] != ev.DEV[0]:
                row.update(eyes=[None], pages=[None])
        score = ev.report(rows)
        self.assertGreater(score["review"], .8)
        self.assertFalse(score["qualified"])
        self.assertIn("families", score["failed"])
        rows[0]["world"] = "different"
        with self.assertRaisesRegex(ValueError, "redrew"):
            ev.report(rows)

    def test_returns_and_budget_bounds(self):
        self.assertGreater(ev.upper95(0, 20.), .1)
        self.assertLess(ev.upper95(0, 100.), .1)
        self.assertGreater(ev.upper95(10, 100.), .1)
        self.assertGreater(learner.returns([0,10], [0.,1.])[0], learner.returns([0,100], [0.,1.])[0])
        with self.assertRaises(ValueError):
            learner.returns([5,3], [0.,1.])

    def test_exact_summary_after_json_roundtrip(self):
        rows = [ev.episode(2401, f, "scheduler", 10) for f in ev.FAMILIES]
        for i, row in enumerate(rows):
            row["stale_share"] = np.float64(.1 + i / 10.)
        self.assertEqual(ev.report(rows), ev.report(json.loads(json.dumps(rows))))

    def test_train_schedule_is_balanced_and_never_draws_walker(self):
        from types import SimpleNamespace
        jobs = list(train.jobs(SimpleNamespace(eps=12,minutes=60,fleet=3), 1, 2, {}))
        self.assertEqual({j[4] for j in jobs}, set(ev.PROFILES))
        self.assertNotIn("go2", ev.PROFILES)
        self.assertTrue(all(j[0] not in ev.DEV and j[0] not in range(7100,7200) for j in jobs))
        self.assertTrue(all(sum(j[1] == f for j in jobs) == 2 for f in ev.FAMILIES))

    @unittest.skipUnless(find_spec("torch"), "needs PyTorch")
    def test_joint_step_and_safe_resume(self):
        import torch
        torch.manual_seed(43)
        model = learner.models()
        opt = torch.optim.Adam(model.parameters())
        w = learner.export(model)
        x = np.zeros(len(world.SHIFT_FEATURES), dtype=np.float32)
        np.testing.assert_allclose(learner.infer(w["site"], x),
            model["site"](torch.from_numpy(x)).detach().numpy(), atol=1e-6)
        _, sample = ev._run((1300000,"fence_walker","learned",10,"reference","learned",True,3,w,3))
        metrics = learner.update(model, opt, [sample], .5)
        for key in ("motion","site"):
            self.assertGreater(metrics[key+"_actions"], 0)
            self.assertFalse(np.array_equal(w[key][0], learner.export(model)[key][0]))
        with tempfile.TemporaryDirectory() as root:
            out = Path(root)
            train.save_state(out, dict(recipe="a", step=0, model=model.state_dict(), optimizer=opt.state_dict(),
                                       history=[dict(rate=np.float64(.5))], best=None))
            state = train.load_state(out, "a")
            self.assertEqual(state["history"][0]["rate"], .5)
            opt.load_state_dict(state["optimizer"])
            with self.assertRaises(ValueError):
                train.load_state(out, "b")
            (out/"resume-0.pt").write_bytes(b"changed")
            with self.assertRaisesRegex(ValueError, "bytes changed"):
                train.load_state(out, "a")

    def test_public_export_is_aggregate_only(self):
        arm = dict(sites=100, events=600, eyes30=.4, review=.3, quiet=1., false_per_h=0.,
                   mixed_false_per_h=0., qualified=False, wh_per_h=23., stale_share=.5,
                   attempted_bytes=0, location="private", receipts=[1])
        doc = ev.public_report({"scheduler":arm})
        self.assertFalse(doc["release"])
        self.assertNotIn("private", json.dumps(doc))
        self.assertNotIn("receipts", doc["arms"][0])


if __name__ == "__main__":
    unittest.main()
