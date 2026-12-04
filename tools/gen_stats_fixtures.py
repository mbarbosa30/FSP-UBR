"""Regenerate worker/fixtures/stats_reference.json: reference intervals from scipy and statsmodels, used by
worker/test_hub_stats.mjs to check web/hub/stats.js. Needs scipy and statsmodels (dev only):
    python3 tools/gen_stats_fixtures.py
"""
import json, os
from scipy.stats import binomtest
from statsmodels.stats.proportion import confint_proportions_2indep

OUT = os.path.join(os.path.dirname(__file__), "..", "worker", "fixtures", "stats_reference.json")
one = [(0, 1), (1, 1), (0, 10), (10, 10), (1, 10), (9, 10), (5, 10), (3, 59), (0, 59), (59, 59), (58, 59), (30, 100), (87, 100), (95, 100),
       (460, 512), (1200, 1390), (1278, 1390), (1, 1390), (1389, 1390), (7, 41), (64, 91), (0, 299), (299, 299), (298, 299), (1, 3), (2, 3)]
two = [(56, 70, 48, 80), (1278, 1390, 1209, 1390), (92, 100, 87, 100), (10, 10, 9, 10), (0, 20, 3, 25), (20, 20, 20, 20), (5, 12, 40, 60), (1300, 1390, 1301, 1390),
       (3, 3, 0, 3), (70, 70, 65, 75), (14, 40, 22, 38), (240, 260, 210, 250)]
out = {"cp": [], "wilson": [], "newcombe": []}
for k, n in one:
    ci = binomtest(k, n).proportion_ci(confidence_level=0.95, method="exact"); out["cp"].append([k, n, ci.low, ci.high])
    w = binomtest(k, n).proportion_ci(confidence_level=0.95, method="wilson"); out["wilson"].append([k, n, w.low, w.high])
for a, b, c, d in two:
    lo, hi = confint_proportions_2indep(a, b, c, d, method="newcomb", compare="diff", alpha=0.05)
    out["newcombe"].append([a, b, c, d, lo, hi])
json.dump(out, open(OUT, "w"), indent=1)
print("wrote", OUT, {k: len(v) for k, v in out.items()})
