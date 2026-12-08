"""Regression tests: camera variants of one rendered scene must never cross dataset splits."""
import os
import sys
GYM = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, GYM)
from fsp_to_coco import scene_identity, split_of


def test_scene_identity_ignores_camera_profile_and_capture_filename():
    sc = {"site": "port", "seed": 41, "scenario": "substation"}
    a = scene_identity(sc, "port-seed41-low-025-rgbd")
    b = scene_identity(sc, "port-seed41-ugv-a")
    assert a == b
    assert split_of(a) == split_of(b)


def test_profile_holdout_moves_all_views_of_target_scene_to_test():
    target_scene = scene_identity({"site": "port", "seed": 41}, "target")
    assert split_of(target_scene, test_profile="ugv-a", heldout_scenes={target_scene}) == "test"


def test_scene_identity_fails_closed_without_site_and_seed():
    import pytest
    with pytest.raises(ValueError, match="site and seed"):
        scene_identity({"site": "port"}, "legacy-capture")
