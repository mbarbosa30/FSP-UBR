"""Train the patrol decision policy: behaviour cloning from the ground-station baseline, then PPO.

    python3 fsp_patrol/train.py --out runs/patrol-01 [--iters 150] [--rovers 2] [--mics]

The policy scores each candidate move (neighbours + stay) from its features, so one network works on any site and
any number of rovers. Training sites are 1000 to 1399. The headline evaluation is sites 100 to 139.
Listening and rover scaling still score sites 100 to 105 after the weights are chosen.
Writes policy.pt, history.json and eval.json (learned policy against the random and ground-station baselines, same
sites and seeds, with 95% intervals on detection rate).
"""
import argparse, hashlib, json, math, os, sys, threading, time
from collections import Counter
from pathlib import Path

import numpy as np
import torch
import torch.nn as nn

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import env as E
import body as BODY
import zoo_job
import patrol_gates as PG   # pure early-stop / ships / mean predicates, testable without torch

try:   # optional: report to the hub when HJ_URL and HJ_RUNNER_TOKEN are set (same as the detector runs)
    sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "runner")); import hj
except Exception:
    hj = None


def obs_width():
    """Feature width the policy is built for. Body columns are on only when FSP_BODY=1."""
    return (E.Patrol.NF + (E.listening_nf() if E.AUDIO_DEFAULT else 0) + (1 if E.PRIOR else 0)
            + (E.BODY_NF if E.body_enabled() else 0))


class Net(nn.Module):
    def __init__(self, nf=None, h=64):
        nf = nf or obs_width()
        super().__init__()
        self.pi = nn.Sequential(nn.Linear(nf, h), nn.Tanh(), nn.Linear(h, h), nn.Tanh(), nn.Linear(h, 1))
        self.v = nn.Sequential(nn.Linear(2 * nf, h), nn.Tanh(), nn.Linear(h, h), nn.Tanh(), nn.Linear(h, 1))

    def logits(self, F):
        return self.pi(F).squeeze(-1)

    def value(self, F):
        return self.v(torch.cat([F.mean(0), F.max(0).values])).squeeze(-1)


def masked_logits(net, F):
    """Logits with the safety layer applied (env.safe_mask): unsafe moves get -inf, in acting and in the PPO loss alike."""
    lg = net.logits(F if torch.is_tensor(F) else torch.as_tensor(F))
    m = torch.as_tensor(E.safe_mask(F.numpy() if torch.is_tensor(F) else F))
    return lg.masked_fill(~m, -1e9)


def _rows(Fs):
    """Pad variable-length candidate rows so one forward covers a minibatch. The pad is not a candidate."""
    widths = [int(F.shape[0]) for F in Fs]
    nf = int(Fs[0].shape[-1])
    nmax = max(widths)
    X = torch.zeros(len(Fs), nmax, nf)
    cand = torch.zeros(len(Fs), nmax, dtype=torch.bool)
    safe = torch.zeros(len(Fs), nmax, dtype=torch.bool)
    for i, F in enumerate(Fs):
        n = widths[i]
        X[i, :n] = F
        cand[i, :n] = True
        raw = F.detach().cpu().numpy() if torch.is_tensor(F) else np.asarray(F)
        safe[i, :n] = torch.as_tensor(E.safe_mask(raw))
    return X, cand, safe


def _logits_rows(net, X, cand, safe):
    B, N, nf = X.shape
    lg = net.logits(X.reshape(B * N, nf)).view(B, N)
    return lg.masked_fill(~cand | ~safe, -1e9)


def _value_rows(net, X, cand):
    w = cand.unsqueeze(-1)
    mean = (X * w).sum(1) / cand.sum(1).clamp(min=1).unsqueeze(-1).to(X.dtype)
    mx = X.masked_fill(~w, torch.finfo(X.dtype).min).max(1).values
    return net.v(torch.cat([mean, mx], -1)).squeeze(-1)


def clone_agreement(net, other, Fs):
    """Share of states where the greedy choice matches the frozen clone. 1 means it never disagrees."""
    if not Fs:
        return None
    same = tot = 0
    for s0 in range(0, len(Fs), 256):
        X, cand, safe = _rows(Fs[s0:s0 + 256])
        with torch.no_grad():
            a = _logits_rows(net, X, cand, safe).argmax(1)
            b = _logits_rows(other, X, cand, safe).argmax(1)
        same += int((a == b).sum())
        tot += int(a.shape[0])
    return round(same / tot, 3)


def ppo_minibatch(net, bc_net, items, adv, ret, vs, beta, clip, ent_c):
    """One PPO minibatch. Same terms as the per-decision loop, one forward for the whole chunk."""
    Fs = [it[0] for it in items]
    y = torch.tensor([int(it[1]) for it in items], dtype=torch.long)
    lp0 = torch.stack([it[2] if torch.is_tensor(it[2]) else torch.as_tensor(it[2]) for it in items]).float().view(-1)
    X, cand, safe = _rows(Fs)
    lg = _logits_rows(net, X, cand, safe)
    with torch.no_grad():
        lgb = _logits_rows(bc_net, X, cand, safe)
    lp = torch.log_softmax(lg, -1)
    lpb = torch.log_softmax(lgb, -1)
    anc = (lpb.exp() * (lpb.clamp(min=-30) - lp.clamp(min=-30))).sum()
    ent = -(lp.exp() * lp.clamp(min=-30)).sum()
    lp_y = lp[torch.arange(len(items)), y]
    ratio = torch.exp(lp_y - lp0)
    aj = adv
    pl = -torch.min(ratio * aj, torch.clamp(ratio, 1 - clip, 1 + clip) * aj).sum()
    vl = ((_value_rows(net, X, cand) - ret / vs) ** 2).sum()
    kl = (lp0 - lp_y.detach()).sum()
    n = len(items)
    loss = (pl + 0.5 * vl - ent_c * ent + beta * anc) / n
    return loss, kl, n


def act(net, greedy=False, seed=None):
    """greedy=True takes the top candidate. The deployed and scored policy SAMPLES (seed= makes it reproducible): on
    sites 100-109 after a 30-iteration run, sampling detected 0.51 against the rule's 0.44, greedy only 0.27, because
    identical rovers taking the same argmax bunch up and repeat themselves (and a predictable patrol is easier to dodge)."""
    g = torch.Generator().manual_seed(seed) if seed is not None else None
    def pol(F, env, i):
        with torch.no_grad():
            lg = masked_logits(net, F)
        pr = torch.softmax(lg, -1)
        a = int(lg.argmax()) if greedy else int(torch.multinomial(pr, 1, generator=g)) if g is not None else int(torch.distributions.Categorical(logits=lg).sample())
        if env is not None and getattr(env, "tel", None) is not None:   # telemetry: how sure the policy was (for offline "about to break" checks)
            nz = pr[pr > 0]; env._last_decision = {"p": round(float(pr[a]), 4), "H_bits": round(float(-(nz * nz.log2()).sum()), 4)}
        return a
    return pol


KIT = None   # set from --sensors
# training time goes where it still buys something: PPO stops once validation has not improved by MIN_GAIN (detection
# share) for PATIENCE validations in a row, after at least MIN_ITERS; the time saved goes to the stages after it
MIN_GAIN = float(os.environ.get("MIN_GAIN", "0.005"))
VAL_SITES = range(200, 200 + int(os.environ.get("VAL_SITES", "16")))  # validation sites; test sites 100-139, zoo 300+

# The teacher and the reference: UBR's own loop (the reference round: rovers drive one loop inside the fence, evenly phased). Until
# 7 Dec the learner cloned policy_target and was scored against it; on held-out sites the loop finds 71 % of intruders to its 29 %,
# so every earlier "learned vs rule" race was against the weaker plan. TEACHER=target restores the old behaviour.
TEACHER_NAME = os.environ.get("TEACHER", "loop")
if TEACHER_NAME == "loop":
    E.TEACHER = E.policy_loop
REF_NAME = {"loop": "UBR loop (rovers on one loop inside the fence, evenly phased)", "target": "ground-station rule (stalest fence first)"}.get(TEACHER_NAME, TEACHER_NAME)
# a real site twin (FSP_SITE, read in place, never copied): a share of training episodes runs there, and the final race is on it
# The shell guard is not the only door. A direct trainer start refuses Sines the same way, including a renamed folder.
_site = os.environ.get("FSP_SITE") or ""
if _site:
    sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "gym"))
    import site_guard
    site_guard.resolve_training_site(_site, os.path.expanduser("~"))
try:
    import twin as TW
    TWIN = TW.load()
except Exception as e:
    print(f"[patrol] twin site not loaded ({e})", flush=True); TWIN = None
TWIN_P = float(os.environ.get("TWIN_P", "0.3"))
RULE = E.shielded(E.TEACHER or E.policy_target)   # the reference, under the same safety layer as the learned policy, under the same safety layer as the learned policy; (policy_target_audio when the rovers listen)
NAV_MODEL = None     # FSP_NAV=<nav_model.json>: the navigation stage's learned costs replace the surface table as the rovers' prior on rough ground
if os.environ.get("FSP_NAV") and os.path.isfile(os.environ["FSP_NAV"]):
    import navigate as NV
    NAV_MODEL = json.load(open(os.environ["FSP_NAV"])); E.NAV = lambda site, _m=NAV_MODEL: NV.apply(site, _m)
    print(f"[patrol] rough-ground prior from the navigation model {os.environ['FSP_NAV']}")
PARAM_SOURCES = {}   # which sensor values came from a measured (SIM) detector run, and which are still assumed
CAMERA_P_RANGE = []  # rows captured when the detector table is installed; CFG may be replaced later


def camera_range_rows(table):
    """eval.json rows. A dict maps (band, light) to a probability. A list is already those rows.

    sorted() on a dict returns a list. Calling .items() on that list is what the refused
    clone hit, because that path is the first one to write the table.
    """
    if isinstance(table, list):
        rows = []
        for row in table:
            if isinstance(row, dict) and {"band", "light", "p"} <= set(row):
                rows.append({"band": row["band"], "light": row["light"], "p": row["p"]})
            elif isinstance(row, (tuple, list)) and len(row) == 2 and isinstance(row[0], (tuple, list)) and len(row[0]) == 2:
                rows.append({"band": row[0][0], "light": row[0][1], "p": row[1]})
        return rows
    if isinstance(table, dict):
        rows = []
        for key, value in table.items():
            if isinstance(key, (tuple, list)) and len(key) == 2:
                rows.append({"band": key[0], "light": key[1], "p": value})
            elif isinstance(key, str) and "|" in key:
                band, light = key.split("|", 1)
                rows.append({"band": band, "light": light, "p": value})
        return rows
    return []


def camera_from_detector(eval_path, budget="5", cls="person"):
    """Swap the camera's per-look detection probability for the detector's SIM recall at a fixed false-positive
    budget (eval_detector.py operating_points, <= budget FP per 1,000 frames without that class).
    Day, dusk and night stay separate. An assumed rate stays only when the clip-level interval contains it.
    The camera false-alarm rate stays assumed: a per-frame FP rate is not a per-hour alert rate without the robot's frame
    rate and alert rule. -> {param: source} and changes E.CFG in place."""
    ev = json.load(open(eval_path))
    op = ((ev.get("operating_points") or {}).get("by_class") or {}).get(cls, {}).get(str(budget))
    if not op or not op.get("by_tod"):
        raise SystemExit(f"[patrol] {eval_path} has no operating point for {cls} at {budget} FP per 1,000 frames (re-score with the current eval_detector.py)")
    bt = op["by_tod"]
    cam = E.CFG["sensors"]["camera"]
    old_pair = tuple(cam["p"])
    old_light = dict(cam.get("p_light") or {"day": old_pair[0], "dusk": old_pair[1], "night": old_pair[1]})
    tag = f"SIM detector {os.path.basename(os.path.dirname(os.path.abspath(eval_path)))}: {cls} recall at <= {budget} FP per 1,000 frames (threshold {round(op['threshold'], 3)}), test set {str(ev.get('test_set_sha256', ''))[:12]}"
    def counts(light):
        row = bt.get(light) or {}
        clips = row.get("clips") or []
        k = sum(int(c.get("passes") or 0) for c in clips) if clips else int(row.get("tp") or 0)
        n = sum(int(c.get("trials") or 0) for c in clips) if clips else int(row.get("n_gt") or 0)
        return k, n, clips
    def side(ok, k, n, clips, installed, assumed, light):
        if not n:
            text = "assumed (no frames in the test set)"
            lo = hi = None
        else:
            lo, hi = PG.cluster_interval(clips)
            measured = k / n
            if lo is None:
                text = f"assumed (n={n} boxes, {len(PG._clip_rows(clips))} clips; frames in one clip are one draw, so the instance interval stays off the sensor; measured {measured:.4f})"
            elif not ok:
                text = f"assumed ({len(PG._clip_rows(clips))} clips, measured {measured:.4f}, interval [{lo:.4f}, {hi:.4f}] contains {assumed})"
            else:
                text = tag + f", {len(PG._clip_rows(clips))} clips, measured {measured:.4f}, interval [{lo:.4f}, {hi:.4f}] sets {installed}"
        if light == "day":
            flag = PG.day_camera_line(installed, lo, hi, k, n)
            if flag:
                text = text + ". " + flag
        return text
    installed = {}
    sources = {}
    for light in ("day", "dusk", "night"):
        k, n, clips = counts(light)
        value, ok = PG.install_measured(k, n, old_light.get(light, old_pair[0] if light == "day" else old_pair[1]), clips)
        installed[light] = value
        sources["camera.p_%s" % light] = side(ok, k, n, clips, value, old_light.get(light, old_pair[1]), light)
    new = (installed["day"], installed["night"])
    cam["p"] = new
    cam["p_light"] = installed
    range_rows = op.get("by_range_at_threshold") or []
    grouped = {}
    for row in range_rows:
        if row.get("class") not in (None, cls) or row.get("tod") not in ("day", "dusk", "night"):
            continue
        key = (str(row.get("band")), row["tod"])
        bucket = grouped.setdefault(key, [])
        bucket.extend(row.get("clips") or [])
    table = {}
    range_sources = {}
    for (band_name, light), clips in grouped.items():
        assumed = installed[light]
        k = sum(int(c.get("passes") or 0) for c in clips)
        n = sum(int(c.get("trials") or 0) for c in clips)
        value, ok = PG.install_measured(k, n, assumed, clips)
        if ok:
            table[(band_name, light)] = value
        lo, hi = PG.cluster_interval(clips)
        if lo is None:
            text = "assumed (%d clips; the instance count stays off the sensor)" % len(PG._clip_rows(clips))
        elif ok:
            text = tag + ", %d clips, interval [%s, %s] sets %s" % (len(PG._clip_rows(clips)), lo, hi, value)
        else:
            text = "assumed (%d clips, interval [%s, %s] contains %s)" % (len(PG._clip_rows(clips)), lo, hi, assumed)
        range_sources["camera.p.%s.%s" % (band_name, light)] = text
    global CAMERA_P_RANGE
    E.CFG["sensors"]["camera"]["p_range"] = table
    CAMERA_P_RANGE = [{"band": band, "light": light, "p": value} for (band, light), value in sorted(table.items())]
    return {**sources,
            "camera.fa_h": "assumed (a per-frame FP rate is not a per-hour alert rate)",
            "radar, lidar, mics, speeds, energy, stuck risk": "assumed",
            **range_sources,
            "_values": {"camera.p": list(new), "was": list(old_pair), "p_light": dict(installed),
                        "camera.p_range": {("%s|%s" % k): v for k, v in table.items()}}}


def mics_from_audio(eval_path, budget="1.0"):
    """Swap the mic array's detection probability and false-alarm rate for the audio model's SIM operating point
    (fsp_audio/train.py eval.json, intrusion cues pooled, at <= budget false alarms per hour on validation background audio).
    Day, dusk and night are installed separately when the eval splits clips by light. An unsplit eval
    does not pretend to be a night edge: quieter night beds are a property of the generator, not of that file.
    Range stays assumed.
    -> {param: source}; changes E.CFG in place."""
    ev = json.load(open(eval_path))
    requested = float(budget)
    ops = (ev.get("operating_points") or {}).get("intrusion_cues") or {}
    op = ops.get(str(budget)) or {}
    if op.get("recall") is None:   # the model cannot stay under this budget: take the tightest budget it can meet, with its real false alarms
        for b_ in sorted(float(k) for k in ops if k.replace(".", "", 1).isdigit()):
            if b_ > float(budget) and (ops.get(str(b_)) or {}).get("recall") is not None:
                print(f"[patrol] the hearing model has no operating point at {budget} false alarms per hour; using its {b_} per hour point", flush=True)
                budget, op = str(b_), ops[str(b_)]; break
    if op.get("recall") is None:
        return {"mics.p": f"assumed (audio run {os.path.basename(os.path.dirname(os.path.abspath(eval_path)))} has no operating point at {budget} false alarms per hour)", "_audio_budget": PG.audio_budget_report(requested, None, {})}   # a folder name, never a path: summaries are public
    old = dict(E.CFG["sensors"]["mics"])
    report = PG.audio_budget_report(requested, float(budget), op)
    pointer = report.get("status") == "over_budget"
    if pointer and report.get("finding") == "unresolved":
        print("[patrol] ear installed as a pointer: the synthetic false-cue interval crosses the alert budget "
              f"({report.get('heldout_raw_cues_per_h')} per hour, {report.get('heldout_raw_cues_per_h_ci95')}). "
              "That overlap is not a measured excess. The cue still enters the site picture. The team is told. Eyes are tasked.", flush=True)
    elif pointer:
        print("[patrol] ear is over the alert budget "
              f"({report.get('heldout_raw_cues_per_h')} per hour). The cue still enters the site picture. The team is told. Eyes are tasked.", flush=True)
    recall = round(op["recall"], 4)
    by_light = op.get("by_light") or {}
    mic = E.CFG["sensors"]["mics"]
    old_mic = dict(mic.get("p_light") or {"day": mic["p"][0], "dusk": mic["p"][0], "night": mic["p"][1]})
    lights = {}
    light_notes = {}
    for light in ("day", "dusk", "night"):
        block = by_light.get(light) or {}
        clips = block.get("clips") or []
        if clips:
            k = sum(int(c.get("passes") or 0) for c in clips)
            n = sum(int(c.get("trials") or 0) for c in clips)
            value, ok = PG.install_measured(k, n, old_mic.get(light, recall), clips)
            lights[light] = value
            lo, hi = PG.cluster_interval(clips)
            light_notes[light] = "assumed" if not ok or lo is None else "measured"
        elif light == "day":
            lights[light] = recall
            light_notes[light] = "unsplit"
        else:
            lights[light] = old_mic.get(light, mic["p"][1])
            light_notes[light] = "unsplit"
    mic["p"] = (lights["day"], lights["night"])
    mic["p_light"] = lights
    synthetic = op.get("test_false_alarms_per_h")
    if synthetic is not None:
        E.CFG["sensors"]["mics"]["fa_h"] = float(synthetic)
    noise = None
    stress = os.path.join(os.path.dirname(os.path.abspath(eval_path)), "musan_stress.json")
    if os.path.isfile(stress):
        try:
            noise = PG.noise_cue_rate(json.load(open(stress)), op.get("threshold"))
        except (OSError, ValueError):
            noise = None
    if noise is not None:
        # The episode pays the noise-tested rate. The synthetic bed stays on the report as the other end.
        E.CFG["sensors"]["mics"]["fa_h"] = float(noise["per_hour"])
        print(f"[patrol] mic false cues use the noise test: {noise['per_hour']} per hour "
              f"(synthetic bed {synthetic} per hour at the same threshold).", flush=True)
    tag = (f"SIM audio run {os.path.basename(os.path.dirname(os.path.abspath(eval_path)))}: intrusion-cue recall at <= {budget} false alarms per hour "
           f"(threshold {op.get('threshold')}, n={op.get('n')}), test set {str(ev.get('test_set_sha256', ''))[:12]}"
           + ("" if op.get("resolvable", True) else "; budget NOT resolvable on that run's validation background")
           + ("; over the alert budget: the cue still enters the site picture, the team is told, eyes are tasked" if pointer else ""))
    A = E.CFG["audio"]; A["p"] = round(op["recall"], 4); E.SOURCES_AUDIO["p"] = tag
    if pointer:
        A["pointer"] = True
    if synthetic is not None:
        A["fa_h_sim"] = float(synthetic)
    if noise is not None:
        A["fa_h"] = float(noise["per_hour"]); A["fa_h_noise"] = float(noise["per_hour"])
        E.SOURCES_AUDIO["fa_h"] = "PUBLIC AUDIO: false cues per hour on held-out noise at the patrol threshold. The synthetic bed is the other end of the range."
    elif synthetic is not None:
        A["fa_h"] = float(synthetic); E.SOURCES_AUDIO["fa_h"] = "SIM audio: false alarms per hour on background-only test audio at that threshold. Held-out noise was not beside this eval."
    ph = ev.get("patrol_hearing") or {}
    med = ph.get("direction_median_deg") if ph.get("direction_n") else (ev.get("doa") or {}).get("median_deg")
    if med:   # a Gaussian bearing error whose median absolute error is the model's SIM median
        A["doa_sigma_deg"] = round(float(med) / 0.6745, 2)
        E.SOURCES_AUDIO["doa_sigma_deg"] = ("SIM audio: median direction error at the patrol threshold " if ph.get("direction_n") else "SIM audio: median direction error at the classification threshold ") + f"{med} deg / 0.6745"
    fa_note = f"noise {noise['per_hour']} per hour, synthetic bed {synthetic}" if noise is not None else f"synthetic bed {synthetic}; held-out noise not beside this eval"
    def mic_side(light):
        if light_notes[light] == "unsplit" and light == "day":
            return tag
        if light_notes[light] == "unsplit":
            return "assumed (this eval is not split by light, so it is not a night edge)"
        if light_notes[light] == "assumed":
            return "assumed (the clip interval still contains the assumption, or one clip cannot bound it)"
        if light == "day":
            return tag + " (%s clips)" % light
        return tag + " (%s clips; bed offset ASSUMED, dusk -4 dB and night -10 dB, swept by ±6 dB)" % light
    return {"mics.p_day": mic_side("day"), "mics.p_dusk": mic_side("dusk"), "mics.p_night": mic_side("night"),
            "mics.fa_h": f"mic false cues the episode pays: {fa_note}",
            "mics.range": "assumed", "_audio_budget": report, "_values_mics": {"installed": "pointer" if pointer else True, "p": list(E.CFG["sensors"]["mics"]["p"]), "fa_h": E.CFG["sensors"]["mics"]["fa_h"], "was": {"p": list(old["p"]), "fa_h": old["fa_h"]}}}


def write_resume(path, payload):
    """Atomic resume checkpoint. A SIGTERM during PPO must leave this file, or the race is lost with the process."""
    torch.save(payload, path + ".tmp")
    os.replace(path + ".tmp", path)


def episode(net, seed, rovers, mics, policy=None, scen=None, site=None):
    """scen=(family, seed, gen): a scenario episode on a fresh procedural layout (fsp_patrol/scenarios.py)."""
    drawn = None if site is not None else (BODY.draw(seed, E.CFG) if E.body_enabled() else None)
    if drawn:
        E._merge(E.CFG, BODY.overlay(E.CFG, drawn))
        rovers = drawn["fleet"]
    sensors = drawn["kit"] if drawn else KIT
    # An explicit site is the competence curve. It does not enter checkpoint selection.
    if site is not None:
        source = "competence"
        env = E.Patrol(site, rovers, seed=seed, mics=mics, sensors=sensors)
    # The twin coin toss wins over a scenario slot. Otherwise every curriculum episode
    # is a scenario and the training twin is never seen.
    elif PG.take_twin(seed, TWIN is not None, TWIN_P):
        scen = None
        source = "site_twin"
        env = E.Patrol(TWIN[0], rovers, seed=seed, mics=mics, sensors=sensors)
    elif scen:
        source = "scenario/" + scen[0]
        import scenarios as SC
        env = SC.build(scen[0], scen[1], rovers, sensors or (["camera", "radar", "lidar"] + (["mics"] if mics else [])), gen=scen[2])
    else:
        source = "procedural_site"
        ground = season = None
        if os.environ.get("FSP_WORLDS") == "1":
            ground = ("sand", "mud", "snow", None)[int(seed) % 4]
            season = "winter" if ground == "snow" else None
        env = E.Patrol(E.Site(1000 + seed % 400, layout="v2", ground=ground, season=season), rovers, seed=seed, mics=mics, sensors=sensors)
    tr = []
    tot, summ = E.run(env, policy or act(net), trace=tr)
    summ["site_source"] = source
    if drawn:
        summ["body"] = {"name": drawn["name"], "kit": drawn["kit"], "fleet": drawn["fleet"], "platform": drawn["platform"]}
    return tr, summ


# ---- parallel rollouts: episodes are independent given the policy weights, so they run in worker processes (forked after
# the sensor and audio values are set, so every worker sees the same CFG). PPO updates stay in the main process.
ROLL_WORKERS = int(os.environ.get("ROLL_WORKERS", str(max(1, min(24, (os.cpu_count() or 2) - 2)))))
_POOL = None


def _w_init():
    torch.set_num_threads(1)


# Field mix (FSP_FIELD_MIX=<calibration file>, FIELD_MIX_P=0.5): a share of training episodes runs as the calibrated robot,
# every uncertain number drawn from its range per episode, so the policy learns for the real robot as well as the assumed
# one. The file is read on this machine only; its numbers are never posted. Validation scores both and counts their mean.
FIELD_MIX = None
if os.environ.get("FSP_FIELD_MIX") and os.path.exists(os.environ["FSP_FIELD_MIX"]):
    FIELD_MIX = json.load(open(os.environ["FSP_FIELD_MIX"]))
FIELD_MIX_P = float(os.environ.get("FIELD_MIX_P", "0.5"))
_CFG0 = None


def _as(field_seed):
    """Set the process-wide CFG (in place, so every default cfg= sees it) to the assumed robot, or to the calibrated one drawn
    with this seed. Each worker runs one episode at a time, so this is safe there."""
    global _CFG0
    import copy
    if _CFG0 is None:
        _CFG0 = copy.deepcopy(E.CFG)
    E.CFG.clear(); E.CFG.update(copy.deepcopy(_CFG0))
    if field_seed is not None and FIELD_MIX:
        E._merge(E.CFG, E.field_cfg(FIELD_MIX, np.random.default_rng(int(field_seed))))


def _field_draw(seed):
    return seed if FIELD_MIX and (np.random.default_rng(int(seed) + 4242).random() < FIELD_MIX_P) else None


def _w_episode(args):
    sd, seed, rovers, mics, scen, policy, site = args
    calibration_seed = _field_draw(seed)
    _as(calibration_seed)
    if policy == "rule":
        tr, summ = episode(None, seed, rovers, mics, policy=RULE, scen=scen, site=site)
    else:
        net = Net(); net.load_state_dict(sd); net.eval(); tr, summ = episode(net, seed, rovers, mics, scen=scen, site=site)
    summ["parameter_source"] = "field_sampled" if calibration_seed is not None else "assumed"
    if FIELD_MIX:
        _as(None)   # back to the assumed robot (matters when this runs in the main process)
    return [(np.asarray(F), int(a_), int(rv), float(r)) for F, a_, rv, r in tr], summ


def _w_eval(args):
    sd, sd_seed, greedy, rule, site, rovers, mics, layout, field, kit, body = args
    _as(site if field else None)
    if body:
        E._merge(E.CFG, BODY.overlay(E.CFG, body))
        rovers = int(body["fleet"])
        kit = list(body["kit"])
    if rule:
        pol = RULE
    else:
        net = Net(); net.load_state_dict(sd); net.eval(); pol = act(net, greedy=greedy, seed=sd_seed)
    env = E.Patrol(E.Site(site, layout=layout), rovers, seed=site, mics=mics, sensors=kit or KIT); out = E.run(env, pol)[1]
    if field:
        _as(None)
    return out


def shutdown_pool():
    global _POOL
    if _POOL is not None:
        try:
            _POOL.shutdown(wait=False, cancel_futures=True)
        except Exception:
            pass
        _POOL = None


def pool():
    global _POOL
    if _POOL is None and ROLL_WORKERS > 1:
        import atexit, multiprocessing as mp
        from concurrent.futures import ProcessPoolExecutor
        _POOL = ProcessPoolExecutor(ROLL_WORKERS, mp_context=mp.get_context("fork"), initializer=_w_init)
        atexit.register(shutdown_pool)
    return _POOL


def _job(job):
    if len(job) == 2:
        seed, scen = job
        return seed, scen, None
    seed, scen, site = job
    return seed, scen, site


def rollouts(net, jobs, rovers, mics, policy=None):
    """jobs: [(seed, scen)] or [(seed, scen, site)] -> [(trace, summary)] in order."""
    P = pool(); sd = {k: v.detach().cpu() for k, v in net.state_dict().items()} if net is not None else None
    args = [(sd, seed, rovers, mics, scen, "rule" if policy is RULE else None, site) for seed, scen, site in (_job(j) for j in jobs)]
    if P is None:
        return [_w_episode(x) for x in args]
    timeout_s = int(os.environ.get("ROLL_TIMEOUT_S", "600"))
    return list(P.map(_w_episode, args, timeout=timeout_s if timeout_s > 0 else None))


def adapt(net, site, episodes, seed, rovers, mics):
    """A few PPO updates on one site, from the weights the caller passes in.

    Used for the competence curve after the checkpoint is already chosen.
    Those episodes are not validation and they do not replace policy.pt.
    """
    import copy
    if episodes <= 0:
        return net
    opt = torch.optim.Adam([p for p in net.parameters() if p.requires_grad], lr=1e-4)
    anchor = copy.deepcopy(net).eval()
    for q in anchor.parameters():
        q.requires_grad_(False)
    gamma, lam, clip, ent_c = 0.995, 0.95, 0.2, 0.002
    left, step, v_scale = int(episodes), 0, 1.0
    net.train()
    while left > 0:
        b = min(8, left)
        jobs = [(int(seed) * 1000 + step * 10 + k, None, site) for k in range(b)]
        res = rollouts(net, jobs, rovers, mics)
        batch = []
        for tr, _summ in res:
            if not tr:
                continue
            Fs = [torch.as_tensor(F) for F, _, _, _ in tr]
            with torch.no_grad():
                V = torch.stack([net.value(F) for F in Fs]) * v_scale
                LP = torch.stack([torch.log_softmax(masked_logits(net, F), -1)[a_] for F, (_, a_, _, _) in zip(Fs, tr)])
            R = torch.tensor([r for _, _, _, r in tr], dtype=torch.float32)
            adv = torch.zeros_like(R)
            for rv in {int(t_[2]) for t_ in tr}:
                ix = [t for t, t_ in enumerate(tr) if int(t_[2]) == rv]
                g = 0.0
                for k_, t in reversed(list(enumerate(ix))):
                    nv = V[ix[k_ + 1]] if k_ + 1 < len(ix) else 0.0
                    delta = R[t] + gamma * nv - V[t]
                    g = delta + gamma * lam * g
                    adv[t] = g
            batch += [(F, tr[t][1], LP[t], adv[t]) for t, F in enumerate(Fs)]
        if batch:
            A = torch.stack([b_[3] for b_ in batch])
            A = (A - A.mean()) / (A.std() + 1e-8)
            idx = np.random.permutation(len(batch))
            pl = anc = ent = 0.0
            for j in idx[:256]:
                F, y, lp0, _ = batch[j]
                lg = masked_logits(net, F)
                lp = torch.log_softmax(lg, -1)
                with torch.no_grad():
                    lpb = torch.log_softmax(masked_logits(anchor, F), -1)
                pb = lpb.exp()
                anc = anc + (pb * (lpb.clamp(min=-30) - lp.clamp(min=-30))).sum()
                ratio = torch.exp(lp[y] - lp0)
                aj = A[j]
                pl = pl - torch.min(ratio * aj, torch.clamp(ratio, 1 - clip, 1 + clip) * aj)
                ent = ent - (lp.exp() * lp.clamp(min=-30)).sum()
            n = max(1, min(256, len(batch)))
            loss = (pl - ent_c * ent + 0.1 * anc) / n
            opt.zero_grad()
            loss.backward()
            nn.utils.clip_grad_norm_(net.parameters(), 0.5)
            opt.step()
        left -= b
        step += 1
    net.eval()
    return net


def wilson(k, n):
    if not n:
        return None
    z = 1.96; p = k / n; d = 1 + z * z / n; c = p + z * z / (2 * n); w = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n))
    return [round((c - w) / d, 3), round((c + w) / d, 3)]


HEAD_SITES, HEAD_LAYOUT = range(100, 140), "v2"   # headline: 40 held-out sites on the layout the curriculum trains on


def evaluate(policy_fn, rovers, mics, sites=None, layout=None, net=None, seed=None, greedy=False, field=False, sensors=None, body=None):
    """Held-out sites, same intruder arrivals for every policy (paired by site). Keeps the per-site summaries in "_S".
    With net= (or the rule) the sites run in parallel; a plain policy function runs here."""
    S = []; sites = HEAD_SITES if sites is None else sites; layout = layout or HEAD_LAYOUT
    P = pool() if (net is not None or policy_fn is RULE) else None
    if net is not None or policy_fn is RULE:   # in the worker pool when there is one, else here, one site after another
        sd = {k: v.detach().cpu() for k, v in net.state_dict().items()} if net is not None else None
        args = [(sd, seed, greedy, policy_fn is RULE, x, rovers, mics, layout, field, sensors, body) for x in sites]
        S = list(P.map(_w_eval, args)) if P is not None else [_w_eval(x) for x in args]
    else:
        if field:
            raise SystemExit("field evaluation takes the trained net or the rule")
        for sd in sites:
            env = E.Patrol(E.Site(sd, layout=layout), rovers, seed=sd, mics=mics, sensors=sensors or KIT); S.append(E.run(env, policy_fn)[1])
    k = sum(s["detected"] for s in S); n = sum(s["intruders"] for s in S)
    m = lambda key: PG.mean_or_none([s[key] for s in S if s[key] is not None])   # None, not nan, when no site has a value
    return {"detect_rate": round(k / n, 3) if n else None, "detect_ci95": wilson(k, n), "intruders": n, "ttd_median_s": m("ttd_median_s"),
            "stale_share": m("stale_share"), "key_watched_share": m("key_watched_share"), "stuck_per_6h": m("stuck"), "stranded_per_6h": m("stranded"), "km_per_6h": m("km"),
            "false_alerts_per_h": m("false_alerts_per_h"), "confirmed_rate": m("confirmed_rate"), "coverage": round(1 - m("stale_share"), 3),
            "key_stale_share": m("key_stale_share"), "wh_per_km": m("wh_per_km"), "fleet_false_alerts_per_h": m("fleet_false_alerts_per_h"),
            "sites": f"{min(sites)}-{max(sites)}", "layout": layout, "_S": S}


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--out", default="runs/patrol"); ap.add_argument("--iters", type=int, default=150); ap.add_argument("--ppo-lr", dest="ppo_lr", type=float, default=1e-4); ap.add_argument("--eps", type=int, default=6)
    ap.add_argument("--rovers", type=int, default=2); ap.add_argument("--mics", action="store_true"); ap.add_argument("--bc-eps", type=int, default=40)
    ap.add_argument("--seed", type=int, default=0)
    ap.add_argument("--sensors", default=None, help="sensor kit, e.g. camera,radar,lidar,mics (default camera,radar,lidar plus mics with --mics)")
    ap.add_argument("--detector-eval", default=os.environ.get("DETECTOR_EVAL"), help="eval.json of a detector run: camera detection probability from its SIM operating point")
    ap.add_argument("--budget", default=os.environ.get("FP_BUDGET", "5"), help="false positives per 1,000 frames for that operating point (1, 5 or 10)")
    ap.add_argument("--parent-run", default=os.environ.get("PARENT_RUN"), help="hub run id of the detector run that fed the camera numbers")
    ap.add_argument("--curriculum", type=int, default=int(os.environ.get("CURRICULUM", "1")), help="1: train on scenario families with regret-driven replay (fresh layout per episode); 0: the original fixed site pool")
    ap.add_argument("--suite-every", type=int, default=int(os.environ.get("SUITE_EVERY", "25")), help="quick scenario-suite eval every N iterations (live family cards)")
    ap.add_argument("--suite-eps", type=int, default=int(os.environ.get("SUITE_EPS", "16")), help="episodes per family in the final suite eval")
    ap.add_argument("--audio-eval", default=os.environ.get("AUDIO_EVAL"), help="eval.json of an fsp_audio run: mic detection rate and false alarms per hour from its SIM operating point")
    ap.add_argument("--audio-eval-hardneg", default=os.environ.get("AUDIO_EVAL_HARDNEG"), help="eval.json of a second fsp_audio run (e.g. hard negatives): the listening block also runs the three-way audio comparison off / current / hardneg on identical scenarios")
    ap.add_argument("--listen", type=int, default=None, help="1: rovers listen (audio cues, camera field of view, slewing, investigating, listening sentinels, listening families and the audio on/off ablation); default on with --audio-eval")
    ap.add_argument("--listen-eps", type=int, default=int(os.environ.get("LISTEN_EPS", "8")), help="episodes per listening family per arm in the ablation")
    ap.add_argument("--val-every", type=int, default=os.environ.get("VAL_EVERY"))
    ap.add_argument("--min-iters", type=int, default=os.environ.get("MIN_ITERS"))
    ap.add_argument("--patience", type=int, default=os.environ.get("PATIENCE"))
    a = ap.parse_args()
    try:
        schedule = PG.validation_schedule(a.iters, val_every=a.val_every, min_iters=a.min_iters, patience=a.patience)
    except ValueError as e:
        ap.error(str(e))
    val_every, min_iters, patience = (schedule[k] for k in ("val_every", "min_iters", "patience"))
    print(f"[patrol] validation every {val_every} iterations; early stop after {min_iters} or more and {patience} checks without gain", flush=True)
    global KIT, PARAM_SOURCES, RULE
    PARAM_SOURCES = camera_from_detector(a.detector_eval, a.budget) if a.detector_eval else {"all sensor values": "assumed (fsp_patrol/env.py CFG)"}
    if a.audio_eval:
        PARAM_SOURCES = dict(PARAM_SOURCES, **mics_from_audio(a.audio_eval))
        if "radar, lidar, mics, speeds, energy, stuck risk" in PARAM_SOURCES:
            PARAM_SOURCES["radar, lidar, speeds, energy, stuck risk"] = PARAM_SOURCES.pop("radar, lidar, mics, speeds, energy, stuck risk")
    audio_budget = PARAM_SOURCES.get("_audio_budget")
    if audio_budget:
        print("[patrol] raw audio cue budget (SIM): " + json.dumps(audio_budget), flush=True)
    print("[patrol] parameter sources: " + json.dumps(PARAM_SOURCES), flush=True)
    if a.sensors:
        KIT = a.sensors.split(","); a.mics = "mics" in KIT
    a.listen = bool(a.audio_eval or a.audio_eval_hardneg) if a.listen is None else bool(a.listen)
    if a.listen:
        E.AUDIO_DEFAULT = {"listen": True}; RULE = E.shielded(E.TEACHER or E.policy_target_audio); a.mics = True
        if KIT and "mics" not in KIT:
            KIT = KIT + ["mics"]
        PARAM_SOURCES.update({f"listening.{k}": v for k, v in E.SOURCES_AUDIO.items()})
        print("[patrol] listening on: audio cues, camera field of view, slewing, investigating, sentinels (parameters: " + json.dumps(E.SOURCES_AUDIO) + ")", flush=True)
    a.kit = KIT or (["camera", "radar", "lidar"] + (["mics"] if a.mics else [])); os.makedirs(a.out, exist_ok=True); torch.manual_seed(a.seed)
    if os.environ.get("RESIDUAL", "1") != "0":   # residual policy: the rule's own pick is an input, so the policy learns when to deviate from it
        E.PRIOR = True; RULE = E.rule_actor
    net = Net(); opt = torch.optim.Adam(net.parameters(), lr=3e-4); hist = []; t0 = time.time()
    setup = f"patrol-r{a.rovers}-{'-'.join(a.kit)}" + ("-listen" if a.listen else ""); model_id = f"hj/patrol-policy-{setup[7:]}"
    hub = hj.Hub() if hj and os.environ.get("HJ_URL") and os.environ.get("HJ_RUNNER_TOKEN") else None
    run = None
    if hub:
        try:
            rid = hub.start_run(f"patrol policy {setup}", kind="train", visibility="private" if (FIELD_MIX or TWIN) else "public", model_id=model_id, suite_id="fsp/patrol-sim",
                                config={"recipe": "policy", "rovers": a.rovers, "mics": a.mics, "iters": a.iters, "eps": a.eps, "source": "synthetic",
                                        "members_only": bool(FIELD_MIX or TWIN),
                                        "kit": a.kit, "param_sources": PARAM_SOURCES, "validation_schedule": schedule, "assumed_parameters": True, "listen": a.listen, "field_mix": FIELD_MIX_P if FIELD_MIX else None, "teacher": TEACHER_NAME, "twin": bool(TWIN), "nav_prior": bool(NAV_MODEL)}, **({"parent_id": a.parent_run} if a.parent_run else {}))
            run = hj.Run(hub, rid) if not hasattr(rid, "log") else rid
            if os.environ.get("FSP_PIPELINE"):   # full run: link this run to the scorecard as soon as it starts
                try:
                    sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "gym")); import pipeline
                    pipeline.link(os.environ["FSP_PIPELINE"], "patrol_run", run.id)
                except Exception as e:
                    print("[patrol] pipeline link skipped:", e)
        except Exception as e:
            print("[hub] not reporting:", e); hub = None
    hb = hj.Heartbeat(hub, run.id) if hub and run else None   # live liveness: the hub derives running/stalled from this, not from stage ends
    _PIPE = {"mod": None, "dir": os.environ.get("FSP_PIPELINE")}
    _HB_STATE = {"stage": "patrol", "metrics": {}, "log_tail": "patrol process active"}

    hold = {"path": None, "payload": None}

    def _on_term(signum, _frame):
        shutdown_pool()
        if hold["path"] and hold["payload"]:
            try:
                write_resume(hold["path"], hold["payload"])
                print("[patrol] saved resume.pt on SIGTERM", flush=True)
            except Exception as e:
                print("[patrol] resume.pt was not saved on SIGTERM:", e, flush=True)
        if hub and run:
            try:
                hub.ingest({"kind": "run_end", "run_id": run.id, "status": "cancelled",
                            "summary": {"label": "SIM", "terminated_by_signal": signum, "last_stage": _HB_STATE.get("stage")}})
            except Exception:
                pass
        raise SystemExit(128 + signum)

    import signal as _sig
    _sig.signal(_sig.SIGTERM, _on_term)

    def _forward_parent(stage, frac=None, metrics=None, log_tail=None, iters=None, iters_total=None, force=False):
        # Same gap as the detector: the parent pipeline run gets no heartbeat
        # between stage boundaries, so a healthy multi-hour patrol stage read
        # Stalled on the hub while this child trained (v6 stalled in patrol).
        # Forward the same beat, throttled to 60 s inside pipeline.py; never
        # raises, never blocks training. Post-stage beats (zoo, twin race) are
        # liveness only (frac None): the Worker keeps the previous progress.
        if stage and stage != "patrol": _HB_STATE["stage"] = stage
        if metrics is not None: _HB_STATE["metrics"] = metrics
        if log_tail is not None: _HB_STATE["log_tail"] = log_tail
        if not _PIPE["dir"]:
            return
        try:
            if _PIPE["mod"] is None:
                sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "gym"))
                import pipeline as _p
                _PIPE["mod"] = _p
            _PIPE["mod"].forward_heartbeat(_PIPE["dir"], stage, frac, metrics=metrics, log_tail=log_tail, iters=iters, iters_total=iters_total, force=force)
        except Exception as e:
            print("[patrol] parent heartbeat skipped:", e)

    def _hb(stage, log_tail, force=False, progress=None, metrics=None):
        # heartbeat from the long post-PPO stages (twin race, final eval, zoo, suite, listening,
        # telemetry, provenance, post): v6 went silent here for over an hour and the hub kept
        # saying "running". Never raises; a dropped heartbeat never stops the run.
        _HB_STATE["stage"] = stage
        if metrics is not None: _HB_STATE["metrics"] = metrics
        if log_tail is not None: _HB_STATE["log_tail"] = log_tail
        if hb:
            hb.beat(stage=stage, progress=progress, force=force, log_tail=log_tail, metrics=metrics or {})
        _forward_parent("patrol", None, metrics=metrics, log_tail=log_tail)

    # Keep the child run alive during long post-training phases. A zoo phase can
    # take longer than the Worker’s 300 s stale threshold even when the process
    # is healthy; phase-boundary callbacks alone are not sufficient.
    def _heartbeat_watchdog():
        while True:
            time.sleep(60)
            if hb:
                try:
                    hb.beat(stage=_HB_STATE["stage"], metrics=_HB_STATE["metrics"],
                            log_tail=_HB_STATE["log_tail"], force=True)
                except Exception as e:
                    print("[patrol] watchdog heartbeat skipped:", e, flush=True)

    if hb:
        threading.Thread(target=_heartbeat_watchdog, name="fsp-patrol-heartbeat", daemon=True).start()

    # 1. behaviour cloning from the ground-station baseline
    data = []; trs = []; clone_sources = Counter()
    def _note_adv(rows):
        path = os.environ.get("FSP_ADVERSARY", "")
        if not path:
            return
        import redteam as RT
        for _tr, summ in rows:
            RT.note(path, (summ or {}).get("detect_rate"))
    bc_rows = rollouts(None, [(a.seed * 100000 + k, None) for k in range(a.bc_eps)], a.rovers, a.mics, policy=RULE)
    _note_adv(bc_rows)
    for tr, summary in bc_rows:
        clone_sources[summary["site_source"]] += 1
        data += [(F, act_) for F, act_, _, _ in tr]; trs.append(tr)
    # Four epochs left the clone at 0.392 against the rule's 0.535. The extra
    # epochs stay on the same rollouts; they do not start PPO early.
    for ep in range(int(os.environ.get("BC_EPOCHS", "12"))):
        np.random.shuffle(data); L = 0
        for F, y in data:
            lg = masked_logits(net, F); lp = torch.log_softmax(lg, -1); ok = lg > -1e8
            loss = -lp[y] if not E.PRIOR else -(0.9 * lp[y] + 0.1 * lp[ok].mean())   # residual: the rule's pick is an input, so a plain clone would copy it
            # with certainty and PPO could never explore; smoothing over the safe candidates keeps a little probability on the alternatives
            opt.zero_grad(); loss.backward(); opt.step(); L += float(loss)
        print(f"[bc] epoch {ep} loss {L / len(data):.3f}", flush=True)
    # 2. PPO, anchored to the cloned rule. Full runs v2 and v3 drifted from the clone towards a random walk (detection fell from
    # ~0.43 to ~0.25 while the rule holds ~0.44): an untrained value head gave noise advantages and the entropy bonus pulled every
    # step towards uniform. Now: the value head is fitted on the rule's own returns first, a KL term keeps the policy near the clone
    # unless the advantage says otherwise, the entropy bonus is small, and the clone itself is the first "best" policy, so the
    # policy that ships is never worse than the rule's clone on the validation sites.
    gamma, lam, clip = 0.995, 0.95, 0.2
    v_scale, KL_STOP = 1.0, float(os.environ.get("KL_STOP", "0.03"))
    KL_LATE = float(os.environ.get("KL_STOP_LATE", "0.12"))
    ENT = float(os.environ.get("PPO_ENT", "0.002")); BC_BETA = (float(os.environ.get("BC_BETA0", "0.5")), float(os.environ.get("BC_BETA1", "0.02")))
    ANCHOR_HOLD = float(os.environ.get("ANCHOR_HOLD", "0.2"))
    COLLAPSE_DROP = float(os.environ.get("COLLAPSE_DROP", "0.08"))
    print(f"[patrol] anchor {BC_BETA[0]} to {BC_BETA[1]}, move cap {KL_STOP} to {KL_LATE}, tight for the first {ANCHOR_HOLD:.0%} of iterations", flush=True)
    import copy
    bc_net = copy.deepcopy(net).eval()
    for q in bc_net.parameters():
        q.requires_grad_(False)
    VR = []
    for tr in trs:   # discounted returns along each rover's own decisions, as in the GAE below
        for rv in {int(t_[2]) for t_ in tr}:
            ix = [t for t, t_ in enumerate(tr) if int(t_[2]) == rv]; g = 0.0; out = []
            for t in reversed(ix):
                g = tr[t][3] + gamma * g; out.append((tr[t][0], g))
            VR += out
    if VR:
        v_scale = max(1.0, float(np.std([g for _, g in VR])))
        vopt = torch.optim.Adam(net.v.parameters(), lr=1e-3)
        for ep in range(4):
            np.random.shuffle(VR); L = 0.0
            for s0 in range(0, len(VR), 256):
                ch = VR[s0:s0 + 256]
                vl = sum((net.value(torch.as_tensor(F)) - g / v_scale) ** 2 for F, g in ch) / len(ch)
                vopt.zero_grad(); vl.backward(); vopt.step(); L += float(vl) * len(ch)
            print(f"[value] warm-up epoch {ep} loss {L / len(VR):.3f} (return scale {v_scale:.1f})", flush=True)
    del trs, VR
    for g_ in opt.param_groups:   # PPO fine-tunes the cloned policy: a smaller step than behaviour cloning
        g_["lr"] = a.ppo_lr
    def _sel(v):
        base = PG.found_at_budget(v.get("detect_rate"), v.get("fleet_false_alerts_per_h")) or 0
        if "_field" in v:
            base = (base + (PG.found_at_budget(v.get("_field"), v.get("_field_fa")) or 0)) / 2
        if v.get("system_score") is not None:
            base = v["system_score"]
        return base - 0.05 * (v["stranded_per_6h"] or 0)
    def _system(v, greedy):
        """Finds at one false-alert budget, averaged over bodies from the training draw.

        Sixteen fixed seeds, the same set every validation. The walker is not in that draw.
        Sines is not a validation site.
        """
        if not E.body_enabled():
            return
        parts = []
        used = []
        for drawn in BODY.selection_draws(E.CFG):
            ev = evaluate(None, drawn["fleet"], a.mics, sites=VAL_SITES, net=net, seed=7, greedy=greedy, body=drawn)
            ev.pop("_S", None)
            parts.append(PG.found_at_budget(ev.get("detect_rate"), ev.get("fleet_false_alerts_per_h")) or 0)
            used.append({"name": drawn["name"], "kit": list(drawn["kit"]), "fleet": int(drawn["fleet"])})
        v["system_score"] = sum(parts) / len(parts)
        v["system_bodies"] = used
    def val_both():   # sampled (seeded) and greedy (top candidate) on the validation sites; the better one counts
        vs_ = evaluate(None, a.rovers, a.mics, sites=VAL_SITES, net=net, seed=7); vs_.pop("_S", None)
        vg_ = evaluate(None, a.rovers, a.mics, sites=VAL_SITES, net=net, greedy=True); vg_.pop("_S", None)
        if FIELD_MIX:   # the calibrated robot too: the score is the mean of the two (its own number is kept off the hub)
            for v_, g_ in ((vs_, False), (vg_, True)):
                f_ = evaluate(None, a.rovers, a.mics, sites=VAL_SITES, net=net, seed=7, greedy=g_, field=True); f_.pop("_S", None)
                v_["_field"] = f_["detect_rate"]; v_["_field_fa"] = f_.get("fleet_false_alerts_per_h"); v_["_field_stranded"] = f_["stranded_per_6h"]
        pick = (vg_, "greedy", vs_) if _sel(vg_) >= _sel(vs_) else (vs_, "sampled", vg_)
        _system(pick[0], pick[1] == "greedy")
        return pick
    v0, mode0, _ = val_both(); SC_ = _sel
    if TWIN is not None and TWIN_P > 0 and int(clone_sources.get("site_twin", 0)) <= 0:
        raise SystemExit("[patrol] the training twin was loaded and the first eval saw zero twin episodes")
    vr = evaluate(RULE, a.rovers, a.mics, sites=VAL_SITES); vr.pop("_S", None)   # the rule on the same held-out sites and intruders: the live race posts both
    def post_val(step, v):
        if run is None:
            return
        try:
            run.log(step, {k: x for k, x in {"val/learned": v["detect_rate"], "val/learned_greedy": v.get("_greedy"), "val/rule": vr["detect_rate"], "val/learned_ttd_s": v["ttd_median_s"], "val/rule_ttd_s": vr["ttd_median_s"],
                                             "val/learned_key_watched": v["key_watched_share"], "val/rule_key_watched": vr["key_watched_share"],
                                             "val/system": v.get("system_score"), "val/agree_loop": v.get("agree_loop")}.items() if x is not None})
        except Exception as e:
            print("[patrol] posting validation failed:", e, flush=True)
    def loop_agreement(greedy):
        """Share of validation decisions whose greedy choice is the loop's choice. Not used to pick the checkpoint."""
        learned = act(net, greedy=bool(greedy), seed=None if greedy else 7)
        n = same = 0
        def pol(F, env, i):
            nonlocal n, same
            a = learned(F, env, i)
            b = RULE(F, env, i)
            n += 1
            same += int(a == b)
            return a
        for sd in list(VAL_SITES)[:4]:
            env = E.Patrol(E.Site(int(sd), layout=HEAD_LAYOUT), a.rovers, seed=int(sd), mics=a.mics, sensors=KIT)
            E.run(env, pol)
        return round(same / n, 3) if n else None
    print(f"[patrol] rule on the validation sites: detect {vr['detect_rate']}", flush=True)
    post_val(0, v0)
    best = (SC_(v0), -1, {k: x.clone() for k, x in net.state_dict().items()}); best_mode = mode0
    print(f"[patrol] validation of the clone (before PPO): detect {v0['detect_rate']} stranded {v0['stranded_per_6h']}", flush=True)
    last_post = 0.0
    import scenarios as SC
    import redteam as RT
    if os.environ.get("FSP_ADV") == "1":
        print("[patrol] FSP_ADV is not built. This run keeps the short adaptive profile. The flag stays off.", flush=True)
    if os.environ.get("FSP_FLEETOBS") == "1":
        print("[patrol] FSP_FLEETOBS is not built. Teammate positions are not a policy input. The flag stays off.", flush=True)
    red_names = RT.NAMES if os.environ.get("FSP_RED") == "1" else []
    cur = SC.Curriculum(a.seed, names=SC.NAMES + (SC.AUDIO_NAMES if a.listen else []) + red_names) if a.curriculum else None; live_suite = {}
    # resume: a patrol stage that was stopped (closed terminal, shared machine) continues from its last checkpoint
    ckpt = os.path.join(a.out, "resume.pt"); start = 0
    hold["path"] = ckpt
    previous_gain = None
    stopped = None
    if os.path.exists(ckpt) and not os.environ.get("NO_RESUME"):
        try:
            C = torch.load(ckpt, weights_only=False); net.load_state_dict(C["net"]); opt.load_state_dict(C["opt"]); v_scale = C["v_scale"]
            best = (C["best_score"], C["best_it"], C["best_sd"]); hist = C["hist"]; start = C["it"] + 1; best_mode = C.get("best_mode", "sampled")
            previous_gain = C.get("last_significant_gain")
            stopped = C.get("stopped_early") if C.get("validation_schedule") == schedule else None
            print(f"[patrol] resuming at iteration {start} from {os.path.basename(ckpt)} (best so far: iteration {best[1]})", flush=True)
        except Exception as e:
            print(f"[patrol] could not resume ({e}); starting PPO from the clone", flush=True)
    torch.save(best[2], os.path.join(a.out, "policy_best.pt"))
    sig = tuple(previous_gain) if previous_gain is not None else (best[0], max(best[1], start - 1))
    # v21 seed 0 cloned at 0.392 against the rule's 0.535 and then spent the PPO hours.
    # The same margin as the later collapse stop refuses PPO before those hours start.
    if start == 0 and PG.collapsed_below(v0.get("detect_rate"), vr.get("detect_rate"), COLLAPSE_DROP):
        stopped = {"at_iter": -1, "reason": "clone_below_rule", "detect": v0["detect_rate"],
                   "rule": vr["detect_rate"], "drop": COLLAPSE_DROP}
        print(f"[patrol] clone {v0['detect_rate']} is more than {COLLAPSE_DROP} under the rule "
              f"({vr['detect_rate']}). Keeping the clone and refusing PPO.", flush=True)
    for it in range(a.iters if stopped else start, a.iters):
        batch = []; S = []; EP_R = []; outcomes = []
        draws = [cur.draw() for _ in range(a.eps)] if cur else []
        jobs = [(sd, (f, sd, g)) for f, sd, g, _ in draws] if cur else [(a.seed * 100000 + 10000 + it * a.eps + k, None) for k in range(a.eps)]
        t_roll = time.time()
        res = rollouts(net, jobs, a.rovers, a.mics)
        roll_s = time.time() - t_roll
        _note_adv(res)
        for k, (tr, summ) in enumerate(res):
            if cur and summ.get("site_source") != "site_twin":
                f, sd, g, replay = draws[k]; outcomes.append((f, cur.report(f, sd, g, summ)))
            S.append(summ)
            EP_R.append(sum(r for _, _, _, r in tr))
            Fs = [torch.as_tensor(F) for F, _, _, _ in tr]
            with torch.no_grad():
                V = torch.stack([net.value(F) for F in Fs]) * v_scale; LP = torch.stack([torch.log_softmax(masked_logits(net, F), -1)[a_] for F, (_, a_, _, _) in zip(Fs, tr)])
            R = torch.tensor([r for _, _, _, r in tr], dtype=torch.float32); adv = torch.zeros_like(R)
            # GAE along each rover's own decisions (the trace interleaves the rovers; chaining across them gave a rover the
            # next decision of another rover as its successor, one cause of the full run v2 collapse)
            for rv in {int(t_[2]) for t_ in tr}:
                ix = [t for t, t_ in enumerate(tr) if int(t_[2]) == rv]; g = 0.0
                for k_, t in reversed(list(enumerate(ix))):
                    nv = V[ix[k_ + 1]] if k_ + 1 < len(ix) else 0.0; delta = R[t] + gamma * nv - V[t]; g = delta + gamma * lam * g; adv[t] = g
            batch += [(F, tr[t][1], LP[t], adv[t], adv[t] + V[t]) for t, F in enumerate(Fs)]
        A = torch.stack([b[3] for b in batch]); A = (A - A.mean()) / (A.std() + 1e-8)
        RET = torch.stack([b[4] for b in batch]); vs = v_scale   # value targets in units of a running return scale, so a run of
        v_scale = 0.9 * v_scale + 0.1 * max(1.0, float(RET.std()))   # large negative returns cannot swamp the shared gradient clip
        beta, kl_cap = PG.anchor_schedule(it, a.iters, BC_BETA[0], BC_BETA[1], KL_STOP, KL_LATE, ANCHOR_HOLD)
        agree = clone_agreement(net, bc_net, [b[0] for b in batch])
        kl_stop = False
        t_up = time.time()
        for ep in range(3):
            if kl_stop:
                break
            idx = np.random.permutation(len(batch))
            for s0 in range(0, len(idx), 256):
                sel = idx[s0:s0 + 256]
                items = [batch[j] for j in sel]
                take = torch.as_tensor(sel, dtype=torch.long)
                loss, kl, n = ppo_minibatch(net, bc_net, items, A[take], RET[take], vs, beta, clip, ENT)
                opt.zero_grad(); loss.backward(); nn.utils.clip_grad_norm_(net.parameters(), 0.5); opt.step()
                if float(kl) / n > kl_cap:   # the policy moved too far from the batch that collected it: stop this update
                    kl_stop = True; break
        update_s = time.time() - t_up
        dr = [s["detect_rate"] for s in S if s["detect_rate"] is not None]
        tt = [s["ttd_median_s"] for s in S if s["ttd_median_s"] is not None]
        h = {"iter": it, "detect_rate": round(float(np.mean(dr)), 3) if dr else None, "stale_share": round(float(np.mean([s["stale_share"] for s in S])), 3),
             "false_alerts_per_h": round(float(np.mean([s["false_alerts_per_h"] for s in S])), 3), "ttd_median_s": round(float(np.mean(tt)), 1) if tt else None,
             "reward": round(float(np.mean(EP_R)), 2) if EP_R else None,
             "stuck": round(float(np.mean([s["stuck"] for s in S])), 2), "stranded": round(float(np.mean([s["stranded"] for s in S])), 2), "min": round((time.time() - t0) / 60, 1),
             "roll_s": round(roll_s, 1), "update_s": round(update_s, 1), "decisions": len(batch), "agree_clone": agree, "beta": round(beta, 3), "kl_cap": round(kl_cap, 3)}
        if cur:
            h.update(cur.log_iter(it, outcomes))
        if cur and a.suite_every and ((it + 1) % a.suite_every == 0 or it == a.iters - 1):   # quick live family cards
            q = SC.run_suite(act(net, seed=it), a.rovers, a.kit, episodes=2, base=SC.EVAL_BASE + 500)
            live_suite = {f: v.get("value") for f, v in q.items()}
            h.update({f"suite/{f}": v for f, v in live_suite.items() if v is not None}); last_post = 0.0
        h["site_sources"] = dict(Counter(s["site_source"] for s in S))
        h["parameter_sources"] = dict(Counter(s["parameter_source"] for s in S))
        hist.append(h); print(json.dumps(h), flush=True)
        if run and (time.time() - last_post >= 30 or it == a.iters - 1):   # the hub gets a point at most every 30 s
            last_post = time.time()
            try: run.log(it, {k: v for k, v in h.items() if k not in ("iter", "min") and v is not None})
            except Exception: pass
        if hb:   # live heartbeat (throttled to 60 s inside Heartbeat): iter, detect, stale, false alarms, reward, replay buffer
            hb.beat(stage="patrol", iter=it, iters_total=a.iters, progress=(it + 1) / max(1, a.iters),
                    metrics={k: h[k] for k in ("detect_rate", "stale_share", "false_alerts_per_h", "ttd_median_s", "reward", "replay_buffer") if h.get(k) is not None},
                    log_tail=json.dumps(h))
        # The parent pipeline run shows this training live: same iteration,
        # metrics and log line, with progress as the pipeline's share of the night.
        _forward_parent("patrol", (it + 1) / max(1, a.iters),
                        metrics={k: h[k] for k in ("detect_rate", "stale_share", "false_alerts_per_h", "ttd_median_s", "reward", "replay_buffer") if h.get(k) is not None},
                        log_tail=json.dumps(h), iters=it, iters_total=a.iters)
        if (it + 1) % 25 == 0:
            torch.save(net.state_dict(), os.path.join(a.out, "policy.pt")); json.dump(hist, open(os.path.join(a.out, "history.json"), "w"))
        checked = (it + 1) % val_every == 0 or it == a.iters - 1
        if checked:   # keep the best policy on validation sites (never the test sites)
            v, vmode, vother = val_both(); score = SC_(v)
            v["_greedy"] = (v if vmode == "greedy" else vother)["detect_rate"]
            v["agree_loop"] = loop_agreement(vmode == "greedy")
            h["val_detect_rate"] = v["detect_rate"]; h["val_stranded"] = v["stranded_per_6h"]; h["val_system"] = v.get("system_score"); h["agree_loop"] = v.get("agree_loop")
            if best is None or score > best[0]:
                best = (score, it, {k: x.clone() for k, x in net.state_dict().items()}); best_mode = vmode; torch.save(best[2], os.path.join(a.out, "policy_best.pt"))
            bodies = f" bodies {v['system_score']:.3f}" if v.get("system_score") is not None else ""
            agree_s = f" agrees with the loop {v['agree_loop']}" if v.get("agree_loop") is not None else ""
            print(f"[patrol] validation at iter {it} ({vmode}): detect {v['detect_rate']}{bodies}{agree_s} stranded {v['stranded_per_6h']} (best iter {best[1]}; rule {vr['detect_rate']}). The walker and the held-out site are not in this score.", flush=True)
            if PG.collapse_stop(it, v.get("detect_rate"), vr.get("detect_rate"), min_iters, COLLAPSE_DROP):
                stopped = {"at_iter": it, "reason": "collapsed_below_loop", "detect": v["detect_rate"], "rule": vr["detect_rate"], "drop": COLLAPSE_DROP}
                print(f"[patrol] validation {v['detect_rate']} is more than {COLLAPSE_DROP} under the loop ({vr['detect_rate']}). Keeping the best checkpoint and stopping.", flush=True)
            post_val(it, v)
            if hb:   # validation is the moment the hub should know about immediately, not at the next 60 s tick
                hb.beat(stage="patrol", iter=it, iters_total=a.iters, progress=(it + 1) / max(1, a.iters), force=True,
                        metrics={"val_detect_rate": v["detect_rate"], "val_stranded": v["stranded_per_6h"], "rule_detect_rate": vr["detect_rate"],
                                 **{k: h[k] for k in ("detect_rate", "stale_share", "false_alerts_per_h", "ttd_median_s", "reward") if h.get(k) is not None}},
                        log_tail=f"validation at iter {it} ({vmode}): detect {v['detect_rate']} stranded {v['stranded_per_6h']} (best iter {best[1]}; rule {vr['detect_rate']})")
            # The parent pipeline run hears about the validation immediately too.
            _forward_parent("patrol", (it + 1) / max(1, a.iters), force=True,
                            metrics={"val_detect_rate": v["detect_rate"], "val_stranded": v["stranded_per_6h"], "rule_detect_rate": vr["detect_rate"],
                                     **{k: h[k] for k in ("detect_rate", "stale_share", "false_alerts_per_h", "ttd_median_s", "reward") if h.get(k) is not None}},
                            log_tail=f"validation at iter {it} ({vmode}): detect {v['detect_rate']} stranded {v['stranded_per_6h']} (best iter {best[1]}; rule {vr['detect_rate']})",
                            iters=it, iters_total=a.iters)
            if stopped:
                pass
            elif PG.gained(score, sig[0], MIN_GAIN):
                sig = (score, it)
            elif PG.should_stop_early(it, sig[1], a.iters, min_iters, patience, val_every):
                stopped = {"at_iter": it, "last_gain_iter": sig[1], "patience_validations": patience, "min_gain": MIN_GAIN,
                           "saved_iters": a.iters - 1 - it}
                print(f"[patrol] no gain of {MIN_GAIN:.3f} on validation since iteration {sig[1]}: stopping at {it}, "
                      f"{stopped['saved_iters']} iterations left for the stages after", flush=True)
            if not stopped and (time.time() - t0) >= 240 * 60 and it + 1 >= min_iters:
                stopped = {"at_iter": it, "reason": "score_before_cap", "minutes": 240, "saved_iters": a.iters - 1 - it}
                print("[patrol] 240 min reached; scoring the best checkpoint before the cap.", flush=True)
        hold["payload"] = {"it": it, "net": net.state_dict(), "opt": opt.state_dict(), "v_scale": v_scale, "best_score": best[0], "best_it": best[1], "best_sd": best[2], "best_mode": best_mode, "hist": hist, "last_significant_gain": sig,
                           "validation_schedule": schedule, "stopped_early": stopped}
        if checked or (it + 1) % 5 == 0:   # a checkpoint to resume from, written atomically
            write_resume(ckpt, hold["payload"])
        if stopped:
            break
    if best is not None:
        net.load_state_dict(best[2])
    evaluated_path = os.path.join(a.out, "policy.pt")
    torch.save(net.state_dict(), evaluated_path + ".tmp")
    os.replace(evaluated_path + ".tmp", evaluated_path)
    with open(evaluated_path, "rb") as weights:
        evaluated_sha = hashlib.sha256(weights.read()).hexdigest()
    with open(os.path.join(a.out, "history.json"), "w") as history_file:
        json.dump(hist, history_file)
    _hb("patrol-decision", "evaluating the best validation checkpoint on held-out sites", force=True)
    ev = {"source": "synthetic", "sites": f"seeds {min(HEAD_SITES)}-{max(HEAD_SITES)}, layout {HEAD_LAYOUT}, never trained on", "rovers": a.rovers, "mics": a.mics, "kit": a.kit,
          "assumed": "speeds, energy, stuck risk, detection and hearing probabilities are assumed until field logs replace them (fsp_patrol/env.py CFG)",
          "label": "SIM",
          "perception": ("SIM detector recall by range and light, and the hearing operating point when --audio-eval is set; "
                         "cells under 100 trials stay assumed. The detector does not run on frames inside a patrol episode."
                         if a.detector_eval or a.audio_eval else
                         "SIM detection probabilities from the sensor table. The detector does not run on frames inside a patrol episode."),
          "assumed_parameters": not (a.detector_eval or a.audio_eval),
          "param_sources": PARAM_SOURCES, "camera_p": list(E.CFG["sensors"]["camera"]["p"]),
          "camera_p_range": camera_range_rows(CAMERA_P_RANGE or E.CFG["sensors"]["camera"].get("p_range")),
          "reference": REF_NAME, "teacher": TEACHER_NAME, "best_validation_iter": best[1] if best else None, "stopped_early": stopped, "validation_schedule": schedule, "safety_layer": "battery reserve shield under every policy (env.safe_mask)", "ppo": {"lr": a.ppo_lr, "kl_stop": KL_STOP, "advantages": "per rover", "value_targets": "scaled by a running return scale", "value_warmup": "fitted on the rule's returns",
                  "anchor": f"KL to the cloned rule, weight {BC_BETA[0]} to {BC_BETA[1]}, move cap {KL_STOP} to {KL_LATE}, tight for the first {ANCHOR_HOLD:.0%}", "entropy": ENT, "clone_validation_detect": v0["detect_rate"]},
          "learned": evaluate(None, a.rovers, a.mics, net=net, seed=11, greedy=best_mode == "greedy"), "learned_mode": best_mode, "learned_greedy": evaluate(None, a.rovers, a.mics, net=net, greedy=True), "policy_mode": best_mode, "ground_station_baseline": evaluate(RULE, a.rovers, a.mics), "listen": a.listen,
          "random": evaluate(E.shielded(E.policy_random), a.rovers, a.mics),
          "stackelberg": evaluate(E.shielded(E.policy_stackelberg), a.rovers, a.mics),
          "train_seed": a.seed}
    import zoo as Z
    SL, SR = ev["learned"].pop("_S"), ev["ground_station_baseline"].pop("_S"); ev["learned_greedy"].pop("_S", None); ev["random"].pop("_S", None); ev["stackelberg"].pop("_S", None)
    ev["paired"] = {"learned_minus_rule": Z.paired_diff(SL, SR), "how": "same sites and intruder arrivals; difference in detected share per site, bootstrap over sites"}
    print(f"[patrol] learned vs rule, paired by site: {ev['paired']['learned_minus_rule']}", flush=True)
    pd_ = ev["paired"]["learned_minus_rule"] or {}
    ok_field = True
    if FIELD_MIX:   # the calibrated robot on the same held-out sites (this run is members-only)
        LF = evaluate(None, a.rovers, a.mics, net=net, seed=11, greedy=best_mode == "greedy", field=True); RF = evaluate(RULE, a.rovers, a.mics, field=True)
        ev["as_fielded"] = {"learned": {k: v for k, v in LF.items() if k != "_S"}, "rule": {k: v for k, v in RF.items() if k != "_S"},
                            "learned_minus_rule": Z.paired_diff(LF["_S"], RF["_S"]), "share_of_training": FIELD_MIX_P}
        pf_ = ev["as_fielded"]["learned_minus_rule"] or {}; ok_field = ((pf_.get("ci95") or [-1])[0] > -0.01)
        print(f"[patrol] as fielded, learned vs rule: {pf_}", flush=True)
    ev["ships"], ev["ships_why"] = PG.ships_decision(pd_, ok_field)   # never ship a policy that loses to the rule
    print(f"[patrol] ships: {ev['ships']} ({ev['ships_why']})", flush=True)
    decision = {
        "label": "SIM", "ships": ev["ships"], "ships_why": ev["ships_why"],
        "paired": ev["paired"], "best_validation_iter": ev["best_validation_iter"], "validation_schedule": schedule,
        "evaluated_weights": {"path": "policy.pt", "sha256": evaluated_sha, "mode": best_mode},
    }
    zoo_job.atomic_json(Path(a.out) / "decision.json", decision)
    ev["patrol_decision"] = decision
    if run:
        try:
            hub.ingest({"kind": "run_end", "run_id": run.id, "status": "running",
                        "summary": {"label": "SIM", "patrol_decision": decision}})
        except Exception as exc:
            print(f"[patrol] decision publication failed: {exc}", flush=True)

    # Release forked rollout workers before spawning the isolated zoo subprocess
    # to avoid fork-after-multithreading deadlocks on Linux/PyTorch.
    shutdown_pool()
    evaluation = {"status": "skipped"}
    if os.environ.get("ZOO") == "1":
        try:
            budget_s = int(os.environ.get("ZOO_TIMEOUT_S", "900"))
            if budget_s <= 0:
                raise ValueError("ZOO_TIMEOUT_S must be a positive number of seconds")
            last_progress = {}
            def report_progress(progress):
                last_progress.update(progress)
                phase, done, total = progress["phase"], progress["done"], progress["total"]
                _hb(f"patrol-zoo-{phase}", f"{phase}: {done}/{total} episodes complete",
                    metrics={"zoo_done": done, "zoo_total": total, "zoo_budget_s": budget_s})

            _hb("patrol-zoo", f"strategy comparison starting (limit {budget_s} s)", force=True,
                metrics={"zoo_budget_s": budget_s})
            request = {
                "config": E.CFG, "audio": E.AUDIO_DEFAULT, "weights": os.path.abspath(evaluated_path),
                "greedy": best_mode == "greedy", "kit": a.kit, "rovers": a.rovers,
                "options": {
                    "sites": list(range(300, 300 + int(os.environ.get("ZOO_SITES", "40")))),
                    "attack_sites": list(range(400, 400 + int(os.environ.get("ATTACK_SITES", "12")))),
                    "size_sites": list(range(500, 500 + int(os.environ.get("SIZE_SITES", "8")))),
                    "sizes": [list(map(int, size.split("x"))) for size in os.environ.get(
                        "ZOO_SIZES", "48x3,96x3,96x6,144x6,144x9").split(",") if size.strip()],
                    "terrain_sites": list(range(600, 600 + int(os.environ.get("TERRAIN_SITES", "16")))),
                },
            }
            ev["zoo"] = zoo_job.run(a.out, request, budget_s, report_progress)
            ev["certificate"] = Z.certificate(ev["zoo"], ev["ships"], extra={"parent_run": a.parent_run})
            evaluation = {"status": "done", "budget_s": budget_s, "progress": last_progress}
        except TimeoutError as exc:
            evaluation = {"status": "timed_out", "budget_s": budget_s, "progress": last_progress}
            print(f"[patrol] {exc}", flush=True)
        except Exception as exc:
            evaluation = {"status": "failed"}
            print(f"[patrol] strategy comparison failed: {exc}", flush=True)
    ev["strategy_evaluation"] = evaluation
    if TWIN:   # the race on the real site: learned, the reference, and the old rule; 2 to 6 rovers; same seeds for all
        _hb("patrol-twin", "site twin comparison", force=True)
        t0t = time.time(); site_, _, kit_ = TWIN
        pol_l = act(net, greedy=best_mode == "greedy", seed=13)
        pols = {"learned": pol_l, "ubr_loop": E.shielded(E.policy_loop), "ground_station_rule": E.shielded(E.policy_target)}
        R_ = TW.race(pols, site_, a.kit, rovers=tuple(int(x) for x in os.environ.get("TWIN_ROVERS", "2,3,4,6").split(",")), seeds=int(os.environ.get("TWIN_SEEDS", "12")),
                     stream_path=os.path.join(a.out, "twin_events.jsonl"), stream_rovers=a.rovers)
        twin_ev = {"label": "SIM on a site twin", "site": {k: v for k, v in (getattr(site_, "plan_meta", {}) or {}).items() if k != "sources"},
                   "assumed": (getattr(site_, "plan_meta", {}) or {}).get("sources", {}), "race": R_, "verdict": TW.verdict(R_),
                   "events": {"schema": "fsp.patrol-events/0.1", "file": "twin_events.jsonl", "rovers": a.rovers,
                              "note": "moves, arrivals, cues and detections for the learned policy and the loop, same seeds. Replay reads this file."}}
        ev["twin"] = twin_ev
        print(f"[patrol] twin race in {(time.time() - t0t) / 60:.1f} min: " + json.dumps({p: {n: v["detect_rate"] for n, v in R_[p].items()} for p in R_}), flush=True)
    try:   # scenario suite (learned vs ground-station rule on the same seeds), rover scaling, sensor range curves
        pol = act(net, greedy=best_mode == "greedy", seed=13); L = SC.run_suite(pol, a.rovers, a.kit, episodes=a.suite_eps); B = SC.run_suite(RULE, a.rovers, a.kit, episodes=a.suite_eps)
        ev["scenarios"] = {"label": "SIM", "assumed_parameters": True, "families": {**SC.FAMILIES, **(SC.AUDIO_FAMILIES if a.listen else {})}, "episodes_per_family": a.suite_eps,
                           "seeds": f"{SC.EVAL_BASE}+1000*family+episode (layout v2, never trained on)",
                           "learned": L, "ground_station": B, "pass": {f: SC.scored_pass(f, L[f], B[f]) for f in L},
                           "verdict": {f: SC.verdict(f, L[f], B[f]) for f in L},
                           "curriculum": {"on": bool(cur), "replay_weight": cur.w if cur else None, "buffer_end": len(cur.buf) if cur else None}}
        ev["scaling"] = {"label": "SIM", "learned": SC.rover_scaling(pol, a.kit), "ground_station": SC.rover_scaling(RULE, a.kit),
                         "note": "held-out sites 100-105; energy per km2 of site per hour; coverage = share of fence not stale"}
        ev["range_curves"] = SC.sensor_range_curves(a.kit, json.load(open(a.detector_eval)) if a.detector_eval and os.path.exists(a.detector_eval) else None)
        print("[patrol] scenario suite: " + json.dumps({f: [L[f].get("value"), B[f].get("value"), ev["scenarios"]["pass"][f]] for f in L}), flush=True)
        _hb("patrol-suite", "scenario suite done", force=True)
    except Exception as e:
        print("[patrol] scenario suite skipped:", e)
    if a.listen:
        try:   # what listening unlocks: audio on vs off on the same seeds, learned policy and the rule
            import listening as LI
            ev["listening"] = LI.unlocks(act(net, greedy=best_mode == "greedy", seed=17), a.rovers, a.kit, episodes=a.listen_eps, rule=RULE,
                                         fleet_sites=range(100, 100 + int(os.environ.get("LISTEN_FLEET_SITES", "6"))))
            if audio_budget:
                ev["listening"]["raw_audio_cue_budget"] = audio_budget
            print("[patrol] listening (SIM, audio on vs off, same seeds): " + json.dumps({b["key"]: b["headline"] for b in ev["listening"]["benefits"]}), flush=True)
            _hb("patrol-listening", "listening ablation done", force=True)
        except Exception as e:
            print("[patrol] listening ablation skipped:", e)
        if a.audio_eval_hardneg:   # three-way audio comparison on identical scenarios, same learned policy
            try:
                import listening as LI
                models = ([("current", a.audio_eval)] if a.audio_eval else []) + [("hardneg", a.audio_eval_hardneg)]
                ev.setdefault("listening", {})
                ev["listening"]["audio_comparison"] = LI.compare_audio(act(net, greedy=best_mode == "greedy", seed=17), a.rovers, a.kit,
                                                                        episodes=a.listen_eps, models=models, budget=a.budget)
                print("[patrol] audio comparison (SIM, off vs " + " vs ".join(m[0] for m in models) + ", same seeds): "
                      + json.dumps(ev["listening"]["audio_comparison"]["overall"]), flush=True)
                _hb("patrol-listening", "audio comparison done", force=True)
            except Exception as e:
                print("[patrol] audio comparison skipped:", e)
    tel_path = os.path.join(a.out, "telemetry.jsonl")
    try:   # simulated per-sensor telemetry of the learned policy on held-out sites (SIM; versioned jsonl, hashed below)
        import telemetry as TM
        tsites = [int(x) for x in os.environ.get("TELEMETRY_SITES", "100,101,102,103").split(",") if x.strip()]
        tsha, per = TM.record(act(net, greedy=best_mode == "greedy", seed=19), tsites, a.rovers, a.kit, tel_path, PARAM_SOURCES, layout=HEAD_LAYOUT, strategy="learned")
        rsha, _ = TM.record(RULE, tsites, a.rovers, a.kit, os.path.join(a.out, "telemetry_rule.jsonl"), PARAM_SOURCES, layout=HEAD_LAYOUT, strategy="rule")
        offline = TM.score_stream(tel_path)
        ev["telemetry"] = {"schema": TM.SCHEMA, "file": "telemetry.jsonl", "sha256": tsha, "sites": tsites, "events": sum(len(v) for v in per.values()),
                           "streams": TM.STREAMS, "params": TM.param_sources(PARAM_SOURCES), "summary": TM.summarize(per, a.kit),
                           "rule_sha256": rsha, "offline": offline}
        print(f"[patrol] offline scorer agrees with the sim: {offline['agree']}; decision p (5/50/95%) {offline['decision_p']}", flush=True)
        print(f"[patrol] telemetry: {ev['telemetry']['events']} events on sites {tsites} -> {tel_path} (sha256 {tsha[:12]})", flush=True)
        _hb("patrol-telemetry", "telemetry recorded", force=True)
    except Exception as e:
        print("[patrol] telemetry skipped:", e)
    site_counts, parameter_counts = Counter(), Counter()
    for iteration in hist:
        site_counts.update(iteration.get("site_sources", {}))
        parameter_counts.update(iteration.get("parameter_sources", {}))
    twin_episodes = int(clone_sources.get("site_twin", 0)) + int(site_counts.get("site_twin", 0))
    if TWIN is not None and TWIN_P > 0 and twin_episodes <= 0:
        raise SystemExit("[patrol] the training twin was loaded and no episode used it")
    ev["data_card"] = {"label": "SIM",
                       "rules": {"two_sensor_confirm": E.two_sensor_on(), "camera_slew": E.slew_on()},
                       "twin_episodes": twin_episodes,
                       "evaluated_weights": {"path": "policy.pt", "sha256": evaluated_sha,
                                             "validation_iteration": best[1] if best else None, "mode": best_mode},
                       "training_episode_counts": {"clone_site_sources": dict(clone_sources),
                           "ppo_site_sources": dict(site_counts), "ppo_parameter_sources": dict(parameter_counts),
                           "ppo_iterations_without_counts": sum("site_sources" not in row for row in hist)},
                       "patrol_sites": {"train": f"see training_episode_counts; run seed {a.seed}", "eval": f"seeds {min(HEAD_SITES)}-{max(HEAD_SITES)}",
                                                        "telemetry": (ev.get("telemetry") or {}).get("sites")},
                       "generator": "synthetic procedural layouts and optional site twin; see measured episode counts", "kit": a.kit, "rovers": a.rovers,
                       "streams": (ev.get("telemetry") or {}).get("streams"), "param_sources": PARAM_SOURCES,
                       "telemetry": {k: (ev.get("telemetry") or {}).get(k) for k in ("schema", "sha256", "events")}}
    with open(os.path.join(a.out, "eval.json"), "w") as report:
        json.dump(ev, report, indent=1)
    print(json.dumps({k: v for k, v in ev.items() if k != "telemetry"}, indent=1))
    try:   # hash, chain and sign the policy, its score and its telemetry like the detector runs
        sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "gym")); import provenance
        ev["attestation"] = provenance.attest(a.out, "patrol", [os.path.join(a.out, f) for f in ("policy.pt", "decision.json", "eval.json", "history.json", "telemetry.jsonl", "telemetry_rule.jsonl") if os.path.exists(os.path.join(a.out, f))],
                                              [a.detector_eval] if a.detector_eval else [], label="SIM")
    except Exception as e:
        print("[patrol] provenance skipped:", e)
    _hb("patrol-post", "posting patrol results to the hub", force=True)
    if hub:
        try: post(hub, run, setup, model_id, ev)
        except Exception as e: print("[hub] posting failed:", e)


def post(hub, run, setup, model_id, ev):
    """Leaderboard fsp/patrol-sim: one scenario per setup; each cell is intruders found / arrived on the held-out sites."""
    hub.publish("suite", "fsp/patrol-sim", "Patrol on synthetic sites",
                {"scenarios": "one per rover count and sensor kit, e.g. fsp/patrol-r2-camera-radar-lidar", "source": "synthetic",
                 "assumed": ev["assumed"]}, summary="Intruders found out of those that arrived, 6 h on held-out synthetic sites. Assumed speeds, stuck risk and detection until field data replaces them.")
    hub.publish("scenario", f"fsp/{setup}", setup.replace("patrol-", "").replace("-", " · "), {"rovers": ev["rovers"], "sensors": ev.get("kit"), "source": "synthetic"},
                summary=f"{ev['rovers']} rovers with {', '.join(ev.get('kit') or [])}, IMU slip guard, 6 h shifts.")
    for mid, key, name in ((model_id, "learned", "Patrol policy (learned)"), ("fsp/patrol-ground-station", "ground_station_baseline", "Ground-station rule"), ("fsp/patrol-random", "random", "Random moves")):
        m = ev[key]
        hub.publish("model", mid, name, {"family": "policy", "source": "synthetic", "eval": {**m, "suite": "fsp/patrol-sim", "setup": setup}}, summary=name + " on synthetic sites.")
        hub.result("fsp/patrol-sim", f"fsp/{setup}", mid, int(m["intruders"]), int(round(m["detect_rate"] * m["intruders"])) if m["detect_rate"] is not None else 0,
                   run_id=getattr(run, "id", None), stale_share=m["stale_share"], key_watched_share=m["key_watched_share"], stuck_per_6h=m["stuck_per_6h"], stranded_per_6h=m["stranded_per_6h"])
    if run:
        L = ev["learned"]
        run.finish("done", {"detect_rate": L["detect_rate"], "detect_ci95": L.get("detect_ci95"), "baseline_detect_rate": ev["ground_station_baseline"]["detect_rate"],
                            "source": "synthetic", "label": "SIM", "assumed_parameters": True, "param_sources": ev.get("param_sources"), "patrol": {k: ev[k] for k in ("learned", "ground_station_baseline", "random")},
                            "attestation": ev.get("attestation"), "data_card": ev.get("data_card"),
                            "telemetry": {k: v for k, v in (ev.get("telemetry") or {}).items() if k not in ("file",)},
                            "scenarios": ev.get("scenarios"), "scaling": ev.get("scaling"), "range_curves": ev.get("range_curves"),
                            "listen": ev.get("listen"), "listening": ev.get("listening"),
                            "paired": ev.get("paired"), "zoo": ev.get("zoo"), "certificate": ev.get("certificate"),
                            "patrol_decision": ev["patrol_decision"], "strategy_evaluation": ev["strategy_evaluation"],
                            "twin": ev.get("twin"), "reference": ev.get("reference"), "teacher": ev.get("teacher"), "ships": ev.get("ships"), "ships_why": ev.get("ships_why")})


if __name__ == "__main__":
    main()
