"""Replay tests on SYNTHETIC fixtures (tests/synth.py). They check the page is self-contained, labelled, built from odom only,
and that its numbers match what the fixture was generated with. They say nothing about real files."""
import json
import os
import re
import shutil
import subprocess

import pytest

import synth
from native import cli, ingest, replay, simbridge

HERE = os.path.dirname(os.path.abspath(__file__))
REPO_SIM = os.path.abspath(os.path.join(HERE, "..", "..", "..", "fsp_patrol"))
try:
    import numpy  # noqa: F401
    HAVE_SIM = os.path.isfile(os.path.join(REPO_SIM, "env.py"))
except ImportError:
    HAVE_SIM = False
needs_ffmpeg = pytest.mark.skipif(not synth.have_ffmpeg(), reason="ffmpeg/ffprobe not installed")
needs_sim = pytest.mark.skipif(not HAVE_SIM, reason="numpy or the fsp_patrol folder is not next to gym/")
A, B = synth.BOOT_A, synth.BOOT_B


@pytest.fixture(scope="module")
def out(tmp_path_factory):
    root = tmp_path_factory.mktemp("synthetic-replay")
    day = synth.make_day(str(root / "in"), with_video=synth.have_ffmpeg())
    o = str(root / "out")
    ingest.run(day, o)
    return o


def page(path):
    h = open(path, encoding="utf-8").read()
    m = re.search(r'<script type="application/json" id="data">(.*?)</script>', h, re.S)
    return h, json.loads(m.group(1).replace("<\\/", "</"))


def build(out, **kw):
    kw.setdefault("sim_dir", "none")
    return {os.path.basename(p): p for p in replay.build_all(out, **kw)}


def test_ingest_wrote_series_with_the_keys_that_matched(out):
    s = json.load(open(os.path.join(out, "series.json")))
    assert s["schema"] == "fsp.native-series/0.1" and set(s["boots"]) >= {A, B}
    assert set(s["keys_used"]["odom"]) == {"x,y"} and "vx" in s["keys_used"]["odom.speed"] and "v" in s["keys_used"]["battery.v"]
    rep = json.load(open(os.path.join(out, "ingest_report.json")))
    assert rep["series"]["boots_with_odom"] == sorted([A, B])


def test_page_is_self_contained_and_labelled(out):
    files = build(out)
    assert set(files) == {f"replay-{A}.html", f"replay-{B}.html"}
    h, data = page(files[f"replay-{A}.html"])
    for bad in ("http://", "https://", "fetch(", "XMLHttpRequest", "WebSocket", "<link", "@import", "<iframe", "src=\"//", "openstreetmap", "mapbox", "leaflet", "navigator.geolocation"):
        assert bad not in h, f"page contains {bad}"
    for ext in re.findall(r'(?:src|href)="([^"]+)"', h):
        assert ext.startswith("data:") or ext.startswith("../clips/") or ext.startswith("#") or "+" in ext, ext   # "+" is page JS building a data: uri
    for label in ("FIELD", "SIM", "ASSUMED", "SYNTHETIC TEST FIXTURE"):
        assert label in h
    assert "\u2014" not in h and data["meta"]["synthetic"] is True and "gps" not in re.sub(r"data:[a-z/0-9]+;base64,[A-Za-z0-9+/=]+", "", h).lower().replace("no gps", "")


def test_odom_only_and_origin_shifted(out, tmp_path):
    o = str(tmp_path / "shifted")
    shutil.copytree(out, o)
    s = json.load(open(os.path.join(o, "series.json")))
    od = s["boots"][A]["odom"]
    od["x"] = [v + 123456.0 for v in od["x"]]
    od["y"] = [v - 98765.0 for v in od["y"]]
    json.dump(s, open(os.path.join(o, "series.json"), "w"))
    _, data = page(build(o)[f"replay-{A}.html"])
    assert data["odom"]["x"][0] == 0 and data["odom"]["y"][0] == 0 and max(data["odom"]["x"]) < 100
    assert max(abs(v) for v in data["odom"]["x"] + data["odom"]["y"]) < 100
    assert all(b["x"] is None or abs(b["x"]) < 100 and abs(b["y"]) < 100 for b in data["bursts"])


def test_numbers_match_what_the_fixture_was_built_with(out):
    _, d = page(build(out)[f"replay-{A}.html"])
    st = d["stats"]
    assert 100 < st["distance_m"] < 130 and st["duration_s"] == pytest.approx(59.9, abs=0.3)
    assert st["stop_count"] == 1 and 6.0 <= st["stopped_s"] <= 8.5 and abs(st["stops"][0][0] - 1011.0) < 1.5
    assert len(st["odom_gaps"]) == 1 and st["odom_gaps"][0][1] - st["odom_gaps"][0][0] == pytest.approx(12.2, abs=0.4)
    assert st["lap_s"] and 40 < st["lap_s"] < 60
    assert sum(1 for e in d["events"] if e["alert"]) == 1 and len(d["incidents"]) == 1 and d["incidents"][0]["pre"] == 30.0
    assert len(d["bursts"]) == 1 and d["bursts"][0]["cls"] == 0 and d["bursts"][0]["lines"] >= 90
    assert d["bursts"][0]["x"] is not None and 0 <= d["bursts"][0]["x"] <= 31
    assert d["battery"]["v"][0] == pytest.approx(25.2, abs=0.01) and d["energy"]["wh_signed"] > 0
    assert d["meta"]["wall_offset_s"] == pytest.approx(synth.OFF_A) and d["meta"]["sync_mono_s"] == pytest.approx(synth.SYNC_A, abs=0.2)


def test_events_sorted_and_speed_is_derived_from_positions(out):
    _, d = page(build(out)[f"replay-{A}.html"])
    t, v = d["odom"]["t"], d["odom"]["v"]
    assert t == sorted(t) and len(t) == len(v)
    moving = [x for tt, x in zip(t, v) if 1002 < tt < 1009]
    assert moving and all(abs(x - 2.4) < 0.15 for x in moving)
    still = [x for tt, x in zip(t, v) if 1012.5 < tt < 1017]
    assert still and all(x < 0.05 for x in still)


def test_fallback_estimate_is_labelled_sim_estimate(out):
    h, d = page(build(out, sim_dir="none")[f"replay-{A}.html"])
    assert d["sim"]["kind"] == "estimate" and d["sim"]["label"] == "SIM-ESTIMATE" and "no simulation was run" in d["sim"]["how"]
    assert "SIM-ESTIMATE" in h and d["sim_note"]
    names = [r[0] for r in d["compare"]]
    assert {"Lap time", "Route length", "Stops", "Coverage of the stand-in fence", "Detection bursts seen"} <= set(names)


@needs_sim
def test_real_simulator_runs_on_the_real_route(out):
    _, d = page(build(out, sim_dir=REPO_SIM, seeds=4)[f"replay-{A}.html"])
    s = d["sim"]
    assert s["kind"] == "sim" and s["label"] == "SIM" and s["route_nodes"] >= 4 and len(s["route_m"]) == s["route_nodes"]
    assert s["lap_s_median"] and s["lap_s_median"] > 20 and 0.0 <= s["coverage_fresh"] <= 1.0 and s["stranded_total"] == 0
    assert s["fence_m"] > 100 and "uniform" in s["note"]
    # the snapped route stays within one node spacing of the real track
    xs, ys = d["odom"]["x"], d["odom"]["y"]
    for x, y in s["route_m"]:
        assert min(((x - a) ** 2 + (y - b) ** 2) ** 0.5 for a, b in zip(xs, ys)) < 15.0
    assert 0.0 <= d["coverage_real"] <= 1.0


def test_stand_in_fence_and_real_coverage():
    sq = [(0, 0), (30, 0), (30, 30), (0, 30)]
    poly = simbridge.standin_fence(sq)
    pts, length = simbridge.fence_points(poly)
    assert length > 4 * 30 and len(pts) > 8
    near = [(float(i), pts[0][0], pts[0][1]) for i in range(0, 300, 5)]
    far = [(float(i), 500.0, 500.0) for i in range(0, 300, 5)]
    c_near, c_far = simbridge.real_coverage(near, pts), simbridge.real_coverage(far, pts)
    assert c_far == 0.0 and 0.0 < c_near <= 1.0


@needs_ffmpeg
def test_clips_and_images_inline_within_budget(out):
    _, d = page(build(out)[f"replay-{A}.html"])
    assert d["clips"] and d["clips"][0]["uri"].startswith("data:video/mp4;base64,")
    assert len(d["images"]) >= 5 and all(i["uri"].startswith("data:image/jpeg;base64,") for i in d["images"])
    assert any(i["approx"] for i in d["images"] if i["kind"] == "alert_jpeg")
    _, d0 = page(build(out, max_inline_mb=0.0)[f"replay-{A}.html"])
    assert d0["clips"][0]["uri"] is None and d0["clips"][0]["rel"].startswith("../clips/")


def test_cli_replay_and_ingest_flag(out, tmp_path, capsys):
    assert cli.main(["replay", out, "--sim-dir", "none", "--boot", A]) == 0
    assert os.path.exists(os.path.join(out, "replay", f"replay-{A}.html")) and "Nothing was uploaded" in capsys.readouterr().out
    day = synth.make_day(str(tmp_path / "in"), with_video=False)
    rep = ingest.run(day, str(tmp_path / "o2"), replay=True, sim_dir="none", no_clips=True)
    assert sorted(rep["replay"]) == sorted([f"replay/replay-{A}.html", f"replay/replay-{B}.html"])
    assert "REPLAY" in open(tmp_path / "o2" / "ingest_report.txt").read()


def test_boot_without_odom_gives_no_page_and_a_clear_message(tmp_path, capsys):
    day = synth.make_day(str(tmp_path / "in"), with_video=False)
    for f in os.listdir(day):
        if f.startswith("seg-") and f.endswith(".gz"):
            os.unlink(os.path.join(day, f))
    ingest.run(day, str(tmp_path / "o"), no_clips=True)
    assert cli.main(["replay", str(tmp_path / "o"), "--sim-dir", "none"]) == 1
    assert "no boot with an odom path" in capsys.readouterr().out


@pytest.mark.skipif(shutil.which("node") is None, reason="node not installed")
def test_page_script_has_valid_syntax(out, tmp_path):
    h = open(build(out)[f"replay-{A}.html"], encoding="utf-8").read()
    i = h.rindex("<script>")
    js = tmp_path / "p.js"
    js.write_text(h[i + 8:h.index("</script>", i)])
    r = subprocess.run(["node", "--check", str(js)], capture_output=True, text=True)
    assert r.returncode == 0, r.stderr


@pytest.mark.skipif(shutil.which("google-chrome") is None, reason="google-chrome not installed")
def test_page_runs_in_a_browser_without_errors(out):
    path = build(out)[f"replay-{A}.html"]
    r = subprocess.run(["google-chrome", "--headless=new", "--no-sandbox", "--disable-gpu", "--enable-logging=stderr", "--v=0", "--virtual-time-budget=4000",
                        "--dump-dom", f"file://{path}#t=1025"], capture_output=True, text=True, timeout=120)
    assert "Uncaught" not in r.stderr and "Uncaught" not in r.stdout
    assert r.stdout.count('class="card"') >= 8 and "1025.00" in r.stdout and "Real path from odom" in r.stdout and 'id="cmp"' in r.stdout
