"""Photoreal, exactly labelled detector training frames from a real-site twin in Isaac Sim (RTX, Replicator).

Runs on the machine that holds the twin, with Isaac Sim's own Python. The twin and every frame stay there: the output
folder gets a CONFIDENTIAL marker, so training and exams on it stay private and never post a frame (gym/field.py).

    source ~/isaac/env.sh
    $ISAACSIM_PYTHON_EXE gym/isaac_capture.py --twin /data/shared/twins/<site> --out ~/fsp-data/isaac-coco --probe
    $ISAACSIM_PYTHON_EXE gym/isaac_capture.py --twin /data/shared/twins/<site> --out ~/fsp-data/isaac-coco --frames 1500

What it renders: the rover's own view, a camera at rover height (0.19 m by default, also 0.25 and 0.35 m) at points along
the twin's patrol loop, looking out towards the fence with some yaw jitter, by day, at dusk and at night (sun low and
warm; at night no sun, a dim sky and sodium-coloured lamps along the loop). One to four people are placed on the ground
4 to 40 m in front of the camera. Boxes come from the renderer (tight 2D boxes, mostly hidden people dropped), so labels
are exact. Output: COCO train / valid / test, split by loop position so neighbouring frames never straddle splits.
--probe renders 6 frames and prints timings, so a first run shows any problem in a minute.
"""
import argparse, json, math, os, random, sys, time, hashlib

ap = argparse.ArgumentParser()
ap.add_argument("--twin", required=True, help="twin folder (config.json, out/stage/*.usda, data/derived/terrain, patrol/out/c1_plan.json)")
ap.add_argument("--usd", default=None, help="stage to open (default: the .usda in <twin>/out/stage)")
ap.add_argument("--out", required=True)
ap.add_argument("--frames", type=int, default=1500)
ap.add_argument("--res", type=int, nargs=2, default=[960, 540])
ap.add_argument("--heights", default="0.19,0.25,0.35", help="camera heights above ground, m")
ap.add_argument("--hfov", type=float, default=110.0, help="horizontal field of view, deg")
ap.add_argument("--tod", default="day:0.35,dusk:0.3,night:0.35", help="share of frames per light condition")
ap.add_argument("--people", default="1,4", help="people per frame, min,max")
ap.add_argument("--subframes", type=int, default=8, help="RTX subframes per frame (more = cleaner, slower)")
ap.add_argument("--seed", type=int, default=0)
ap.add_argument("--probe", action="store_true")
a, _ = ap.parse_known_args()
if a.probe:
    a.frames = 6
rng = random.Random(a.seed)
OUT = os.path.abspath(os.path.expanduser(a.out)); os.makedirs(OUT, exist_ok=True)
open(os.path.join(OUT, "CONFIDENTIAL"), "w").write("Frames of a confidential site twin. Stay on this machine; runs on them are private.\n")

import numpy as np
T = os.path.join(a.twin, "data", "derived", "terrain"); DJ = json.load(open(os.path.join(T, "dem.json")))
SD = np.load(os.path.join(T, "surf_detail.npy"), mmap_mode="r"); SR = np.load(os.path.join(T, "surf_region.npy"), mmap_mode="r")
def ground(x, y):
    for A, m in ((SD, DJ["detail"]), (SR, DJ["region"])):
        c = (x - m["x0"]) / m["step"]; r = (y - m["y0"]) / m["step"]
        if 0 <= c < A.shape[1] - 1 and 0 <= r < A.shape[0] - 1:
            return float(A[int(round(r)), int(round(c))])
    return 0.0
C1 = json.load(open(os.path.join(a.twin, "patrol", "out", "c1_plan.json")))
LOOP = [tuple(map(float, p[:2])) for p in C1["ugv_route"]["local"]]
ring = json.load(open(os.path.join(a.twin, "config.json")))["perimeter"]["ring_local"]
cx = sum(p[0] for p in ring) / len(ring); cy = sum(p[1] for p in ring) / len(ring)
usd = a.usd or next(os.path.join(a.twin, "out", "stage", f) for f in sorted(os.listdir(os.path.join(a.twin, "out", "stage"))) if f.endswith(".usda"))
HEIGHTS = [float(h) for h in a.heights.split(",")]
TODS = [(k, float(v)) for k, v in (x.split(":") for x in a.tod.split(","))]
PMIN, PMAX = (int(v) for v in a.people.split(","))

from isaacsim import SimulationApp
app = SimulationApp({"headless": True, "width": a.res[0], "height": a.res[1], "extra_args": ["--/rtx-transient/resourcemanager/texturestreaming/memoryBudget=0.6"]})
import carb, omni.usd, omni.client
import omni.replicator.core as rep
from PIL import Image
from pxr import Usd, UsdGeom, UsdLux, Gf, Sdf
t0 = time.time()
ctx = omni.usd.get_context(); ctx.open_stage(usd)
for i in range(6000):
    app.update(); s = ctx.get_stage_loading_status()
    if s and s[2] and s[1] >= s[2] and i > 60:
        break
stage = ctx.get_stage(); print(f"[isaac] {os.path.basename(usd)} loaded in {time.time() - t0:.0f} s", flush=True)

# people: Isaac's character assets, listed at run time (names differ between versions)
def asset_root():
    for mod in ("isaacsim.storage.native", "omni.isaac.nucleus"):
        try:
            m = __import__(mod, fromlist=["get_assets_root_path"]); r = m.get_assets_root_path()
            if r:
                return r
        except Exception:
            pass
    return None
ROOT = asset_root(); CHARS = []
if ROOT:
    for sub in ("/Isaac/People/Characters/",):
        res, ents = omni.client.list(ROOT + sub)
        for e in ents or []:
            d = ROOT + sub + e.relative_path.rstrip("/")
            r2, ent2 = omni.client.list(d + "/")
            CHARS += [d + "/" + f.relative_path for f in (ent2 or []) if f.relative_path.endswith(".usd")]
if not CHARS:
    sys.exit("[isaac] no person assets found (Isaac assets root unreachable?); nothing rendered")
print(f"[isaac] {len(CHARS)} person assets from {ROOT}", flush=True)

def label(prim, cls):
    try:   # Isaac 5+: UsdSemantics labels
        from pxr import UsdSemantics
        UsdSemantics.LabelsAPI.Apply(prim, "class").CreateLabelsAttr().Set([cls]); return
    except Exception:
        pass
    from pxr import Semantics
    s_ = Semantics.SemanticsAPI.Apply(prim, "Semantics"); s_.CreateSemanticTypeAttr().Set("class"); s_.CreateSemanticDataAttr().Set(cls)

W, H = a.res; f_mm = 18.0 / math.tan(math.radians(a.hfov) / 2)
with Usd.EditContext(stage, stage.GetSessionLayer()):
    UsdGeom.Scope.Define(stage, "/FSP")
    cam = UsdGeom.Camera.Define(stage, "/FSP/Cam"); cam.CreateFocalLengthAttr(f_mm); cam.CreateHorizontalApertureAttr(36.0)
    cam.CreateVerticalApertureAttr(36.0 * H / W); cam.CreateClippingRangeAttr(Gf.Vec2f(0.05, 20000.0))
    people = []
    for k in range(PMAX):
        p = stage.DefinePrim(f"/FSP/Person{k}", "Xform"); p.GetReferences().AddReference(rng.choice(CHARS)); label(p, "person"); people.append(p)
    lamps = []
    for k in range(6):   # sodium-coloured lamps that follow the camera at night (street lights along the loop)
        L = UsdLux.SphereLight.Define(stage, f"/FSP/Lamp{k}"); L.CreateRadiusAttr(0.3); L.CreateColorAttr(Gf.Vec3f(1.0, 0.62, 0.28)); L.CreateIntensityAttr(0.0); lamps.append(L)
sun = stage.GetPrimAtPath("/World/Environment/Sun"); sky = stage.GetPrimAtPath("/World/Environment/Sky")
cs = carb.settings.get_settings(); cs.set("/rtx/raytracing/fractionalCutoutOpacity", False)

def xf(prim, pos, yaw_deg=0.0):
    x = UsdGeom.Xformable(prim); x.ClearXformOpOrder(); x.AddTranslateOp().Set(Gf.Vec3d(*pos)); x.AddRotateZOp().Set(float(yaw_deg))

SKY0 = {}
def light(tod):
    el, az, inten, iso, dome = {"day": (rng.uniform(20, 60), rng.uniform(0, 360), 3500.0, 34.0, 1.0),
                                "dusk": (rng.uniform(-2, 6), rng.uniform(220, 290), 700.0, 140.0, 0.25),
                                "night": (-20.0, 0.0, 0.0, 900.0, 0.02)}[tod]
    if sun.IsValid():
        x = UsdGeom.Xformable(sun); x.ClearXformOpOrder(); x.AddRotateZOp().Set(float(180.0 - az)); x.AddRotateXOp().Set(float(90.0 - max(el, 0.5)))
        UsdLux.DistantLight(sun).GetIntensityAttr().Set(float(inten if el > -1 else 0.0))
    if sky.IsValid():
        ia = UsdLux.DomeLight(sky).GetIntensityAttr(); SKY0.setdefault("i", float(ia.Get() or 1000.0)); ia.Set(SKY0["i"] * dome)
    cs.set("/rtx/post/tonemap/filmIso", float(iso))
    return dict(sun_el=round(el, 1), iso=iso)

def pose():
    k = rng.randrange(len(LOOP)); x, y = LOOP[k]; nx, ny = LOOP[(k + 1) % len(LOOP)]
    out = math.atan2(y - cy, x - cx)   # outward, towards the fence
    yaw = out + math.radians(rng.uniform(-50, 50)); h = rng.choice(HEIGHTS)
    return k, (x, y, ground(x, y) + h), yaw, h

rp = rep.create.render_product("/FSP/Cam", (W, H))
rgb_a = rep.AnnotatorRegistry.get_annotator("rgb"); rgb_a.attach(rp)
box_a = rep.AnnotatorRegistry.get_annotator("bounding_box_2d_tight", init_params={"semanticTypes": ["class"]}); box_a.attach(rp)
for _ in range(60):
    rep.orchestrator.step(rt_subframes=1)
print(f"[isaac] warm-up done at {time.time() - t0:.0f} s", flush=True)

splits = {s: {"images": [], "annotations": [], "categories": [{"id": 0, "name": "person", "supercategory": "person"}]} for s in ("train", "valid", "test")}
for s in splits:
    os.makedirs(os.path.join(OUT, s), exist_ok=True)
plan = [t for t, w in TODS for _ in range(round(w * a.frames))][: a.frames]; rng.shuffle(plan)
aid = 0; t_frames = []
for n, tod in enumerate(plan):
    t1 = time.time(); k, (ex, ey, ez), yaw, h = pose()
    split = "test" if int(hashlib.sha1(f"{k // 6}".encode()).hexdigest(), 16) % 10 == 0 else "valid" if int(hashlib.sha1(f"v{k // 6}".encode()).hexdigest(), 16) % 10 == 0 else "train"
    tgt = (ex + math.cos(yaw) * 10, ey + math.sin(yaw) * 10, ez + rng.uniform(-0.3, 0.6))
    with Usd.EditContext(stage, stage.GetSessionLayer()):
        UsdGeom.Xformable(cam).ClearXformOpOrder()
        UsdGeom.Xformable(cam).AddTransformOp().Set(Gf.Matrix4d().SetLookAt(Gf.Vec3d(ex, ey, ez), Gf.Vec3d(*tgt), Gf.Vec3d(0, 0, 1)).GetInverse())
        m = rng.randint(PMIN, PMAX)
        for j, p in enumerate(people):
            if j < m:
                d = rng.uniform(4, 40) ** 1.0; b = yaw + math.radians(rng.uniform(-0.45, 0.45) * a.hfov)
                px, py = ex + d * math.cos(b), ey + d * math.sin(b); xf(p, (px, py, ground(px, py)), rng.uniform(0, 360))
                p.SetActive(True)
            else:
                p.SetActive(False)
        for j, L in enumerate(lamps):
            on = tod == "night" or (tod == "dusk" and j < 3)
            lx, ly = ex + rng.uniform(-35, 35), ey + rng.uniform(-35, 35)
            UsdGeom.Xformable(L).ClearXformOpOrder(); UsdGeom.Xformable(L).AddTranslateOp().Set(Gf.Vec3d(lx, ly, ground(lx, ly) + rng.uniform(4, 7)))
            L.GetIntensityAttr().Set(float(rng.uniform(4e4, 1.2e5) if on else 0.0))
    meta = light(tod)
    for _ in range(3):
        rep.orchestrator.step(rt_subframes=a.subframes)
    img = np.asarray(rgb_a.get_data())[:, :, :3]; bd = box_a.get_data()
    fn = f"isaac_{a.seed}_{n:05d}.jpg"; Image.fromarray(img).save(os.path.join(OUT, split, fn), quality=92)
    iid = len(splits[split]["images"])
    splits[split]["images"].append({"id": iid, "file_name": fn, "width": W, "height": H,
                                    "conditions": {"site": "twin", "tod": tod, "seed": a.seed, "camera_h_m": h, "renderer": "isaac-rtx", **meta}})
    kept = 0
    for r in (bd.get("data") if bd is not None else []):
        x0, y0, x1, y1 = float(r["x_min"]), float(r["y_min"]), float(r["x_max"]), float(r["y_max"])
        occ = float(r["occlusionRatio"]) if "occlusionRatio" in r.dtype.names else 0.0
        if x1 - x0 < 3 or y1 - y0 < 6 or occ > 0.85:
            continue
        splits[split]["annotations"].append({"id": aid, "image_id": iid, "category_id": 0, "bbox": [x0, y0, x1 - x0, y1 - y0], "area": (x1 - x0) * (y1 - y0), "iscrowd": 0, "occluded": round(occ, 2)}); aid += 1; kept += 1
    t_frames.append(time.time() - t1)
    if a.probe or (n + 1) % 50 == 0:
        print(f"[isaac] frame {n + 1}/{len(plan)} {tod} h={h} m people={m} boxes={kept} mean={img.mean():.0f} ({t_frames[-1]:.1f} s)", flush=True)
for s, J in splits.items():
    json.dump(J, open(os.path.join(OUT, s, "_annotations.coco.json"), "w"))
card = {"name": "fsp/isaac-twin-person", "label": "SIM", "source": "synthetic", "renderer": "Isaac Sim RTX on a real-site twin", "confidential": True,
        "frames": {s: len(J["images"]) for s, J in splits.items()}, "boxes": aid, "heights_m": HEIGHTS, "hfov_deg": a.hfov, "tod": dict(TODS),
        "seconds_per_frame": round(float(np.median(t_frames)), 2) if t_frames else None}
json.dump(card, open(os.path.join(OUT, "dataset_card.json"), "w"), indent=1)
print("[isaac] RESULT " + json.dumps(card), flush=True)
if a.probe:
    est = float(np.median(t_frames)) * 1500 / 3600 if t_frames else 0
    print(f"[isaac] probe ok: {len(plan)} frames, {aid} boxes, {np.median(t_frames):.1f} s a frame, so 1500 frames take about {est:.1f} h", flush=True)
os._exit(0)
