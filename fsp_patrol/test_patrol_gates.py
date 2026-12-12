"""python3 fsp_patrol/test_patrol_gates.py: the early-stop, ships and mean predicates behind train.py.

Pure functions (fsp_patrol/patrol_gates.py), so they run without torch. The numbers in the v6 case come
from run-97f98328: it stopped at iter 99 of 300 with the clone never beaten by MIN_GAIN on validation.
"""
import os, sys, unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import patrol_gates as PG


class T(unittest.TestCase):
    def test_found_at_budget_scales_once_the_fleet_is_over(self):
        self.assertEqual(PG.found_at_budget(0.5, 1.0), 0.5)
        self.assertEqual(PG.found_at_budget(0.5, 6.0, budget=3.0), 0.25)
        self.assertIsNone(PG.found_at_budget(None, 1.0))

    def test_competence_is_zero_only_when_the_interval_clears_the_loop(self):
        self.assertEqual(PG.competence_hours(0.4, 0.3), 0.0)
        self.assertIsNone(PG.competence_hours(0.2, 0.3))
        self.assertIsNone(PG.competence_hours(None, 0.3))

    def test_take_twin_is_a_stable_share(self):
        hits = [PG.take_twin(s, True, 0.3) for s in range(1000)]
        self.assertGreater(sum(hits), 200)
        self.assertLess(sum(hits), 400)
        self.assertFalse(PG.take_twin(1, False, 0.3))
        self.assertFalse(PG.take_twin(1, True, 0))
        self.assertEqual(PG.take_twin(4, True, 0.3), PG.take_twin(4, True, 0.3))

    def test_median_seed_is_the_middle_rate(self):
        rows = [{"seed": 0, "detect_rate": 0.2}, {"seed": 1, "detect_rate": 0.9}, {"seed": 2, "detect_rate": 0.4}]
        self.assertEqual(PG.median_seed(rows)["seed"], 2)
        self.assertIsNone(PG.median_seed([]))

    def test_stackelberg_draw_mixes_start_and_direction(self):
        draws = [PG.stackelberg_draw(seed, 0, 20) for seed in range(40)]
        self.assertGreater(len({start for start, _direction in draws}), 1)
        self.assertEqual({direction for _start, direction in draws}, {-1, 1})
        self.assertEqual(PG.stackelberg_draw(4, 1, 20), PG.stackelberg_draw(4, 1, 20))

    def test_redteam_gate_uses_the_interval(self):
        overlap = [{"strategy": "crawl", "learned": 0.4, "loop": 0.3, "learned_ci": [0.2, 0.6]}]
        self.assertTrue(PG.redteam_gate(overlap)["pass"])
        loss = [{"strategy": "drone", "learned": 0.1, "loop": 0.25, "learned_ci": [0.02, 0.2]}]
        gate = PG.redteam_gate(overlap + loss)
        self.assertFalse(gate["pass"])
        self.assertEqual(gate["worst"], "drone")
        self.assertEqual(gate["clear_losses"], ["drone"])
        self.assertEqual(gate["losses"], ["drone"])
        self.assertEqual(gate["holds"], ["crawl"])
        win = PG.redteam_gate([{"strategy": "rush", "learned": 0.8, "loop": 0.3, "learned_ci": [0.5, 0.9]}])
        self.assertEqual(win["wins"], ["rush"])
        self.assertTrue(win["pass"])
        self.assertFalse(PG.redteam_gate([{"strategy": "crawl", "learned": 0.4, "loop": 0.3}])["pass"])

    def test_mean_or_none(self):
        self.assertIsNone(PG.mean_or_none([]))
        self.assertIsNone(PG.mean_or_none([None, None]))
        self.assertEqual(PG.mean_or_none([1, 2]), 1.5)
        self.assertEqual(PG.mean_or_none([0.1234, 0.1234]), 0.123)

    def test_two_bearings_meet_in_front_of_both_rovers(self):
        hit = PG.cross_bearing((0.0, 0.0), 45.0, (1.0, 0.0), 90.0)
        self.assertAlmostEqual(hit[0], 1.0, places=5)
        self.assertAlmostEqual(hit[1], 1.0, places=5)
        self.assertIsNone(PG.cross_bearing((0.0, 0.0), 0.0, (0.0, 1.0), 0.0))
        self.assertIsNone(PG.cross_bearing((0.0, 0.0), 0.0, (1.0, 0.0), 180.0))

    def test_the_moment_keeps_a_missing_clock_missing(self):
        rep = PG.moment_report([
            {"time_to_detect_s": 4.0, "time_to_alert_s": 4.0, "time_to_eyes_s": 40.0, "cross_bearing_m": 12.0, "heard_parked": True},
            {"time_to_detect_s": 8.0, "time_to_alert_s": 8.0, "time_to_eyes_s": None, "cross_bearing_m": 20.0, "heard_parked": False},
        ])
        self.assertEqual(rep["time_to_detect_s"], 8.0)
        self.assertEqual(rep["time_to_eyes_s"], 40.0)
        self.assertEqual(rep["heard_parked"], 1)
        self.assertIsNone(PG.moment_report([{"time_to_eyes_s": None}])["time_to_eyes_s"])

    def test_anchor_stays_tight_then_loosens(self):
        early = PG.anchor_schedule(0, 120, 0.5, 0.02, 0.03, 0.12)
        self.assertEqual(early, (0.5, 0.03))
        mid = PG.anchor_schedule(23, 120, 0.5, 0.02, 0.03, 0.12)
        self.assertEqual(mid, (0.5, 0.03))
        late = PG.anchor_schedule(119, 120, 0.5, 0.02, 0.03, 0.12)
        self.assertAlmostEqual(late[0], 0.02)
        self.assertAlmostEqual(late[1], 0.12)
        self.assertGreater(PG.anchor_schedule(60, 120, 0.5, 0.02, 0.03, 0.12)[1], 0.03)

    def test_collapse_is_a_drop_below_the_loop(self):
        self.assertFalse(PG.collapsed_below(0.554, 0.554))
        self.assertFalse(PG.collapsed_below(0.50, 0.554))
        self.assertTrue(PG.collapsed_below(0.45, 0.554))
        self.assertFalse(PG.collapsed_below(None, 0.554))
        self.assertFalse(PG.collapse_stop(19, 0.245, 0.535, 60))
        self.assertTrue(PG.collapse_stop(59, 0.245, 0.535, 60))

    def test_early_stop_v6_case(self):
        # no gain at all since the clone (last gain iter -1): first possible stop is iter 99, the
        # earliest MIN_ITERS (100) allows -- exactly where v6 stopped out of 300
        self.assertFalse(PG.should_stop_early(74, -1, 300))
        self.assertTrue(PG.should_stop_early(99, -1, 300))
        self.assertTrue(PG.should_stop_early(124, -1, 300))

    def test_bounded_run_can_stop_on_a_validation_checkpoint(self):
        plan = PG.validation_schedule(72)
        self.assertEqual(plan, {"val_every": 12, "min_iters": 36, "patience": 2})
        self.assertFalse(PG.should_stop_early(23, -1, 72, **plan))
        self.assertTrue(PG.should_stop_early(35, -1, 72, **plan))
        self.assertFalse(PG.should_stop_early(35, 23, 72, **plan))
        self.assertTrue(PG.should_stop_early(47, 23, 72, **plan))
        self.assertEqual(PG.validation_schedule(300), {"val_every": 25, "min_iters": 100, "patience": 4})
        plan120 = PG.validation_schedule(120)
        self.assertEqual(plan120, {"val_every": 20, "min_iters": 60, "patience": 2})
        self.assertFalse(PG.should_stop_early(39, -1, 120, **plan120))
        self.assertTrue(PG.should_stop_early(59, -1, 120, **plan120))

    def test_audio_report_keeps_target_separate_from_heldout_alarm_rate(self):
        point = {"resolvable": True, "val_false_alarms_per_h": 0.9, "test_false_alarms_per_h": 6.125}
        report = PG.audio_budget_report(1.0, 1.0, point)
        self.assertEqual(report["status"], "over_budget")
        self.assertEqual(report["requested_raw_cues_per_h"], 1.0)
        self.assertEqual(report["heldout_raw_cues_per_h"], 6.125)
        self.assertEqual(PG.audio_budget_report(1, None, {})["status"], "unverified")
        crossing = {"resolvable": True, "test_false_alarms_per_h": 1.75, "test_false_alarms_per_h_ci95": [0.96, 2.94]}
        cross = PG.audio_budget_report(2.0, 1.0, crossing)
        self.assertEqual(cross["status"], "over_budget")
        self.assertEqual(cross["finding"], "unresolved")
        inside = {"resolvable": True, "test_false_alarms_per_h": 1.2, "test_false_alarms_per_h_ci95": [0.8, 1.6]}
        self.assertEqual(PG.audio_budget_report(2.0, 1.0, inside)["status"], "within_budget")
        self.assertEqual(PG.audio_budget_report(2.0, 1.0, inside)["finding"], "clears")
        proven = {"resolvable": True, "test_false_alarms_per_h": 73.0, "test_false_alarms_per_h_ci95": [62.0, 86.0]}
        self.assertEqual(PG.audio_budget_report(1.0, 1.0, proven)["finding"], "misses")
        self.assertEqual(PG.binomial_interval(5, 14), (0.1276, 0.6486))
        self.assertEqual(PG.install_measured(5, 14, 0.85), (0.85, False))
        self.assertEqual(PG.install_measured(5, 14, 0.85, clips=[(5, 5), (0, 6), (0, 3)]), (0.85, False))
        singles = [(1, 1)] * 5 + [(0, 1)] * 9
        lo, hi = PG.cluster_interval(singles)
        self.assertLess(hi, 0.85)
        self.assertEqual(PG.install_measured(5, 14, 0.85, clips=singles), (hi, True))
        self.assertEqual(PG.cluster_interval([(5, 14)]), (None, None))
        self.assertEqual(PG.light_at(0, 3600, 5400, 21600), "day")
        self.assertEqual(PG.light_at(4000, 3600, 5400, 21600), "dusk")
        self.assertEqual(PG.light_at(6000, 3600, 5400, 21600), "night")
        self.assertEqual(PG.light_at(4000, 3600, 21601, 21600), "day")
        self.assertEqual(PG.light_at(10, 3600, 0, 21600), "night")
        self.assertEqual(PG.noise_cue_rate({"subsets": {"noise": {"hours": 2.0, "by_threshold": {"0.98": {"per_hour": 73.4}}}}}, 0.98)["per_hour"], 73.4)
        wall = {"intruders": 13, "audio_led": 0, "audio_led_occluded": 0, "audio_led_out_of_fov": 0}
        self.assertEqual(PG.listening_question_hits("behind_wall", wall), 0)
        led = {"audio_led_occluded": 0, "audio_led_out_of_fov": 2, "audio_led_beyond_camera": 4}
        self.assertEqual(PG.listening_question_hits("behind_wall", led), 2)
        self.assertEqual(PG.listening_question_hits("far_hearing", led), 4)
        self.assertIsNone(PG.listening_question_hits("mic_fault", led))

    def test_early_stop_gain_resets_the_clock(self):
        self.assertFalse(PG.should_stop_early(99, 24, 300))    # gain at 24: only 75 iters since
        self.assertTrue(PG.should_stop_early(124, 24, 300))    # 100 iters since, patience exhausted
        self.assertFalse(PG.should_stop_early(148, 49, 300))   # gain at 49: 99 iters since, one short
        self.assertTrue(PG.should_stop_early(149, 49, 300))    # 100 iters since: patience exhausted

    def test_early_stop_never_on_the_last_iteration(self):
        self.assertFalse(PG.should_stop_early(299, -1, 300))   # nothing left to save
        self.assertFalse(PG.should_stop_early(0, -1, 300))

    def test_gained_needs_the_full_min_gain(self):
        self.assertFalse(PG.gained(0.444, 0.44, 0.005))
        self.assertTrue(PG.gained(0.445, 0.44, 0.005))

    def test_ships_rule_on_no_clear_gain(self):
        ships, why = PG.ships_decision({"mean": 0.0, "ci95": [-0.01, 0.01], "sites": 40, "verdict": "no clear difference"})
        self.assertEqual(ships, "rule")
        self.assertIn("rule ships", why)

    def test_ships_learned_on_a_clear_gain(self):
        ships, _ = PG.ships_decision({"mean": 0.05, "ci95": [0.01, 0.09], "sites": 40, "verdict": "better (95% CI above 0)"})
        self.assertEqual(ships, "learned")

    def test_ships_rule_when_the_interval_dips_or_the_field_check_fails(self):
        self.assertEqual(PG.ships_decision({"mean": 0.05, "ci95": [-0.02, 0.10]})[0], "rule")
        self.assertEqual(PG.ships_decision({"mean": -0.03, "ci95": [-0.06, 0.0]})[0], "rule")
        self.assertEqual(PG.ships_decision(None)[0], "rule")
        self.assertEqual(PG.ships_decision({"mean": 0.05, "ci95": [0.01, 0.09]}, ok_field=False)[0], "rule")


if __name__ == "__main__":
    unittest.main()
