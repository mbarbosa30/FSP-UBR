import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import './site-run.js';

const { resolve, inspect, shown, validateReport } = globalThis.FSPSite;
const config = { recipe: 'site-response', benchmark: 'site-v18', validation_every: 40,
  iters: 60, eps: 16, seeds: [11, 42] };
const run = { id: 'fixture', visibility: 'public', config, status: 'running',
  live_iter: 70, heartbeat_age_s: 5, started: '2026-03-01' };
const series = {
  val_eyes30: [[0, .25], [10, .25], [20, .25], [40, .25], [59, .4], [60, .5], [70, .5]],
  val_quiet: [[0, .8], [40, .9], [59, 1], [60, null]],
  val_false_per_h: [[60, 0]], val_both: [[60, .1]], val_two: [[60, .3]],
};
const v19 = { ...run, config: { ...config, benchmark: 'site-v19', validation_every: 20, seeds: '11,42' } };
const reportPath = '/sim/site-v19-report.json';
const arm = { name: 'scheduler', sites: 30, events: 180, eyes30: .6, review: .51, quiet: 1,
  false_per_h: 0, mixed_false_per_h: 1.2, qualified: false, wh_per_h: 5.25, stale_share: .07, attempted_bytes: 12345 };
const report = { label: 'SIM', benchmark: 'site-v19', scope: 'development', release: false,
  perception: 'assumed probabilities', arms: [arm], training: { status: 'development-only', completed_seeds: 0 } };

test('only explicit public identity matches; prefer running, then most recent', () => {
  const other = { ...run, id: 'other', config: {}, name: 'Site response' };
  assert.equal(resolve([other, { ...run, visibility: 'private' }, { ...run, visibility: null }]), null);
  const done = { ...other, model_id: 'hj/fsp-site-response', status: 'done', started: '2026-03-02' };
  assert.equal(resolve([done, run]), run);
  assert.equal(resolve([{ ...run, heartbeat_age_s: 301 }, done]), done);
  const failed = { ...run, status: 'failed', started: '2026-03-03' };
  assert.equal(resolve([done, failed]), failed);
});

test('terminal status survives stale heartbeat; v17 clock differs from v18', () => {
  for (const [status, state] of Object.entries({ done: 'Finished', failed: 'Failed',
    cancelled: 'Cancelled', partial: 'Partial', running: 'Stalled' })) {
    assert.equal(inspect({ ...run, status, heartbeat_age_s: 400 }).state, state);
  }
  const old = { iters: 60, recipe: 'site-response', seeds: '0,1', score: 'eyes_within_30s' };
  assert.equal(inspect({ ...run, config: old, series }).version, '');
  assert.equal(inspect({ ...run, started: null, heartbeat_age_s: null }).state, 'Unreported');
  const legacy = inspect({ ...run, config: { ...old, families: ['two_at_once', 'noise_only'] }, series });
  assert.match(legacy.clock, /cue.*spawn.*not measured/);
  assert.match(inspect(run).clock, /event onset/);
  assert.equal(legacy.checks.length, 4);
  assert.equal(legacy.snapshot.seed, 1);
});

test('partial seeds, final test phase and terminal verdicts stay distinct', () => {
  const active = inspect({ ...run, live_stage: 'independent-test', live_iter: 119 });
  assert.match(active.progress, /Independent test/);
  assert.doesNotMatch(active.progress, /Seed 42/);
  const failed = inspect({ ...run, status: 'failed', summary: { completed_seeds: 0 } });
  assert.match(failed.progress, /0\/2 seeds completed/);
  const done = verdict => inspect({ ...run, status: 'done', summary: { verdict } }).progress;
  assert.match(done('no-qualified-checkpoint'), /No checkpoint qualified/);
  assert.match(done('test-gate-failed'), /failed qualification/);
  assert.match(done('partial-qualification'), /Only some seeds/);
  assert.match(done('evaluated'), /Independent SIM test reported/);
  assert.doesNotMatch(done(null), /qualified|Independent|Heartbeat/);
});

test('keep equal checks and final seed steps; never mix steps or coerce missing readings', () => {
  const result = inspect({ ...run, series });
  assert.deepEqual(result.checks.map(c => c.step), [0, 40, 59, 60]);
  assert.deepEqual(result.checks.map(c => c.seed), [11, 11, 11, 42]);
  assert.equal(shown(result.snapshot.val_quiet), '—');
  assert.equal(shown(result.snapshot.val_false_per_h), '0.000');
  for (const value of [null, undefined, false, '', NaN, Infinity]) assert.equal(shown(value), '—');
  const unknown = inspect({ ...run, config: {}, series });
  assert.equal(unknown.checks.length, 0);
  assert.match(unknown.source, /snapshot only/);
  assert.equal(inspect({ ...run, live_metrics: { val_quiet: 1 } }).checks.length, 0);
});

test('v19 uses the posted cadence, seed order and event clock, with development-only evidence', () => {
  const site = inspect({ ...v19, status: 'done', live_stage: 'independent-test',
    summary: { verdict: 'development-only', completed_seeds: 2 },
    series: { ...series, val_qualified: [[59, true], [60, false]], val_review: [[60, .31], [70, .4]] } });
  assert.equal(site.version, 'v19');
  assert.deepEqual(site.checks.map(c => c.step), [0, 20, 40, 59, 60]);
  assert.deepEqual(site.checks.map(c => c.seed), [11, 11, 11, 11, 42]);
  assert.match(site.clock, /event onset.*Delivery.*60s.*not human review/);
  assert.match(site.progress, /Development only.*not a release.*2\/2 seeds completed/);
  assert.doesNotMatch(site.progress, /independent|qualified/i);
  assert.equal(site.snapshot.val_review, .31);
  assert.match(site.source, /SIM selection gate: not met/);
  const fallback = inspect({ ...v19, config: { ...config, benchmark: undefined }, summary: { benchmark: 'site-v19' },
    live_metrics: { val_qualified: 1, val_review: -1, val_quiet: 1.2, val_mixed_false_per_h: 1.2, val_wh_per_h: '4' } });
  assert.equal(fallback.version, 'v19');
  assert.match(fallback.source, /snapshot only.*SIM selection gate: met/);
  assert.equal(fallback.snapshot.val_mixed_false_per_h, 1.2);
  for (const k of ['val_review', 'val_quiet', 'val_wh_per_h']) assert.equal(fallback.snapshot[k], null);
  assert.match(inspect(v19).source, /SIM selection gate: not reported/);
});

test('only the v19 development aggregate is accepted, all fields validated before display', () => {
  assert.equal(validateReport(report), report);
  const { training, ...withoutTraining } = report;
  assert.ok(validateReport(withoutTraining));
  for (const patch of [{ label: 'FIELD' }, { benchmark: 'site-v18' }, { scope: 'test' }, { perception: null },
    { release: true }, { release: 0 }, { visibility: 'private' }, { private: true }, { arms: [] },
    { arms: [arm, arm] }, { training: null }, { training: { ...training, completed_seeds: 1.5 } },
    { training: { ...training, status: '<script>' } }, { training: { ...training, visibility: 'private' } }]) {
    assert.equal(validateReport({ ...report, ...patch }), null);
  }
  for (const patch of [{ sites: 0 }, { events: 2.5 }, { eyes30: 1.1 }, { review: .8 }, { quiet: null },
    { false_per_h: '0' }, { mixed_false_per_h: -1 }, { qualified: 0 }, { wh_per_h: Infinity },
    { stale_share: NaN }, { attempted_bytes: -1 }, { name: '<img onerror=alert(1)>' }, { name: 'field qualified' },
    { visibility: 'private' }, { raw: 'unlisted data' }]) {
    assert.equal(validateReport({ ...report, arms: [arm, { ...arm, name: 'other', ...patch }] }), null);
  }
});

// Run all four deferred scripts against the page's actual IDs, without a server.
class Node {
  constructor(tag) { this.tag = tag; this.dataset = {}; this.children = []; this.attrs = {}; }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; }
  setAttribute(k, v) { this.attrs[k] = v; }
  toggleAttribute(k, v) { this.attrs[k] = v; }
  addEventListener() {}
  set textContent(v) { this.children = [String(v)]; }
  get textContent() { return this.children.map(c => c.textContent ?? c).join(''); }
}
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
async function page(routes, replayReady = false) {
  const html = read('../index.html');
  const nodes = Object.fromEntries([...html.matchAll(/\bid="([^"]+)"/g)].map(([, id]) => [id, new Node(id)]));
  const replay = nodes['site-replay'];
  replay.href = 'https://fixture.invalid/sim/site-replay.html';
  replay.hidden = true;
  const calls = [];
  const ctx = vm.createContext({
    document: { getElementById: id => nodes[id], createElement: tag => new Node(tag),
      createElementNS: (_, tag) => new Node(tag), querySelectorAll: () => [], addEventListener() {} },
    URL, AbortSignal, matchMedia: () => ({}), addEventListener() {},
    setInterval(fn) { ctx.refresh = fn; },
    async fetch(path, options) {
      calls.push({ path, options });
      if (options.method === 'HEAD') return { url: path, ok: replayReady,
        headers: { get: () => path.endsWith('json') ? 'application/json' : 'text/html' } };
      return { ok: !!routes[path], json: async () => {
        if (routes[path] instanceof Error) throw routes[path];
        return routes[path];
      } };
    },
  });
  for (const [, file] of html.matchAll(/src="\/assets\/(site-run|one-brain|landing|run-board|front-door)\.js\?v=\d+"/g)) {
    vm.runInContext(read(file + '.js'), ctx, { filename: file });
  }
  await new Promise(resolve => setImmediate(resolve));
  return { nodes, calls, refresh: ctx.refresh };
}

test('site rail survives the pipeline; distinct seeds, null gap and real zero GPU render', async () => {
  const routes = {
    '/api/runs': { runs: [run] }, '/api/runs/fixture': { run: { ...run, series } },
    '/api/observatory': { pipeline: { id: 'pipeline', summary: { stages: { train: { status: 'done' } } } },
      telemetry: [{ gpu_util: null }, { gpu_util: 0, temp_c: null }] },
  };
  const { nodes, calls, refresh } = await page(routes, true);
  assert.equal(calls.filter(c => c.path === '/api/runs').length, 1);
  assert.ok(calls.every(c => c.options.credentials === 'omit'));
  for (const id of ['site-link', 'ob-run', 'patrol-link']) assert.equal(nodes[id].href, '/hub/#/run/fixture');
  assert.equal(nodes['site-replay'].hidden, false);
  assert.match(nodes['run-stages'].textContent, /Eyes within 30s 0\.500.*Quiet nights —/);
  assert.match(nodes['ob-hero-s'].textContent, /event onset/);
  assert.match(nodes['site-progress'].textContent, /Step 70.*Check 60/);
  const trace = nodes['ob-trace'];
  assert.equal(trace.children.filter(c => c.tag === 'circle').length, 7);
  assert.match(trace.children.filter(c => c.tag === 'path').at(-1).attrs.d, /^M[^M]+M/);
  assert.equal(nodes['ob-machine'].children.filter(c => c.tag === 'circle').length, 1);
  assert.match(nodes['ob-machine-note'].textContent, /0%\./);
  delete routes['/api/runs'];
  await refresh();
  assert.match(nodes['site-status'].textContent, /Registry unavailable/);
  assert.equal(nodes['site-link'].href, '/hub/#/runs');
  assert.equal(trace.children.length, 0);
  assert.equal(nodes['run-stages'].textContent, '');
});

test('a missing or nonpublic detail cannot supply metrics; no pipeline required', async () => {
  const routes = { '/api/runs': { runs: [run] },
    '/api/runs/fixture': { run: { ...run, visibility: 'private', series } } };
  const { nodes, refresh } = await page(routes);
  assert.equal(nodes['site-replay'].hidden, true);
  assert.match(nodes['site-status'].textContent, /Details unavailable/);
  assert.doesNotMatch(nodes['run-stages'].textContent, /0\.500/);
  assert.match(nodes['ob-machine-note'].textContent, /unavailable/);
  routes['/api/runs/fixture'].run = { ...run, status: 'done', series };
  await refresh();
  assert.match(nodes['site-status'].textContent, /Finished/);
  assert.match(nodes['run-stages'].textContent, /0\.500/);
  routes['/api/runs'].runs = [];
  await refresh();
  assert.match(nodes['site-status'].textContent, /No public site run/);
});

test('the static report never impersonates a public run, even when the registry goes offline', async () => {
  const legacy = { ...run, config: { ...config, benchmark: 'site-v17' } };
  const routes = { '/api/runs': { runs: [legacy, { ...v19, id: 'hidden', visibility: 'private' }] },
    '/api/runs/fixture': { run: { ...legacy, series } },
    [reportPath]: { ...report, arms: [arm, { ...arm, name: 'learned', mixed_false_per_h: 0, qualified: true }] } };
  const { calls, nodes, refresh } = await page(routes);
  assert.match(nodes['site-status'].textContent, /v17 · Running/);
  assert.match(nodes['site-registry'].textContent, /v17 only.*No v18 or v19/);
  assert.doesNotMatch(nodes['site-progress'].textContent, /delivery|development/i);
  assert.doesNotMatch(nodes['ob-spine'].textContent, /scheduler|0\.510/);
  assert.equal(nodes['site-report-data'].hidden, false);
  const table = nodes['site-report-table'].textContent;
  assert.match(table, /scheduler.*learned.*Eyes by 30s60\.0%.*delivery by 60s51\.0%/);
  assert.match(table, /empty0\.000.*active1\.200.*SIM qualificationNot metMet/);
  assert.match(table, /Wh\/h5\.250.*Stale coverage7\.0%.*Attempted bytes12,345/);
  assert.match(nodes['site-report-status'].textContent, /at export: development-only.*0 seeds/);
  assert.equal(calls.some(c => c.path.includes('hidden')), false);
  routes['/api/runs'].runs.push({ ...v19, id: 'other', status: 'done' });
  await refresh();
  assert.equal(nodes['site-registry'].textContent, '');
  delete routes['/api/runs'];
  await refresh();
  assert.match(nodes['site-status'].textContent, /Registry unavailable/);
  assert.equal(nodes['site-link'].href, '/hub/#/runs');
  assert.equal(nodes['site-report-table'].textContent, table);
  assert.equal(calls.filter(c => c.path === reportPath).length, 1);
  assert.equal(calls.find(c => c.path === reportPath).options.redirect, 'error');
});

test('paired layer selector always keeps controls and exposes every joint seed', async () => {
  const arms = ['scheduler', 'hand', 'joint seed 1', 'no memory seed 1', 'joint seed 11', 'motion only seed 11']
    .map(name => ({ ...arm, name }));
  const { nodes } = await page({ [reportPath]: { ...report, arms } });
  const table = nodes['site-report-table'];
  const selector = nodes['site-report-view'];
  assert.equal(nodes['site-report-filter'].hidden, false);
  assert.match(table.textContent, /schedulerhandjoint seed 1joint seed 11/);
  assert.doesNotMatch(table.textContent, /no memory|motion only/);
  selector.value = '1';
  selector.onchange();
  assert.match(table.textContent, /schedulerhandjoint seed 1no memory seed 1/);
  assert.doesNotMatch(table.textContent, /seed 11/);
  selector.value = 'all';
  selector.onchange();
  assert.match(table.textContent, /no memory seed 1joint seed 11motion only seed 11/);
});

test('missing, malformed, stale or private reports leave the public v19 trace intact', async () => {
  const detail = { ...v19, series: { ...series, val_review: [[0, .2], [60, .3]], val_qualified: [[60, 0]],
    val_mixed_false_per_h: [[60, 1.75]], val_wh_per_h: [[60, 2]], val_attempted_bytes: [[60, 1024]] } };
  for (const invalid of [null, new SyntaxError('invalid JSON'), { ...report, benchmark: 'site-v18' },
    { ...report, visibility: 'private' }]) {
    const { nodes } = await page({ '/api/runs': { runs: [v19] }, '/api/runs/fixture': { run: detail }, [reportPath]: invalid });
    assert.match(nodes['site-report-status'].textContent, /No valid local/);
    assert.equal(nodes['site-report-data'].hidden, true);
    assert.equal(nodes['site-report-table'].textContent, '');
    assert.match(nodes['site-status'].textContent, /Public site training · v19 · Running/);
    assert.match(nodes['site-progress'].textContent, /Development only.*Seed 42.*delivery 0\.300/);
    assert.match(nodes['ob-now'].textContent, /SIM selection gate: not met/);
    assert.match(nodes['ob-spine'].textContent, /delivery 60s0\.300.*active1\.750.*Wh\/h2\.000.*bytes1,024/);
    assert.match(nodes['trace-delivery'].textContent, /not human review/);
    assert.ok(nodes['ob-trace'].children.some(c => c.attrs['stroke-dasharray'] === '2 5'));
  }
});

const widePath = '/sim/site-v23-progress.json';
const snapshot = { ...JSON.parse(read('../sim/site-v23-progress.json')), status:'running',
  stage:6, completed:5, epoch:3, epochs:30, step:349 };

test('a failed snapshot says where it stopped', async () => {
  const failed = { ...JSON.parse(read('../sim/site-v23-progress.json')), status:'failed', stage:13, completed:12,
    note:'stopped at patrol seed 0, bookkeeping bug' };
  const {nodes} = await page({[widePath]: failed, '/sim/site-v23-board.json': null});
  assert.match(nodes['wide-stage'].textContent, /stopped at patrol seed 0, bookkeeping bug/);
  assert.match(nodes['wide-asof'].textContent, /Failed/);
});

test('the campaign board draws the measured rows', async () => {
  const board = JSON.parse(read('../sim/site-v23-board.json'));
  const {nodes} = await page({[widePath]: snapshot, '/sim/site-v23-board.json': board});
  assert.match(nodes['wide-board'].textContent, /0\.651/);
  assert.match(nodes['wide-board'].textContent, /Post mics/);
  assert.match(nodes['wide-board'].textContent, /387/);
  assert.match(nodes['wide-board'].textContent, /0\.85 assumed/);
  assert.match(nodes['wide-board'].textContent, /5 of 14/);
});

test('the hearing stage does not display the previous detector epoch', async () => {
  const {nodes} = await page({[widePath]:{...snapshot,stage:10,completed:9,epoch:undefined,epochs:undefined,step:undefined}});
  assert.match(nodes['wide-stage'].textContent,/Stage 10\/47 · Hearing training/);
  assert.equal(nodes['wide-progress'].textContent,'9 of 47 stages complete');
});

test('v21 progress has a UTC snapshot time and stays separate from the public heartbeat', async () => {
  const old = { ...run, status: 'done', config: { ...config, benchmark: 'site-v17' } };
  const routes = { [widePath]: snapshot, '/api/runs': { runs: [old] }, '/api/runs/fixture': { run: old } };
  const {nodes, refresh, calls} = await page(routes);
  assert.equal(nodes['wide-status'].hidden, false);
  assert.match(nodes['wide-stage'].textContent, /Stage 6\/47 · RF-DETR training/);
  assert.match(nodes['wide-asof'].textContent, /Snapshot .* UTC .*In progress at capture .*No live feed/);
  assert.match(nodes['wide-progress'].textContent, new RegExp(`5 of 47.*Epoch ${snapshot.epoch} of 30.*step ${snapshot.step}`));
  assert.equal(nodes['registry-strip'].hidden, true);
  assert.equal(nodes['site-pill'].href, '#campaign');
  assert.match(nodes['site-pill'].textContent, /v23 · stage 6 of 47 · 2026-12-12 09:28 UTC/);
  assert.equal(nodes['ob-run'].href, '/hub/#/run/fixture');
  old.status = 'running';
  await refresh();
  assert.equal(nodes['registry-strip'].hidden, false);
  assert.equal(nodes['site-pill'].href, '/hub/#/run/fixture');
  assert.equal(nodes['site-pill'].dataset.runPill, '1');
  old.status = 'done';
  await refresh();
  assert.equal(nodes['site-pill'].href, '#campaign');
  assert.match(nodes['site-pill'].textContent, /v23 · stage 6 of 47/);
  assert.equal(nodes['site-pill'].dataset.runPill, undefined);
  assert.equal(calls.filter(c => c.path === widePath).length, 1);
});

function visiblePartner(html) {
  const stripped = html
    .replace(/<a\b[^>]*href="[^"]*(?:github\.com|fsp-ubr)[^"]*"[^>]*>[\s\S]*?<\/a>/gi, '')
    .replace(/https?:\/\/[^"'\s]*fsp-ubr[^"'\s]*/gi, '')
    .replace(/<pre[\s\S]*?<\/pre>/gi, '')
    .replace(/<code[\s\S]*?<\/code>/gi, '');
  return stripped.match(/\bUBR\b|UB Robotics/i);
}

test('the front door leads with the value line, not the v22 tie', async () => {
  const html = read('../index.html');
  assert.match(html, /One brain\. Any robot\. Every site\./);
  assert.match(html, /teaches a site its own normal sounds and sights/);
  assert.match(html, /id="beat-paired"/);
  assert.match(html, /-16\.3%/);
  assert.match(html, /-32\.4%/);
  assert.match(html, /-19\.2%/);
  assert.doesNotMatch(html.slice(html.indexOf('id="door"'), html.indexOf('id="campaign"')), /64\.2%|7\.79/);
  assert.doesNotMatch(html, /Two jobs/);
  assert.equal(html.indexOf('id="door"') < html.indexOf('id="campaign"'), true);
  assert.equal(html.indexOf('id="campaign"') < html.indexOf('id="site-v22"'), true);
  assert.match(html, /Ear timing is not in the posted files/);
  assert.match(html, /Learned and muted, counted together/);
  assert.match(html, /Silence is the reference/);
  assert.match(html, /Skip to content/);
  assert.match(html, /\/sim\/v23-telemetry\.html/);
  assert.match(html, /\/sim\/v23-report\.html/);
  const tel = JSON.parse(read('../sim/v23-telemetry.json'));
  assert.equal(tel.seeds.length, 3);
  assert.equal(tel.seeds[2].events, 10847);
  assert.equal(tel.seeds[2].learned[0].detected, 3);
  assert.doesNotMatch(html, /Skip to workspace/);
  const nav = read('fsp.js');
  for (const label of ['Home', 'Twin', 'Evidence', 'Field', 'Method']) assert.match(nav, new RegExp(`'${label}'`));
  assert.doesNotMatch(nav, /'Tonight'/);
  for (const file of ['../index.html', '../story/index.html', '../field/index.html', '../field/spec/index.html']) {
    assert.equal(visiblePartner(read(file)), null, file);
  }
  const board = JSON.parse(read('../sim/site-v23-board.json'));
  const v22 = JSON.parse(read('../sim/site-v22-report.json'));
  const {nodes} = await page({
    [widePath]: snapshot,
    '/sim/site-v23-board.json': board,
    '/sim/site-v22-report.json': v22,
  });
  assert.match(nodes['door-caption'].textContent, /0\.41/);
  assert.match(nodes['door-caption'].textContent, /0\.86/);
  assert.match(nodes['beat-eyes'].textContent, /The two sides match/);
  assert.match(nodes['beat-routes'].textContent, /6\.6%/);
  assert.match(nodes['beat-routes'].textContent, /9\.0%/);
  assert.match(nodes['beat-sanity'].textContent, /Silence/);
  assert.match(html, /do not record a located count/);
  const ring = nodes['normal-ring'];
  assert.equal(ring.children.some(c => c.tag === 'circle'), true);
  assert.equal(ring.children.some(c => c.tag === 'line'), false);
  assert.equal(ring.children.some(c => c.textContent === 'Larger ring, larger error'), true);
  const door = read('front-door.js');
  assert.doesNotMatch(door, /for \(let hour/);
  assert.match(nav, /a\.href = campaignHref/);
  assert.match(nav, /runPill/);
  assert.match(nav, /\['evidence', 'Evidence', '\/hub\/', '\/#campaign'\]/);
  assert.match(read('workspaces.js'), /setNav\('home'\)/);
  assert.doesNotMatch(read('workspaces.js'), /setNav\(view/);
  assert.match(read('../story/index.html'), /href="\/#campaign"/);
  assert.doesNotMatch(read('../story/index.html'), /data-nav-active="home"/);
  assert.match(read('../system/index.html'), /href="\/#campaign"/);
});

test('malformed or nonpublic wide snapshots cannot displace the registry', async () => {
  for (const patch of [{label:'FIELD'}, {scope:'private'}, {release:true}, {stage:0},
    {completed:0}, {epoch:31}, {step:-1}, {as_of:'unknown'}, {log_tail:'unexpected'}]) {
    const {nodes} = await page({[widePath]:{...snapshot,...patch}});
    assert.notEqual(nodes['wide-status'].hidden, false);
    assert.equal(nodes['registry-strip'].hidden, false);
  }
});
