"""v22 industrial SIM: predict ordinary bay activity, then allocate two camera slots.

    python -B -m fsp_patrol.living_site --observations DIR --out NEW_DIR

The simulator has a separate answer key. A policy receives audio and its
prior forecast before requesting an image. It cannot see potential views
from unrequested bays, job identities, counts, deadlines or generation seeds.
"""
import argparse
import json
import math
import os
from pathlib import Path

import numpy as np

from fsp_audio import yard_observations as yard
from fsp_patrol import overlap
from fsp_patrol.site_engram import SiteMemory


BENCHMARK = "site-v22"
ARMS = ("learned", "scheduler", "surprise_rule", "muted", "deaf", "vision_only",
        "no_memory", "wrong_memory", "no_vision")
BRANCHES = ("overlap", "single", "quiet")
VISUAL_FLOOR = .30
REVIEW_FLOOR = .50
SLOT_S = 8.
DELIVERY_S = 10.
OPERATOR_S = 30.
SLOTS = 2
NORMAL_STEP_S = 3600.


def load(root):
    receipt = json.loads((root/"receipt.json").read_text())
    if (receipt["schema"],receipt["label"],receipt["scope"],receipt["sites"]) != (
            yard.SCHEMA,"SIM","development",len(yard.TRAIN)+len(yard.DEV)):
        raise ValueError("requires complete generated development observations")
    if (receipt["models"]["generator"] != yard.sha(Path(yard.__file__).read_bytes())
            or receipt["models"]["device"] != "CPUExecutionProvider"):
        raise ValueError("generator or inference tier mismatch")
    def extract(name):
        raw = (root/(name+".json")).read_bytes()
        if yard.sha(raw) != receipt[name]:
            raise ValueError("changed "+name)
        rows = json.loads(raw)
        if tuple(r["seed"] for r in rows) != yard.TRAIN + yard.DEV:
            raise ValueError("missing, duplicate or reordered sites")
        return {r["seed"]:r["windows"] for r in rows}
    observations, answers = extract("observations"), extract("answers")
    for seed, events in observations.items():
        if len(events) != yard.HISTORY+len(BRANCHES) or len(answers[seed]) != len(events):
            raise ValueError("unexpected number of windows")
        for i,event in enumerate(events):
            if set(event) != {"phase","readings"} or event["phase"] not in (0,1) or len(event["readings"]) != yard.BAYS:
                raise ValueError("invalid observation boundary")
            for r in event["readings"]:
                if (set(r) != {"audio","vision","audio_s","vision_s","pcm_sha256","frame_sha256"}
                        or any(type(r[k]) not in (float,int) or not 0 <= r[k] < math.inf
                               for k in ("audio","vision","audio_s","vision_s"))
                        or r["vision"]>1 or r["audio"]>math.sqrt(2)):
                    raise ValueError("invalid prediction or inference time")
            truth = answers[seed][i]
            count = 0 if i<yard.HISTORY else (2,1,0)[i-yard.HISTORY]
            if (len(truth)!=yard.BAYS or len([v for v in truth if v is not None])!=count
                    or any(v is not None and not 0<=v<yard.WINDOW for v in truth)):
                raise ValueError("incomplete job manifest")
    return observations, answers, receipt


def values(window):
    # ACCDOA amplitude and a detector score have different scales. Neither
    # is a calibrated probability that an operator needs a page.
    return np.array([[r["audio"],r["vision"]] for r in window["readings"]],float)


def features(raw):
    """Stabilize the long-tailed, strictly nonnegative sensor responses."""
    return np.log(np.maximum(raw, 1e-6))


def normal_model(observations):
    # Calibrate only on the independent training sites' earlier routine work.
    x = np.vstack([features(values(event)) for seed in yard.TRAIN
                   for event in observations[seed][:yard.HISTORY]])
    return dict(mean=x.mean(axis=0), scale=np.maximum(.1, x.std(axis=0)))


def learn_normal(site, history):
    """Build a private, site-bound engram from routine visits, without labels."""
    if len(history) != yard.HISTORY:
        raise ValueError("normal history must exclude the evaluation window")
    memory = SiteMemory(site)
    for t,window in enumerate(history):
        for b,pair in enumerate(values(window)):
            for channel,reading in enumerate(pair):
                key = f"{window['phase']}:{b}:{channel}"
                # A bounded encoding for the expiring engram. One visit per hour.
                scaled = (math.log(max(reading,1e-6))+14.)/15.
                memory.observe(key,scaled,t*NORMAL_STEP_S,"frozen",ttl_s=24*3600.)
    return memory.snapshot()


def forecast(site, snapshot, phase, fleet, now=yard.HISTORY*NORMAL_STEP_S):
    """Predict next log scores; absent or expired history reverts to the fleet."""
    memory = SiteMemory(site)
    memory.restore(snapshot)
    expected = np.tile(fleet["mean"],(yard.BAYS,1))
    for b in range(yard.BAYS):
        for channel in (0,1):
            mean,_,support = memory.features(f"{phase}:{b}:{channel}", now)
            expected[b,channel] += support*(15*mean-14-expected[b,channel])
    return expected


def training_inputs(audio, expected, fleet):
    """The camera score for the upcoming inspection is deliberately absent."""
    observed = features(np.asarray(audio))
    predicted = (expected-fleet["mean"])/fleet["scale"]
    surprise = (observed-expected[:,0])/fleet["scale"][0]
    return np.column_stack((np.ones(len(audio)),predicted,surprise))


def review_inputs(pre, vision, expected, fleet):
    return np.column_stack((pre,(features(np.asarray(vision))-expected)/fleet["scale"][1]))


def logistic(x,y):
    """Small regularized logistic model, deterministic on CPU."""
    coef = np.zeros(x.shape[1])
    penalty = np.eye(len(coef))
    penalty[0,0] = .001
    for _ in range(30):
        p = 1./(1.+np.exp(-np.clip(x@coef,-30,30)))
        h = x.T@((p*(1-p))[:,None]*x) + penalty
        delta = np.linalg.solve(h,x.T@(p-y)+penalty@coef)
        coef -= delta
        if np.linalg.norm(delta)<1e-9:
            break
    return coef


def train(observations, answers):
    """Fit the ranking and review heads on training sites, never on development labels."""
    fleet = normal_model(observations)
    rows, labels = [], []
    for seed in yard.TRAIN:
        windows = observations[seed]
        history = learn_normal(str(seed),windows[:yard.HISTORY])
        for i in range(yard.HISTORY,len(windows)):
            event = windows[i]
            expected = forecast(str(seed),history,event["phase"],fleet)
            raw = values(event)
            x = training_inputs(raw[:,0],expected,fleet)
            rows.extend(review_inputs(x,raw[:,1],expected[:,1],fleet))
            labels.extend(v is not None for v in answers[seed][i])
    x, y = np.asarray(rows),np.asarray(labels,dtype=float)
    heads = {}
    for name in ("full","vision_only"):
        design = x.copy()
        if name=="vision_only":
            design[:,[1,3]] = 0.  # both historical and current audio removed
        heads[name] = dict(rank=logistic(design[:,:4],y),review=logistic(design,y))
    return fleet, heads


def choose(arm, audio, expected, fleet, heads):
    """Rank all requests before the first view. No access to the potential camera tape."""
    if arm not in ARMS:
        raise ValueError("unknown policy")
    if arm=="no_memory":
        expected = np.tile(fleet["mean"],(yard.BAYS,1))
    x = training_inputs(audio,expected,fleet)
    if arm in ("muted","deaf","vision_only"):
        x[:,3] = 0.  # neutral innovation: like observing the forecast
    if arm in ("deaf","vision_only"):
        x[:,1] = 0.
    head = heads["vision_only" if arm=="vision_only" else "full"]
    if arm=="scheduler":
        scores = np.asarray(audio)
    elif arm=="surprise_rule":
        scores = x[:,3]
    else:
        scores = x@head["rank"]
    order = np.argsort(-scores,kind="stable")[:SLOTS].tolist()
    return order,x,expected,head


def operate(arm, audio, ready, expected, fleet, heads, request):
    """Only the shared camera API can reveal an image's prediction and time."""
    order,x,expected,head = choose(arm,audio,expected,fleet,heads)
    decisions = []
    clock, desk = ready, 0.
    for bay in order:
        clock += SLOT_S
        vision, latency = request(bay,clock)
        clock += latency
        if arm=="no_vision":
            vision = 0.
        post = review_inputs(x[bay:bay+1],[vision],expected[bay:bay+1,1],fleet)[0]
        p = 1./(1.+math.exp(-float(np.clip(post@head["review"],-30,30))))
        has_view = vision >= VISUAL_FLOOR
        if arm=="scheduler":
            page = has_view
        elif arm=="surprise_rule":
            page = has_view and post[-1]>0
        else:
            page = has_view and p>=REVIEW_FLOOR
        delivered = None
        if page:
            delivered = max(clock+DELIVERY_S,desk)
            desk = delivered+OPERATOR_S
        decisions.append(dict(bay=bay,view=clock if has_view else None,page=delivered,
                              hearing_surprise=float(x[bay,3]),visual_surprise=float(post[-1])))
    return decisions


def evaluate(decisions, truth):
    """Evaluator-only association by generated bay. A camera slot alone earns no credit."""
    requested = {d["bay"]:d for d in decisions}
    if len(requested)!=len(decisions) or len(decisions)>SLOTS:
        raise ValueError("duplicate or excess camera requests")
    selected = seen = delivered = false = 0
    for bay,onset in enumerate(truth):
        d = requested.get(bay)
        if d is None:
            continue
        if onset is None:
            false += int(d["page"] is not None)
            continue
        selected += 1
        view, page = d["view"],d["page"]
        if view is not None and onset<=view<=onset+30:
            seen += 1
            delivered += int(page is not None and view<=page<=onset+60)
    return dict(selected=selected,seen=seen,delivered=delivered,unmatched=false,
                order=[d["bay"] for d in decisions])


def simulate(site, windows, truth, history, foreign_forecast, fleet, heads):
    result = {}
    for i,branch in enumerate(BRANCHES, start=yard.HISTORY):
        event = windows[i]
        expected = forecast(site,history,event["phase"],fleet)
        wrong = foreign_forecast[event["phase"]]
        readings = event["readings"]
        ready = yard.WINDOW+sum(r["audio_s"] for r in readings)
        def request(bay, at):
            # The stationary scene persists for the service window. A late
            # result stays late, even if inference was precomputed.
            if at < ready:
                raise ValueError("camera requested before complete audio")
            return readings[bay]["vision"],readings[bay]["vision_s"]
        audio = [r["audio"] for r in readings]
        rows = {}
        for arm in ARMS:
            prior = wrong if arm=="wrong_memory" else expected
            decisions = operate(arm,audio,ready,prior,fleet,heads,request)
            rows[arm] = evaluate(decisions,truth[i])
            rows[arm]["trace"] = decisions
        result[branch] = rows
        if branch=="quiet":
            actual = features(values(event))
            result["forecast_error"] = {
                key:np.abs((actual-baseline)/fleet["scale"]).mean(axis=0).tolist()
                for key,baseline in (("site",expected),("fleet",fleet["mean"]),("wrong_site",wrong))}
    return result


def aggregate(rows):
    if len(rows)!=len(yard.DEV):
        raise ValueError("incomplete development cohort")
    report = {}
    for arm in ARMS:
        contested = [r["overlap"][arm] for r in rows]
        quiet = [r["quiet"][arm] for r in rows]
        report[arm] = dict(
            both_selected=sum(d["selected"]==2 for d in contested),
            both_seen=sum(d["seen"]==2 for d in contested),
            both_delivered=sum(d["delivered"]==2 for d in contested),
            timely_jobs=sum(d["delivered"] for d in contested),
            overlap_unmatched=sum(d["unmatched"] for d in contested),
            quiet_pages=sum(d["unmatched"] for d in quiet),
            quiet_windows_with_page=sum(d["unmatched"]>0 for d in quiet),
            single_delivered=sum(r["single"][arm]["delivered"] for r in rows),
            single_unmatched=sum(r["single"][arm]["unmatched"] for r in rows),
            changed_order=sum(d["order"]!=r["overlap"]["learned"]["order"] for d,r in zip(contested,rows)),
            changed_slots=sum(set(d["order"])!=set(r["overlap"]["learned"]["order"])
                              for d,r in zip(contested,rows)))
    paired = {}
    for arm in ARMS[1:]:
        def delta(row, k):
            return int(row["overlap"]["learned"][k]==2) - int(row["overlap"][arm][k]==2)
        paired[arm] = {k:overlap.interval([delta(r,k) for r in rows]) for k in ("delivered","seen","selected")}
    # Development decision only. Do not call a win from slot ranking alone,
    # or when it costs extra false pages. Intervals are per contrast.
    primary = ("scheduler","muted","no_memory","vision_only","surprise_rule")
    clear = all(paired[k]["delivered"]["ci95_pp"][0]>0 for k in primary)
    burden = all(report["learned"][metric]<=report[k][metric] for k in primary
                 for metric in ("quiet_pages","overlap_unmatched","single_unmatched"))
    return dict(label="SIM",scope="development",release=False,benchmark=BENCHMARK,
                sites=len(rows),train_sites=len(yard.TRAIN),slots=SLOTS,arms=report,paired=paired,
                delivery_advantage=clear, burden_no_higher=burden, improvement_shown=clear and burden,
                normal_error={k:np.mean([r["forecast_error"][k] for r in rows],axis=0).tolist()
                              for k in ("site","fleet","wrong_site")})


def run(root, out):
    observations, answers, receipt = load(root)
    out.mkdir(parents=True,exist_ok=False)
    fleet,heads = train({k:observations[k] for k in yard.TRAIN},{k:answers[k] for k in yard.TRAIN})
    frozen = dict(fleet={k:v.tolist() for k,v in fleet.items()},
                  heads={name:{k:v.tolist() for k,v in branch.items()} for name,branch in heads.items()},
                  visual_floor=VISUAL_FLOOR, review_floor=REVIEW_FLOOR,
                  service_s=[SLOT_S,DELIVERY_S,OPERATOR_S],models=receipt["models"],
                  data=receipt["observations"], labels=receipt["answers"],
                  code={p.name:yard.sha(p.read_bytes()) for p in map(Path,(__file__,overlap.__file__,
                         Path(__file__).with_name("site_engram.py")))})
    hashes = {"frozen.json":yard.write(out/"frozen.json",frozen)}
    histories = {str(s):learn_normal(str(s),observations[s][:yard.HISTORY]) for s in observations}
    hashes["memory.json"] = yard.write(out/"memory.json",histories)
    rows = []
    for i,s in enumerate(yard.DEV):
        donor = str(yard.TRAIN[i%len(yard.TRAIN)])
        # A mismatched forecast is deliberately used for one control. Never
        # import a different site's engram into the recipient's memory.
        wrong = {p:forecast(donor,histories[donor],p,fleet) for p in (0,1)}
        rows.append(simulate(str(s),observations[s],answers[s],histories[str(s)],wrong,fleet,heads))
    report = aggregate(rows)
    hashes["decisions.json"] = yard.write(out/"decisions.json",rows)
    hashes["site-v22-report.json"] = yard.write(out/"site-v22-report.json",report)
    yard.write(out/"receipt.json",dict(signed=False,sha256=hashes))
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--observations",type=Path,required=True)
    parser.add_argument("--out",type=Path,required=True)
    args = parser.parse_args()
    os.umask(0o077)
    print(json.dumps(run(args.observations,args.out)["arms"],allow_nan=False))
