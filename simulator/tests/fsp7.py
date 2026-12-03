import asyncio, os, sys, json, zipfile, subprocess, shutil
import websockets
from playwright.async_api import async_playwright
ROOT = '/home/claude/fsp/node_modules'; OUT = '/home/claude/fsp/shots'; os.makedirs(OUT, exist_ok=True)
ROSLOG = {'ops': [], 'pubs': {}, 'sample': {}}
async def rosbridge(ws):
    async for m in ws:
        o = json.loads(m); ROSLOG['ops'].append(o['op'])
        if o['op'] == 'publish':
            ROSLOG['pubs'][o['topic']] = ROSLOG['pubs'].get(o['topic'], 0) + 1
            if o['topic'] not in ROSLOG['sample']: ROSLOG['sample'][o['topic']] = o['msg']
        if o['op'] in ('advertise', 'subscribe'): ROSLOG.setdefault(o['op'], []).append((o['topic'], o['type']))
async def main():
    srv = await websockets.serve(rosbridge, 'localhost', 9090)
    site = sys.argv[1] if len(sys.argv) > 1 else 'port-1'; pov = len(sys.argv) > 2 and sys.argv[2] == 'pov'; seed = int(sys.argv[3]) if len(sys.argv) > 3 else 4242
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
        ctx = await b.new_context(viewport={'width': 1440, 'height': 900}, accept_downloads=True)
        async def handle(route):
            u = route.request.url
            path = os.path.join(ROOT, 'three-mesh-bvh', u.split('three-mesh-bvh@0.8.3/')[1]) if 'three-mesh-bvh@' in u else os.path.join(ROOT, 'three', u.split('three@0.170.0/')[1])
            await route.fulfill(path=path, content_type='application/javascript', headers={'access-control-allow-origin': '*'})
        await ctx.route('https://cdn.jsdelivr.net/npm/**', handle)
        await ctx.route('https://fonts.googleapis.com/**', lambda r: r.fulfill(body='', content_type='text/css'))
        page = await ctx.new_page(); errs = []
        page.on('pageerror', lambda e: errs.append(f'PAGEERROR: {e}'))
        page.on('console', lambda m: errs.append(f'{m.type}: {m.text}') if m.type == 'error' else None)
        await page.goto(f'http://localhost:8766/index.html#{site}'); await page.wait_for_timeout(9000)
        await page.evaluate("location.hash='plan'"); await page.wait_for_timeout(2500)
        await page.wait_for_timeout(3000); await page.evaluate(f"(() => {{ const i = document.querySelector('#plan .tr .brow input'); i.value = '{seed}'; document.querySelector('#plan .tr .brow button').click(); }})()"); await page.wait_for_timeout(3000)
        print('DR', await page.evaluate("__fsp.ev('JSON.stringify({seed: DR.seed, n: DR.dyn.length, animals: DR.animals.length, changes: DR.changes.map(c => c.kind), tod: todName, weather})')"))
        await page.evaluate("document.querySelector('#plan .tr').scrollIntoView({block:'center'})"); await page.wait_for_timeout(800); await page.screenshot(path=f'{OUT}/v7-train-card.png')
        await page.evaluate("(() => { const i = document.querySelector('#plan .console .brow input'); i.value = 'ws://localhost:9090'; document.querySelector('#plan .console .brow button').click(); })()"); await page.wait_for_timeout(5000)
        await page.evaluate(f"location.hash='{site}'"); await page.wait_for_timeout(4000)
        if pov: await page.evaluate("__fsp.ev('setPOV(true)')"); await page.wait_for_timeout(3000)
        await page.screenshot(path=f'{OUT}/v7-scene-{site}{"-pov" if pov else ""}.png')
        await page.evaluate("__fsp.ev('GT.frames = 2; GT.pairs = true; gtCapture()')")
        for i in range(120):
            await page.wait_for_timeout(2000)
            st = await page.evaluate("__fsp.ev('JSON.stringify({busy: GT.busy, has: !!GT.blob, name: GT.name, prog: GT.prog})')")
            if '"has":true' in st or '"busy":false' in st: break
        print('GT', st)
        n = await page.evaluate("__fsp.ev('GT.name')")
        if not n:
            print('\n'.join(errs)[:3000]); await b.close(); srv.close(); return
        async with page.expect_download() as d:
            await page.evaluate("__fsp.ev('saveFile(GT.name, GT.blob)')")
        dl = await d.value; dst = f'/home/claude/fsp/shots/{n}'; await dl.save_as(dst); print('zip', dst, os.path.getsize(dst))
        print('ROS pubs', ROSLOG['pubs'])
        for t in ['/fsp/ugv1/scan', '/fsp/ugv1/fix', '/fsp/ugv1/odom', '/tf']:
            s = ROSLOG['sample'].get(t)
            if s: print(t, json.dumps(s)[:300])
        print('\n'.join(e for e in errs if 'GPU stall' not in e and 'GL Driver' not in e)[:3000] or 'NO ERRORS')
        await b.close()
    srv.close()
asyncio.run(main())
