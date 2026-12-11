"""The hub scorecard reads the four proof files. Counts only."""
import json
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import pipeline


class T(unittest.TestCase):
    def test_four_files_become_scorecard_layers(self):
        with tempfile.TemporaryDirectory() as d:
            held = os.path.join(d, "heldout")
            designs = os.path.join(d, "designs")
            os.makedirs(held)
            os.makedirs(designs)
            json.dump({"competence_hours": {"heldout_walker": None},
                       "bodies": {"heldout_walker": {"camera_cells": 180, "race": {
                           "learned": {"3": {"detect_rate": 0.4, "ci95_clopper": [0.2, 0.6], "intruders": 20}},
                           "ubr_loop": {"3": {"detect_rate": 0.5}}}}}}, open(os.path.join(held, "race.json"), "w"))
            json.dump({"worlds": 48, "bodies": {"walker": {"learned": {"detect_rate": 0.3, "ci95_clopper": [0.1, 0.5], "intruders": 10},
                                                            "ubr_loop": {"detect_rate": 0.4}, "competence_hours": None}}},
                      open(os.path.join(held, "worlds.json"), "w"))
            json.dump({"seeds": 12, "rows": [{"strategy": "crawl", "learned": 0.2, "loop": 0.4, "learned_ci": [0.05, 0.4], "intruders": 12}],
                       "gate": {"pass": False, "worst": "crawl", "interval": "Clopper-Pearson on scripted arrivals"}},
                      open(os.path.join(held, "redteam.json"), "w"))
            json.dump({"designs": 48, "policy": "learned", "pareto": ["d0"],
                       "rows": [{"name": "d0", "detect_rate": 0.5, "cost_units": 100}]},
                      open(os.path.join(designs, "pareto.json"), "w"))
            os.makedirs(os.path.join(d, "baselines"))
            os.makedirs(os.path.join(d, "competence"))
            json.dump({"loop": {"detect_rate": 0.5, "intruders": 8}, "rule": {"detect_rate": 0.4, "intruders": 8},
                       "stackelberg": {"detect_rate": 0.55, "intruders": 8},
                       "two_sensor_confirm": True, "camera_slew": True},
                      open(os.path.join(d, "baselines", "baselines.json"), "w"))
            os.makedirs(os.path.join(d, "seeds"))
            json.dump({"median_seed": 1, "seeds": [{"seed": 0, "detect_rate": 0.2}, {"seed": 1, "detect_rate": 0.4}, {"seed": 2, "detect_rate": 0.9}],
                       "heldout": {"stackelberg": {"fielded": {"detect_rate": 0.5}},
                                   "learned": [{"seed": 1, "fielded": {"detect_rate": 0.45}}]}},
                      open(os.path.join(d, "seeds", "seeds.json"), "w"))
            json.dump({"competence_hours": 60.0, "loop": {"detect_rate": 0.5},
                       "curve": [{"episodes": 0, "detect_rate": 0.4, "ci95_clopper": [0.2, 0.6], "intruders": 8}]},
                      open(os.path.join(d, "competence", "competence.json"), "w"))
            layers = {x["layer"]: x for x in pipeline.proof_layers({"paths": {"heldout_out": held, "designs_out": designs}})}
        self.assertEqual(layers["held-out race"]["rows"][0]["value"], 0.4)
        self.assertIn("180", layers["held-out race"]["rows"][0]["note"])
        self.assertEqual(layers["procedural worlds"]["rows"][0]["before"], 0.4)
        self.assertEqual(layers["red team"]["rows"][0]["ci95"], [0.05, 0.4])
        self.assertFalse(layers["red team"]["rows"][-1]["value"])
        self.assertEqual(layers["designs"]["rows"][1]["value"], 1)
        self.assertEqual(layers["baselines"]["rows"][0]["value"], 0.5)
        self.assertEqual(layers["baselines"]["rows"][2]["value"], 0.55)
        self.assertEqual(layers["training seeds"]["rows"][-1]["value"], 1)
        self.assertEqual(layers["competence"]["rows"][0]["value"], 0.4)
        self.assertEqual(layers["competence"]["rows"][-1]["value"], 60.0)
        blob = json.dumps(layers)
        self.assertNotIn(held, blob)
        self.assertNotIn(designs, blob)


if __name__ == "__main__":
    unittest.main()
