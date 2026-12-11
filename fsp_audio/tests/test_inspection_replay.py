"""Generated fixtures only. The contract and scheduling tests need just the standard library."""
from copy import deepcopy
import hashlib
from importlib.util import find_spec
import io
import json
from pathlib import Path
import struct
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock, patch
import wave
import zlib

from fsp_audio import inspection_replay as lane, scenarios


def _sha(data):
    return hashlib.sha256(data).hexdigest()


def _png(i):
    """One distinct RGB pixel per capture, no ancillary metadata."""
    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data))

    header = struct.pack(">IIBBBBB", 1, 1, 8, 2, 0, 0, 0)
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header)
            + chunk(b"IDAT", zlib.compress(bytes([0, 30, 60, i]))) + chunk(b"IEND", b""))


def _wav(pcm, rate=16000, channels=4):
    buf = io.BytesIO()
    with wave.open(buf, "wb") as f:
        f.setparams((channels, 2, rate, 0, "NONE", "not compressed"))
        f.writeframes(pcm)
    return buf.getvalue()


class InspectionReplay(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.manifest = self.root / "manifest.json"
        scene = "sim-123456789abcdef0"

        def save(name, data):
            (self.root / name).write_bytes(data)
            return {"scene_id": scene, "sha256": _sha(data), "file": name}

        self.pcm = struct.pack("<4h", 1, -2, 3, -4) * 80000
        self.images = [_png(i) for i in range(50)]
        audio = save(scene + ".wav", _wav(self.pcm))
        audio.update(start_ms=0, end_ms=5000, geometry="xvf3800")
        frames = [dict(save(f"{scene}-{t:04d}.png", png), t_ms=t)
                  for t, png in zip(range(50, 5000, 100), self.images)]
        self.doc = {"schema": "fsp.inspection-pair/0.1", "label": "SIM", "source": "generated",
                    "split": "evaluation", "task": "vehicle", "clock": "sim_ms",
                    "scene_id": scene, "audio": audio, "frames": frames}
        self.manifest.write_text(json.dumps(self.doc))
        self.out = self.root / "out"
        self.args = dict(manifest=self.manifest, out=self.out, checkpoint="best.pt", detector="model.onnx",
                         classmap="ours-7", threshold=.25, min_score=.4)
        self.predictions = []
        for i, frame in enumerate(frames):
            # Strong unrelated channels must never become vehicle evidence.
            active = [c != "vehicle" or i in (0, 1) for c in scenarios.CLASSES]
            self.predictions.append({"t_s": frame["t_ms"] / 1000, "active": active,
                                     "scores": [.8 if a else .1 for a in active]})
        self.hear = Mock(return_value=self.predictions)
        self.see = Mock(side_effect=lambda png: [{"label": "vehicle", "score": .61}]
                        if png in (self.images[0], self.images[2]) else [{"label": "person", "score": .99}])
        self.models = {"audio": {"checkpoint_sha256": "a" * 64},
                       "vision": {"onnx_sha256": "b" * 64, "classes": ["person", "vehicle"]}}

    def _run(self, image_ns=1234567):
        # Measure an exact virtual cost per call, including a fractional millisecond.
        clock = [v for cost in [image_ns] * 50 + [3456789] for v in (0, cost)]
        with patch.object(lane, "_models", return_value=(self.hear, self.see, self.models)), \
                patch.object(lane.time, "perf_counter_ns", side_effect=clock):
            run = lane.replay(**self.args)
        payload = (self.args["out"] / "decisions.jsonl").read_bytes()
        self.assertEqual(run, json.loads((self.args["out"] / "run.json").read_text()))
        self.assertEqual(run["decisions_sha256"], _sha(payload))
        return run, [json.loads(line) for line in payload.splitlines()]

    def test_sensor_only_boundary_decisions_and_availability(self):
        labels = self.root / "labels.json"
        labels.write_text('{"vehicle_start_ms":4050}')
        run, rows = self._run()
        self.hear.assert_called_once_with(self.pcm)
        self.assertEqual([c.args for c in self.see.call_args_list], [(png,) for png in self.images])
        self.assertEqual(run["config"]["models"], self.models)
        self.assertEqual(run["config"]["manifest_sha256"], _sha(self.manifest.read_bytes()))
        self.assertEqual(run["counts"], {"both": 1, "audio_only": 1, "vision_only": 1, "neither": 47})
        self.assertEqual([r["decision"] for r in rows[:4]], ["both", "audio_only", "vision_only", "neither"])
        self.assertEqual([r["t_ms"] for r in rows], list(range(50, 5000, 100)))
        self.assertEqual(run["timing"]["audio_start_ms"], 5000)
        self.assertEqual(run["timing"]["audio_inference_ms"], 4)
        for row in rows:
            self.assertEqual(row["fingerprint"], run["fingerprint"])
            self.assertEqual(row["vision_available_ms"], row["t_ms"] + 2)
            self.assertEqual(row["audio_available_ms"], 5004)
            self.assertEqual(row["available_ms"], 5004)
            self.assertFalse({"events", "labels", "truth", "seed", "azimuth_deg"} & row.keys())
        self.assertNotIn("drone", json.dumps(rows))
        labels.write_text("not even JSON")
        self.args["out"] = self.root / "again"
        self.assertEqual((run, rows), self._run())
        self.args["out"] = self.root / "changed"
        self.models["vision"]["onnx_sha256"] = "c" * 64
        self.assertNotEqual(run["fingerprint"], self._run()[0]["fingerprint"])

    def test_backlog_delays_complete_window_and_det10_mapping(self):
        self.args["classmap"] = "det10"
        self.models["vision"]["classes"] = ["car", "truck", "object"]
        self.see = Mock(return_value=[{"label": "object", "score": .99}, {"label": "truck", "score": .58},
                                      {"label": "car", "score": .72}])
        run, rows = self._run(image_ns=120000000)
        self.assertEqual(rows[-1]["vision_available_ms"], 6050)
        self.assertEqual(run["timing"]["audio_start_ms"], 6050)
        self.assertTrue(all(r["available_ms"] == 6054 and r["vision_score"] == .72 for r in rows))

    def test_strict_sim_manifest_before_model_load(self):
        cases = [
            ("", "label", "FIELD"), ("", "source", "recorded"), ("", "split", "train"),
            ("", "task", "drone"), ("", "task", "machine_fault"), ("", "clock", "wall_ms"),
            ("", "scene_id", "../other"), ("", "truth", []), ("", "frames", self.doc["frames"][:-1]),
            ("audio", "scene_id", "sim-0000000000000000"), ("audio", "start_ms", False),
            ("audio", "end_ms", 5001), ("audio", "geometry", "unknown"), ("audio", "sha256", "0" * 64),
            ("frame", "scene_id", "sim-0000000000000000"), ("frame", "sha256", "0" * 64),
            ("frame", "t_ms", 4951), ("frame", "t_ms", 4850), ("frame", "t_ms", 4950.0),
            ("frame", "file", "../unrelated.png"), ("frame", "label", "drone"),
        ]
        with patch.object(lane, "_models") as loader:
            for where, key, value in cases:
                with self.subTest(where=where, key=key):
                    doc = deepcopy(self.doc)
                    record = {"": doc, "audio": doc["audio"], "frame": doc["frames"][-1]}[where]
                    record[key] = value
                    self.manifest.write_text(json.dumps(doc))
                    with self.assertRaises(ValueError):
                        lane.replay(**self.args)
            self.manifest.write_text('{"label":"FIELD","label":"SIM"}')
            with self.assertRaisesRegex(ValueError, "duplicate"):
                lane.replay(**self.args)
            loader.assert_not_called()
        self.assertFalse(self.out.exists())

    def test_reject_bad_samples_even_with_matching_hash(self):
        audio = self.doc["audio"]
        for data in (_wav(self.pcm, rate=8000), _wav(self.pcm, channels=2),
                     _wav(self.pcm[:-8]), _wav(self.pcm)[:-8], b"bad"):
            (self.root / audio["file"]).write_bytes(data)
            audio["sha256"] = _sha(data)
            self.manifest.write_text(json.dumps(self.doc))
            with self.assertRaisesRegex(ValueError, "WAV"):
                lane.replay(**self.args)

    def test_reject_bad_model_outputs_and_parameters(self):
        for label in ("drone", "unknown"):
            self.see = Mock(return_value=[{"label": label, "score": .99}])
            with self.assertRaisesRegex(ValueError, "unsupported detector label"):
                self._run()
        self.see = Mock(return_value=[])
        self.predictions[0]["t_s"] = .051
        with self.assertRaisesRegex(ValueError, "clock"):
            self._run()
        self.predictions.pop()
        with self.assertRaisesRegex(ValueError, "missing SELDNet"):
            self._run()
        for changes in ({"threshold": float("nan")}, {"min_score": 0}, {"classmap": "drone"}):
            with self.assertRaises(ValueError):
                lane.replay(**{**self.args, **changes})
        self.assertFalse(self.out.exists())


class InspectionModels(unittest.TestCase):
    @unittest.skipUnless(find_spec("numpy") and find_spec("PIL"), "needs NumPy and Pillow")
    def test_generated_pass_shares_one_schedule(self):
        import numpy as np
        from PIL import Image
        with TemporaryDirectory() as tmp:
            path = lane.generate(Path(tmp) / "pair")
            scene, digest, pcm, images = lane._inputs(path)
            labels = json.loads((path.parent / "labels.json").read_text())
            self.assertEqual((scene, digest), (labels["scene_id"], labels["manifest_sha256"]))
            energy = np.frombuffer(pcm, "<i2").reshape(50, -1).astype(float).std(axis=1)
            for t, png, rms in zip(lane.TICKS, images, energy):
                in_pass = labels["vehicle_start_ms"] <= t < labels["vehicle_end_ms"]
                with Image.open(io.BytesIO(png)) as image:
                    self.assertEqual(np.any(np.asarray(image)[:, :, 2] == 220), in_pass)
                self.assertEqual(rms > 80, in_pass)

    @unittest.skipUnless(all(find_spec(m) for m in ("numpy", "PIL", "torch", "yaml", "onnx", "onnxruntime")),
                         "needs Torch, NumPy, Pillow, PyYAML, ONNX and ONNX Runtime")
    def test_real_cpu_adapters_with_generated_weights(self):
        import numpy as np
        import torch
        from onnx import helper as h, numpy_helper, TensorProto
        from fsp_audio import features, model
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            manifest = lane.generate(root / "pair", seed=2)
            with torch.random.fork_rng(devices=[]):
                net = model.SELDNet(n_classes=len(scenarios.CLASSES))
            weights = {name: torch.zeros_like(value) for name, value in net.state_dict().items()}
            weights["head.2.bias"][2 * scenarios.CLASSES.index("vehicle")] = 1.
            checkpoint = root / "best.pt"
            torch.save({"classes": scenarios.CLASSES, "mean": [0.] * features.N_FEAT,
                        "std": [1.] * features.N_FEAT, "model": weights}, checkpoint)
            logits = np.full((1, 1, 8), -6., np.float32)
            logits[0, 0, 1] = 4.
            boxes = np.array([[[.5, .5, .4, .4]]], np.float32)
            outputs = {"dets": boxes, "labels": logits}
            graph = h.make_graph(
                [h.make_node("Constant", [], [k], value=numpy_helper.from_array(x)) for k, x in outputs.items()],
                "test", [h.make_tensor_value_info("images", TensorProto.FLOAT, [1, 3, 32, 32])],
                [h.make_tensor_value_info(k, TensorProto.FLOAT, x.shape) for k, x in outputs.items()])
            onnx = h.make_model(graph, opset_imports=[h.make_opsetid("", 13)])
            onnx.ir_version = 8
            detector = root / "model.onnx"
            detector.write_bytes(onnx.SerializeToString())
            out = root / "out"
            with self.assertRaisesRegex(ValueError, "RF-DETR"):
                lane.replay(manifest, checkpoint, detector, out, classmap="ours-7", threshold=.2, min_score=.3)
            lane.main(["replay", "--manifest", str(manifest), "--checkpoint", str(checkpoint),
                       "--detector", str(detector), "--classmap", "ours-7", "--unused-last-logit",
                       "--threshold", ".2", "--min-score", ".3", "--out", str(out)])
            run = json.loads((out / "run.json").read_text())
            self.assertEqual(run["counts"], {"both": 50})
            models = run["config"]["models"]
            self.assertEqual(models["audio"]["checkpoint_sha256"], _sha(checkpoint.read_bytes()))
            self.assertEqual(models["vision"]["onnx_sha256"], _sha(detector.read_bytes()))
            self.assertEqual(models["vision"]["provider"], "CPUExecutionProvider")


if __name__ == "__main__":
    unittest.main()
