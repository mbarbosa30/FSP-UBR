"""Time series pulled from the ring and the detections for the replay: odom path, battery V/A, power, detection boxes.
Every key name below is an ASSUMPTION (the ring's payload is not described); the keys that were actually used are
recorded in the output so the first real file shows which guess held."""
from __future__ import annotations

import math
from collections import defaultdict

from .common import finite, write_json

NESTED = ("pose", "position", "pos", "twist", "linear", "odom", "data", "state")
X_KEYS, Y_KEYS = ("x", "pos_x", "px", "east", "x_m"), ("y", "pos_y", "py", "north", "y_m")
XY_LIST_KEYS = ("xy", "pos", "position", "p")
YAW_KEYS = ("yaw", "theta", "heading", "th", "yaw_rad")
SPEED_KEYS = ("vx", "v", "speed", "lin", "linear_x", "v_mps", "speed_mps")
VOLT_KEYS = ("v", "volt", "volts", "voltage", "voltage_v", "batt_v", "bat_v", "vbat", "battery_v", "pack_v")
AMP_KEYS = ("a", "amp", "amps", "current", "current_a", "batt_a", "bat_a", "i", "pack_a")
WATT_KEYS = ("w", "power_w", "watts", "p_w", "discharge_w")


def _find(rec, keys, nested=NESTED):
    """First finite number under one of keys, at top level or one level inside a nested dict. -> (path, value) or (None, None)."""
    for k in keys:
        v = rec.get(k)
        if finite(v):
            return k, float(v)
    for n in nested:
        sub = rec.get(n)
        if isinstance(sub, dict):
            for k in keys:
                v = sub.get(k)
                if finite(v):
                    return f"{n}.{k}", float(v)
    return None, None


def _xy(rec):
    kx, x = _find(rec, X_KEYS)
    ky, y = _find(rec, Y_KEYS)
    if x is not None and y is not None:
        return kx + "," + ky, x, y
    for k in XY_LIST_KEYS:
        v = rec.get(k)
        if isinstance(v, (list, tuple)) and len(v) >= 2 and finite(v[0]) and finite(v[1]):
            return k + "[0,1]", float(v[0]), float(v[1])
    return None, None, None


def _yaw(rec):
    k, v = _find(rec, YAW_KEYS)
    if v is not None:
        return k, v
    for n in ("orientation", "quat", "q"):
        q = rec.get(n)
        if not isinstance(q, dict) and isinstance(rec.get("pose"), dict):
            q = rec["pose"].get(n)
        if isinstance(q, dict) and all(finite(q.get(c)) for c in ("z", "w")):
            x, y, z, w = (float(q.get(c, 0.0)) for c in ("x", "y", "z", "w"))
            return n + "->yaw", math.atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z))
    return None, None


class Series:
    def __init__(self, hz: float = 5.0, slow_hz: float = 1.0):
        self.hz, self.slow = hz, slow_hz
        self.odom = defaultdict(lambda: {"t": [], "x": [], "y": [], "yaw": [], "v": []})
        self.bat = defaultdict(lambda: {"t": [], "v": [], "a": [], "w": []})
        self.pwr = defaultdict(lambda: {"t": [], "v": [], "a": [], "w": []})
        self.dets = defaultdict(list)
        self.last_bucket = {}
        self.used = defaultdict(lambda: defaultdict(int))
        self.seen_ring = defaultdict(int)
        self.no_xy = 0

    def _new(self, key, mono, hz):
        b = int(mono * hz)
        if self.last_bucket.get(key) == b:
            return False
        self.last_bucket[key] = b
        return True

    def add_ring(self, boot, typ, mono, rec):
        if boot is None or mono is None:
            return
        if typ == "odom":
            p, x, y = _xy(rec)
            if x is None:
                self.no_xy += 1
                return
            if not self._new((boot, "odom"), mono, self.hz):
                return
            self.used["odom"][p] += 1
            o = self.odom[boot]
            o["t"].append(round(mono, 3)); o["x"].append(round(x, 3)); o["y"].append(round(y, 3))
            ky, yaw = _yaw(rec)
            o["yaw"].append(None if yaw is None else round(yaw, 4))
            if ky:
                self.used["odom.yaw"][ky] += 1
            ks, v = _find(rec, SPEED_KEYS, ("twist", "linear"))
            o["v"].append(None if v is None else round(v, 3))
            if ks:
                self.used["odom.speed"][ks] += 1
        elif typ in ("battery", "power"):
            if not self._new((boot, typ), mono, self.slow):
                return
            kv, v = _find(rec, VOLT_KEYS, ("battery", "pack", "data"))
            ka, a = _find(rec, AMP_KEYS, ("battery", "pack", "data"))
            kw, w = _find(rec, WATT_KEYS, ("battery", "pack", "data"))
            if v is None and a is None and w is None:
                return
            tgt = self.bat if typ == "battery" else self.pwr
            s = tgt[boot]
            s["t"].append(round(mono, 3))
            for lst, val in ((s["v"], v), (s["a"], a), (s["w"], w)):
                lst.append(None if val is None else round(val, 4))
            for name, k in (("v", kv), ("a", ka), ("w", kw)):
                if k:
                    self.used[typ + "." + name][k] += 1

    def add_det(self, boot, d):
        if boot is None or not d["boxes"]:
            return
        t = d["frame_t"] if d["frame_t"] is not None else d["mono_s"]
        if t is None:
            return
        fs = d["frame_size"]
        self.dets[boot].append([round(t, 3), [[b["cls_idx"] if b["cls_idx"] is not None else -1, None if b["conf"] is None else round(b["conf"], 3)]
                                              + [round(v, 1) for v in b["xyxy"]] for b in d["boxes"]],
                                [int(fs[0]), int(fs[1])] if fs else None])

    def as_dict(self):
        for lst in self.dets.values():
            lst.sort(key=lambda r: r[0])
        boots = {}
        for b in set(self.odom) | set(self.bat) | set(self.pwr) | set(self.dets):
            boots[b] = {"odom": dict(self.odom[b]) if b in self.odom else None, "battery": dict(self.bat[b]) if b in self.bat else None,
                        "power": dict(self.pwr[b]) if b in self.pwr else None, "detections": self.dets.get(b, [])}
        return {"schema": "fsp.native-series/0.1", "ASSUMED": "key names for odom x,y,yaw,speed, battery V/A/W are guesses; 'keys_used' shows which matched",
                "odom_hz": self.hz, "battery_hz": self.slow, "keys_used": {k: dict(v) for k, v in self.used.items()},
                "odom_lines_without_xy": self.no_xy, "boots": boots}

    def write(self, path):
        write_json(path, self.as_dict())
