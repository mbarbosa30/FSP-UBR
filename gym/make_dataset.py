"""Generate FSP training data without clicking: drives the simulator's batch API in a headless browser.

    pip install playwright && python -m playwright install chromium
    python make_dataset.py --out ~/fsp-data --seeds 1-200 --frames 8 --workers 4

Each (site, seed) becomes one zip, exactly what the Training data card saves: RGB, depth, masks, boxes, LiDAR, the
scenario and the episode. The seed randomises time of day, weather, lens faults, people, vehicles, animals and the
planted changes (fence cuts, left bags, spills...). --cam low-025-rgbd (the default) renders from a small ground robot's
RGB-D camera, about 0.25 m up with a 79.2 deg horizontal field of view (assumed, not measured); other profiles are fsp (0.52 m),
low-019 (0.19 m, 90 deg) and tall-060 (0.6 m, 90 deg), all assumed.

--profiles ugv-a,ugv-b,sweep renders each (site, seed) from one camera profile in gym/camera_profiles.json instead:
heights from 10 to 60 cm, per-profile image size, field of view and pitch, each drawn per capture from the profile's
ranges (unknown values are ranges, never guesses). Weights are optional: --profiles ugv-a:2,ugv-b,sweep:2. Every zip
gets a sidecar <zip>.cam.json with the camera that rendered it and the zip's SHA-256, and the run ends by writing
manifest.jsonl (one line per capture). The simulator needs no change: the profiles are registered in the page at run time.

Runs anywhere with Chrome. A machine with a GPU (a Mac, the DGX) is much faster than a software renderer; on a headless
Linux GPU box try --gl egl. Already-written zips are skipped, so the command can be stopped and resumed.
"""
import argparse, asyncio, base64, hashlib, json, os, sys, time

def sim_build(url):
    """sha256 of the simulator script the captures are rendered with (the page's main.js), so a dataset names its build."""
    try:
        import urllib.parse, urllib.request
        return hashlib.sha256(urllib.request.urlopen(urllib.parse.urljoin(url, "main.js"), timeout=30).read()).hexdigest()
    except Exception:
        return None


SIM_GEN = 3   # bump when the simulator changes what a capture looks like (3: seated & far people up to 55 m + realistic textured own-tyre occluder, 10 Dec)
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import cameras


def seeds(spec):
    out = []
    for part in spec.split(","):
        a, _, b = part.partition("-")
        out += list(range(int(a), int(b or a) + 1))
    return out


GL = {"default": ["--ignore-gpu-blocklist", "--enable-gpu-rasterization", "--use-angle=default"],
      "egl": ["--ignore-gpu-blocklist", "--enable-gpu", "--use-gl=angle", "--use-angle=gl-egl", "--enable-unsafe-webgpu"],
      "vulkan": ["--ignore-gpu-blocklist", "--enable-gpu", "--use-angle=vulkan", "--enable-features=Vulkan"],
      "swiftshader": ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"]}


async def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--url", default="https://fsp-ubr.marco-149.workers.dev/sim/")
    ap.add_argument("--out", default="fsp-data")
    ap.add_argument("--sites", default="port,energy,forest,airbase,lab")
    ap.add_argument("--seeds", default="1-20")
    ap.add_argument("--frames", type=int, default=8)
    ap.add_argument("--cam", default="low-025-rgbd", choices=["low-025-rgbd", "low-019", "tall-060", "fsp"], help="robot camera profile")
    ap.add_argument("--profiles", default=None, help="camera profiles from camera_profiles.json, e.g. ugv-a,ugv-b,sweep (weights: ugv-a:2); overrides --cam")
    ap.add_argument("--no-pairs", action="store_true", help="skip before/after change pairs (faster)")
    ap.add_argument("--overview", action="store_true", help="capture the overview camera instead of the robot camera")
    ap.add_argument("--size", default="1280x720", help="image size; 1280x720 matches the RGB-D camera's 16:9 stream")
    ap.add_argument("--workers", type=int, default=1, help="browser pages rendering in parallel")
    ap.add_argument("--gl", default="default", choices=list(GL), help="graphics backend for Chrome")
    ap.add_argument("--chrome", default=None, help="path to a Chrome binary (default: Playwright's Chromium)")
    ap.add_argument("--dataset-id", default="fsp/patrol-synth-v1", help="card to update on the hub when HJ_URL is set")
    ap.add_argument("--v6-extras", action="store_true", help="also draw a person lying down and left suitcases and handbags (own seeded stream; needs a simulator build that has them: serve simulator/dist and pass --url)")
    a = ap.parse_args()
    from playwright.async_api import async_playwright
    os.makedirs(a.out, exist_ok=True)
    cfg = cameras.load()
    if a.profiles:
        prof = []
        for part in a.profiles.split(","):
            n, _, wt = part.partition(":")
            cameras.sample(n, "x", 0, cfg)   # fails early on an unknown name
            prof += [n] * max(1, int(wt or 1))
        pick = lambda site, sd: prof[int(hashlib.sha256(f"{site}|{sd}".encode()).hexdigest()[:8], 16) % len(prof)]
    else:
        pick = lambda site, sd: a.cam
    def camera_for(site, sd):
        n = pick(site, sd)
        if n in cfg["profiles"]:
            c = cameras.sample(n, site, sd, cfg)
            if not a.profiles:
                c["size"] = a.size   # the old single-camera mode keeps --size
        else:   # a simulator profile that has no entry in camera_profiles.json (fsp, low-019, tall-060)
            c = {"profile": n, "builtin": True, "size": a.size, "h": cameras.LEGACY.get(n, (n, None))[1], "hfov": None, "status": "assumed (simulator built-in)"}
        return c
    SIM_BUILD = sim_build(a.url); print(f"simulator build {SIM_BUILD[:12] if SIM_BUILD else 'unknown'} ({a.url})")
    todo = [(s, sd) for s in a.sites.split(",") for sd in seeds(a.seeds)]
    todo = [(s, sd, camera_for(s, sd)) for s, sd in todo]
    def current(t):
        """An existing capture is reused only if it was rendered with this camera and this simulator generation.
        A changed profile (lens, look, height, jitter) or a newer simulator re-renders it instead of silently reusing it."""
        z = os.path.join(a.out, f"fsp-dataset-{t[0]}-seed{t[1]}-{t[2]['profile']}.zip")
        if not os.path.exists(z):
            return False
        try:
            side = json.load(open(z + ".cam.json"))
        except (OSError, ValueError):
            return t[2]["builtin"] and SIM_GEN == 1   # legacy fixed-camera captures had no sidecar
        want = {k: v for k, v in t[2].items() if k not in ("builtin", "status")}
        have = {k: v for k, v in (side.get("camera") or {}).items() if k != "status"}
        return side.get("sim_gen", 1) == SIM_GEN and have == want and bool(side.get("v6_extras")) == bool(a.v6_extras)
    stale = [t for t in todo if os.path.exists(os.path.join(a.out, f"fsp-dataset-{t[0]}-seed{t[1]}-{t[2]['profile']}.zip")) and not current(t)]
    if stale:
        print(f"re-rendering {len(stale)} captures made with an older camera profile or simulator", flush=True)
    todo = [t for t in todo if not current(t)]
    todo.sort(key=lambda t: t[2]["size"])   # fewer viewport changes
    w, h = map(int, (todo[0][2]["size"] if todo else a.size).split("x"))
    print(f"{len(todo)} captures to make, {a.frames} frames each, camera {a.profiles or a.cam} -> {a.out}")
    stats = {"done": 0, "t0": time.time()}
    q = asyncio.Queue()
    for t in todo:
        q.put_nowait(t)

    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=a.chrome, args=GL[a.gl])

        async def open_page():
            page = await b.new_page(viewport={"width": w, "height": h})
            page.on("pageerror", lambda e: print("[page]", e, file=sys.stderr))
            await page.goto(a.url)
            await page.wait_for_function("window.fspBatch && window.fspBatch.version >= 2", timeout=240000)
            if not await page.evaluate("!!document.createElement('canvas').getContext('webgl2')"):
                raise SystemExit(f"no WebGL2 with --gl {a.gl}")
            beats = {}
            for bt in await page.evaluate("fspBatch.beats()"):
                beats.setdefault(bt["site"], []).append(bt["id"])
            return page, beats

        async def worker(k):
            page, beats = await open_page()
            if k == 0:
                print(f"renderer ({a.gl}):", await page.evaluate("(() => { const g = document.createElement('canvas').getContext('webgl2'); const e = g && g.getExtension('WEBGL_debug_renderer_info'); return e ? g.getParameter(e.UNMASKED_RENDERER_WEBGL) : 'unknown'; })()"))
            size = f"{w}x{h}"
            while not q.empty():
                site, sd, cam = q.get_nowait()
                if cam["size"] != size:
                    cw, ch = map(int, cam["size"].split("x"))
                    await page.set_viewport_size({"width": cw, "height": ch}); size = cam["size"]
                    await page.wait_for_timeout(500)
                cam_name = cameras.sim_name(cam)
                if not cam["builtin"]:
                    sim_cam = cameras.to_sim(cam)
                    await page.evaluate("([n, c]) => { fspBatch.cams[n] = c; }", [cam_name, sim_cam])
                else:
                    sim_cam = await page.evaluate("n => fspBatch.cams[n] || null", cam_name)
                if site not in beats:
                    print(f"unknown site {site}; known: {', '.join(beats)}"); continue
                name = os.path.join(a.out, f"fsp-dataset-{site}-seed{sd}-{cam['profile']}.zip")
                beat = beats[site][sd % len(beats[site])]          # vary the patrol moment as well as the seed
                for attempt in range(2):
                    try:
                        r = await page.evaluate("o => fspBatch.capture(o)", {"beat": beat, "seed": sd, "frames": a.frames, "pairs": not a.no_pairs,
                                                                               "robot": not a.overview, "cam": cam_name, "extras": bool(a.v6_extras)})
                        break
                    except Exception as e:
                        print(f"[retry] {site} seed {sd}: {str(e)[:160]}", file=sys.stderr)
                        try:
                            await page.close()
                        except Exception:
                            pass
                        page, beats = await open_page(); size = f"{w}x{h}"
                        if cam["size"] != size:
                            cw, ch = map(int, cam["size"].split("x"))
                            await page.set_viewport_size({"width": cw, "height": ch}); size = cam["size"]
                        if not cam["builtin"]:
                            await page.evaluate("([n, c]) => { fspBatch.cams[n] = c; }", [cam_name, sim_cam])
                else:
                    continue
                data = base64.b64decode(r["b64"])
                with open(name + ".part", "wb") as f:
                    f.write(data)
                side = {"schema": "fsp.capture-camera/0.1", "file": os.path.basename(name), "sha256": hashlib.sha256(data).hexdigest(), "bytes": len(data),
                        "site": site, "seed": sd, "beat": beat, "frames": a.frames, "camera": {k: v for k, v in cam.items() if k != "builtin"},
                        "sim_camera": sim_cam, "sim_camera_name": cam_name, "sim_gen": SIM_GEN, "sim_build_sha256": SIM_BUILD, "sim_url": a.url, "gl": a.gl, "v6_extras": bool(a.v6_extras), "source": "synthetic",
                        "made": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}
                with open(name + ".cam.json", "w") as f:
                    json.dump(side, f, indent=1)
                os.replace(name + ".part", name)
                stats["done"] += 1
                el = time.time() - stats["t0"]
                left = len(todo) - stats["done"]
                print(f"{site} seed {sd}: {len(data) / 1e6:.1f} MB · {el / stats['done']:.0f} s per capture overall · ~{left * el / stats['done'] / 60:.0f} min left")
            await page.close()

        await asyncio.gather(*(worker(k) for k in range(max(1, a.workers))))
        await b.close()

    lines = []   # manifest of everything in the folder, old captures included (their camera is read from the file name)
    for f in sorted(os.listdir(a.out)):
        if f.endswith(".zip"):
            p_ = os.path.join(a.out, f)
            if os.path.exists(p_ + ".cam.json"):
                lines.append(json.load(open(p_ + ".cam.json")))
            else:
                lines.append({"file": f, "camera": cameras.from_filename(f[:-4]), "source": "synthetic"})
    with open(os.path.join(a.out, "manifest.jsonl"), "w") as f:
        f.writelines(json.dumps(x) + "\n" for x in lines)
    print(f"manifest: {len(lines)} captures -> {os.path.join(a.out, 'manifest.jsonl')}")

    if os.environ.get("HJ_URL") and os.environ.get("HJ_RUNNER_TOKEN"):
        sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "runner"))
        from hj import Hub
        zips = [f for f in os.listdir(a.out) if f.endswith(".zip")]
        sites = sorted({f.split("-")[2] for f in zips if f.startswith("fsp-dataset-")})
        Hub().publish("dataset", a.dataset_id, "Patrol synthetic v1", {
            "source": "synthetic", "renderer": "FSP browser simulator (three.js)", "captures": len(zips), "frames_per_capture": a.frames,
            "frames": len(zips) * a.frames, "sites": sites, "camera": a.profiles or a.cam, "image_size": "per profile" if a.profiles else a.size,
            "camera_profiles": sorted({x["camera"].get("profile") for x in lines}), "manifest": "manifest.jsonl (per-capture SHA-256 and camera)",
            "classes": ["person", "vehicle", "robot", "clutter", "animal", "anomaly", "fence_damage"],
            "labels": "exact (rendered): boxes, instance and semantic masks, depth, LiDAR points",
            "conditions": "seeded: day, dusk, night x clear, rain, fog, plus lens rain, dirt and LED flicker", "licence": "internal"},
            summary=f"{len(zips) * a.frames} synthetic (SIM) patrol frames from small ground robot cameras, exact labels.")
        print(f"[hub] dataset card {a.dataset_id} updated")


if __name__ == "__main__":
    asyncio.run(main())
