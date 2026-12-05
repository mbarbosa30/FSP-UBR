# Which simulator does what

FSP uses three simulators, each for the part it does best. Field data decides the targets for all three
(docs/field-calibration-ugv-a.md).

| job | simulator | why |
|---|---|---|
| Shareable twin, hub demos, cheap synthetic frames at volume on any machine | browser twin (`simulator/`, three.js) | runs in any browser and headless on the DGX; labelled frames, depth, lidar and scenarios in one capture; no licence or GPU vendor lock |
| Rover body on terrain: kerbs, slopes, paving, skid-steer turns, stops; the camera's pitch and roll | MuJoCo (`sim3d/rover_terrain.py`), later MuJoCo Warp on the GPU | accurate contact physics with height fields, fast, runs on aarch64 (the DGX Spark); MuJoCo Warp runs thousands of worlds in parallel and has a batch camera renderer |
| Camera-accurate frames: real exposure, glare, motion blur, the stereo pair and depth as the camera computes them | Isaac Sim with the camera vendor's extension, on the DGX Spark | ray-traced rendering and a stereo-camera model of this exact camera family; synthetic-data tooling for labels |

## Why not only Isaac Sim

- Isaac Sim's aarch64 build is supported on the DGX Spark only, and has to be built from source. Users report GPU
  physics and renderer start-up problems on that machine, fixed by specific driver versions. Worth a pilot, not a
  dependency.
- The camera vendor's Isaac Sim extension models this stereo camera for capture without its SDK; its streaming path is
  built around the newer camera family.
- It cannot run in a browser, so it cannot be the public twin or the hub's demo.

## Why not only MuJoCo

- Its strength is contact physics. Its renderer is plain, so it does not by itself reproduce the camera faults the field
  clip shows.

## What runs now

- Browser twin: camera bolted to the body (pitch and roll follow slopes and kerbs, plus the measured mount jitter),
  close-range cracks and grit on ground surfaces, mains flicker as a few broad bands only when site lights are on.
- Gym post-process: the measured lens (`gym/lens.py`) and the measured field look (`gym/look.py`): sky-metered
  exposure, vignetting, colour drift, motion blur and the robot's own wheel in view.
- MuJoCo check (`sim3d/rover_terrain.py`): a skid-steer rover on a height field with paving joints, an 8 cm kerb, a
  25 deg bank and gravel. With **assumed** dimensions (0.60 x 0.44 m body, 10 cm wheels, 14 kg) and 1.2 to 2 cm surface
  roughness, it shakes the camera at about 3 deg/s median pitch rate against 5.4 in the field, and it stalls on the
  kerb. The real rover climbs kerbs, so its wheels or suspension differ: the rover's geometry file (dimensions, wheel
  radius, mass) is the next input. When the rates match, its pose traces replace the jitter model in the twin.

## Next

1. Rover geometry from the robot's own geometry file into `sim3d/` (dimensions, wheels, camera mount), then fit surface
   roughness until the pitch and roll rates match the field.
2. Export pose traces from MuJoCo and replay them in the browser twin's captures.
3. Isaac Sim pilot on the DGX Spark: one site, the stereo camera model, 500 frames; score the same detector on them and
   on the browser twin's frames against the field clip's labelled frames. Keep whichever gets closer to the field.
