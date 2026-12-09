import crossed_benchmark as benchmark


def test_arrival_window_survives_early_stranding(monkeypatch):
    job = ("beast_ros2", "camera", 48, 0, 1, "rule", 12103)
    _, reference = benchmark.run_episode(job)

    def strand(patrol, policy):
        patrol._advance(60)
        patrol.stranded[:] = True
        patrol.stats["stranded"] = patrol.n

    monkeypatch.setattr(benchmark.env, "run", strand)
    _, stopped = benchmark.run_episode(job)
    assert stopped["hours"] == reference["hours"] == 6
    assert stopped["intruders"] == reference["intruders"] > 0
    assert stopped["detected"] == 0
    assert stopped["stranded"] == 1


def test_default_sites_and_metrics():
    assert benchmark.DEFAULT_SITES >= 40
    assert {"confirmed_rate", "false_confirmed_per_h"} <= set(benchmark.METRICS)
    assert "raw sensor" in benchmark.LABELS["fleet_false_alerts_per_h"]


def test_beast_cannot_hold_the_fence_but_a_fleet_of_reference_rovers_can():
    rows = [{"fence_m": 1360.0}]
    beast = benchmark.specs.build({"platform": "beast_ros2"}, {})[0]
    ref = benchmark.specs.build({"platform": "now"}, {})[0]
    slow = benchmark.feasibility(beast, rows, 3)
    assert slow["infeasible"] and slow["lap_s_median"] > slow["max_stale_s"]
    assert slow["note"] == "cannot hold the fence at this site"
    assert not benchmark.feasibility(ref, rows, 3)["infeasible"]
    assert benchmark.feasibility(ref, rows, 1)["infeasible"]


def test_confirmed_metrics_pool_over_sites():
    rows = [{"intruders": 10, "confirmed_rate": 0.5, "hours": 6, "false_confirmed": 0},
            {"intruders": 10, "confirmed_rate": 0.3, "hours": 6, "false_confirmed": 3}]
    m = benchmark.confirmed_metrics(rows)
    assert m == {"confirmed_rate": 0.4, "false_confirmed_per_h": 0.25}


def test_every_platform_lists_its_assumed_specs():
    for platform in benchmark.PLATFORMS:
        assert benchmark.specs.assumed_for(platform), platform
    joined = " ".join(benchmark.specs.assumed_for("beast_ros2"))
    assert "33 Wh" in joined and "camera reach" in joined and "D500" in joined and "mic1" in joined
