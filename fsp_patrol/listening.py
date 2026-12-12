"""What listening unlocks: audio-on vs audio-off ablations on the same seeds (SIM; every audio parameter ASSUMED unless
train.py --audio-eval replaced p, fa_h and doa_sigma_deg with the audio model's SIM operating point).

Arm "on": kit with mics, Patrol(audio={"listen": True}): audio cues with a noisy bearing, camera slews, drives to a guessed
fence point, a parked rover keeps listening. Arm "off": the same kit without mics, Patrol(audio={"listen": False}): same
camera field of view, same parking power, same layouts, intruders and arrival times. Same policy in both arms.

Five benefits, each a scenario plus a metric:
  1 sentinel      parked rovers listening on a low battery: detections while parked, coverage by ear, W parked vs moving,
                  time from a parked rover's cue to a mobile rover's confirmation, stranded rovers
  2 behind_wall   audio-led detections of what the camera could not see (occluded, outside its field of view), time to cue
  3 far_hearing   hearing beyond camera range in fog: detection share, audio-led beyond camera range, range curves
  4 noisy_night   audio leads and vision confirms at night in rain, wind, animals and a generator; false investigations
  5 fleet         rover scaling with and without ears, and how many rovers reach the same detection share
Protection framing only: rovers watch fences and key spots and confirm alerts for a human operator.
"""
import contextlib
import copy
import json
import os

import numpy as np

import env as E
import scenarios as SC
from zoo import paired_diff

LIST_BASE = SC.EVAL_BASE + 7000   # held-out seeds, never trained on


def kits(kit):
    on = list(kit) if "mics" in kit else list(kit) + ["mics"]
    return on, [k for k in on if k != "mics"]


def _arm(policy, family, seeds, rovers, kit, listen):
    return [E.run(SC.build(family, sd, rovers, kit, audio={"listen": listen}), policy)[1] for sd in seeds]


def _enrich(score, S):
    """The extra numbers an ablation arm's family card shows (same for the on/off ablation and the audio comparison)."""
    score.pop("ttd_s", None)
    score["confirmed_share"] = round(float(np.mean([s["confirmed_rate"] for s in S if s["confirmed_rate"] is not None])), 3) if any(s["confirmed_rate"] is not None for s in S) else None
    hours = sum(s["hours"] for s in S)
    score["false_confirmed_per_fleet_h"] = round(sum(s["false_confirmed"] for s in S) / hours, 3) if hours else None
    score["_heard"] = [d for s in S for d in s.get("heard_by_distance", [])]; score["_seen"] = [d for s in S for d in s.get("seen_by_distance", [])]
    return score


def audio_params_from_eval(eval_path, budget="1.0"):
    """Read an fsp_audio eval.json's SIM operating point (intrusion cues at <= budget false alarms per hour) as the mic
    parameters the patrol sim owns: detection probability p, false alarms per hour fa_h, bearing error doa_sigma_deg.
    Pure: reads the file, returns values, changes nothing. Same rule as train.py mics_from_audio: when the model cannot
    stay under the requested budget, take the tightest budget it can meet, with its real false alarms. Raises SystemExit
    when the eval has no usable operating point. -> (params, sources, operating_point)."""
    ev = json.load(open(eval_path))
    requested = float(budget)
    ops = (ev.get("operating_points") or {}).get("intrusion_cues") or {}
    op = ops.get(str(budget)) or {}
    if op.get("recall") is None:   # the model cannot stay under this budget: take the tightest budget it can meet
        for b_ in sorted(float(k) for k in ops if k.replace(".", "", 1).isdigit()):
            if b_ > float(budget) and (ops.get(str(b_)) or {}).get("recall") is not None:
                budget, op = str(b_), ops[str(b_)]; break
    if op.get("recall") is None:
        raise SystemExit(f"[listening] {eval_path} has no intrusion-cue operating point at {budget} false alarms per hour")
    run = os.path.basename(os.path.dirname(os.path.abspath(eval_path)))
    tag = (f"SIM audio run {run}: intrusion-cue recall at <= {budget} false alarms per hour "
           f"(threshold {op.get('threshold')}, n={op.get('n')}), test set {str(ev.get('test_set_sha256', ''))[:12]}"
           + ("" if op.get("resolvable", True) else "; budget NOT resolvable on that run's validation background"))
    params = {"p": round(op["recall"], 4),
              "fa_h": float(op["test_false_alarms_per_h"]) if op.get("test_false_alarms_per_h") is not None else None,
              "doa_sigma_deg": None}
    med = (ev.get("doa") or {}).get("median_deg")
    if med:   # a Gaussian bearing error whose median absolute error is the model's SIM median
        params["doa_sigma_deg"] = round(float(med) / 0.6745, 2)
    sources = {"p": tag,
               "fa_h": f"SIM audio: false alarms per hour on background-only test audio at that threshold ({op.get('test_false_alarms_per_h')})" if params["fa_h"] is not None else "assumed",
               "doa_sigma_deg": f"SIM audio: median direction error {med} deg / 0.6745" if med else "assumed"}
    operating_point = {"budget_requested": requested, "budget_used": budget, "threshold": op.get("threshold"),
                       "recall": op.get("recall"), "test_false_alarms_per_h": op.get("test_false_alarms_per_h"),
                       "n": op.get("n"), "resolvable": op.get("resolvable", True)}
    return params, sources, operating_point


@contextlib.contextmanager
def audio_params(params, sources=None):
    """Temporarily replace the mic parameters the audio model owns (E.CFG["audio"] p/fa_h/doa_sigma_deg, the mics sensor's
    p/fa_h, E.SOURCES_AUDIO), restoring everything on exit, even on error. The range, loudness mix and noise tables stay
    assumed: no audio eval measures them. Every other parameter is untouched, so arms run on the same robot."""
    saved_audio = copy.deepcopy(E.CFG["audio"]); saved_mics = copy.deepcopy(E.CFG["sensors"]["mics"]); saved_sources = dict(E.SOURCES_AUDIO)
    try:
        E.CFG["audio"]["p"] = params["p"]
        if params.get("fa_h") is not None:
            E.CFG["audio"]["fa_h"] = params["fa_h"]
            E.CFG["sensors"]["mics"]["fa_h"] = params["fa_h"]
        if params.get("doa_sigma_deg") is not None:
            E.CFG["audio"]["doa_sigma_deg"] = params["doa_sigma_deg"]
        E.CFG["sensors"]["mics"]["p"] = (params["p"], params["p"])
        if sources:
            E.SOURCES_AUDIO.update(sources)
        yield
    finally:
        E.CFG["audio"].clear(); E.CFG["audio"].update(saved_audio)
        E.CFG["sensors"]["mics"].clear(); E.CFG["sensors"]["mics"].update(saved_mics)
        E.SOURCES_AUDIO.clear(); E.SOURCES_AUDIO.update(saved_sources)


def compare_audio(policy, rovers, kit, episodes=8, models=(), families=None, base=LIST_BASE, budget="1.0"):
    """Three-way audio comparison on identical scenarios: audio OFF (no ears) vs one listening arm per audio model, same
    policy, same seeds in every arm. models: [(name, eval_path), ...] — each eval.json supplies its SIM operating point
    (audio_params_from_eval). The off arm is the same no-ears arm as ablation(); each listening arm differs only in the
    mic parameters its eval measured. -> {"models", "families", "overall", "verdict"}; every number SIM."""
    on, off = kits(kit)
    loaded = {}
    for name, path in models:
        params, sources, op = audio_params_from_eval(path, budget)
        loaded[name] = {"eval": os.path.basename(os.path.dirname(os.path.abspath(path))), "operating_point": op,
                        "params": params, "sources": sources}
    rows, pooled = {}, {}
    for f in families or SC.AUDIO_NAMES:
        fi = SC.AUDIO_NAMES.index(f); seeds = [base + fi * 1000 + j for j in range(episodes)]
        arms = {"off": _arm(policy, f, seeds, rovers, off, False)}
        for name in loaded:
            with audio_params(loaded[name]["params"], loaded[name]["sources"]):
                arms[name] = _arm(policy, f, seeds, rovers, on, True)
        for arm, S in arms.items():
            pooled.setdefault(arm, []).extend(S)
        scores = {arm: _enrich(SC.family_score(f, S), S) for arm, S in arms.items()}
        row = {"off": scores["off"], "seeds": [seeds[0], seeds[-1]]}
        for name in loaded:
            row[name] = scores[name]
            d = (scores[name]["detect_rate"] - scores["off"]["detect_rate"]) if scores[name]["detect_rate"] is not None and scores["off"]["detect_rate"] is not None else None
            row[f"delta_{name}_vs_off"] = round(d, 3) if d is not None else None
            row[f"paired_{name}_vs_off"] = paired_diff(arms[name], arms["off"])
        rows[f] = row
    for scores in rows.values():   # raw distance lists only feed the histogram in unlocks(); drop them here too
        for arm in scores:
            if isinstance(scores[arm], dict):
                scores[arm].pop("_heard", None); scores[arm].pop("_seen", None)
    overall = {}
    for arm, S in pooled.items():
        k = sum(s["detected"] for s in S); n = sum(s["intruders"] for s in S)
        overall[arm] = {"episodes": len(S), "intruders": n, "detect_rate": round(k / n, 3) if n else None,
                        "detect_ci95": SC.wilson(k, n), "false_alerts_per_h": round(float(np.mean([s["false_alerts_per_h"] for s in S])), 3),
                        "stale_share": round(float(np.mean([s["stale_share"] for s in S])), 3),
                        "coverage": round(1 - float(np.mean([s["stale_share"] for s in S])), 3)}
    names = list(loaded)
    verdict = {"arms": ["off"] + names, "reads": []}
    for name in names:
        verdict["reads"].append(f"{name} vs off: detect {overall[name]['detect_rate']} vs {overall['off']['detect_rate']} "
                                 f"(delta {round(overall[name]['detect_rate'] - overall['off']['detect_rate'], 3) if overall[name]['detect_rate'] is not None and overall['off']['detect_rate'] is not None else None}), "
                                 f"false alerts {overall[name]['false_alerts_per_h']}/h vs {overall['off']['false_alerts_per_h']}/h, "
                                 f"stale share {overall[name]['stale_share']} vs {overall['off']['stale_share']}")
    for i, name in enumerate(names[1:], 1):
        ref = names[0]
        verdict["reads"].append(f"{name} vs {ref}: detect {overall[name]['detect_rate']} vs {overall[ref]['detect_rate']} "
                                 f"(delta {round(overall[name]['detect_rate'] - overall[ref]['detect_rate'], 3) if overall[name]['detect_rate'] is not None and overall[ref]['detect_rate'] is not None else None}), "
                                 f"false alerts {overall[name]['false_alerts_per_h']}/h vs {overall[ref]['false_alerts_per_h']}/h, "
                                 f"stale share {overall[name]['stale_share']} vs {overall[ref]['stale_share']}")
    return {"label": "SIM", "assumed_parameters": True, "episodes_per_family": episodes, "rovers": rovers,
            "families": list(families or SC.AUDIO_NAMES), "models": loaded, "rows": rows, "overall": overall, "verdict": verdict}


def ablation(policy, rovers, kit, episodes=8, families=None, base=LIST_BASE):
    """-> {family: {"on": score, "off": score, "delta_detect": on - off}} on the same seeds."""
    on, off = kits(kit); out = {}
    for f in families or SC.AUDIO_NAMES:
        fi = SC.AUDIO_NAMES.index(f); seeds = [base + fi * 1000 + j for j in range(episodes)]
        SA = _arm(policy, f, seeds, rovers, on, True); SB = _arm(policy, f, seeds, rovers, off, False)
        A = _enrich(SC.family_score(f, SA), SA); B = _enrich(SC.family_score(f, SB), SB)
        d = (A["detect_rate"] - B["detect_rate"]) if A["detect_rate"] is not None and B["detect_rate"] is not None else None
        out[f] = {"on": A, "off": B, "delta_detect": round(d, 3) if d is not None else None,
                  "paired_detect": paired_diff(SA, SB), "seeds": [seeds[0], seeds[-1]]}
    return out


def range_curves(step=5, max_m=100):
    """Per-look detection probability vs distance from the sim's own models (ASSUMED parameters): camera (day, night,
    fog; inside its field of view and line of sight), hearing (loud, normal, quiet; clear, rain, wind) and fused."""
    c = E.CFG; A = c["audio"]; cam = c["sensors"]["camera"]; d = list(range(0, max_m + 1, step))
    def hear(loud, f=1.0):
        R = A["range_m"][loud] * f; return [round(A["p"] * (1 - 0.5 * (x / R) ** 2), 3) if x <= R else 0.0 for x in d]
    def see(p):
        return [round(p, 3) if x <= cam["range"] else 0.0 for x in d]
    lights = cam.get("p_light") or {}
    cv = {"day": see(lights.get("day", cam["p"][0])), "dusk": see(lights.get("dusk", cam["p"][1])),
          "night": see(lights.get("night", cam["p"][1])), "fog_day": see(cam["p"][0] * A["fog"]["camera"])}
    hv = {f"{l}_{w}": hear(l, A["noise_range"].get(w, 1.0)) for l in ("loud", "normal", "quiet") for w in ("clear", "rain", "wind")}
    fused = {k: [round(1 - (1 - a) * (1 - b), 3) for a, b in zip(cv[k], hv["normal_clear"])] for k in cv}
    return {"label": "ASSUMED", "distance_m": d, "camera": cv, "hearing": hv, "fused_normal_voice": fused,
            "note": "the sim's per-look models, not measurements; hearing p from the audio model's SIM operating point when given"}


def hits_by_distance(results, bins=(0, 10, 20, 30, 45, 60, 80, 120)):
    """Where hits happened in the ablation episodes (SIM): ears vs camera, counts per distance band."""
    def h(xs):
        c, _ = np.histogram(xs, bins=bins); return [int(v) for v in c]
    heard, seen_on, seen_off = [], [], []
    for r in results.values():
        heard += r["on"].get("_heard", []); seen_on += r["on"].get("_seen", []); seen_off += r["off"].get("_seen", [])
    return {"label": "SIM", "bands_m": [f"{a}-{b}" for a, b in zip(bins[:-1], bins[1:])], "heard": h(heard), "camera_with_ears": h(seen_on), "camera_without_ears": h(seen_off)}


def fleet(policy, kit, counts=(1, 2, 3, 4), sites=range(100, 106), rovers_ref=3):
    on, off = kits(kit)
    A = SC.rover_scaling(policy, on, counts=counts, sites=sites, audio={"listen": True})
    B = SC.rover_scaling(policy, off, counts=counts, sites=sites, audio={"listen": False})
    ref = next((x["detect_rate"] for x in B if x["rovers"] == rovers_ref), None)
    need = next((x["rovers"] for x in A if ref is not None and x["detect_rate"] is not None and x["detect_rate"] >= ref), None)
    return {"label": "SIM", "on": A, "off": B, "reference": f"detection share of {rovers_ref} rovers without ears", "reference_value": ref,
            "rovers_with_ears_to_match": need, "sites": f"{sites.start}-{sites.stop - 1} (held out)"}


def unlocks(policy, rovers, kit, episodes=8, rule=None, fleet_sites=range(100, 106)):
    """The 'what listening unlocks' block: ablations for both the learned policy and (optionally) the rule, the five
    benefit cards, range curves and the fleet effect. Every number SIM; parameters ASSUMED unless tagged."""
    def run(pol):
        res = {}
        for f, r in ablation(pol, rovers, kit, episodes).items():
            res[f] = r
        return res
    L = run(policy); out = {"label": "SIM", "assumed_parameters": True, "params": {k: E.CFG["audio"][k] for k in ("p", "fa_h", "doa_sigma_deg", "range_m", "cam_fov_deg", "sentinel_w", "occluded_factor")},
                            "param_sources": dict(E.SOURCES_AUDIO), "episodes_per_family": episodes, "rovers": rovers, "families": SC.AUDIO_FAMILIES,
                            "learned": L}
    if rule:
        out["rule"] = run(rule)
    a = lambda f, arm: L[f][arm].get("audio") or {}
    out["benefits"] = [
        {"key": "sentinel", "title": "Still sentinel on a low battery", "family": "sentinel",
         "headline": {"detect_on": L["sentinel"]["on"]["detect_rate"], "detect_off": L["sentinel"]["off"]["detect_rate"],
                      "parked_detections": a("sentinel", "on").get("parked_detections"), "ear_coverage": a("sentinel", "on").get("ear_coverage"),
                      "parked_w": a("sentinel", "on").get("parked_w"), "moving_w": a("sentinel", "on").get("moving_w"),
                      "parked_share": a("sentinel", "on").get("parked_share"), "parked_handoff_median_s": a("sentinel", "on").get("parked_handoff_median_s"),
                      "stranded_on": L["sentinel"]["on"]["stranded"], "stranded_off": L["sentinel"]["off"]["stranded"]}},
        {"key": "behind_wall", "title": "Behind walls and outside the camera's view", "family": "behind_wall",
         "headline": {"detect_on": L["behind_wall"]["on"]["detect_rate"], "detect_off": L["behind_wall"]["off"]["detect_rate"],
                      "audio_led": a("behind_wall", "on").get("audio_led"), "audio_led_occluded": a("behind_wall", "on").get("audio_led_occluded"),
                      "audio_led_out_of_fov": a("behind_wall", "on").get("audio_led_out_of_fov"), "time_to_cue_median_s": a("behind_wall", "on").get("time_to_cue_median_s")}},
        {"key": "far_hearing", "title": "Hearing beyond camera range", "family": "far_hearing",
         "headline": {"detect_on": L["far_hearing"]["on"]["detect_rate"], "detect_off": L["far_hearing"]["off"]["detect_rate"],
                      "audio_led_beyond_camera": a("far_hearing", "on").get("audio_led_beyond_camera"), "time_to_cue_median_s": a("far_hearing", "on").get("time_to_cue_median_s")}},
        {"key": "noisy_night", "title": "Night and bad weather: audio leads, vision confirms", "family": "noisy_night",
         "headline": {"detect_on": L["noisy_night"]["on"]["detect_rate"], "detect_off": L["noisy_night"]["off"]["detect_rate"],
                      "audio_led_night": a("noisy_night", "on").get("audio_led_night"), "slew_confirms": a("noisy_night", "on").get("slew_confirms"),
                      "false_investigations_per_h": a("noisy_night", "on").get("false_investigations_per_h")}},
    ]
    out["range_curves"] = range_curves(); out["hits_by_distance"] = hits_by_distance(L)
    for res in [L] + ([out["rule"]] if rule else []):   # raw distance lists only feed the histogram
        for r in res.values():
            for arm in ("on", "off"):
                r[arm].pop("_heard", None); r[arm].pop("_seen", None)
    out["fleet"] = fleet(policy, kit, sites=fleet_sites, rovers_ref=rovers)
    out["benefits"].append({"key": "fleet", "title": "Fewer rovers for the same detection share", "family": None,
                            "headline": {"reference_value": out["fleet"]["reference_value"], "rovers_with_ears_to_match": out["fleet"]["rovers_with_ears_to_match"], "rovers_without": rovers}})
    return out
