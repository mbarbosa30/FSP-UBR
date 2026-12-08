// FIELD rules in the Worker, against an in-memory D1 stand-in (node:sqlite): node worker/test_field.mjs
// Not part of the deployed Worker (wrangler bundles worker/index.js and what it imports).
import { readFileSync } from 'node:fs';
let sqlite; try { sqlite = await import('node:sqlite'); } catch { console.log('node:sqlite unavailable'); process.exit(0); }
const W = (await import('./index.js')).default;
const raw = new sqlite.DatabaseSync(':memory:');
for (const f of ['0001_init.sql', '0002_blobs.sql']) raw.exec(readFileSync(new URL('../migrations/' + f, import.meta.url), 'utf8'));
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
let [, ev] = await call('/api/evals'); ok(ev.evals.length === 0, 'FIELD eval hidden from the public');
await post({ kind: 'run_end', run_id: 'run-sim1', status: 'done', summary: { best_map50: 0.8 } });
[, pub] = await call('/api/runs'); ok(pub.runs.some(r => r.id === 'run-sim1'), 'SIM run_end keeps the run public');
await post({ kind: 'item', item: { type: 'dataset', id: 'fsp/field-x', name: 'x', visibility: 'public', card: { source: 'FIELD' } } });
let [, it] = await call('/api/items?type=dataset'); ok(!it.items.some(x => x.id === 'fsp/field-x'), 'FIELD dataset card stored private');
await post({ kind: 'run_start', run: { id: 'run-field-dataset', name: 'must inherit privacy', visibility: 'public', dataset_id: 'fsp/field-x', config: {} } });
await post({ kind: 'run_start', run: { id: 'run-unknown-dataset', name: 'unknown dataset fails closed', visibility: 'public', dataset_id: 'missing/dataset', config: {} } });
ok(raw.prepare("SELECT visibility FROM runs WHERE id='run-field-dataset'").get().visibility === 'private', 'run referencing a FIELD dataset inherits private visibility');
ok(raw.prepare("SELECT visibility FROM runs WHERE id='run-unknown-dataset'").get().visibility === 'private', 'run referencing an unknown dataset fails closed');
await post({ kind: 'telemetry', sample: { node: 'robot-a', run_id: 'run-field-dataset', t: new Date().toISOString(), gpu_util: 50 } });
await post({ kind: 'telemetry', sample: { node: 'robot-a', run_id: 'run-sim1', t: new Date().toISOString(), gpu_util: 40 } });
let [, telemetry] = await call('/api/telemetry');
ok(!telemetry.samples.some(x => x.run_id === 'run-field-dataset') && telemetry.samples.some(x => x.run_id === 'run-sim1'), 'public telemetry excludes samples tied to private runs');
raw.prepare("INSERT INTO runs (id, name, kind, visibility, config, summary, started, status) VALUES ('run-old', 'old', 'eval', 'public', '{}', '{\"label\":\"FIELD\"}', '2026-01-01', 'done')").run();
[, pub] = await call('/api/runs'); ok(!pub.runs.some(r => r.id === 'run-old'), 'a FIELD row stored public before this change is still hidden');
ok((await call('/api/runs/run-old'))[0] === 404, '... also by id');
// the results table only appends: a re-scored cell must count once (latest post), not twice
await post({ kind: 'result', result: { suite_id: 's1', scenario_id: 'person@day-clear', model_id: 'm/a', run_id: 'run-sim1', trials: 1, passes: 0 } });
await new Promise(r => setTimeout(r, 5));
await post({ kind: 'result', result: { suite_id: 's1', scenario_id: 'person@day-clear', model_id: 'm/a', run_id: 'run-sim1', trials: 22, passes: 11 } });
await post({ kind: 'result', result: { suite_id: 's1', scenario_id: 'person@day-clear', model_id: 'm/b', run_id: 'run-sim1', trials: 5, passes: 5 } });
let [, rs] = await call('/api/results?suite=s1');
ok(rs.results.length === 2 && rs.results.find(x => x.model_id === 'm/a').trials === 22, 're-posted result cell counts once, latest post wins');
// private/ blobs: the field calibration the GPU machine reads; never public, no shared cache
await post({ kind: 'blob', blob: { key: 'private/field/ugv-001-3.json', ctype: 'application/json', b64: b64('{"params":[]}') } });
ok((await call('/api/blob/private/field/ugv-001-3.json'))[0] === 404, 'private blob hidden from the public');
let [ps, pb] = await call('/api/blob/private/field/ugv-001-3.json', null, 'runner-t'); ok(ps === 200 && Array.isArray(pb.params), 'runner reads the private blob');
await post({ kind: 'run_start', run: { id: 'run-fc1', name: 'sim against the field', visibility: 'private', config: { recipe: 'field-check', pipeline_run_ref: 'run-pipe1' } } });
let [, side] = await call('/api/runs?pipeline=run-pipe1'); ok(side.runs.length === 0 && side.members_only === 1, 'public sees that a members-only result exists beside the run, not the result');
[, side] = await call('/api/runs?pipeline=run-pipe1', null, 'runner-t'); ok(side.runs.length === 1, 'members see it');
process.exit(bad ? 1 : 0);
