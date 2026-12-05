"""Rover-on-terrain physics check (MuJoCo): does a small skid-steer rover on paving, kerbs and slopes shake its camera
the way the field clip shows? If yes, the terrain roughness here becomes the body-motion model the renderers use.

Field targets (ugv-a clip, docs/field-calibration-ugv-a.md), measured between new frames while moving:
  pitch rate p50 5.4 deg/s, p90 21.5; roll rate p50 4.0, p90 17.3; yaw rate p50 10.5; speed p50 0.22 m/s.
Rover size, mass and wheels are ASSUMED (the owner has not published them): 0.60 x 0.44 m body, 4 wheels r 0.10 m,
14 kg. Camera mount 0.19 m above the ground at the front.

python3 sim3d/rover_terrain.py --rough 0.006 --seconds 120   ->  prints the same rate percentiles as the field.
"""
import argparse, json, math

import mujoco
import numpy as np

XML = """
<mujoco model="ugv-check">
  <option timestep="0.002" integrator="implicitfast"/>
  <asset><hfield name="ground" nrow="{n}" ncol="{n}" size="{half} {half} {zmax} 0.05"/></asset>
  <worldbody>
    <geom type="hfield" hfield="ground" friction="0.9 0.01 0.001"/>
    <body name="base" pos="{x0} 0 0.25">
      <freejoint/>
      <geom type="box" size="0.30 0.22 0.06" mass="12" pos="0 0 0.03"/>
      <site name="cam" pos="0.30 0 0.09"/>
      {wheels}
    </body>
  </worldbody>
  <actuator>{acts}</actuator>
</mujoco>"""
WHEEL = """<body name="w{i}" pos="{x} {y} -0.03"><joint name="j{i}" type="hinge" axis="0 1 0" damping="0.02"/>
        <geom type="cylinder" size="0.10 0.03" euler="90 0 0" mass="0.5" friction="1.1 0.02 0.001" condim="4"/></body>"""


def terrain(n, half, rough, seed):
    """Height map (m): fine roughness everywhere, an 8 cm kerb, a 25 deg bank, a gravel patch, paving joints."""
    r = np.random.default_rng(seed)
    xs = np.linspace(-half, half, n)
    X, Y = np.meshgrid(xs, xs)
    h = np.zeros((n, n))
    # fine roughness: smoothed white noise at about 3 cm correlation
    from numpy.fft import fft2, ifft2, fftfreq
    k = np.sqrt(fftfreq(n, d=2 * half / n)[:, None] ** 2 + fftfreq(n, d=2 * half / n)[None, :] ** 2)
    spec = np.exp(-(k * 0.03) ** 2 * 20) * (k > 0)
    noise = np.real(ifft2(fft2(r.standard_normal((n, n))) * spec)); noise /= noise.std()
    h += rough * noise
    h += 0.004 * ((np.abs(np.sin(X * 2 * np.pi / 0.45)) < 0.03) | (np.abs(np.sin(Y * 2 * np.pi / 0.45)) < 0.03)) * -1   # joints
    h += np.where(X > 2.0, 0.08, 0.0)                                       # kerb at x = 2 m (8 cm: a 10 cm wheel cannot climb more)
    h += np.where(X > 5.0, np.tan(np.radians(25)) * np.minimum(X - 5.0, 2.0), 0.0)   # bank from x = 5 to 7 m
    h += np.where((X > 7.0) & (X < 9.5), 0.02 * r.standard_normal((n, n)).clip(-2, 2), 0.0)   # gravel on top
    return h - h.min()


def run(rough=0.006, seconds=120.0, seed=0, speed=0.22, yaw_rate=10.0):
    n, half = 512, 6.0
    h = terrain(n, half, rough, seed); zmax = float(h.max()) + 1e-3
    pos = [(0.22, 0.25), (0.22, -0.25), (-0.22, 0.25), (-0.22, -0.25)]
    wheels = "".join(WHEEL.format(i=i, x=x, y=y) for i, (x, y) in enumerate(pos))
    acts = "".join(f'<velocity joint="j{i}" kv="2.0" ctrlrange="-8 8"/>' for i in range(4))
    m = mujoco.MjModel.from_xml_string(XML.format(n=n, half=half, zmax=zmax, wheels=wheels, acts=acts, x0=-half + 0.8))
    m.hfield_data[:] = (h / zmax).ravel()
    d = mujoco.MjData(m)
    cam = mujoco.mj_name2id(m, mujoco.mjtObj.mjOBJ_SITE, "cam")
    r, dt_rec, out = np.random.default_rng(seed), 0.1, []
    steps = int(seconds / m.opt.timestep); rec = int(dt_rec / m.opt.timestep)
    turn = 0.0
    for s in range(steps):
        t = s * m.opt.timestep
        if s % int(2.0 / m.opt.timestep) == 0:      # a new manoeuvre every 2 s: straight, or a turn at about yaw_rate
            turn = float(r.choice([0, 0, 0, -1, 1])) * math.radians(yaw_rate)
        v = speed / 0.10; dv = turn * 0.25 / 0.10 * 6.0   # skid steer needs more differential than geometry says
        d.ctrl[:] = [v - dv, v + dv, v - dv, v + dv]
        mujoco.mj_step(m, d)
        x = d.qpos[0]
        if x > half - 0.8:                           # loop the course
            d.qpos[0] = -half + 0.8; d.qpos[2] = 0.3; d.qvel[:] = 0
        if s % rec == 0 and t > 2:
            R = d.site_xmat[cam].reshape(3, 3)
            fwd, left, up = R[:, 0], R[:, 1], R[:, 2]
            out.append((math.degrees(math.asin(np.clip(fwd[2], -1, 1))), math.degrees(math.asin(np.clip(-left[2], -1, 1))),
                        math.degrees(math.atan2(fwd[1], fwd[0])), float(np.hypot(*d.qvel[:2]))))
    o = np.array(out)
    rate = lambda a: np.abs(np.diff(np.unwrap(np.radians(a)))) * 180 / math.pi / dt_rec
    pct = lambda a: [round(float(v), 1) for v in np.percentile(a, [50, 90])]
    return {"rough_m": rough, "seconds": seconds, "pitch_rate_p50_p90": pct(rate(o[:, 0])), "roll_rate_p50_p90": pct(rate(o[:, 1])),
            "yaw_rate_p50_p90": pct(rate(o[:, 2])), "speed_p50": round(float(np.median(o[:, 3])), 2),
            "abs_roll_over_10deg": round(float(np.mean(np.abs(o[:, 1]) > 10)), 3), "abs_pitch_over_10deg": round(float(np.mean(np.abs(o[:, 0]) > 10)), 3)}


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--rough", type=float, nargs="+", default=[0.006]); ap.add_argument("--seconds", type=float, default=120)
    a = ap.parse_args()
    for rg in a.rough:
        print(json.dumps(run(rg, a.seconds)))
    print(json.dumps({"field": {"pitch_rate_p50_p90": [5.4, 21.5], "roll_rate_p50_p90": [4.0, 17.3], "yaw_rate_p50_p90": [10.5, 33.3], "speed_p50": 0.22}}))
