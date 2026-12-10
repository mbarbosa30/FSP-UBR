// Round-10 hub regression test: run from the repo root as `node worker/test_hub_r10.mjs`.
// Lab bars on the live path, an always-present 03 on home, the in-hub story
// route, parent heartbeats forwarded from the child runs, detector tiles in the
// live section, and a router that never lets a stale render overwrite a
// navigation. No browser, no network: code assertions plus running the shipped
// labModelBars() on sample models.
import { readFileSync } from 'node:fs';
const hubJs = readFileSync('web/hub/hub.js', 'utf8');
const labJs = readFileSync('web/hub/lab.js', 'utf8');
const nextJs = readFileSync('web/hub/next.js', 'utf8');
const rpJs = readFileSync('web/hub/runpage.js', 'utf8');
const storyJs = readFileSync('web/hub/story.js', 'utf8');
const v4Js = readFileSync('web/hub/v4.js', 'utf8');
const indexHtml = readFileSync('web/hub/index.html', 'utf8');
const fspJs = readFileSync('web/assets/fsp.js', 'utf8');
const css = readFileSync('web/hub/hub.css', 'utf8');
const pipePy = readFileSync('gym/pipeline.py', 'utf8');
const trainPy = readFileSync('gym/train_detector.py', 'utf8');
const patrolPy = readFileSync('fsp_patrol/train.py', 'utf8');
let pass = 0, fail = 0;
const ok = (name, cond) => { if (cond) { pass++; console.log('ok   ' + name); } else { fail++; console.log('FAIL ' + name); } };

// 1 · Lab bars: the bar colour comes from the stylesheet, never from a var()
// presentation attribute (the one mark whose visibility depended on it), and
// the live path — not just the unit test — calls labModelBars and inserts it.
ok('Lab bars have no var() presentation attribute for fill', !labJs.includes('fill="var(--sig)"'));
ok('Lab whiskers have no var() presentation attribute for stroke', !labJs.includes('stroke="var(--ink)"'));
ok('bar fill is a stylesheet rule', /\.ml-bar\{fill:var\(--sig\)\}/.test(css));
ok('whisker stroke is a stylesheet rule', /\.ml-bar-ci\{stroke:var\(--ink\)/.test(css));
ok('live Lab path calls labModelBars on the shown models', labJs.includes('labModelBars(shown)'));
ok('live Lab path inserts the bars in Scored candidates', labJs.includes('${modelBars}') && labJs.indexOf('${modelBars}') > labJs.indexOf('Scored candidates'));
ok('bars render from mAP50 even with no interval stored', labJs.includes('mm.map50 * 100') && labJs.includes('mm.ci ? `<line'));

// Run the shipped labModelBars() on sample models: bars scale, whisker only
// where the score stored an interval, nothing invented, fill from the class.
const extractFn = (src, marker) => { const a = src.indexOf(marker); if (a < 0) throw new Error('not found: ' + marker);
  let i = src.indexOf('{', a), depth = 0; for (; i < src.length; i++) { const c = src[i]; if (c === '{') depth++; else if (c === '}') { depth--; if (depth === 0) return src.slice(a, i + 1); } } throw new Error('unbalanced: ' + marker); };
const labModelBars = new Function(extractFn(labJs, 'function labModelBars(list)') + '\nreturn labModelBars;')();
const bars = labModelBars([
  { id: 'm-a', name: 'patrol-det-b-cams', map50: 0.907, ci: [0.88, 0.92], latency: 21.5, sha: '35b657f8a0', scorer: 3 },
  { id: 'm-b', name: 'patrol-det-first', map50: 0.419, ci: null, latency: 19.1, sha: '35b657f8a0', scorer: null },
]);
ok('bars render as SVG with one bar per model', bars.includes('<svg class="ml-bars"') && (bars.match(/class="ml-bar"/g) || []).length === 2);
ok('bar rects carry no fill attribute', !bars.includes('fill="var(--sig)"') && !/<rect class="ml-bar"[^>]*fill=/.test(bars));
ok('better model has a wider bar', (() => { const w = [...bars.matchAll(/<rect class="ml-bar"[^>]*width="([\d.]+)"/g)].map(m => +m[1]); return w.length === 2 && w[0] > w[1]; })());
ok('CI whisker only on the model that stored one', (bars.match(/class="ml-bar-ci"/g) || []).length === 1 && (bars.match(/class="ml-bar-ci-cap"/g) || []).length === 2);
ok('model without an interval still gets a bar, honestly labelled', bars.includes('41.9%') && bars.includes('(no interval stored — scored before intervals were recorded)'));

// 2 · Home always has 03 What we learned: twin and slope are conditional, so
// a live run had no 03 section at all until patrol posts. The fallback says
// what tonight has learned so far, from the live race series.
ok('home falls back to what was learned so far when twin and slope are absent', nextJs.includes("const learned03 = (twin03 || slope03) ? twin03 + slope03 : (typeof v4LearnedSoFar === 'function' ? v4LearnedSoFar(D) : '')"));
ok('home renders the 03 fallback instead of the bare twin+slope', nextJs.includes('${learned03Safe}') && !nextJs.includes('${nxTwin(D.pat)}${v4Slope(D)}'));
ok('fallback is a 03 section with live so-far numbers', v4Js.includes('function v4LearnedSoFar(D)') && v4Js.includes('03 · What we learned') && v4Js.includes('What tonight has learned so far'));
ok('fallback reads the race series, never invents', v4Js.includes("rpSer(det, 'val/map50'") && v4Js.includes('best of ${v50.length}'));

// 2 · #/story renders the real story inside the hub: vFullRun was dead code,
// the router had no story case and the nav left the hub for the main site.
ok('legacy Hub Story opens the UBR case', hubJs.includes("else if (a === 'story') { location.replace('/story/'); return; }"));
ok('nxStory picks the current pipeline run and renders its chapters', storyJs.includes('async function nxStory()') && storyJs.includes('return vFullRun(r);'));
ok('hub carries the shared nav; Runs stays inside the hub', indexHtml.includes('data-fsp-nav') && fspJs.includes("['runs', 'Runs', '#/runs', '/hub/#/runs']"));
ok('footer links to recorded evidence and System', indexHtml.includes('<a href="#/evidence">Recorded evidence</a>') && indexHtml.includes('<a href="/system/">System</a>'));

// 3 · Parent heartbeat forwarding: the pipeline forwards a child beat, the
// detector forwards every epoch, the patrol forwards every iteration and its
// validation beat. The parent's progress counts finished stages plus the
// child's fraction of the current stage.
ok('pipeline forwards a child beat to the parent run', pipePy.includes('def forward_heartbeat(') && pipePy.includes('def stage_progress('));
ok('forwarded progress counts finished stages plus the child fraction', pipePy.includes('(done + frac) / max(1, len(order))'));
ok('forwarding is throttled and never raises', pipePy.includes('_FORWARD_LAST') && pipePy.includes('parent heartbeat skipped'));
ok('detector forwards each epoch to the parent', trainPy.includes('forward_parent("train"') && trainPy.includes('epoch=ep'));
ok('patrol forwards each iteration to the parent', patrolPy.includes('_forward_parent("patrol", (it + 1) / max(1, a.iters)'));
ok('patrol forwards its validation beat immediately', patrolPy.includes('_forward_parent("patrol", (it + 1) / max(1, a.iters), force=True'));

// 4 · Live section surfaces the detector child: its metrics and log line are
// merged in, the tiles follow the live stage, and the child run is linked.
ok('live section merges the detector live metrics', rpJs.includes('...((det && det.live_metrics) || {})'));
ok('live section shows detector tiles during train', rpJs.includes("const isTrain = curStage === 'train'") && rpJs.includes('Validation mAP50') && rpJs.includes('Best so far'));
ok('live section links to the live child run', rpJs.includes('Eyes detector training &rarr;') && rpJs.includes("href=\"#/run/${rpEsc(det.id)}\""));
ok('log tail merges the child lines without duplicating the forwarded one', rpJs.includes('[...new Set([r.log_tail, det?.log_tail, pat?.log_tail]'));

// 5 · Router: a render owns the page only if the hash is unchanged since it
// started and no newer render began; a navigation drops the API cache, so the
// new page never paints from another run's cached responses.
ok('render takes a sequence number and the starting hash', hubJs.includes('let RENDER_SEQ = 0;') && hubJs.includes('const seq = ++RENDER_SEQ;') && hubJs.includes('const h0 = location.hash;'));
ok('a superseded render returns before touching the DOM', hubJs.includes('if (location.hash !== h0 || seq !== RENDER_SEQ) return;'));
ok('a superseded render never paints its error either', hubJs.includes("} catch (e) { if (location.hash !== h0 || seq !== RENDER_SEQ) return;"));
ok('navigation clears the API cache', hubJs.includes('if (top) for (const k in cache) delete cache[k];'));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
