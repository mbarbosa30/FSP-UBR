// Signed results: the Worker checks the ed25519 attestation gym/provenance.py attaches and stores hub_check next to it.
// node worker/test_signing.mjs   (in-memory D1 stand-in, like test_field.mjs). Optional: ATT_FIXTURE=<json> checks a real gym attestation.
import { readFileSync } from 'node:fs';
import { generateKeyPairSync, sign as edSign, createHash } from 'node:crypto';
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
const env = { DB, RUNNER_TOKEN: 'runner-t', ASSETS: { fetch: async () => new Response('asset') } };
const post = async b => (await W.fetch(new Request('https://x.test/api/ingest', { method: 'POST', body: JSON.stringify(b), headers: { 'content-type': 'application/json', authorization: 'Bearer runner-t' } }), env)).status;
let bad = 0; const ok = (c, m) => { console.log((c ? 'ok    ' : 'FAIL  ') + m); if (!c) bad++; };

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const pub = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32);
const kid = createHash('sha256').update(pub).digest('hex').slice(0, 16);
function att(manifest, { tamper = false } = {}) {
  const m = Buffer.from(manifest), sig = edSign(null, m, privateKey);
  return { schema: 'fsp.attestation/0.1', step: 'eval', signed: true, alg: 'ed25519', key_id: kid, pubkey: pub.toString('base64'),
    manifest_sha256: createHash('sha256').update(m).digest('hex'), manifest_b64: Buffer.from(tamper ? manifest.replace('0.9', '0.99') : manifest).toString('base64'), sig: sig.toString('base64') };
}
const summ = id => JSON.parse(raw.prepare('SELECT summary FROM runs WHERE id = ?').get(id).summary);

await post({ kind: 'run_start', run: { id: 'run-a', name: 'a', visibility: 'public', config: {} } });
await post({ kind: 'run_end', run_id: 'run-a', status: 'done', summary: { map50: 0.9, attestation: att('{"map50":0.9}') } });
let hc = summ('run-a').attestation.hub_check;
ok(hc && hc.ok === true && hc.key_id === kid && hc.key_fp.length === 64, 'good signature: hub_check ok with the key fingerprint');

await post({ kind: 'run_start', run: { id: 'run-b', name: 'b', visibility: 'public', config: {} } });
await post({ kind: 'run_end', run_id: 'run-b', status: 'done', summary: { attestation: att('{"map50":0.9}', { tamper: true }) } });
hc = summ('run-b').attestation.hub_check; ok(hc && hc.ok === false && /mismatch/.test(hc.reason), 'edited manifest: refused (sha256 mismatch)');

const forged = att('{"map50":0.9}'); forged.sig = Buffer.alloc(64, 7).toString('base64');
await post({ kind: 'run_start', run: { id: 'run-c', name: 'c', visibility: 'public', config: {} } });
await post({ kind: 'run_end', run_id: 'run-c', status: 'done', summary: { attestation: { ...forged, hub_check: { ok: true } } } });
hc = summ('run-c').attestation.hub_check; ok(hc && hc.ok === false, 'a client-sent hub_check {ok:true} is replaced by the real check');

await post({ kind: 'run_start', run: { id: 'run-d', name: 'd', visibility: 'public', config: {} } });
await post({ kind: 'run_end', run_id: 'run-d', status: 'done', summary: { attestation: { manifest_sha256: 'ab', signed: false } } });
ok(summ('run-d').attestation.hub_check.ok === false, 'unsigned: recorded as not verified');

await post({ kind: 'run_start', run: { id: 'run-e', name: 'e', visibility: 'public', config: {} } });
await post({ kind: 'run_end', run_id: 'run-e', status: 'done', summary: { edge: { label: 'DGX', attestation: att('{"export":1}') } } });
ok(summ('run-e').edge.attestation.hub_check.ok === true, 'nested attestation (export) is checked too');

const ev = { label: 'SIM', map50: 0.9, test_set_sha256: 'abcdef123456', attestation: att('{"eval":1}') };
await post({ kind: 'blob', blob: { key: 'evals/run-a/abcdef123456.json', ctype: 'application/json', b64: Buffer.from(JSON.stringify(ev)).toString('base64') } });
const stored = JSON.parse(Buffer.from(raw.prepare('SELECT b64 FROM blobs WHERE key = ?').get('evals/run-a/abcdef123456.json').b64, 'base64').toString());
ok(stored.attestation.hub_check.ok === true && stored.map50 === 0.9, 'eval blob: verified and stored with hub_check');
const r = await (await W.fetch(new Request('https://x.test/api/runs/run-a'), env)).json();
ok(r.run.summary.attestation.hub_check.ok === true, 'public run read shows the verdict');

if (process.env.ATT_FIXTURE) {   // a real attestation made by gym/provenance.py + gym/sign.py
  const real = JSON.parse(readFileSync(process.env.ATT_FIXTURE, 'utf8'));
  await post({ kind: 'run_start', run: { id: 'run-py', name: 'py', visibility: 'public', config: {} } });
  await post({ kind: 'run_end', run_id: 'run-py', status: 'done', summary: { attestation: real } });
  ok(summ('run-py').attestation.hub_check.ok === true, 'gym/provenance.py attestation verifies in the Worker');
}
process.exit(bad ? 1 : 0);
