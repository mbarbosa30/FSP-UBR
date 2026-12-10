// Round-8 hub regression test: run from the repo root as `node worker/test_hub_r8.mjs`.
// Pure status logic + code assertions for the seven round-8 defects. No browser, no
// network: extracts the three shared helpers from web/hub/hub.js and evals them with
// an esc() stub, then asserts the CSS/JS fixes are present in code.
import { readFileSync } from 'node:fs';
const hubJs = readFileSync('web/hub/hub.js', 'utf8');
const css = readFileSync('web/hub/hub.css', 'utf8');
const nextJs = readFileSync('web/hub/next.js', 'utf8');
const rpJs = readFileSync('web/hub/runpage.js', 'utf8');
const labJs = readFileSync('web/hub/lab.js', 'utf8');
const anJs = readFileSync('web/hub/analytics.js', 'utf8');
const fspJs = readFileSync('web/assets/fsp.js', 'utf8');
const homeHtml = readFileSync('web/index.html', 'utf8');
const fspCss = readFileSync('web/assets/fsp.css', 'utf8');
let pass = 0, fail = 0;
const ok = (name, cond) => { if (cond) { pass++; console.log('ok   ' + name); } else { fail++; console.log('FAIL ' + name); } };
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
// Extract the three helpers verbatim from hub.js so the test runs the shipped code.
// Brace-matching scan: find the marker, then take until its opening brace balances.
const extractFn = (marker) => { const a = hubJs.indexOf(marker); if (a < 0) throw new Error('helper not found: ' + marker);
  let i = hubJs.indexOf('{', a), depth = 0; for (; i < hubJs.length; i++) { const c = hubJs[i]; if (c === '{') depth++; else if (c === '}') { depth--; if (depth === 0) return hubJs.slice(a, i + 1); } } throw new Error('unbalanced: ' + marker); };
const runDisplayStatusSrc = extractFn('function runDisplayStatus(r)');
const runSupersededSrc = extractFn('function runSuperseded(r)');
const statusElSrc = hubJs.split('\n').find(l => l.startsWith('const statusEl = s =>'));
const { runDisplayStatus, runSuperseded, statusEl } = new Function('esc', runDisplayStatusSrc + '\n' + runSupersededSrc + '\n' + statusElSrc + '\nreturn { runDisplayStatus, runSuperseded, statusEl };')(esc);

// Defect 3: one status, from live_status, everywhere.
const v6 = { id: 'run-97f98328', status: 'cancelled', live_status: 'failed', summary: { superseded_by: 'run-bd338b19' } };
ok('stored cancellation survives a legacy Worker response', runDisplayStatus(v6).key === 'cancelled' && runDisplayStatus(v6).label === 'Cancelled');
ok('a genuine failure still displays Failed', runDisplayStatus({ status: 'failed', live_status: 'failed' }).label === 'Failed');
ok('superseded note links the newer run', runSuperseded(v6).includes('run-bd338b19') && runSuperseded(v6).includes('#/run/run-bd338b19'));
ok('done run displays Finished', runDisplayStatus({ status: 'done', live_status: 'finished' }).label === 'Finished');
ok('running run displays Live', runDisplayStatus({ status: 'running', live_status: 'running' }).label === 'Live');
ok('stalled run displays Stalled', runDisplayStatus({ status: 'running', live_status: 'stalled' }).label === 'Stalled');
ok('no superseded note without superseded_by', runSuperseded({ status: 'done' }) === '');
ok('statusEl(cancelled) -> cancelled/Cancelled', statusEl('cancelled').includes('class="st cancelled"') && statusEl('cancelled').includes('>Cancelled<'));
ok('statusEl(done) -> done/Finished', statusEl('done').includes('class="st done"') && statusEl('done').includes('>Finished<'));
ok('statusEl(stalled) unchanged', statusEl('stalled').includes('class="st stalled"'));

// Defect 1: hero void — dial no longer drives a 440px row; padding stack cut.
ok('dial column 360px, not 520px', /\.nx-top\{[^}]*minmax\(0,360px\)/.test(css) && !/minmax\(0,520px\)/.test(css));
ok('dial capped at 340px, not 440px', /\.nx-topr\{max-width:340px/.test(css) && !/\.nx-topr\{max-width:440px/.test(css));
ok('hero padding cut to 12-20px', /main#app \.v4-hero\{padding:clamp\(12px,1\.5vw,20px\) 0 clamp\(12px,1\.5vw,20px\)\}/.test(css));
ok('main top padding 16px on run pages', /main#app:has\(> \.nx-hero\)\{padding-top:16px\}/.test(css));
ok('Live section follows hero with 12px, not 64px', /\.nx-hero \+ \.rp-sec\{margin-top:12px;padding-top:8px\}/.test(css));

// Defect 2: header badge — neutral by default, run state only from live_status.
ok('setMode paints neutral Connected, no green live class', /b\.className = 'badge'; b\.textContent = 'Connected'/.test(hubJs));
ok('setRunBadge handles failed/finished classes', /failed \? ' failed' : finished \? ' finished'/.test(hubJs));
ok('story pill defaults to Hub, not Live', readFileSync('web/story/index.html', 'utf8').includes('<i aria-hidden="true"></i>Hub</a>'));
ok('story pill fetches summary and paints live_status', fspJs.includes("fetch('/api/summary')") && fspJs.includes("label = { running: 'Live'"));
ok('story pill CSS has stalled/failed/finished dots', fspCss.includes('.live-pill.failed i') && fspCss.includes('.live-pill.stalled i'));

// Defect 3 (code): every run surface uses runDisplayStatus / statusEl from live_status.
ok('nxRun hero uses runDisplayStatus', nextJs.includes('runDisplayStatus(r)') && nextJs.includes('disp.label'));
// Round 9 removed the home history rows outright (the "Every full run" list of eight
// rows is gone from home; past runs live in the #/runs archive), so the round-8 defect
// they carried — rows reading stored status instead of live_status — cannot recur:
// there is no history row left on home to show a stale status.
ok('nxRun history rows are gone from home', !nextJs.includes('nx-hrow') && !nextJs.includes('Every full run') && nextJs.includes('nx-prev-row'));
ok('vRun sub-line uses runDisplayStatus', anJs.includes('statusEl(disp.key)') && anJs.includes('runSup'));
ok('rpHeader explains superseded once', rpJs.includes('runSuperseded(r)'));

// Defect 4: Live section for non-live runs.
ok('rpLive never titles a dead run Live', !rpJs.includes("rpSection('live', 'Live'") && rpJs.includes("stateTitle"));
ok('20s refresh promised only while running', rpJs.includes("${ls === 'running' ? ' · page refreshes every 20 s while live' : ''}"));
ok('old heartbeat wording gone', !rpJs.includes("'no heartbeat yet — judged by its start time'") && rpJs.includes('no heartbeat was ever reported'));
ok('empty live metrics replaced by a plain line', rpJs.includes('No live metrics were ever reported'));
ok('failed runs get a Failed banner', rpJs.includes('rp-failed'));
const renderLive = new Function(rpJs + '\nreturn rpLive;')();
ok('finished/failed runs with no live data get no section',
  ['finished', 'failed'].every(state => renderLive({ r: { live_status: state } }) === ''));
const decisionLive = renderLive({
  r: { status: 'running', live_stage: 'patrol', live_iter: 124 },
  pat: { id: 'run-patrol', live_stage: 'patrol-zoo-size',
    live_metrics: { zoo_done: 8, zoo_total: 20, zoo_budget_s: 900 },
    summary: { patrol_decision: { ships: 'rule',
      paired: { learned_minus_rule: { mean: -0.036, ci95: [-0.1184, 0.0529], sites: 39 } } } } }
});
ok('patrol decision stays visible during optional evaluation', decisionLive.includes('Keep the rule') &&
  decisionLive.includes('-3.60 pp') && decisionLive.includes('39 held-out sites'));
ok('strategy phase uses measured episode progress', decisionLive.includes('8 / 20 episodes') &&
  decisionLive.includes('limit 900 s') && !decisionLive.includes('iteration 124'));

// Defect 5: Lab panels no longer stretch; Data Mix has real rows.
ok('Lab grids align to content, not stretch', /\.ml-grid-two\{[^}]*align-items:start/.test(css));
ok('Data Mix lists every dataset card', labJs.includes('datasetRows') && labJs.includes('countImages([d])'));

// Defect 6: Lab pill resolves.
ok('nxLab calls setRunBadge from the latest pipeline run', labJs.includes('setRunBadge(latestPipe.live_status'));

// Defect 7: contract sentence wraps.
ok('contract sentence split across lines', labJs.includes('Clopper-Pearson for one rate,') && labJs.includes('Newcombe for a change between two, per-image bootstrap for mAP50.'));
ok('no single 900px contract line remains', !labJs.includes('Newcombe for a change between two, per-image bootstrap for mAP50.</text>') || labJs.includes('y="114">Newcombe'));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
