"""Smoke test for the hardware and software spec sweep: it runs end to end and its output holds together."""
import json, os, subprocess, sys, tempfile

HERE = os.path.dirname(os.path.abspath(__file__))


def test_spec_sweep_runs():
    with tempfile.TemporaryDirectory() as d:
        env = dict(os.environ, ZOO_WORKERS="1", HJ_URL="", HJ_RUNNER_TOKEN="")
        subprocess.run([sys.executable, os.path.join(HERE, "specs.py"), "--sites", "1", "--hard-sites", "1", "--eps-per-site", "1", "--out", d], check=True, env=env, cwd=HERE)
        X = json.load(open(os.path.join(d, "specs.json")))
        assert X["schema"] == "fsp.spec-sweep/0.1" and X["label"] == "SIM"
        assert {r["spec"] for r in X["rows"]} == {"camera", "compute", "battery", "speed", "kit", "rovers", "charger", "traction", "habits", "terrain", "night", "hearing"}
        assert X["base"]["cost_units"] == 300 and X["stacks"][0]["stack"] == "now"
        assert not any("/home/" in json.dumps(v) for v in X.values())
