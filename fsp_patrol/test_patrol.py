"""python3 fsp_patrol/test_patrol.py: the patrol simulator is reproducible, connected, and its baselines behave."""
import os, sys, unittest

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import env as E


class T(unittest.TestCase):
    def test_site_is_seeded_and_connected(self):
        a, b = E.Site(7), E.Site(7)
        self.assertTrue((a.nodes == b.nodes).all() and a.edge.keys() == b.edge.keys())
        self.assertTrue(np.isfinite(a.dist_charger).all())          # every node can reach a charger
        self.assertTrue(a.vis_seg.any(0).mean() > 0.9)              # almost all fence is visible from somewhere

    def test_episode_is_reproducible(self):
        r1 = E.run(E.Patrol(E.Site(3), 2, seed=5), E.policy_target)[1]
        r2 = E.run(E.Patrol(E.Site(3), 2, seed=5), E.policy_target)[1]
        self.assertEqual(r1, r2)

    def test_ground_station_beats_random_and_never_strands(self):
        rd = [E.run(E.Patrol(E.Site(s), 2, seed=s), E.policy_random)[1] for s in range(100, 104)]
        gs = [E.run(E.Patrol(E.Site(s), 2, seed=s), E.policy_target)[1] for s in range(100, 104)]
        self.assertLess(np.mean([r["stale_share"] for r in gs]), np.mean([r["stale_share"] for r in rd]))
        self.assertEqual(sum(r["stranded"] for r in gs), 0)

    def test_features_have_fixed_width(self):
        env = E.Patrol(E.Site(1), 2, seed=1); i = env.next_rover()
        self.assertEqual(env.obs(i).shape[1], E.Patrol.NF)


if __name__ == "__main__":
    unittest.main()
