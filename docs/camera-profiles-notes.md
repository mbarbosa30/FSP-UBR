# Camera profile notes (private)

Where each number in `gym/camera_profiles.json` comes from. This file is not shipped in the public gym bundle;
the shipped profiles carry only the numbers and a one-word source.

## low-025-rgbd

- label: legacy default: small ground robot RGB-D camera
- h: assumed
- hfov: assumed
- pitch: fixed aim, assumed

## ugv-a

- tilt: from the field clip, 39% of measurable frames had more than 10 deg of roll and 25% more than 10 deg of pitch, up to about 30 deg on banks and kerbs (118 frames with enough vertical edges, so rough). tilt_mix: 40% of captures get a roll of 10 to 25 deg either way, the rest within +-4 deg; 25% get an extra 10 to 25 deg of pitch. The twin renders the roll, so labels stay exact.

- label: variant A: wide-angle stereo camera used as a plain webcam, left eye only
- h: reported by the robot owner on 4 Dec: 19 cm above the ground; not measured by FSP. The 0.15 m in the robot's geometry file was copied from another unit's camera, so it is not used. Other heights and cameras are covered by the sweep profile, since the rig is not final
- size: reported: 672x376, left eye of a side-by-side webcam stream
- hfov: estimated by FSP (5 Dec) from a 7-minute field clip of the left-eye stream: rotation self-calibration on 768 frame pairs gives f = 252 px (90% interval 247-257) at 672x376, unrectified horizontal field of view 110 deg (108-112), vertical 74 deg, diagonal about 120 deg, close to the vendor's 110/70/120 for the wide lens. Principal point assumed at the image centre. The renderer draws a wider pinhole (render_hfov) and gym/lens.py bends it into this lens
- pitch: estimated by FSP from the same clip: mount close to level (vertical vanishing points +0.8 deg, 90% 0.35 to 1.5; horizon from standing people -0.5 deg, 90% -1.0 to -0.2). The range covers body pitch while driving: the median pitch rate is about 5 deg/s and the middle half of per-frame pitch lies within about +-3 deg
- fps: estimated by FSP: the stream is 10 fps with about 37% repeated frames, about 6.3 new frames/s while moving; not used by the renderer
- lens: estimated by FSP, see hfov; division model on the focal-normalised radius; replace with the factory calibration file when the owner shares it
- jit: estimated by FSP from the field clip: frame-to-frame pitch steps of 0.8 deg median and 2.9 deg at the 90th percentile; the simulator adds this mount jitter on top of the body's slope-following pitch and roll
- look: estimated by FSP from one 7-minute dusk clip: sky-metered exposure (11% blown and 25% crushed pixels in the tuned sim output against 10% and 26% in the field), vignetting, colour drift, motion blur in about 30% of frames, and the robot's own wheel, which is dark in the lower-left corner in 96% of real frames. Applied to 60% of frames, since it was measured at dusk only; boxes more than 70% behind the wheel are dropped

## ugv-b

- label: variant B: RGB-D camera colour stream, different mount height
- h: unknown: different from variant A, so the whole 10 to 60 cm sweep is sampled
- size: vendor spec: 1280x800 is the colour sensor's native mode; the stream mode in use is unknown
- hfov: vendor spec: colour sensor 90 x 65 deg
- pitch: unknown

## sweep

- label: height sweep for robots that do not exist yet
- h: design range 10 to 60 cm
- hfov: design range
- pitch: design range
