// Round-12 hub regression test: run from the repo root as `node worker/test_hub_r12.mjs`.
// What the post-PR-#16 live check proved still wrong, and what this round fixes:
//   1. Story hero Sees disagreed with home 03 and chapter 2: the hero showed the LAST
//      epoch's validation mAP50 while home 03 showed the BEST so far, under the same
//      "Sees" name. The hero now shows best-so-far while training (the figure home 03
//      and the run page's "Best so far" tile already show); chapter 2's number keeps
//      the latest epoch and is now labelled as such.
//   2. Hash navigation Lab -> run page did not switch the view on first click. The
//      PR #15 generation guard already drops a superseded render, but a navigation
//      whose data fetch is slow showed the old page with no sign it heard the click,
//      and a 20 s refresh tick could supersede the navigation and re-fetch the same
//      slow pages, so the switch looked stuck. A navigation now paints a loader
//      synchronously and the refresh yields while it is in flight (30 s cap).
//   3. Lab interval labels: PR #11 changed only the hover tooltips. The visible
//      text still said "(no interval stored with this score)" (model at a glance)
//      and "no interval stored" (eval detail), and the Lab bars carried no visible
//      note at all. The honest longer label is now visible everywhere it appears.
//   4. Home section 02 duplicate eyebrow: re-verified — PR #11 already removed the
//      second "02 · What happened" (timeline section); exactly one remains.
// No browser, no network: code assertions plus running the shipped labModelBars()
// and driving the shipped render() through a Lab -> run navigation.
import { readFileSync } from 'node:fs';
const hubJs = readFileSync('web/hub/hub.js', 'utf8');
const labJs = readFileSync('web/hub/lab.js', 'utf8');
const nextJs = readFileSync('web/hub/next.js', 'utf8');
const storyJs = readFileSync('web/hub/story.js', 'utf8');
const analyticsJs = readFileSync('web/hub/analytics.js', 'utf8');
let pass = 0, fail = 0;
const ok = (name, cond) => { if (cond) { pass++; console.log('ok   ' + name); } else { fail++; console.log('FAIL ' + name); } };

// 1 · One number, one meaning for Sees while training.
ok('story hero Sees is best-so-far while training, not the last epoch', storyJs.includes("v: Math.max(...v50.map(p => p[1]))") && storyJs.includes('validation mAP50, best so far over'));
ok('story hero still shows the test score once the exam exists', storyJs.includes("perc?.value != null ? { v: perc.value") && storyJs.includes('fin?.map50 != null'));
ok('chapter 2 labels its number as the latest epoch, not the headline', storyJs.includes("kn(sNum(v50.at(-1)[1]), 'validation mAP50, latest epoch'"));
ok('home 03 already shows best so far, unchanged', readFileSync('web/hub/v4.js', 'utf8').includes("row('Sees, best so far', best.toFixed(3)"));

// 2 · Router: navigation acknowledges synchronously; refresh yields mid-navigation.
ok('navigation paints a loader before the slow page fetch', hubJs.includes("if (top && !document.querySelector('#boot')) app.innerHTML = `<div class=\"empty\" role=\"status\">Loading…</div>`;"));
ok('boot loader is left alone so the watchdog still works', hubJs.includes("!document.querySelector('#boot')"));
ok('navigation owns the page until its render settles', hubJs.includes('let NAV_SEQ = 0, NAV_AT = 0;') && hubJs.includes('if (top) { NAV_SEQ = seq; NAV_AT = Date.now();') && hubJs.includes('finally { if (top && NAV_SEQ === seq) NAV_SEQ = 0; }'));
ok('interval refresh yields while a navigation is in flight, with a 30 s cap', hubJs.includes('if (NAV_SEQ && Date.now() - NAV_AT < 30000) return;'));
ok('generation guard still in place', hubJs.includes('if (location.hash !== h0 || seq !== RENDER_SEQ) return;'));

// 3 · The honest interval label is visible everywhere, not just in tooltips.
ok('model-at-a-glance uses the long visible label', hubJs.includes('(no interval stored — scored before intervals were recorded)'));
ok('eval detail uses the long visible label', analyticsJs.includes("'no interval stored — scored before intervals were recorded'"));
ok('no short visible interval label remains', !hubJs.includes('(no interval stored with this score)') && !analyticsJs.includes(": 'no interval stored';") && !(labJs.match(/\(no interval stored\)/g) || []).length);
const extractFn = (src, marker) => { const a = src.indexOf(marker); if (a < 0) throw new Error('not found: ' + marker);
  let i = src.indexOf('{', a), depth = 0; for (; i < src.length; i++) { const c = src[i]; if (c === '{') depth++; else if (c === '}') { depth--; if (depth === 0) return src.slice(a, i + 1); } } throw new Error('unbalanced: ' + marker); };
const labModelBars = new Function(extractFn(labJs, 'function labModelBars(list)') + '\nreturn labModelBars;')();
const barsNoCi = labModelBars([{ id: 'm-b', name: 'patrol-det-first', map50: 0.419, ci: null, latency: 19.1, sha: '35b657f8a0', scorer: null }]);
ok('bar chart says visibly why a bar has no whisker', barsNoCi.includes('Models without a whisker were scored before intervals were recorded — no interval stored.'));
const barsWithCi = labModelBars([{ id: 'm-a', name: 'patrol-det-b-cams', map50: 0.907, ci: [0.88, 0.92], latency: 21.5, sha: '35b657f8a0', scorer: 3 }]);
ok('bar chart with intervals carries no such note', !barsWithCi.includes('without a whisker'));
ok('frontier footnote says visibly why a point has no whisker', labJs.includes("pareto.some(m => !m.ci) ? ' Points without a whisker were scored before intervals were recorded — no interval stored.' : ''"));

// 4 · The 02 eyebrow appears exactly once on home (PR #11 removed the duplicate).
ok('home has exactly one "02 · What happened"', (nextJs.match(/02 · What happened/g) || []).length === 1);

// 2 (dynamic) · Drive the shipped render() through Lab -> run with a refresh in
// flight and an interval tick during the navigation. The view must switch to the
// run page, and the loader must appear synchronously at the click — before any
// fetch resolves. Real timers, stubbed DOM and slow page functions.
{
  const realSetTimeout = globalThis.setTimeout;
  const sleep = ms => new Promise(r => realSetTimeout(r, ms));
  let hash = '#/lab';
  const listeners = {};
  const app = { innerHTML: '', querySelectorAll: () => [], classList: { remove() {}, add() {} }, offsetWidth: 0 };
  globalThis.location = { get hash() { return hash; }, set hash(v) { hash = v; (listeners.hashchange || []).forEach(f => f()); }, replace(v) { this.hash = v; } };
  globalThis.document = {
    querySelector: s => s === '#app' ? app : s === '#tip' ? { style: {} } : s === '#mode' ? { className: '', textContent: '', title: '' } : null,
    querySelectorAll: () => [],
    addEventListener: (ev, f) => { (listeners[ev] ||= []).push(f); },
    createElement: () => ({ style: {}, classList: { add() {}, remove() {} } }),
  };
  globalThis.window = globalThis;
  globalThis.scrollTo = () => {};
  globalThis.addEventListener = (ev, f) => { (listeners[ev] ||= []).push(f); };
  const intervalFns = [];
  globalThis.setInterval = f => { intervalFns.push(f); return intervalFns.length; };
  globalThis.setTimeout = (f, ms) => { intervalFns.push(f); return intervalFns.length; };
  globalThis.clearInterval = () => {};
  globalThis.matchMedia = () => ({ matches: false });
  globalThis.sessionStorage = { getItem: () => null, setItem: () => {} };
  globalThis.nxLab = async () => { await sleep(300); return '<div class="lab">LAB PAGE</div>'; };
  globalThis.vRun = async id => { await sleep(400); return `<div class="run">RUN PAGE ${id}</div>`; };
  globalThis.nxRun = async () => '<div>HOME</div>';
  let src = hubJs.slice(hubJs.indexOf('const $ = s =>'));
  src = src.replace(/^\s*render\(true\);\s*$/m, '');   // boot call: the test drives render() itself
  eval(src + ';globalThis.__r12render = render; globalThis.__r12nav = () => NAV_SEQ;');
  const render = globalThis.__r12render;
  await render(true);   // boot on Lab
  ok('router boots on the Lab page', app.innerHTML.includes('LAB PAGE'));
  const refresh = render(false);   // 60 s Lab refresh in flight
  await sleep(100);
  location.hash = '#/run/run-ad1c2a5f';   // the click: hashchange -> render(true)
  ok('navigation shows a loader synchronously, before any fetch resolves', app.innerHTML.includes('role="status"') && app.innerHTML.includes('Loading…'));
  await sleep(100);
  intervalFns.forEach(f => f());   // a 20 s tick fires mid-navigation: must yield, not supersede
  ok('interval tick yields while the navigation is in flight', globalThis.__r12nav() !== 0);
  await sleep(1500);
  await refresh.catch(() => {});
  ok('Lab -> run navigation ends on the run page, no reload', app.innerHTML.includes('RUN PAGE run-ad1c2a5f'));
  globalThis.setTimeout = realSetTimeout;
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
