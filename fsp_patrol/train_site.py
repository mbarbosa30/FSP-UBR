"""SIM site-v18. Train on completed actions; select on evidence and notification.
Synthetic sites only. Movement stays the shielded loop. No deployment authorization.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import signal
import sys
import time

import torch
from torch.distributions import Categorical

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from site_eval import BENCHMARK, FAMILIES, VAL_SEEDS, episode, panel
from site_runtime import ACTIONS, FEATURES, permitted
import site_metrics

try:
    sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "runner"))
    import hj
except Exception:
    hj = None

FEAT = len(FEATURES)
TEST_SEEDS = range(7100, 7200)  # fresh synthetic panel; never used in development controls
CHECK_EVERY = 40
BASELINES = ("hand", "scheduler", "silent", "see", "no_audio", "one")


def write_json(path, data):
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, indent=2, allow_nan=False))
    tmp.replace(path)


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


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
    return torch.tensor(permitted(feat), dtype=torch.bool, device=device)


def actor(head, device, trace=None):
    def policy(feat):
        if len(feat) != FEAT:
            raise RuntimeError("response vector is %d numbers, the head expects %d" % (len(feat), FEAT))
        x = torch.tensor(feat, dtype=torch.float32, device=device)
        logits, value = head(x)
        logits = logits.masked_fill(~mask_of(feat, device), -1e9)
        if trace is not None:
            dist = Categorical(logits=logits)
            act = dist.sample()
            trace.append((dist.log_prob(act), dist.entropy(), value))
        else:
            act = torch.argmax(logits)
        return ACTIONS[int(act)]
    return policy

def evaluate(head, device, seeds):
    with torch.inference_mode():
        return panel("learned", seeds, actor(head, device))


def validation_fields(values):
    return {"val_" + k: v for k, v in values.items() if type(v) in (int, float, bool)}


def checkpoint_rank(metrics):
    if not metrics["qualified"] or metrics["sites"] != len(VAL_SEEDS) or metrics["sites"] < 100:
        return None
    return metrics["eyes30"], metrics["review"], metrics["both"], -metrics["cost_per_h"]


def report_progress(run, step, total, stage, metrics, log=False):
    if not run:
        return
    try:
        if log:
            run.log(step, metrics)
        run.heartbeat(stage=stage, iter=step, iters_total=total, progress=(step+1)/total, metrics=metrics)
    except Exception:
        print("[site] reporting failed; local result retained", flush=True)


def run_seed(head, opt, device, train_seed, iters, eps, out, run, ordinal, total):
    out.mkdir(exist_ok=False)
    best, hist = None, []
    ckpt = out / "policy.pt"
    for it in range(iters):
        t_roll = time.time()
        losses, returns = [], []
        for ep in range(eps):
            n = it * eps + ep
            family = FAMILIES[n % len(FAMILIES)]
            seed = 8000 + train_seed * 1000000 + n
            trace = []
            _, rewards = episode(seed, family, "learned", actor(head, device, trace))
            if len(trace) != len(rewards):
                raise RuntimeError("decision and outcome counts differ")
            returns.append(sum(rewards))
            if trace:
                lp, ent, value = [torch.stack(x) for x in zip(*trace)]
                target = torch.tensor(rewards, dtype=torch.float32, device=device)
                losses.append((-(lp * (target-value.detach())) + .5*(value-target).square() - .01*ent).mean())
        roll_s = time.time() - t_roll
        t_up = time.time()
        opt.zero_grad()
        if losses:
            loss = torch.stack(losses).mean()
            loss.backward()
            torch.nn.utils.clip_grad_norm_(head.parameters(), 1., error_if_nonfinite=True)
            opt.step()
            loss_v = float(loss.detach())
        else:
            loss_v = 0.0
        update_s = time.time() - t_up
        row = {"iter": it, "return": round(sum(returns) / max(1, len(returns)), 3), "loss": round(loss_v, 4),
               "roll_s": round(roll_s, 2), "update_s": round(update_s, 2)}
        step = ordinal * iters + it
        metrics = {"return": row["return"], "loss": row["loss"], "train_seed": train_seed}
        if it % CHECK_EVERY == 0 or it == iters - 1:
            report_progress(run, step, total, "selection", metrics)
            val, rows = evaluate(head, device, VAL_SEEDS)
            write_json(out / ("selection-%d.json" % it), rows)
            row["validation"] = val
            metrics.update(validation_fields(val))
            rank = checkpoint_rank(val)
            if rank is not None and (best is None or rank > best["rank"]):
                tmp = out / "policy.tmp"
                torch.save(dict(state=head.state_dict(), benchmark=BENCHMARK, iter=it, seed=train_seed,
                                features=FEATURES, actions=ACTIONS, validation=val), tmp)
                tmp.replace(ckpt)
                best = dict(rank=rank, iteration=it, sha256=digest(ckpt), validation=val)
        hist.append(row)
        print("[site] SIM seed", train_seed, "iter", it, json.dumps(metrics), flush=True)
        if it % 10 == 0 or it == iters-1:
            report_progress(run, step, total, "site", metrics, log=True)
        write_json(out/"train.json", dict(label="SIM", seed=train_seed, best=best, hist=hist))
    return dict(seed=train_seed, best=best, test=None,
                status="selected" if best else "no-qualified-checkpoint")


def frozen_head(item, out, device):
    ckpt = out/("seed-%d" % item["seed"])/"policy.pt"
    best = item["best"]
    if digest(ckpt) != best["sha256"]:
        raise ValueError("selected checkpoint changed")
    data = torch.load(ckpt, map_location=device, weights_only=True)
    if (data["seed"], data["iter"], data["benchmark"], data["features"], data["actions"]) != (
            item["seed"], best["iteration"], BENCHMARK, FEATURES, ACTIONS):
        raise ValueError("checkpoint identity mismatch")
    if data["validation"] != best["validation"] or checkpoint_rank(data["validation"]) is None:
        raise ValueError("checkpoint failed selection")
    head = Head().to(device)
    head.load_state_dict(data["state"])
    return head.eval()


def final_tests(results, out, device, run, total):
    """Verify all selected checkpoints before any access to the independent panel."""
    frozen = [(r, frozen_head(r, out, device)) for r in results if r["best"] is not None]
    if not frozen:
        return {}
    refs = {}
    for arm in BASELINES:
        report_progress(run, total-1, total, "baselines", {})
        refs[arm] = panel(arm, TEST_SEEDS)
        write_json(out/("test-%s.json" % arm), refs[arm][1])
    for item, head in frozen:
        directory = out/("seed-%d" % item["seed"])
        report_progress(run, total-1, total, "independent-test", {"train_seed": item["seed"]})
        score, rows = evaluate(head, device, TEST_SEEDS)
        write_json(directory/"test.json", rows)
        item["test"] = score
        item["paired"] = {name: site_metrics.paired(rows, ref[1]) for name, ref in refs.items()}
        item["status"] = "evaluated" if score["qualified"] else "test-gate-failed"
        item["clear_eyes30_gain_vs_hand"] = score["qualified"] and item["paired"]["hand"]["eyes30"]["ci95"][0] > 0
        print("[site] SIM test seed", item["seed"], json.dumps(score), flush=True)
    return {name: ref[0] for name, ref in refs.items()}


def verdict(results):
    if not any(r["test"] is not None for r in results):
        return "no-qualified-checkpoint"
    passed = sum(r["status"] == "evaluated" for r in results)
    if not passed:
        return "test-gate-failed"
    return "evaluated" if passed == len(results) else "partial-qualification"


def terminate(signum, frame):
    raise SystemExit(128 + signum)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True)
    ap.add_argument("--iters", type=int, default=120)
    ap.add_argument("--eps", type=int, default=16)
    ap.add_argument("--seeds", default="0,1,2")
    ap.add_argument("--publish", action="store_true", help="Post public SIM aggregates and heartbeat")
    ap.add_argument("--attest", action="store_true", help="Use existing gym provenance and signing configuration")
    a = ap.parse_args()
    seeds = [int(s) for s in a.seeds.split(",")]
    if min(seeds) < 0 or len(set(seeds)) != len(seeds) or min(a.iters, a.eps) <= 0 or a.iters*a.eps > 1000000:
        ap.error("use unique nonnegative seeds and 1–1000000 episodes per seed")
    total = len(seeds)*a.iters
    out = Path(a.out)
    out.mkdir(exist_ok=True, parents=True)
    if any(out.iterdir()):
        ap.error("fresh output directory required")
    os.environ["FSP_SITEBRAIN"] = "1"
    os.environ["RESIDUAL"] = "0"
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    root = Path(__file__).resolve().parent
    sources = {name: digest(root/(name+".py")) for name in
               ("env", "train_site", "site_runtime", "site_eval", "site_metrics", "comms",
                "fusion", "scenarios", "robot_brain", "response", "redteam")}
    config = dict(label="SIM", benchmark=BENCHMARK, recipe="site-response", families=list(FAMILIES),
                  iters=a.iters, eps=a.eps, seeds=a.seeds, validation_every=CHECK_EVERY,
                  score="event_onset_eyes30_and_review60", movement="shielded loop",
                  perception="assumed probabilities", held_out_site=False, selection=[400,499],
                  independent_test=[7100,7199], features=FEATURES, actions=ACTIONS, sources=sources,
                  torch=str(torch.__version__), device=str(device))
    write_json(out/"recipe.json", config)
    print("[site] device", device, "iters", a.iters, "eps", a.eps, "seeds", a.seeds, flush=True)
    print("[site] SIM", BENCHMARK, ",".join(FAMILIES), "event onset; evidence by 30s, notification by 60s", flush=True)
    run = None
    if a.publish:
        if not hj or not os.environ.get("HJ_URL") or not os.environ.get("HJ_RUNNER_TOKEN"):
            raise RuntimeError("public reporting unavailable")
        hub = hj.Hub()
        hub.publish("model", "hj/fsp-site-response", "Site response head",
                    dict(config, source="sim"), summary="SIM inspection decisions and evidence-backed notification.",
                    visibility="public")
        run = hub.start_run("Site response v18: evidence and notification", kind="train", visibility="public",
                            model_id="hj/fsp-site-response", source="sim", config=config)
        print("[site] hub", run.id, flush=True)
    bests = []
    previous = signal.signal(signal.SIGTERM, terminate)
    try:
        for ordinal, train_seed in enumerate(seeds):
            torch.manual_seed(train_seed)
            head = Head().to(device)
            opt = torch.optim.Adam(head.parameters(), lr=3e-4)
            bests.append(run_seed(head, opt, device, train_seed, a.iters, a.eps,
                                  out/("seed-%d" % train_seed), run, ordinal, total))
            write_json(out/"selection.json", bests)
        baselines = final_tests(bests, out, device, run, total)
        summary = dict(label="SIM", benchmark=BENCHMARK, seeds=bests, baselines=baselines,
                       recipe_sha256=digest(out/"recipe.json"), release=False,
                       completed_seeds=len(bests), verdict=verdict(bests))
        write_json(out/"results.json", summary)
        if a.attest:
            sys.path.insert(0, str(root.parent/"gym"))
            import provenance
            files = [str(p) for p in sorted(out.rglob("*")) if p.is_file() and p.name != "recipe.json"]
            summary["attestation"] = provenance.attest(str(out), "site", files, [str(out/"recipe.json")],
                                                       label="SIM", command=["train_site.py"])
            print("[site] signed", summary["attestation"]["signed"], flush=True)
        print("[site] SIM", summary["verdict"], flush=True)
        if run is not None:
            run.finish("done", summary)
    except BaseException as exc:
        status = "cancelled" if isinstance(exc, (KeyboardInterrupt, SystemExit)) else "failed"
        partial = dict(label="SIM", benchmark=BENCHMARK, completed_seeds=len(bests), status=status, release=False)
        write_json(out/"interrupted.json", partial)
        if run is not None:
            try:
                run.finish(status, partial)
            except Exception:
                pass
        raise
    finally:
        signal.signal(signal.SIGTERM, previous)


if __name__ == "__main__":
    main()
