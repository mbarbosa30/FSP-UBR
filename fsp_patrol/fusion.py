"""Two or more bearings become a position. One bearing stays a line.

Pure arithmetic, no torch. A crossing under 15 degrees is refused: the fix would be a long smear.
Nothing here aims a weapon or sends anything to intercept. The position is for eyes and an alert.
"""
import math


def _normal(deg):
    r = math.radians(float(deg))
    return -math.sin(r), math.cos(r), r


def crossing_deg(deg_a, deg_b):
    """Angle between two look-directions, 0 to 90. Parallel lines are 0."""
    ra, rb = math.radians(float(deg_a)), math.radians(float(deg_b))
    dot = abs(math.cos(ra) * math.cos(rb) + math.sin(ra) * math.sin(rb))
    dot = min(1.0, max(0.0, dot))
    return math.degrees(math.acos(dot))


def bearing_fix(observations, min_cross_deg=15.0):
    """Least-squares position from bearings.

    Each observation is (xy, deg, sigma_deg). Returns (x, y, cov) or None.
    cov is the 2x2 covariance in the same units as xy. A pair that crosses
    under min_cross_deg returns None.
    """
    obs = list(observations)
    if len(obs) < 2:
        return None
    widest = 0.0
    for i in range(len(obs)):
        for j in range(i + 1, len(obs)):
            widest = max(widest, crossing_deg(obs[i][1], obs[j][1]))
    if widest < float(min_cross_deg):
        return None
    rough = _solve(obs, None)
    if rough is None:
        return None
    return _solve(obs, rough)


def _solve(obs, centre):
    ata = [[0.0, 0.0], [0.0, 0.0]]
    atb = [0.0, 0.0]
    for xy, deg, sigma in obs:
        nx, ny, _ = _normal(deg)
        if centre is None:
            scale = 1.0
        else:
            reach = math.hypot(centre[0] - xy[0], centre[1] - xy[1])
            scale = max(reach, 1.0) * max(math.radians(float(sigma)), 1e-4)
        w = 1.0 / scale
        a0, a1 = w * nx, w * ny
        b = w * (nx * xy[0] + ny * xy[1])
        ata[0][0] += a0 * a0
        ata[0][1] += a0 * a1
        ata[1][0] += a1 * a0
        ata[1][1] += a1 * a1
        atb[0] += a0 * b
        atb[1] += a1 * b
    det = ata[0][0] * ata[1][1] - ata[0][1] * ata[1][0]
    if abs(det) < 1e-12:
        return None
    x = (atb[0] * ata[1][1] - ata[0][1] * atb[1]) / det
    y = (ata[0][0] * atb[1] - atb[0] * ata[1][0]) / det
    cov = [[ata[1][1] / det, -ata[0][1] / det], [-ata[1][0] / det, ata[0][0] / det]]
    return (x, y, cov)


def tdoa_fix(receivers, times, speed_mps=343.0):
    """Position from arrival times at three or more robots. Needs a shared clock.

    Times are seconds. The search is a grid around the robots. Returns (x, y) or None.
    """
    if len(receivers) < 3 or len(times) != len(receivers):
        return None
    t0 = min(times)
    deltas = [float(speed_mps) * (float(t) - t0) for t in times]
    xs = [float(p[0]) for p in receivers]
    ys = [float(p[1]) for p in receivers]
    pad = max(abs(d) for d in deltas) + 5.0
    lo_x, hi_x = min(xs) - pad, max(xs) + pad
    lo_y, hi_y = min(ys) - pad, max(ys) + pad
    best, err = None, None
    steps = 41
    for ix in range(steps):
        x = lo_x + (hi_x - lo_x) * ix / (steps - 1)
        for iy in range(steps):
            y = lo_y + (hi_y - lo_y) * iy / (steps - 1)
            d0 = math.hypot(x - xs[0], y - ys[0])
            e = 0.0
            for i in range(1, len(receivers)):
                di = math.hypot(x - xs[i], y - ys[i])
                gap = (di - d0) - (deltas[i] - deltas[0])
                e += gap * gap
            if err is None or e < err:
                best, err = (x, y), e
    return best


def inside_covariance(xy, estimate, n_sigma=2.0):
    """True when xy sits inside the ellipse of the fix. estimate is (x, y, cov)."""
    x, y, cov = estimate
    dx, dy = xy[0] - x, xy[1] - y
    det = cov[0][0] * cov[1][1] - cov[0][1] * cov[1][0]
    if det <= 1e-18:
        return False
    inv00, inv01 = cov[1][1] / det, -cov[0][1] / det
    inv10, inv11 = -cov[1][0] / det, cov[0][0] / det
    m = dx * (inv00 * dx + inv01 * dy) + dy * (inv10 * dx + inv11 * dy)
    return m <= float(n_sigma) ** 2
