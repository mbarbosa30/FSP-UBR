"""Train the patrol decision policy: behaviour cloning from the ground-station baseline, then PPO.

    python3 fsp_patrol/train.py --out runs/patrol-01 [--iters 150] [--rovers 2] [--mics]

The policy scores each candidate move (neighbours + stay) from its features, so one network works on any site and
any number of rovers. Training sites are seeds 1000+, evaluation sites are seeds 100-119 and never trained on.
Writes policy.pt, history.json and eval.json (learned policy against the random and ground-station baselines, same
sites and seeds, with 95% intervals on detection rate).
"""
import argparse, json, math, os, sys, time

import numpy as np
import torch
import torch.nn as nn

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import env as E

try:   # optional: report to the hub when HJ_URL and HJ_RUNNER_TOKEN are set (same as the detector runs)
    sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "runner")); import hj
except Exception:
    hj = None


class Net(nn.Module):
    def __init__(self, nf=E.Patrol.NF, h=64):
        super().__init__()
        self.pi = nn.Sequential(nn.Linear(nf, h), nn.Tanh(), nn.Linear(h, h), nn.Tanh(), nn.Linear(h, 1))
        self.v = nn.Sequential(nn.Linear(2 * nf, h), nn.Tanh(), nn.Linear(h, h), nn.Tanh(), nn.Linear(h, 1))

    def logits(self, F):
        return self.pi(F).squeeze(-1)

    def value(self, F):
        return self.v(torch.cat([F.mean(0), F.max(0).values])).squeeze(-1)


def act(net, greedy=False):
    def pol(F, env, i):
        with torch.no_grad():
            lg = net.logits(torch.as_tensor(F))
        return int(lg.argmax()) if greedy else int(torch.distributions.Categorical(logits=lg).sample())
    return pol


KIT = None   # set from --sensors


def episode(net, seed, rovers, mics, policy=None):
    env = E.Patrol(E.Site(1000 + seed % 400), rovers, seed=seed, mics=mics, sensors=KIT); tr = []
    tot, summ = E.run(env, policy or act(net), trace=tr)
    return tr, summ


def wilson(k, n):
    if not n:
        return None
    z = 1.96; p = k / n; d = 1 + z * z / n; c = p + z * z / (2 * n); w = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n))
    return [round((c - w) / d, 3), round((c + w) / d, 3)]


def evaluate(policy_fn, rovers, mics, sites=range(100, 120)):
    S = []
    for sd in sites:
        env = E.Patrol(E.Site(sd), rovers, seed=sd, mics=mics, sensors=KIT); S.append(E.run(env, policy_fn)[1])
    k = sum(s["detected"] for s in S); n = sum(s["intruders"] for s in S)
    m = lambda key: round(float(np.mean([s[key] for s in S if s[key] is not None])), 3)
    return {"detect_rate": round(k / n, 3) if n else None, "detect_ci95": wilson(k, n), "intruders": n, "ttd_median_s": m("ttd_median_s"),
            "stale_share": m("stale_share"), "key_watched_share": m("key_watched_share"), "stuck_per_6h": m("stuck"), "stranded_per_6h": m("stranded"), "km_per_6h": m("km")}


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--out", default="runs/patrol"); ap.add_argument("--iters", type=int, default=150); ap.add_argument("--eps", type=int, default=6)
    ap.add_argument("--rovers", type=int, default=2); ap.add_argument("--mics", action="store_true"); ap.add_argument("--bc-eps", type=int, default=40)
    ap.add_argument("--seed", type=int, default=0)
    ap.add_argument("--sensors", default=None, help="sensor kit, e.g. camera,radar,lidar,mics (default camera,radar,lidar plus mics with --mics)")
    a = ap.parse_args()
    global KIT
    if a.sensors:
        KIT = a.sensors.split(","); a.mics = "mics" in KIT
    a.kit = KIT or (["camera", "radar", "lidar"] + (["mics"] if a.mics else [])); os.makedirs(a.out, exist_ok=True); torch.manual_seed(a.seed)
    net = Net(); opt = torch.optim.Adam(net.parameters(), lr=3e-4); hist = []; t0 = time.time()
    setup = f"patrol-r{a.rovers}-{'-'.join(a.kit)}"; model_id = f"hj/patrol-policy-{setup[7:]}"
    hub = hj.Hub() if hj and os.environ.get("HJ_URL") and os.environ.get("HJ_RUNNER_TOKEN") else None
    run = None
    if hub:
        try:
            rid = hub.start_run(f"patrol policy {setup}", kind="train", visibility="public", model_id=model_id, suite_id="fsp/patrol-sim",
                                config={"recipe": "policy", "rovers": a.rovers, "mics": a.mics, "iters": a.iters, "eps": a.eps, "source": "synthetic"})
            run = hj.Run(hub, rid) if not hasattr(rid, "log") else rid
        except Exception as e:
            print("[hub] not reporting:", e); hub = None
    # 1. behaviour cloning from the ground-station baseline
    data = []
    for k in range(a.bc_eps):
        tr, _ = episode(None, a.seed * 100000 + k, a.rovers, a.mics, policy=E.policy_target); data += [(F, act_) for F, act_, _, _ in tr]
    for ep in range(4):
        np.random.shuffle(data); L = 0
        for F, y in data:
            lg = net.logits(torch.as_tensor(F)); loss = nn.functional.cross_entropy(lg[None], torch.tensor([y]))
            opt.zero_grad(); loss.backward(); opt.step(); L += float(loss)
        print(f"[bc] epoch {ep} loss {L / len(data):.3f}", flush=True)
    # 2. PPO
    gamma, lam, clip = 0.995, 0.95, 0.2
    for it in range(a.iters):
        batch = []; S = []
        for k in range(a.eps):
            tr, summ = episode(net, a.seed * 100000 + 10000 + it * a.eps + k, a.rovers, a.mics); S.append(summ)
            Fs = [torch.as_tensor(F) for F, _, _, _ in tr]
            with torch.no_grad():
                V = torch.stack([net.value(F) for F in Fs]); LP = torch.stack([torch.log_softmax(net.logits(F), -1)[a_] for F, (_, a_, _, _) in zip(Fs, tr)])
            R = torch.tensor([r for _, _, _, r in tr], dtype=torch.float32); adv = torch.zeros_like(R); g = 0.0
            for t in reversed(range(len(R))):
                nv = V[t + 1] if t + 1 < len(R) else 0.0; delta = R[t] + gamma * nv - V[t]; g = delta + gamma * lam * g; adv[t] = g
            batch += [(F, tr[t][1], LP[t], adv[t], adv[t] + V[t]) for t, F in enumerate(Fs)]
        A = torch.stack([b[3] for b in batch]); A = (A - A.mean()) / (A.std() + 1e-8)
        for ep in range(3):
            idx = np.random.permutation(len(batch))
            for s0 in range(0, len(idx), 256):
                pl = vl = ent = 0.0
                for j in idx[s0:s0 + 256]:
                    F, y, lp0, _, ret = batch[j]; lg = net.logits(F); lp = torch.log_softmax(lg, -1)
                    ratio = torch.exp(lp[y] - lp0); aj = A[j]
                    pl = pl - torch.min(ratio * aj, torch.clamp(ratio, 1 - clip, 1 + clip) * aj)
                    vl = vl + (net.value(F) - ret) ** 2; ent = ent - (lp.exp() * lp).sum()
                n = len(idx[s0:s0 + 256]); loss = (pl + 0.5 * vl - 0.01 * ent) / n
                opt.zero_grad(); loss.backward(); nn.utils.clip_grad_norm_(net.parameters(), 0.5); opt.step()
        dr = [s["detect_rate"] for s in S if s["detect_rate"] is not None]
        h = {"iter": it, "detect_rate": round(float(np.mean(dr)), 3) if dr else None, "stale_share": round(float(np.mean([s["stale_share"] for s in S])), 3),
             "stuck": round(float(np.mean([s["stuck"] for s in S])), 2), "stranded": round(float(np.mean([s["stranded"] for s in S])), 2), "min": round((time.time() - t0) / 60, 1)}
        hist.append(h); print(json.dumps(h), flush=True)
        if run:
            try: run.log(it, {k: v for k, v in h.items() if k not in ("iter", "min") and v is not None})
            except Exception: pass
        if (it + 1) % 25 == 0:
            torch.save(net.state_dict(), os.path.join(a.out, "policy.pt")); json.dump(hist, open(os.path.join(a.out, "history.json"), "w"))
    torch.save(net.state_dict(), os.path.join(a.out, "policy.pt")); json.dump(hist, open(os.path.join(a.out, "history.json"), "w"))
    ev = {"source": "synthetic", "sites": "seeds 100-119, never trained on", "rovers": a.rovers, "mics": a.mics, "kit": a.kit,
          "assumed": "speeds, energy, stuck risk, detection and hearing probabilities are assumed until field logs replace them (fsp_patrol/env.py CFG)",
          "learned": evaluate(act(net, greedy=True), a.rovers, a.mics), "ground_station_baseline": evaluate(E.policy_target, a.rovers, a.mics),
          "random": evaluate(E.policy_random, a.rovers, a.mics)}
    json.dump(ev, open(os.path.join(a.out, "eval.json"), "w"), indent=1); print(json.dumps(ev, indent=1))
    if hub:
        try: post(hub, run, setup, model_id, ev)
        except Exception as e: print("[hub] posting failed:", e)


def post(hub, run, setup, model_id, ev):
    """Leaderboard fsp/patrol-sim: one scenario per setup; each cell is intruders found / arrived on the held-out sites."""
    hub.publish("suite", "fsp/patrol-sim", "Patrol on synthetic sites",
                {"scenarios": "one per rover count and sensor kit, e.g. fsp/patrol-r2-camera-radar-lidar", "source": "synthetic",
                 "assumed": ev["assumed"]}, summary="Intruders found out of those that arrived, 6 h on 20 held-out synthetic sites. Assumed speeds, stuck risk and detection until field data replaces them.")
    hub.publish("scenario", f"fsp/{setup}", setup.replace("patrol-", "").replace("-", " · "), {"rovers": ev["rovers"], "sensors": ev.get("kit"), "source": "synthetic"},
                summary=f"{ev['rovers']} rovers with {', '.join(ev.get('kit') or [])}, IMU slip guard, 6 h shifts.")
    for mid, key, name in ((model_id, "learned", "Patrol policy (learned)"), ("fsp/patrol-ground-station", "ground_station_baseline", "Ground-station rule"), ("fsp/patrol-random", "random", "Random moves")):
        m = ev[key]
        hub.publish("model", mid, name, {"family": "policy", "source": "synthetic", "eval": {**m, "suite": "fsp/patrol-sim", "setup": setup}}, summary=name + " on synthetic sites.")
        hub.result("fsp/patrol-sim", f"fsp/{setup}", mid, int(m["intruders"]), int(round(m["detect_rate"] * m["intruders"])) if m["detect_rate"] is not None else 0,
                   run_id=getattr(run, "id", None), stale_share=m["stale_share"], key_watched_share=m["key_watched_share"], stuck_per_6h=m["stuck_per_6h"], stranded_per_6h=m["stranded_per_6h"])
    if run:
        run.finish("done", {"detect_rate": ev["learned"]["detect_rate"], "baseline_detect_rate": ev["ground_station_baseline"]["detect_rate"], "source": "synthetic"})


if __name__ == "__main__":
    main()
