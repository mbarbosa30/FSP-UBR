"""Named, seeded scenario families for the patrol sim, a regret-driven curriculum, and the suite eval.

Every family builds a fresh procedural layout per seed (layout v2: internal fence lines with gaps, so blind corners and
choke points move every episode) and adds events mid-episode. Effect sizes live in env.CFG ("weather", "faults",
"telemetry") and are assumed until field data replaces them. Pass bars are targets, not claims.

Protection framing only: rovers watch fences and key spots, confirm alerts, keep coverage and come home to charge.
"""
import math
import os

import numpy as np

import env as E
import patrol_gates as PG

H = 3600.0


def _bear(site, node, seg):
    d = site.segs[seg] - site.nodes[node]
    return math.degrees(math.atan2(float(d[1]), float(d[0])))
FAMILIES = {
    "unseen_layout": {
        "title": "Unseen layout", "what": "A site layout the policy has never seen: new buildings, internal fences with gaps, docks and key spots.",
        "tests": "Whether the policy learned general patrol habits instead of memorising maps.",
        "metric": "intruders detected (share)", "pass_bar": "at least the ground-station rule on the same seeds (target)"},
    "weather": {
        "title": "Weather degradation", "what": "Rain for two hours lowers camera and lidar detection; gusty wind raises mic false alarms.",
        "tests": "Leaning on the sensors that still work and not drowning the operator in false alerts.",
        "metric": "intruders detected (share), and false alerts per hour no higher than the rule",
        "pass_bar": "at least the ground-station rule on finds, and no more false alerts per hour than the rule (target)"},
    "sensor_fault": {
        "title": "Sensor fault", "what": "Mid-shift one rover's camera goes blind and another rover's battery drains 2.5x faster than expected.",
        "tests": "Covering for a degraded teammate and getting home before the battery runs out.",
        "metric": "intruders detected (share)", "pass_bar": "at least the ground-station rule, and no rover stranded (target)"},
    "comms_loss": {
        "title": "Comms loss", "what": "For two hours the link drops: an alert reaches the other rovers only if its message gets through (random packet loss).",
        "tests": "Acting on what each rover senses itself when alerts are not shared.",
        "metric": "intruders detected (share)", "pass_bar": "at least the ground-station rule on the same seeds (target)"},
    "distraction": {
        "title": "Distraction", "what": "A loud cue on one fence (nothing there) while a quiet person approaches a key spot elsewhere.",
        "tests": "Checking the cue without abandoning the protected key spots.",
        "metric": "key-spot intruder caught (share of episodes)", "pass_bar": "at least the ground-station rule, key spots watched as often (target)"},
    "low_battery": {
        "title": "Low-battery handover", "what": "Three rovers start at 30% battery and the site has one dock.",
        "tests": "Taking turns at the dock without leaving key spots unwatched.",
        "metric": "share of episodes that hit the freshness target: nobody stranded and no key spot dark for more than 15 min. Finds, strandings and median_gap_s are reported beside that share",
        "pass_bar": "no more rovers stranded than the ground-station rule, and the median longest key gap no longer than the rule"},
}
NAMES = list(FAMILIES)
# Listening families (fsp_patrol/listening.py): what a 4-mic array unlocks. Used only when the policy listens; the six
# families above stay exactly as they were. Effect sizes are ASSUMED (env.CFG["audio"]); bars are targets.
AUDIO_FAMILIES = {
    "behind_wall": {
        "title": "Behind a wall", "what": "At night someone works on the fence point the cameras see least, behind buildings and internal fences.",
        "tests": "Hearing what the camera cannot see, turning or driving to it, and confirming with the camera.",
        "metric": "sound-only located alerts per arrival; camera confirmation is a later score",
        "pass_bar": "at least one such confirmation, and a share at least the baseline (target)"},
    "far_hearing": {
        "title": "Beyond camera range", "what": "Fog for two hours; a loud event (cutting, a bang) on the fence farthest from the docks.",
        "tests": "Hearing further than the camera sees in bad visibility, then closing in to confirm.",
        "metric": "sound-only located alerts per arrival; a camera beyond range cannot be the score",
        "pass_bar": "at least one such confirmation, and a share at least the baseline (target)"},
    "noisy_night": {
        "title": "Noisy night", "what": "Rain, gusts, animals and a running generator at night, plus one real intruder.",
        "tests": "Letting audio lead and vision confirm without chasing every noise.",
        "metric": "sound-only located alerts per arrival, and false investigations per hour",
        "pass_bar": "at least one night confirmation, a share at least the baseline, false investigations under 2 per hour (target)"},
    "mic_fault": {
        "title": "Microphone fault", "what": "One rover's microphones die mid-shift and another's bearing is off by 60 degrees.",
        "tests": "Leaning on teammates and the camera when hearing degrades.",
        "metric": "intruders detected (share)", "pass_bar": "no worse than microphones off (target)"},
    "multi_source": {
        "title": "Several sounds at once", "what": "Two intruders on opposite fences at the same moment, and a loud decoy.",
        "tests": "Splitting the fleet across simultaneous cues instead of all chasing one.",
        "metric": "ear-led confirmations, per arrival",
        "pass_bar": "at least one ear-led confirmation, and a share at least the baseline (target)"},
    "sentinel": {
        "title": "Listening sentinel", "what": "Rovers start at 35% battery with one far dock; parking still costs 6 W with ears on.",
        "tests": "When to park as a listening post instead of driving home, and handing what it hears to a mobile rover.",
        "metric": "intruders detected (share)", "pass_bar": "above microphones off, no rover stranded (target)"},
}
AUDIO_NAMES = list(AUDIO_FAMILIES)
# Site-brain families run only with FSP_SITEBRAIN=1. They do not change the listening curriculum.
SITE_FAMILIES = {
    "drone_watch": {
        "title": "Drone, parked ears", "what": "A drone is out of camera view. Two parked rovers can hear it. The site crosses the bearings and sends eyes.",
        "tests": "Eyes on the drone within 30 seconds of the first sound, beside false alerts.",
        "metric": "share with eyes on within 30 s of the first cue",
        "pass_bar": "the team is told with a position, and eyes arrive while it is still there"},
    "comms_stress": {
        "title": "Radios down", "what": "The same drone, with LTE and the mesh down. A cue travels only by a short chirp between robots that can hear each other.",
        "tests": "Eyes-on time when cues are late or stored.",
        "metric": "share with eyes on within 30 s, under the acoustic link",
        "pass_bar": "a cut-off robot keeps listening and stores the cue"},
    "subghz": {
        "title": "Wi-Fi and LTE down", "what": "The same drone. A cue rides 868 MHz or 430 MHz, whichever is faster and still in range.",
        "tests": "Eyes-on time when only the long radios are up.",
        "metric": "share with eyes on within 30 s, on LoRa or UHF",
        "pass_bar": "the team still gets a position"},
    "fence_walker": {
        "title": "Person on the fence", "what": "A person works on a fence point the parked rovers cannot see. A fixed camera can, once it is slewed.",
        "tests": "Eyes on within 30 seconds from hearing, not from a rover driving there.",
        "metric": "share with eyes on within 30 s",
        "pass_bar": "the fixed camera is on the person while they are still there"},
    "two_at_once": {
        "title": "Two arrivals, one camera", "what": "A drone and a person overlap. One fixed camera can be aimed at one of them, and it stays there.",
        "tests": "Eyes on both within 30 seconds when the camera can only hold one aim.",
        "metric": "share with eyes on within 30 s, both targets in the denominator",
        "pass_bar": "a slew at the first does not get a free look at the second"},
    "noise_only": {
        "title": "No target", "what": "Four hours of weather and machinery. Nothing arrives. This is the false-alert budget.",
        "tests": "Team alerts per hour when the fence is empty.",
        "metric": "team alerts per hour, and false cues per hour",
        "pass_bar": "an empty night does not page the team"},
}
SITE_NAMES = list(SITE_FAMILIES)
EVAL_BASE, TRAIN_BASE = 20000, 200000   # eval seeds never overlap training seeds


def make(family, seed, gen=0):
    """-> (site kwargs, patrol kwargs). gen > 0 is a mutation of the same seed: same layout, jittered events."""
    import redteam as RT
    if family in RT.NAMES:
        return RT.make(family, seed, gen)
    r = np.random.default_rng([seed, gen, (NAMES + AUDIO_NAMES + SITE_NAMES).index(family)])
    site = {"seed": seed, "layout": "v2", "n_chargers": int(r.integers(1, 4)), "n_keys": int(r.integers(2, 5)),
            "terrain": int(np.random.default_rng([seed, gen, 9091]).choice([0, 0, 1, 1, 2]))}   # wild ground: gentle, rough or very rough, own stream
    if os.environ.get("FSP_WORLDS") == "1":
        ground = ("sand", "mud", "snow", None)[int(seed) % 4]
        if ground:
            site["ground"] = ground
            if ground == "snow":
                site["season"] = "winter"
    pk = {"events": [], "start_bat": 1.0}
    hz = E.CFG["horizon_s"]; t0 = float(r.uniform(0.5, 3.5)) * H
    if family == "weather":
        pk["events"] += [{"kind": "rain", "t0": t0, "t1": t0 + 2 * H}, {"kind": "wind", "t0": float(r.uniform(0, 4)) * H, "t1": float(r.uniform(4, 6)) * H}]
    elif family == "sensor_fault":
        pk["events"] += [{"kind": "camera_blind", "t0": t0, "rover": 0}, {"kind": "battery_drain", "t0": float(r.uniform(0.2, 2)) * H, "rover": 1}]
    elif family == "comms_loss":
        pk["events"] += [{"kind": "comms_loss", "t0": t0, "t1": t0 + 2 * H, "packet_loss": float(r.uniform(0.3, 1.0))}]
    elif family == "distraction":
        pk["events"] += [{"kind": "decoy", "t0": t0, "seg": -1}, {"kind": "key_intruder", "t0": t0 + float(r.uniform(30, 240)), "key": int(r.integers(0, site["n_keys"]))}]
    elif family == "low_battery":
        site["n_chargers"] = 1; pk["start_bat"] = 0.30
    elif family in AUDIO_FAMILIES or family in SITE_FAMILIES:
        night = E.CFG["night_from_s"]; tn = night + float(r.uniform(0.2, 3.5)) * H
        if family == "behind_wall":
            pk["events"] += [{"kind": "intruder_at", "t0": tn, "seg": "hidden", "loud": str(r.choice(["normal", "loud"]))},
                             {"kind": "intruder_at", "t0": float(r.uniform(0.3, hz / H - 0.5)) * H, "seg": "hidden2", "loud": "normal"}]
        elif family == "far_hearing":
            pk["events"] += [{"kind": "fog", "t0": t0, "t1": t0 + 2 * H}, {"kind": "intruder_at", "t0": t0 + float(r.uniform(0.2, 1.5)) * H, "seg": "far", "loud": "loud"}]
        elif family == "noisy_night":
            pk["events"] += [{"kind": "rain", "t0": night, "t1": hz}, {"kind": "wind", "t0": night + 0.5 * H, "t1": night + 2.5 * H},
                             {"kind": "animals", "t0": night, "t1": hz}, {"kind": "generator", "t0": 0.0, "t1": hz, "seg": "random"},
                             {"kind": "intruder_at", "t0": tn, "seg": "random", "loud": str(r.choice(["quiet", "normal", "loud"]))}]
        elif family == "mic_fault":
            pk["events"] += [{"kind": "mic_dead", "t0": t0, "rover": 0}, {"kind": "doa_bias", "t0": 0.0, "rover": 1, "deg": 60.0},
                             {"kind": "intruder_at", "t0": t0 + float(r.uniform(0.1, 1.0)) * H, "seg": "random", "loud": "normal"}]
        elif family == "multi_source":
            pk["events"] += [{"kind": "intruder_at", "t0": t0, "seg": "random", "loud": "normal"}, {"kind": "intruder_at", "t0": t0 + 5.0, "seg": "opposite", "loud": "normal"},
                             {"kind": "decoy", "t0": t0 + 20.0, "seg": -1}]
        elif family == "sentinel":
            site["n_chargers"] = 1; pk["start_bat"] = 0.35
            pk["events"] += [{"kind": "intruder_at", "t0": float(r.uniform(1.0, 2.5)) * H, "seg": "random", "loud": "normal"},
                             {"kind": "intruder_at", "t0": float(r.uniform(3.0, 5.5)) * H, "seg": "random", "loud": str(r.choice(["quiet", "normal"]))}]
        elif family in ("drone_watch", "comms_stress", "subghz", "fence_walker", "two_at_once"):
            site["n_chargers"] = max(2, site["n_chargers"])
            pk["start_parked"] = [0, 1, 2]
            pk["horizon_s"] = 1200.0
            pk["rate_h"] = 0.0
            pk["radio"] = {"drone_watch": "lte", "comms_stress": "down", "subghz": "subghz", "fence_walker": "lte", "two_at_once": "lte"}[family]
            profile = "person" if family == "fence_walker" else "drone"
            pk["events"] += [{"kind": "intruder_at", "t0": 90.0, "seg": "watch", "loud": "loud", "profile": profile}]
            if family == "two_at_once":
                pk["events"] += [{"kind": "intruder_at", "t0": 95.0, "seg": "watch2", "loud": "loud", "profile": "person"}]
        elif family == "noise_only":
            pk["start_parked"] = [0, 1]
            pk["horizon_s"] = 4 * 3600.0
            pk["rate_h"] = 0.0
            pk["radio"] = "lte"
            pk["events"] += [{"kind": "rain", "t0": 0.0, "t1": 4 * H}, {"kind": "wind", "t0": 0.5 * H, "t1": 2.5 * H},
                             {"kind": "animals", "t0": 0.0, "t1": 4 * H}, {"kind": "generator", "t0": 0.0, "t1": 4 * H, "seg": "random"}]
    return site, pk


def _watch(s):
    """A fence point two or three rovers can hear and cannot see, with a fixed camera that can."""
    cam = E.CFG["sensors"]["camera"]["range"]; ear = E.CFG["audio"]["range_m"]["loud"]; cell = E.CFG["cell_m"]
    node_d = np.linalg.norm(s.segs[None, :, :] - s.nodes[:, None, :], axis=2) * cell
    best = None
    for seg in range(len(s.segs)):
        band = [int(n) for n in np.flatnonzero((node_d[:, seg] > cam + 2) & (node_d[:, seg] < ear - 4)) if not s.cover["camera"][int(n), seg]]
        listeners = []
        for a in band:
            if all(E._angdiff(_bear(s, a, seg), _bear(s, b, seg)) >= 25 for b in listeners):
                listeners.append(a)
            if len(listeners) == 3:
                break
        if len(listeners) < 2:
            continue
        seers = [int(n) for n in np.flatnonzero(s.cover["camera"][:, seg]) if int(n) not in listeners]
        if not seers:
            continue
        posts = [{"kind": "camera", "node": n} for n in seers[:2]]
        rad = [int(n) for n in np.flatnonzero(s.cover["radar"][:, seg]) if int(n) not in listeners]
        if rad:
            posts.append({"kind": "radar", "node": rad[0]})
        best = (seg, listeners, posts)
        break
    if best is None:
        seg = int(np.argmin(node_d.min(0)))
        order = [int(n) for n in np.argsort(node_d[:, seg])]
        listeners = order[:2]
        seers = [int(n) for n in np.flatnonzero(s.cover["camera"][:, seg]) if int(n) not in listeners]
        posts = [{"kind": "camera", "node": n} for n in seers[:2]]
        best = (seg, listeners, posts)
    return best


def _second_seg(s, post_node, listeners, avoid):
    """Another fence point the same camera can see, and a parked ear can hear, that the ear cannot see."""
    ear = E.CFG["audio"]["range_m"]["loud"]
    cell = E.CFG["cell_m"]
    node_d = np.linalg.norm(s.segs[None, :, :] - s.nodes[:, None, :], axis=2) * cell
    for seg in range(len(s.segs)):
        if seg == avoid or not s.cover["camera"][int(post_node), seg]:
            continue
        if any(node_d[int(n), seg] < ear - 4 and not s.cover["camera"][int(n), seg] for n in listeners):
            return int(seg)
    return None


def build(family, seed, rovers, kit, gen=0, telemetry=None, audio=None, parked=True):
    sk, pk = make(family, seed, gen); s = E.Site(sk.pop("seed"), **sk)
    rr = np.random.default_rng([seed, gen, 4242]); camv = s.cover["camera"].sum(0); first = None
    for e in pk["events"]:   # listening families: resolve fence points on the built layout
        if isinstance(e.get("seg"), str) and e.get("kind") not in ("charge_window", "gap_wait"):
            if e["seg"] in ("hidden", "hidden2"):
                order = np.argsort(camv, kind="stable"); e["seg"] = int(order[0 if e["seg"] == "hidden" else min(1, len(order) - 1)])
            elif e["seg"] == "far":
                e["seg"] = int(np.argmax(np.min(np.linalg.norm(s.segs[:, None, :] - s.nodes[s.chargers][None, :, :], axis=2), axis=1)))
            elif e["seg"] == "watch":
                seg, listeners, posts = _watch(s)
                e["seg"] = seg
                pk["_watch_seg"] = seg
                if any(x.get("seg") == "watch2" for x in pk["events"]):
                    posts = [p for p in posts if p.get("kind") == "camera"][:1] + [p for p in posts if p.get("kind") != "camera"]
                pk["start_nodes"] = listeners
                pk["posts"] = posts
                if e.get("profile") == "drone":
                    nseg = len(s.segs)
                    e["path"] = [seg, (seg + 1) % nseg, (seg + 2) % nseg]
            elif e["seg"] == "watch2":
                post = next((p for p in pk.get("posts") or [] if p.get("kind") == "camera"), None)
                seg2 = _second_seg(s, post["node"], pk.get("start_nodes") or [], pk.get("_watch_seg")) if post else None
                # A site with no second covered point is a difficult case, not
                # permission to silently shrink the two-event denominator.
                e["seg"] = seg2 if seg2 is not None else (pk["_watch_seg"] + 1) % len(s.segs)
            elif e["seg"] == "opposite" and first is not None:
                e["seg"] = int(np.argmax(np.linalg.norm(s.segs - s.segs[first], axis=1)))
            else:
                e["seg"] = int(rr.integers(len(s.segs)))
            if e["kind"] == "intruder_at" and first is None:
                first = e["seg"]
    pk.pop("_watch_seg", None)
    for e in pk["events"]:   # the decoy goes on the fence farthest from the key spot it is meant to pull rovers from
        if e["kind"] == "decoy":
            ki = next((x["key"] for x in pk["events"] if x["kind"] == "key_intruder"), 0) % len(s.keys)
            e["seg"] = int(np.argmax(np.linalg.norm(s.segs - s.keys[ki], axis=1)))
    if not parked:
        pk.pop("start_parked", None)
        pk.pop("start_nodes", None)
    return E.Patrol(s, rovers, seed=seed, sensors=kit, telemetry=telemetry, audio=audio, **pk)


def failed(summ):
    """An episode the curriculum replays: a rover stuck or stranded, a false confirmation, or no
    intruder found at all despite intruders arriving. A single missed intruder is NOT a failure:
    with ~6 intruders per 6 h shift and a detection share well below 1, nearly every episode misses
    one, so counting that as failure pinned fail/* at 1.0 for every family, filled the replay buffer
    to its cap (120), and left fresh episodes ~2% of curriculum draws (3*120 / (3*120 + 6))."""
    return (summ["intruders"] and summ["detected"] == 0) or summ["stuck"] > 0 or summ["stranded"] > 0 or summ["false_confirmed"] > 0


def wilson(k, n, z=1.96):
    if not n:
        return None
    p = k / n; d = 1 + z * z / n; c = (p + z * z / (2 * n)) / d; h = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
    return [max(0.0, round(c - h, 3)), min(1.0, round(c + h, 3))]


def family_score(family, S):
    """Primary metric of a family over its episodes, with a 95% interval, plus the numbers its card shows."""
    k = sum(s["detected"] for s in S); n = sum(s["intruders"] for s in S)
    out = {"episodes": len(S), "detect_rate": round(k / n, 3) if n else None, "detect_ci95": wilson(k, n), "intruders": n,
           "false_alerts_per_h": round(float(np.mean([s["false_alerts_per_h"] for s in S])), 3),
           "stranded": int(sum(s["stranded"] for s in S)), "stuck": int(sum(s["stuck"] for s in S)),
           "key_watched_share": round(float(np.mean([s["key_watched_share"] for s in S])), 3),
           "coverage": round(1 - float(np.mean([s["stale_share"] for s in S])), 3),
           "ttd_s": [t for s in S for t in s.get("ttd_s", [])], "per_ep": [[int(s["detected"]), int(s["intruders"])] for s in S]}
    if family == "distraction":
        kk = sum(s["key_caught"] for s in S); nn = sum(s["key_intruders"] for s in S)
        out.update({"value": round(kk / nn, 3) if nn else None, "ci95": wilson(kk, nn), "n": nn,
                    "decoys_cleared": round(sum(s["decoys_cleared"] for s in S) / max(1, sum(s["decoys"] for s in S)), 3)})
    elif family == "low_battery":
        g = [s["key_gap_max_s"] for s in S]; ok = sum(1 for s in S if s["stranded"] == 0 and s["key_gap_max_s"] <= E.CFG["max_stale_s"])
        # value is the pass share (0-1, higher is better), like every other family's value. It used to be the
        # median longest key-spot gap in SECONDS (v6: 9088, 7722), which the live suite then posted as
        # suite/low_battery next to 0-1 detection shares -- a unit leak. The gap in seconds is still here,
        # as median_gap_s and the per-episode gap_s list.
        out.update({"value": round(ok / len(S), 3) if S else None, "median_gap_s": round(float(np.median(g)), 0) if g else None,
                    "gap_s": [float(x) for x in g], "ci95": wilson(ok, len(S)), "n": len(S),
                    "pass_share": round(ok / len(S), 3) if S else None, "pass_ci95": wilson(ok, len(S))})
    else:
        out.update({"value": out["detect_rate"], "ci95": out["detect_ci95"], "n": n})
    if family in PG.LISTENING_QUESTION and n:
        counts = [PG.listening_question_hits(family, s) for s in S]
        hits = int(sum(counts))
        located = sum(int(s.get("located_alerts") or 0) for s in S)
        out["question_hits"] = hits
        out["eyes_share"] = round(hits / n, 3)
        out["located_alerts"] = located
        out["time_to_located_s"] = [float(t) for s in S for t in (s.get("located_s") or [])]
        # The tripwire is a correct position from sound alone. Camera confirmation
        # stays in eyes_share. Beyond camera range that confirmation cannot happen.
        out["value"] = round(located / n, 3)
        out["ci95"] = wilson(located, n)
        out["per_ep"] = [[int(s.get("located_alerts") or 0), int(s["intruders"])] for s in S]
    if S and "listening" in S[0]:   # listening episodes: the audio numbers of the family card
        out["audio"] = audio_score(S)
    return out


def audio_score(S):
    med = lambda x: round(float(np.median(x)), 0) if x else None
    tot = lambda k: int(sum(s[k] for s in S)); mean = lambda k: round(float(np.mean([s[k] for s in S if s[k] is not None])), 3) if any(s[k] is not None for s in S) else None
    cue = [t for s in S for t in s["cue_s"]]
    return {"time_to_cue_median_s": med(cue), "audio_led": tot("audio_led"), "audio_led_night": tot("audio_led_night"),
            "audio_led_occluded": tot("audio_led_occluded"), "audio_led_out_of_fov": tot("audio_led_out_of_fov"), "audio_led_beyond_camera": tot("audio_led_beyond_camera"),
            "false_investigations_per_h": mean("false_investigations_per_h"), "false_cues_per_h": mean("false_cues_per_h"), "handoffs": tot("handoffs"),
            "handoff_median_s": med([s["handoff_median_s"] for s in S if s["handoff_median_s"] is not None]),
            "parked_handoff_median_s": med([s["parked_handoff_median_s"] for s in S if s["parked_handoff_median_s"] is not None]),
            "slew_confirms": tot("slew_confirms"), "parked_share": mean("parked_share"), "parked_w": mean("parked_w"), "moving_w": mean("moving_w"),
            "parked_detections": tot("parked_detections"), "ear_coverage": mean("ear_coverage"), "wh_per_h": round(float(np.mean([s["wh"] / max(s["hours"], 1e-9) for s in S])), 2)}


def run_suite(policy, rovers, kit, episodes=8, families=None, base=EVAL_BASE, audio=None):
    listening = bool(audio or E.AUDIO_DEFAULT)
    pool = NAMES + (AUDIO_NAMES + (SITE_NAMES if E.sitebrain_enabled() else []) if listening else [])
    families = families or pool; res = {}
    for f in families:
        fi = (NAMES + AUDIO_NAMES + SITE_NAMES).index(f)   # seeds depend on the family, not on which other families run
        S = [E.run(build(f, base + fi * 1000 + j, rovers, kit, audio=audio), policy)[1] for j in range(episodes)]
        res[f] = family_score(f, S)
    return res


def scored_pass(f, learned, base):
    """None when the family cannot pass by design, so it drops out of the pass rate.

    Low battery's freshness share is zero for the rule at 30% charge with one dock.
    That zero is the scenario, not a policy loss.
    """
    if f == "low_battery" and not (base.get("pass_share") or 0):
        return None
    return passes(f, learned, base)


def passes(f, learned, base):
    if f == "low_battery":
        # The 15 min target is rarely hit at 30% charge with one dock, including by the rule.
        # A pass is beating that rule: no extra stranding, and a key gap that is not longer.
        if int(learned.get("stranded") or 0) > int(base.get("stranded") or 0):
            return False
        learned_gap, rule_gap = learned.get("median_gap_s"), base.get("median_gap_s")
        if learned_gap is None or rule_gap is None:
            return False
        return float(learned_gap) <= float(rule_gap)
    if f in AUDIO_FAMILIES:   # in a suite these compare with the ground-station rule; the listening ablation compares mics on and off
        ok = learned.get("value") is not None and base.get("value") is not None and learned["value"] >= base["value"]
        if f == "sentinel":
            ok = ok and learned.get("stranded", 1) == 0
        if f == "noisy_night":
            ok = ok and ((learned.get("audio") or {}).get("false_investigations_per_h") or 0) < 2
        return bool(ok)
    lv, bv = learned.get("value"), base.get("value")
    ok = lv is not None and bv is not None and lv >= bv
    if f == "weather":
        ok = ok and (learned.get("false_alerts_per_h") or 0) <= (base.get("false_alerts_per_h") or 0)
    if f == "sensor_fault":
        ok = ok and learned.get("stranded", 1) == 0
    if f == "distraction":
        ok = ok and learned.get("key_watched_share", 0) >= base.get("key_watched_share", 0)
    return bool(ok)


def verdict(f, learned, base, n_boot=2000):
    """Three-level verdict against the rule on the same seeds: 'proven' when the episode-paired 95% interval of the
    difference clears zero, 'met' when only the point estimate does, 'not met' otherwise ('worse, proven' when the
    interval is below zero). The low_battery family is judged on stranding and key-gap against the rule."""
    if f == "low_battery":
        ok = passes(f, learned, base)
        gaps = [b - a for a, b in zip(learned.get("gap_s") or [], base.get("gap_s") or [])]
        if len(gaps) < 8:
            return "met" if ok else "not met"
        r = np.random.default_rng(0)
        bs = [np.mean(np.asarray(gaps)[r.integers(len(gaps), size=len(gaps))]) for _ in range(n_boot)]
        lo, hi = float(np.quantile(bs, .025)), float(np.quantile(bs, .975))
        if hi < 0:
            return "worse, proven"
        return "proven" if ok and lo > 0 else "met" if ok else "not met"
    a, b = learned.get("per_ep") or [], base.get("per_ep") or []
    d = [x[0] / x[1] - y[0] / y[1] for x, y in zip(a, b) if x[1] and y[1]]
    ok = passes(f, learned, base)
    if len(d) < 8:   # too few paired episodes for an interval to mean anything
        return "met" if ok else "not met"
    r = np.random.default_rng(0); bs = [np.mean(np.asarray(d)[r.integers(len(d), size=len(d))]) for _ in range(n_boot)]
    lo, hi = float(np.quantile(bs, .025)), float(np.quantile(bs, .975))
    if hi < 0:
        return "worse, proven"
    return "proven" if ok and lo > 0 else "met" if ok else "not met"


class Curriculum:
    """Regret-driven: every failed (family, seed) goes into a buffer and comes back mutated at 3x the weight of a fresh
    draw, until it passes. Records the failure rate per family per iteration."""

    def __init__(self, seed=0, weight=3.0, cap=120, names=None):
        self.r = np.random.default_rng(seed + 977); self.buf = []; self.w = weight; self.cap = cap; self.k = 0; self.hist = []; self.names = names or NAMES

    def draw(self):
        nb = len(self.buf); pr = self.w * nb / (self.w * nb + len(self.names))
        if nb and self.r.random() < pr:
            f, sd, g = self.buf.pop(int(self.r.integers(nb))); return f, sd, g + 1, True
        self.k += 1; f = self.names[int(self.r.integers(len(self.names)))]
        return f, TRAIN_BASE + self.k, 0, False

    def report(self, f, sd, g, summ):
        bad = bool(failed(summ))
        if bad and len(self.buf) < self.cap:
            self.buf.append((f, sd, g))
        return bad

    def log_iter(self, it, outcomes):
        """outcomes: [(family, failed)] of one iteration -> {fail/<family>: rate} for the families seen."""
        by = {}
        for f, bad in outcomes:
            by.setdefault(f, []).append(bad)
        row = {f"fail/{f}": round(sum(v) / len(v), 3) for f, v in by.items()}
        row["replay_buffer"] = len(self.buf); self.hist.append({"iter": it, **row})
        return row


def rover_scaling(policy, kit, counts=(1, 2, 3, 4, 5), sites=range(100, 106), audio=None):
    """Detect rate, coverage and energy per area-hour for 1..5 rovers on held-out v1 sites (frontier and scaling charts)."""
    area_km2 = (E.CFG["grid"] * E.CFG["cell_m"]) ** 2 / 1e6; out = []
    for n in counts:
        S = [E.run(E.Patrol(E.Site(sd), n, seed=sd, sensors=kit, audio=audio), policy)[1] for sd in sites]
        k = sum(s["detected"] for s in S); m = sum(s["intruders"] for s in S); hrs = sum(s["hours"] for s in S)
        out.append({"rovers": n, "detect_rate": round(k / m, 3) if m else None, "detect_ci95": wilson(k, m),
                    "coverage": round(1 - float(np.mean([s["stale_share"] for s in S])), 3),
                    "key_watched_share": round(float(np.mean([s["key_watched_share"] for s in S])), 3),
                    "wh_per_km2_h": round(float(sum(s["wh"] for s in S) / area_km2 / max(hrs, 1e-9)), 1),
                    "false_alerts_per_h": round(float(np.mean([s["false_alerts_per_h"] for s in S])), 3)})
    return out


def sensor_range_curves(kit, detector_eval=None):
    """Detection probability vs range per sensor: the sim's step models (ASSUMED) and, for the camera, the detector's
    recall per distance band on held-out synthetic frames (SIM) when an eval.json is given."""
    c = E.CFG["sensors"]; out = {"model": {}, "camera_detector": None}
    for k in kit:
        out["model"][k] = {"range_m": c[k]["range"], "p_day": c[k]["p"][0], "p_night": c[k]["p"][1], "los": c[k]["los"]}
    if detector_eval and detector_eval.get("by_range"):
        agg = {}
        for r in detector_eval["by_range"]:
            if r.get("class") != "person" or r.get("band") in (None, "?"):
                continue
            light = r.get("tod") if r.get("tod") in ("day", "dusk", "night") else "night"
            a = agg.setdefault((r["band"], light), [0, 0]); a[0] += r["passes"]; a[1] += r["trials"]
        out["camera_detector"] = [{"band": b, "tod": t, "recall": round(p / n, 3) if n else None, "ci95": wilson(p, n), "n": n} for (b, t), (p, n) in sorted(agg.items())]
    return out
