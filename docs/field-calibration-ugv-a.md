# ugv-a: what a real field clip says about the camera and the simulator

Source: one 7-minute clip of the left-eye stream of the wide-angle stereo camera on the first UGV (672x376, 10 fps),
recorded on 4 Dec at dusk. The clip stays on FSP machines; nothing here identifies the place, and no frame of it is in
this repo. Every number below is **estimated by FSP** from that clip with the scripts described here. It is not a
factory calibration, and it should be replaced by the calibration file the owner holds when it is shared.

## Light at the time

Sun 2 to 3 deg below the horizon (sunset about 17:11 local time, clip 17:23 to 17:30), clear sky, no rain, visibility
over 30 km (open weather model). So the scene is civil twilight: a bright western sky behind dark buildings and trees.

## Camera

| quantity | value | how |
|---|---|---|
| focal length at 672x376 | 252 px (90% bootstrap 247 to 257) | rotation self-calibration: 768 pairs of consecutive new frames, 79,096 tracked far-field points (upper 55% of the frame), closed-form rotation per pair, truncated least squares over f and two distortion terms; median angular error 0.68 px |
| lens model | division, lambda1 -0.0085, lambda2 -0.0174 (radius in units of f) | same fit; principal point assumed at the image centre |
| field of view (unrectified) | 110 deg horizontal (108 to 112), 74 deg vertical, about 120 deg diagonal | from f and the lens model; the vendor gives 110 / 70 / 120 for this lens, so the fit agrees |
| pinhole of the same centre scale | 106 deg horizontal | what a renderer without a lens model would need |
| mount pitch | close to level: +0.8 deg from vertical vanishing points (90% 0.35 to 1.5), -0.5 deg from the horizon implied by standing people at a 0.19 m lens (90% -1.0 to -0.2) | two independent methods, both within about 1 deg of level |
| roll | about +1.5 deg in the level stretches (90% 1.3 to 2.2) | vertical vanishing points |
| body motion while driving | median pitch rate 5 deg/s, roll 4 deg/s, yaw 10 deg/s; per new frame pitch steps of 0.8 deg median, 2.9 deg at the 90th percentile | per-pair rotations above |
| ground speed while moving | median 0.22 m/s, 75th percentile 0.48, 95th 1.15; forward in 74% of moving pairs | ground flow after removing rotation, flat ground, 0.19 m lens; rough |
| frame timing | 10 fps container, 37% of frames are repeats, about 6.3 new frames/s in motion | frame differences |

The lens height (0.19 m) is the owner's figure; the clip cannot measure it.

## Simulator against the field

Same camera (0.19 m, level, measured focal length), dusk, clear sky, compared on luma and colour:

| | field clip (median frame) | simulator dusk render |
|---|---|---|
| pixels at 250 or more (blown sky) | 10% (95th pct 20%) | 0% |
| pixels at 8 or less (crushed shadows) | 26% (95th pct 61%) | 0% |
| pixels in the midtones (40 to 200) | 14% | over 99% |
| sensor noise (grey levels, flat areas) | 0.3: the stream is denoised and compressed | grain 0.012 to 0.04 added on top of a clean render |

What that means for training:

1. **Lens.** Fixed in this change: `ugv-a` now carries the measured lens. `make_dataset.py` renders a wider pinhole
   (`render_hfov`, about 115 deg) so the corners are covered, and `fsp_to_coco.py` bends each frame into the lens with
   `gym/lens.py`, moving the boxes with the pixels. Tested on a synthetic frame: the box matches the warped object to the pixel.
2. **Dynamic range at dusk.** The real camera clips the sky and crushes the shadows. The simulator's dusk is flat and
   mid-grey. A backlit tone curve as a training augmentation, sampled per frame, is the next change.
3. **Ground.** At 19 cm, roughly the lower half of the real frames is close-up paving, cracks and kerbs. The simulator's ground is a flat
   untextured plane, so the lower half of a sim frame carries almost no information. Ground texture matters more for
   this camera than any other single change.
4. **Banding.** In the render checked (LED flicker 0.5, rolling shutter 0.31), these effects draw strong horizontal
   stripes across the whole frame. The real dusk clip shows none. Lower their strength, or switch them off for this profile.
5. **Body motion.** The robot pitches and rolls a few degrees, many times a second. Replayed poses are smooth. Per-frame
   pitch jitter of about +-3 deg is now in the profile; motion blur to match is part of item 2.
6. **Repeated frames.** About a third of frames are repeats. Dedup before labelling (`gym/dedup.py`), and do not count
   repeats as independent test frames.

## What the clip shows, frame by frame

Reviewed at one frame every 5 seconds (84 frames), plus measurements over all 4,200.

**Route and terrain.** Asphalt road with lane markings and a zebra crossing; cracked irregular paving; concrete kerbs,
which the robot climbs; gravel shoulders; grass verges; a steep grass embankment, where the robot sits tilted for about
30 seconds; tall dry grass, weeds and pampas grass; bare earth with rubble and a metal stake sticking up. Long stops
(for example 40 seconds parked next to a post on paving).

**Things in view.** Lamp posts with disc tops, road signs, steel crowd barriers (a fence-like object at close range),
concrete blocks and bollards, parked cars, low office buildings, pine trees, a billboard. People are the operators: from
a 19 cm lens they are mostly legs and shoes within 1 to 3 m, often cut off at the top of the frame, and sometimes
holding a tablet.

**Pose.** The horizon is rarely level. In the frames where tilt could be measured from vertical edges, 39% had more
than 10 deg of roll and 25% more than 10 deg of pitch; on the embankment and kerbs it reaches about 30 deg. Body pitch
and roll change at about 5 deg/s on average, with jolts of several degrees between frames.

**Image quality.**
- Exposure is set by the sky. The ground's median brightness is 10 to 17 out of 255 in almost every frame, so the lower
  half (where a 19 cm camera sees most objects) is close to black at dusk.
- The robot's own body is in the frame: the left edge, lower half, is dark in 96% of frames, and a tyre tread is
  visible there when the scene is bright.
- Dark corners (vignetting), and a haze or flare when facing the sun.
- Motion blur on the ground when driving and on jolts; roughly 30% of frames are soft.
- Grass stems sweep across the lens at a few centimetres, blurred and partly see-through.
- Colour shifts between frames: magenta and green casts in the sky and shadows.
- No banding from lights: there are no artificial lights in this clip.

## How the simulator should change for this robot

Done so far (5 Dec): items 1 (camera follows the body, plus jitter), 2 (close-range cracks and grit on ground
surfaces; kerbs and slopes as geometry still to do), 3, 4 and 6 as a gym post-process (`gym/look.py`), and 7. See
[sim-stack.md](sim-stack.md) for which simulator does what.

Ordered by how much each change should close the gap for a 19 cm camera. Each names where it goes.

1. **Camera follows the body.** `povUpdate()` in `c-robots.js` levels the camera (yaw only), so a sim frame is never
   tilted. Take pitch and roll from the robot's pose on the terrain, then add the measured jitter (about 5 deg/s, jolts
   of 1 to 3 deg per frame). Real frames have more than 10 deg of roll in about 4 of 10 measurable frames.
2. **Ground at 19 cm.** Ground planes use a 512 px speckle texture (`groundMat` in `a-core.js`). At 19 cm that is a
   smooth blur. Add paving and asphalt textures with cracks and joints, lane markings, gravel and grass, and real
   geometry for kerbs (10 to 15 cm steps) and slopes (up to 30 deg).
3. **Exposure metered on the sky.** Tone mapping uses a fixed exposure per time of day. Add auto-exposure that meters
   the whole frame, so a bright sky crushes the ground as it does in the field, and sample a backlit tone curve as an
   augmentation.
4. **The robot's own body in view.** Add the front wheel and bumper as a fixed occluder in the left part of the frame
   for `ugv-a`, and exclude that area from the boxes' visible fraction.
5. **Near-field vegetation and close people.** Grass stems and weeds at 0 to 30 cm from the lens, moving with the
   robot; operators' legs at 1 to 3 m, cut off by the frame. Add steel crowd barriers, kerbs, bollards and lamp posts to
   the props, since the detector must not confuse them with fence damage or anomalies.
6. **Lens effects.** Vignetting (dark corners), flare toward the sun, motion blur from the body rate, and per-frame
   white-balance drift. The lens shape itself is done (`gym/lens.py`).
7. **Banding only when lights call for it.** The flicker effect (`uFlick` in the lens pass, `m-train.js`) draws about 24
   stripes per frame at up to 18% strength whenever it is dusk or night. Mains flicker under a rolling shutter gives a few
   broad bands, and only when LED or sodium lights are in view. Tie it to lights in the scene and use 2 to 4 bands.
8. **Repeated frames and stops.** About a third of frames are repeats, and the robot spends long stretches still.
   Dedup before labelling and test, and include parked views in the sim schedule.

## Content of the clip

A COCO detector (pretrained, not ours) on the 1,917 new frames found people in 573 frames (median 223 px tall, so most
are close to the robot), cars in about 200, trucks in about 150. Faces are visible: blur before anyone labels, and the
clip needs written permission from the owner before any training use (see `real-data.md`).
