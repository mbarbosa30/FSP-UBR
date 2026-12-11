"""SIM only: a site policy plus a shared, masked route-candidate scorer.

Workers perform NumPy inference with one frozen set of weights. The parent
replays the sampled choices in a single PyTorch update, never through a robot.
"""
import math
import numpy as np

import env as E
from site_runtime import ACTIONS, permitted
from shift_world import SHIFT_FEATURES
from shift_eval import scheduler19


ROUTE_WIDTH = E.Patrol.NF + E.BODY_NF


def models():
    from torch import nn
    # Last output is a value estimate. On the robot side the same scorer
    # handles each feasible row and the critic pools over those rows.
    def network(width, outputs):
        return nn.Sequential(nn.Linear(width, 48), nn.Tanh(), nn.Linear(48, outputs + 1))
    return nn.ModuleDict({"site": network(len(SHIFT_FEATURES), len(ACTIONS)),
                          "motion": network(ROUTE_WIDTH, 1)})


def export(model):
    return {k: tuple(p.detach().cpu().numpy().copy() for p in net.parameters()) for k,net in model.items()}


def infer(weights, x):
    w, b, v, c = weights
    return np.tanh(x @ w.T + b) @ v.T + c


def returns(times, rewards, decay_s=90.):
    """Time-aware return over the ordered decision tickets; no future features."""
    if len(times) != len(rewards) or any(b < a for a,b in zip(times, times[1:])):
        raise ValueError("unordered or missing outcome")
    out = np.asarray(rewards, dtype=np.float32).copy()
    for j in range(len(times)-2, -1, -1):
        out[j] += math.exp((times[j]-times[j+1])/decay_s) * out[j+1]
    return out


class Rollout:
    def __init__(self, weights, seed=None):
        self.weights = weights
        self.training = seed is not None
        self.rng = np.random.default_rng(seed)
        self.batch = {"site": [], "motion": []}
        self.motion_stats = []

    def choose(self, key, x, mask, teacher):
        y = infer(self.weights[key], x)
        logits = y[:-1] if key == "site" else y[:,0]
        logits = np.where(mask, logits, -np.inf)
        if not self.training:
            return int(logits.argmax())
        prob = np.exp(logits.astype(float)-logits.max())
        a = int(self.rng.choice(len(mask), p=prob/prob.sum()))
        if not mask[teacher]:
            teacher = int(np.flatnonzero(mask)[0])
        self.batch[key].append((x, mask, a, teacher))
        return a

    def respond(self, f):
        if len(f) != len(SHIFT_FEATURES):
            raise ValueError("incompatible site features")
        mask = np.array(permitted(f))
        # Escalation has no distinct simulated recipient. Don't learn a
        # duplicate action with a different price and call it a new capability.
        mask[ACTIONS.index("escalate")] = False
        x = np.clip(np.asarray(f, dtype=np.float32), -4., 4.)
        return ACTIONS[self.choose("site", x, mask, ACTIONS.index(scheduler19(f)))]

    def move(self, F, env, i):
        body = np.broadcast_to(E.body_vector(env), (len(F), E.BODY_NF))
        x = np.clip(np.concatenate((F[:,:E.Patrol.NF], body), axis=1), -4., 4.)
        mask = E.safe_mask(F, env.c["reserve"])
        teacher = 0
        if self.training:
            # No teacher action enters the inputs. The fleet's delivered work,
            # energy and stale-area integral provide the reward between moves.
            teacher = E.policy_greedy(F, env, i)
            self.motion_stats.append((float(env.t), env.stats["fresh_m"], env.stats["wh"],
                                      env.stats["stale_area"], env.stats["stranded"]))
        return self.choose("motion", x, mask, teacher)

    def outcome(self, rt, row):
        env = rt.env
        if self.batch["site"]:
            values = returns(rt.times, rt.rewards)
            if len(values) != len(self.batch["site"]):
                raise RuntimeError("site action replay mismatch")
            self.batch["site"] = [(*a, float(v)) for a,v in zip(self.batch["site"], values)]
        if self.motion_stats:
            stats = self.motion_stats + [(env.t, env.stats["fresh_m"], env.stats["wh"],
                                          env.stats["stale_area"], env.stats["stranded"])]
            changes = np.diff(np.asarray(stats, dtype=float), axis=0)
            signal = changes[:,1]/100 - .05*changes[:,2] - changes[:,3]/60 - 5*changes[:,4]
            times = [x[0] for x in self.motion_stats]
            # Link service utility back to prior movement choices once, never
            # to subsequent moves or to every decision in the same shift.
            for t, reward in zip(rt.times, rt.rewards):
                j = int(np.searchsorted(times, t, side="left")) - 1
                if j >= 0:
                    signal[j] += reward
            values = returns(times, signal)
            self.batch["motion"] = [(*a, float(v)) for a,v in zip(self.batch["motion"], values)]


def update(model, optimizer, batches, imitation):
    import torch
    from torch.nn import functional as fn
    metrics, losses = {}, []
    for key, net in model.items():
        samples = [s for b in batches for s in b[key]]
        if not samples:
            raise RuntimeError("no decisions for "+key)
        x, masks, actions, teachers, targets = zip(*samples)
        if key == "motion":
            weight = torch.full((len(samples),), 1./len(samples))
            pad = torch.nn.utils.rnn.pad_sequence
            out = net(pad([torch.from_numpy(a) for a in x], batch_first=True))
            feasible = pad([torch.from_numpy(m) for m in masks], batch_first=True)
            logits = out[:,:,0]
            value = (out[:,:,1] * feasible).sum(1) / feasible.sum(1)
        else:
            inputs = torch.from_numpy(np.stack(x))
            out = net(inputs)
            # Routine timer callbacks vastly outnumber actual sensor work.
            # Balance the three observable request types, never the true label.
            group = inputs[:,25].long() + 2*inputs[:,13].long()
            counts = torch.bincount(group, minlength=3)
            weight = 1. / (counts[group] * (counts > 0).sum())
            metrics["visual_decisions"] = int(counts[2])
            metrics["routine_decisions"] = int(counts[1])
            feasible = torch.from_numpy(np.stack(masks))
            logits, value = out[:,:-1], out[:,-1]
        logits = logits.masked_fill(~feasible, -1e9)
        dist = torch.distributions.Categorical(logits=logits)
        target = torch.tensor(targets, dtype=torch.float32)
        adv = (target-value.detach()).clamp(-5., 5.)
        entropy = (weight * dist.entropy()).sum()
        clone = (weight * fn.cross_entropy(logits, torch.tensor(teachers, dtype=torch.long), reduction="none")).sum()
        loss = (weight * (-dist.log_prob(torch.tensor(actions))*adv +
                         .5*fn.smooth_l1_loss(value,target,reduction="none"))).sum()
        losses.append(loss + imitation*clone - .01*entropy)
        metrics[key+"_actions"] = len(samples)
        metrics[key+"_return"] = float(target.mean())
        metrics[key+"_entropy"] = float(entropy.detach())
        metrics[key+"_teacher_loss"] = float(clone.detach())
    optimizer.zero_grad(set_to_none=True)
    loss = sum(losses)
    loss.backward()
    metrics["grad_norm"] = float(torch.nn.utils.clip_grad_norm_(model.parameters(), 1., error_if_nonfinite=True))
    optimizer.step()
    return dict(metrics, loss=float(loss.detach()))
