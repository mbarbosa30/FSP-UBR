import asyncio, os, sys, json
from playwright.async_api import async_playwright
ROOT = '/home/claude/fsp/node_modules'; OUT = '/home/claude/fsp/shots'
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
        ctx = await b.new_context(viewport={'width': 1440, 'height': 900})
        async def handle(route):
            u = route.request.url
            path = os.path.join(ROOT, 'three-mesh-bvh', u.split('three-mesh-bvh@0.8.3/')[1]) if 'three-mesh-bvh@' in u else os.path.join(ROOT, 'three', u.split('three@0.170.0/')[1])
            await route.fulfill(path=path, content_type='application/javascript', headers={'access-control-allow-origin': '*'})
        await ctx.route('https://cdn.jsdelivr.net/npm/**', handle)
        page = await ctx.new_page(); errs = []
        page.on('pageerror', lambda e: errs.append(f'PAGEERROR: {e}'))
        for site in sys.argv[1].split(','):
            await page.goto(f'http://localhost:8766/index.html#{site}'); await page.wait_for_timeout(9000)
            if site.startswith('airbase'):
                await page.evaluate("__fsp.ev('SCN.airbase.jam.mode = \"jam\"')")
            await page.wait_for_timeout(4000)
            for k in range(4):
                await page.evaluate("js => __fsp.ev(js)", "(() => { for (let i = 0; i < 3; i++) { simT += .5; LINK.t = .6; linkTick(0); } return 1; })()"); await page.wait_for_timeout(800)
            print(site, await page.evaluate("__fsp.ev('JSON.stringify(Object.fromEntries(Object.entries(LINK.st).map(([k, L]) => [k, {rssi: +L.rssi.toFixed(1), sinr: +L.sinr.toFixed(1), mbps: L.mbps, tier: L.tier, path: L.path, via: L.via, ob: L.ob, d: +L.d.toFixed(0), q: +L.queue_kb.toFixed(1), jam: L.jammed}])))')"))
            await page.evaluate("location.hash='plan'"); await page.wait_for_timeout(2500)
            await page.evaluate("document.querySelector('#plan .lk .brow button').click(); document.querySelector('#plan .lk .brow input').click()"); await page.wait_for_timeout(5000)
            await page.evaluate("document.querySelector('#plan .lk').scrollIntoView({block:'center'})"); await page.wait_for_timeout(800)
            await page.screenshot(path=f'{OUT}/v9-link-card-{site}.png')
            await page.evaluate(f"location.hash='{site}'"); await page.wait_for_timeout(3500)
            await page.screenshot(path=f'{OUT}/v9-link-scene-{site}.png')
            print('events', await page.evaluate("__fsp.ev('JSON.stringify(BUS.lines.filter(l => l.kind === \"link\").slice(-4).map(l => l.text))')"))
        print(sorted(set(errs))[:6] or 'NO ERRORS'); await b.close()
asyncio.run(main())
