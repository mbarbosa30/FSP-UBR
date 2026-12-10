import hashlib
import json

import pytest

from test_wild_augment import _coco, _wild_images, wild_augment as wild


def test_native_signature_applied_features_and_privacy(tmp_path):
    _coco(tmp_path)
    sig = tmp_path / "confidential-name.json"
    sig.write_text(json.dumps({"schema": "fsp.clip-signature/0.1", "blur_share": .21, "shake_rms_deg": {"pitch": 2.8},
                               "source": "confidential-label", "ground_level": {"q": [0, 0, 0], "sample": [.123456789]}}))
    wild.main([str(tmp_path), "--frac", "1", "--field-sig", str(sig)])
    raw = (tmp_path / "wild.json").read_text()
    report = json.loads(raw)
    f = report["field_sig_summary"]["features"]
    assert f["pitch_rms_deg"] == {"key": "shake_rms_deg.pitch", "value": 2.8, "status": "measured", "applied": True}
    assert f["blur_share"] == {"key": "blur_share", "value": .21, "status": "measured", "applied": True}
    assert f["dark_share"] == {"value": None, "status": "missing", "applied": False}
    assert report["field_sig_summary"]["signature_sha256"] == hashlib.sha256(sig.read_bytes()).hexdigest()
    assert report["op_weights"]["motion_blur"] == 2.9 and report["op_weights"]["low_light"] == 1
    assert report["op_weight_sources"]["motion_blur"].startswith("inferred")
    assert report["field_sig_applied"] and report["assumed"] and not report["field_sig_calibrated"]
    assert all(v not in raw for v in ("confidential", "ground_level", "sample", ".123456789", str(tmp_path)))


@pytest.mark.parametrize("data", [None, "{", "[]", '{"schema":"other","blur_share":1}',
                                  '{"blur_share":true,"brightness":{"dark_share":1.5},"shake_rms_deg":{"pitch":-1}}'])
def test_unusable_signature_keeps_historical_seed_stream(tmp_path, data):
    tr = _coco(tmp_path)
    args = [str(tmp_path), "--frac", "1", "--seed", "7"]
    if data is not None:
        sig = tmp_path / "sig.json"; sig.write_text(data); args += ["--field-sig", str(sig)]
    wild.main(args)
    assert [im["wild"] for im in _wild_images(tr)] == [["rain"], ["lines"], ["rain", "glare"], ["rain"], ["motion_blur"]]
    r = json.loads((tmp_path / "wild.json").read_text())
    assert not r["field_sig_applied"] and set(r["op_weights"].values()) == {1}
    assert not any(f["applied"] for f in r["field_sig_summary"]["features"].values())


def test_zero_is_measured_but_not_applied_and_aliases_do_not_override_it(tmp_path):
    p = tmp_path / "sig"
    p.write_text(json.dumps({"blur_share": 0, "sharpness": {"blur_share": 1}, "shake": {"pitch_rms_deg": 0},
                             "brightness": {"dark_share": .4}}))
    w, s = wild._field_op_weights(p)
    assert s["features"]["blur_share"] == {"status": "measured", "key": "blur_share", "value": 0, "applied": False}
    assert s["features"]["pitch_rms_deg"]["value"] == 0 and not s["features"]["pitch_rms_deg"]["applied"]
    assert s["features"]["dark_share"]["applied"] and w["low_light"] > 1 and w["motion_blur"] == 1


def test_invalid_aggregate_does_not_discard_the_valid_one(tmp_path):
    p = tmp_path / "sig"; p.write_text('{"schema":"fsp.clip-signature/0.1","blur_share":NaN,"shake_rms_deg":{"pitch":3.0}}')
    w, s = wild._field_op_weights(p)
    assert w["motion_blur"] > 1 and w["defocus"] == 1
    assert s["features"]["blur_share"]["status"] == "invalid" and s["features"]["pitch_rms_deg"]["applied"]


def test_strip_removes_wild_copies_and_leaves_the_test_split(tmp_path):
    tr = _coco(tmp_path)
    held = tmp_path / "test"; held.mkdir()
    (held / "_annotations.coco.json").write_text('{"images":[{"id":1,"file_name":"held.jpg"}]}')
    wild.main([str(tmp_path), "--frac", "1"])
    assert _wild_images(tr)
    assert wild.main([str(tmp_path), "--strip"]) == 0
    assert _wild_images(tr) == []
    assert not (tmp_path / "wild.json").exists()
    assert json.loads((held / "_annotations.coco.json").read_text())["images"][0]["file_name"] == "held.jpg"
