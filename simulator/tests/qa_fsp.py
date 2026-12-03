import asyncio, os, sys, json
from playwright.async_api import async_playwright
from PIL import Image
sys.argv = sys.argv[:2]
exec(open('/home/claude/tests/qa.py').read().split('async def main():')[0].replace("ROOT = '/home/claude/fsp/node_modules'", "ROOT = '/home/claude/fsp/node_modules'"))
async def main():
    mode = sys.argv[1]; W, H, D = VPS[mode]
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
        ctx = await b.new_context(viewport={'width': W, 'height': H}, device_scale_factor=D, is_mobile=mode == 'phone', has_touch=mode != 'desk')
        async def handle(route):
            u = route.request.url
            path = os.path.join(ROOT, 'three-mesh-bvh', u.split('three-mesh-bvh@0.8.3/')[1]) if 'three-mesh-bvh@' in u else os.path.join(ROOT, 'three', u.split('three@0.170.0/')[1])
            await route.fulfill(path=path, content_type='application/javascript', headers={'access-control-allow-origin': '*'})
        await ctx.route('https://cdn.jsdelivr.net/npm/**', handle)
        await ctx.route('https://fonts.googleapis.com/**', lambda r: r.fulfill(body='', content_type='text/css'))
        page = await ctx.new_page(); errs = []
        page.on('pageerror', lambda e: errs.append(f'PAGEERROR: {e}'))
        await page.goto('http://localhost:8766/index.html#port-1'); await page.wait_for_timeout(10000)
        issues = []; seen = set()
        for step in ['port-1', 'energy-2', 'plan', 'plan-scroll1', 'plan-scroll2']:
            if step.startswith('plan-scroll'):
                await page.evaluate("(() => { const c = document.querySelector('#plan .card'); c.scrollTop += c.clientHeight * .9; })()"); await page.wait_for_timeout(800)
            else:
                await page.evaluate(f"location.hash='{step}'"); await page.wait_for_timeout(5000)
            shot = f'{OUT}/fsp-{mode}-{step}.png'; await page.screenshot(path=shot)
            a = await page.evaluate(AUDIT.replace("['.loop', '.concept', '.top']", "['#top']"))
            im = Image.open(shot).convert('RGB'); sx = im.width / W
            for t in a['texts']:
                c, al = rgb(t['color'])
                x0, y0 = max(0, int(t['x'] * sx)), max(0, int(t['y'] * sx)); x1, y1 = min(im.width, int((t['x'] + t['w']) * sx)), min(im.height, int((t['y'] + t['h']) * sx))
                if x1 - x0 < 2 or y1 - y0 < 2: continue
                px = list(im.crop((x0, y0, x1, y1)).resize((min(60, x1 - x0), min(30, y1 - y0))).getdata())
                px.sort(key=lambda q: abs(lum(q) - lum(c)), reverse=True); bgs = px[:max(1, len(px) * 6 // 10)]
                bg = tuple(sorted(q[k] for q in bgs)[len(bgs) // 2] for k in range(3))
                cr = ratio(c, bg); large = t['fs'] >= 24 or (t['fs'] >= 18.6 and t['fw'] >= 600); need = 3 if large else 4.5
                fl = []
                if cr < need: fl.append(f'contrast {cr:.2f}')
                if t['fs'] < 11: fl.append(f'size {t["fs"]}')
                if t['clipX']: fl.append('clipped')
                if fl and t['t'] not in seen: seen.add(t['t']); issues.append((step, t['fs'], fl, t['t'][:50]))
        for i in issues: print(i)
        print(len(issues), errs or 'NO ERRORS')
        await b.close()
asyncio.run(main())
