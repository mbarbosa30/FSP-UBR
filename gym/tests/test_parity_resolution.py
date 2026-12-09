from compare import apply_resolution


def test_parity_pins_pytorch_to_export_resolution():
    specs = [
        {"name": "pytorch", "path": "/tmp/detector-run:classmaps/ours-7.yaml"},
        {"name": "onnx", "path": "/tmp/detector-run/export/model-512.onnx"},
        {"name": "trt", "path": "/tmp/detector-run/export/model-512.fp16.engine", "backend": "trt"},
    ]

    got = apply_resolution(specs, 512)

    assert got[0]["resolution"] == 512
    assert "resolution" not in got[1]
    assert "resolution" not in got[2]


def test_parity_without_override_preserves_run_resolution():
    specs = [{"name": "pytorch", "path": "/tmp/detector-run:classmaps/ours-7.yaml", "resolution": 768}]

    got = apply_resolution(specs, 0)

    assert got[0]["resolution"] == 768
