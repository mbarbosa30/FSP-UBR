import asyncio, os, sys
from playwright.async_api import async_playwright
ROOT = '/home/claude/fsp/node_modules'; OUT = '/home/claude/fsp/shots/rev'; os.makedirs(OUT, exist_ok=True)
SITES = sys.argv[1].split(','); SENS = sys.argv[2].split(','); TOD = sys.argv[3] if len(sys.argv) > 3 else ''; TAG = sys.argv[4] if len(sys.argv) > 4 else 'a'
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
        ctx = await b.new_context(viewport={'width': 1280, 'height': 800})
        async def handle(route):
            u = route.request.url
            path = os.path.join(ROOT, 'three-mesh-bvh', u.split('three-mesh-bvh@0.8.3/')[1]) if 'three-mesh-bvh@' in u else os.path.join(ROOT, 'three', u.split('three@0.170.0/')[1])
            await route.fulfill(path=path, content_type='application/javascript', headers={'access-control-allow-origin': '*'})
        await ctx.route('https://cdn.jsdelivr.net/npm/**', handle)
        page = await ctx.new_page(); errs = []
        page.on('pageerror', lambda e: errs.append(f'PAGEERROR: {e}'))
        await page.goto(f'http://localhost:8766/index.html#{SITES[0]}'); await page.wait_for_timeout(8000)
        await page.evaluate("document.body.classList.add('shot')")
        for s in SITES:
            await page.evaluate(f"location.hash='{s}'"); await page.wait_for_timeout(6000)
            if TOD: await page.evaluate(f"document.querySelector('[data-tod=\"{TOD}\"]').click()"); await page.wait_for_timeout(2500)
            for sn in SENS:
                if sn == 'pov':
                    await page.evaluate("document.querySelector('[data-sensor=\"camera\"]').click(); __fsp.ev('setPOV(true)')"); await page.wait_for_timeout(2500)
                    await page.screenshot(path=f'{OUT}/{TAG}-{s}-pov.png'); await page.evaluate("__fsp.ev('setPOV(false)')"); await page.wait_for_timeout(800)
                else:
                    await page.evaluate(f"document.querySelector('[data-sensor=\"{sn}\"]').click()"); await page.wait_for_timeout(2500)
                    await page.screenshot(path=f'{OUT}/{TAG}-{s}-{sn}.png')
            await page.evaluate("document.querySelector('[data-sensor=\"camera\"]').click()")
        print(sorted(set(errs))[:8] or 'NO ERRORS'); await b.close()
asyncio.run(main())
