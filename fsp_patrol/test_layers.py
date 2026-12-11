"""Site menu, robot refusal, and the three links. No torch."""
import math
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import comms
import fusion
import response
import robot_brain as RB


class T(unittest.TestCase):
    def test_a_cue_fits_every_link_and_a_clip_fits_only_lte(self):
        msg = comms.cue("drone", 40, 0.9, 1.0)
        self.assertTrue(all(comms.fits(msg, link) for link in ("lte", "mesh", "acoustic")))
        self.assertTrue(comms.fits(comms.clip_request(), "lte"))
        self.assertFalse(comms.fits(comms.clip_request(), "mesh"))
        self.assertFalse(comms.fits(comms.clip_request(), "acoustic"))

    def test_a_forged_cue_is_dropped_and_a_lost_roll_is_dropped(self):
        msg = comms.cue("drone", 10, 0.5, 0)
        msg["authenticated"] = False
        self.assertIsNone(comms.deliver(msg, "lte", 0.5))
        good = comms.cue("drone", 10, 0.5, 0)
        self.assertIsNone(comms.deliver(good, "mesh", 0.0))
        sent = comms.deliver(good, "acoustic", 0.9)
        self.assertEqual(sent["link"], "acoustic")
        self.assertEqual(comms.choose_link("down", peer_m=100), None)
        self.assertEqual(comms.choose_link("down", peer_m=10), "acoustic")

    def test_the_fastest_radio_that_fits_and_reaches(self):
        msg = comms.cue("drone", 40, 0.9, 1.0)
        self.assertEqual(comms.pick(msg, mode="lte", peer_m=80), "lte")
        self.assertEqual(comms.pick(msg, mode="subghz", peer_m=80), "uhf")
        self.assertEqual(comms.pick(msg, mode="subghz", peer_m=500), "lora")
        self.assertEqual(comms.pick(msg, mode="down", peer_m=12, los=True), "ir")
        self.assertEqual(comms.pick(msg, mode="down", peer_m=25), "acoustic")
        self.assertIsNone(comms.pick(msg, mode="down", peer_m=100))
        timed = comms.stamp("drone", 40, 0.9, 1.0, 1.2)
        self.assertFalse(comms.fits(timed, "acoustic"))
        self.assertTrue(comms.fits(timed, "uhf"))
        self.assertEqual(comms.pick(timed, mode="down", peer_m=25), None)
        self.assertEqual(comms.pick(timed, mode="down", peer_m=12, los=True), "ir")
        clip = comms.clip_request()
        self.assertEqual(comms.pick(clip, mode="lte", peer_m=80), "lte")
        self.assertIsNone(comms.pick(clip, mode="subghz", peer_m=80))
        self.assertEqual(comms.pick(clip, mode="down", peer_m=10, los=True, fitted=comms.MAST), "mmwave")
        self.assertEqual(comms.pick(clip, mode="down", docked=True), "dock")
        self.assertFalse(comms.fits(comms.team_voice(), "acoustic"))
        self.assertTrue(comms.fits(comms.team_voice(), "mesh"))
        self.assertEqual(comms.pick(msg, mode="mesh", peer_m=None, sky=True, fitted=comms.MAST), "sat")

    def test_a_cut_off_robot_listens_or_holds_and_never_engages(self):
        self.assertEqual(RB.cut_off(False), "listen")
        self.assertEqual(RB.cut_off(True), "hold")
        self.assertTrue(RB.refuse("engage", 1.0))
        self.assertTrue(RB.refuse("intercept", 1.0))
        self.assertTrue(RB.refuse("dispatch", 0.05))
        self.assertFalse(RB.refuse("dispatch", 0.8))
        self.assertNotIn(response.choose(False, False, True, False, 2, 0.9), ("engage", "intercept"))
        self.assertEqual(response.choose(False, False, True, False, 1, 0.05), "listen")
        self.assertEqual(response.choose(True, True, True, False, 1, 0.9), "slew")
        self.assertEqual(RB.roster([1, 2], 3, [4], 10), [1, 2, 4])
        posts = [{"kind": "camera", "node": 0}, {"kind": "camera", "node": 1, "slewed": 1.0}]
        hit = response.camera_for(posts, (0.0, 0.0), {0: (10.0, 0.0), 1: (1.0, 0.0)}, 30.0)
        self.assertEqual(hit["node"], 0)
        self.assertIsNone(response.camera_for(posts, (100.0, 0.0), {0: (10.0, 0.0), 1: (1.0, 0.0)}, 30.0))

    def test_three_clocks_recover_a_source(self):
        source = (12.0, 18.0)
        receivers = [(0.0, 0.0), (40.0, 0.0), (0.0, 40.0)]
        times = [math.hypot(source[0] - p[0], source[1] - p[1]) / 343.0 for p in receivers]
        fix = fusion.tdoa_fix(receivers, times)
        self.assertLess(math.hypot(fix[0] - source[0], fix[1] - source[1]), 3.0)


if __name__ == "__main__":
    unittest.main()
