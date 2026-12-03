# Simulation, Digital Twins and Synthetic Data for Outdoor Patrol/Security Robots (state of play, December 2026)

Scope note: the research covered about 55 searches and fetches. Primary sources were NVIDIA docs, release notes and blogs, arXiv abstracts, ITU, ASAM, Open Robotics Discourse and GitHub release pages. Several arXiv items were read at abstract level only, so their headline numbers were not available; this is flagged in each case. Where a page gave day and month but no year, the year is marked as inferred.

---

## 1. NVIDIA stack 2025–2026: Isaac Sim, Isaac Lab, Replicator, OpenUSD, Cosmos, NuRec, Mega, RTX sensors

### Takeaway
As of late 2026 the NVIDIA stack consists of:
- Isaac Sim 6.2 (Kit 110.4, Newton 1.6.1 physics alongside PhysX, Replicator 1.13.38).
- Isaac Lab 3.0 beta, which has a "kit-less" Newton backend.
- Cosmos 3 (Super/Nano, launched 31 May 2026). It supersedes Predict 2.5, Transfer 2.5 and Reason 2.
- NuRec, a Gaussian-splat reconstruction service delivered as USDZ and consumed via gRPC by Isaac Sim and CARLA.

The practical path from a real-site scan to a twin is: photos or LiDAR, then COLMAP/SfM, then 3DGRUT (3DGUT) training, then USDZ export, then loading in Isaac Sim. A collision/ground mesh has to be added separately. Cosmos Transfer can then add weather and lighting variation. All of this needs RTX GPUs with RT cores (minimum RTX 4080 16 GB; A100/H100 are not supported).

### Cited Findings

**Isaac Sim versions and requirements**
- Isaac Sim 6.2.0 release notes:
  - Kit SDK 110.4.0 (up from 110.3.0); Newton 1.6.1, MuJoCo / MuJoCo-Warp 3.12.0, Warp 1.17.0; Replicator 1.13.38; Isaac Teleop 1.4.145.
  - Cortex removed.
  - Bundled Windows ROS 2 Humble and Jazzy packages updated (to 1 Oct 2026 builds); Isaac ROS 5.0 compatibility documented.
  - Ubuntu 22.04 still supported but planned for removal.
  - The page was last updated 14 Oct 2026.
  - Source: [Isaac Sim 6.2.0 release notes](https://docs.isaacsim.omniverse.nvidia.com/6.2.0/overview/release_notes.html)
- Isaac Sim 6.2 sensor and NuRec changes:
  - `RtxCamera` can wrap multiple camera prims.
  - `TiledCameraSensor` accepts `tick_rate`.
  - New zero-copy `get_sensor_reading_view()`.
  - A LiDAR JSON converter fix for multiple emitter states.
  - NuRec replay now honours requested RGB and depth flags rather than forcing RGB-only.
  - gsplat converter bumped 0.1.16 → 0.1.26.
  - Source: [Isaac Sim 6.2.0 release notes](https://docs.isaacsim.omniverse.nvidia.com/6.2.0/overview/release_notes.html)
- Isaac Sim 6.0.0 GA (page last updated 5 Jun 2026):
  - Kit 110.0.0 → 110.1.1.
  - Experimental Newton physics; the ROS 2 Bridge and OmniGraph work with both PhysX and Newton.
  - New experimental sensor APIs, a structured-light camera API, RTX Acoustic (ultrasonic) and a physics Raycast sensor.
  - "Multitick rendering" lets cameras and RTX LiDARs run on physics-driven schedules.
  - Docker Compose WebRTC streaming, multiple parallel instances, DGX Spark support.
  - Deprecated: `isaacsim.replicator.domain_randomization` and `isaacsim.replicator.mobility_gen`. Removed: `isaacsim.replicator.scene_blox` and JSON-config RTX cameras.
  - Source: [Isaac Sim 6.0.0 release notes](https://docs.isaacsim.omniverse.nvidia.com/6.0.0/overview/release_notes.html)
- Isaac Sim licensing: the 6.0 release notes link to the "NVIDIA Isaac Sim License", the "Isaac Sim Additional Software and Materials License" and the "Omniverse License Agreement". The notes do not state Apache-2.0. A GitHub releases page exists at isaac-sim/IsaacSim. — [Isaac Sim 6.0.0 release notes](https://docs.isaacsim.omniverse.nvidia.com/6.0.0/overview/release_notes.html); [GitHub releases](https://github.com/isaac-sim/IsaacSim/releases)
- Isaac Sim 6.2 hardware requirements:

  | Tier | GPU | VRAM | RAM | CPU cores |
  |---|---|---|---|---|
  | Minimum | RTX 4080 | 16 GB | 32 GB | 4 |
  | Good | RTX 5080 | 16 GB | 64 GB | 8 |
  | Ideal | RTX PRO 6000 Blackwell | 48 GB | 64 GB | 16 |

  - Driver: Linux 595.58.03 / Windows 595.97.
  - "GPUs without RT Cores (A100, H100) are not supported."
  - GPUs with <16 GB may struggle with scenes rendering >16 MP per frame.
  - aarch64 is supported only on DGX Spark.
  - Windows 10 is not supported; the container is Linux-only.
  - Source: [Isaac Sim 6.2 requirements](https://docs.isaacsim.omniverse.nvidia.com/6.2.0/installation/requirements.html)
- A June 2026 survey paper on Isaac Sim (arXiv 2606.03551) reviews applications across five domains. The abstract has no benchmark numbers. — [arXiv 2606.03551](https://arxiv.org/abs/2606.03551)

**Isaac Lab**

| Isaac Lab version | Built on / compatible with |
|---|---|
| v2.2.0 | Isaac Sim 5.0 |
| v2.3.0 | Isaac Sim 5.1 (v2.3.2 is the final release on the main branch) |
| v3.0.0-beta | Isaac Sim 6.0 |
| v3.0.0-beta2.patch1 | Isaac Sim 6.0.1 |

- What Isaac Lab 3.0 beta adds:
  - An `isaaclab_newton` extension that runs without Isaac Sim ("kit-less"), using MuJoCo-Warp/XPBD/Featherstone with CUDA-graph stepping.
  - Multi-backend dispatch (PhysX default, or Newton) and renderers Isaac RTX, OVRTX and Newton Warp.
- Beta 2 adds:
  - A ray-caster, IMU/PVA and contact sensors on Newton.
  - MJWarp presets for navigation and Spot.
  - `isaaclab_ppisp`, a camera image-signal-processing pipeline converting HDR output to LDR camera images.
- The notes give no release dates.
- Source: [Isaac Lab release notes](https://docs.nvidia.com/isaaclab/references/release-notes)

**RTX sensors (Isaac Sim 6.x)**
- RTX sensors use the RTX Sensor SDK to model material interactions in visual and non-visual spectra:
  - RTX LiDAR models returns from transparent and reflective surfaces.
  - RTX Radar accounts for material emissivity and reflectivity in the radio spectrum.
  - Classes: `Lidar`, `Radar`, `Acoustic`.
  - Source: [Isaac Sim 6.2 RTX Sensors](https://docs.isaacsim.omniverse.nvidia.com/6.2.0/sensors/isaacsim_sensors_rtx.html)
- Known limitations:
  - **Multi-echo is broken in 6.0/6.1:** `echoId` is always 0 even for multi-echo profiles, and there is no workaround.
  - LiDAR motion compensation and Radar Doppler both require "Motion BVH". It is off by default and "significantly increases VRAM use and rendering time".
  - Rotating-LiDAR "dragging" artifacts appear when the rotation rate is slower than the frame rate.
  - Source: [Isaac Sim 6.2 RTX Sensors](https://docs.isaacsim.omniverse.nvidia.com/6.2.0/sensors/isaacsim_sensors_rtx.html)
- Non-visual materials:
  - Enabled via `--/rtx/materialDb/nonVisualMaterialCSV/enabled`.
  - USD attribute prefix `omni:simready:nonvisual`.
  - Source: [Isaac Sim 6.2 RTX Sensors](https://docs.isaacsim.omniverse.nvidia.com/6.2.0/sensors/isaacsim_sensors_rtx.html)
- Output and post-processing:
  - LiDAR/Radar/Acoustic output a `GenericModelOutput` (GMO) AOV with aux levels NONE/BASIC/EXTRA/FULL.
  - **Sensor Processing Graphs (SPG)** run custom CUDA kernels (`.cu` + `.cu.lua`) as post-processing on sensor AOVs "to model effects RTX Sensor doesn't support". This is the hook for custom weather and noise models.
  - LiDAR can publish ROS 2 `PointCloud2` / `LaserScan`.
  - Source: [Isaac Sim 6.2 RTX Sensors](https://docs.isaacsim.omniverse.nvidia.com/6.2.0/sensors/isaacsim_sensors_rtx.html)
- A forum thread discusses RTX LiDAR interacting with non-visual materials. — [NVIDIA forum](https://forums.developer.nvidia.com/t/isaac-sim-rtx-lidar-sensor-interacting-with-non-visual-materials/351863)

**Cosmos world foundation models**
- Cosmos 3 (announced 31 May 2026, GTC Taipei):
  - A single "omnimodel" (mixture-of-transformers: a reasoning transformer feeds a generation transformer) unifying vision reasoning, world generation and action prediction.
  - Inputs and outputs: text, images, video, ambient sound and action trajectories.
  - Variants: **Cosmos 3 Super** (highest physics accuracy, for post-training robotics/AV models), **Cosmos 3 Nano** (fast) and **Cosmos 3 Edge** (real-time edge inference, "coming soon").
  - Available on Hugging Face, build.nvidia.com, Diffusers and as NIM. Parameter counts, licence and resolution were not stated.
  - Named vision-AI-agent adopters include Milestone Systems, Linker Vision, Centific, Fogsphere and Yuan.
  - New datasets were announced, including "warehouse safety", and agent skills for neural scene reconstruction and video augmentation.
  - Source: [NVIDIA newsroom, Cosmos 3](https://nvidianews.nvidia.com/news/nvidia-launches-cosmos-3-the-open-frontier-foundation-model-for-physical-ai)
- Cosmos-Transfer2.5:
  - Released 6 Oct 2025, with updated 2B checkpoints for blur/depth/segmentation/edge on 12 Dec 2025. Image2Image arrived on 19 Dec 2025 and a Distilled Edge model on 23 Feb 2026.
  - Controls: depth, edge, blur, segmentation. Variants: robot multiview and AV "auto-multiview".
  - Code is Apache-2.0; weights are under the NVIDIA Open Model License.
  - The repo "is no longer under active development" and points to Cosmos 3.
  - Source: [cosmos-transfer2.5 GitHub](https://github.com/nvidia-cosmos/cosmos-transfer2.5)
- Transfer2.5-2B compared with Transfer1-7B (paper arXiv 2511.00062):
  - 3.5× smaller.
  - Control alignment: Edge F1 0.49 vs 0.38; depth si-RMSE 0.70 vs 0.76; seg mIoU 0.75 vs 0.73.
  - AV multiview: FVD-StyleGAN 24.2 vs 56.6, FID 20.0 vs 22.6, cuboid-detection LET-AP 0.394 vs 0.243 (~60% higher). Temporal and cross-camera Sampson errors are worse than Transfer1 (TSE 1.246 vs 1.017; real video 1.193).
  - **Sim-to-real robot policy (30 trials):** base 1/30, standard augmentation 5/30, Transfer2.5 augmentation **24/30 (80%)**.
  - Inputs can come "from a physics simulator such as NVIDIA IsaacSim".
  - Source: [Cosmos-Transfer2.5 project page](https://research.nvidia.com/labs/cosmos-lab/cosmos-transfer2.5)
- Cosmos-Predict2.5:
  - 2B and 14B sizes; one flow-based Text2World/Image2World/Video2World model trained on ~200M clips, using Cosmos-Reason1 as text encoder.
  - Variants: 7-camera AV multiview, 3-camera robot multiview and action-conditioned.
  - Results: PAI-Bench Text2World 0.768 (2B and 14B post-trained) vs Wan2.2-A14B 0.769. AV multiview FID 12.1 vs 25.3 (Predict1-7B). Action-conditioned PSNR 24.95 vs 21.14.
  - NVIDIA Open Model License.
  - Source: [Cosmos-Predict2.5 page](https://research.nvidia.com/labs/cosmos-lab/cosmos-predict2.5)
- CES 2026 announcements:
  - **Cosmos Reason 2**: 2B and 8B sizes, up to 256K-token context, and 2D/3D point localisation and trajectory outputs.
  - Predict 2.5 and Transfer 2.5-2B were highlighted.
  - GR00T N1.6 is integrated with Cosmos Reason.
  - Source: [NVIDIA forum, CES 2026 Cosmos](https://forums.developer.nvidia.com/t/nvidia-cosmos-announcements-at-ces-2026/356629)
- The Cosmos release notes list version 2.2, which added Cosmos-Reason2, and docs families for Cosmos 3, Predict2.5/2, Transfer2.5/1 and Reason1/2. — [Cosmos release notes](https://docs.nvidia.com/cosmos/latest/release_notes.html)

**NuRec / Gaussian-splat site twins**
- What NuRec is:
  - "Agent-friendly 3D Gaussian splatting libraries" that reconstruct camera or LiDAR data into OpenUSD, rendered with open-source gsplat and served over gRPC.
  - Inputs use the open **NCore** data standard.
  - **Harmonizer/Fixer** (Cosmos-based) corrects artifacts, lighting and shadows ([HF nvidia/Fixer](https://huggingface.co/nvidia/Fixer)). **Asset Harvester** removes objects from reconstructions for reuse.
  - Supported in Isaac Sim, AlpaSim and CARLA. A "World Labs Marble" + Isaac Sim blog is listed in the starter kit.
  - Source: [NuRec developer page](https://developer.nvidia.com/omniverse/nurec)
- NuRec output: a USDZ containing a USD scene, the trained checkpoint and trajectory JSON (OpenDRIVE optional). It is rendered via gRPC from Kit/Isaac Sim through `OmniNuRecVolumeAPI`, with the Harmonizer as post-processing. — [NuRec docs](https://docs.nvidia.com/nurec/index.html)
- Capture-to-twin recipe (NVIDIA blog, 11 Aug 2025):

  | Step | Recipe |
  |---|---|
  | Capture | ~100 photos from all angles with good overlap; example settings f/8, ≥1/100 s, ~18 mm |
  | COLMAP | PINHOLE model, max image size 2000, exhaustive GPU matcher |
  | Train | 3DGRUT `apps/colmap_3dgut_mcmc.yaml` |
  | Export | `export_usdz.enabled=true`, `apply_normalizing_transform=true` |
  | Load | Isaac Sim 5.0 |
  | Physics | Add a ground-plane mesh and physics for mobility |
  | Augment | Cosmos Transfer-1 distilled from 70 diffusion steps to give "under 30 seconds" generation |

  No training iteration counts, hardware or timings were given. — [NVIDIA blog](https://developer.nvidia.com/blog/how-to-instantly-render-real-world-scenes-in-interactive-simulation)
- NuRec reached GA on NGC in March 2026. NuRec 26.04 is integrated in CARLA 1.0, and NuRec 26.10 release notes exist. — [Radiance Fields](https://radiancefields.com/carla-1-0-adds-nvidia-nurec-26-04-support); [NuRec 26.10 notes](https://docs.nvidia.com/nurec/release-notes/_includes/26-10.html)

**Mega Omniverse Blueprint (fleet twins)**
- Published 31 Mar 2025. Components:
  - Fleet manager connected via **VDA5050**.
  - Robot brains as containers with ROS 2 actuation and sensor interfaces.
  - World Simulator (an OpenUSD stage).
  - **Sensor RTX** rendering camera/radar/LiDAR on NVIDIA Cloud Functions, fed to robots over gRPC → ROS 2.
  - A Scheduler that "models latencies, handles multi-rate execution".
  - No robot counts or hardware were given.
  - Source: [NVIDIA blog, Mega](https://developer.nvidia.com/blog/simulating-robots-in-industrial-facility-digital-twins/); [build.nvidia.com blueprint card](https://build.nvidia.com/nvidia/mega-multi-robot-fleets-for-industrial-automation/blueprintcard)

### Inferences
- **Hardware for UBR:** the RT-core requirement and the 16 GB minimum mean UBR's Isaac Sim must run on RTX/L-class/RTX PRO GPUs, not A100/H100 training nodes. FSP's browser simulator is the only part of "one scenario, two renderers" that runs on commodity hardware.
- **Isaac's multi-echo gap is FSP's opportunity:** with `echoId` broken in 6.0/6.1, FSP's own multi-echo/intensity LiDAR model may be more complete than Isaac's out of the box. The shared data contract should still carry an echo index so it lines up once NVIDIA fixes it.
- **Use Cosmos 3 for new work:** NVIDIA is consolidating on Cosmos 3 and the Transfer2.5 repo is in maintenance. New integrations should target Cosmos 3 (Nano for throughput) while using Transfer2.5's documented control modalities (depth/seg/edge/blur) as the stable contract.
- **Splats give visuals, not physics:** a site twin from NuRec gives photoreal visuals but no physics semantics. Collision meshes, semantic classes and non-visual material tags must be authored separately. This is exactly the metadata FSP already holds (per-class reflectivity, semantic IDs).

### Gaps
- Exact Isaac Sim 5.1 / 6.0 / 6.1 / 6.2 release dates, and the Python and OpenUSD versions, were not on the pages fetched.
- Whether Isaac Sim's open-source GitHub code is Apache-2.0 (as widely reported for 5.0) versus the binary under the NVIDIA Isaac Sim License was not confirmed in this session.
- Cosmos 3 parameter counts, resolutions and licence were not published on the newsroom page. Transfer2.5 resolution, fps, VRAM and inference time were not stated on the pages read.
- No NVIDIA source found gives NuRec capture guidance for large outdoor sites (hectares, multi-session, LiDAR-anchored), or training time and VRAM.
- RTX LiDAR beam-divergence, intensity and weather modelling details are on separate pages not fetched. No native thermal/LWIR sensor was found in Isaac Sim docs during this session; this is unverified either way.
- Isaac Sim's thermal or event-camera support, and Replicator's current DR API after the 6.0 deprecation of `isaacsim.replicator.domain_randomization`, were not verified.

---

## 2. Other simulators relevant to outdoor robots (Gazebo, CARLA, AirSim successors, MuJoCo/Genesis/ManiSkill/Habitat, neural closed-loop sims)

### Takeaway
The outdoor and mobile-robot simulators that matter in 2026:
- **Gazebo Jetty** is the ROS-native LTS baseline, supported to 2030. It offers Zenoh transport and the ROS `simulation_interfaces` standard.
- **CARLA 1.0** (Unreal 5.8 fork, Nov 2026) is now a hybrid neural/raster simulator. It has NuRec splat scenes, neural LiDAR and Scenic scenarios.
- **Isaac Sim/Lab** is the RTX/GPU-physics option.
- **GPU-parallel physics simulators** (Genesis, MuJoCo-Warp/Newton, ManiSkill3) target locomotion and manipulation RL rather than perception-heavy patrol.
- **Neural closed-loop evaluation** (HUGSIM, NAVSIM pseudo-simulation) is AV-centric but its methods transfer to patrol.

No dedicated public security-patrol simulator was found. Published patrol and mobile-robot work uses Isaac Sim and Gazebo.

### Cited Findings
- **Gazebo Jetty** (10th major release):
  - Announced 30 Sep 2025; LTS, supported to Sep 2030; Ubuntu 24.04.
  - Zenoh transport option (`GZ_TRANSPORT_IMPLEMENTATION=zenoh`).
  - Support for the community ROS `simulation_interfaces` standard "to ease switching between simulators".
  - Occupancy-grid export for Nav2, LookupWheelSlip (texture colour → friction), Qt6 GUI.
  - Next release: Gazebo **Kura** (short-term), slated for Sep 2026.
  - Source: [Open Robotics Discourse](https://discourse.openrobotics.org/t/gazebo-jetty-released/50349)
- **CARLA 1.0** (article 17 Nov 2026):
  - Engine: moves from UE 5.5 to UE **5.8** (own fork). 0.9.16 (UE 4.26) was the first NuRec-enabled release and is now called obsolete.
  - NuRec scenario: a USDZ with neural scene, actor tracks and OpenDRIVE. Frames and LiDAR sweeps come over gRPC, with all cameras due in a tick batched into one round trip.
  - Neural LiDAR models **Pandar128 / AT128**. CARLA actors are composited through new ray-traced lens cameras with distance-AOV occlusion and recorded-sky lighting.
  - Ships **five Scenic scenarios**.
  - Gated NVIDIA PhysicalAI-AV-NuRec dataset, ~**1.5 TB**.
  - Adds Cosmos and DLSS 4.5 support. Platforms: Ubuntu 22.04/24.04, Windows 11, Docker.
  - Source: [Radiance Fields on CARLA 1.0](https://radiancefields.com/carla-1-0-adds-nvidia-nurec-26-04-support)
- Earlier CARLA releases: 0.10.0 (first UE5 release, 19 Dec 2024) and 0.9.16 (16 Sep 2025, NuRec integration documented). — [CARLA 0.10.0](https://carla.org/2024/12/19/release-0.10.0); [CARLA 0.9.16](https://carla.org/2025/09/16/release-0.9.16); [CARLA NuRec docs](https://carla.readthedocs.io/en/latest/nvidia_nurec/)
- **HUGSIM**: "A Real-Time, Photo-Realistic and Closed-Loop Simulator for Autonomous Driving" built on 3D Gaussian splatting (arXiv 2412.01718, Dec 2024 — older). — [arXiv](https://arxiv.org/abs/2412.01718v1)
- **Pseudo-simulation** (NAVSIM line, arXiv 2506.04218, v3 Mar 2026):
  - Adds 3DGS-rendered synthetic observations perturbed in position, heading and speed to real logs, with proximity weighting.
  - Achieves **R² = 0.8** correlation with closed-loop results, versus 0.7 for the best open-loop approach.
  - Source: [arXiv 2506.04218](https://arxiv.org/abs/2506.04218)
- A 2026 study, "Do Open-Loop Metrics Predict Closed-Loop Driving? A Cross-Benchmark Correlation Study of NAVSIM and Bench2Drive", exists (arXiv 2605.00066; not read in full). — [arXiv 2605.00066](https://arxiv.org/pdf/2605.00066); Bench2Drive: [arXiv 2406.03877](https://arxiv.org/html/2406.03877v3)
- **GPUSimBench** (arXiv 2607.13059, Jul 2026) evaluates GPU simulators (Isaac Lab, Genesis named):
  - GPU-batched execution introduces significant run-to-run and inter-environment non-determinism ("four empirical regimes of stochasticity").
  - "Unbounded scaling can compromise reproducibility."
  - Source: [HF papers 2607.13059](https://huggingface.co/papers/2607.13059)
- ManiSkill3 is "GPU Parallelized Robotics" (arXiv 2410.00425). — [arXiv](https://arxiv.org/abs/2410.00425)
- A Genesis fork README notes a "v0.3.0" release on 2025-08-05 (secondary source). An independent blog questioned Genesis's headline speed claims. — [GitHub fork README](https://github.com/zbbsdsb/genesis); [Substack: "How fast is the new hyped Genesis simulator?"](https://stoneztao.substack.com/p/the-new-hyped-genesis-simulator-is)
- Isaac Sim 6.2 ships MuJoCo/MuJoCo-Warp 3.12.0 and Newton 1.6.1, so MuJoCo-class physics is now inside the NVIDIA stack. — [Isaac Sim 6.2 notes](https://docs.isaacsim.omniverse.nvidia.com/6.2.0/overview/release_notes.html)
- Mobile-robot sim-to-real practice (title-level evidence):
  - "Sim-to-Real Transfer for Mobile Robots with RL: from NVIDIA Isaac Sim to Gazebo and Real ROS 2 Robots" (arXiv 2501.02902, Jan 2025). — [arXiv](https://arxiv.org/pdf/2501.02902)
  - IR-SIM, "A Lightweight Declarative Simulator for Navigation Learning and Benchmarking" (arXiv 2606.08729). — [arXiv](https://arxiv.org/pdf/2606.08729)
  - GRADE, dynamic realistic environments in Isaac Sim (2023, older). — [arXiv 2303.04466](https://arxiv.org/pdf/2303.04466)

### Inferences
- **Adopt `simulation_interfaces`:** for patrol robots the realistic multi-simulator setup is FSP (browser, scenario authoring, mass testing), Gazebo Jetty (ROS CI) and Isaac Sim (RTX sensors, Cosmos SDG). Adopting the ROS `simulation_interfaces` service set (spawn/reset/step/state) lets the same test harness drive all three.
- **Copy CARLA 1.0's hybrid compositing:** recorded splat background, inserted rasterised actors, distance-AOV occlusion and recorded-sky lighting. This is the template for FSP's "planted change" and intruder injection into NuRec site twins.
- **Pseudo-simulation suits a small team:** R² 0.8 is a cheap way to score patrol policies on real logs with splat-rendered perturbations, without full closed-loop neural sim.
- **Determinism must be an explicit contract:** GPUSimBench's findings mean bit-exact replay across machines and GPUs should not be assumed; store seeds and tolerances.

### Gaps
- Project AirSim and Colosseum (AirSim successors), Habitat 3.0, MuJoCo Playground, Waymax and the Genesis 2025–2026 feature set were not researched in this session (no sources fetched).
- No peer-reviewed security- or patrol-robot-specific simulator or benchmark was found. Whether UBR's "UBR Simulator" is Isaac-based remains unverified.
- Whether Gazebo Kura actually shipped in Sep 2026, and its features, was not verified.
- GPUSimBench headline numbers were not in the abstract.

---

## 3. Sensor simulation fidelity (LiDAR, thermal, radar, event, rolling shutter, blur, HDR) and sim-to-real gap metrics

### Takeaway
The main fidelity levers are:
- **LiDAR:** physics-based weather augmentation (Mie scattering with Monte-Carlo particles for rain, fog and snow), multi-echo, intensity/raydrop learning, and pileup/glare.
- **Cameras:** an explicit ISP (HDR → LDR tone mapping and auto-exposure), motion blur and rolling shutter.
- **Thermal:** stateful emission (thermal history), not instantaneous per-frame temperatures.

Gaps are measured with:
- FID/FVD for images and video.
- Downstream detection AP gaps (LET-AP, mAP train-sim/test-real).
- Control-alignment metrics (edge F1, depth si-RMSE, seg mIoU).
- Geometric consistency (Sampson error).
- Point-cloud Chamfer distance and intensity error (literature; not quantified here).

### Cited Findings
- **LISA (LiDAR Light Scattering Augmentation)**:
  - Hybrid Monte-Carlo: large particles placed randomly with back-reflected power compared against the target; average attenuation from **Mie-theory** scattering efficiencies and particle size distributions.
  - Covers rain, snow and fog. Retraining improved mAP on real rainy scenes, beyond prior augmentation (no numbers in the abstract).
  - arXiv 2107.07004, 2021 (older).
  - Source: [arXiv 2107.07004](https://arxiv.org/abs/2107.07004)
- **Fog Simulation on Real LiDAR Point Clouds**: a physically valid fog model applicable to any LiDAR dataset. It "significantly" improves 3D detection in fog on Seeing-Through-Fog (STF) across several detectors (2021, older; no numbers in the abstract). — [arXiv 2108.05249](https://arxiv.org/abs/2108.05249)
- **LiDAR snowfall simulation**: CVPR 2022 paper from Princeton (older). — [PDF](https://light.princeton.edu/wp-content/uploads/2022/04/LiDAR_Snowfall_sim_paper_CVPR_2022.pdf)
- **Neural/learned LiDAR realism** (titles only): LiDARsim (2006.09348), "Learning to Simulate Realistic LiDARs" (2209.10986, learns raydrop and intensity), LiDAR-GS (real-time LiDAR re-simulation using Gaussian splatting, 2410.05111). — [LiDARsim](https://arxiv.org/pdf/2006.09348); [Learning to Simulate Realistic LiDARs](https://arxiv.org/pdf/2209.10986); [LiDAR-GS](https://arxiv.org/pdf/2410.05111)
- **VisionSIM** ("Beyond Idealized Sensors", arXiv 2611.08368, 6 Nov 2026):
  - A multi-modal simulator modelling event-camera refractory drops, **thermal "history-dependent emission"**, **LiDAR pileup and glare**, and iToF phase wrapping, saturation and motion artefacts. It also targets SPAD and dToF.
  - Releases a large indoor dataset with synchronised raw measurements. No quantitative gap numbers in the abstract.
  - Source: [arXiv 2611.08368](https://arxiv.org/abs/2611.08368)
- **Thermal**:
  - Text2Thermal (arXiv 2609.03585, Sep 2026): physics-aware thermal synthesis from text, encoding material, weather, time of day and heat-emission state in captions. It is described as state-of-the-art FID on **M3FD** and **FLIR**. — [arXiv 2609.03585](https://arxiv.org/abs/2609.03585)
  - TeX-1500 (arXiv 2606.03806, Jun 2026): 1,522 calibrated real LWIR hyperspectral scene pairs (five locations, four seasons) for temperature-emissivity-texture decomposition. Useful as an emissivity/material reference. — [arXiv 2606.03806](https://arxiv.org/abs/2606.03806)
  - "Unlocking Thermal Aerial Imaging: Synthetic Enhancement of UAV Datasets" (arXiv 2507.06797). — [arXiv](https://arxiv.org/pdf/2507.06797)
- **Camera ISP**: Isaac Lab 3.0 beta2 adds `isaaclab_ppisp`, an ISP converting HDR renders to LDR camera images. This is NVIDIA's acknowledgement that exposure and tone mapping matter for sim-to-real. — [Isaac Lab release notes](https://docs.nvidia.com/isaaclab/references/release-notes)
- **RTX Radar** models material emissivity and reflectivity in the radio spectrum, and Doppler requires Motion BVH. **RTX LiDAR** handles transparent and reflective returns, but multi-echo `echoId` is broken in 6.0/6.1. — [Isaac Sim RTX Sensors](https://docs.isaacsim.omniverse.nvidia.com/6.2.0/sensors/isaacsim_sensors_rtx.html)
- **Gap metrics used in 2025–2026 NVIDIA work**:
  - FVD (StyleGAN/I3D), FID, LET-AP for 3D cuboid detection on generated video, temporal and cross-camera Sampson error, and control-alignment metrics (edge F1, depth si-RMSE, seg mIoU, blur SSIM).
  - Example: Transfer2.5 AV FID 20.0, LET-AP 0.394; real-video TSE 1.193 as reference.
  - Source: [Cosmos-Transfer2.5 page](https://research.nvidia.com/labs/cosmos-lab/cosmos-transfer2.5)
- CARLA 1.0's neural LiDAR replicates specific sensors (Pandar128, AT128) from reconstructions. This is a data-driven alternative to physics LiDAR models. — [Radiance Fields](https://radiancefields.com/carla-1-0-adds-nvidia-nurec-26-04-support)

### Inferences
- **LiDAR weather, next step:** FSP already has rain clutter and wet ground. The next fidelity steps are:
  1. Mie/extinction-based range-dependent attenuation plus stochastic near-range backscatter returns, LISA/Hahner-style, parameterised by rain rate (mm/h) and visibility (m).
  2. Beam-divergence footprints producing mixed-pixel and multi-echo returns at vegetation and fence edges. This is critical at the forest-edge and airbase-perimeter sites.
  3. Pileup/glare near retro-reflectors (signage, vehicle plates, hi-vis vests).
- **Thermal model:** thermal is the dominant night-patrol modality, and the 2026 literature stresses statefulness ("history-dependent emission"). FSP's thermal pass should integrate a simple per-material 1st-order heat balance (solar loading by time of day and cloud, convective cooling by wind and rain, sky radiance) and apply NETD noise, fixed-pattern noise and NUC (non-uniformity correction) drift. A generative model (Text2Thermal-style or Cosmos) can then refine appearance.
- **Fidelity dashboard:** FSP should publish a per-release "fidelity dashboard" using the same metric family NVIDIA uses:
  - FID/KID on RGB vs real patrol footage.
  - Train-on-FSP/test-on-real detection mAP gap.
  - Chamfer distance and intensity-histogram KL on LiDAR scans of the same site.
  - LiDAR raydrop-rate vs range.

### Gaps
- Specific numeric AP improvements from LISA, fog and snowfall simulation were not in the abstracts read. They are needed from the full papers. Prior-literature recollection of several AP points of improvement in fog/snow on STF is **unverified in this session**.
- No 2025–2026 primary source was fetched on rolling-shutter, motion-blur or auto-exposure simulation benchmarks, event-camera simulators (e.g., v2e/ESIM), or radar simulation fidelity metrics.
- No source gives quantitative LiDAR sim-to-real Chamfer numbers for outdoor security sites.
- Solar-loading, sky-temperature and NETD modelling specifics from a peer-reviewed thermal simulator were not found in this session.

---

## 4. RF/radio simulation for robot fleets and GNSS multipath/spoofing

### Takeaway
**NVIDIA Sionna RT** is the de facto open, differentiable radio ray tracer. Its versions:

| Version | Date (year inferred) | Notable additions |
|---|---|---|
| 1.0 | Apr 2025 | First 1.x release |
| 1.1 | Jun 2025 | Radio maps on arbitrary meshes and terrain |
| 1.2 | Sep 2025 | Diffraction |
| 2.1 | Sep 2026 | Metal backend; ITU-R P.2040-4 materials; reworked diffraction |
| 2.2 | Sep 2026 | Radar cross-section/sensing module with Doppler |

The current empirical short-range outdoor model is **ITU-R P.1411-13 (09/2025)**. For GNSS, open ray-traced multipath plugins exist for Gazebo; spoofing simulation is mostly done in dedicated GNSS simulators.

### Cited Findings
- **Sionna RT release history** (the GitHub page gives day/month; years inferred from ordering and the April 2025 tech report):
  - v1.1.0 (5 Jun): radio maps for arbitrary meshes (e.g., terrain).
  - v1.2.0 (19 Sep): diffraction in paths and radio maps; faster, lower-memory solver; Mitsuba 3.7 / Dr.Jit 1.1.
  - v1.2.2 (19 Mar): ARM Linux pip install.
  - v2.1.0 (9 Sep): Mitsuba 3.9.1 / Dr.Jit 1.5.0; **Metal backend (macOS GPU)**; deterministic path generation; **ITU-R P.2040-4 radio materials**; reworked diffraction; rough-surface reduction factor; Lambertian default scattering.
  - v2.2.0 (29 Sep): **RCS module** with sensing targets, RCSSolver with Doppler from target mobility, and 3GPP TR 38.901 target models.
  - Source: [Sionna RT releases](https://github.com/NVlabs/sionna-rt/releases)
- Sionna RT technical report: arXiv 2504.21719 (Apr 2025). — [arXiv](https://arxiv.org/pdf/2504.21719); [NVIDIA research](https://research.nvidia.com/publication/2025-04_sionna-rt-technical-report)
- **ITU-R P.1411** (propagation for short-range outdoor systems): version **P.1411-13 (09/2025)** is listed, superseding P.1411-12 (08/2023). — [ITU P.1411-13](https://www.itu.int/rec/R-REC-P.1411-13-202509-I/en); [ITU P.1411 index](https://www.itu.int/rec/R-REC-P.1411/en)
- AI surrogate radio maps:
  - "AIRMap: AI-Generated Radio Maps for Wireless Digital Twins" (arXiv 2511.05522). — [arXiv](https://arxiv.org/pdf/2511.05522)
  - Sionna-simulated interference and direction-finding dataset S-ICDF (arXiv 2607.03411), relevant to jamming localisation. — [arXiv](https://arxiv.org/pdf/2607.03411)
- **GNSS multipath**: an open-source Gazebo plugin ray-traces multipath from virtual satellites in a 3D city model (Hong Kong), validated against the UrbanNav dataset. It is real-time for SITL/HITL (arXiv 2212.04018, Dec 2022 — older; code at kpant14/multipath_sim). — [arXiv 2212.04018](https://arxiv.org/abs/2212.04018)
- **Fleet radio in NVIDIA's reference fleet twin**: the Mega blueprint's Scheduler "models latencies" and multi-rate execution, but no RF propagation model is described. — [NVIDIA Mega blog](https://developer.nvidia.com/blog/simulating-robots-in-industrial-facility-digital-twins/)

### Inferences
- **Bake RF maps offline:** FSP's free-space/two-ray link budget with per-surface penetration loss is a reasonable real-time model. The practical upgrade is to bake per-site Sionna RT radio maps offline (2.45 GHz, AP/relay positions, P.2040-4 materials matching FSP's surface classes) into textures or grids. FSP then samples them at runtime and keeps the analytic model as a fallback and for moving relays. Use P.1411-13 street-canyon/over-rooftop formulas for the port and airbase sites as an empirical cross-check.
- **Single-machine RF pipeline:** Sionna 2.1's Metal backend and ARM support mean the RF bake can run on a Mac or Jetson-class developer machine as well as an NVIDIA workstation.
- **Radar can share the RF scene:** Sionna 2.2's RCS module could provide a radar-cross-section model for the patrol robot's radar consistent with the RF scene, an alternative to RTX Radar for non-Isaac users.

### Gaps
- No sources were fetched on Remcom Wireless InSite versions or pricing, ITU-R P.2109 building-entry loss, robot mesh-networking simulators (ns-3/OMNeT++ integration with ROS 2), or GNSS spoofing simulators (e.g., commercial RF constellation simulators or open-source GNSS-SDR/gps-sdr-sim). These need follow-up.
- Sionna RT radio-map runtime on a site-scale mesh (e.g., 1 km² port) was not quantified.

---

## 5. Domain randomisation vs domain adaptation vs generative augmentation; synthetic:real ratios; photorealism vs randomisation

### Takeaway
2025–2026 evidence points two ways:
- **Detection/segmentation:** a sufficiently varied rendered seed set plus cheap feature-based filtering can match or beat expensive GenAI adaptation. Synthetic-only training can reach high real-world mAP for industrial objects, and "balanced" real+synthetic mixing is recommended.
- **Policies:** generative video augmentation of simulator output (Cosmos Transfer2.5) gave a large jump in real-robot success (80% vs 17% with standard augmentation).

Photorealism helps most where texture and lighting cues drive the policy. Randomisation breadth matters most for detectors.

### Cited Findings
- "Synthetic Industrial Object Detection: GenAI vs. Feature-Based Methods" (arXiv 2511.23241, 28 Nov 2025):
  - Benchmarks DR/DA methods. Perceptual-hash filtering of rendered data gave the best **mAP50: 98%** on an industrial (automotive/logistics) dataset and **67%** on a public robotics dataset.
  - Simple methods beat diffusion-based GenAI adaptation in accuracy and resource use. GenAI "added significant data-generation time without a clear sim-to-real mAP gain".
  - Source: [arXiv 2511.23241](https://arxiv.org/abs/2511.23241v1)
- "The Impact of Synthetic Data on Object Detection Model Performance" (arXiv 2510.12208, Oct 2025): pallet detection with **Omniverse Replicator**. It concludes "a balanced integration of synthetic and real data" yields robust models. Ratios are not in the abstract. — [arXiv 2510.12208](https://arxiv.org/abs/2510.12208v1)
- Cosmos-Transfer2.5 sim-to-real policy experiment: real-robot success went from 1/30 (base) and 5/30 (standard augmentation) to **24/30** with Transfer2.5-based augmentation of simulator video. — [Cosmos-Transfer2.5](https://research.nvidia.com/labs/cosmos-lab/cosmos-transfer2.5)
- In the same work, generated AV video gave a 3D cuboid-detection LET-AP of 0.394 vs 0.243 for Transfer1. Generated-data quality directly moves downstream detection metrics. — [Cosmos-Transfer2.5](https://research.nvidia.com/labs/cosmos-lab/cosmos-transfer2.5)
- Classic references (older, title-level):
  - Tremblay et al. 2018, "Training Deep Networks with Synthetic Data: Bridging the Reality Gap by Domain Randomization". — [arXiv 1804.06516](https://arxiv.org/pdf/1804.06516)
  - "How much real data do we actually need" (2019). — [arXiv 1907.07061](https://arxiv.org/pdf/1907.07061)
  - "Reducing the Amount of Real World Data for Object Detector Training with Synthetic Data" (2022). — [arXiv 2202.00632](https://arxiv.org/pdf/2202.00632)
  - "Realism versus Domain Randomization" for PBR industrial detection. — [PMC8659618](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC8659618/)
  - "Photo-realistic Neural Domain Randomization". — [arXiv 2210.12682](https://arxiv.org/pdf/2210.12682)
- NVIDIA Cosmos 3 launch lists "video augmentation" and "defect-image generation" as packaged agent skills. Generative augmentation is now productised. — [NVIDIA newsroom](https://nvidianews.nvidia.com/news/nvidia-launches-cosmos-3-the-open-frontier-foundation-model-for-physical-ai)

### Inferences
- **Recommended recipe for FSP:**
  1. Keep wide, seeded DR in the browser (cheap, high variability).
  2. Filter near-duplicates with perceptual hashing or brightness statistics before training.
  3. Run a subset (e.g., hard cases: night, rain, glare) through Cosmos Transfer/Cosmos 3 using FSP's depth/seg/edge as controls. Ground-truth labels stay valid because geometry is controlled.
  4. Fine-tune on a small real set from the actual site.
- **Synthetic:real ratio:** no 2025–2026 source fetched gives a universal ratio. The defensible statement is "pretrain on synthetic, fine-tune on real; the real fraction needed shrinks as synthetic variability grows". Measure this per task with a ratio sweep (e.g., 0/1/5/10/25% real).

### Gaps
- Exact ratio results from 2510.12208, 1907.07061 and 2202.00632 were not extracted (abstracts only).
- No 2025–2026 source specific to navigation-policy sim-to-real for outdoor patrol robots (as opposed to manipulation or AV) was found.
- No head-to-head was found of photoreal (NuRec/RTX) vs randomised (FSP-style) rendering for security-specific classes (intruders, vehicles, drones, smoke, fire).

---

## 6. Scenario description and generation (OpenSCENARIO 2.x, Scenic, fuzzing, LLM scenarios, adversarial search, coverage)

### Takeaway
- **ASAM OpenSCENARIO DSL 2.1.0** (Mar 2024) is still the latest DSL. It is explicitly scoped to on-road driving.
- **Scenic 3.0** (3D, probabilistic, falsification-oriented) is the most robotics-friendly declarative scenario language. CARLA 1.0 ships Scenic scenarios.
- LLM-guided and adversarial scenario generation is an active 2025 research line, almost entirely AV-focused.

For patrol robots, the practical choice is a Scenic-like probabilistic schema with explicit coverage tracking, rather than OpenSCENARIO.

### Cited Findings
- **OpenSCENARIO DSL**: latest version **2.1.0**, released 7 Mar 2024. The file format is `.osc`, scoped to "dynamic scenario description for on-road driving" (AV/ADAS), and intended for use with OpenDRIVE and OSI. No robotics scope. — [ASAM OpenSCENARIO DSL](https://asam.net/standards/detail/openscenario-dsl/); [DSL 2.1.0 language reference](https://openscenario.asam.net/ASAM_OpenSCENARIO_DSL/v2.1.0/language-reference/language-reference.html)
- **Scenic 3.0**: "3D Environment Modeling for Falsification and Beyond with Scenic 3.0" (CAV 2023; older). PyPI package `scenic`. — [arXiv 2307.03325](https://arxiv.org/pdf/2307.03325); [Springer](https://link.springer.com/chapter/10.1007/978-3-031-37706-8_13); [PyPI](https://pypi.org/project/scenic)
- CARLA 1.0 ships **five Scenic scenarios** (e.g., highway cut-in, urban pull-out) running over NuRec neural scenes. Probabilistic scenario languages are therefore now coupled to neural site twins. — [Radiance Fields](https://radiancefields.com/carla-1-0-adds-nvidia-nurec-26-04-support)
- LLM-guided scenario evaluation and adversarial generation:
  - "From Words to Collisions" (arXiv 2502.02145, Feb/May 2025): LLM prompts (Cartesian / ego-centric) judge collision and safety, and an "ego-attacker" module modifies risk-inducing agents' trajectories to create safety-critical scenarios. Validated in a 2D simulator; no numbers in the abstract. — [arXiv 2502.02145](https://arxiv.org/abs/2502.02145v2)
  - Related 2025 work (titles): LLM-attacker (2501.15850), LD-Scene LLM-guided diffusion (2505.11247), "Learning from Risk: LLM-Guided Generation of Safety-Critical Scenarios with Prior Knowledge" (2511.20726), "Adversarial Generation and Collaborative Evolution of Safety-Critical Scenarios" (2508.14527). — [2501.15850](https://arxiv.org/pdf/2501.15850); [2505.11247](https://arxiv.org/pdf/2505.11247); [2511.20726](https://arxiv.org/html/2511.20726v1); [2508.14527](https://arxiv.org/html/2508.14527v2)
- Natural-language scene authoring is reaching robotics simulators. RoboSim AI (Nov 2026) builds editable warehouse digital-twin scenes from plain-English descriptions for ROS 2/Nav2. — [Open Robotics Discourse](https://discourse.openrobotics.org/t/a-browser-ros-2-nav2-simulator-for-students-looking-for-feedback/60171)

### Inferences
- **Scenario schema:** FSP's "one scenario file" should be a declarative, versioned schema with two parts:
  - Static: site twin reference, sensor rig and robot.
  - Probabilistic: distributions over weather, time of day, intruder count/behaviour, planted changes, lens faults, RF/GNSS degradations, plus temporal events.
  - Each run should record the sampled concrete instance and its seed.
  - This maps naturally onto Scenic semantics, and a Scenic exporter or importer is feasible. OpenSCENARIO DSL could be used only for vehicle-traffic sub-scenarios (port, airbase).
- **Adversarial search loop:**
  - An LLM proposes intruder or failure hypotheses in natural language and compiles them to the scenario schema.
  - Cross-entropy, Bayesian-optimisation or CMA-ES search then perturbs continuous parameters (intruder path, timing, fog density, GNSS spoof onset) to minimise detection margin or maximise time-to-detect.
  - Coverage is tracked over a discretised operational-design-domain grid (site × time-of-day × weather × threat type × sensor fault).

### Gaps
- No 2025–2026 source on coverage metrics for robot scenario testing (e.g., ODD coverage, scenario-space coverage) was fetched.
- No source was found on security- or patrol-specific scenario taxonomies or adversarial intruder generation.
- Scenic's current version (post-3.0) and any 2026 release were not checked.

---

## 7. Browser/WebGPU simulation maturity and web-based robot sims

### Takeaway
WebGPU is usable in production by late 2026:
- It ships in Chrome/Edge (desktop since v113; Linux since v144/147), Safari 26 (all Apple platforms, Sep 2025) and Firefox 141+ (Windows) / 145+ (macOS). Linux and Android Firefox are still behind a flag.
- three.js's `WebGPURenderer` with TSL is mature (r171 → r187) and falls back automatically to WebGL2.
- It enables compute shaders (GPU LiDAR raycasting, particle weather), and a Gaussian-splatting addon (r186) could let the browser display NuRec-style splat twins.

WebGPU is not uniformly faster than WebGL, so profiling is needed. Browser robot simulators exist (RoboSim AI, ROS2WASM, MuJoCo web demos), but none has FSP's sensor and ground-truth depth.

### Cited Findings
- three.js release timeline:

  | Release | Date | Relevant changes |
  |---|---|---|
  | r171 | 29 Nov 2024 | `three/webgpu` and `three/tsl` entry points |
  | r182 | 10 Dec 2025 | Shadow modernisation |
  | r183 | 18 Feb 2026 | Read-write storage textures in TSL; reversed depth buffer; `PostProcessing` → `RenderPipeline` |
  | r184 | 16 Apr 2026 | Non-blocking `compileAsync`; TSL/node materials on `WebGLRenderer` via compat layer |
  | r185 | 25 Jun 2026 | WebXR on WebGPU; clustered Forward+ lighting |
  | r186 | 8 Sep 2026 | `compileComputeAsync()`; **Gaussian splatting addon** |
  | r187 | 30 Oct 2026 | Depth-only render targets in WebGPURenderer; PMREM rebuilt |

  Source: [Utsubo, "What's New in Three.js (2026)"](https://www.utsubo.com/blog/threejs-2026-what-changed) (secondary source; the article notes its version details were not independently verified)
- Browser support as listed above. `WebGPURenderer` falls back to WebGL 2 automatically. — [Utsubo](https://www.utsubo.com/blog/threejs-2026-what-changed); [three.js WebGPURenderer manual](https://threejs.org/manual/en/webgpurenderer)
- Performance evidence: a ~1 million-particle real-time simulation (Hokusai installation, Expo 2025) is cited. Caveat: a forum case showed `WebGPURenderer` slower than `WebGLRenderer`, and the article advises profiling before migrating for speed alone. No path-tracing data was given. — [Utsubo](https://www.utsubo.com/blog/threejs-2026-what-changed)
- Web robot simulators:
  - **RoboSim AI** (23 Nov 2026): browser ROS 2 + Nav2 simulator with a digital-twin editor and natural-language scene builder; UGV, quadruped, humanoid and drone models; a reviewer measured ~30–50 fps, starting in ~10 s. Rendering stack and transport were not disclosed. — [Open Robotics Discourse](https://discourse.openrobotics.org/t/a-browser-ros-2-nav2-simulator-for-students-looking-for-feedback/60171)
  - **ROS2WASM**: "Bringing the Robot Operating System to the Web" (arXiv 2409.09941, 2024). — [arXiv](https://arxiv.org/abs/2409.09941)
  - Seeed reBot Arm web simulator with ROS 2/MuJoCo developer guide. — [Seeed wiki](https://wiki.seeedstudio.com/rebot_arm_b601_dm_web_simulator_developer_guide/)
  - Linorobot2 Cockpit in-browser supervisor. — [Discourse](https://discourse.openrobotics.org/t/linorobot2-cockpit-in-browser-web-supervisor-turnkey-micro-ros-1-click-nav2-autonomy-call-for-testers/58474)

### Inferences
- **What WebGPU unlocks for FSP:**
  1. A compute-shader LiDAR: BVH in storage buffers, one thread per beam, with per-beam divergence sub-rays and multi-echo histogramming. Read-write storage textures (r183) and `compileComputeAsync` (r186) support this.
  2. GPU particle rain/snow/fog volumes, shared between the camera and LiDAR passes so weather is physically consistent across modalities.
  3. Splat-based site twins viewable in the browser via the r186 Gaussian-splatting addon. Compatibility with NuRec USDZ/3DGUT output is unverified and likely needs conversion to standard 3DGS PLY.
  4. Possibly progressive path-traced ground-truth stills for "reference" frames, though no three.js core path tracer was confirmed.
- **Keep the WebGL2 path:** WebGPU is unavailable in Linux Firefox and on some Linux GPUs. Golden-image tests should allow cross-backend tolerance.
- **FSP's position among web sims:** FSP's ground-truth exporter, sensor-fault models and RF/GNSS models are well beyond publicly described browser robot simulators. Its differentiator is being a lightweight, scenario-authoring and mass-testing front end that hands off to Isaac Sim and Cosmos.

### Gaps
- three.js release details come from a secondary blog and should be confirmed against the official GitHub release notes.
- No benchmark of WebGPU compute LiDAR (rays per second) in browsers was found.
- Whether three.js's Gaussian splatting addon supports 3DGUT/USDZ NuRec outputs was not verified. Spark, a three.js splat renderer, was not checked.
- No web-based security or patrol robot simulator with published fidelity metrics was found.

---

## Implications for FSP

### Takeaway
FSP should position itself as the lightweight, deterministic **scenario-authoring, randomisation and mass-test front end**. It should be USD- and ROS-standard-compatible, and hand the same scenario to Isaac Sim 6.x (RTX sensors, NuRec site twins) and Cosmos 3/Transfer (photoreal augmentation). The highest-leverage work is data contracts and the bridge, then LiDAR/thermal/weather fidelity, then RF/GNSS baking, then WebGPU compute.

### Cited Findings
These are the facts that drive the recommendations below, restated from the sections above:
- Isaac Sim needs RTX GPUs with RT cores (min RTX 4080 16 GB; A100/H100 unsupported). — [requirements](https://docs.isaacsim.omniverse.nvidia.com/6.2.0/installation/requirements.html)
- Isaac's RTX LiDAR multi-echo `echoId` is broken in 6.0/6.1. Motion BVH is needed for LiDAR motion compensation and radar Doppler. SPG CUDA graphs allow custom sensor effects. Non-visual materials use the `omni:simready:nonvisual` prefix. — [RTX sensors](https://docs.isaacsim.omniverse.nvidia.com/6.2.0/sensors/isaacsim_sensors_rtx.html)
- Cosmos Transfer2.5 controls are depth/edge/blur/segmentation, and augmentation lifted real-robot success to 24/30. Cosmos 3 supersedes it. — [Transfer2.5 GitHub](https://github.com/nvidia-cosmos/cosmos-transfer2.5); [project page](https://research.nvidia.com/labs/cosmos-lab/cosmos-transfer2.5); [Cosmos 3](https://nvidianews.nvidia.com/news/nvidia-launches-cosmos-3-the-open-frontier-foundation-model-for-physical-ai)
- NuRec site twins: COLMAP → 3DGRUT → USDZ → Isaac Sim; collision/ground added manually; Asset Harvester and Harmonizer available. — [NVIDIA blog](https://developer.nvidia.com/blog/how-to-instantly-render-real-world-scenes-in-interactive-simulation); [NuRec](https://developer.nvidia.com/omniverse/nurec)
- Gazebo Jetty supports the ROS `simulation_interfaces` standard and Zenoh. — [Discourse](https://discourse.openrobotics.org/t/gazebo-jetty-released/50349)
- Sionna RT 2.1/2.2 adds P.2040-4 materials, diffraction, mesh radio maps and RCS/Doppler. ITU-R P.1411-13 (09/2025) is current. — [Sionna releases](https://github.com/NVlabs/sionna-rt/releases); [ITU](https://www.itu.int/rec/R-REC-P.1411-13-202509-I/en)
- GPU-batched simulators are measurably non-deterministic. — [GPUSimBench](https://huggingface.co/papers/2607.13059)
- Pseudo-simulation with 3DGS perturbations correlates R² 0.8 with closed-loop results. — [arXiv 2506.04218](https://arxiv.org/abs/2506.04218)
- Feature-based filtering of varied renders beats GenAI adaptation for detection (mAP50 98% / 67%). — [arXiv 2511.23241](https://arxiv.org/abs/2511.23241v1)
- three.js r183–r187 bring compute and storage-texture features and a Gaussian-splatting addon, with WebGL2 fallback. — [Utsubo](https://www.utsubo.com/blog/threejs-2026-what-changed)

### Inferences (prioritised recommendations)

**P0 — data contracts and the Isaac/Cosmos bridge (do first)**

1. **One scenario, many renderers.** Make the scenario manifest the single source of truth and version it with a schema.
   - Contents: site ID and twin version, sensor rig with intrinsics/extrinsics, robot, seed, distributions, and concrete sampled values.
   - Generate two outputs from it: (a) glTF + JSON for three.js, and (b) a **USD layer** for Isaac Sim.
   - In the USD layer, carry semantic class labels and **non-visual material attributes under `omni:simready:nonvisual:*`** mapped from FSP's per-class LiDAR reflectivity and RF surface classes. LiDAR, radar and RF then use one material table in both simulators.
   - Store the material table keyed to ITU-R P.2040-4 material names, so it can be reused by Sionna.
2. **Adopt ROS 2 `simulation_interfaces`** (spawn/delete/reset/step/get-state) over rosbridge, in addition to the current topics. The same test harness can then drive FSP, Gazebo Jetty and (if supported) Isaac Sim. Publish sensor data on standard message types (`PointCloud2` with per-point `intensity`, `ring`, `t` time-offset, `return`/echo index, plus `Image`, `CameraInfo`, `Imu`, `NavSatFix`, `Odometry`) matching Isaac's ROS 2 outputs field-for-field.
3. **Cosmos-ready ground-truth export.** FSP already exports depth and semantic masks. Add:
   - Canny-style **edge** maps.
   - **Blurred-RGB** control.
   - Fixed-fps, fixed-length video clips with per-frame control videos.
   - Instance-consistent IDs across frames.

   Then run a "Cosmos pass" (Cosmos 3 Nano for throughput; Transfer2.5 distilled-edge as fallback) that photorealises hard-case FSP clips (night, rain, glare, fog). Labels stay valid because geometry is controlled by depth/seg/edge. Track label-validity checks (re-detect on output; IoU vs GT).
4. **Determinism and provenance.** Every exported sample carries seed, FSP git hash, renderer backend (WebGPU/WebGL2, GPU vendor) and scenario hash. Define per-modality tolerance tests rather than bit-exact replay.

**P1 — site twins from real scans**

5. **NuRec-compatible twin pipeline per site.** Adopt NVIDIA's recipe (COLMAP PINHOLE → 3DGRUT 3DGUT-MCMC → USDZ) for the visual layer. Use Asset Harvester to strip transient objects (parked vehicles, people) so FSP can re-insert them as randomised actors. Use the Harmonizer/Fixer for novel-view artefacts.
   - Keep a separate, simplified **collision/semantic mesh** (from LiDAR survey or photogrammetry mesh) as FSP's physics, LiDAR and RF geometry, because splats carry no physics.
   - Load the splat into the browser via three.js's Gaussian-splatting addon (r186) for operator-facing visuals (format conversion likely needed).
   - Follow CARLA 1.0's hybrid approach for compositing inserted intruders: depth-based occlusion against the splat, environment lighting from the capture.
6. **Pseudo-simulation for patrol-policy scoring.** Use recorded real patrol logs plus splat-rendered pose perturbations (NAVSIM-style) to score perception and patrol policies cheaply between full closed-loop runs.

**P1 — sensor fidelity**

7. **LiDAR v2:**
   - Beam-divergence sub-ray footprints yielding mixed-edge and multi-echo returns (first/strongest/last, with echo index in the contract).
   - Range-dependent extinction plus stochastic near-range backscatter for rain, fog and snow, parameterised by rain rate and visibility (LISA / Hahner-fog / snowfall literature).
   - Retro-reflector pileup and glare (VisionSIM).
   - Per-point timestamps for rolling-scan motion distortion.
   - Learned raydrop vs range and incidence angle, fitted to real scans from UBR's sensor.
   - Implement weather in FSP, and mirror it in Isaac via an **SPG CUDA post-process**, so both renderers apply the same model.
8. **Camera ISP:**
   - Render linear HDR, then apply a parameterised ISP: auto-exposure with lag, gain-dependent noise (shot + read), tone curve, white balance, vignetting, rolling shutter and motion blur from per-pixel velocity.
   - This mirrors Isaac Lab's new HDR→LDR `ppisp`, so both sides share ISP parameters.
9. **Thermal/LWIR pass** (if not already present; essential for night patrol):
   - Per-material emissivity table (refine with TeX-1500-style measurements).
   - Time-integrated surface temperature from solar loading (time of day, cloud), sky radiance, wind and rain cooling, and thermal history (VisionSIM stresses history-dependence).
   - Human and vehicle heat signatures; NETD and fixed-pattern noise; NUC drift.
   - Optionally refine with a generative thermal model.

**P2 — RF and GNSS**

10. **Bake Sionna RT radio maps** per site (2.45 GHz, AP/relay placements, P.2040-4 materials, diffraction on) into grids that FSP samples at runtime. Keep the two-ray + penetration model as a fallback and for dynamic occluders. Validate against P.1411-13 street-canyon/LoS-NLoS formulas and, ideally, a walk-test.
    - Use Sionna's RCS module if radar is in scope.
    - Feed link SINR/latency into a Mega-style scheduler so ROS 2 message delay and loss in the bridge reflect the RF state.
11. **GNSS:** add ray-traced multipath/NLOS pseudorange errors from the site mesh (Gazebo multipath-plugin approach) on top of the existing spoofing/jamming models. Export raw pseudoranges/C/N0, not just fixes, so UBR's spoofing detectors can be tested.

**P2 — scenario generation and coverage**

12. **Scenic-compatible scenario semantics.** Distributions, constraints ("intruder must be occluded from robot at t0") and temporal events, with an export path to Scenic (which CARLA 1.0 uses).
13. **Adversarial and LLM scenario search:**
    - An LLM proposes threat narratives, which are compiled to the schema.
    - An optimiser (CEM/BO/CMA-ES) searches continuous parameters to minimise detection margin.
    - Log coverage over an ODD grid (site × time × weather × threat × fault) and publish coverage reports with each release.

**P3 — browser engine**

14. **Move to `WebGPURenderer` + TSL** (r187) with automatic WebGL2 fallback. Implement compute-shader LiDAR and GPU weather particles shared by camera and LiDAR. Benchmark before switching defaults, since WebGPU is not always faster. Keep Linux Firefox on WebGL2.
15. **Sim-to-real fidelity dashboard** per release:
    - FID/KID (RGB, thermal) vs real site footage.
    - Train-on-FSP/test-on-real mAP gap and the same for FSP+Cosmos.
    - LiDAR Chamfer distance, intensity-histogram divergence and raydrop-vs-range curves vs real scans.
    - RF RSSI error vs walk-test.
    - Pseudo-sim R² vs real patrol KPIs.
16. **Data recipe:** wide seeded DR, then perceptual-hash/brightness dedup filtering, then a Cosmos pass on hard cases, then fine-tuning on a small real site set. Run a real-fraction sweep (0/1/5/10/25%) per task to set the ratio empirically rather than assuming one.

### Gaps
- UBR Simulator's actual stack (Isaac Sim version, Cosmos usage, ROS 2 distro) is unknown. Recommendations assume Isaac Sim 6.x and ROS 2 Jazzy/Humble.
- Isaac Sim support for ROS `simulation_interfaces` was not verified.
- NuRec ↔ three.js splat-format compatibility, Cosmos 3 licence terms, and Cosmos 3 input-control modalities (whether it accepts the same depth/seg/edge controls as Transfer2.5) were not verified. These need to be checked before committing the export format.
