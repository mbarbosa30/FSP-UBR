// Public project observatory and protected write/blob boundaries. Run: node worker/test_access.mjs
// Synthetic run metadata/metrics are public; raw files and partner pages remain protected.
import { readFileSync } from 'node:fs';
let sqlite; try { sqlite = await import('node:sqlite'); } catch { console.log('node:sqlite unavailable'); process.exit(0); }
const W = (await import('./index.js')).default;
const raw = new sqlite.DatabaseSync(':memory:');
for (const f of ['0001_init.sql', '0002_blobs.sql', '0003_live.sql']) raw.exec(readFileSync(new URL('../migrations/' + f, import.meta.url), 'utf8'));
class Stmt {
  constructor(sql, args = []) { this.sql = sql; this.args = args; }
  bind(...a) { return new Stmt(this.sql, a); }
  async first() { return raw.prepare(this.sql).get(...this.args) ?? null; }
  async all() { return { results: raw.prepare(this.sql).all(...this.args) }; }
  async run() { const r = raw.prepare(this.sql).run(...this.args); return { meta: { changes: Number(r.changes) } }; }
}
const DB = { prepare: s => new Stmt(s), batch: async xs => Promise.all(xs.map(x => x.run())) };
const env = { DB, RUNNER_TOKEN: 'runner-t', ADMIN_TOKEN: 'admin-t', ASSETS: { fetch: async () => new Response('partner page') } };
const get = async (path, token) => { const r = await W.fetch(new Request('https://x.test' + path, { headers: token ? { authorization: 'Bearer ' + token } : {} }), env, {}); return [r.status, r.headers.get('cache-control'), await r.text()]; };
const post = b => W.fetch(new Request('https://x.test/api/ingest', { method: 'POST', body: JSON.stringify(b), headers: { 'content-type': 'application/json', authorization: 'Bearer runner-t' } }), env, {});
let bad = 0; const ok = (c, m) => { console.log((c ? 'ok    ' : 'FAIL  ') + m); if (!c) bad++; };
const b64 = s => Buffer.from(s).toString('base64');

ok((await get('/ubr/'))[0] === 404, 'partner page: anonymous gets 404');
ok((await get('/ubr/', 'runner-t'))[0] === 404, 'partner page: the runner token does not open it');
ok((await get('/ubr/', 'admin-t'))[0] === 200, 'partner page: admin opens it');
const [, , ubrBody] = await get('/ubr/');
ok(ubrBody.includes('This area is private'), 'partner page: anonymous gets a gated landing page, not a bare 404');
ok(!/brief|compare/.test(ubrBody), 'partner page: gated page reveals no sub-pages');
await post({ kind: 'run_start', run: { id: 'run-pub1', name: 'pub', visibility: 'public', config: { source: 'synthetic' } } });
await post({ kind: 'run_start', run: { id: 'run-prv1', name: 'prv', visibility: 'private', config: { source: 'synthetic' } } });
await post({ kind: 'blob', blob: { key: 'replays/run-pub1/f000.jpg', ctype: 'image/jpeg', b64: b64('a') } });
await post({ kind: 'blob', blob: { key: 'replays/run-prv1/f000.jpg', ctype: 'image/jpeg', b64: b64('b') } });
let [st, cc] = await get('/api/blob/replays/run-pub1/f000.jpg'); ok(st === 200 && /public/.test(cc), 'public run file: served and cached publicly');
[st] = await get('/api/blob/replays/run-prv1/f000.jpg'); ok(st === 404, 'private run file: hidden from the public');
[st, cc] = await get('/api/blob/replays/run-prv1/f000.jpg', 'runner-t'); ok(st === 200 && /no-store/.test(cc), 'private run file: runner sees it, never cached');
// live status and run endpoints strictly follow run visibility: a private run (even synthetic/SIM,
// such as field_check calibrations or FIELD_MIX patrol) is 404 for anonymous callers, 200 for runner/admin.
await post({ kind: 'run_start', run: { id: 'run-prv2', name: 'prv live', visibility: 'private', config: { source: 'synthetic', recipe: 'field-check' } } });
const hb2 = await W.fetch(new Request('https://x.test/api/runs/run-prv2/heartbeat', { method: 'POST', body: JSON.stringify({ stage: 'patrol', iter: 1 }), headers: { 'content-type': 'application/json', authorization: 'Bearer runner-t' } }), env, {});
ok(hb2.status === 200, 'heartbeat accepted for a private run');
[st] = await get('/api/runs/run-prv2'); ok(st === 404, 'private synthetic run: hidden from anonymous /api/runs/:id');
[st] = await get('/api/runs/run-prv2/live'); ok(st === 404, 'private synthetic run /live: hidden from anonymous callers');
[st] = await get('/api/runs/run-prv2/live', 'runner-t'); ok(st === 200, 'runner retains full live access to private run');
await post({ kind: 'run_start', run: { id: 'run-pub2', name: 'pub live', visibility: 'public', config: { source: 'synthetic' } } });
await W.fetch(new Request('https://x.test/api/runs/run-pub2/heartbeat', { method: 'POST', body: JSON.stringify({ stage: 'train', iter: 2, log_tail: 'secret-host-path' }), headers: { 'content-type': 'application/json', authorization: 'Bearer runner-t' } }), env, {});
[st] = await get('/api/runs/run-pub2/live'); ok(st === 200, 'public synthetic run /live: visible in the public observatory');
const [, , liveBody] = await get('/api/runs/run-pub2/live');
ok(JSON.parse(liveBody).log_tail === null, 'public live endpoint redacts runner log tail');
// Even if a field_check summary is posted on a run originally started public, ingest forces visibility='private' and hides it.
await post({ kind: 'run_start', run: { id: 'run-fc1', name: 'field check leak test', visibility: 'public', config: { source: 'synthetic' } } });
await post({ kind: 'run_end', run_id: 'run-fc1', status: 'done', summary: { label: 'SIM', source: 'synthetic', kind: 'field_check', field_check: { rows: [] } } });
[st] = await get('/api/runs/run-fc1'); ok(st === 404, 'field_check summary forces run private and hides from anonymous callers');
[st] = await get('/api/runs/run-fc1', 'admin-t'); ok(st === 200, 'admin retains access to field_check run');
await post({ kind: 'run_start', run: { id: 'run-default-public', name: 'default visibility', config: { source: 'synthetic' } } });
const defaultRun = await DB.prepare('SELECT visibility FROM runs WHERE id = ?').bind('run-default-public').first();
ok(defaultRun?.visibility === 'public', 'new synthetic runs default to public visibility');
process.exit(bad ? 1 : 0);
