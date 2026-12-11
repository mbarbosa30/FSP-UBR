"""Field noise is a training bed. It never enters the splits that judge the ear."""
import json
import os

import numpy as np

from fsp_audio import data as D, scenes as Z


def _bank(tmp_path):
    bank = tmp_path / "noise"
    scene = bank / "PARK"
    scene.mkdir(parents=True)
    y = (np.random.default_rng(0).standard_normal(16000 * 4) * 1000).astype(np.int16)
    np.save(scene / "000.npy", y)
    json.dump({"license": "CC BY-SA 3.0", "citation": "test", "clips": [{"file": "PARK/000.npy", "scene": "PARK"}]},
              open(bank / "index.json", "w"))
    return str(bank)


def test_field_noise_does_not_create_an_event(tmp_path):
    bank = _bank(tmp_path)
    _x, man, lab = Z.make_clip(3, 2.0, "background", engine="freefield", noise_bank=bank, noise_share=1.0)
    assert any(b.get("name") == "field_noise" and b.get("source") == "demand:PARK" for b in man["beds"])
    assert int(lab["active"].sum()) == 0


def test_field_noise_is_training_only(tmp_path):
    bank = _bank(tmp_path)
    root = str(tmp_path / "data")
    tr = D.render_split(root, "train", 4, 2.0, 1.0, engine="freefield", workers=1, noise_bank=bank, noise_share=1.0)
    assert tr["field_noise_clips"] == 4 and tr["config"]["noise_share"] == 1.0
    va = D.render_split(root, "val", 2, 2.0, 0.0, engine="freefield", workers=1, noise_bank=bank, noise_share=1.0)
    assert "noise_share" not in va["config"] and "field_noise_clips" not in va


def test_a_cut_scene_is_kept(tmp_path):
    from fsp_audio import demand
    scene = tmp_path / "NPARK"
    scene.mkdir()
    np.save(scene / "000.npy", np.zeros(8, np.int16))
    kept = demand.kept_clips(str(tmp_path), "NPARK")
    assert kept == [{"file": os.path.join("NPARK", "000.npy"), "scene": "NPARK", "seconds": 20.0, "channel": 1}]
    assert demand.kept_clips(str(tmp_path), "NO_SUCH") == []


def test_training_noise_module_does_not_name_the_test_corpus():
    here = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    text = open(os.path.join(here, "demand.py")).read().lower()
    assert "musan" not in text
