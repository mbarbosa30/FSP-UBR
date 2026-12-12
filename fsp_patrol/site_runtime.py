"""SIM site-v18. Delivered observations drive decisions. Only the sensor and
review evaluator can associate visual evidence with a scripted event.
All times, radio capacities, sensor probabilities and costs are ASSUMED.
"""
import heapq
import itertools
import math
from collections import Counter, deque

import numpy as np

import comms
import env as E
import fusion
import response
import robot_brain as RB


ACTIONS = tuple(response.MENU)
FEATURES = ("confidence", "radar_return", "fix", "receivers", "available_battery",
            "camera_available", "fleet", "delay", "radar_available", "dispatch_available",
            "lte", "subghz", "down", "visual_evidence", "operator_queue",
            "camera_load", "robot_load", "observation_age", "pending_looks")


def permitted(f):
    return (True, bool(f[2] and f[5]), bool(f[8]), bool(f[9]), True, True)


def scheduler(f):
    """Inspection baseline: request review after evidence; avoid speculative pages."""
    if f[13]:
        return "alert"
    if f[5]:
        return "slew"
    if f[9] and f[1]:
        return "dispatch"
    return "radar" if f[8] else "listen"


def in_view(origin, aim, point, fov):
    a = math.atan2(aim[1] - origin[1], aim[0] - origin[0])
    b = math.atan2(point[1] - origin[1], point[0] - origin[0])
    return abs(math.remainder(b - a, math.tau)) <= math.radians(fov) / 2


class SiteRuntime:
    def __init__(self, env):
        self.env = env
        self.queue = []
        self.serial = itertools.count()
        self.links = deque()
        self.samples = {}
        self.tickets = {}
        self.evidence = {}
        self.handles = itertools.count()
        self.ledger = []
        self.rewards = []
        self.actions = Counter()
        self.next_operator = self.radar_free = 0.
        self.false_pages = self.pending_looks = self.fixed_eyes = 0
        self.fix_errors = []
        self.post_rng = np.random.default_rng(env._seed + 8791)
        self.link_rng = np.random.default_rng(env._seed + 8792)
        self.clock_rng = np.random.default_rng(env._seed + 8793)
        self.cameras = [p for p in env.posts if p["kind"] == "camera"]
        self.radar = [p for p in env.posts if p["kind"] == "radar"]
        self.node_m = {p["node"]: tuple(env.s.nodes[p["node"]] * env.c["cell_m"]) for p in self.cameras}

    def log(self, ev, **fields):
        self.ledger.append(dict(t=round(float(self.env.t), 4), ev=ev, **fields))

    def later(self, delay, fn, *args):
        heapq.heappush(self.queue, (self.env.t + delay, next(self.serial), fn, args))

    def flush(self, until):
        """Resolve events in time order, even between two robot observations."""
        e = self.env
        start = e.t
        try:
            while self.queue and self.queue[0][0] <= min(until, e.c["horizon_s"]):
                e.t, _, fn, args = heapq.heappop(self.queue)
                fn(*args)
        finally:
            e.t = start

    def send(self, i, msg):
        e = self.env
        while self.links and e.t - self.links[0][0] >= 60:
            self.links.popleft()
        counts = Counter(link for _, link, _ in self.links)
        blocked = {k for k, v in counts.items() if v >= comms.LINKS[k].get("per_min", math.inf)}
        budgets = e.c.get("link_bytes_per_min", {})
        if budgets:
            spent = Counter()
            for _, link, size in self.links:
                spent[link] += size
            blocked.update(k for k, limit in budgets.items() if spent[k] + msg["bytes"] > limit)
        peer = e._peer_m(i)
        opts = dict(mode=e.radio, peer_m=peer, los=peer is not None and peer <= 25,
                    docked=e.pos[i] in e.s.chargers and i not in getattr(e,"transit",{}), fitted=e.hardware)
        link = comms.pick(msg, blocked=blocked, **opts)
        st = e.stats
        if not link:
            if blocked and comms.pick(msg, **opts):
                st["budget_drops"] = st.get("budget_drops", 0) + 1
            return None
        self.links.append((e.t, link, msg["bytes"]))  # a lost send still consumed airtime
        st["attempt_bytes"] = st.get("attempt_bytes", 0) + msg["bytes"]
        return comms.deliver(msg, link, self.link_rng.random())

    def hear_at(self, sender, xy, est, p, distance, event=None):
        """PROPOSED fixed array. Wired delivery, so it does not spend the robot radio draws."""
        e = self.env
        frame = float(e.t)
        self.log("cue", source="post")
        cue = comms.cue("unknown", est, p, frame)
        sent = {"link": "wired", "arrive_s": 0.02}
        self.later(sent["arrive_s"], self.receive, frame, int(sender), tuple(float(x) for x in xy), cue, sent, event)
        rng = self.__dict__.setdefault("_post_clock", np.random.default_rng(int(e._seed) + 8813))
        toa = frame + float(distance) / 343. + float(rng.normal(0, e.A["tdoa_sigma_s"]))
        stamp = comms.stamp("unknown", est, p, frame, toa)
        self.later(sent["arrive_s"], self.receive, frame, int(sender), tuple(float(x) for x in xy), stamp, sent, event)

    def hear(self, i, est, p, distance, event=None):
        """A measurement frame is shared by time, never by simulated source ID."""
        e = self.env
        xy = tuple(e.capture_position(i) if hasattr(e, "capture_position") else e.s.nodes[e.pos[i]].astype(float))
        frame = float(e.t)
        self.log("cue")
        cue = comms.cue("unknown", est, p, frame)
        sent = self.send(i, cue)
        if not sent:
            e.stats["stored_cues"] = e.stats.get("stored_cues", 0) + 1
            e.stats["cut_off"] = RB.cut_off(i in e.orders)
            return
        self.later(sent["arrive_s"], self.receive, frame, i, xy, cue, sent, event)
        toa = frame + distance / 343. + self.clock_rng.normal(0, e.A["tdoa_sigma_s"])
        stamp = comms.stamp("unknown", est, p, frame, toa)
        sent = self.send(i, stamp)
        if sent:
            self.later(sent["arrive_s"], self.receive, frame, i, xy, stamp, sent, event)
        else:
            e.stats["stamp_dropped"] = e.stats.get("stamp_dropped", 0) + 1

    def receive(self, frame, i, xy, msg, sent, event=None):
        e = self.env
        self.log("delivery", link=sent["link"])
        if event is not None and msg.get("kind") == "cue":
            # Delivery is a packet fact. The false-alarm label stays off this flag.
            event["delivered_cue"] = {"t": float(e.t)}
        if msg["kind"] == "cue":
            links = e.stats.setdefault("delivered", {})
            links[sent["link"]] = links.get(sent["link"], 0) + 1
        # At most one observation per receiver per frame; coincident sources
        # can be confused. Never ask the simulator which returns belong together.
        self.samples = {t: v for t, v in self.samples.items() if e.t - t <= 10.}
        obs = self.samples.setdefault(frame, {})
        item = obs.setdefault(i, {})
        if msg["kind"] in item:
            return
        item[msg["kind"]] = msg
        item["xy"] = xy
        readings = [v for v in obs.values() if "cue" in v]
        timed = [v for v in readings if "stamp" in v]
        cell = e.c["cell_m"]
        fix = None
        if len(timed) >= 3:
            pos = fusion.tdoa_fix([(x["xy"][0]*cell, x["xy"][1]*cell) for x in timed],
                                  [x["stamp"]["toa_s"] for x in timed])
            if pos is not None:
                fix = (pos[0]/cell, pos[1]/cell)
        elif msg["kind"] == "stamp":
            return
        if fix is None:
            crossing = fusion.bearing_fix([(x["xy"], x["cue"]["bearing_deg"], e.A["doa_sigma_deg"])
                                           for x in readings])
            if crossing:
                fix = crossing[:2]
        if getattr(e, "invalidate_fix", False) and fix is not None:
            fix = (1e6, 1e6)  # negative control, never a fallback to truth
        self.decide(frame, msg["confidence"], len(readings), fix, sent["arrive_s"], cue_event=event)

    def camera(self, fix):
        if fix is None or "camera" not in self.env.kit:
            return None
        e = self.env
        return response.camera_for(self.cameras, tuple(x * e.c["cell_m"] for x in fix),
                                   self.node_m, e.c["sensors"]["camera"]["range"])

    def select_robot(self, seg):
        e = self.env
        if seg is None or "camera" not in e.kit:
            return None
        available = [i for i in range(e.n) if i not in e.orders and not e.stranded[i]
                     and not e._on("camera_blind", i) and not RB.refuse("dispatch", e.bat[i]/e.c["battery_wh"])]
        return min(available, key=lambda i: e.s.seg_m[e.pos[i], seg], default=None)

    def policy_input(self, features, seg, evidence):
        return features

    def decide(self, frame, p, n, fix, delay, evidence=None, radar_return=False, cue_event=None):
        e = self.env
        e._release_posts()
        post = self.camera(fix)
        seg = None
        if fix is not None and all(math.isfinite(x) for x in fix):
            distances = np.linalg.norm(e.s.segs - fix, axis=1) * e.c["cell_m"]
            if distances.min() <= e.c["sensors"]["camera"]["range"]:
                seg = int(distances.argmin())
        robot = self.select_robot(seg)
        bat = float(e.bat[robot] / e.c["battery_wh"]) if robot is not None else 0.
        radar = (not radar_return and seg is not None and e.t >= self.radar_free and "radar" in e.kit
                 and any(e.s.cover["radar"][r["node"], seg] for r in self.radar))
        visual = evidence is not None
        f = list(map(float, [p, radar_return, seg is not None, n/3, bat, post is not None, e.n/3, delay,
                             radar, robot is not None, e.radio == "lte", e.radio == "subghz", e.radio == "down",
                             visual, max(0., self.next_operator - e.t)/60,
                             sum(x.get("slewed") is not None for x in self.cameras)/max(1, len(self.cameras)),
                             len(e.orders)/e.n, min(1., (e.t-frame)/60), self.pending_looks]))
        if fix is not None and not getattr(self, "routine", False):
            active = [it for it in e.intr if it.get("score_i") is not None and not it.get("false_audio")
                      and e.t >= it["t0"] and it.get("eyes_t") is None]
            if active:
                seg_true = min(active, key=lambda it: e.t - it["t0"])["seg"]
                err = float(np.linalg.norm(np.asarray(fix, float) - e.s.segs[seg_true])) * e.c["cell_m"]
                self.fix_errors.append(round(err, 1))
        hand = response.choose(bool(f[5] and f[2]), radar, robot is not None, visual, n, bat)
        policy = getattr(e, "response_policy", None)
        inputs = self.policy_input(f, seg, evidence)
        act = hand if policy is None else policy(inputs)
        if act not in ACTIONS or not permitted(f)[ACTIONS.index(act)]:
            self.log("refusal")
            act = "listen"
        e.stats["decisions"] = e.stats.get("decisions", 0) + 1
        e.stats["agree_hand"] = e.stats.get("agree_hand", 0) + int(act == hand)
        e.stats["responses"].append(act)
        self.actions[act] += 1
        spec = response.MENU[act]
        cost = spec["cost"]
        e.stats["response_cost"] = e.stats.get("response_cost", 0.) + cost
        self.log("decision", action=act, cost=cost)
        ticket = len(self.rewards)
        self.rewards.append(-.05 * cost)
        if visual and act not in ("alert", "escalate"):
            self.rewards[ticket] -= 1.
        if act in ("alert", "escalate"):
            ready = e.t + spec["latency_s"]
            when = max(ready, self.next_operator)
            self.next_operator = when + spec["ack_s"]
            e.stats["alerts_busy"] = e.stats.get("alerts_busy", 0) + int(when > ready)
            # A cue page keeps the heard event for the scorer only. visual_evidence stays false.
            handle = evidence
            if handle is None and cue_event is not None:
                handle = next(self.handles)
                self.evidence[handle] = cue_event
            self.later(when-e.t, self.page, handle, ticket, spec["ack_s"])
        elif act == "slew":
            if getattr(self, "routine", False):
                cause = "routine"
            elif radar_return:
                cause = "radar"
            elif visual:
                cause = "visual"
            elif n:
                cause = "bearing"
            else:
                cause = "no_measurement"
            self.log("slew", cause=cause, bearings=int(n), confidence=round(float(p), 3))
            post["slewed"] = e.t
            self.pending_looks += 1
            # Fewer than two bearings is a loose fix. Sweep the post's visible
            # segments instead of a narrow cone pointed at that fix.
            # legacy_aim keeps the v21 cone so a replay can match saved eyes.
            wide = n < 2 and not getattr(self, "legacy_aim", False)
            self.later(spec["latency_s"], self.finish_look, post["node"], fix, ticket, wide)
        elif act == "dispatch":
            e.orders[robot] = seg
            self.tickets[robot] = (ticket, seg, e.t)
            self.later(60., self.release, robot, ticket)
        elif act == "radar":
            self.radar_free = e.t + spec["latency_s"]
            self.later(spec["latency_s"], self.finish_radar, frame, fix, seg)

    def release(self, robot, ticket):
        if self.tickets.get(robot, (None,))[0] == ticket:
            self.env.orders.pop(robot, None)
            _, _, start = self.tickets.pop(robot)
            self.rewards[ticket] -= .1 * (self.env.t - start) / 60.

    def finish_radar(self, frame, fix, seg):
        # Sensor simulation only. Radar does not dispatch a robot or create eyes.
        e = self.env
        e._move_targets()
        visible = any(it["seg"] == seg and not it.get("false_audio") and not it.get("decoy")
                      and self.post_rng.random() < e._profile_factor(it.get("profile"), "radar")
                      * e.c["sensors"]["radar"]["p"][int(e.t >= e.c["night_from_s"])] for it in e.intr)
        if visible:
            self.decide(frame, 1., 0, fix, 0., radar_return=True)

    def finish_look(self, node, fix, ticket, wide=False):
        """One completed exposure. A tight fix uses the camera cone. A loose fix sweeps."""
        self.pending_looks -= 1
        e = self.env
        e._move_targets()
        origin = e.s.nodes[node]
        fov = 360.0 if wide else e._fov()
        for it in e.intr:
            seg = it["seg"]
            if (it.get("false_audio") or it.get("decoy") or it.get("eyes_t") is not None
                    or e.t < it["t0"] or e.t-it["t0"] >= e.c["intruder_dwell_s"]
                    or not e.s.cover["camera"][node, seg]
                    or not in_view(origin, fix, e.s.segs[seg], fov)):
                continue
            prob = E.rate_at(e.c, "camera", E.light_name(e.t, e.c))
            if e.s.cam_fall is not None:
                prob *= e.s.cam_fall[node, seg]
            if e._on("rain"):
                prob *= e.c["weather"]["rain"].get("camera", 1.)
            if self.post_rng.random() < prob * e._profile_factor(it.get("profile"), "camera"):
                self.fixed_eyes += 1
                self.observed(it, ticket=ticket)
                return

    def observed(self, it, robot=None, ticket=None):
        """Evaluate an actual visual observation; return only an opaque evidence handle to the site."""
        e = self.env
        if it.get("eyes_t") is not None or it.get("false_audio") or it.get("decoy"):
            return
        latency = e._since_sound(it, e.t)
        it["eyes_t"] = e.t
        e.stats["eyes_s"].append(latency)
        idx = it.get("score_i")
        if idx is not None:
            e.stats["scored_eyes"][idx] = latency
        if it.get("profile") == "drone":
            e.stats["moment_eyes_s"].append(latency)
        self.log("eyes", case=0 if idx is None else idx+1)
        e._t(t=e.t, r=-1 if robot is None else robot, ev="eyes", seg=it["seg"])
        if robot in self.tickets:
            task, seg, _ = self.tickets[robot]
            if it["seg"] == seg:
                ticket = task
                self.release(robot, task)
        if ticket is not None and 0 <= latency <= 30:
            self.rewards[ticket] += 1. + .25*(30.-latency)/30.
        handle = next(self.handles)
        self.evidence[handle] = it
        self.deliver_visual(handle, robot)

    def deliver_visual(self, handle, robot):
        e = self.env
        delay = 0.
        if robot is not None:
            packet = self.send(robot, comms.cue("visual", 0, 1., e.t))
            if packet is None:
                return
            delay = packet["arrive_s"]
        self.later(delay, self.decide, e.t, 1., 0, None, delay, handle)

    def page(self, handle, ticket, ack):
        e = self.env
        item = self.evidence.pop(handle, None)
        idx = item.get("score_i") if item else None
        e.stats["team_alerts"] += 1
        if idx is None or e.stats["pages"][idx] is not None:
            self.false_pages += 1
            lam = float(getattr(self, "false_lambda", 0.0))
            self.rewards[ticket] -= 2. * (1. + lam)
            case = 0
        else:
            latency = e._since_sound(item, e.t)
            e.stats["pages"][idx] = latency
            e.stats["alert_s"].append(latency)
            located = bool(item.get("located_credit") and item.get("located_t") is not None
                           and float(item["located_t"]) <= e.t)
            self.rewards[ticket] += self.page_credit(e.stats["scored_eyes"][idx], latency, located)
            if located and latency <= 60:
                e.stats["locatable_paged"] = e.stats.get("locatable_paged", 0) + 1
            case = idx + 1
        self.log("page", case=case)
        self.later(ack, self.log_ack, case)

    def page_credit(self, eye, page, located=False):
        if page is None or page > 60:
            return 0.
        bonus = 0.25 if eye is not None and eye <= 30 and eye <= page else 0.
        return (1. if located else 0.) + bonus

    def log_ack(self, case):
        self.log("ack", case=case)
