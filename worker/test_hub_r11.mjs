// Round-11 hub regression test: run from the repo root as `node worker/test_hub_r11.mjs`.
// What the post-PR-#15 live check proved still broken, and what this round fixes:
//   1. home section 03 could silently vanish (numbering jumping 02 -> 04) and the
//      timeline repeated the 02 eyebrow;
//   2. #/story could crash on any run without config.stages: vFullRun fell back to
//      Object.keys(STAGE_NAMES), and STAGE_NAMES never existed anywhere;
//   3. Lab bars for old models said only "(no interval stored)" — the reason (they
//      were scored before intervals were recorded) was not stated;
//   4. the parent-heartbeat forwarding chain: every link verified, and the one
//      conditional link (FSP_PIPELINE) pinned by a test.
// No browser, no network: code assertions plus running the shipped labModelBars()
// and the shipped RP_STAGES on sample data.
import { readFileSync, readdirSync } from 'node:fs';
const hubJs = readFileSync('web/hub/hub.js', 'utf8');
const labJs = readFileSync('web/hub/lab.js', 'utf8');
const nextJs = readFileSync('web/hub/next.js', 'utf8');
const rpJs = readFileSync('web/hub/runpage.js', 'utf8');
const storyJs = readFileSync('web/hub/story.js', 'utf8');
const v4Js = readFileSync('web/hub/v4.js', 'utf8');
const workerJs = readFileSync('worker/index.js', 'utf8');
const pipePy = readFileSync('gym/pipeline.py', 'utf8');
const trainPy = readFileSync('gym/train_detector.py', 'utf8');
const patrolPy = readFileSync('fsp_patrol/train.py', 'utf8');
const fullSh = readFileSync('gym/fsp_full.sh', 'utf8');
const quickSh = readFileSync('gym/quickstart.sh', 'utf8');
let pass = 0, fail = 0;
const ok = (name, cond) => { if (cond) { pass++; console.log('ok   ' + name); } else { fail++; console.log('FAIL ' + name); } };

// 1 · Home section 03 can never silently vanish, and the numbering runs 01-02-03-04.
// The PR #15 fallback (v4LearnedSoFar) exists and is wired in; on top of it, an
// empty learned03 now renders an honest nothing-yet 03 instead of skipping the number.
ok('home still falls back to what was learned so far', nextJs.includes("const learned03 = (twin03 || slope03) ? twin03 + slope03 : (typeof v4LearnedSoFar === 'function' ? v4LearnedSoFar(D) : '')"));
ok('home renders an honest 03 even when the fallback comes back empty', nextJs.includes('const learned03Safe = learned03 ||') && nextJs.includes('03 · What we learned') && nextJs.includes('Nothing scored yet'));
ok('home renders the guarded 03 section', nextJs.includes('${learned03Safe}'));
ok('home numbering runs 01, 02, 03, 04 in render order', (() => {
  const i = [nextJs.indexOf('01 · Tonight'), nextJs.indexOf('02 · What happened'), nextJs.indexOf('${learned03Safe}'), nextJs.indexOf('04 · Models')];
  return i.every(x => x >= 0) && i[0] < i[1] && i[1] < i[2] && i[2] < i[3];
})());
ok('the timeline no longer repeats the 02 eyebrow', (nextJs.match(/02 · What happened/g) || []).length === 1);
ok('fallback still reads the live race series, never invents', v4Js.includes('function v4LearnedSoFar(D)') && v4Js.includes('03 · What we learned'));

// 2 · #/story: the route was added in PR #15, but vFullRun crashed with
// ReferenceError on any run without config.stages, because its fallback read
// STAGE_NAMES, a name defined nowhere in web/ or worker/. The fallback is now
// RP_STAGES — the same one the run page already uses.
ok('no STAGE_NAMES reference remains anywhere in the hub', readdirSync('web/hub').filter(f => f.endsWith('.js')).every(f => !readFileSync('web/hub/' + f, 'utf8').includes('STAGE_NAMES')));
ok('story chapter order falls back to RP_STAGES', storyJs.includes('r.config?.stages || Object.keys(RP_STAGES)'));
ok('story route still registered and nav stays in-hub', hubJs.includes("else if (a === 'story') html = await nxStory();") && storyJs.includes('async function nxStory()') && storyJs.includes('return vFullRun(r);'));
const extractConst = (src, marker) => { const a = src.indexOf(marker); if (a < 0) throw new Error('not found: ' + marker);
  let i = src.indexOf('{', a), depth = 0; for (; i < src.length; i++) { const c = src[i]; if (c === '{') depth++; else if (c === '}') { depth--; if (depth === 0) return src.slice(a, i + 1); } } throw new Error('unbalanced: ' + marker); };
const RP_STAGES = new Function(extractConst(rpJs, 'const RP_STAGES') + '\nreturn RP_STAGES;')();
ok('RP_STAGES fallback covers the pipeline stages', ['render', 'train', 'eval', 'export', 'audio', 'patrol', 'posted'].every(k => k in RP_STAGES));

// 3 · Lab whiskers: no interval is invented for old models, and the label now
// says why there is none. The field the chart reads (ev.map50_ci95) is the field
// the scorer writes (gym/eval_detector.py card_eval) — see the gym test.
ok('Lab reads the interval from ev.map50_ci95, the field the scorer writes', labJs.includes('ci:Array.isArray(ev.map50_ci95) ? ev.map50_ci95 : null'));
const extractFn = (src, marker) => { const a = src.indexOf(marker); if (a < 0) throw new Error('not found: ' + marker);
  let i = src.indexOf('{', a), depth = 0; for (; i < src.length; i++) { const c = src[i]; if (c === '{') depth++; else if (c === '}') { depth--; if (depth === 0) return src.slice(a, i + 1); } } throw new Error('unbalanced: ' + marker); };
const labModelBars = new Function(extractFn(labJs, 'function labModelBars(list)') + '\nreturn labModelBars;')();
const bars = labModelBars([
  { id: 'm-a', name: 'patrol-det-b-cams', map50: 0.907, ci: [0.88, 0.92], latency: 21.5, sha: '35b657f8a0', scorer: 3 },
  { id: 'm-b', name: 'patrol-det-first', map50: 0.419, ci: null, latency: 19.1, sha: '35b657f8a0', scorer: null },
]);
ok('model without an interval says why, not just that there is none', bars.includes('(no interval stored — scored before intervals were recorded)'));
ok('whisker still only on the model that stored an interval', (bars.match(/class="ml-bar-ci"/g) || []).length === 1 && (bars.match(/class="ml-bar-ci-cap"/g) || []).length === 2);
ok('frontier tooltip uses the same honest wording', labJs.includes("(no interval stored — scored before intervals were recorded)'}") && labJs.includes('ms HOST'));

// 4 · Parent heartbeat forwarding, end to end, for the next run. The chain is:
// fsp_full.sh exports FSP_PIPELINE -> train_detector / patrol forward each beat
// per epoch / iteration -> pipeline.forward_heartbeat (60 s throttle, never raises)
// -> runner hj heartbeat -> Worker stores live_metrics / log_tail -> rpLive merges
// the child's own live_metrics as well. Every link is asserted here except the
// pipeline function itself, which gym/tests/test_pipeline_forward.py covers.
ok('full run exports FSP_PIPELINE for its children', /^export FSP_PIPELINE="\$FULL_DIR"/m.test(fullSh));
ok('detector forwards each epoch to the parent, gated on FSP_PIPELINE', trainPy.includes('PIPE_DIR = os.environ.get("FSP_PIPELINE")') && trainPy.includes('forward_parent("train", (ep + 1) / max(1, a.epochs)'));
ok('patrol forwards each iteration to the parent', patrolPy.includes('_forward_parent("patrol", (it + 1) / max(1, a.iters),'));
ok('pipeline forward_heartbeat posts epoch, metrics and log line', pipePy.includes('def forward_heartbeat(d, stage_name, frac=None, metrics=None, log_tail=None, epoch=None, iters=None, iters_total=None, force=False)') && pipePy.includes('h.heartbeat(run_id, stage=stage_name, epoch=epoch, iter=iters, iters_total=iters_total,'));
ok('Worker heartbeat stores metrics and log tail, keeping the previous ones when a beat carries none', workerJs.includes("live_metrics = COALESCE(?, live_metrics), live_log_tail = COALESCE(?, live_log_tail)"));
ok('run page merges parent and child live metrics and dedupes the log tail', rpJs.includes('const lm = { ...(r.live_metrics || {}), ...((det && det.live_metrics) || {}), ...((pat && pat.live_metrics) || {}) };') && rpJs.includes("const tail = [...new Set([r.log_tail, det?.log_tail, pat?.log_tail].filter(Boolean))].join('\\n')"));
ok('final detector eval publishes to the hub, so the next scored model carries its interval', (() => {
  const line = quickSh.split('\n').find(l => l.includes('eval_detector.py') && l.includes('--model-id "$MODEL_ID"'));
  return line != null && line.includes('--run-id "$RUN_ID"') && !line.includes('--no-publish');
})());

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
