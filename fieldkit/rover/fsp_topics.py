"""Reads `ros2 topic list -t` on stdin, prints the topics to record (space-separated), picked by message type.

Env: FSP_RAW_IMAGES=1 adds raw sensor_msgs/Image; FSP_TOPICS_EXTRA adds topics; FSP_TOPICS_EXCLUDE (regex) removes topics.
"""
import os, re, sys

KEEP = {   # message types worth recording for training (README: what goes in the bag)
    "nav_msgs/msg/Odometry", "sensor_msgs/msg/JointState", "sensor_msgs/msg/Imu", "geometry_msgs/msg/Twist", "geometry_msgs/msg/TwistStamped",
    "sensor_msgs/msg/BatteryState", "tf2_msgs/msg/TFMessage", "sensor_msgs/msg/PointCloud2", "sensor_msgs/msg/LaserScan", "sensor_msgs/msg/Range",
    "sensor_msgs/msg/CompressedImage", "sensor_msgs/msg/CameraInfo", "sensor_msgs/msg/NavSatFix", "diagnostic_msgs/msg/DiagnosticArray",
    "rcl_interfaces/msg/Log", "sensor_msgs/msg/Temperature", "sensor_msgs/msg/MagneticField", "geometry_msgs/msg/PoseStamped",
    "geometry_msgs/msg/PoseWithCovarianceStamped", "nav_msgs/msg/Path",
}
NAME = re.compile(r"(state|status|battery|power|odom|imu|radar|range|alert|event|mode|goal|route|patrol|mission|cmd_vel)", re.I)   # custom types kept by name
DROP = re.compile(r"(parameter_events|/_|/rosout_agg|/clock$)")


HEAVY = {"sensor_msgs/msg/PointCloud2", "sensor_msgs/msg/CompressedImage", "sensor_msgs/msg/Image"}   # kept in the RAM ring, saved as clips


def main():
    part = sys.argv[1] if len(sys.argv) > 1 else "all"   # spine | heavy | all
    raw = os.environ.get("FSP_RAW_IMAGES", "0") == "1"; excl = os.environ.get("FSP_TOPICS_EXCLUDE") or None
    out = []
    for line in sys.stdin:
        m = re.match(r"\s*(\S+)\s+\[(.+?)\]", line)
        if not m:
            continue
        t, types = m.group(1), [x.strip() for x in m.group(2).split(",")]
        if DROP.search(t) or (excl and re.search(excl, t)):
            continue
        std = any(x in KEEP for x in types); img = "sensor_msgs/msg/Image" in types
        custom = not any(x.startswith(("std_msgs/", "sensor_msgs/", "geometry_msgs/", "nav_msgs/", "tf2_msgs/", "diagnostic_msgs/", "rcl_interfaces/", "visualization_msgs/")) for x in types)
        if std or (img and raw) or (custom and NAME.search(t)):
            heavy = any(x in HEAVY for x in types)
            if part == "all" or (part == "heavy") == heavy:
                out.append(t)
    if part != "heavy":
        out += [t for t in (os.environ.get("FSP_TOPICS_EXTRA") or "").split() if t not in out]
    print(" ".join(sorted(set(out))))


if __name__ == "__main__":
    main()
