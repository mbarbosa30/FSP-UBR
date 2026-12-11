"""Local, generated fixtures only. No model, corpus, hub or field recording required."""
import hashlib
import json

import numpy as np
import pytest

from fsp_audio import data, features, metrics, scenarios, scenes, site_replay as replay


@pytest.fixture
def checkpoint(tmp_path):
    torch = pytest.importorskip("torch")
    from fsp_audio.model import SELDNet
    with torch.random.fork_rng(devices=[]):
        torch.manual_seed(3)
        net = SELDNet(n_classes=len(scenarios.CLASSES))
    path = tmp_path / "best.pt"
    torch.save({"model": net.state_dict(), "classes": scenarios.CLASSES,
                "mean": [0.25] * features.N_FEAT, "std": [2.] * features.N_FEAT}, path)
    return path


def _rows(path):
    return [json.loads(line) for line in path.read_text().splitlines()]


def test_cli_real_render_and_forward(checkpoint, tmp_path, monkeypatch):
    import torch
    from fsp_audio.model import SELDNet

    out = tmp_path / "replay"
    before = checkpoint.read_bytes()
    calls = []
    forward = SELDNet.forward

    def observe(self, x):
        assert not self.training and torch.is_inference_mode_enabled()
        assert not any(p.requires_grad for p in self.parameters())
        calls.append(x.numpy().copy())
        return forward(self, x)

    with monkeypatch.context() as patch:
        patch.setattr(SELDNet, "forward", observe)
        replay.main(["--checkpoint", str(checkpoint), "--out", str(out), "--threshold", "0.12",
                     "--seed", "7", "--episodes", "2"])
    assert len(calls) == 2
    assert checkpoint.read_bytes() == before
    run = json.loads((out / "run.json").read_text())
    assert run["cache_hits"] == 0 and run["config"]["threshold_role"] == "experiment_only"
    assert run["config"]["checkpoint_sha256"] == hashlib.sha256(before).hexdigest()
    predictions = _rows(out / "predictions.jsonl")
    labels = _rows(out / "labels.jsonl")
    assert len(predictions) == len(labels) == 2
    assert [row["manifest"]["kind"] for row in labels] == ["event", "background"]
    assert not np.any(labels[1]["active"])
    for pred, truth in zip(predictions, labels):
        assert pred["episode_id"] == truth["episode_id"]
        assert pred["audio_sha256"] == truth["audio_sha256"]
        assert pred["classes"] == scenarios.CLASSES and pred["label"] == "SIM"
        assert pred["tier"] == "offline_sim_frozen_model"
        assert not ({"manifest", "events", "kind", "truth", "labels", "trap"} & pred.keys())
        assert [f["t_s"] for f in pred["frames"]] == [(2 * t + 1) / 20 for t in range(50)]

    # Independent reference: reproduce the training split's feature precision and normalization.
    audio, _, _ = scenes.make_clip(7, 5, "event", engine="freefield", p_real=0.0)
    assert predictions[0]["audio_sha256"] == hashlib.sha256(audio.tobytes()).hexdigest()
    x = features.features(audio).astype(np.float16).astype(np.float32)
    np.testing.assert_array_equal(calls[0], ((x - 0.25) / 2.)[None])
    net = SELDNet(n_classes=len(scenarios.CLASSES))
    net.load_state_dict(torch.load(checkpoint, weights_only=True)["model"])
    with torch.inference_mode():
        acc = net.eval()(torch.from_numpy(calls[0]))[0].numpy()
    active, az = metrics.decode(acc, 0.12)
    frames = predictions[0]["frames"]
    np.testing.assert_allclose([f["scores"] for f in frames], np.linalg.norm(acc, axis=-1))
    np.testing.assert_allclose([f["azimuth_deg"] for f in frames], az)
    np.testing.assert_array_equal([f["active"] for f in frames], active)


def test_cache_isolated_from_truth_and_invalidated_by_inputs(checkpoint, tmp_path, monkeypatch):
    import torch

    audio = np.zeros((80000, 4), np.float32)
    truth = {"active": np.zeros((50, len(scenarios.CLASSES)), np.uint8),
             "azimuth_deg": np.zeros((50, len(scenarios.CLASSES)), np.float32)}
    manifest = {"events": []}
    calls = []

    def render(*args, **kw):
        assert kw["bank"] is None and kw["noise_bank"] is None and kw["engine"] == "freefield"
        return audio, manifest, truth

    def predict(samples, frozen, threshold):
        assert samples is audio
        calls.append(threshold)
        return [{"t_s": 0.05, "scores": [0.0]}]

    monkeypatch.setattr(scenes, "make_clip", render)
    monkeypatch.setattr(replay, "_predict", predict)
    out = tmp_path / "replay"

    def run(threshold=0.2):
        return replay.replay(checkpoint, out, threshold=threshold, episodes=1)

    first = run()
    predictions = (out / "predictions.jsonl").read_bytes()
    truth["active"][0, 0] = 1
    manifest["events"].append({"cls": "voice"})
    assert run()["cache_hits"] == 1 and calls == [0.2]
    assert (out / "predictions.jsonl").read_bytes() == predictions
    assert _rows(out / "labels.jsonl")[0]["active"][0][0] == 1
    path = out / "cache" / (first["episode_fingerprints"][0] + ".json")
    path.write_text('{"frames":[],"sha256":"broken"}')
    assert run()["cache_hits"] == 0
    audio[-1, -1] = 1e-6  # same seed and manifest, different last sample
    assert run()["cache_hits"] == 0
    assert run(0.3)["cache_hits"] == 0
    monkeypatch.setattr(metrics, "ALARM_GAP", metrics.ALARM_GAP + 1)
    assert run(0.3)["cache_hits"] == 0
    source = tmp_path / "features.py"
    source.write_text("# simulated preprocessing revision")
    monkeypatch.setattr(features, "__file__", str(source))
    assert run(0.3)["cache_hits"] == 0
    state = torch.load(checkpoint, weights_only=True)
    state["mean"][0] += 1
    torch.save(state, checkpoint)
    assert run(0.3)["cache_hits"] == 0
    state["model"]["head.2.bias"][0] += 1
    torch.save(state, checkpoint)
    assert run(0.3)["cache_hits"] == 0
    assert len(calls) == 8


@pytest.mark.parametrize("args", [[], ["--threshold", "nan"], ["--threshold", "0"],
                                  ["--threshold", "-1"], ["--threshold", "inf"], ["--threshold", "2"]])
def test_experimental_threshold_required(tmp_path, args, capsys):
    out = tmp_path / "out"
    with pytest.raises(SystemExit, match="2"):
        replay.main(["--checkpoint", "unused.pt", "--out", str(out)] + args)
    assert "threshold" in capsys.readouterr().err and not out.exists()


def test_reject_incompatible_checkpoint(checkpoint):
    import torch
    state = torch.load(checkpoint, weights_only=True)
    for update in ({"classes": list(reversed(scenarios.CLASSES))}, {"std": [0.] * features.N_FEAT},
                   {"mean": [1.]}, {"mean": [float("nan")] * features.N_FEAT}, {"model": {}}):
        torch.save({**state, **update}, checkpoint)
        with pytest.raises((ValueError, RuntimeError)):
            replay._load(checkpoint)


def test_open_bank_index_and_audio_invalidate_split(tmp_path):
    bank = tmp_path / "bank"
    bank.mkdir()
    clip = {"id": "42", "key": "voice", "split": "val"}
    index = bank / "bank.json"
    index.write_text(json.dumps({"clips": [clip]}))
    samples = bank / "42.npy"

    def render():
        result = data.render_split(tmp_path / "data", "val_bg", 1, 1., 1., bank_dir=bank,
                                   workers=1, engine="freefield")
        return result["config"]["bank_sha256"]

    missing = render()
    np.save(samples, np.zeros(16000, dtype=np.int16))
    first = render()
    np.save(samples, np.ones(16000, dtype=np.int16))
    second = render()
    clip["key"] = "impact"
    index.write_text(json.dumps({"clips": [clip]}))
    third = render()
    assert len({missing, first, second, third}) == 4
    assert render() == third
    assert data._bank_sha256(bank, "val") == third
