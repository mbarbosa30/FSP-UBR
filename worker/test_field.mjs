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
raw.prepare("INSERT INTO runs (id, name, kind, visibility, config, summary, started, status) VALUES ('run-old', 'old', 'eval', 'public', '{}', '{\"label\":\"FIELD\"}', '2026-01-01', 'done')").run();
[, pub] = await call('/api/runs'); ok(!pub.runs.some(r => r.id === 'run-old'), 'a FIELD row stored public before this change is still hidden');
ok((await call('/api/runs/run-old'))[0] === 404, '... also by id');
process.exit(bad ? 1 : 0);
