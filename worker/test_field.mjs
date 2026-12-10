// FIELD rules in the Worker, against an in-memory D1 stand-in (node:sqlite): node worker/test_field.mjs
// Not part of the deployed Worker (wrangler bundles worker/index.js and what it imports).
import { readFileSync } from 'node:fs';
let sqlite; try { sqlite = await import('node:sqlite'); } catch { console.log('node:sqlite unavailable'); process.exit(0); }
const W = (await import('./index.js')).default;
const raw = new sqlite.DatabaseSync(':memory:');
for (const f of ['0001_init.sql', '0002_blobs.sql', '0003_live.sql', '0004_query_indexes.sql']) raw.exec(readFileSync(new URL('../migrations/' + f, import.meta.url), 'utf8'));
class Stmt {
  constructor(sql, args = []) { this.sql = sql; this.args = args; }
  bind(...a) { return new Stmt(this.sql, a); }
  async first() { return raw.prepare(this.sql).get(...this.args) ?? null; }
  async all() { return { results: raw.prepare(this.sql).all(...this.args) }; }
  async run() { const r = raw.prepare(this.sql).run(...this.args); return { meta: { changes: Number(r.changes) } }; }
}
const DB = { prepare: s => new Stmt(s), batch: async xs => Promise.all(xs.map(x => x.run())) };
const env = { DB, RUNNER_TOKEN: 'runner-t', ASSETS: { fetch: async () => new Response('asset') } };
const call = async (path, body, token) => { const r = await W.fetch(new Request('https://x.test' + path, body ? { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) } } : { headers: token ? { authorization: 'Bearer ' + token } : {} }), env); return [r.status, await r.json().catch(() => null)]; };
const post = b => call('/api/ingest', b, 'runner-t');
let bad = 0; const ok = (c, m) => { console.log((c ? 'ok    ' : 'FAIL  ') + m); if (!c) bad++; };
const b64 = s => Buffer.from(s).toString('base64');

const usesIndex = (sql, index, args = []) => raw.prepare('EXPLAIN QUERY PLAN ' + sql).all(...args).some(x => String(x.detail || '').includes(index));
ok(usesIndex('SELECT * FROM items WHERE type = ? ORDER BY updated DESC', 'items_type_updated', ['model']), 'item catalogue ordering uses type/update index');
ok(usesIndex('SELECT * FROM runs ORDER BY started DESC LIMIT 500', 'runs_started'), 'run history ordering uses started index');
ok(usesIndex('SELECT * FROM telemetry WHERE t >= ? ORDER BY t', 'telemetry_t', ['2026-01-01T00:00:00Z']), 'telemetry time-window scan uses time index');
ok(usesIndex("SELECT * FROM jobs WHERE status = 'queued' AND (node IS NULL OR node = ?) ORDER BY created LIMIT 1", 'jobs_status_created', ['dgx']), 'queued job claim uses status/created index');

ok((await call('/api/ingest', { kind: 'metrics' }))[0] === 401, 'auth unchanged: ingest without a token is refused');
await post({ kind: 'run_start', run: { id: 'run-sim1', name: 'sim', visibility: 'public', config: { source: 'synthetic' } } });
await post({ kind: 'run_start', run: { id: 'run-fld1', name: 'field', visibility: 'public', config: { label: 'FIELD' } } });
await post({ kind: 'run_start', run: { id: 'run-sim2', name: 'later field score', visibility: 'public', config: {} } });
let [, pub] = await call('/api/runs');
ok(pub.runs.some(r => r.id === 'run-sim1') && !pub.runs.some(r => r.id === 'run-fld1'), 'FIELD run_start stored private, SIM run stays public');
ok(raw.prepare("SELECT visibility FROM runs WHERE id='run-fld1'").get().visibility === 'private', 'FIELD run row is private in D1');
let [, mem] = await call('/api/runs', null, 'runner-t'); ok(mem.runs.some(r => r.id === 'run-fld1'), 'runner token still sees the FIELD run');
let [st] = await post({ kind: 'blob', blob: { key: 'replays/run-fld1/f000.jpg', ctype: 'image/jpeg', b64: b64('jpg') } });
ok(st === 403, 'image under a FIELD run is refused');
[st] = await post({ kind: 'blob', blob: { key: 'replays/m/f000.jpg', ctype: 'image/jpeg', b64: b64('jpg'), label: 'FIELD' } });
ok(st === 403, 'image tagged FIELD is refused');
[st] = await post({ kind: 'blob', blob: { key: 'replays/m/f001.jpg', ctype: 'image/jpeg', b64: b64('jpg') } });
ok(st === 200, 'SIM replay frame still accepted');
await post({ kind: 'blob', blob: { key: 'evals/run-sim2/abcdef123456.json', ctype: 'application/json', b64: b64(JSON.stringify({ label: 'FIELD', source: 'field', map50: 0.5 })) } });
ok(raw.prepare("SELECT visibility FROM runs WHERE id='run-sim2'").get().visibility === 'private', 'a FIELD eval makes its run private');
ok((await call('/api/runs/run-sim2'))[0] === 404, 'a FIELD eval seals a formerly synthetic run from the public observatory');
let [, ev] = await call('/api/evals'); ok(ev.evals.length === 0, 'FIELD eval hidden from the public');
await post({ kind: 'run_end', run_id: 'run-sim1', status: 'done', summary: { best_map50: 0.8 } });
[, pub] = await call('/api/runs'); ok(pub.runs.some(r => r.id === 'run-sim1'), 'SIM run_end keeps the run public');
await post({ kind: 'item', item: { type: 'dataset', id: 'fsp/field-x', name: 'x', visibility: 'public', card: { source: 'FIELD' } } });
let [, it] = await call('/api/items?type=dataset'); ok(!it.items.some(x => x.id === 'fsp/field-x'), 'FIELD dataset card stored private');
await post({ kind: 'run_start', run: { id: 'run-field-dataset', name: 'must inherit privacy', visibility: 'public', dataset_id: 'fsp/field-x', config: {} } });
await post({ kind: 'run_start', run: { id: 'run-unknown-dataset', name: 'unknown dataset fails closed', visibility: 'public', dataset_id: 'missing/dataset', config: {} } });
ok(raw.prepare("SELECT visibility FROM runs WHERE id='run-field-dataset'").get().visibility === 'private', 'run referencing a FIELD dataset inherits private visibility');
ok(raw.prepare("SELECT visibility FROM runs WHERE id='run-unknown-dataset'").get().visibility === 'private', 'run referencing an unknown dataset fails closed');

await post({ kind: 'item', item: { type: 'model', id: 'm/public', name: 'public model', visibility: 'public', card: {} } });
await post({ kind: 'item', item: { type: 'model', id: 'm/private', name: 'private model', visibility: 'private', card: {} } });
await post({ kind: 'item', item: { type: 'suite', id: 's/public', name: 'public suite', visibility: 'public', card: {} } });
await post({ kind: 'item', item: { type: 'suite', id: 's/private', name: 'private suite', visibility: 'private', card: {} } });
await post({ kind: 'run_start', run: { id: 'run-public-refs', name: 'public refs', visibility: 'public', model_id: 'm/public', suite_id: 's/public' } });
await post({ kind: 'run_start', run: { id: 'run-private-model', name: 'private model ref', visibility: 'public', model_id: 'm/private' } });
await post({ kind: 'run_start', run: { id: 'run-private-suite', name: 'private suite ref', visibility: 'public', suite_id: 's/private' } });
await post({ kind: 'run_start', run: { id: 'run-unknown-model', name: 'unknown model ref', visibility: 'public', model_id: 'missing/model' } });
await post({ kind: 'run_start', run: { id: 'run-unknown-suite', name: 'unknown suite ref', visibility: 'public', suite_id: 'missing/suite' } });
ok(raw.prepare("SELECT visibility FROM runs WHERE id='run-public-refs'").get().visibility === 'public', 'run with explicitly public model and suite stays public');
ok(raw.prepare("SELECT visibility FROM runs WHERE id='run-private-model'").get().visibility === 'private', 'run referencing a private model inherits privacy');
ok(raw.prepare("SELECT visibility FROM runs WHERE id='run-private-suite'").get().visibility === 'private', 'run referencing a private suite inherits privacy');
ok(raw.prepare("SELECT visibility FROM runs WHERE id='run-unknown-model'").get().visibility === 'private', 'run referencing an unknown model fails closed');
ok(raw.prepare("SELECT visibility FROM runs WHERE id='run-unknown-suite'").get().visibility === 'private', 'run referencing an unknown suite fails closed');
await post({ kind: 'telemetry', sample: { node: 'robot-a', run_id: 'run-field-dataset', t: new Date().toISOString(), gpu_util: 50 } });
await post({ kind: 'telemetry', sample: { node: 'robot-a', run_id: 'run-sim1', t: new Date().toISOString(), gpu_util: 40 } });
let [, telemetry] = await call('/api/telemetry');
ok(!telemetry.samples.some(x => x.run_id === 'run-field-dataset') && telemetry.samples.some(x => x.run_id === 'run-sim1'), 'public telemetry excludes samples tied to private runs');
raw.prepare("INSERT INTO runs (id, name, kind, visibility, config, summary, started, status) VALUES ('run-old', 'old', 'eval', 'public', '{}', '{\"label\":\"FIELD\"}', '2026-01-01', 'done')").run();
[, pub] = await call('/api/runs'); ok(!pub.runs.some(r => r.id === 'run-old'), 'a FIELD row stored public before this change is still hidden');
ok((await call('/api/runs/run-old'))[0] === 404, '... also by id');

// Field status is members, runner and admin only. Its underlying FIELD runs stay private.
await post({ kind: 'run_start', run: { id: 'run-rover-status', name: 'rover private identity', kind: 'rover_status', visibility: 'private', config: { label: 'FIELD', source: 'field' } } });
await post({ kind: 'run_end', run_id: 'run-rover-status', status: 'running', summary: { kind: 'rover_status', label: 'FIELD', robot: 'private-rover-id', site: 'S01', t: Date.now()/1000, recording: 'private-session-name', pending: 2, pending_bytes: 4096, shadow_package: 'deadbeef' } });
await post({ kind: 'run_start', run: { id: 'run-field-session', name: 'private session identity', kind: 'field_session', visibility: 'private', config: { label: 'FIELD', source: 'field' } } });
await post({ kind: 'run_end', run_id: 'run-field-session', status: 'done', summary: { kind: 'field_session', label: 'FIELD', robot: 'private-rover-id', site: 'S01', hours: 1.5, km: 2.25, walk_ins: 3, clips: { kept: 7 }, manifest_ok: true } });
let [pulseSt] = await call('/api/field/status');
ok(pulseSt === 404, 'anonymous field status is not available');
let [, pulse] = await call('/api/field/status', null, 'runner-t');
ok(pulse.rovers_seen === 1 && pulse.rovers_reporting === 1 && pulse.shadow_ready === 1 && pulse.recording_now === 1, 'public field pulse aggregates live rover readiness');
ok(pulse.sessions_checked === 1 && pulse.verified_sessions === 1 && pulse.hours === 1.5 && pulse.km === 2.25 && pulse.walk_ins === 3 && pulse.clips === 7, 'public field pulse aggregates verified session outcomes');
ok(pulse.pending_uploads === 2 && pulse.pending_bytes === 4096, 'public field pulse aggregates upload backlog');
ok(!JSON.stringify(pulse).includes('private-rover-id') && !JSON.stringify(pulse).includes('private-session-name') && !JSON.stringify(pulse).includes('S01'), 'public field pulse does not expose rover, session or site identifiers');
[, pub] = await call('/api/runs');
ok(!pub.runs.some(x => x.id === 'run-rover-status' || x.id === 'run-field-session'), 'underlying FIELD status and session records remain private');
// the results table only appends: a re-scored cell must count once (latest post), not twice
await post({ kind: 'result', result: { suite_id: 's1', scenario_id: 'person@day-clear', model_id: 'm/a', run_id: 'run-sim1', trials: 1, passes: 0 } });
await new Promise(r => setTimeout(r, 5));
await post({ kind: 'result', result: { suite_id: 's1', scenario_id: 'person@day-clear', model_id: 'm/a', run_id: 'run-sim1', trials: 22, passes: 11 } });
await post({ kind: 'result', result: { suite_id: 's1', scenario_id: 'person@day-clear', model_id: 'm/b', run_id: 'run-sim1', trials: 5, passes: 5 } });
let [, rs] = await call('/api/results?suite=s1');
ok(rs.results.length === 2 && rs.results.find(x => x.model_id === 'm/a').trials === 22, 're-posted result cell counts once, latest post wins');
// results must not leak a FIELD run stored public before the FIELD rules existed, and an orphan result
// (no run) is private unless its model is explicitly public
await post({ kind: 'result', result: { suite_id: 's2', scenario_id: 'old-field', model_id: 'm/a', run_id: 'run-old', trials: 3, passes: 3 } });
await post({ kind: 'result', result: { suite_id: 's2', scenario_id: 'orphan', model_id: 'm/orphan', run_id: null, trials: 4, passes: 4 } });
let [, rs2] = await call('/api/results?suite=s2');
ok(rs2.results.length === 0, 'results of a FIELD run stored public, and orphan results, are hidden from the public');
let [, rs2m] = await call('/api/results?suite=s2', null, 'runner-t');
ok(rs2m.results.length === 2, 'runner still sees those results');
await post({ kind: 'item', item: { type: 'model', id: 'm/orphan', name: 'orphan model', visibility: 'public', card: {} } });
await post({ kind: 'result', result: { suite_id: 's3', scenario_id: 'orphan-public-model', model_id: 'm/orphan', run_id: null, trials: 2, passes: 2 } });
// a fresh suite id: anonymous /api reads are cached 15 s, so re-reading s2 here would return the stale empty reply
let [, rs3] = await call('/api/results?suite=s3');
ok(rs3.results.length === 1 && rs3.results[0].scenario_id === 'orphan-public-model', 'orphan result with an explicitly public model stays public');
// private/ blobs: the field calibration the GPU machine reads; never public, no shared cache
await post({ kind: 'blob', blob: { key: 'private/field/ugv-001-3.json', ctype: 'application/json', b64: b64('{"params":[]}') } });
ok((await call('/api/blob/private/field/ugv-001-3.json'))[0] === 404, 'private blob hidden from the public');
let [ps, pb] = await call('/api/blob/private/field/ugv-001-3.json', null, 'runner-t'); ok(ps === 200 && Array.isArray(pb.params), 'runner reads the private blob');
// a FIELD tag inside a JSON blob payload is refused, and an unscoped blob key is not public by default
[st] = await post({ kind: 'blob', blob: { key: 'data/x.json', ctype: 'application/json', b64: b64(JSON.stringify({ label: 'FIELD', v: 1 })) } });
ok(st === 403, 'JSON blob with a FIELD label inside is refused');
[st] = await post({ kind: 'blob', blob: { key: 'data/y.json', ctype: 'application/json', b64: b64(JSON.stringify({ label: 'SIM', v: 1 })) } });
ok(st === 200 && (await call('/api/blob/data/y.json'))[0] === 404, 'SIM JSON blob without a run is stored but not publicly readable');
// replay frames are public only via their manifest's run: no manifest, no public read
ok((await call('/api/blob/replays/m/f001.jpg'))[0] === 404, 'replay frame with no manifest is not publicly readable');
await post({ kind: 'blob', blob: { key: 'replays/m/manifest.json', ctype: 'application/json', b64: b64(JSON.stringify({ schema: 'hj.replay/0.1', label: 'SIM', run_id: 'run-sim1', frames: [] })) } });
ok((await call('/api/blob/replays/m/f001.jpg'))[0] === 200, 'replay frame is public once its manifest names a public run');
await post({ kind: 'blob', blob: { key: 'samples/run-sim1/f.jpg', ctype: 'image/jpeg', b64: b64('jpg') } });
ok((await call('/api/blob/samples/run-sim1/f.jpg'))[0] === 200, 'sample frame under a public run is publicly readable');
await post({ kind: 'run_start', run: { id: 'run-fc1', name: 'sim against the field', visibility: 'private', config: { recipe: 'field-check', pipeline_run_ref: 'run-pipe1' } } });
let [, side] = await call('/api/runs?pipeline=run-pipe1'); ok(side.runs.length === 0 && side.members_only === 1, 'public sees that a members-only result exists beside the run, not the result');
[, side] = await call('/api/runs?pipeline=run-pipe1', null, 'runner-t'); ok(side.runs.length === 1, 'members see it');
// per-image bootstrap rows travel with the full eval only: the compact eval keeps the interval, not the rows
await post({ kind: 'blob', blob: { key: 'evals/run-sim1/aaaa11112222.json', ctype: 'application/json', b64: b64(JSON.stringify({ label: 'SIM', source: 'synthetic', map50: 0.9, map50_ci95: [0.85, 0.93], map50_bootstrap: { lo: 0.85, hi: 0.93, n_boot: 2000 }, per_image_scores: [{ tps: { person: [[0.9, 1]] }, n_gt: { person: 1 } }], rows: [{ class: 'person', condition: 'day-clear', trials: 1, passes: 1 }] })) } });
let [, evc] = await call('/api/evals?run=run-sim1');
ok(evc.evals.length === 1 && evc.evals[0].eval.map50_ci95?.[0] === 0.85 && !('per_image_scores' in evc.evals[0].eval) && !('rows' in evc.evals[0].eval), 'compact eval keeps the mAP50 interval, drops per-image rows and rows');
let [, evf] = await call('/api/evals?run=run-sim1&full=1');
ok(evf.evals.length === 1 && Array.isArray(evf.evals[0].eval.per_image_scores) && evf.evals[0].eval.per_image_scores.length === 1, 'full eval keeps the per-image rows the interval came from');
// ---- live heartbeats: POST /api/runs/<id>/heartbeat, GET .../live, staleness at 300 s
const hb = (id, body, token = 'runner-t') => call('/api/runs/' + id + '/heartbeat', body, token);
await post({ kind: 'run_start', run: { id: 'run-live1', name: 'live sim', visibility: 'public', config: { source: 'synthetic' } } });
await post({ kind: 'run_start', run: { id: 'run-live2', name: 'live stale', visibility: 'public', config: { source: 'synthetic' } } });
await post({ kind: 'run_start', run: { id: 'run-fld2', name: 'live field', visibility: 'public', config: { label: 'FIELD' } } });
await post({ kind: 'run_start', run: { id: 'run-live3', name: 'live field tag', visibility: 'public', config: { source: 'synthetic' } } });
ok((await hb('run-live1', { run_id: 'run-live1', stage: 'patrol', iter: 1 }, null))[0] === 401, 'heartbeat without a token is refused');
ok((await hb('run-live1', { stage: 'patrol' }, 'wrong-t'))[0] === 401, 'heartbeat with a wrong token is refused');
ok((await hb('run-nope', { stage: 'patrol' }))[0] === 404, 'heartbeat for an unknown run is 404');
ok((await hb('run-live1', { run_id: 'run-live2', stage: 'patrol' }))[0] === 400, 'heartbeat run_id must match the URL');
ok((await hb('run-live1', { stage: 'patrol', log_tail: 'x'.repeat(2049) }))[0] === 413, 'heartbeat log_tail over 2 KB is refused');
ok((await hb('run-live1', { stage: 'patrol', metrics: Object.fromEntries(Array.from({ length: 33 }, (_, i) => ['m' + i, i])) }))[0] === 400, 'heartbeat with more than 32 metrics is refused');
ok((await hb('run-live1', { stage: 'patrol', ts: 'not-a-time' }))[0] === 400, 'heartbeat with an unusable ts is refused');
let [hs, hb1] = await hb('run-live1', { run_id: 'run-live1', stage: 'patrol', iter: 42, iters_total: 99, epoch: 3, progress: 0.42, metrics: { 'train/loss': 0.5 }, log_tail: 'iter 42 ok', ts: new Date().toISOString() });
ok(hs === 200 && hb1.live_status === 'running' && hb1.heartbeat_age_s <= 5, 'heartbeat stored, run live and fresh');
let [, live1] = await call('/api/runs/run-live1/live');
ok(live1.live_status === 'running' && live1.live_iter === 42 && live1.live_iters_total === 99 && live1.live_progress === 0.42 && live1.live_metrics['train/loss'] === 0.5 && live1.log_tail === null && live1.live_series.length === 1 && live1.live_series[0].iter === 42, 'public /live shows the heartbeat fields and one series point');
let [, run1] = await call('/api/runs/run-live1');
ok(run1.run.live_status === 'running' && run1.run.live_iter === 42 && !('log_tail' in run1.run) && !('live_series' in run1.run), 'public GET run carries the live fields, series only on /live');
await hb('run-live1', { iter: 43 });
let [, run1b] = await call('/api/runs/run-live1', null, 'runner-t');
ok(run1b.run.live_iter === 43 && run1b.run.live_stage === 'patrol' && run1b.run.log_tail === 'iter 42 ok', 'a heartbeat with omitted fields keeps the previous stage and log_tail');
await hb('run-live1', { log_tail: 'wrote /home/marco/runs/x.log' });
let [, run1c] = await call('/api/runs/run-live1', null, 'runner-t');
ok(run1c.run.log_tail === 'wrote x.log', 'a home-folder path in log_tail is stripped before storage');
// staleness: a heartbeat 400 s old reads stalled, and ending the run never re-labels it stalled
await hb('run-live2', { stage: 'patrol', iter: 10, iters_total: 99, progress: 0.1, ts: new Date(Date.now() - 400e3).toISOString() });
let [, live2] = await call('/api/runs/run-live2/live', null, 'runner-t');
ok(live2.live_status === 'stalled' && live2.heartbeat_age_s >= 300, 'no heartbeat for >300 s reads stalled');
await post({ kind: 'run_end', run_id: 'run-live2', status: 'done', summary: { best_map50: 0.7 } });
[, live2] = await call('/api/runs/run-live2/live', null, 'runner-t');
ok(live2.live_status === 'finished', 'a finished run is never re-labelled stalled by an old heartbeat');
const lastLive2 = live2.last_heartbeat_at;
const [, lateBeat] = await hb('run-live2', {stage: 'waiting', iter: 11});
ok(lateBeat.ignored && lateBeat.live_status === 'finished', 'terminal heartbeat is acknowledged and ignored');
[, live2] = await call('/api/runs/run-live2/live', null, 'runner-t');
ok(live2.last_heartbeat_at === lastLive2 && live2.live_stage === 'patrol' && live2.live_iter === 10, 'late heartbeat cannot rewrite terminal telemetry');
raw.prepare("UPDATE runs SET last_heartbeat_at = ? WHERE id = 'run-live2'").run('2100-01-01T00:00:00.000Z');
[, live2] = await call('/api/runs/run-live2/live', null, 'runner-t');
ok(live2.last_heartbeat_at === null && live2.heartbeat_age_s === null, 'legacy heartbeat after terminal end is not presented as liveness');

raw.prepare("UPDATE runs SET status = ? WHERE id = 'run-live2'").run('cancelled');
[, live2] = await call('/api/runs/run-live2/live', null, 'runner-t');
ok(live2.status === 'cancelled' && live2.live_status === 'cancelled', 'a cancelled run stays cancelled even with an old heartbeat');
// the v6 case: a run still 'running' that never sent a heartbeat is judged by its start time
raw.prepare("INSERT INTO runs (id, name, kind, visibility, config, summary, started, status) VALUES ('run-live-old', 'old no heartbeat', 'train', 'public', '{}', '{}', '2026-01-01T00:00:00.000Z', 'running')").run();
let [, liveOld] = await call('/api/runs/run-live-old/live', null, 'runner-t');
ok(liveOld.live_status === 'stalled', 'a running run that never sent a heartbeat and started >300 s ago reads stalled');
await post({ kind: 'run_start', run: { id: 'run-live-fresh', name: 'fresh', visibility: 'public', config: {} } });
let [, liveFresh] = await call('/api/runs/run-live-fresh/live', null, 'runner-t');
ok(liveFresh.live_status === 'running', 'a freshly started run with no heartbeat yet reads running, not stalled');
// FIELD privacy: a FIELD run's heartbeat is stored, but never served to the public
await hb('run-fld2', { stage: 'patrol', iter: 7, metrics: { 'train/loss': 0.1 }, log_tail: 'field secret note' });
ok((await call('/api/runs/run-fld2'))[0] === 404, 'FIELD run heartbeat does not leak through the public run endpoint');
ok((await call('/api/runs/run-fld2/live'))[0] === 404, '... nor through the public /live endpoint');
ok(raw.prepare("SELECT live_log_tail FROM runs WHERE id='run-fld2'").get().live_log_tail === 'field secret note', 'FIELD heartbeat is stored, just never served publicly');
let [, liveFld] = await call('/api/runs/run-fld2/live', null, 'runner-t');
ok(liveFld.live_status === 'running' && liveFld.log_tail === 'field secret note', 'runner still sees the FIELD run live fields');
// a heartbeat that declares itself FIELD flips its run private, like run_end and eval blobs
await hb('run-live3', { stage: 'patrol', label: 'FIELD', log_tail: 'x' });
ok(raw.prepare("SELECT visibility FROM runs WHERE id='run-live3'").get().visibility === 'private', 'a heartbeat declaring FIELD flips its run private');
ok((await call('/api/runs/run-live3/live'))[0] === 404, '... and its live endpoint goes dark for the public');
// the series is bounded: 205 heartbeats keep only the last 200 points
await post({ kind: 'run_start', run: { id: 'run-cap', name: 'cap', visibility: 'public', config: {} } });
for (let i = 0; i < 205; i++) await hb('run-cap', { stage: 'patrol', iter: i, progress: i / 204 });
let [, liveCap] = await call('/api/runs/run-cap/live', null, 'runner-t');
ok(liveCap.live_series.length === 200 && liveCap.live_series[0].iter === 5 && liveCap.live_series[199].iter === 204, 'live series keeps only the last 200 heartbeat points');

// ---- compact public observatory payload: selected evidence, one pipeline and downsampled host telemetry
await post({ kind: 'item', item: { type: 'robot', id: 'obs/rover', name: 'Observatory rover', summary: 'Test rover', visibility: 'public', card: { form: 'wheeled', sensors: [{ type: 'rgb' }] } } });
const manifestDigest='ab'.repeat(32);
await post({ kind: 'item', item: { type: 'model', id: 'hj/patrol-det-b-full', name: 'Detector', visibility: 'public', card: { label: 'SIM', eval: { map50: 0.91, recall: { fence_damage: 0.56 }, attestation: { signed: true, manifest_sha256: manifestDigest, manifest_b64: 'large-secret-payload' } } } } });
await post({ kind: 'item', item: { type: 'model', id: 'm/field-observatory', name: 'Field model', visibility: 'public', card: { label: 'FIELD' } } });
await post({ kind: 'run_start', run: { id: 'run-observatory-pipeline', name: 'Observatory pipeline', kind: 'pipeline', visibility: 'public', config: { source: 'synthetic' } } });
raw.prepare("UPDATE runs SET summary = ? WHERE id = ?").run(JSON.stringify({ label: 'SIM', stages: { render: { status: 'done' }, export: { status: 'failed', note: 'ONNX parity failed' }, patrol: { status: 'running' } } }), 'run-observatory-pipeline');
await hb('run-observatory-pipeline', { stage: 'patrol', progress: 0.617 });
await post({ kind: 'run_start', run: { id: 'run-observatory-field', name: 'Private field pipeline', kind: 'pipeline', visibility: 'public', config: { label: 'FIELD' } } });
await post({ kind: 'run_start', run: { id: 'run-observatory-stalled', name: 'Stalled pipeline', kind: 'pipeline', visibility: 'public', config: { source: 'synthetic' } } });
raw.prepare('UPDATE runs SET started = ?, last_heartbeat_at = ? WHERE id = ?')
  .run('2099-01-01T00:00:00.000Z', '2020-01-01T00:00:00.000Z', 'run-observatory-stalled');
// Keep both public fixtures in the same 30-minute bucket even when CI starts at a boundary.
const obsNow = Math.floor(Date.now() / 1800e3) * 1800e3 - 120e3;
await post({ kind: 'telemetry', sample: { node: 'dgx-observatory', run_id: 'run-observatory-pipeline', t: new Date(obsNow - 60e3).toISOString(), gpu_util: 42, temp_c: 61 } });
await post({ kind: 'telemetry', sample: { node: 'dgx-observatory', run_id: 'run-observatory-pipeline', t: new Date(obsNow).toISOString(), gpu_util: 57, temp_c: 64 } });
await post({ kind: 'telemetry', sample: { node: 'dgx-observatory', run_id: 'run-observatory-field', t: new Date(obsNow + 1e3).toISOString(), gpu_util: 99, temp_c: 88 } });
let [, obs] = await call('/api/observatory');
ok(obs.pipeline?.id === 'run-observatory-pipeline' && obs.pipeline.live_stage === 'patrol' && obs.pipeline.summary.stages.export.status === 'failed', 'a newer stalled pipeline cannot displace the active public pipeline or its release blocker');
ok(obs.counts.robot >= 1 && obs.counts.model >= 1 && obs.items.some(x => x.id === 'hj/patrol-det-b-full') && obs.items.some(x => x.id === 'obs/rover'), 'observatory returns registry counts and only the selected public robot/model cards');
ok(!obs.items.some(x => x.id === 'm/field-observatory') && obs.run_count > 0, 'observatory excludes FIELD items while reporting public run count');
const obsDetector = obs.items.find(x => x.id === 'hj/patrol-det-b-full');
ok(obsDetector?.card?.eval?.attestation?.signed === true && obsDetector.card.eval.attestation.manifest_sha256 === manifestDigest && !('manifest_b64' in obsDetector.card.eval.attestation), 'observatory retains attestation digest but strips embedded manifest bytes');
ok(obs.telemetry_node && obs.telemetry.length === 1 && obs.telemetry[0].gpu_util === 57 && obs.telemetry[0].run_id === 'run-observatory-pipeline', 'observatory downsamples telemetry per node and excludes FIELD-run samples before bucketing');
ok(obs.telemetry_stats.raw_count === 2 && obs.telemetry_stats.peak_gpu === 57 && obs.telemetry_stats.peak_temp === 64 && obs.telemetry_stats.plotted_bins === 1, 'observatory preserves raw telemetry peaks while plotting a downsampled series');
ok(!('runs' in obs) && !('results' in obs) && !('jobs' in obs), 'observatory payload omits full run archive, result matrix and job archive');
ok(JSON.stringify(obs).length < 20000, 'observatory payload stays compact');
let [, home] = await call('/api/home');
ok(home.runs > 0 && home.counts.model >= 1 && home.last && typeof home.last.name === 'string', 'story home returns counts and a compact latest-run summary');
ok(Object.keys(home.last.summary || {}).every(k => k === 'label'), 'story home does not return the full latest-run summary payload');
raw.prepare("UPDATE runs SET summary = ? WHERE id = ?")
  .run(JSON.stringify({label:"SIM",stages:{export:{status:"failed",note:"parity missing"},patrol:{status:"running"}},links:{patrol_run:"run-ob-child",nav_run:"run-ob-nav",private_run:"run-fld2"}}),'run-observatory-pipeline');
raw.prepare("INSERT INTO runs (id,name,kind,visibility,config,summary,started,status,last_heartbeat_at,live_stage,live_progress,live_metrics) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)")
  .run('run-ob-child','observatory patrol','train','public','{"source":"synthetic"}','{}','2099-01-01T00:01:00.000Z','running',new Date().toISOString(),'patrol',0.16,'{"detect_rate":0.22,"stale_share":0.74}');
raw.prepare("INSERT INTO runs (id,name,kind,visibility,config,summary,started,status) VALUES (?,?,?,?,?,?,?,?)")
  .run('run-ob-nav','observatory navigation','train','public','{"source":"synthetic"}','{"label":"SIM","navigation":{"planners":{"shortest":{"regret_mean":0.18,"km":24,"wh":1300,"stucks_per_km":0.41},"learned":{"regret_mean":0.06,"km":25,"wh":1200,"stucks_per_km":0.26}},"curve":[{"round":0,"regret":0.18},{"round":1,"regret":0.06}]}}','2099-01-01T00:02:00.000Z','done');
raw.prepare("INSERT INTO metrics (run_id,step,t,key,value) VALUES (?,?,?,?,?)").run('run-ob-child',1,1796780000,'detect_rate',0.22);
raw.prepare("INSERT INTO metrics (run_id,step,t,key,value) VALUES (?,?,?,?,?)").run('run-ob-child',1,1796780000,'stale_share',0.74);
raw.prepare("INSERT INTO metrics (run_id,step,t,key,value) VALUES (?,?,?,?,?)").run('run-fld2',1,1796780000,'detect_rate',0.99);
// A long detector series must retain its newest epoch without crowding out the other metrics.
const insertEpoch = raw.prepare('INSERT INTO metrics (run_id, step, t, key, value) VALUES (?, ?, ?, ?, ?)');
for (let epoch = 0; epoch < 1300; epoch++) {
  insertEpoch.run('run-ob-child', epoch, 1796780010 + epoch, 'val/map50', epoch / 1300);
}
let [, observatory] = await call('/api/observatory?fresh=learning-test');
ok(observatory.pipeline?.id === 'run-observatory-pipeline', 'observatory selects the active public pipeline');
ok(observatory.pipeline?.summary?.stages?.export?.status === 'failed', 'observatory exposes release-gate stage state');
ok(observatory.children.some(x => x.id === 'run-ob-child'), 'observatory resolves linked public child runs');
ok(observatory.children.find(x => x.id === 'run-ob-nav')?.summary?.navigation?.curve?.length === 2, 'observatory retains compact navigation learning curve');
ok(observatory.metrics['run-ob-child']?.detect_rate?.[0]?.[1] === 0.22, 'observatory returns compact checkpoint time series');
const epochs = observatory.metrics['run-ob-child']['val/map50'];
ok(epochs.length <= 64 && epochs[0][0] === 0 && epochs.at(-1)[0] === 1299,
  'detector series retains its first and latest epoch within the observatory payload budget');
ok(Array.isArray(observatory.telemetry), 'observatory returns downsampled telemetry array');
ok(!observatory.pipeline.summary.links.private_run, 'observatory omits private linked run identifiers');
ok(!observatory.metrics['run-fld2'], 'observatory never leaks metrics for a private FIELD run');
ok(JSON.stringify(observatory).length < 30000, 'observatory linked-run analytics payload remains compact');

const partial = {partial:true, layers:[{layer:'MUSAN noise stress', outcome:'pass', hours:2, false_alarms_per_h:0,
  rows:[{name:'False alarms per hour', value:0, label:'PUBLIC AUDIO'}], private_path:'/private/noise.wav'}]};
raw.prepare("UPDATE runs SET summary = json_set(summary, '$.scorecard', json(?), '$.links.audio_run', ?) WHERE id = ?")
  .run(JSON.stringify(partial), 'run-ob-child', 'run-observatory-pipeline');
const [, partialObs] = await call('/api/observatory?fresh=interim-evidence');
const [, partialRun] = await call('/api/runs/run-observatory-pipeline');
ok(partialRun.run?.summary?.scorecard?.partial === true && partialObs.pipeline?.checks?.noise?.false_alarms_per_h === 0,
  'interim evidence appears in both public views and retains measured zero');
ok(!JSON.stringify([partialRun, partialObs]).includes('/private/noise.wav'), 'interim evidence uses the public field allowlist');

await post({ kind: 'run_start', run: { id: 'run-named', name: 'full run ugv001 and UGV-001-3', visibility: 'public', config: { source: 'synthetic' } } });
let [, named] = await call('/api/runs?fresh=unit-name');
const namedRow = named.runs.find(r => r.id === 'run-named');
ok(namedRow && !/ugv-?\d/i.test(JSON.stringify(namedRow)) && namedRow.name.includes('rover'), 'public run names do not carry a rover unit id');
let [, namedRunner] = await call('/api/runs?fresh=unit-name', null, 'runner-t');
ok(/ugv001/i.test(namedRunner.runs.find(r => r.id === 'run-named').name), 'runner still sees the recorded run name');
await post({ kind: 'item', item: { type: 'model', id: 'm/patrol-sim', name: 'learned patrol', visibility: 'public', card: { family: 'patrol', source: 'synthetic', eval: { detect_rate: 0.33, suite: 'fsp/patrol-sim' } } } });
let [, labelled] = await call('/api/items?type=model&fresh=sim-label');
ok(labelled.items.find(x => x.id === 'm/patrol-sim').card.label === 'SIM', 'a synthetic patrol card is labelled SIM on read');
const shaA = 'ab'.repeat(32), shaB = 'cd'.repeat(32);
await post({ kind: 'item', item: { type: 'model', id: 'm/guard', name: 'guard', visibility: 'public', card: { eval: { map50: 0.9, test_set_sha256: shaA, scorer_version: 3 } } } });
let [guardSt] = await post({ kind: 'item', item: { type: 'model', id: 'm/guard', name: 'guard', visibility: 'public', card: { eval: { map50: 0.4, test_set_sha256: shaB } } } });
ok(guardSt === 409, 'a model card scored on another test set is refused');
await post({ kind: 'item', item: { type: 'model', id: 'm/guard', name: 'guard', visibility: 'public', card: { label: 'SIM', eval: { map50: 0.91, test_set_sha256: shaA } } } });
const kept = JSON.parse(raw.prepare("SELECT card FROM items WHERE type='model' AND id='m/guard'").get().card);
ok(kept.eval.map50 === 0.91 && kept.eval.previous.map50 === 0.9, 'same-split update keeps the previous score');
await post({ kind: 'item', item: { type: 'model', id: 'm/guard', name: 'guard renamed', visibility: 'public', card: { label: 'SIM' } } });
const still = JSON.parse(raw.prepare("SELECT card FROM items WHERE type='model' AND id='m/guard'").get().card);
ok(still.eval.map50 === 0.91, 'an update without a score does not wipe the recorded score');

process.exit(bad ? 1 : 0);
