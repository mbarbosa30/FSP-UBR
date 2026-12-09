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
