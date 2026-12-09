// Round-13 hub regression test: run from the repo root as `node worker/test_hub_r13.mjs`.
// The shared design system, enforced: one night-first token set in web/assets/fsp.css,
// imported by every main page; no per-page accent colours; no literal <table> left in
// web/; every main page a dashboard with real data. No browser, no network: file
// assertions plus running the shipped labModelBars() on sample data.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
const read = p => readFileSync(p, 'utf8');
const fspCss = read('web/assets/fsp.css');
const hubCss = read('web/hub/hub.css');
const hubJs = read('web/hub/hub.js');
const labJs = read('web/hub/lab.js');
const rpJs = read('web/hub/runpage.js');
const evJs = read('web/hub/evidence.js');
const simJs = read('web/sim/main.js');
const simHtml = read('web/sim/index.html');
let pass = 0, fail = 0;
const ok = (name, cond) => { if (cond) { pass++; console.log('ok   ' + name); } else { fail++; console.log('FAIL ' + name); } };

// 1 · The shared system: one night-first token set, one grotesk + one mono,
// one 1200px column, one gutter, one pill language, one empty-state language.
ok('fsp.css defines the signal orange token', /--sig:#ff6a2b/.test(fspCss));
ok('fsp.css defines the mint token', /--mint:#9fd8b8/.test(fspCss));
ok('fsp.css defines the mono (IBM Plex Mono)', fspCss.includes("--fm:'IBM Plex Mono'"));
ok('fsp.css defines one 1200px column', fspCss.includes('--wrap:1200px') || fspCss.includes('--w:1200px'));
ok('fsp.css defines one gutter', fspCss.includes('--gut:clamp(20px,4vw,48px)'));
ok('fsp.css defines the shared pill language', fspCss.includes('.ds-pill') && fspCss.includes('.ds-pill.is-live') && fspCss.includes('.ds-pill.is-stalled') && fspCss.includes('.ds-pill.is-failed'));
ok('fsp.css defines the honest empty state (never a bare dash)', fspCss.includes('.ds-empty') && fspCss.includes('.ds-empty .ds-no'));
ok('fsp.css defines the table replacement, bars with whiskers, and the site diagram', fspCss.includes('.ds-rows') && fspCss.includes('.ds-bar') && fspCss.includes('.ds-site') && fspCss.includes('.ds-kpi'));

// 2 · Every main page imports the shared system, fsp.css before its own CSS.
const pages = ['web/index.html', 'web/hub/index.html', 'web/system/index.html', 'web/field/index.html', 'web/field/spec/index.html', 'web/sim/index.html', 'web/ubr/brief/index.html', 'web/ubr/index.html', 'web/ubr/compare/index.html'];
for (const p of pages) ok(`${p} imports the shared system`, read(p).includes('href="/assets/fsp.css"'));
ok('hub loads fsp.css before hub.css', read('web/hub/index.html').indexOf('/assets/fsp.css') < read('web/hub/index.html').indexOf('hub.css'));

// 3 · No literal <table> anywhere in web/.
const webFiles = [];
(function walk(d) { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else if (/\.(html|js|css)$/.test(f)) webFiles.push(p); } })('web');
ok('no literal <table> remains in web/', webFiles.every(p => !read(p).includes('<table')));

// 4 · hub.css: night-first root, day the opt-in, no hex outside the token
// definitions (and the one white-on-signal exception, .btn.a).
ok('hub.css :root is the night palette', /:root\{color-scheme:dark;--bg:#0d1110/.test(hubCss));
ok('hub.css keeps day as the explicit opt-in', hubCss.includes('[data-theme=day]{color-scheme:light'));
const nonTokenHex = hubCss.split('\n').filter(l => !/^\s*(:root|\[data-theme|\.rp\{)/.test(l) && /#[0-9a-fA-F]{3,6}\b/.test(l));
ok('hub.css has no hex literal outside token definitions except white on signal', nonTokenHex.length === 1 && nonTokenHex[0].includes('.btn.a') && nonTokenHex[0].includes('#fff'));

// 5 · JS palettes: orange first, mint second, no blue/green/amber literal accents.
ok('hub.js chart palette starts signal orange, mint second', hubJs.includes("const C = ['#ff6a2b', '#9fd8b8'"));
ok('runpage RPC is signal orange / mint', rpJs.includes("cob: '#ff6a2b'") && rpJs.includes("em: '#9fd8b8'"));
ok('lab frontier palette starts signal orange', labJs.includes("'#ff6a2b','#9fd8b8','#eceee9','#f2b04d','#ff8a7a'"));
const staleAccent = ['#1d4ed8', '#2f5fd0', '#376ee6', '#2563eb', '#c2410c', '#2e7d4f', '#b7791f', '#b8453a', '#ee4b0f'];
const hubJsFiles = readdirSync('web/hub').filter(f => f.endsWith('.js'));
ok('no stale blue/green/amber accent literal remains in hub JS (sky fills excepted)', hubJsFiles.every(f => {
  const s = read('web/hub/' + f);
  return staleAccent.every(h => !s.includes(h));
}));

// 6 · Lab: whiskers still only where stored, plus the Jetson panel.
const extractFn = (src, marker) => { const a = src.indexOf(marker); if (a < 0) throw new Error('not found: ' + marker);
  let i = src.indexOf('{', a), depth = 0; for (; i < src.length; i++) { const c = src[i]; if (c === '{') depth++; else if (c === '}') { depth--; if (depth === 0) return src.slice(a, i + 1); } } throw new Error('unbalanced: ' + marker); };
const labModelBars = new Function(extractFn(labJs, 'function labModelBars(list)') + '\nreturn labModelBars;')();
const bars = labModelBars([
  { id: 'm-a', name: 'patrol-det-b-cams', map50: 0.923, ci: [0.889, 0.956], latency: 21.5, sha: 'c403da4a0ba1', scorer: 3 },
  { id: 'm-b', name: 'patrol-det-first', map50: 0.419, ci: null, latency: 19.1, sha: 'c403da4a0ba1', scorer: null },
]);
ok('v7 model bar carries its stored 0.889–0.956 whisker', bars.includes('0.889') || (bars.match(/class="ml-bar-ci"/g) || []).length === 1);
ok('model without an interval still says why', bars.includes('(no interval stored — scored before intervals were recorded)'));
ok('Lab has a Jetson panel with the honest not-measured state', labJs.includes('Jetson latency') && labJs.includes('Not measured on the robot yet'));

// 7 · Every main page is a dashboard on real data.
ok('Runs page adds archive analytics (status mix + duration)', evJs.includes('The archive, at a glance') && evJs.includes('Runs by status') && evJs.includes('Runs by duration'));
ok('Watch page adds a per-class detections chart', hubJs.includes('Detections by class'));
ok('Field page adds the S01 site diagram with an honest empty state', evJs.includes('S01 from above') && evJs.includes('No rover has reported yet'));
ok('Field landing page adds a live S01 strip from /api/runs', read('web/field/index.html').includes('field-live') && read('web/field/index.html').includes("fetch('/api/runs')"));
ok('System page adds a live health dashboard from /api/summary', read('web/system/index.html').includes('Health tonight') && read('web/system/index.html').includes("fetch('/api/summary')"));
ok('Sim planner options and families are charts, not tables', simJs.includes('optCards') && simJs.includes('famRows') && !simJs.includes('<table'));
ok('Sim toolbar wraps instead of running off the edge', simHtml.includes('#view{position:fixed;right:20px;bottom:20px;display:flex;gap:8px;align-items:center;flex-wrap:wrap'));

// 8 · What PR #14–#18 proved live stays proved: current-run-first home,
// in-hub #/story, child navigation without a hard refresh.
const nextJs = read('web/hub/next.js');
ok('home still numbers 01 Tonight / 02 / 03 / 04 in order', ['01 · Tonight', '02 · What happened', '03 · What we learned', '04 · Models'].every(x => nextJs.includes(x)));
ok('#/story still renders in-hub', hubJs.includes("else if (a === 'story') html = await nxStory();"));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
