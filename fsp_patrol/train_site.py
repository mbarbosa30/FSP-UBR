"""Train the site response head. Movement stays the loop.

The head picks listen, slew, radar, dispatch, or alert. The return is eyes within
30 seconds of the first sound. LTE, the long radios, and radios-down are in the
same mix. An empty night scores 1 only when the team is not paged. The held-out
site is not a training site and is not in the validation seeds. SIM.
"""
import argparse
import json
import os
import sys
import time

import torch
from torch.distributions import Categorical

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import env as E
import patrol_gates as PG
import scenarios as SC

try:
    sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "runner"))
    import hj
except Exception:
    hj = None

ACTIONS = ("listen", "slew", "radar", "dispatch", "alert", "escalate")
FAMILIES = ("drone_watch", "fence_walker", "comms_stress", "subghz", "two_at_once")
FEAT = 14
# Selection and the final test are different seeds. Neither is the 300-399 hand-rule table.
VAL_SEEDS = range(400, 500)
TEST_SEEDS = range(600, 700)


class Head(torch.nn.Module):
    def __init__(self):
        super().__init__()
        self.body = torch.nn.Sequential(torch.nn.Linear(FEAT, 64), torch.nn.Tanh())
        self.actor = torch.nn.Linear(64, len(ACTIONS))
        self.critic = torch.nn.Linear(64, 1)

    def forward(self, x):
        hidden = self.body(x)
        return self.actor(hidden), self.critic(hidden).squeeze(-1)


def mask_of(feat, device):
    has_fix, free_cam, bat, radar, can_move = feat[2] > 0.5, feat[5] > 0.5, feat[4] > 0.2, feat[8] > 0.5, feat[9] > 0.5
    ok = [True, bool(has_fix and free_cam), bool(radar), bool(can_move and bat), True, True]
    return torch.tensor(ok, dtype=torch.bool, device=device)


def episode(head, device, seed, family, train, hand=False):
    env = SC.build(family, seed, 3, ["camera", "radar", "lidar", "mics"], audio={"listen": True}, parked=True)
    logps, ents, values, chosen = [], [], [], []

    def policy(feat):
        if len(feat) != FEAT:
            raise RuntimeError("response vector is %d numbers, the head expects %d" % (len(feat), FEAT))
        x = torch.tensor(feat, dtype=torch.float32, device=device)
        logits, value = head(x)
        logits = logits.masked_fill(~mask_of(feat, device), -1e9)
        dist = Categorical(logits=logits)
        if train:
            act = dist.sample()
            logps.append(dist.log_prob(act))
            ents.append(dist.entropy())
            values.append(value)
            chosen.append(ACTIONS[int(act)])
        else:
            act = torch.argmax(logits)
        return ACTIONS[int(act)]

    if not hand:
        env.response_policy = policy
    summary = E.run(env, E.shielded(E.policy_loop))[1]
    eyes = summary.get("scored_eyes_s") or []
    alerts = (summary.get("team_alerts") or 0) + (summary.get("alerts_busy") or 0)
    # One true page is allowed on a night with a target. A second page, or any page on an empty night, fails it.
    budget = 1 if eyes else 0
    raw = PG.eyes_within_share(eyes, 30) if eyes else None
    hit = (raw if raw is not None else 1.0) if alerts <= budget else 0.0
    lats = [t for t in eyes if t is not None and t <= 30]
    saved = None if not lats else (30.0 - min(lats)) / 30.0
    shaped = []
    for act in chosen:
        if act in ("slew", "radar", "dispatch"):
            shaped.append(0.0 if saved is None else saved)
        elif act in ("alert", "escalate"):
            shaped.append(-1.0 if alerts > budget else (0.0 if saved is None else 0.25))
        else:
            shaped.append(0.0)
    decisions = summary.get("decisions") or 0
    agree = (summary.get("agree_hand") or 0) / decisions if decisions else None
    return hit, logps, ents, values, shaped, alerts, raw, agree


def _mean(rows):
    return sum(rows) / len(rows) if rows else None


def split_score(head, device, seeds, hand=False):
    """Raw eyes-within-30s, the budgeted score, quiet nights, and agreement with the hand rule."""
    raw, budgeted, quiet, agree = {name: [] for name in FAMILIES}, [], [], []
    with torch.no_grad():
        for seed in seeds:
            for family in FAMILIES:
                hit, _lp, _ent, _val, _sh, _al, eyes, ag = episode(head, device, seed, family, False, hand=hand)
                raw[family].append(eyes)
                budgeted.append(hit)
                if ag is not None:
                    agree.append(ag)
            hit, _lp, _ent, _val, _sh, _al, _eyes, ag = episode(head, device, seed, "noise_only", False, hand=hand)
            quiet.append(hit)
            if ag is not None:
                agree.append(ag)
    return {name: _mean(rows) for name, rows in raw.items()}, _mean(budgeted), _mean(quiet), _mean(agree)


def run_seed(head, opt, device, train_seed, iters, eps, out, run):
    os.makedirs(out, exist_ok=True)
    best, baseline, hist, last_val = None, 0.0, [], {}
    for it in range(iters):
        t_roll = time.time()
        losses, returns = [], []
        for ep in range(eps):
            n = it * eps + ep
            family = "noise_only" if n % 8 == 0 else FAMILIES[n % len(FAMILIES)]
            seed = 8000 + train_seed * 100000 + it * 100 + ep
            hit, logps, ents, values, shaped, _alerts, _raw, _agree = episode(head, device, seed, family, True)
            returns.append(hit)
            if logps and values and len(values) == len(shaped):
                target = torch.tensor(shaped, dtype=torch.float32, device=device)
                adv = target - torch.stack(values).detach()
                losses.append(-(torch.stack(logps) * adv).mean() + 0.5 * (torch.stack(values) - target).pow(2).mean() - 0.01 * torch.stack(ents).mean())
        roll_s = time.time() - t_roll
        t_up = time.time()
        opt.zero_grad()
        if losses:
            loss = torch.stack(losses).mean()
            loss.backward()
            opt.step()
            loss_v = float(loss.detach())
        else:
            loss_v = 0.0
        update_s = time.time() - t_up
        baseline = 0.9 * baseline + 0.1 * (sum(returns) / max(1, len(returns)))
        row = {"iter": it, "return": round(sum(returns) / max(1, len(returns)), 3), "loss": round(loss_v, 4),
               "roll_s": round(roll_s, 2), "update_s": round(update_s, 2)}
        if it % 40 == 0 or it == iters - 1:
            means, budgeted, noise, agree = split_score(head, device, VAL_SEEDS)
            row["val_eyes30"] = round(sum(means.values()) / len(means), 3)
            row["val_budgeted"] = round(budgeted, 3)
            row["val_by_radio"] = {k: round(v, 3) for k, v in means.items()}
            row["val_quiet"] = round(noise, 3)
            row["val_agree"] = None if agree is None else round(agree, 3)
            # Eyes within 30s only count inside the false-alert budget. Quiet is reported, not averaged in.
            if noise >= 0.9 and (best is None or budgeted >= best[0]):
                best = (budgeted, row["val_eyes30"], row["val_quiet"], row["val_agree"])
                torch.save({"state": head.state_dict(), "val_eyes30": row["val_eyes30"], "val_budgeted": row["val_budgeted"],
                            "val_quiet": row["val_quiet"], "iter": it, "feat": FEAT}, os.path.join(out, "policy.pt"))
        hist.append(row)
        extra = ""
        if "val_eyes30" in row:
            radios = row["val_by_radio"]
            extra = " eyes30 %.3f budgeted %.3f lte %.3f fence %.3f down %.3f sub %.3f two %.3f quiet %.3f agree %s" % (
                row["val_eyes30"], row["val_budgeted"], radios["drone_watch"], radios["fence_walker"],
                radios["comms_stress"], radios["subghz"], radios["two_at_once"], row["val_quiet"], row["val_agree"])
        print("[site] seed %d iter %d return %.3f%s roll_s %.2f update_s %.2f" % (
            train_seed, it, row["return"], extra, roll_s, update_s), flush=True)
        if run is not None and (it % 10 == 0 or it == iters - 1):
            try:
                step = train_seed * iters + it
                if "val_eyes30" in row:
                    radios = row["val_by_radio"]
                    last_val = {"val_eyes30": row["val_eyes30"], "val_budgeted": row["val_budgeted"],
                                "val_quiet": row["val_quiet"], "val_lte": radios["drone_watch"],
                                "val_down": radios["comms_stress"], "val_subghz": radios["subghz"],
                                "val_two": radios["two_at_once"]}
                    if row["val_agree"] is not None:
                        last_val["val_agree"] = row["val_agree"]
                metrics = {"return": row["return"]}
                metrics.update(last_val)
                run.log(step, metrics)
                run.heartbeat(stage="site", iter=step, iters_total=3 * iters, metrics=metrics,
                              log_tail="seed %d iter %d%s" % (train_seed, it, extra))
            except Exception as exc:
                print("[site] hub beat dropped: %s" % exc, flush=True)
    with open(os.path.join(out, "train.json"), "w") as f:
        ckpt = os.path.join(out, "policy.pt")
        if os.path.isfile(ckpt):
            head.load_state_dict(torch.load(ckpt, map_location=device)["state"])
        test_head = split_score(head, device, TEST_SEEDS)
        test_hand = split_score(head, device, TEST_SEEDS, hand=True)
        test = {"head_eyes30": {k: round(v, 3) for k, v in test_head[0].items()},
                "hand_eyes30": {k: round(v, 3) for k, v in test_hand[0].items()},
                "head_budgeted": round(test_head[1], 3), "hand_budgeted": round(test_hand[1], 3),
                "head_quiet": round(test_head[2], 3), "hand_quiet": round(test_hand[2], 3),
                "agree": None if test_head[3] is None else round(test_head[3], 3),
                "seeds": "600-699", "n": 100, "label": "SIM"}
        print("[site] test seed %d head %s hand %s quiet %.3f agree %s" % (
            train_seed, test["head_eyes30"], test["hand_eyes30"], test["head_quiet"], test["agree"]), flush=True)
        json.dump({"label": "SIM", "best_val_eyes30": None if best is None else best[1],
                   "best_val_quiet": None if best is None else best[2], "best_val_agree": None if best is None else best[3],
                   "test": test, "hist": hist, "device": str(device),
                   "families": list(FAMILIES) + ["noise_only"],
                   "note": "Selection seeds 400-499. Final test seeds 600-699, not used to pick the checkpoint. Training seeds from 8000. Held-out site not used. Movement is the loop. A night fails when team alerts exceed one on a target night or any on an empty night."}, f, indent=2)
    return test


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True)
    ap.add_argument("--iters", type=int, default=120)
    ap.add_argument("--eps", type=int, default=16)
    ap.add_argument("--seeds", default="0,1,2")
    a = ap.parse_args()
    os.environ["FSP_SITEBRAIN"] = "1"
    os.environ["RESIDUAL"] = "0"
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    print("[site] device", device, "iters", a.iters, "eps", a.eps, "seeds", a.seeds, flush=True)
    print("[site] families", ",".join(FAMILIES), "+ noise_only. score is eyes within 30s. movement is the loop.", flush=True)
    run = None
    if hj and os.environ.get("HJ_URL") and os.environ.get("HJ_RUNNER_TOKEN"):
        try:
            hub = hj.Hub()
            # An unknown model id makes the hub store the run as private, so the card is published first.
            hub.publish("model", "hj/fsp-site-response", "Site response head",
                        {"label": "SIM", "source": "sim", "recipe": "site-response",
                         "actions": list(ACTIONS), "score": "eyes within 30 seconds", "movement": "loop"},
                        summary="Picks listen, slew, radar, dispatch, or alert. Movement stays the loop.",
                        visibility="public")
            run = hub.start_run("Site response: eyes within 30s, radios in the mix", kind="train", visibility="public",
                                model_id="hj/fsp-site-response", source="sim",
                                config={"label": "SIM", "recipe": "site-response", "families": list(FAMILIES) + ["noise_only"],
                                        "iters": a.iters, "eps": a.eps, "seeds": a.seeds, "movement": "loop",
                                        "score": "eyes_within_30s", "held_out_site": False})
            print("[site] hub", run.id, flush=True)
        except Exception as exc:
            print("[site] hub start failed: %s" % exc, flush=True)
            run = None
    bests = []
    try:
        for train_seed in [int(s) for s in a.seeds.split(",") if s != ""]:
            torch.manual_seed(train_seed)
            head = Head().to(device)
            opt = torch.optim.Adam(head.parameters(), lr=3e-4)
            bests.append(run_seed(head, opt, device, train_seed, a.iters, a.eps, os.path.join(a.out, "seed-%d" % train_seed), run))
        if run is not None:
            run.finish("done", {"label": "SIM", "val_eyes30": bests, "movement": "loop"})
    except Exception:
        if run is not None:
            try:
                run.finish("failed", {"label": "SIM"})
            except Exception:
                pass
        raise


if __name__ == "__main__":
    main()
