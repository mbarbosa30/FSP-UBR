"""Generate FSP training data without clicking: drives the simulator's batch API in a headless browser.

    pip install playwright && python -m playwright install chromium
    python make_dataset.py --out ~/fsp-data --sites port,energy,forest,airbase --seeds 1-200 --frames 8

Each (site, seed) becomes one zip, exactly what the Training data card saves: RGB, depth, masks, boxes, LiDAR, the
scenario and the episode. Runs anywhere with Chrome; a machine with a GPU (a Mac, the DGX) is much faster than a
software renderer. Already-written zips are skipped, so the command can be stopped and resumed.
"""
import argparse, asyncio, base64, os, sys, time


def seeds(spec):
    out = []
    for part in spec.split(","):
        a, _, b = part.partition("-")
        out += list(range(int(a), int(b or a) + 1))
    return out


async def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--url", default="https://fsp-ubr.marco-149.workers.dev/sim/")
    ap.add_argument("--out", default="fsp-data")
    ap.add_argument("--sites", default="port,energy,forest,airbase,lab")
    ap.add_argument("--seeds", default="1-20")
    ap.add_argument("--frames", type=int, default=8)
    ap.add_argument("--no-pairs", action="store_true", help="skip before/after change pairs (faster)")
    ap.add_argument("--overview", action="store_true", help="capture the overview camera instead of the robot camera")
    ap.add_argument("--size", default="1280x800")
    ap.add_argument("--chrome", default=None, help="path to a Chrome binary (default: Playwright's Chromium)")
    a = ap.parse_args()
    from playwright.async_api import async_playwright
    os.makedirs(a.out, exist_ok=True)
    w, h = map(int, a.size.split("x"))
    async with async_playwright() as p:
        args = ["--ignore-gpu-blocklist", "--enable-gpu-rasterization", "--use-angle=default"]
        b = await p.chromium.launch(executable_path=a.chrome, args=args)
        page = await b.new_page(viewport={"width": w, "height": h})
        page.on("pageerror", lambda e: print("[page]", e, file=sys.stderr))
        await page.goto(a.url)
        await page.wait_for_function("window.fspBatch && window.fspBatch.version >= 1", timeout=180000)
        beats = await page.evaluate("fspBatch.beats()")
        first = {}
        for bt in beats:
            first.setdefault(bt["site"], bt["id"])
        todo = [(s, sd) for s in a.sites.split(",") for sd in seeds(a.seeds)]
        print(f"{len(todo)} captures, {a.frames} frames each -> {a.out}")
        t0, done = time.time(), 0
        for site, sd in todo:
            if site not in first:
                print(f"unknown site {site}; known: {', '.join(first)}"); continue
            name = os.path.join(a.out, f"fsp-dataset-{site}-seed{sd}.zip")
            if os.path.exists(name):
                continue
            r = await page.evaluate("o => fspBatch.capture(o)", {"beat": first[site], "seed": sd, "frames": a.frames,
                                                                   "pairs": not a.no_pairs, "robot": not a.overview})
            data = base64.b64decode(r["b64"])
            with open(name + ".part", "wb") as f:
                f.write(data)
            os.replace(name + ".part", name)
            done += 1
            rate = (time.time() - t0) / done
            print(f"{site} seed {sd}: {len(data) / 1e6:.1f} MB · {rate:.0f} s per capture")
        await b.close()


if __name__ == "__main__":
    asyncio.run(main())
