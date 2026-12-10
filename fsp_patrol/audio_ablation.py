"""Three-way patrol audio comparison: audio OFF vs one listening arm per audio model, on identical scenarios, one policy.

The on/off ablation in listening.py could only run with whichever audio parameters were already loaded, so comparing
two audio models meant training the whole patrol twice (and the learned policy differed between runs). This runs the
comparison on its own, after training, against one fixed policy: the ground-station rule by default, or a trained
listening policy with --policy. Same seeds in every arm, so the only difference between arms is the ears.

    python3 fsp_patrol/audio_ablation.py --out runs/audio-ablation-01 \
        --audio-eval ~/fsp-audio/<current>/eval.json --audio-eval-hardneg ~/fsp-audio/current/eval.json
    python3 fsp_patrol/audio_ablation.py --out runs/audio-ablation-01 --policy patrol-listen/policy.pt \
        --audio-eval ~/fsp-audio/<current>/eval.json --audio-eval-hardneg ~/fsp-audio/current/eval.json \
        --episodes 8 --rovers 3

Writes audio_ablation.json: per listening family and arm the detection rate (with 95% interval), false alerts per
hour, stale share / coverage, confirmed share and false confirmations per fleet hour, plus a pooled overall per arm
and a verdict that reads the deltas. Every number SIM; the audio parameters each arm used are recorded under
"models", with their sources. No training, no robot contact, no audio: the sim only moves bearings and probabilities.
"""
import argparse
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import env as E
import listening as LI


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--out", required=True, help="output directory (audio_ablation.json is written there)")
    ap.add_argument("--policy", default=None, help="patrol policy.pt trained with listening (patrol-listen/policy.pt); default: the ground-station rule")
    ap.add_argument("--greedy", action="store_true", help="with --policy: take the top candidate instead of sampling")
    ap.add_argument("--seed", type=int, default=17, help="seed for the sampled policy (same in every arm)")
    ap.add_argument("--audio-eval", default=None, help="eval.json of the current audio model (first listening arm)")
    ap.add_argument("--audio-name", default="current")
    ap.add_argument("--audio-eval-hardneg", default=None, help="eval.json of the hard-negative audio model (second listening arm)")
    ap.add_argument("--hardneg-name", default="hardneg")
    ap.add_argument("--budget", default="1.0", help="false alarms per hour for the audio operating point (default 1.0)")
    ap.add_argument("--episodes", type=int, default=8, help="episodes per listening family per arm")
    ap.add_argument("--rovers", type=int, default=3)
    ap.add_argument("--kit", default="camera,radar,lidar,mics")
    ap.add_argument("--families", default=None, help="comma list of listening families (default: all six)")
    a = ap.parse_args()
    kit = [k for k in a.kit.split(",") if k]
    models = []
    if a.audio_eval:
        models.append((a.audio_name, a.audio_eval))
    if a.audio_eval_hardneg:
        models.append((a.hardneg_name, a.audio_eval_hardneg))
    if a.policy:   # torch only matters here; the rule path runs on numpy alone
        import torch
        import train as TR
        E.AUDIO_DEFAULT = {"listen": True}
        E.PRIOR = os.environ.get("RESIDUAL", "1") != "0"
        net = TR.Net()
        try:
            net.load_state_dict(torch.load(a.policy, map_location="cpu", weights_only=True))
        except Exception as e:
            raise SystemExit(f"[audio-ablation] cannot load {a.policy} as a listening policy ({e}); use a patrol-listen/policy.pt or drop --policy for the rule")
        net.eval()
        policy = TR.act(net, greedy=a.greedy, seed=a.seed)
        policy_desc = {"kind": "learned", "path": a.policy, "greedy": a.greedy, "seed": a.seed}
    else:
        policy = E.rule_actor
        policy_desc = {"kind": "rule", "name": "ground-station rule (rule_actor)"}
    families = [f for f in a.families.split(",") if f] if a.families else None
    res = LI.compare_audio(policy, a.rovers, kit, episodes=a.episodes, models=models, families=families, budget=a.budget)
    res["policy"] = policy_desc
    res["args"] = {"episodes": a.episodes, "rovers": a.rovers, "kit": kit, "budget": a.budget,
                   "audio_eval": a.audio_eval, "audio_eval_hardneg": a.audio_eval_hardneg}
    os.makedirs(a.out, exist_ok=True)
    with open(os.path.join(a.out, "audio_ablation.json"), "w") as f:
        json.dump(res, f, indent=1)
    print("[audio-ablation] arms: " + ", ".join(res["verdict"]["arms"]) + f"; {a.episodes} episodes per family, {a.rovers} rovers")
    for arm, o in res["overall"].items():
        print(f"[audio-ablation] overall {arm}: detect {o['detect_rate']} (CI {o['detect_ci95']}, n={o['intruders']}), "
              f"false alerts {o['false_alerts_per_h']}/h, stale share {o['stale_share']}, coverage {o['coverage']}")
    for line in res["verdict"]["reads"]:
        print("[audio-ablation] " + line)
    print(f"[audio-ablation] wrote {os.path.join(a.out, 'audio_ablation.json')}")


if __name__ == "__main__":
    main()
