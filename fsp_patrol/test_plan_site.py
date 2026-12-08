"""The twin planner's exported plan loads as a trainer site and runs an episode (python3 fsp_patrol/test_plan_site.py)."""
import copy
import json
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
import env as E  # noqa: E402
from plan_site import PlanSite, load_plan  # noqa: E402

FIX = os.path.join(os.path.dirname(__file__), "..", "simulator", "tests", "fixtures", "plan-example.json")


def test_loads_and_runs():
    plan = load_plan(FIX)
    site, n, kit = PlanSite.from_plan(plan)
    assert len(site.nodes) > 50 and len(site.segs) >= 30 and len(site.keys) == 3
    assert site.vis_seg.any(axis=0).mean() > .8, "most fence points are visible from some node"
    assert n >= 1 and "camera" in kit
    cfg = dict(E.CFG); cfg["horizon_s"] = 3600.0
    summ = E.run(E.Patrol(site, n, seed=1, sensors=kit, cfg=cfg), E.policy_target)[1]
    assert summ["hours"] > .9 and summ["stranded"] == 0


def test_sha_is_checked():
    plan = json.load(open(FIX, encoding="utf-8")); bad = copy.deepcopy(plan); bad["key_spots"][0]["importance"] = 1
    try:
        load_plan(bad)
    except ValueError:
        return
    raise AssertionError("a tampered plan must not load")


def _rehashed(plan):
    from plan_site import canon
    import hashlib
    body = {k: v for k, v in plan.items() if k != "sha256"}
    plan["sha256"] = hashlib.sha256(canon(body).encode("utf-8")).hexdigest()
    return plan


def test_rectangular_plan_uses_height_m():
    plan = json.load(open(FIX, encoding="utf-8"))
    plan["map"]["height_m"] = 120   # the fixture is square; a rectangular plan must not be built as a square
    plan = _rehashed(plan)
    site, n, kit = PlanSite.from_plan(plan)
    assert site.GY < site.GX, f"grid should be rectangular, got {site.GX}x{site.GY}"
    assert site.surf.shape == (site.GY, site.GX)


def test_plan_without_key_spots_invents_none_and_still_runs():
    plan = json.load(open(FIX, encoding="utf-8"))
    plan["key_spots"] = []
    plan = _rehashed(plan)
    site, n, kit = PlanSite.from_plan(plan)
    assert len(site.keys) == 0 and len(site.key_spots) == 0
    cfg = dict(E.CFG); cfg["horizon_s"] = 3600.0
    summ = E.run(E.Patrol(site, n, seed=1, sensors=kit, cfg=cfg), E.policy_target)[1]
    assert summ["hours"] > .9 and summ["stranded"] == 0 and summ["key_gap_max_s"] == 0


if __name__ == "__main__":
    test_loads_and_runs(); test_sha_is_checked(); print("plan_site ok")
