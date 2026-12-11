"""Smoke test for the hardware and software spec sweep: it runs end to end and its output holds together."""
import json, os, subprocess, sys, tempfile

HERE = os.path.dirname(os.path.abspath(__file__))


def test_spec_sweep_runs():
    with tempfile.TemporaryDirectory() as d:
        env = dict(os.environ, ZOO_WORKERS="1", HJ_URL="", HJ_RUNNER_TOKEN="")
        subprocess.run([sys.executable, os.path.join(HERE, "specs.py"), "--sites", "1", "--hard-sites", "1", "--eps-per-site", "1", "--out", d], check=True, env=env, cwd=HERE)
        X = json.load(open(os.path.join(d, "specs.json")))
        assert X["schema"] == "fsp.spec-sweep/0.1" and X["label"] == "SIM"
        assert {r["spec"] for r in X["rows"]} == {"camera", "compute", "battery", "speed", "kit", "rovers", "charger", "traction", "habits", "terrain", "night", "hearing", "platform"}
        assert X["base"]["cost_units"] == 300 and X["stacks"][0]["stack"] == "now"
        assert not any("/home/" in json.dumps(v) for v in X.values())


def test_platforms_build():
    import specs as S
    for k in S.PLATFORMS:
        c, kit, n, notes = S.build({"platform": k}, {})
        assert c["battery_wh"] == S.PLATFORMS[k]["battery_wh"] and kit == S.PLATFORMS[k]["kit"] and notes
        assert "camera_px" not in c and c["camera_view"]["fov_deg"] == S.PLATFORMS[k]["view"]["fov_deg"]
    assert S.build({"platform": "beast_x10"}, {})[2] == 10 and S.cost_of({"platform": "beast_x10"}, {"base_rover": 100}) == 1000
    assert S.build({}, {})[0]["battery_wh"] == 133.0
    assert "mics" in S.build({}, {})[1]
    assert "mics" not in S.build({"hearing": "off"}, {})[1] and "mic1" not in S.build({"hearing": "off"}, {})[1]
    assert S.build({"hearing": "mic1"}, {})[1].count("mic1") == 1 and "mics" not in S.build({"hearing": "mic1"}, {})[1]
