# FSP × UBR stack: integration spec (summary copy)

The live, canonical spec is at https://claude.ai/artifact/9AJnWKV7mdBhgCJsGjq27s. This file summarises it as of 3 December 2026.

## Purpose and scope

FSP is a patrol-intelligence layer and test bench for the UBR stack. It plugs in at three optional points: site twins and adversarial scenarios beside the UBR Simulator; sim-in-the-loop for the UBR Brain through an optional ROS 2 bridge, for lab tests only; and versioned records of every event and operator decision for the UBR Station, through a JSON alert adapter that is planned and not yet built. Out of scope: firmware, motor control, the Station UI, any cloud service.

## Interfaces (optional ROS 2 bridge, simulator side, for lab tests)

| Direction | Topic | Type | Rate |
| --- | --- | --- | --- |
| FSP → UBR | `/fsp/events` | `std_msgs/String` (JSON `fsp.event/0.1`) | per event |
| FSP → UBR | `/fsp/scenario` | `std_msgs/String` (JSON `fsp.scenario/0.2`) | per scene |
| FSP → UBR | `/fsp/{ugv1,ugv2,uav1,hum1}/pose` | `geometry_msgs/PoseStamped` | 2 Hz |
| FSP → UBR | `/fsp/ugv1/scan` | `sensor_msgs/LaserScan` | 5 Hz |
| FSP → UBR | `/fsp/ugv1/imu`, `/fsp/ugv1/odom` | `sensor_msgs/Imu`, `nav_msgs/Odometry` | 10 Hz |
| FSP → UBR | `/fsp/ugv1/fix` | `sensor_msgs/NavSatFix` | 1 Hz |
| FSP → UBR | `/tf`, `/diagnostics` | `tf2_msgs/TFMessage`, `diagnostic_msgs/DiagnosticArray` | 10 Hz, 2 Hz |
| Robot brain → FSP (lab) | `/fsp/ugv1/cmd_vel` | `geometry_msgs/Twist` | ≥ 2 Hz, 0.5 s watchdog |
| Robot brain → FSP (lab) | `/fsp/brain/decision` | `std_msgs/String` | per decision |

Frame `fsp_site`: x east, y north, z up, metres. `ugv1/base_link` follows REP 103. Next step: a native node (rclpy or Zenoh) streaming images and point clouds.

## Data contracts

`fsp.event/0.1`, `fsp.pose/0.1`, `fsp.scenario/0.2` (seed, randomisation, planted changes, sensor and radio models), `fsp.episode/0.1` (JSON Lines ending in `fsp.summary/0.1`), `fsp.imu/0.1`, `fsp.odom/0.1`, `fsp.gnss/0.1`, `fsp.link/0.1`, and the dataset records `fsp.camera/0.1`, `fsp.boxes/0.1`, `fsp.lidar/0.1`, `fsp.classes/0.1`. Episodes download as a zip with both JSON Schemas.

## Training data and sensor models

Seeded randomisation of conditions, clutter, wildlife, planted changes and sensor faults; per-frame RGB, depth, masks, boxes, change masks and labelled KITTI-style LiDAR; `load_fsp.py`. Planning-grade models for LiDAR materials, IMU, odometry, GNSS (multipath, jamming, spoofing) and a 2.45 GHz radio link with SINR tiers, relay and queue.

## Privacy and compliance by design

Raw data stays on the robot; nothing leaves the site. No biometrics; audio off in Portugal without CNPD authorisation; retention at most 30 days in Portugal (72 h recommended); no ML in safety functions; every artefact signed; SBOM, AI-BOM and 24-hour incident reporting ready.

## Loop and gates

Patrol → notice → label → rehearse → train → prove → ship. A recall channel (audits of quiet clips, red-team walks, seeded intrusions) guards against silent misses. Labels record what was seen and whether it warranted an alert. Gates use paired seeds, sequential stopping, multiple-metric correction and confidence intervals on the quantised Jetson build. Rule-of-three minimums: 59 / 299 clean intrusions for ≥95% / ≥99% detection, ~300 km for < 0.1 collisions per 10 km, 6 clean nights for ≤ 0.5 false alerts per night. A red-team gate fails on any rise in attack success, including printed-text injection.

## Metrics

Detection rate, false alerts per night, time to verify, longest unwatched spot, position error without GPS, closed-loop collisions per 10 km, energy per km.

## Open questions for UBR

ROS 2 distribution and middleware; topics and test-mode `cmd_vel`; which model runs in the Brain (Gemma 4 E4B, Cosmos or both) and on which Jetson; the UBR Simulator's engine; what the Station stores per event; the first site; sensor and radio hardware; perception classes; Portuguese security licence and audio authorisation; which sites, sensors and services are real today.
