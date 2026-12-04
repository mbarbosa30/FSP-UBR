"""FSP edge: shadow sidecar, event recorder, signed store, uploader and OTA for a robot's Jetson.

Everything here runs on a laptop with no ROS and no GPU. Design and decisions: docs/edge-shadow-ota.md.

Hard rules (see the design doc, ADR-1):
  * the sidecar never publishes to a control or alert path (it has no publisher at all);
  * it only reads frames, and writes to its own folder;
  * a kill switch file stops it within one frame.
"""
__version__ = "0.1.0"
