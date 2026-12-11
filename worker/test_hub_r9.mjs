// Round-9 hub regression test: run from the repo root as `node worker/test_hub_r9.mjs`.
// Current-run-first home, paginated Runs archive, Lab model bars. No browser, no
// network: code assertions plus running the shipped labModelBars() on sample models.
import { readFileSync, readdirSync } from 'node:fs';
const nextJs = readFileSync('web/hub/next.js', 'utf8');
const rpJs = readFileSync('web/hub/runpage.js', 'utf8');
const labJs = readFileSync('web/hub/lab.js', 'utf8');
const evJs = readFileSync('web/hub/evidence.js', 'utf8');
const v4Js = readFileSync('web/hub/v4.js', 'utf8');
const css = readFileSync('web/hub/hub.css', 'utf8');
let pass = 0, fail = 0;
const ok = (name, cond) => { if (cond) { pass++; console.log('ok   ' + name); } else { fail++; console.log('FAIL ' + name); } };

// Audit: no literal <table> anywhere in the hub renderers.
const hubFiles = readdirSync('web/hub').filter(f => f.endsWith('.js'));
ok('no <table> in any web/hub/*.js', hubFiles.every(f => !readFileSync('web/hub/' + f, 'utf8').includes('<table')));

// Home is the current run, not a list of old runs.
ok('home has no Every-full-run list', !nextJs.includes('Every full run') && !nextJs.includes('nx-hrow') && !nextJs.includes('nx-hist'));
ok('home shows at most a 3-line previous-runs strip', nextJs.includes('nx-prev-row') && nextJs.includes('.slice(0, 3)') && nextJs.includes('All runs'));
ok('previous-runs strip excludes the current run', nextJs.includes("pipes.filter(p => p.id !== r.id).slice(0, 3)"));
ok('home still renders the live section', nextJs.includes('${rpLive(D)}'));
ok('home still renders the live race charts', nextJs.includes('${v4Races(D)}'));

// Narrative order on home: races (live charts) before the frame, the timeline,
// the twin/slope (or the learned-so-far fallback when neither exists yet) and
// the models — the current run's charts come first.
const at = s => nextJs.indexOf(s);
ok('races come before the detector frame', at('${v4Races(D)}') < at('What the detector sees right now') && at('What the detector sees right now') > 0);
ok('races come before what was learned, which comes before the models', at('${v4Races(D)}') < at('${learned03Safe}') && at('${learned03Safe}') < at('${nxModels(D)}'));
ok('learned section is twin plus slope when they exist', nextJs.includes('const twin03 = nxTwin(D.pat), slope03 = v4Slope(D);') && nextJs.includes('twin03 + slope03'));
ok('models section comes after the slope', at('${v4Slope(D)}') < at('${nxModels(D)}'));
ok('previous-runs strip is last on home', at('${nxModels(D)}') < at('nx-prev-list'));

// Numbered narrative 01–04, in order. The races are a continuation of section
// 01, so they carry no number of their own (round 14: the old "01 · Tonight —
// live" repeated the hero's 01).
ok('hero is 01 Tonight', nextJs.includes('01 · Tonight — the current run, live'));
ok('races continue 01 without repeating the number', v4Js.includes('<span class="sec-eyebrow">Tonight — live</span>') && !v4Js.includes('01 · Tonight — live'));
ok('frame and timeline are 02 What happened', nextJs.includes('02 · What happened'));
ok('twin and slope are 03 What we learned', nextJs.includes('03 · What we learned') && v4Js.includes('03 · What we learned'));
ok('models section is 04 Models', nextJs.includes('04 · Models') && nextJs.includes('function nxModels(D)'));

// 04 Models: this run's own model as big numbers, frontier linked, never a list.
ok('models section shows this run’s test/validation score', nextJs.includes("test_map50") && nextJs.includes('validation mAP50 so far'));
ok('models section links to the Lab frontier', nextJs.includes('See the frontier') && nextJs.includes('href="#/lab"'));
ok('models section is honest when the detector has not started', nextJs.includes('The detector has not started yet'));

// Live charts draw from the real API: rpLive plots live_series progress over time.
ok('rpLive draws a progress-over-time chart from live_series', rpJs.includes('live_series') && rpJs.includes('run progress over time'));

// Runs archive: four-row summaries; the selected group gets ten runs per page.
ok('archive page size is 10', evJs.includes('const RUNS_PAGE = 10'));
ok('selected group paginates and other groups stay compact',
  evJs.includes('const open = RUNS_F.part === key') &&
  evJs.includes('open ? list.slice(page * RUNS_PAGE, page * RUNS_PAGE + RUNS_PAGE) : list.slice(0, 4)'));
ok('archive has a pager', evJs.includes('id="rf-prev"') && evJs.includes('id="rf-next"') && evJs.includes('Page ${page + 1} of ${pages}'));
ok('archive pager is wired in runsBind', evJs.includes("q('#rf-prev')") && evJs.includes("q('#rf-next')"));
ok('archive has no per-part groups or Show-more cap', !evJs.includes('perGroup') && !evJs.includes('Show more runs') && !evJs.includes('RUNS_F.more'));
ok('archive node filter is gone', !evJs.includes('rf-node') && !evJs.includes('RUNS_F.node'));
ok('archive filters reset to page 1', evJs.includes('RUNS_F.page = 0'));
ok('archive links to pipeline status', evJs.includes('href="#/">Open current pipeline</a>'));
ok('compare tool kept (it draws charts, not a list)', evJs.includes('Compare two detector runs') && evJs.includes('runsCompare'));

// Lab: scored candidates are bars now, not text rows; Run Activity is 5 lines.
ok('Lab renders model bars, not model rows', labJs.includes('function labModelBars(list)') && labJs.includes('class="ml-bars"') && !labJs.includes('ml-model-row'));
ok('Lab Run Activity capped at 5', labJs.includes('runs.slice(0, 5)'));
ok('Lab filters kept — they change the chart, not a list', labJs.includes('labFilters') && labJs.includes("bind('#lf-sha', 'sha')"));

// CSS for the new pieces; dead history/model-row rules are gone.
ok('section eyebrow style exists', /\.sec-eyebrow\{/.test(css));
ok('previous-runs strip styles exist', /\.nx-prev-row\{/.test(css));
ok('models big-number styles exist', /\.nx-models\{/.test(css));
ok('pager styles exist', /\.rn-pager\{/.test(css));
ok('model bar styles exist', /\.ml-bars\{/.test(css));
ok('dead history-row CSS is gone', !/\.nx-hrow\{/.test(css) && !/\.nx-hist\{/.test(css));
ok('dead model-row CSS is gone', !/\.ml-model-row\{/.test(css));

// Run the shipped labModelBars() on sample models: bars scale, CI whiskers only
// where the score stored an interval, latency and test set shown, nothing invented.
const extractFn = (src, marker) => { const a = src.indexOf(marker); if (a < 0) throw new Error('not found: ' + marker);
  let i = src.indexOf('{', a), depth = 0; for (; i < src.length; i++) { const c = src[i]; if (c === '{') depth++; else if (c === '}') { depth--; if (depth === 0) return src.slice(a, i + 1); } } throw new Error('unbalanced: ' + marker); };
const labModelBars = new Function(extractFn(labJs, 'function labModelBars(list)') + '\nreturn labModelBars;')();
const bars = labModelBars([
  { id: 'm-a', name: 'patrol-det-b-cams', map50: 0.907, ci: [0.88, 0.92], latency: 21.5, sha: '35b657f8a0', scorer: 3 },
  { id: 'm-b', name: 'patrol-det-first', map50: 0.419, ci: null, latency: 19.1, sha: '35b657f8a0', scorer: null },
]);
ok('bars render as SVG with one bar per model', bars.includes('<svg class="ml-bars"') && (bars.match(/class="ml-bar"/g) || []).length === 2);
ok('bars show the scores as text', bars.includes('90.7%') && bars.includes('41.9%'));
ok('better model has a wider bar', bars.indexOf('90.7%') < bars.indexOf('41.9%') && (() => { const w = [...bars.matchAll(/<rect class="ml-bar"[^>]*width="([\d.]+)"/g)].map(m => +m[1]); return w.length === 2 && w[0] > w[1]; })());
ok('CI whisker only on the model that stored one', (bars.match(/class="ml-bar-ci"/g) || []).length === 1 && (bars.match(/class="ml-bar-ci-cap"/g) || []).length === 2);
ok('bars show latency and test set, not invented data', bars.includes('21.5 ms HOST') && bars.includes('test 35b657f8') && bars.includes('scorer v3') && bars.includes('scorer not recorded'));
ok('bars link to each model', bars.includes('#/item/model/m-a') && bars.includes('#/item/model/m-b'));
ok('empty model list is one honest line', labModelBars([]).includes('No scored models match these filters.'));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
