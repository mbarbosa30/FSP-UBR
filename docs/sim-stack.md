# Which simulator does what

Field data sets the targets for every simulator (docs/field-calibration-ugv-a.md).

| job | where it runs | status |
|---|---|---|
| Camera-accurate frames on the real site stages: ray-traced light, the real terrain, kerbs, slab lips, fences, vegetation | the partner's Isaac Sim stages, rendered headless on the DGX Sparks | **exists** on the partner side. FSP adds scenarios as a session layer (`fsp_to_usd.py`, Replicator labels in FSP's class table) and never writes into a stage |
| Rover body on kerbs, slab lips and slopes | the partner's PhysX bench for the rover | **exists** on the partner side (kerb and slab-lip crossing tests). FSP takes its pose traces instead of modelling the rover itself |
| Shareable twin, hub demos, cheap labelled frames at volume, public generic sites | browser twin (`simulator/`) | runs now; the only one that can be public |

An earlier draft here proposed an Isaac Sim pilot and a separate MuJoCo rover model. Both duplicated what the partner
already runs, so they were dropped.

## What the browser twin and the gym now take from the field

- Camera bolted to the body: pitch and roll follow the terrain, plus measured mount jitter, plus a per-capture body
  tilt drawn to match the clip (about 4 in 10 captures rolled 10 to 25 deg, 1 in 4 pitched as much).
- Close-range cracks and grit on ground surfaces; mains flicker as a few broad bands only with site lights on.
- Gym post-process: the measured lens (`gym/lens.py`) and field look (`gym/look.py`).
- Captures re-render when the camera profile or the simulator generation changes (`SIM_GEN` in `make_dataset.py`).

## Rover camera

The camera is 0.19 m above the ground (confirmed). Any renderer that uses a rover camera, the partner's stages included,
renders from 0.19 m. Older planning figures of 0.40 m are superseded. The field clip from that camera is the reference
for every look and motion setting.
