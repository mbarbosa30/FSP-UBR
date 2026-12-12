"""Industrial inspection shifts, SIM only. Fixed site assets precede the work sample.

The deployment, weather, clocks, nuisance observations and route closures have
their own streams. Changing a radio mode does not redraw the physical world.
"""
import hashlib
import json
import os
from collections import Counter

import numpy as np

if os.environ.get("FSP_FIELD_SIM"):
    raise RuntimeError("v19 development requires an isolated synthetic configuration")

import comms
import env as E
import site_platform
from site_engram import SiteMemory
from site_runtime import FEATURES, SiteRuntime


VERSION = os.environ.get("FSP_SHIFT_VERSION", "19")
if VERSION not in ("19", "21"):
    raise ValueError("expected FSP_SHIFT_VERSION=19 or 21")
WIDE = VERSION == "21"
BENCHMARK = "site-v" + VERSION
FAMILIES = ("drone_watch", "fence_walker", "comms_stress", "subghz", "two_at_once", "noise_only")
PROFILES = ("reference", "ubr_proxy", "beast")
SHIFT_FEATURES = FEATURES + ("prior", "freshness", "support", "night", "open_work",
                             "oldest_work", "routine_check", "body_speed", "body_energy", "has_array")
# ASSUMED shared per-minute byte budgets, in addition to each link's packet limit.
LINK_BUDGET = {"lte": 240000, "mesh": 24000, "lora": 600, "uhf": 600, "mmwave": 160000,
               "ir": 480, "acoustic": 64, "sat": 1200, "dock": 10000000}


def configure():
    for flag in ("FSP_FIELD_SIM", "FSP_FIELD_MIX", "FSP_SITE", "FSP_SPEED", "FSP_SLEW",
                 "FSP_TWO_SENSOR", "FSP_BODY", "FSP_WORLDS"):
        if os.environ.get(flag) not in (None, "", "0"):
            raise ValueError("unset %s for isolated v19 SIM" % flag)
    if E.PRIOR or E.slew_on() or E.two_sensor_on():
        raise ValueError("legacy patrol switches must be disabled")
    os.environ["FSP_SITEBRAIN"] = "1"


def fingerprint(obj):
    return hashlib.sha256(json.dumps(obj, sort_keys=True, allow_nan=False,
                                     separators=(",", ":")).encode()).hexdigest()


def plan(seed, family, minutes):
    """Shared latent world, plus a separately chosen communication mode."""
    if family not in FAMILIES or not 10 <= minutes <= 480:
        raise ValueError("invalid shift family or duration")
    rng = np.random.default_rng([19, seed, 1])
    horizon = int(minutes * 60)
    # Balance light across consecutive pairs without confounding it with family order.
    night = bool((seed % 2) ^ int(np.random.default_rng([19, seed // 2]).integers(2)))
    start = float(rng.uniform(45, horizon - 150))
    weather = str(rng.choice(["clear", "clear", "rain", "wind", "fog"]))
    fault = str(rng.choice(["none"] * 5 + ["camera_blind", "mic_dead", "battery_drain"]))
    conditions = []
    if weather != "clear":
        conditions.append(dict(kind=weather, t0=0., t1=horizon))
    if fault != "none":
        conditions.append(dict(kind=fault, rover=int(rng.integers(3)), t0=horizon*.25, t1=horizon*.75))
    if family == "noise_only":
        conditions.append(dict(kind="animals", t0=0., t1=horizon))
    cases = []
    if family != "noise_only":
        cases.append(dict(t0=start, profile="person" if family == "fence_walker" else "drone",
                          loud=str(rng.choice(["loud", "normal", "quiet"]))))
    if family == "two_at_once":
        cases.append(dict(t0=start + float(rng.uniform(1., 25.)), profile="person", loud="normal"))
    world = dict(seed=int(seed), horizon=horizon, night=night, conditions=conditions, cases=cases,
                 terrain=int(rng.integers(3)), ground=str(rng.choice(["mixed", "mixed", "sand", "mud", "snow"])))
    return world, {"comms_stress": "down", "subghz": "subghz"}.get(family, "lte")


class ShiftPatrol(E.Patrol):
    """No privileged simulator cue features for the lower-level route model."""
    def cues(self, i):
        return []

    def _audio_obs(self, i, cand):
        return np.zeros((len(cand), E.listening_nf()), dtype=np.float32)

    def _holding(self, i):
        return False

    def _listen(self, i, night):
        # In v21 the array has a clock independent of graph movement. Never
        # substitute a destination for an unobserved pose during travel.
        if not WIDE:
            super()._listen(i, night)

    def capture_position(self, i):
        origin = self.s.nodes[self.pos[i]]
        trip = getattr(self, "transit", {}).get(i)
        if trip is None:
            return origin
        start, end, dest = trip
        # ASSUMED constant speed on a traversed graph edge. Never expose the
        # destination as an already-completed move to the planner.
        portion = min(1., max(0., (self.t-start)/(end-start)))
        return origin + portion * (self.s.nodes[dest]-origin)

    def _peer_m(self, i):
        if not WIDE:
            return super()._peer_m(i)
        origin = self.capture_position(i)
        return min((float(np.linalg.norm(origin-self.capture_position(j))) * self.c["cell_m"]
                    for j in range(self.n) if j != i and not self.stranded[j]), default=None)

    def step(self, i, a):
        # The old graph API commits the destination when a move is issued.
        # During transit keep the last confirmed node; commit on completion.
        old = self.pos[i]
        result = super().step(i, a)
        dest = self.pos[i]
        if old != dest:
            if WIDE:
                self.__dict__.setdefault("transit", {})[i] = (self.t, self.free_at[i], dest)
            self.pos[i] = self.known_pos[i] = old
            self.site_runtime.later(float(self.free_at[i] - self.t), self.arrive, i, dest)
        return result

    def arrive(self, i, dest):
        if WIDE:
            self.transit.pop(i)
        self.pos[i] = self.known_pos[i] = dest

    def route_change(self, edge, until):
        if until is None:
            self.blocks.pop(edge, None)
            self.s._blocked.discard(edge)
        else:
            self.blocks[edge] = until
            self.stats["blocks"] += 1

    def _observe(self, i):
        # next_rover can advance multiple times to the same timestamp.
        last = self.__dict__.setdefault("_last_sample", {})
        if last.get(i) == self.t:
            return 0.
        last[i] = self.t
        return super()._observe(i)


class ShiftRuntime(SiteRuntime):
    """Timers and local summaries visible to the policy never carry case labels."""
    def __init__(self, env, assets, memory):
        super().__init__(env)
        self.assets = assets
        self.memory = SiteMemory("synthetic-%s" % env._seed) if memory else None
        self.due = {seg: 0. for seg in assets}
        self.retry = self.due.copy()
        self.routine = False
        self.signals = {}
        self.counts = Counter()
        self.times = []
        self.sensor_times = []
        self.exposures = set()
        self.visual_rng = np.random.default_rng([19, env._seed, 7])
        self.later(15., self.clock)
        if WIDE:
            from observation_clock import ObservationClock
            self.frames = ObservationClock()
            self.origins = {}
            self.later(5., self.sample_arrays)

    def sample_arrays(self):
        e = self.env
        e._move_targets()
        # This callback runs between _advance calls, before expired events
        # have been pruned from the simulation. Sample only the active slice.
        events = e.intr
        e.intr = [it for it in events if 0 <= e.t-it["t0"] <
                  (e.A["false_cue_ttl_s"] if it.get("false_audio") else e.c["intruder_dwell_s"])]
        try:
            for i in range(e.n):
                if e.stranded[i] or not e._ears(i):
                    continue
                self.counts["sampled"] += 1
                if i in getattr(e, "transit", {}):
                    self.counts["transit_samples"] += 1
                if e.intr:
                    E.Patrol._listen(e, i, e.t >= e.c["night_from_s"], pose=e.capture_position(i))
            for k, node in enumerate(getattr(e, "post_mics", ()) or ()):
                if e.intr:
                    e._hear_fixed(int(node), e.n + k, e.t >= e.c["night_from_s"])
            cover = e.stats.setdefault("ear_cover", {})
            for it in e.intr:
                if it.get("score_i") is None or it.get("false_audio") or it.get("decoy"):
                    continue
                age = e.t - float(it["t0"])
                if age < 0 or age > 30:
                    continue
                n = e._ears_covering(int(it["seg"]), it.get("loud", "normal"))
                key = (float(it["t0"]), int(it["seg"]))
                cover[key] = max(int(cover.get(key, 0)), int(n))
            e._note_ear_overlap()
        finally:
            e.intr = events
        self.later(5., self.sample_arrays)

    def receive(self, frame, i, xy, msg, sent, event=None):
        if WIDE:
            frame = self.frames.group(frame, float(self.env.t), int(i))
            if frame is None:
                self.counts["clock_rejected"] += 1
                return
        super().receive(frame, i, xy, msg, sent, event)

    def _fresh_cue(self):
        """A delivered hearing from the last 30 s that has not been seen.

        Delivery is the packet. The simulator's false_audio flag is not read here.
        """
        e = self.env
        for it in e.intr:
            delivered = it.get("delivered_cue")
            if not delivered or it.get("eyes_t") is not None or it.get("decoy"):
                continue
            if e.t - float(delivered["t"]) <= 30. and 0 <= e.t - float(it["t0"]) < e.c["intruder_dwell_s"]:
                return True
        return False

    def clock(self):
        """Review the oldest service obligation even during complete silence."""
        e = self.env
        ready = [s for s in self.assets if max(self.due[s], self.retry[s]) <= e.t]
        if ready:
            seg = min(ready, key=lambda s: (self.retry[s], self.due[s]))
            # A fresh cue keeps the camera. The inspection retries; it does not slew the post away.
            if getattr(e, "cue_overrides", True) and self._fresh_cue():
                self.counts["cue_held_inspection"] = self.counts.get("cue_held_inspection", 0) + 1
            else:
                self.routine = True
                try:
                    estimate = None if e.invalidate_fix else tuple(e.s.segs[seg])
                    self.decide(self.due[seg], 0., 0, estimate, 0.)
                finally:
                    self.routine = False
            # An attempt alone does not close an obligation. Rotate retries.
            self.retry[seg] = e.t + 45.
        self.later(30., self.clock)

    def select_robot(self, seg):
        e = self.env
        if seg is None or "camera" not in e.kit:
            return None
        available = [i for i in range(e.n) if i not in e.orders and not e.stranded[i]
                     and not e._on("camera_blind", i) and e.stuck_until[i] <= e.t
                     and (e.bat[i] - e.s.dist_charger[e.pos[i]]) / e.c["battery_wh"] >= e.c["reserve"]]
        return min(available, default=None, key=lambda i: max(0., e.free_at[i]-e.t)
                   + e.s.seg_m[e.pos[i], seg] / max(.1, e.c["surfaces"]["asphalt"][0]))

    def decide(self, *args, **kwargs):
        self.times.append(float(self.env.t))
        if not self.routine:
            self.sensor_times.append(float(self.env.t))
        super().decide(*args, **kwargs)

    def policy_input(self, f, seg, evidence):
        e = self.env
        # Computing a local prior precedes ingestion of this observation.
        key = (("asset:" if self.routine else "signal:") + str(seg)) if seg is not None else None
        if WIDE:
            if evidence is not None:
                key = self.origins.pop(evidence)
            elif f[3] > 0:
                self.counts["audio_decisions"] += 1
                self.counts["multi_receiver"] += int(f[3] > .34)
                if key is None:
                    key = "audio:unassigned"
        prior = self.memory.features(key, e.t) if self.memory and key else (0., 0., 0.)
        if evidence is not None and prior[2] > 0:
            self.counts["visual_memory"] += 1
        if self.memory and key and not self.routine:
            self.memory.observe(key, float(np.clip(f[0], 0, 1)), e.t, "sensor")
        overdue = [e.t - due for due in self.due.values() if due <= e.t]
        body = E.body_vector(e)
        return f + [*prior, float(e.t >= e.c["night_from_s"]), len(overdue)/len(self.assets),
                    min(1., max(overdue, default=0.)/300.), float(self.routine),
                    float(body[7]), float(body[9]), float(body[3])]

    def finish_look(self, node, fix, ticket, wide=False):
        super().finish_look(node, fix, ticket, wide)
        e = self.env
        # Only a completed exposure refreshes an asset. Absence of evidence
        # is not a clearance or a human disposition.
        for seg in self.assets:
            if e.s.cover["camera"][node, seg] and np.allclose(fix, e.s.segs[seg]):
                self.counts["asset_exposures"] += 1
                window = (seg, int(e.t//300))
                if window not in self.exposures and window[1] < int(e.c["horizon_s"]//300):
                    self.exposures.add(window)
                    self.rewards[ticket] += .15  # ASSUMED value of first exposure, no duplicate credit
                self.due[seg] = e.t + 180.
                if self.memory:
                    self.memory.observe("asset:"+str(seg), 1., e.t, "exposure")

    def false_visual(self, robot):
        e = self.env
        if e.stranded[robot] or e._on("camera_blind", robot) or "camera" not in e.kit:
            return
        self.counts["visual_nuisances"] += 1
        handle = next(self.handles)
        self.evidence[handle] = {}   # evaluator-only: no matched case
        self.deliver_visual(handle, robot)

    def deliver_visual(self, handle, robot):
        # True and mistaken observations have overlapping confidence distributions.
        # Scoring truth is never consulted by a policy or sent in a packet.
        real = bool(self.evidence[handle])
        p = float(self.visual_rng.beta(4, 2) if real else self.visual_rng.beta(2, 4))
        self.signals[handle] = (self.env.t, p)
        if WIDE:
            self.origins[handle] = "visual:fixed" if robot is None else "visual:mobile:"+str(robot)
        if robot is None:
            self.later(0., self.receive_visual, handle)
        else:
            self.try_visual(robot, handle)

    def try_visual(self, robot, handle):
        e = self.env
        if e.t - self.signals[handle][0] >= 45. or e.stranded[robot]:
            if WIDE:
                self.origins.pop(handle)
            self.counts["expired_evidence"] += 1
            self.signals.pop(handle)
            self.evidence.pop(handle)
            return
        # A small inspection receipt is not proof of image transfer.
        packet = self.send(robot, {"kind": "receipt", "bytes": 32, "authenticated": True})
        if packet:
            self.later(packet["arrive_s"], self.receive_visual, handle)
        else:
            self.counts["receipt_retries"] += 1
            self.later(5., self.try_visual, robot, handle)

    def receive_visual(self, handle):
        stamp, score = self.signals.pop(handle)
        if self.env.t - stamp >= 45.:
            if WIDE:
                self.origins.pop(handle)
            self.counts["expired_evidence"] += 1
            self.evidence.pop(handle)
            return
        self.counts["visual_receipts"] += 1
        self.decide(stamp, score, 0, None, self.env.t-stamp, handle)
        if WIDE and self.env.stats["responses"][-1] not in ("alert", "escalate"):
            # This label belongs only to the evaluator, after the action.
            # v19 charged the same penalty for declining a nuisance as a case.
            item = self.evidence.pop(handle)
            self.rewards[-1] += 1. if not item else -1.

    def page_credit(self, eye, page, located=False):
        """+1 for a located alert at or before the page, inside 60 s. Eyes within 30 s add 0.25.

        A matched page with neither is 0. A late matched page is 0. Same-place crossings are not located.
        """
        if page is None or page > 60:
            return 0.
        bonus = 0.25 if eye is not None and eye <= 30 and eye <= page else 0.
        return (1. if located else 0.) + bonus

    def page(self, handle, ticket, ack):
        super().page(handle, ticket, ack)
        self.counts["attention_s"] += ack

    def log_ack(self, case):
        self.counts["ack"] += 1
        super().log_ack(case)

    def finish(self):
        # Unsent work at the end of a shift cannot disappear for free.
        for _, _, fn, args in self.queue:
            if fn == self.page:
                self.rewards[args[1]] -= .25
                self.counts["undelivered"] += 1
        self.counts["pending_receipts"] = len(self.signals)
        # Separate service metric: unique planned asset/window pairs with an
        # exposure. There is no assertion that the image was usable or clear.
        windows = int(self.env.c["horizon_s"] // 300)
        self.counts["planned_checks"] = windows * len(self.assets)
        self.counts["exposed_checks"] = len(self.exposures)


def build(seed, family, minutes, profile="reference", arm="scheduler", memory=True, fleet=3, post_mics=False):
    if not E.sitebrain_enabled() or not 1 <= fleet <= 6:
        raise ValueError("call configure() and use 1–6 robots")
    world, mode = plan(seed, family, minutes)
    cfg = site_platform.build_config(E.CFG, profile)
    cfg.update(split_sensor_rng=True, link_bytes_per_min=LINK_BUDGET.copy(),
               night_from_s=0. if world["night"] else world["horizon"] + 1.)
    kit = list(site_platform.kit_for(profile))
    if arm == "see":
        kit = ["camera"]
    if arm == "no_audio":
        kit = [k for k in kit if k not in ("mics", "mic1")]
    ground = world["ground"]
    site = E.Site(seed, cfg=cfg, layout="v2", n_chargers=2, n_keys=3, terrain=world["terrain"],
                  ground=ground if ground != "mixed" else None, season="winter" if ground == "snow" else None)
    # Install cameras at preselected inspection assets BEFORE drawing the work.
    # Unserved locations are retained. Never place a post to match a case.
    assets = tuple(int(v) for v in np.linspace(0, len(site.segs), 5, endpoint=False))
    posts = []
    for seg in assets[::2]:
        nodes = np.flatnonzero(site.cover["camera"][:, seg])
        if len(nodes):
            node = int(nodes[0])
            if not any(x["node"] == node for x in posts):
                posts.append({"node": node, "kind": "camera"})
    if "radar" in kit:
        posts.append({"node": int(site.chargers[0]), "kind": "radar"})
    rng = np.random.default_rng([19, seed, 2])
    positions = rng.choice(len(site.segs), size=len(world["cases"]), replace=False)
    for case, seg in zip(world["cases"], positions):
        case["seg"] = int(seg)
        if case["profile"] == "drone" and rng.random() < .5:
            case["path"] = [(int(seg)+j) % len(site.segs) for j in range(3)]
    # Draw shared background work independently from action-dependent timesteps.
    fa_h = cfg["audio"]["fa_h"]
    cfg["audio"]["fa_h"] = 0.
    # Stable per-seed bed. ASSUMED. The same seed keeps the same nuisance level on every visit.
    site_bed = float(np.random.default_rng([22, int(seed), 90]).uniform(0.5, 1.5))
    env = ShiftPatrol(site, fleet, seed=seed, cfg=cfg, sensors=kit, radio=mode,
                      events=world["conditions"], audio={"listen": "mics" in kit}, posts=posts,
                      start_nodes=list(site.chargers), horizon_s=world["horizon"], rate_h=0.)
    env.site_runtime = rt = ShiftRuntime(env, assets, memory)
    env.invalidate_fix = arm == "invalid_fix"
    if arm == "one":
        env.ear_rovers = {0}
    # PROPOSED: the posts that are already installed also carry arrays. The fence, cases and robot draws stay the same.
    seen = []
    if post_mics:
        for post in posts:
            node = int(post["node"])
            if node not in seen:
                seen.append(node)
    env.post_mics = tuple(seen)
    env.ear_layout = "posts_mics" if seen else "robots"
    env.site_bed = site_bed
    env.cue_overrides = True
    for case in world["cases"]:
        rt.later(case["t0"], env._spawn_intruder, case)
    # Exogenous closures must not be sampled once per policy-dependent step.
    closures = np.random.default_rng([19, seed, 6])
    edges = sorted(site.edge)
    n = int(closures.poisson(env.block_rate * world["horizon"]/3600))
    env.block_rate = 0.
    for j in closures.choice(len(edges), min(n, len(edges)), replace=False):
        start = float(closures.uniform(0., world["horizon"]))
        end = start + float(closures.uniform(*cfg["terrain"]["block_s"]))
        rt.later(start, env.route_change, edges[j], end)
        rt.later(end, env.route_change, edges[j], None)
    for i in range(fleet):
        for sensor, rate in enumerate((fa_h * env._noise()[1] * site_bed, cfg["sensors"]["camera"]["fa_h"])):
            stream = np.random.default_rng([19, seed, 3, i, sensor])
            for t in stream.uniform(0, world["horizon"], stream.poisson(rate*world["horizon"]/3600)):
                if sensor == 1:
                    rt.later(t, rt.false_visual, i)
                elif env._ears(i):
                    def nuisance(robot=i, seg=int(stream.integers(len(site.segs)))):
                        env.intr.append(dict(t0=env.t, seg=seg, found=True, false_audio=True,
                                             heard_node=int(env.pos[robot]), hits={"mics": env.t}))
                        env.stats["false_cues"] += 1
                    rt.later(t, nuisance)
    # A link change must preserve the physical plan and demand.
    env.world_sha = fingerprint(dict(world=world, assets=assets, fleet=fleet,
                                     nodes=site.nodes.tolist(), chargers=list(map(int, site.chargers)),
                                     keys=site.keys.tolist(), segs=site.segs.tolist()))
    env.world = world
    return env
