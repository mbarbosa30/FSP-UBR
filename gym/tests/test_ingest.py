"""ingest_robot.py on tiny logs made inside the test: a ROS 2 bag (mcap and sqlite), a bare .mcap, a ROS 1 bag, an mp4."""
import json, math, os, subprocess, sys
import numpy as np
import pytest

GYM = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
rosbags = pytest.importorskip("rosbags")
from pathlib import Path
from rosbags.typesys import Stores, get_typestore


def frame(i, w=64, h=48, moving=True):
    a = np.full((h, w, 3), 40, np.uint8)
    x = (i * 6) % (w - 8) if moving else 10
    a[:, x:x + 8] = (250, 30, 30)
    return a


def write_ros2(path, storage="mcap", n=10, hz=10, moving=True, with_meta=True):
    from rosbags.rosbag2 import Writer, StoragePlugin
    ts = get_typestore(Stores.ROS2_HUMBLE); T = ts.types
    Header, Time = T["std_msgs/msg/Header"], T["builtin_interfaces/msg/Time"]
    with Writer(Path(path), version=9, storage_plugin=StoragePlugin.MCAP if storage == "mcap" else StoragePlugin.SQLITE3) as w:
        ci = w.add_connection("/front/color/image_raw", T["sensor_msgs/msg/Image"].__msgtype__, typestore=ts)
        if with_meta:
            cc = w.add_connection("/front/color/camera_info", T["sensor_msgs/msg/CameraInfo"].__msgtype__, typestore=ts)
            ct = w.add_connection("/tf_static", T["tf2_msgs/msg/TFMessage"].__msgtype__, typestore=ts)
            V, Q, TS, TF = T["geometry_msgs/msg/Vector3"], T["geometry_msgs/msg/Quaternion"], T["geometry_msgs/msg/TransformStamped"], T["geometry_msgs/msg/Transform"]
            def tr(parent, child, xyz, q=(0.0, 0.0, 0.0, 1.0)):
                return TS(header=Header(stamp=Time(sec=1, nanosec=0), frame_id=parent), child_frame_id=child, transform=TF(translation=V(x=xyz[0], y=xyz[1], z=xyz[2]), rotation=Q(x=q[0], y=q[1], z=q[2], w=q[3])))
            s = math.sin(math.radians(10) / 2); c = math.cos(math.radians(10) / 2)   # camera link pitched 10 deg down (about +y)
            msg = T["tf2_msgs/msg/TFMessage"](transforms=[tr("base_footprint", "base_link", (0, 0, 0.05)), tr("base_link", "cam_link", (0.2, 0, 0.14), (0.0, s, 0.0, c)),
                                                          tr("cam_link", "cam_optical", (0, 0, 0), (-0.5, 0.5, -0.5, 0.5))])
            w.write(ct, 1 * 10 ** 9, ts.serialize_cdr(msg, msg.__msgtype__))
            K = np.array([32.0, 0, 32, 0, 32.0, 24, 0, 0, 1], dtype=np.float64)
            info = T["sensor_msgs/msg/CameraInfo"](header=Header(stamp=Time(sec=1, nanosec=0), frame_id="cam_optical"), height=48, width=64, distortion_model="plumb_bob",
                                                   d=np.zeros(5), k=K, r=np.eye(3).ravel(), p=np.zeros(12), binning_x=0, binning_y=0,
                                                   roi=T["sensor_msgs/msg/RegionOfInterest"](x_offset=0, y_offset=0, height=0, width=0, do_rectify=False))
            w.write(cc, 1 * 10 ** 9, ts.serialize_cdr(info, info.__msgtype__))
        for i in range(n):
            t = 10 ** 9 * 100 + i * 10 ** 9 // hz
            m = T["sensor_msgs/msg/Image"](header=Header(stamp=Time(sec=t // 10 ** 9, nanosec=t % 10 ** 9), frame_id="cam_optical"), height=48, width=64,
                                           encoding="bgr8", is_bigendian=0, step=64 * 3, data=frame(i, moving=moving)[:, :, ::-1].copy().reshape(-1))
            w.write(ci, t, ts.serialize_cdr(m, m.__msgtype__))


def write_ros1(path, n=4):
    from rosbags.rosbag1 import Writer
    ts = get_typestore(Stores.ROS1_NOETIC); T = ts.types
    with Writer(Path(path)) as w:
        c = w.add_connection("/cam/image_raw", T["sensor_msgs/msg/Image"].__msgtype__, typestore=ts)
        for i in range(n):
            m = T["sensor_msgs/msg/Image"](header=T["std_msgs/msg/Header"](seq=i, stamp=T["builtin_interfaces/msg/Time"](sec=200 + i, nanosec=0), frame_id="cam"),
                                           height=48, width=64, encoding="rgb8", is_bigendian=0, step=192, data=frame(i).reshape(-1))
            w.write(c, (200 + i) * 10 ** 9, ts.serialize_ros1(m, m.__msgtype__))


def ingest(*args):
    r = subprocess.run([sys.executable, os.path.join(GYM, "ingest_robot.py"), *map(str, args)], capture_output=True, text=True, env=dict(os.environ))
    assert r.returncode == 0, r.stdout + r.stderr
    return r.stdout


def manifest(out):
    return [json.loads(l) for l in open(os.path.join(out, "all", "_manifest.jsonl"))]


def test_rosbag2_mcap_camera_info_tf_and_fps(tmp_path):
    write_ros2(tmp_path / "bag1", "mcap", n=10, hz=10)
    out = tmp_path / "ds"
    ingest(tmp_path / "bag1", "--out", out, "--fps", "2", "--robot-id", "r1")
    man = manifest(out)
    assert len(man) == 2   # 1 s of log at 10 Hz, sampled at 2 fps
    m = man[0]
    for k in ("source_sha256", "topic", "t_ns", "frame_index", "robot_id", "camera_profile", "clip", "session"):
        assert k in m
    assert m["topic"] == "/front/color/image_raw" and m["robot_id"] == "r1" and m["source_kind"] == "rosbag2" and m["label"] == "FIELD"
    assert [x["frame_index"] for x in man] == [0, 5]
    cam = m["camera"]
    assert cam["hfov"] == pytest.approx(90.0, abs=0.01)          # 2 atan(64 / (2*32))
    assert cam["cam_h"] == pytest.approx(0.19, abs=1e-3)         # 0.05 + 0.14 from TF
    assert cam["pitch_deg"] == pytest.approx(-10.0, abs=0.1)     # pitched down
    assert "TF in the log" in cam["status"]["cam_h"] and cam["hbin"] == "15-20cm"
    from PIL import Image
    px = np.asarray(Image.open(out / "all" / m["file"]))
    assert px[:, 2:6].mean(axis=(0, 1))[0] > 200 and px[:, 2:6].mean(axis=(0, 1))[2] < 80   # bgr8 decoded to red, not blue
    coco = json.load(open(out / "all" / "_annotations.coco.json"))
    assert len(coco["images"]) == 2 and coco["annotations"] == []
    card = json.load(open(out / "dataset_card.json"))
    assert card["source"] == "FIELD" and all(card["permission"][k] is None for k in ("owner", "consent", "retention"))
    assert card["provenance"]["sources"][0]["sha256"] == m["source_sha256"]
    tasks = json.load(open(out / "labelling" / "label_studio_tasks.json"))
    assert len(tasks) == 2 and tasks[0]["data"]["image"].endswith(m["file"]) and "predictions" not in tasks[0]
    assert (out / "fsp-manifest-ingest.json").exists() and (out / "ingest.link.json").exists()
    import provenance
    assert provenance.chain_verify()[0]


def test_unknown_camera_values_stay_null_not_guessed(tmp_path):
    write_ros2(tmp_path / "bag2", "sqlite3", n=3, with_meta=False)
    out = tmp_path / "ds"
    ingest(tmp_path / "bag2", "--out", out, "--fps", "0", "--camera-profile", "ugv-a")
    cam = manifest(out)[0]["camera"]
    assert cam["cam_h"] is None and cam["pitch_deg"] is None and cam["hfov"] is None
    assert cam["status"]["cam_h"].startswith("unknown") and cam["width"] == 64
    assert manifest(out)[0]["camera_profile"] == "ugv-a"


def test_min_motion_drops_static_frames_and_reingest_is_idempotent(tmp_path):
    write_ros2(tmp_path / "static", "mcap", n=8, moving=False, with_meta=False)
    write_ros2(tmp_path / "moving", "mcap", n=8, moving=True, with_meta=False)
    out = tmp_path / "ds"
    ingest(tmp_path / "static", tmp_path / "moving", "--out", out, "--fps", "0", "--min-motion", "2")
    man = manifest(out)
    by = {}
    for m in man:
        by.setdefault(m["clip"].split("-")[0], []).append(m)
    assert len(by["static"]) == 1 and len(by["moving"]) == 8
    s = ingest(tmp_path / "static", tmp_path / "moving", "--out", out, "--fps", "0", "--min-motion", "2")
    assert "already ingested" in s and len(manifest(out)) == len(man)


def test_bare_mcap_and_ros1_bag(tmp_path):
    write_ros2(tmp_path / "b", "mcap", n=4, with_meta=False)
    bare = next((tmp_path / "b").glob("*.mcap"))
    lone = tmp_path / "lone"; lone.mkdir(); os.rename(bare, lone / "drive.mcap")
    write_ros1(tmp_path / "old.bag")
    out = tmp_path / "ds"
    ingest(lone / "drive.mcap", tmp_path / "old.bag", "--out", out, "--fps", "0")
    kinds = sorted({m["source_kind"] for m in manifest(out)})
    assert kinds == ["mcap", "ros1"] and len(manifest(out)) == 8


def test_topic_must_be_chosen_when_ambiguous(tmp_path):
    from rosbags.rosbag2 import Writer
    ts = get_typestore(Stores.ROS2_HUMBLE); T = ts.types
    with Writer(tmp_path / "two", version=9) as w:
        for tp in ("/a/image", "/b/image"):
            c = w.add_connection(tp, T["sensor_msgs/msg/Image"].__msgtype__, typestore=ts)
            m = T["sensor_msgs/msg/Image"](header=T["std_msgs/msg/Header"](stamp=T["builtin_interfaces/msg/Time"](sec=5, nanosec=0), frame_id="c"), height=48, width=64,
                                           encoding="rgb8", is_bigendian=0, step=192, data=frame(0).reshape(-1))
            w.write(c, 5 * 10 ** 9, ts.serialize_cdr(m, m.__msgtype__))
    r = subprocess.run([sys.executable, os.path.join(GYM, "ingest_robot.py"), str(tmp_path / "two"), "--out", str(tmp_path / "ds")], capture_output=True, text=True)
    assert r.returncode != 0 and "--topic" in (r.stdout + r.stderr)
    ingest(tmp_path / "two", "--out", tmp_path / "ds", "--topic", "/b/image", "--fps", "0")
    assert {m["topic"] for m in manifest(tmp_path / "ds")} == {"/b/image"}


def test_video_with_sidecar(tmp_path):
    cv2 = pytest.importorskip("cv2")
    p = str(tmp_path / "rover.mp4")
    vw = cv2.VideoWriter(p, cv2.VideoWriter_fourcc(*"mp4v"), 10, (64, 48))
    for i in range(20):
        vw.write(frame(i)[:, :, ::-1].copy())
    vw.release()
    json.dump({"robot_id": "rover-7", "session": "2026-12-01-am", "camera_profile": "video", "start_time": "2026-12-01T10:00:00Z", "h_m": 0.3,
               "camera_info": {"width": 64, "height": 48, "K": [40, 0, 32, 0, 40, 24, 0, 0, 1]}}, open(tmp_path / "rover.camera.json", "w"))
    out = tmp_path / "ds"
    ingest(p, "--out", out, "--fps", "5")
    man = manifest(out)
    assert len(man) == 10 and man[0]["robot_id"] == "rover-7" and man[0]["session"] == "2026-12-01-am"
    assert man[0]["t_iso"].startswith("2026-12-01T10:00:00") and man[1]["frame_index"] == 2
    assert man[0]["camera"]["cam_h"] == 0.3 and man[0]["camera"]["status"]["cam_h"] == "sidecar"
    assert man[0]["camera"]["hfov"] == pytest.approx(math.degrees(2 * math.atan(64 / 80)), abs=0.01)
