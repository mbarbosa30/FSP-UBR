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


def ablation(policy, rovers, kit, episodes=8, families=None, base=LIST_BASE):
    """-> {family: {"on": score, "off": score, "delta_detect": on - off}} on the same seeds."""
    on, off = kits(kit); out = {}
    for f in families or SC.AUDIO_NAMES:
        fi = SC.AUDIO_NAMES.index(f); seeds = [base + fi * 1000 + j for j in range(episodes)]
        SA = _arm(policy, f, seeds, rovers, on, True); SB = _arm(policy, f, seeds, rovers, off, False)
        A = SC.family_score(f, SA); B = SC.family_score(f, SB)
        for x, S in ((A, SA), (B, SB)):
            x.pop("ttd_s", None)
            x["confirmed_share"] = round(float(np.mean([s["confirmed_rate"] for s in S if s["confirmed_rate"] is not None])), 3) if any(s["confirmed_rate"] is not None for s in S) else None
            hours = sum(s["hours"] for s in S)
            x["false_confirmed_per_fleet_h"] = round(sum(s["false_confirmed"] for s in S) / hours, 3) if hours else None
            x["_heard"] = [d for s in S for d in s.get("heard_by_distance", [])]; x["_seen"] = [d for s in S for d in s.get("seen_by_distance", [])]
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
    cv = {"day": see(cam["p"][0]), "night": see(cam["p"][1]), "fog_day": see(cam["p"][0] * A["fog"]["camera"])}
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
