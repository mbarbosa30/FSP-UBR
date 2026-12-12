"""v22 SIM only: generate matched loading-bay sound and camera potential outcomes.

Each bay has one four-mic array. A single shared camera can inspect only two
of the three bays. The evaluator reveals a view only on a completed request.
No field data, GPU, registry, probability-table fallback or model updates.
"""
import argparse
from concurrent.futures import ProcessPoolExecutor
import hashlib
import json
import multiprocessing
import os
from pathlib import Path
import time

import numpy as np
from PIL import Image, ImageDraw

from fsp_audio import array, scenarios, scenes, site_replay, sources


SCHEMA = "fsp.yard-observations/1"
TRAIN = tuple(range(322000, 322024))
DEV = tuple(range(323000, 323100))
BAYS = 3
HISTORY = 4
WINDOW = 5.
CHANNEL = scenarios.CLASSES.index("vehicle")
CLASSES = ["person", "vehicle", "robot", "clutter", "animal", "anomaly", "fence_damage"]


def sha(data):
    return hashlib.sha256(data).hexdigest()


def encoded(obj):
    return (json.dumps(obj, sort_keys=True, separators=(",", ":"), allow_nan=False)+"\n").encode()


def write(path, obj):
    contents = encoded(obj)
    tmp = path.with_suffix(".tmp")
    tmp.write_bytes(contents)
    tmp.replace(path)
    return sha(contents)


def schedule(seed):
    """Four prior shifts, then independent matched branches on the next shift."""
    rng = np.random.default_rng([22, seed, 11])
    rotation = rng.permutation(BAYS)
    phase = seed % 2
    ordinary = int(rotation[phase])
    result = []
    for tick in range(HISTORY+3):
        familiar = tick < HISTORY
        context = tick % 2 if familiar else phase
        expected = int(rotation[context])
        occupied = {expected} if familiar or rng.random() < .8 else set()
        required = {}
        if not familiar:
            available = [b for b in range(BAYS) if b != ordinary]
            rng.shuffle(available)
            # Overlap, single-job and nuisance-only intervals are branches,
            # never extra normal-training samples.
            for bay in available[:HISTORY+2-tick]:
                required[bay] = float(rng.uniform(.15, 1.35))
                occupied.add(bay)
        result.append((context, occupied, required))
    return result


def site_routine(seed):
    """Stable hours for one site. ASSUMED. The same seed hears the same machine, gate and traffic on every visit."""
    rng = np.random.default_rng([22, int(seed), 90])
    return {"traffic": float(rng.uniform(.0002, .0012)),
            "wet": bool(rng.random() < .25),
            "machine_bay": int(rng.integers(0, BAYS)),
            "machine_phase": int(rng.integers(0, 2)),
            "machine_level": float(rng.uniform(.0004, .002)),
            "gate_bay": int(rng.integers(0, BAYS)),
            "gate_phase": int(rng.integers(0, 2)),
            "gate_at": float(rng.uniform(.15, .7))}


def render(seed, bay, tick, occupied, onset):
    """One stationary vehicle state drives both modalities. Procedural, not photographic."""
    appearance = np.random.default_rng([22,seed,bay,1])
    noise = np.random.default_rng([22,seed,bay,tick,2])
    routine = site_routine(seed)
    phase = tick % 2 if tick < HISTORY else seed % 2
    fs = array.FS
    n = int(fs*WINDOW)
    hum = appearance.uniform(.0002,.0015)
    distance = appearance.uniform(5.,12.)
    rgb = tuple(map(int,appearance.integers(55,210,size=3)))
    wet = routine["wet"]
    samples = (hum*sources.bed_hum(noise,n,fs)[:,None] +
               noise.normal(0.,.00015,(n,4)))
    bed = sources.bed_rain if wet else sources.bed_traffic
    samples += routine["traffic"]*bed(noise,n,fs)[:,None]
    if bay == routine["machine_bay"] and phase == routine["machine_phase"]:
        samples += routine["machine_level"]*sources.bed_hum(noise,n,fs)[:,None]
    # The gate is a routine at one bay, not a coin flip. It can sound like a delivery and it is not a job.
    if bay == routine["gate_bay"] and phase == routine["gate_phase"]:
        start = int(routine["gate_at"]*n)
        knock = sources.vehicle(noise, n-start, fs)
        samples[start:] += .0015*knock[:,None]
    if occupied:
        start = int(onset*fs)
        mics = np.asarray(array.GEOMETRIES["xvf3800"]) + [0.,0.,.3]
        position = np.array([distance, noise.uniform(-1.,1.), .7])
        motor = sources.vehicle(noise,n-start,fs)
        level = noise.uniform(.005,.055)  # ASSUMED, includes quiet idling
        samples[start:] += level*scenes.render_point(motor,fs,position,mics,.45)[:n-start]
    pcm = np.clip(samples*32768, -32768,32767).astype("<i2")

    # A fixed viewpoint into a covered service yard. No text, case colors
    # or identifiers distinguish an ordinary van from an unscheduled van.
    image = Image.new("RGB",(640,384),(116,126,132))
    d = ImageDraw.Draw(image)
    d.rectangle((0,0,640,214),fill=(168,171,163))
    for x in range(0,641,32):
        d.line((x,0,x,214),fill=(141,146,140))
    d.rectangle((145,35,495,214),fill=(60,66,68))
    for y in range(42,215,9):
        d.line((153,y,487,y),fill=(86,96,98),width=6)
    for x in (140,500):
        d.line((x,214,x+(x-320),384),fill=(222,193,87),width=5)
    if occupied:
        w = int(2020/distance)
        cx = int(noise.integers(260,380))
        y = int(noise.integers(245,300))
        def box(a,b,c,f,color):
            d.rectangle((cx+a*w,y+b*w,cx+c*w,y+f*w),fill=color)
        box(-.53,-.02,.53,.03,(70,75,78))
        box(-.5,-.45,.14,-.055,rgb)
        d.polygon([(cx+x*w,y+z*w) for x,z in ((.14,-.41),(.32,-.41),(.46,-.23),
                   (.5,-.2),(.5,-.055),(.14,-.055))],fill=rgb)
        d.polygon([(cx+x*w,y+z*w) for x,z in ((.17,-.38),(.31,-.38),(.42,-.23),(.17,-.23))],
                  fill=(40,56,66))
        box(-.5,-.10,.5,-.06,(38,44,45))
        box(.44,-.18,.50,-.14,(246,233,186))
        for x in (-.29,.3):
            for r, color in ((.09,(29,31,33)),(.046,(142,147,151))):
                d.ellipse((cx+(x-r)*w,y-(.09+r)*w,cx+(x+r)*w,y-(.09-r)*w), fill=color)
    exposure = (.65 if wet else 1.)*appearance.uniform(.72,1.13)*noise.uniform(.90,1.1)
    frame = np.clip(np.asarray(image)*exposure + noise.normal(0,3,(384,640,1)),0,255).astype(np.uint8)
    return pcm, frame


def load_models(ear, vision):
    from edge.detectors import OnnxDetector
    from fsp_audio import features, model
    import torch
    import onnxruntime
    from edge import detectors
    torch.set_num_threads(1)
    report = json.loads((vision/"eval.json").read_text())
    export = json.loads((vision/"export/export.json").read_text())
    parity = json.loads((vision/"export/parity.json").read_text())
    graph = (vision/"export/model-512.onnx").read_bytes()
    if (report.get("label") != "SIM" or report.get("confidential") is not False
            or list(report["ap50"]) != CLASSES or report["class_offset"] != 0
            or report["checkpoint_sha256"] != export["checkpoint_sha256"]
            or parity["verdict"] != "PASS" or not parity["full_test_set"] or parity["input"] != 512
            or parity["test_set_sha256"] != report["test_set_sha256"]
            or sha(graph) != export["by_input"]["512"]["onnx"]["sha256"]):
        raise ValueError("requires a matching seven-class SIM detector and full parity receipt")
    if json.loads((ear.parent/"eval.json").read_text()).get("label") != "SIM":
        raise ValueError("expected a frozen SIM ear")
    frozen, ear_hash = site_replay._load(ear)
    net = OnnxDetector(graph, labels=CLASSES, providers=("CPUExecutionProvider",))
    if (net.s.get_inputs()[0].shape != [1,3,512,512] or
            {o.name: o.shape for o in net.s.get_outputs()} != {"dets":[1,300,4],"labels":[1,300,8]}):
        raise ValueError("unexpected detector input or output contract")
    info = dict(audio_sha256=ear_hash, vision_sha256=sha(graph), torch=str(torch.__version__),
                numpy=np.__version__, ort=onnxruntime.__version__, device=net.provider,
                sources={m.__name__:sha(Path(m.__file__).read_bytes()) for m in
                         (array,scenes,sources,site_replay,features,model,scenarios,detectors)},
                generator=sha(Path(__file__).read_bytes()))
    return frozen, net, info


def infer(pcm, frame, ear, detector):
    """Only recorded samples and pixels enter the models. No scenario metadata."""
    from edge.detectors import blob_squash
    t = time.perf_counter()
    frames = site_replay._predict(pcm.astype(np.float32)/32768,ear,.5)
    audio = float(np.quantile([x["scores"][CHANNEL] for x in frames],.9))
    t1 = time.perf_counter()
    blob = blob_squash(frame, detector.size).astype(np.float16 if detector.fp16 else np.float32)
    logits = detector.s.run(["labels"],{detector.inp:blob})[0]
    # Pre-threshold vehicle score, including weak responses otherwise lost to top-K.
    top = float(np.max(logits[0,:,CLASSES.index("vehicle")]))
    vision = float(1./(1.+np.exp(-np.clip(top,-80.,80.))))
    t2 = time.perf_counter()
    if not np.isfinite([audio,top]).all():
        raise ValueError("nonfinite sensor prediction")
    return dict(audio=audio, vision=vision, audio_s=t1-t, vision_s=t2-t1,
                pcm_sha256=sha(pcm.tobytes()), frame_sha256=sha(frame.tobytes()))


def init(ear, vision):
    global MODELS
    MODELS = load_models(ear, vision)


def capture(seed):
    ear, detector, info = MODELS
    records, answers = [], []
    for tick,(phase, occupied, required) in enumerate(schedule(seed)):
        readings = []
        for bay in range(BAYS):
            # No timing convention reveals whether a vehicle is expected.
            onset = required.get(bay, float(np.random.default_rng([22,seed,bay,tick,8]).uniform(.15,1.35)))
            pcm, rgb = render(seed,bay,tick,bay in occupied,onset)
            readings.append(infer(pcm,rgb,ear,detector))
        records.append(dict(phase=phase, readings=readings))
        answers.append([required.get(b) for b in range(BAYS)])
    return seed, records, answers, info


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--ear", type=Path, required=True)
    p.add_argument("--vision", type=Path, required=True)
    p.add_argument("--out", type=Path, required=True)
    p.add_argument("--workers", type=int, choices=range(1,7), default=3)
    p.add_argument("--smoke", action="store_true")
    a = p.parse_args()
    if os.environ.get("CUDA_VISIBLE_DEVICES") != "":
        p.error("set CUDA_VISIBLE_DEVICES='' for the separate CPU experiment")
    os.umask(0o077)
    a.out.mkdir(parents=True,exist_ok=False)
    ids = (321990,321991) if a.smoke else TRAIN+DEV
    records, answers, identity = [], [], None
    with ProcessPoolExecutor(a.workers,mp_context=multiprocessing.get_context("spawn"),
                             initializer=init,initargs=(a.ear,a.vision)) as pool:
        for i,(seed, samples, truth, info) in enumerate(pool.map(capture,ids),1):
            if identity is not None and info != identity:
                raise ValueError("workers used different checkpoints or preprocessing")
            identity = info
            records.append(dict(seed=seed, windows=samples))
            answers.append(dict(seed=seed, windows=truth))
            if i % 5 == 0 or i == len(ids):
                print(f"v22 SIM frozen inference: {i}/{len(ids)} sites",flush=True)
    sensors = write(a.out/"observations.json",records)
    labels = write(a.out/"answers.json",answers)
    write(a.out/"receipt.json",dict(schema=SCHEMA, label="SIM", scope="smoke" if a.smoke else "development",
          models=identity, sites=len(ids), observations=sensors, answers=labels))


if __name__ == "__main__":
    main()
