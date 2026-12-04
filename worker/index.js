// huggingJorge: a lean hub for physical-AI robots, twins, scenarios, datasets, models, suites, runs and measurements.
// Static pages come from ./web (landing page at /, simulator at /sim/, hub at /hub/). This Worker serves /api/*.
// Data: Cloudflare D1 (binding DB). With no DB bound, or no runs in it yet, the API serves public-safe demo data.
import * as DEMO from './seed.js';

const TYPES = ['robot', 'twin', 'scenario', 'dataset', 'model', 'suite'];
const JOB_TYPES = ['detector_ab', 'bench_suite', 'render_batch', 'export_trt', 'eval_vlm'];
const json = (d, s = 200, h = {}) => new Response(JSON.stringify(d), { status: s, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...h } });
const err = (s, m) => json({ error: m }, s);
const nowIso = () => new Date().toISOString();

function eqConst(a, b) { if (!a || !b || a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; }
function bearer(req) { const h = req.headers.get('authorization') || ''; return h.startsWith('Bearer ') ? h.slice(7).trim() : ''; }
// Cloudflare Access: a member is someone whose signed Access token verifies against the team's keys and our app's audience.
// A plain header is never trusted: the Worker is also reachable directly on workers.dev.
let ACCESS_KEYS = null, ACCESS_KEYS_AT = 0;
const b64u = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), c => c.charCodeAt(0));
async function accessMember(req, env) {
  const jwt = req.headers.get('cf-access-jwt-assertion'); if (!jwt || !env.ACCESS_TEAM || !env.ACCESS_AUD) return false;
  try {
    const [h, p, sig] = jwt.split('.'); const head = JSON.parse(new TextDecoder().decode(b64u(h))), body = JSON.parse(new TextDecoder().decode(b64u(p)));
    if (Date.now() - ACCESS_KEYS_AT > 3600e3 || !ACCESS_KEYS) { ACCESS_KEYS = (await (await fetch(`https://${env.ACCESS_TEAM}.cloudflareaccess.com/cdn-cgi/access/certs`)).json()).keys; ACCESS_KEYS_AT = Date.now(); }
    const jwk = ACCESS_KEYS.find(k => k.kid === head.kid); if (!jwk || head.alg !== 'RS256') return false;
    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64u(sig), new TextEncoder().encode(h + '.' + p));
    const aud = [].concat(body.aud || []);
    return ok && aud.includes(env.ACCESS_AUD) && body.exp * 1000 > Date.now();
  } catch { return false; }
}
async function role(req, env) {
  const t = bearer(req);
  if (t && eqConst(t, env.ADMIN_TOKEN || '')) return 'admin';   // admin needs its own secret; the runner token never grants admin
  if (t && eqConst(t, env.RUNNER_TOKEN || '')) return 'runner';
  if (await accessMember(req, env)) return 'member';
  return 'public';
}
const canSeePrivate = r => r !== 'public';
const parse = (s, d = {}) => { try { return s ? JSON.parse(s) : d; } catch { return d; } };

// ---------- data source
async function source(env) {
  if (!env.DB) return { demo: true };
  try { const r = await env.DB.prepare('SELECT COUNT(*) AS n FROM runs').first(); return { demo: !r || r.n === 0 }; }
  catch { return { demo: true, note: 'D1 bound but not migrated' }; }
}
const vis = (rows, r) => rows.filter(x => (x.visibility || 'public') === 'public' || canSeePrivate(r));

async function listItems(env, demo, r, type) {
  if (demo) return vis(type ? DEMO.ITEMS[type] || [] : TYPES.flatMap(t => DEMO.ITEMS[t].map(x => ({ type: t, ...x }))), r).map(x => ({ type: x.type || type, ...x }));
  const q = type ? env.DB.prepare('SELECT * FROM items WHERE type = ? ORDER BY updated DESC').bind(type) : env.DB.prepare('SELECT * FROM items ORDER BY updated DESC');
  const { results } = await q.all(); return vis(results.map(x => ({ ...x, card: parse(x.card) })), r);
}
async function getItem(env, demo, r, type, id) {
  if (demo) { const x = (DEMO.ITEMS[type] || []).find(i => i.id === id); return x && vis([x], r)[0] ? { type, ...x } : null; }
  const x = await env.DB.prepare('SELECT * FROM items WHERE type = ? AND id = ?').bind(type, id).first();
  return x && vis([x], r)[0] ? { ...x, card: parse(x.card) } : null;
}
async function listRuns(env, demo, r) {
  if (demo) return vis(DEMO.RUNS, r).map(({ series, ...x }) => x);
  const { results } = await env.DB.prepare('SELECT * FROM runs ORDER BY started DESC LIMIT 500').all();
  return vis(results.map(x => ({ ...x, config: parse(x.config), summary: parse(x.summary) })), r);
}
async function getRun(env, demo, r, id) {
  if (demo) { const x = DEMO.RUNS.find(i => i.id === id); return x && vis([x], r)[0] ? x : null; }
  const x = await env.DB.prepare('SELECT * FROM runs WHERE id = ?').bind(id).first();
  if (!x || !vis([x], r)[0]) return null;
  const { results } = await env.DB.prepare('SELECT key, step, value FROM metrics WHERE run_id = ? ORDER BY key, step').bind(id).all();
  const series = {}; for (const m of results) (series[m.key] ||= []).push([m.step, m.value]);
  return { ...x, config: parse(x.config), summary: parse(x.summary), series };
}
async function getResults(env, demo, suite, r = 'public') {
  if (demo) return DEMO.RESULTS.filter(x => !suite || x.suite_id === suite);
  const sql = `SELECT res.* FROM results res LEFT JOIN runs u ON u.id = res.run_id LEFT JOIN items i ON i.type = 'model' AND i.id = res.model_id
    WHERE (? = 1 OR ((u.visibility IS NULL OR u.visibility = 'public') AND (i.visibility IS NULL OR i.visibility = 'public')))${suite ? ' AND res.suite_id = ?' : ''} ORDER BY res.t`;
  const q = suite ? env.DB.prepare(sql).bind(canSeePrivate(r) ? 1 : 0, suite) : env.DB.prepare(sql).bind(canSeePrivate(r) ? 1 : 0);
  const { results } = await q.all(); return results.map(x => ({ ...x, extra: parse(x.extra) }));
}
async function getTelemetry(env, demo, hours) {
  if (demo) return { nodes: DEMO.NODES, samples: DEMO.TELEMETRY };
  const since = new Date(Date.now() - hours * 3600e3).toISOString();
  const { results } = await env.DB.prepare('SELECT * FROM telemetry WHERE t >= ? ORDER BY t').bind(since).all();
  const ids = [...new Set(results.map(x => x.node))];
  const cfg = parse(env.NODES_JSON, []);
  return { nodes: ids.map(id => cfg.find(n => n.id === id) || { id, name: id }), samples: results };
}
async function getJobs(env, demo, r = 'public') {
  if (demo) return DEMO.JOBS;
  const { results } = await env.DB.prepare('SELECT * FROM jobs ORDER BY created DESC LIMIT 200').all();
  // the public sees that work exists, not the commands or notes
  return results.map(x => r === 'public' ? { id: x.id, type: x.type, status: x.status, node: x.node, created: x.created, updated: x.updated } : { ...x, params: parse(x.params) });
}

// ---------- writes (runner / admin)
async function ingest(env, body) {
  const db = env.DB; const t = nowIso(); const k = body.kind;
  if (k === 'item') {
    const it = body.item || {}; if (!TYPES.includes(it.type) || !it.id || !it.name) return err(400, 'item needs type, id, name');
    await db.prepare('INSERT INTO items (type, id, name, visibility, summary, card, updated) VALUES (?,?,?,?,?,?,?) ON CONFLICT(type, id) DO UPDATE SET name=excluded.name, visibility=excluded.visibility, summary=excluded.summary, card=excluded.card, updated=excluded.updated')
      .bind(it.type, it.id, it.name, it.visibility || 'public', it.summary || '', JSON.stringify(it.card || {}), t).run();
    return json({ ok: true });
  }
  if (k === 'run_start') {
    const r = body.run || {}; if (!r.id || !r.name) return err(400, 'run needs id and name');
    const ins = await db.prepare('INSERT INTO runs (id, name, kind, visibility, model_id, dataset_id, suite_id, parent_id, node, status, config, summary, started) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .bind(r.id, r.name, r.kind || 'train', r.visibility || 'private', r.model_id || null, r.dataset_id || null, r.suite_id || null, r.parent_id || null, r.node || null, 'running', JSON.stringify(r.config || {}), '{}', r.started || t).run().catch(e => ({ error: e }));
    if (ins.error) return err(409, 'a run with this id already exists');
    return json({ ok: true });
  }
  if (k === 'metrics') {
    const { run_id, step, values, t: tt } = body; if (!run_id || typeof step !== 'number' || !values) return err(400, 'metrics needs run_id, step, values');
    const stmt = db.prepare('INSERT INTO metrics (run_id, step, t, key, value) VALUES (?,?,?,?,?)');
    const rows = Object.entries(values).filter(([, v]) => Number.isFinite(v)).slice(0, 64).map(([key, v]) => stmt.bind(run_id, step, tt || null, key, v));
    if (rows.length) await db.batch(rows); return json({ ok: true, n: rows.length });
  }
  if (k === 'run_end') {
    await db.prepare('UPDATE runs SET status = ?, summary = ?, ended = ? WHERE id = ?').bind(body.status || 'done', JSON.stringify(body.summary || {}), t, body.run_id).run();
    return json({ ok: true });
  }
  if (k === 'telemetry') {
    const s = body.sample || {}; if (!s.node) return err(400, 'telemetry needs node');
    await db.prepare('INSERT INTO telemetry (node, t, run_id, gpu_util, mem_gb, power_w, temp_c, disk_used_pct) VALUES (?,?,?,?,?,?,?,?)')
      .bind(s.node, s.t || t, s.run_id || null, s.gpu_util ?? null, s.mem_gb ?? null, s.power_w ?? null, s.temp_c ?? null, s.disk_used_pct ?? null).run();
    return json({ ok: true });
  }
  if (k === 'result') {
    const x = body.result || {}; if (!x.suite_id || !x.scenario_id || !x.model_id || !(x.trials >= 0) || !(x.passes >= 0)) return err(400, 'result needs suite_id, scenario_id, model_id, trials, passes');
    await db.prepare('INSERT INTO results (suite_id, scenario_id, model_id, run_id, trials, passes, extra, t) VALUES (?,?,?,?,?,?,?,?)')
      .bind(x.suite_id, x.scenario_id, x.model_id, x.run_id || null, x.trials, x.passes, JSON.stringify(x.extra || {}), t).run();
    return json({ ok: true });
  }
  if (k === 'blob') {   // runners publish small files on purpose: synthetic sample frames and replay manifests
    const b = body.blob || {}; if (!/^[a-z0-9][a-z0-9/_.-]{1,200}$/.test(b.key || '') || b.key.includes('..')) return err(400, 'blob needs a key like replays/run-1/f001.jpg');
    if (!['image/jpeg', 'image/png', 'application/json'].includes(b.ctype)) return err(400, 'ctype must be image/jpeg, image/png or application/json');
    if (typeof b.b64 !== 'string' || b.b64.length > 1_500_000) return err(413, 'blob too large (1 MB max)');
    await db.prepare('INSERT OR REPLACE INTO blobs (key, ctype, b64, size, t) VALUES (?,?,?,?,?)').bind(b.key, b.ctype, b.b64, Math.round(b.b64.length * .75), t).run();
    return json({ ok: true, key: b.key });
  }
  return err(400, 'unknown kind');
}

async function route(req, env, url) {
  const p = url.pathname.replace(/\/+$/, ''); const r = await role(req, env); const m = req.method;
  if (p === '/api/health') return json({ ok: true, db: !!env.DB, time: nowIso() });

  if (p === '/api/admin/seed-catalog' && m === 'POST') {   // one-time: copy the descriptive public cards (robots, twins, scenarios, suites) into D1; no datasets, models or runs
    if (!env.DB) return err(503, 'no D1 database bound');
    if (r !== 'admin') return err(401, 'admin token required');
    const t = nowIso(); const stmt = env.DB.prepare('INSERT OR IGNORE INTO items (type, id, name, visibility, summary, card, updated) VALUES (?,?,?,?,?,?,?)');
    const rows = TYPES.flatMap(ty => DEMO.ITEMS[ty].filter(x => (x.visibility || 'public') === 'public' && ['robot', 'twin', 'scenario', 'suite'].includes(ty)).map(x => stmt.bind(ty, x.id, x.name, 'public', x.summary || '', JSON.stringify(x.card || {}), t)));
    await env.DB.batch(rows); return json({ ok: true, items: rows.length });
  }
  const writes = p === '/api/ingest' || p.startsWith('/api/jobs/') || (p === '/api/jobs' && m === 'POST');
  if (writes) {
    if (!env.DB) return err(503, 'no D1 database bound: see docs/huggingjorge.md');
    if (r !== 'runner' && r !== 'admin') return err(401, 'runner or admin token required');
    let body = {}; if (m === 'POST') { const len = +(req.headers.get('content-length') || 0); if (len > 2_000_000) return err(413, 'body too large (2 MB max)'); try { const txt = await req.text(); if (txt.length > 2_000_000) return err(413, 'body too large (2 MB max)'); body = JSON.parse(txt); } catch { return err(400, 'invalid JSON'); } }
    if (p === '/api/ingest' && m === 'POST') return ingest(env, body);
    if (p === '/api/jobs' && m === 'POST') {
      if (r !== 'admin') return err(403, 'admin token required to queue jobs');
      if (!JOB_TYPES.includes(body.type)) return err(400, `type must be one of ${JOB_TYPES.join(', ')}`);
      const id = 'job-' + crypto.randomUUID().slice(0, 8); const t = nowIso();
      await env.DB.prepare('INSERT INTO jobs (id, type, params, node, status, created, updated) VALUES (?,?,?,?,?,?,?)').bind(id, body.type, JSON.stringify(body.params || {}), body.node || null, 'queued', t, t).run();
      return json({ ok: true, id });
    }
    if (p === '/api/jobs/next' && m === 'POST') {   // runner claims the oldest queued job for its node
      const node = body.node || ''; const t = nowIso();
      const j = await env.DB.prepare("SELECT * FROM jobs WHERE status = 'queued' AND (node IS NULL OR node = ?) ORDER BY created LIMIT 1").bind(node).first();
      if (!j) return json({ job: null });
      const u = await env.DB.prepare("UPDATE jobs SET status = 'claimed', node = ?, updated = ? WHERE id = ? AND status = 'queued'").bind(node, t, j.id).run();
      return json({ job: u.meta.changes ? { ...j, params: parse(j.params), node, status: 'claimed' } : null });
    }
    const mm = p.match(/^\/api\/jobs\/([\w-]+)\/status$/);
    if (mm && m === 'POST') {
      const st = body.status; if (!['running', 'done', 'failed', 'cancelled'].includes(st)) return err(400, 'bad status');
      if (st === 'cancelled' && r !== 'admin') return err(403, 'admin token required');
      const job = await env.DB.prepare('SELECT node FROM jobs WHERE id = ?').bind(mm[1]).first(); if (!job) return err(404, 'no such job');
      if (r !== 'admin' && job.node && body.node !== job.node) return err(403, 'only the machine that claimed this job can update it');
      await env.DB.prepare('UPDATE jobs SET status = ?, run_id = COALESCE(?, run_id), note = ?, updated = ? WHERE id = ?').bind(st, body.run_id || null, (body.note || '').slice(0, 500), nowIso(), mm[1]).run();
      return json({ ok: true });
    }
    return err(404, 'not found');
  }
  if (m !== 'GET') return err(405, 'method not allowed');

  const src = await source(env); const demo = src.demo;
  const meta = { demo, role: r, note: src.note };
  if (p === '/api/summary') {
    const [items, runs, res, tel, jobs] = await Promise.all([listItems(env, demo, r), listRuns(env, demo, r), getResults(env, demo, null, r), getTelemetry(env, demo, 72), getJobs(env, demo)]);
    const counts = Object.fromEntries(TYPES.map(t => [t, items.filter(i => i.type === t).length]));
    return json({ ...meta, counts, runs: runs.slice(0, 12), jobs, nodes: tel.nodes, telemetry: tel.samples, results: res, items });
  }
  if (p === '/api/items') return json({ ...meta, items: await listItems(env, demo, r, url.searchParams.get('type')) });
  let mt = p.match(/^\/api\/items\/(\w+)\/(.+)$/);
  if (mt) { const it = await getItem(env, demo, r, mt[1], decodeURIComponent(mt[2])); return it ? json({ ...meta, item: it }) : err(404, 'not found'); }
  if (p === '/api/runs') return json({ ...meta, runs: await listRuns(env, demo, r) });
  mt = p.match(/^\/api\/runs\/([\w.-]+)$/);
  if (mt) { const run = await getRun(env, demo, r, mt[1]); return run ? json({ ...meta, run }) : err(404, 'not found'); }
  if (p === '/api/results') return json({ ...meta, results: await getResults(env, demo, url.searchParams.get('suite'), r) });
  if (p === '/api/telemetry') return json({ ...meta, ...(await getTelemetry(env, demo, +url.searchParams.get('hours') || 72)) });
  if (p === '/api/jobs') return json({ ...meta, jobs: await getJobs(env, demo, r) });
  mt = p.match(/^\/api\/blob\/([a-z0-9][a-z0-9/_.-]{1,200})$/);
  if (mt && env.DB) {
    const row = await env.DB.prepare('SELECT ctype, b64 FROM blobs WHERE key = ?').bind(mt[1]).first();
    if (!row) return err(404, 'not found');
    const bin = Uint8Array.from(atob(row.b64), c => c.charCodeAt(0));
    return new Response(bin, { headers: { 'content-type': row.ctype, 'cache-control': 'public, max-age=86400' } });
  }
  return err(404, 'not found');
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname.startsWith('/api/')) {
      try { return await route(req, env, url); } catch (e) { return err(500, 'internal error'); }
    }
    return env.ASSETS.fetch(req);
  },
};
