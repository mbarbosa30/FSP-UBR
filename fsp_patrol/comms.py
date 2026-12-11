"""What the robots, the site brain and the people can say to each other.

A cue is a few bytes: class, bearing, confidence, time. A clip moves only when the
site brain asks. Each body carries some of the radios below. The site picks the
fastest one that is up, in reach, and big enough for the message.

Every range, latency, loss and byte budget is ASSUMED until a radio is measured.
The cipher is not here. A message is marked authenticated by the radio stack.
A homemade cipher is out of scope. Nothing in a message orders an intercept.
"""

# needs: tower (site cellular), peer (another radio in range), los (clear line),
# sky (a terminal that can see a satellite), dock (ethernet at a charger).
LINKS = {
    "lte": {"band": "LTE/5G, 700 MHz to 3.8 GHz", "hardware": "cellular modem",
            "bytes": 100000, "latency_s": 0.05, "loss": 0.01, "range_m": None, "needs": "tower"},
    "mesh": {"band": "Wi-Fi, 2.4 and 5 GHz", "hardware": "mesh radio",
             "bytes": 2000, "latency_s": 0.40, "loss": 0.08, "range_m": 200.0, "needs": "peer"},
    "lora": {"band": "868 MHz", "hardware": "LoRa module",
             "bytes": 40, "latency_s": 1.20, "loss": 0.05, "range_m": 800.0, "needs": "peer"},
    "uhf": {"band": "430 MHz", "hardware": "site radio, same band as the team's handhelds",
            "bytes": 32, "latency_s": 0.35, "loss": 0.06, "range_m": 400.0, "needs": "peer"},
    "mmwave": {"band": "60 GHz", "hardware": "short-range line-of-sight radio",
               "bytes": 80000, "latency_s": 0.02, "loss": 0.12, "range_m": 15.0, "needs": "los"},
    "ir": {"band": "near infrared", "hardware": "IR LED and the camera",
           "bytes": 24, "latency_s": 0.20, "loss": 0.15, "range_m": 20.0, "needs": "los"},
    "acoustic": {"band": "near-ultrasonic chirp", "hardware": "speaker and microphones already on the body",
                 "bytes": 16, "latency_s": 1.50, "loss": 0.25, "range_m": 30.0, "needs": "peer",
                 "per_min": 4},
    "sat": {"band": "L-band", "hardware": "satellite terminal on a mast or a larger body",
            "bytes": 200, "latency_s": 0.80, "loss": 0.04, "range_m": None, "needs": "sky"},
    "dock": {"band": "wired", "hardware": "ethernet at the charger",
             "bytes": 10000000, "latency_s": 0.01, "loss": 0.0, "range_m": 0.0, "needs": "dock"},
}

# A patrol rover. A mast adds sat and mmwave. The dock is the charger, not a radio.
ROVER = ("lte", "mesh", "lora", "uhf", "ir", "acoustic", "dock")
MAST = ROVER + ("sat", "mmwave")

CUE_BYTES = 12
CLIP_BYTES = 8000
VOICE_BYTES = 2000

# Which physical links are switched on in each site mode. "down" keeps only
# light, sound, a close millimetre-wave radio, and the wire at a charger.
_MODE = {
    "lte": ("lte", "mesh", "lora", "uhf", "mmwave", "ir", "acoustic", "sat", "dock"),
    "mesh": ("mesh", "lora", "uhf", "mmwave", "ir", "acoustic", "sat", "dock"),
    "subghz": ("lora", "uhf", "ir", "acoustic", "dock"),
    "down": ("mmwave", "ir", "acoustic", "dock"),
}


def cue(klass, bearing_deg, confidence, t):
    """The default thing a robot sends. Small enough for every link, including a chirp."""
    return {"kind": "cue", "class": klass, "bearing_deg": round(float(bearing_deg), 1),
            "confidence": round(float(confidence), 3), "t": float(t), "bytes": CUE_BYTES, "authenticated": True}


def stamp(klass, bearing_deg, confidence, t, toa_s):
    """Arrival time for a fleet fix. A chirp cannot carry it, so a dead radio keeps the bearing and loses the fix."""
    return {"kind": "stamp", "class": klass, "bearing_deg": round(float(bearing_deg), 1),
            "confidence": round(float(confidence), 3), "t": float(t), "toa_s": round(float(toa_s), 4),
            "bytes": 20, "authenticated": True}


def clip_request():
    """A frame or a short clip. LTE, a close millimetre-wave radio, or the charger."""
    return {"kind": "clip", "bytes": CLIP_BYTES, "authenticated": True}


def team_voice():
    """A short relay of a person's voice. LTE or the Wi-Fi mesh. A chirp cannot carry it."""
    return {"kind": "voice", "bytes": VOICE_BYTES, "authenticated": True}


def fits(message, link):
    spec = LINKS.get(link)
    return bool(spec) and int(message.get("bytes") or 0) <= int(spec["bytes"])


def _in_reach(link, peer_m, los, docked, sky):
    spec = LINKS[link]
    need = spec["needs"]
    if need == "tower":
        return True
    if need == "sky":
        return bool(sky)
    if need == "dock":
        return bool(docked)
    reach = spec["range_m"]
    if peer_m is None or float(peer_m) > float(reach):
        return False
    if need == "los":
        return bool(los)
    return True


def pick(message, mode="lte", peer_m=None, los=False, docked=False, sky=False, fitted=None, blocked=()):
    """Fastest link that this body has, that is switched on, in reach, and fits."""
    fitted = tuple(fitted or ROVER)
    up = _MODE.get(mode, _MODE["down"])
    blocked = set(blocked or ())
    best, best_key = None, None
    for name in fitted:
        if name in blocked or name not in up or name not in LINKS:
            continue
        if not fits(message, name):
            continue
        if not _in_reach(name, peer_m, los, docked, sky):
            continue
        key = (float(LINKS[name]["latency_s"]), float(LINKS[name]["loss"]))
        if best_key is None or key < best_key:
            best, best_key = name, key
    return best


def choose_link(radio, peer_m=None):
    """Older three-way choice. lte, mesh, or a chirp when the radios are down."""
    if radio == "lte":
        return "lte"
    if radio == "mesh":
        return "mesh"
    if peer_m is not None and float(peer_m) <= float(LINKS["acoustic"]["range_m"]):
        return "acoustic"
    return None


def deliver(message, link, roll):
    """None when the message is too big, unauthenticated, or lost. Otherwise the arrival delay."""
    if not message.get("authenticated"):
        return None
    if link is None or not fits(message, link):
        return None
    spec = LINKS[link]
    if float(roll) < float(spec["loss"]):
        return None
    return {"link": link, "band": spec["band"], "arrive_s": float(spec["latency_s"]), "bytes": int(message["bytes"])}
