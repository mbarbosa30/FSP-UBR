// huggingJorge: a lean hub for physical-AI robots, twins, scenarios, datasets, models, suites, runs and measurements.
// Static pages come from ./web (FSP story at /, simulator at /sim/, huggingJorge gym at /hub/, build at /build/). This Worker serves /api/* and gates /ubr/* (members only).
// Data: Cloudflare D1 (binding DB). With no DB bound, or no runs in it yet, the API serves public-safe demo data.
import * as DEMO from './seed.js';

const TYPES = ['robot', 'twin', 'scenario', 'dataset', 'model', 'suite'];
const JOB_TYPES = ['detector_ab', 'bench_suite', 'render_batch', 'export_trt', 'eval_vlm', 'patrol_experiment'];
const PATROL_HITS = new Map();
const PATROL_CHOICES = {
  run: ['v23-seed-0', 'v23-seed-1', 'v23-seed-2'],
  light: ['day', 'dusk', 'night'],
  scenario: ['none', 'unseen_layout', 'weather', 'sensor_fault', 'comms_loss', 'distraction', 'low_battery', 'behind_wall', 'far_hearing', 'noisy_night', 'mic_fault', 'multi_source', 'sentinel', 'drone_watch', 'comms_stress', 'subghz', 'fence_walker', 'two_at_once', 'noise_only'],
  fleet: ['2', '3', '4', '6'],
  kit: ['fielded', 'cam_radar', 'cam_lidar', 'hearing_off', 'mic1'],
  platform: ['ubr', 'rover', 'go2', 'go2_long', 'beast', 'beast_ros2', 'beast_x10', 'g1'],
  camera: ['now', 'hi', 'lean', 'low', 'budget', 'adaptive'],
  hearing: ['now', 'off', 'mic1', 'dsp', 'array8', 'array_adv'],
  battery: ['now', '200', '266'],
  speed: ['slow', 'now', 'fast'],
};
function patrolParams(body) {
  const src = body && typeof body === 'object' ? body : {};
  if (src.checkpoint || src.root || src.path || src.weights) return null;
  const site = Number(src.site);
  if (!Number.isInteger(site) || site < 1 || site > 1399) return null;
  const params = { site: String(site) };
  for (const [key, allowed] of Object.entries(PATROL_CHOICES)) {
    const value = src[key] == null || src[key] === '' ? allowed[0] : String(src[key]);
    if (!allowed.includes(value)) return null;
    params[key] = value;
  }
  if (params.scenario !== 'none') params.horizon = '7200';
  else params.horizon = '600';
  return params;
}
function patrolAllowed(req) {
  const ip = req.headers.get('cf-connecting-ip') || 'local';
  const now = Date.now();
  const rows = (PATROL_HITS.get(ip) || []).filter(t => now - t < 60000);
  if (rows.length >= 4) return false;
  rows.push(now);
  PATROL_HITS.set(ip, rows);
  return true;
}
const json = (d, s = 200, h = {}) => new Response(JSON.stringify(d), { status: s, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow', 'x-content-type-options': 'nosniff', ...h } });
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
// Real machine ids are for members (Access, runner or admin). The public sees the same load data under aliases (gym-node-N).
const fnv = s => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(16).padStart(8, '0'); };
function nodeAlias(env, id) {
  if (!id) return id;
  const i = parse(env.NODES_JSON, []).findIndex(n => n.id === id);
  return i >= 0 ? 'gym-node-' + (i + 1) : 'gym-node-' + fnv(String(id)).slice(0, 4);
}
const aliasRow = (env, x) => x && x.node ? { ...x, node: nodeAlias(env, x.node) } : x;
function publicNodes(env, nodes) {   // generic names, no hardware model, no real ids
  return (nodes || []).map(n => ({ id: nodeAlias(env, n.id), name: 'Gym node ' + nodeAlias(env, n.id).replace('gym-node-', ''), hw: 'GPU node', mem_total_gb: n.mem_total_gb }));
}
const parse = (s, d = {}) => { try { return s ? JSON.parse(s) : d; } catch { return d; } };

// ---------- live heartbeats (v7 reporting)
// A runner posts a heartbeat while a run is going; the hub derives running / stalled / finished /
// failed from the run's stored status plus the age of the last heartbeat. A run whose status is
// still 'running' but which has not been heard from for >300 s is stalled — it is not silently
// 'running' forever when the runner dies mid-patrol (v6 run-97f98328: patrol done, hub still
// 'running'). A finished/failed run is never re-labelled stalled by an old heartbeat, and a run
// that never sent a heartbeat is judged by its start time, with the same 300 s grace.
const STALE_AFTER_S = 300;
const LIVE_SERIES_MAX = 200;        // recent heartbeat points kept per run, for charts
const HEARTBEAT_MAX_BYTES = 65536;  // whole heartbeat body
const LOG_TAIL_MAX = 2048;          // log_tail characters
const LIVE_METRICS_MAX_BYTES = 4096;
const asObj = v => v && typeof v === 'object' && !Array.isArray(v) ? v : parse(v, {});
const asArr = v => Array.isArray(v) ? v : parse(v, []);
function parseTs(v) {   // ISO string, or epoch seconds (< 1e12) / milliseconds; null when unusable
  if (v == null) return null;
  if (typeof v === 'number' && Number.isFinite(v)) return v < 1e12 ? Math.round(v * 1000) : Math.round(v);
  if (typeof v === 'string') { const ms = Date.parse(v); return Number.isFinite(ms) ? ms : null; }
  return null;
}
function liveOf(row, nowMs = Date.now()) {
  const lastMs = row.last_heartbeat_at ? Date.parse(row.last_heartbeat_at) : NaN;
  const endedMs = row.ended ? Date.parse(row.ended) : NaN;
  const afterEnd = row.status !== 'running' && Number.isFinite(endedMs) && lastMs > endedMs;
  const last = Number.isFinite(lastMs) && !afterEnd ? new Date(lastMs).toISOString() : null;
  const age = last ? Math.max(0, Math.floor((nowMs - lastMs) / 1000)) : null;
  const startedMs = row.started ? Date.parse(row.started) : NaN;
  const silentFor = last ? age : (Number.isFinite(startedMs) ? Math.max(0, Math.floor((nowMs - startedMs) / 1000)) : null);
  let live_status;
  if (row.status === 'done') live_status = 'finished';
  else if (row.status === 'failed' || row.status === 'cancelled') live_status = row.status;
  else live_status = silentFor != null && silentFor > STALE_AFTER_S ? 'stalled' : 'running';
  return { live_status, last_heartbeat_at: last, heartbeat_age_s: age };
}
const LIVE_COLS = ['last_heartbeat_at', 'live_stage', 'live_iter', 'live_iters_total', 'live_epoch', 'live_progress', 'live_metrics', 'live_log_tail', 'live_series'];
const stripLive = x => { const o = { ...x }; for (const c of LIVE_COLS) delete o[c]; return o; };
function liveDetail(row) {   // full live fields for one run (live_series is attached separately by getRun)
  return { ...liveOf(row),
    live_stage: row.live_stage ?? null,
    live_iter: row.live_iter ?? null,
    live_iters_total: row.live_iters_total ?? null,
    live_epoch: row.live_epoch ?? null,
    live_progress: row.live_progress ?? null,
    live_metrics: asObj(row.live_metrics),
    log_tail: row.live_log_tail ? String(row.live_log_tail) : null };
}
const liveSummary = row => { const b = liveOf(row); return { ...b, live_stage: row.live_stage ?? null, live_iter: row.live_iter ?? null, live_progress: row.live_progress ?? null }; };

// ---------- data source
async function source(env) {
  if (!env.DB) return { demo: true };
  try { const r = await env.DB.prepare('SELECT COUNT(*) AS n FROM runs').first(); return { demo: !r || r.n === 0 }; }
  catch { return { demo: true, note: 'D1 bound but not migrated' }; }
}
// FIELD (real robot data) is never public: a row whose config, summary or card says FIELD is hidden from the public
// even if it was stored public, and ingest() stores it private in the first place.
const isField = o => { const x = typeof o === 'string' ? parse(o, null) : o; return !!x && typeof x === 'object' && (String(x.label || '').toUpperCase() === 'FIELD' || String(x.source || '').toLowerCase() === 'field'); };
const fieldRow = x => isField(x) || isField(x.config) || isField(x.summary) || isField(x.card);
// Field-derived calibration/twin runs (e.g. field_check, FIELD_MIX, real site twins) carry private robot/site parameters
// even when simulated (source='synthetic', label='SIM') and must never appear in the public projection.
const isFieldDerived = o => {
  const x = typeof o === 'string' ? parse(o, null) : o;
  if (!x || typeof x !== 'object') return false;
  return !!(x.field_check || x.field_mix || x.as_fielded || x.twin === true || x.members_only === true
    || String(x.recipe || '').toLowerCase() === 'field-check'
    || String(x.kind || '').toLowerCase() === 'field_check');
};
const fieldDerivedRow = x => isFieldDerived(x) || isFieldDerived(x.config) || isFieldDerived(x.summary) || isFieldDerived(x.card);
// Public project observatory: strictly honor explicit visibility='private' and hide all FIELD / field-derived rows.
// Raw blobs, clock calibrations, write operations and /ubr/ keep their separate access controls.
function projectVisible(x) {
  if (!x || fieldRow(x) || fieldDerivedRow(x)) return false;
  return (x.visibility || 'public') === 'public';
}
const vis = (rows, r) => rows.filter(x => canSeePrivate(r) || projectVisible(x));

// Shared SQL predicate matching projectVisible() for a runs table alias ('' or 'mr.' or 'r.').
function publicRunSql(prefix = '') {
  const col = c => prefix + c;
  return `(COALESCE(${col('visibility')}, 'public') = 'public'
    AND UPPER(COALESCE(json_extract(${col('config')}, '$.label'), '')) != 'FIELD'
    AND LOWER(COALESCE(json_extract(${col('config')}, '$.source'), '')) != 'field'
    AND UPPER(COALESCE(json_extract(${col('summary')}, '$.label'), '')) != 'FIELD'
    AND LOWER(COALESCE(json_extract(${col('summary')}, '$.source'), '')) != 'field'
    AND LOWER(COALESCE(json_extract(${col('config')}, '$.recipe'), '')) != 'field-check'
    AND LOWER(COALESCE(json_extract(${col('summary')}, '$.kind'), '')) != 'field_check'
    AND json_extract(${col('summary')}, '$.field_check') IS NULL
    AND json_extract(${col('summary')}, '$.as_fielded') IS NULL
    AND json_extract(${col('config')}, '$.field_mix') IS NULL
    AND COALESCE(json_extract(${col('config')}, '$.twin'), 0) != 1
    AND COALESCE(json_extract(${col('config')}, '$.members_only'), 0) != 1
    AND COALESCE(json_extract(${col('summary')}, '$.members_only'), 0) != 1)`;
}

// A dataset card written before the camera profiles were renamed says 'ubr001'; the public sees the generic profile name for the same lens.
const CAM_ALIAS = { ubr001: 'low-025-rgbd' };
const camAlias = x => x && x.card && CAM_ALIAS[x.card.camera] ? { ...x, card: { ...x.card, camera: CAM_ALIAS[x.card.camera] } } : x;
async function listItems(env, demo, r, type) {
  const out = await listItemsRaw(env, demo, r, type);
  return canSeePrivate(r) ? out : out.map(camAlias);
}
function evidenceLabel(card) {
  if (!card || typeof card !== 'object') return null;
  if (card.label) return card.label;
  const e = card.eval || {};
  if (e.label) return e.label;
  const src = String(card.source || e.source || '').toLowerCase();
  if (src === 'field') return null;
  if (src === 'synthetic' || e.suite === 'fsp/patrol-sim' || e.suite === 'fsp/audio-sim') return 'SIM';
  return null;
}
function tagEvidence(x) {
  if (!x || x.type !== 'model' || !x.card) return x;
  const label = evidenceLabel(x.card);
  if (!label || x.card.label) return x;
  const evalCard = x.card.eval ? { ...x.card.eval, label: x.card.eval.label || label } : x.card.eval;
  return { ...x, card: { ...x.card, label, eval: evalCard } };
}
async function listItemsRaw(env, demo, r, type) {
  if (demo) return vis(type ? DEMO.ITEMS[type] || [] : TYPES.flatMap(t => DEMO.ITEMS[t].map(x => ({ type: t, ...x }))), r).map(x => tagEvidence({ type: x.type || type, ...x }));
  const q = type ? env.DB.prepare('SELECT * FROM items WHERE type = ? ORDER BY updated DESC').bind(type) : env.DB.prepare('SELECT * FROM items ORDER BY updated DESC');
  const { results } = await q.all(); return vis(results.map(x => ({ ...x, card: parse(x.card) })), r).map(tagEvidence);
}
async function getItem(env, demo, r, type, id) {
  const x = await getItemRaw(env, demo, r, type, id);
  return canSeePrivate(r) ? x : camAlias(x);
}
async function getItemRaw(env, demo, r, type, id) {
  if (demo) { const x = (DEMO.ITEMS[type] || []).find(i => i.id === id); return x && vis([x], r)[0] ? tagEvidence({ type, ...x }) : null; }
  const x = await env.DB.prepare('SELECT * FROM items WHERE type = ? AND id = ?').bind(type, id).first();
  return x && vis([x], r)[0] ? tagEvidence({ ...x, card: parse(x.card) }) : null;
}
const pipelineChildren = s => Object.entries(s?.links || {}).filter(([k,v]) =>
  ['detector_run','audio_run','nav_run','patrol_run','field_fa_run','real_photo_run'].includes(k) && typeof v === 'string');
async function visiblePipelineChildren(env, summaries, demo) {
  const ids = [...new Set(summaries.flatMap(s => pipelineChildren(s).map(([,id])=>id)))];
  if (!ids.length) return new Set();
  const rows = demo ? DEMO.RUNS : (await env.DB.prepare(
    'SELECT id, visibility, config, summary FROM runs WHERE id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(ids)).all()).results;
  return new Set(rows.filter(projectVisible).map(x=>x.id));
}
const stageView = stages => Object.fromEntries(Object.entries(stages || {}).map(([key,v])=>[key,
  Object.fromEntries(['status','started','ended'].filter(f=>typeof v?.[f]==='string').map(f=>[f,v[f]]))]));
// Aggregate training rates the runner already forwards onto the public pipeline.
// Site names, logs, paths and the private patrol record stay off this view.
const PUBLIC_LIVE_KEYS = new Set(['stages_done','stages_total','detect_rate','stale_share','false_alerts_per_h','ttd_median_s','reward','stuck','stranded','val_detect_rate','val_stranded','rule_detect_rate','replay_buffer','val/map50','val/map','best_map50','train/loss']);
const PUBLIC_PATROL_KEYS = new Set(['detect_rate','stale_share','false_alerts_per_h','ttd_median_s','reward','stuck','stranded','val/learned','val/learned_greedy','val/rule','val/learned_ttd_s','val/rule_ttd_s','val/learned_key_watched','val/rule_key_watched']);
const publicLiveMetrics = metrics => Object.fromEntries(Object.entries(metrics || {}).filter(([k,v]) => PUBLIC_LIVE_KEYS.has(k) && Number.isFinite(+v)).map(([k,v]) => [k, +v]));
const publicLiveSeries = series => (Array.isArray(series) ? series : []).flatMap(p => {
  if (!p || typeof p !== 'object') return [];
  const out = {};
  if (Number.isFinite(+p.t)) out.t = +p.t;
  if (Number.isFinite(+p.iter)) out.iter = +p.iter;
  if (Number.isFinite(+p.progress)) out.progress = +p.progress;
  if (typeof p.stage === 'string' && /^[a-z0-9-]{1,40}$/.test(p.stage)) out.stage = p.stage;
  return Object.keys(out).length ? [out] : [];
});
async function publicPatrolTrace(env, demo, id) {
  const take = rows => {
    const series = {};
    for (const row of rows) {
      const key = row.key ?? row[0], step = +(row.step ?? row[1]), value = +(row.value ?? row[2]);
      if (!PUBLIC_PATROL_KEYS.has(key) || !Number.isFinite(step) || !Number.isFinite(value)) continue;
      (series[key] ||= []).push([step, value]);
    }
    for (const key of Object.keys(series)) series[key] = series[key].slice(-400);
    return series;
  };
  if (!id) return {};
  if (demo) {
    const run = (DEMO.RUNS || []).find(item => item.id === id);
    return take(Object.entries(run?.series || {}).flatMap(([key, pts]) => (Array.isArray(pts) ? pts : []).map(p => ({ key, step: p?.[0], value: p?.[1] }))));
  }
  if (!env.DB) return {};
  const keys = [...PUBLIC_PATROL_KEYS];
  const { results } = await env.DB.prepare(`SELECT key, step, value FROM metrics WHERE run_id = ? AND key IN (${keys.map(() => '?').join(',')}) ORDER BY key, step`).bind(id, ...keys).all();
  return take(results || []);
}
function publicPipeline(row, ids) {
  if (row?.kind !== 'pipeline') return row;
  const s = row.summary || {}, links = Object.fromEntries(pipelineChildren(s).filter(([,id])=>ids.has(id)));
  const summary = { label:s.label, kind:'pipeline', stages:stageView(s.stages), links, field_qualified:false };
  if (/^[0-9a-f]{64}$/.test(s.bundle_sha256 || '')) summary.bundle_sha256=s.bundle_sha256;
  const sc = s.scorecard || {}, allowed = {perception:'detector_run',edge:'detector_run','public real photos':'detector_run',hearing:'audio_run',navigation:'nav_run',
    patrol:'patrol_run',scenarios:'patrol_run',listening:'patrol_run',trust:'patrol_run','MUSAN noise stress':'audio_run'};
  if (Array.isArray(sc.layers)) summary.scorecard = { made:sc.made, field_qualified:false, layers:sc.layers.filter(l=>links[allowed[l?.layer]]).map(l=>{
    const layer={layer:l.layer,rows:(Array.isArray(l.rows)?l.rows:[]).filter(v=>['SIM','DGX','PUBLIC AUDIO','REAL-PUBLIC','ASSUMED'].includes(v?.label)).map(v=>
      Object.fromEntries(['name','value','label','before','ci95','n','threshold','p95','fps'].filter(k=>v[k]!=null).map(k=>[k,v[k]])))};
    for (const k of ['images','clips','hours','false_alarms_per_h']) if (Number.isFinite(l[k])) layer[k]=l[k];
    if (/^[a-f0-9]{64}$/.test(l.test_set_sha256 || '')) layer.test_set_sha256=l.test_set_sha256;
    for (const k of ['parent_checkpoint_sha256','checkpoint_sha256','protocol_sha256']) if (/^[a-f0-9]{64}$/.test(l[k] || '')) layer[k]=l[k];
    if (['not_measured','done','skipped','failed','invalid','running'].includes(l.status)) layer.status=l.status;
    if (['not_measured','pass','fail','skipped','failed'].includes(l.outcome)) layer.outcome=l.outcome;
    return layer;
  })};
  // Logs, paths and private child records stay off the public pipeline. Aggregate rates and
  // the heartbeat points (time, iteration, progress, stage) are the live training trace.
  const live_metrics = publicLiveMetrics(row.live_metrics);
  return {...row,summary,live_metrics,live_series:publicLiveSeries(row.live_series),series:{},log_tail:null};
}
async function listRuns(env, demo, r) {
  const project = async rows => {
    if (canSeePrivate(r)) return rows;
    const ids = await visiblePipelineChildren(env, rows.filter(x=>x.kind==='pipeline').map(x=>x.summary),demo);
    return rows.map(x=>aliasRow(env, publicPipeline(x,ids)));
  };
  if (demo) return project(vis(DEMO.RUNS, r).map(({ series, ...x }) => ({ ...stripLive(x), ...liveSummary(x) })));
  const { results } = await env.DB.prepare('SELECT * FROM runs ORDER BY started DESC LIMIT 500').all();
  return project(vis(results.map(x => ({ ...stripLive(x), config: parse(x.config), summary: parse(x.summary), ...liveSummary(x) })), r));
}
async function getRun(env, demo, r, id) {
  const pub = async x => {
    if (!x || canSeePrivate(r)) return x;
    if (x.kind !== 'pipeline') return aliasRow(env, x);
    const ids = await visiblePipelineChildren(env, [x.summary], demo);
    const view = publicPipeline(x, ids);
    const patrolId = pipelineChildren(x.summary).find(([k]) => k === 'patrol_run')?.[1];
    if (patrolId && !ids.has(patrolId)) {
      const trace = await publicPatrolTrace(env, demo, patrolId);
      if (Object.keys(trace).length) view.series = trace;
    }
    return aliasRow(env, view);
  };
  if (demo) { const x = DEMO.RUNS.find(i => i.id === id); return x && vis([x], r)[0] ? pub({ ...stripLive(x), ...liveDetail(x), live_series: asArr(x.live_series) }) : null; }
  const x = await env.DB.prepare('SELECT * FROM runs WHERE id = ?').bind(id).first();
  if (!x || !vis([x], r)[0]) return null;
  const { results } = await env.DB.prepare('SELECT key, step, value, t FROM metrics WHERE run_id = ? ORDER BY key, step').bind(id).all();
  const series = {}, step_t = {}; for (const m of results) { (series[m.key] ||= []).push([m.step, m.value]); if (m.t != null && step_t[m.step] == null) step_t[m.step] = m.t; }
  return pub({ ...stripLive(x), config: parse(x.config), summary: parse(x.summary), series, step_t, ...liveDetail(x), live_series: asArr(x.live_series) });   // step_t: unix seconds each epoch was logged
}
async function getResults(env, demo, suite, r = 'public') {
  if (demo) return DEMO.RESULTS.filter(x => !suite || x.suite_id === suite);
  // Public results need a run (or, with no run, an explicitly public model) that is public and not FIELD.
  // The run's config/summary are checked too: a row stored public before the FIELD rules existed (summary
  // {"label":"FIELD"}) must not leak its results the way /api/runs already hides the run itself.
  const sql = `SELECT res.*, u.visibility AS run_visibility, u.config AS run_config, u.summary AS run_summary,
    i.visibility AS model_visibility, i.card AS model_card FROM results res
    LEFT JOIN runs u ON u.id = res.run_id LEFT JOIN items i ON i.type = 'model' AND i.id = res.model_id
    WHERE 1 = 1${suite ? ' AND res.suite_id = ?' : ''} ORDER BY res.t`;
  const q = suite ? env.DB.prepare(sql).bind(suite) : env.DB.prepare(sql);
  const { results } = await q.all();
  const visible = canSeePrivate(r) ? results : results.filter(x => {
    if (x.run_id) return projectVisible({ visibility: x.run_visibility, config: x.run_config, summary: x.run_summary })
      && (x.model_visibility == null || projectVisible({ visibility: x.model_visibility, card: parse(x.model_card, {}) }));
    return x.model_visibility === 'public' && projectVisible({ visibility: x.model_visibility, card: parse(x.model_card, {}) });
  });
  // The same cell (suite, scenario, model) is posted again whenever a run is re-scored or backfilled, and the table only ever appends.
  // Rows come oldest first, so the latest post wins; counting both would double the trials and mix two different test sets.
  const latest = new Map(); for (const x of visible) latest.set(x.suite_id + '\u0001' + x.scenario_id + '\u0001' + x.model_id, x);
  return [...latest.values()].map(({ run_visibility, run_config, run_summary, model_visibility, model_card, ...x }) => ({ ...x, extra: parse(x.extra) }));
}
/* Cross-run intelligence: every scored detector, its per-condition and per-range cells, and the latest patrol benchmark.
   Same visibility rule as /api/runs (FIELD never public). Cells keep the latest post per run+suite+scenario. */
const ANALYSIS_SUITES = ['fsp/detector-conditions-v0', 'fsp/detector-range-v0'];
async function getAnalysis(env, demo, r = 'public') {
  if (demo || !env.DB) return { detectors: [], cells: {}, patrol: null };
  const { results: rows } = await env.DB.prepare("SELECT id, name, model_id, visibility, started, config, summary FROM runs WHERE kind = 'train' AND json_extract(summary, '$.test_map50') IS NOT NULL ORDER BY started").all();
  const detectors = vis(rows, r).map(x => { const s = parse(x.summary, {});
    return { id: x.id, name: x.name, model_id: x.model_id, started: x.started, test_map50: s.test_map50, test_set: String(s.test_set_sha256 || '').slice(0, 8) || null,
      scorer: s.scorer_version ?? null, gpu_hours: s.gpu_hours ?? null, resolution: s.resolution ?? null, architecture: s.architecture_id || null,
      baseline_run: s.baseline_run || null, epochs: s.epochs_done ?? null, best_epoch: s.best_epoch ?? null }; });
  const ids = JSON.stringify(detectors.map(d => d.id)), cells = {};
  const { results: cr } = await env.DB.prepare(`SELECT run_id, suite_id, scenario_id, trials, passes, extra FROM results WHERE suite_id IN (${ANALYSIS_SUITES.map(() => '?').join(',')}) AND run_id IN (SELECT value FROM json_each(?)) ORDER BY t`).bind(...ANALYSIS_SUITES, ids).all();
  const last = new Map(); for (const x of cr) last.set(x.run_id + '|' + x.suite_id + '|' + x.scenario_id, x);
  for (const x of last.values()) { const e = parse(x.extra, {}); ((cells[x.run_id] ||= {})[x.suite_id === ANALYSIS_SUITES[0] ? 'conditions' : 'range'] ||= []).push([x.scenario_id, x.trials, x.passes, e.fa_per_image ?? null]); }
  const { results: pr } = await env.DB.prepare("SELECT res.run_id, res.model_id, res.scenario_id, res.trials, res.passes, res.extra, u.visibility, u.config, u.summary, u.started FROM results res LEFT JOIN runs u ON u.id = res.run_id WHERE res.suite_id = 'fsp/patrol-sim' ORDER BY res.t").all();
  const pv = vis(pr, r), pid = pv.at(-1)?.run_id;
  const patrol = pid ? { run_id: pid, started: pv.at(-1).started, scenario: pv.at(-1).scenario_id,
    policies: [...new Map(pv.filter(x => x.run_id === pid).map(x => [x.model_id, { model_id: x.model_id, trials: x.trials, passes: x.passes, ...parse(x.extra, {}) }])).values()] } : null;
  return { detectors, cells, patrol };
}
async function getTelemetry(env, demo, hours, r = 'public') {
  if (!canSeePrivate(r)) {   // public: same data, machine ids replaced by aliases
    const full = await getTelemetryFull(env, demo, hours);
    return { nodes: publicNodes(env, full.nodes), samples: full.samples.map(x => aliasRow(env, x)) };
  }
  return getTelemetryFull(env, demo, hours);
}
async function getTelemetryFull(env, demo, hours) {
  if (demo) return { nodes: DEMO.NODES, samples: DEMO.TELEMETRY };
  const since = new Date(Date.now() - hours * 3600e3).toISOString();
  const { results } = await env.DB.prepare("SELECT t.*, r.visibility AS run_visibility, r.config AS run_config, r.summary AS run_summary FROM telemetry t LEFT JOIN runs r ON r.id = t.run_id WHERE t.t >= ? ORDER BY t.t").bind(since).all();
  const safe = results.filter(x => !x.run_id || (x.run_visibility != null && projectVisible({ visibility: x.run_visibility, config: x.run_config, summary: x.run_summary })))
    .map(({ run_visibility, run_config, run_summary, ...x }) => x);
  const ids = [...new Set(safe.map(x => x.node))];
  const cfg = parse(env.NODES_JSON, []);
  return { nodes: ids.map(id => cfg.find(n => n.id === id) || { id, name: id }), samples: safe };
}
function compactObservatoryItem(x) {
  const card = x.card || {};
  if (x.type === 'robot') {
    return { type: x.type, id: x.id, name: x.name, summary: x.summary, visibility: x.visibility,
      card: { form: card.form || null, sensors: (card.sensors || []).map(s => ({ type: s.type || null })).filter(s => s.type) } };
  }
  const e = card.eval || {}, a = e.attestation || {};
  const attestation = /^[a-f0-9]{64}$/.test(a.manifest_sha256 || '') ? { signed: a.signed === true, manifest_sha256: a.manifest_sha256 } : null;
  let compactEval = {};
  if (x.id === 'hj/patrol-det-b-full') {
    compactEval = {
      map50: e.map50, map50_ci95: e.map50_ci95, recall: e.recall,
      indicators: { calibration_error: e.indicators?.calibration_error, worst_condition: e.indicators?.worst_condition, joules_per_image: e.indicators?.joules_per_image },
      ms_per_image: e.ms_per_image, by_camera: { hbin: e.by_camera?.hbin }, images:e.images, resolution:e.resolution, scorer_version:e.scorer_version,
      run_id: e.run_id, test_set_sha256: e.test_set_sha256, attestation
    };
  } else if (x.id === 'hj/audio-seld-crnn') {
    compactEval = {
      pooled: { macro_f1: e.pooled?.macro_f1, recall: e.pooled?.recall },
      doa: { median_deg: e.doa?.median_deg, n:e.doa?.n },
      false_alarms: { per_hour: e.false_alarms?.per_hour, by_class: e.false_alarms?.by_class, hours:e.false_alarms?.hours },
      run_id: e.run_id, test_set_sha256: e.test_set_sha256, attestation
    };
  } else if (x.id === 'hj/patrol-policy-r3-camera-radar-lidar-mics-listen') {
    compactEval = {
      detect_rate: e.detect_rate, detect_ci95: e.detect_ci95, intruders:e.intruders, ttd_median_s: e.ttd_median_s,
      stale_share: e.stale_share, stuck_per_6h: e.stuck_per_6h, false_alerts_per_h: e.false_alerts_per_h,
      run_id: e.run_id, test_set_sha256: e.test_set_sha256, attestation
    };
  }
  return { type: x.type, id: x.id, name: x.name, summary: x.summary, visibility: x.visibility, updated:x.updated || null,
    card: { family: card.family || null, source: card.source || null, label: card.label || e.label || null, eval: compactEval } };
}

// Compact, public-only payload for the physical-intelligence homepage. Do not send the
// complete run archive, full result matrix, or every raw telemetry point to the landing page.
async function getObservatory(env, demo, r = 'public') {
  const allItems = await listItems(env, demo, r);
  const counts = Object.fromEntries(TYPES.map(t => [t, allItems.filter(i => i.type === t).length]));
  const coreModels = new Set([
    'hj/patrol-det-b-full',
    'hj/audio-seld-crnn',
    'hj/patrol-policy-r3-camera-radar-lidar-mics-listen'
  ]);
  const items = allItems.filter(x => x.type === 'robot' || (x.type === 'model' && coreModels.has(x.id))).map(compactObservatoryItem);
  if (demo) {
    const runs = vis(DEMO.RUNS, r);
    const pipelines = runs.filter(x => x.kind === 'pipeline').sort((a, b) => Date.parse(b.started) - Date.parse(a.started));
    const latest = pipelines.find(x => x.status === 'running') || pipelines[0];
    const summary = latest ? (latest.summary || {}) : {};
    const pipeline = latest ? {
      id: latest.id, name: latest.name, kind: latest.kind, status: latest.status, started: latest.started,
      ...liveSummary(latest), summary: { label: summary.label || null, stages: summary.stages || {} }
    } : null;
    return { counts, items, pipeline, children: [], metrics: {}, run_count: runs.length, metric_count: 0, field_claims: 0, role: r,
      telemetry: (DEMO.TELEMETRY || []).slice(-180).map(x => aliasRow(env, x)) };
  }

  const publicRunFilter = publicRunSql('');
  // Private dashboards (verified Access member, runner or admin) see all evidence classes.
  // Anonymous callers retain the strict public/SIM projection.
  const runFilter = canSeePrivate(r) ? '1 = 1' : publicRunFilter;
  const metricFilter = canSeePrivate(r) ? '1 = 1' : publicRunSql('mr.');
  const [stats, pipelineRows, metricStats] = await Promise.all([
    env.DB.prepare(`SELECT COUNT(*) AS n FROM runs WHERE ${runFilter}`).first(),
    env.DB.prepare(`SELECT id, name, kind, status, started, ended, last_heartbeat_at, live_stage, live_iter, live_epoch, live_progress, live_metrics, config, summary
      FROM runs WHERE kind = 'pipeline' AND ${runFilter} ORDER BY started DESC LIMIT 12`).all(),
    env.DB.prepare(`SELECT COUNT(*) AS n FROM metrics m JOIN runs mr ON mr.id = m.run_id WHERE ${metricFilter}`).first()
  ]);
  const candidates = (pipelineRows?.results || []).filter(x => !fieldRow({ config: parse(x.config), summary: parse(x.summary) }));
  const p = candidates.find(x => x.status === 'running' && liveSummary(x).live_status === 'running') || candidates[0];
  let pipeline = null;
  if (p) {
    const summary = parse(p.summary, {}), live = liveSummary(p);
    pipeline = {
      id: p.id, name: p.name, kind: p.kind, status: p.status, started: p.started, ended:p.ended,
      live_status: live.live_status, last_heartbeat_at: live.last_heartbeat_at,
      heartbeat_age_s: live.heartbeat_age_s, live_stage: p.live_stage ?? null,
      live_iter: p.live_iter ?? null, live_epoch: p.live_epoch ?? null, live_progress: p.live_progress ?? null,
      summary: { label: summary.label || null, stages: canSeePrivate(r) ? summary.stages || {} : stageView(summary.stages) }
    };
  }

  let children = [], metrics = {}, membersOnly = 0;
  if (p && pipeline) {
    const summary = parse(p.summary, {});
    const rawLinks = summary.links || {};
    const candidateIds = [...new Set(Object.values(rawLinks).filter(x => typeof x === 'string'))].slice(0, 12);
    let childRows = [];
    if (candidateIds.length) {
      const marks = candidateIds.map(() => '?').join(',');
      const childResult = await env.DB.prepare('SELECT id, name, kind, status, visibility, started, ended, last_heartbeat_at, live_stage, live_epoch, live_progress, live_metrics, summary, config FROM runs WHERE id IN (' + marks + ')').bind(...candidateIds).all();
      membersOnly = canSeePrivate(r) ? 0 : (childResult.results || []).filter(x => !projectVisible(x)).length;
      childRows = (childResult.results || []).filter(x => canSeePrivate(r) || projectVisible(x));
    }
    const safeIds = new Set(childRows.map(x => x.id));
    const safeLinks = Object.fromEntries(Object.entries(rawLinks).filter(([k, v]) => typeof v === 'string' && safeIds.has(v)));
    pipeline.summary.links = safeLinks;
    const publicIds = new Set(childRows.filter(projectVisible).map(x=>x.id));
    const layers = publicPipeline({...pipeline,summary}, publicIds).summary.scorecard?.layers || [];
    pipeline.checks = { photos:layers.find(l=>l.layer==='public real photos') || null, noise:layers.find(l=>l.layer==='MUSAN noise stress') || null };
    if (safeLinks.detector_run && publicIds.has(safeLinks.detector_run) && !pipeline.checks.photos?.rows.length) {
      // Independent follow-ups do not rewrite a completed pipeline to add evidence.
      const evaluation = await env.DB.prepare("SELECT id, ended, summary FROM runs WHERE kind='eval' AND parent_id=? AND status='done' AND json_extract(config,'$.pipeline_run')=? AND json_extract(config,'$.recipe')='paired-public-photos' AND " + publicRunSql('') + " ORDER BY ended DESC LIMIT 1").bind(safeLinks.detector_run,p.id).first();
      const layer = parse(evaluation?.summary,{}).public_photos;
      if (layer?.layer === 'public real photos') {
        const view = publicPipeline({...pipeline,summary:{links:safeLinks,scorecard:{layers:[layer]}}},publicIds).summary.scorecard.layers[0];
        if (view?.status==='done') pipeline.checks.photos={...view,run_id:evaluation.id,ended:evaluation.ended};
      }
    }
    pipeline.live_metrics = canSeePrivate(r) ? parse(p.live_metrics, {}) : publicPipeline({...pipeline,live_metrics:parse(p.live_metrics,{})},safeIds).live_metrics;
    children = childRows.map(x => {
      const s = parse(x.summary, {}), live = liveSummary(x), nav = s.navigation || {};
      return {
        id:x.id, name:x.name, kind:x.kind, status:x.status, started:x.started,
        live_status:live.live_status, last_heartbeat_at:live.last_heartbeat_at,
        heartbeat_age_s:live.heartbeat_age_s, live_stage:x.live_stage ?? null,
        live_epoch:x.live_epoch ?? null, live_progress:x.live_progress ?? null, live_metrics:parse(x.live_metrics, {}),
        summary:{ label:s.label || null, navigation:nav.planners ? { planners:nav.planners, curve:(nav.curve || []).slice(-40) } : null }
      };
    });
    const metricIds = children.map(x => x.id);
    const metricKeys = ['reward', 'detect_rate', 'stale_share', 'false_alerts_per_h', 'ttd_median_s',
      'val/map50', 'val/map', 'train/loss'];
    if (metricIds.length) {
      // Sample each permitted series independently and keep both endpoints on long runs.
      const marks = metricIds.map(() => '?').join(',');
      const keyMarks = metricKeys.map(() => '?').join(',');
      const series = await env.DB.prepare(`WITH ranked AS (
        SELECT run_id, key, step, value, t,
          ROW_NUMBER() OVER series_order AS n,
          COUNT(*) OVER (PARTITION BY run_id, key) AS total
        FROM metrics WHERE run_id IN (${marks}) AND key IN (${keyMarks})
        WINDOW series_order AS (PARTITION BY run_id, key ORDER BY step, t, rowid)
      )
      SELECT run_id, key, step, value, t FROM ranked
      WHERE n = total OR (n - 1) % MAX(1, (total + 62) / 63) = 0
      ORDER BY run_id, key, n`).bind(...metricIds, ...metricKeys).all();
      for (const row of series.results || []) {
        const bucket = (metrics[row.run_id] ||= {});
        (bucket[row.key] ||= []).push([row.step, row.value, row.t]);
      }
    }
  }
  const since = new Date(Date.now() - 72 * 3600e3).toISOString();
  const safeTelemetry = canSeePrivate(r) ? 't.t >= ?' : `t.t >= ? AND (t.run_id IS NULL OR ${publicRunSql('r.')})`;
  const [nodeStats, sampled] = await Promise.all([
    env.DB.prepare(`SELECT t.node, COUNT(*) AS raw_count, MAX(t.gpu_util) AS peak_gpu, MAX(t.temp_c) AS peak_temp, MAX(t.t) AS latest
      FROM telemetry t LEFT JOIN runs r ON r.id = t.run_id WHERE ${safeTelemetry} GROUP BY t.node`).bind(since).all(),
    env.DB.prepare(`WITH safe AS (
      SELECT t.node, t.t, t.gpu_util, t.mem_gb, t.power_w, t.temp_c, t.disk_used_pct, t.run_id,
        ROW_NUMBER() OVER (PARTITION BY t.node, CAST(strftime('%s', t.t) AS INTEGER) / 1800 ORDER BY t.t DESC) AS sample_rank
      FROM telemetry t LEFT JOIN runs r ON r.id = t.run_id WHERE ${safeTelemetry}
    )
    SELECT node, t, gpu_util, mem_gb, power_w, temp_c, disk_used_pct, run_id
    FROM safe WHERE sample_rank = 1 ORDER BY t`).bind(since).all()
  ]);
  const primary = (nodeStats?.results || []).sort((a, b) => b.raw_count - a.raw_count || Date.parse(b.latest) - Date.parse(a.latest))[0];
  const telemetryNode = primary ? (canSeePrivate(r) ? primary.node : nodeAlias(env, primary.node)) : null;
  const samples = (sampled?.results || []).map(x => canSeePrivate(r) ? x : aliasRow(env, x)).filter(x => x.node === telemetryNode);
  const telemetryStats = primary ? {
    raw_count: primary.raw_count, peak_gpu: primary.peak_gpu, peak_temp: primary.peak_temp,
    plotted_bins: samples.length, coverage_pct: Math.min(100, samples.length / 144 * 100)
  } : { raw_count: 0, peak_gpu: null, peak_temp: null, plotted_bins: 0, coverage_pct: 0 };
  return {
    counts, items, pipeline, children, metrics, run_count: stats?.n || 0, metric_count: metricStats?.n || 0, field_claims: 0, telemetry_node: telemetryNode,
    telemetry_stats: { ...telemetryStats, latest: primary?.latest || null }, telemetry: samples, role: r, members_only: membersOnly
  };
}
async function getRunTelemetry(env, demo, r, id) {
  const run = await getRun(env, demo, r, id); if (!run) return null;
  if (demo) return { samples: [] };
  const raw = await env.DB.prepare('SELECT node, started, ended FROM runs WHERE id = ?').bind(id).first();
  const from = new Date(Date.parse(raw.started) - 120e3).toISOString(), to = new Date((raw.ended ? Date.parse(raw.ended) : Date.now()) + 120e3).toISOString();
  const { results } = await env.DB.prepare('SELECT * FROM telemetry WHERE run_id = ? OR (run_id IS NULL AND node = ? AND t >= ? AND t <= ?) ORDER BY t LIMIT 5000').bind(id, raw.node || '', from, to).all();
  return { from, to, samples: canSeePrivate(r) ? results : results.map(x => aliasRow(env, x)) };
}
// Scores per (run, test set) live in blobs under evals/<run_id>/<test-set-sha12>.json: the full eval.json plus who made it.
// Only SIM scores from visible runs are served on the public API; FIELD scores and partner models never go to this hub.
const EVAL_KEY = /^evals\/([\w.-]+)\/([\w.-]+)\.json$/;
const camKeys = o => o && typeof o === 'object' ? Object.fromEntries(Object.entries(o).map(([k, v]) => [String(k).split('|').map(z => CAM_ALIAS[z] || z).join('|'), v])) : o;
function publicEval(e) {   // public-safe copy: generic camera names only, no local paths
  const bc = e.by_camera || {}; const out = { ...e, by_camera: Object.fromEntries(Object.entries(bc).map(([k, v]) => [k, camKeys(v)])) };
  delete out.checkpoint_path; delete out.data; return out;
}
function compactEval(e) {
  const { rows, by_range, per_image_scores, ...rest } = e;   // per-image rows stay in the full eval only: they exist so
  // the mAP50 bootstrap interval can be recomputed, and would bloat every list view (map50_ci95 already carries it)
  const I = { ...(e.indicators || {}) }; delete I.calibration_bins;
  const cond = {}; for (const r of rows || []) { const c = (cond[r.condition] ||= { trials: 0, passes: 0 }); c.trials += r.trials; c.passes += r.passes; }
  const cls = {}; for (const r of rows || []) { const c = (cls[r.class] ||= { trials: 0, passes: 0 }); c.trials += r.trials; c.passes += r.passes; }
  const bc = {}; for (const [k, v] of Object.entries(e.by_camera || {})) bc[k] = Object.fromEntries(Object.entries(v || {}).map(([b, x]) => [b, { images: x.images, map50: x.map50, recall_all: x.recall_all }]));
  return { ...rest, indicators: I, by_camera: bc, by_condition: cond, by_class: cls };
}
async function getEvals(env, demo, r, { run, sha, full }) {
  if (demo || !env.DB) return [];
  const like = run ? `evals/${run}/%` : 'evals/%';
  const { results } = await env.DB.prepare('SELECT key, b64, t FROM blobs WHERE key LIKE ? ORDER BY t LIMIT 400').bind(like).all();
  const ids = [...new Set(results.map(x => (x.key.match(EVAL_KEY) || [])[1]).filter(Boolean))]; if (!ids.length) return [];
  const runs = {}; for (const id of ids) { const x = await env.DB.prepare('SELECT id, name, model_id, dataset_id, parent_id, visibility, status, started, ended, config, summary FROM runs WHERE id = ?').bind(id).first(); if (x) runs[id] = x; }
  const out = [];
  for (const row of results) {
    const m = row.key.match(EVAL_KEY); if (!m) continue; const ru = runs[m[1]]; if (!ru || !vis([ru], r)[0]) continue;
    let e; try { e = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(row.b64), c => c.charCodeAt(0)))); } catch { continue; }
    const field = String(e.label || '').toUpperCase() === 'FIELD' || (e.source && e.source !== 'synthetic');
    if (field && !canSeePrivate(r)) continue;
    if (sha && !String(e.test_set_sha256 || '').startsWith(sha)) continue;
    const pe = canSeePrivate(r) ? e : publicEval(e);
    out.push({ key: row.key, posted: row.t, run_id: m[1], run: { id: ru.id, name: ru.name, model_id: ru.model_id, dataset_id: ru.dataset_id, parent_id: ru.parent_id, status: ru.status }, eval: full ? pe : compactEval(pe) });
  }
  return out;
}
async function getJobs(env, demo, r = 'public') {
  if (demo) return canSeePrivate(r) ? DEMO.JOBS : DEMO.JOBS.map(x => aliasRow(env, x));
  const { results } = await env.DB.prepare('SELECT * FROM jobs ORDER BY created DESC LIMIT 200').all();
  // the public sees that work exists, not the commands, notes or real machine names
  return results.map(x => r === 'public' ? { id: x.id, type: x.type, status: x.status, node: nodeAlias(env, x.node), created: x.created, updated: x.updated } : { ...x, params: parse(x.params) });
}

/* Public field pulse: expose only aggregate counts from private FIELD status/session runs.
   Robot identifiers, site codes, timestamps per rover, session names and raw payloads never leave this function. */
async function getFieldStatus(env, demo) {
  if (demo || !env.DB) return { rovers_seen: 0, rovers_reporting: 0, stale_rovers: 0, shadow_ready: 0,
    recording_now: 0, sessions_checked: 0, verified_sessions: 0, hours: 0, km: 0, walk_ins: 0,
    clips: 0, pending_uploads: 0, pending_bytes: 0, latest_report_at: null };
  const [rr, ss, pp] = await Promise.all([
    env.DB.prepare("SELECT summary FROM runs WHERE kind = 'rover_status' ORDER BY started DESC LIMIT 100").all(),
    env.DB.prepare("SELECT summary, started FROM runs WHERE kind = 'field_session' ORDER BY started DESC LIMIT 500").all(),
    env.DB.prepare("SELECT summary FROM runs WHERE kind = 'pipeline' ORDER BY started DESC LIMIT 1").all()
  ]);
  const isFieldSummary = x => String(x?.label || '').toUpperCase() === 'FIELD' || String(x?.source || '').toLowerCase() === 'field';
  const rovers = (rr.results || []).map(x => parse(x.summary, {})).filter(x => isFieldSummary(x) && x.kind === 'rover_status');
  const sessions = (ss.results || []).map(x => ({ ...parse(x.summary, {}), started: x.started })).filter(isFieldSummary);
  const now = Date.now() / 1000;
  const times = rovers.map(x => Number(x.t || 0)).filter(Number.isFinite);
  const latest = times.length ? Math.max(...times) : 0;
  const pipeline = parse(pp.results?.[0]?.summary, {}), stages = pipeline.stages || {};
  const deploy = stages.deploy || {}, exportStage = stages.export || {};
  const shadowReleaseStatus = deploy.status === 'done' ? 'ready'
    : (deploy.status === 'skipped' || exportStage.status === 'failed' || deploy.status === 'failed') ? 'blocked' : 'pending';
  const shadowReleaseNote = String(deploy.note || exportStage.note || (shadowReleaseStatus === 'ready' ? 'Verified package published' : shadowReleaseStatus === 'blocked' ? 'Release gate has not passed' : 'Awaiting full-test ONNX parity'));
  const hours = sessions.reduce((n, x) => n + (Number(x.hours) || 0), 0);
  const km = sessions.reduce((n, x) => n + (Number(x.km) || 0), 0);
  const walkIns = sessions.reduce((n, x) => n + (Number(x.walk_ins) || 0), 0);
  const clips = sessions.reduce((n, x) => n + (Number(x.clips?.kept ?? x.clips) || 0), 0);
  return {
    rovers_seen: rovers.length,
    rovers_reporting: rovers.filter(x => Number(x.t) > 0 && now - Number(x.t) <= 1800 && now - Number(x.t) >= -300).length,
    stale_rovers: rovers.filter(x => !Number(x.t) || now - Number(x.t) > 1800).length,
    shadow_ready: rovers.filter(x => !!x.shadow_package).length,
    recording_now: rovers.filter(x => !!x.recording).length,
    sessions_checked: sessions.length,
    verified_sessions: sessions.filter(x => x.manifest_ok === true).length,
    hours: Math.round(hours * 100) / 100,
    km: Math.round(km * 100) / 100,
    walk_ins: walkIns,
    clips,
    pending_uploads: rovers.reduce((n, x) => n + (Number(x.pending) || 0), 0),
    pending_bytes: rovers.reduce((n, x) => n + (Number(x.pending_bytes) || 0), 0),
    shadow_release_status: shadowReleaseStatus,
    shadow_release_note: shadowReleaseNote,
    latest_report_at: latest ? new Date(latest * 1000).toISOString() : null
  };
}

// ---------- signatures: the ed25519 attestation gym/provenance.py attaches (manifest bytes, their sha256, signature, public key)
// Checked once, when a result is posted. The verdict is stored next to it as hub_check {ok, key_id, key_fp, reason, at}; a
// hub_check sent by a client is thrown away first. ok says the holder of that key signed these hashes, not that the numbers
// are right. TRUSTED_KEYS (optional, comma separated key ids, a plain var) marks which keys are the gym machine's.
const hexOf = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
const b64bytes = x => Uint8Array.from(atob(x), c => c.charCodeAt(0));
const toB64 = u => { let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };
async function checkAttestation(a, env) {
  const at = nowIso();
  if (!a || typeof a !== 'object') return null;
  if (!a.signed || !a.sig || !a.pubkey) return { ok: false, reason: a.manifest_sha256 ? 'hashed, not signed' : 'no signature', at };
  try {
    const pub = b64bytes(a.pubkey); if (pub.length !== 32) return { ok: false, reason: 'public key is not 32 bytes', at };
    const fp = hexOf(await crypto.subtle.digest('SHA-256', pub)), kid = fp.slice(0, 16);
    if (a.key_id && a.key_id !== kid) return { ok: false, key_fp: fp, key_id: kid, reason: 'key id does not match the public key', at };
    if (!a.manifest_b64) return { ok: false, key_fp: fp, key_id: kid, reason: 'manifest not attached (too large), signature not checked', at };
    const m = b64bytes(a.manifest_b64);
    if (hexOf(await crypto.subtle.digest('SHA-256', m)) !== a.manifest_sha256) return { ok: false, key_fp: fp, key_id: kid, reason: 'manifest sha256 mismatch', at };
    const k = await crypto.subtle.importKey('raw', pub, { name: 'Ed25519' }, false, ['verify']);
    const ok = await crypto.subtle.verify({ name: 'Ed25519' }, k, b64bytes(a.sig), m);
    const trusted = String(env.TRUSTED_KEYS || '').split(',').map(x => x.trim()).filter(Boolean);
    return { ok, key_fp: fp, key_id: kid, reason: ok ? 'good ed25519 signature' : 'bad signature', ...(trusted.length ? { trusted_key: trusted.includes(kid) } : {}), at };
  } catch (e) { return { ok: false, reason: 'could not check: ' + String(e && e.message || e).slice(0, 80), at }; }
}
async function stampAttestations(o, env) {   // every .attestation one level down (summary, summary.edge, an eval) gets a fresh hub_check
  if (!o || typeof o !== 'object') return o;
  const one = async a => { if (!a || typeof a !== 'object') return a; const { hub_check, ...rest } = a; const c = await checkAttestation(rest, env); return c ? { ...rest, hub_check: c } : rest; };
  if (o.attestation) o.attestation = await one(o.attestation);
  for (const v of Object.values(o)) if (v && typeof v === 'object' && !Array.isArray(v) && v.attestation) v.attestation = await one(v.attestation);
  return o;
}

// ---------- writes (runner / admin)
// runs are shown publicly: a home-folder path (and the username in it) never reaches the database, only its last part
const noPaths = j => j.replace(/(?<![\w.:/-])\/(?:home|Users|root)\/[^"\s\\]*/g, m => m.split('/').filter(Boolean).pop() || '');
async function ingest(env, body) {
  const db = env.DB; const t = nowIso(); const k = body.kind;
  // FSP v2 compact intelligence records. Raw media and personal identifiers are never accepted here.
  const keyOk = x => typeof x === 'string' && /^[A-Za-z0-9._:-]{1,96}$/.test(x);
  const siteOk = x => typeof x === 'string' && /^[a-fA-F0-9]{16,64}$/.test(x);
  const timeOk = x => typeof x === 'string' && !isNaN(Date.parse(x));
  const objectOk = x => !!x && typeof x === 'object' && !Array.isArray(x);
  const containsForbidden = value => { const blocked = /(base64|raw_(video|audio|image|media)|video_bytes|audio_bytes|image_bytes|frame_bytes|point_cloud|blob|email|phone|person_id|face_id|biometric|full_name|person_ref|user_ref)/i; let found = false; const walk = (v, depth = 0) => { if (found || depth > 8 || v == null) return; if (typeof v === 'string' && (v.includes('@') || v.startsWith('/') || /^[A-Za-z]:/.test(v) || (v.length > 1024 && /^[A-Za-z0-9+/=]+$/.test(v)))) { found = true; return; } if (Array.isArray(v)) { for (const x of v.slice(0, 500)) walk(x, depth + 1); return; } if (typeof v === 'object') { for (const [k, x] of Object.entries(v)) { if (blocked.test(k)) { found = true; return; } walk(x, depth + 1); } } }; walk(value); return found; };
  const boundedJson = (x, max = 64000) => { if (!objectOk(x) || containsForbidden(x)) return null; const v = noPaths(JSON.stringify(x)); return v.length <= max ? v : null; };
  const evidenceOk = x => ['SIM', 'REPLAY', 'FIELD', 'QUALIFIED'].includes(x);
  const publicSafe = value => { const blocked = /(email|phone|address|latitude|longitude|coordinates|gps|file_?path|absolute_?path|face_id|biometric|person_id|person_ref|user_ref|raw_(video|audio|image|media)|frame_bytes|point_cloud|base64)/i; let safe = true; const walk = (v, depth = 0) => { if (!safe || depth > 8 || v == null) return; if (Array.isArray(v)) { for (const x of v.slice(0, 500)) walk(x, depth + 1); return; } if (typeof v === 'object') { for (const [k, x] of Object.entries(v)) { if (blocked.test(k)) { safe = false; return; } walk(x, depth + 1); } return; } if (typeof v === 'string' && (v.includes('@') || v.startsWith('/') || /^[A-Za-z]:/.test(v))) safe = false; }; walk(value); return safe; };
  const visibilityFor = (e, requested, payload = {}) => (['SIM', 'REPLAY'].includes(e) && requested === 'public' && publicSafe(payload)) ? 'public' : 'private';
  if (k === 'world_snapshot') {
    const x = body.snapshot || {}, time = x.time_alignment || {};
    const state = boundedJson(x.state, 64000), uncertainty = boundedJson(x.uncertainty || {}, 16000), provenance = boundedJson(x.provenance || {}, 16000);
    if (!keyOk(x.snapshot_id) || !siteOk(x.site_ref) || !timeOk(x.observed_at) || !evidenceOk(x.evidence_class) ||
        !['calibrated','arrival_only','unknown','failed'].includes(time.status) || !keyOk(time.clock_domain) ||
        typeof x.frame_id !== 'string' || !x.frame_id || x.frame_id.length > 96 || !state || !uncertainty || !provenance ||
        (x.confidence != null && (!Number.isFinite(x.confidence) || x.confidence < 0 || x.confidence > 1)) ||
        (x.source_hash != null && !/^[a-fA-F0-9]{64}$/.test(x.source_hash))) return err(400, 'invalid world_snapshot contract');
    if (x.event_time != null && !timeOk(x.event_time)) return err(400, 'event_time must be an ISO timestamp');
    if (time.status === 'calibrated') { if (!keyOk(time.calibration_ref)) return err(400, 'calibrated world snapshot requires calibration_ref'); const cal = await db.prepare("SELECT status, session_id, clock_domain, evidence_class FROM clock_calibrations WHERE id = ?").bind(time.calibration_ref).first(); if (!cal || cal.status !== 'calibrated' || cal.session_id !== x.session_id || cal.clock_domain !== time.clock_domain || cal.evidence_class !== x.evidence_class) return err(409, 'world snapshot calibration reference does not match this session, clock domain and evidence class'); }
    const visibility = visibilityFor(x.evidence_class, x.visibility, x);
    await db.prepare('INSERT OR REPLACE INTO world_snapshots (id, site_ref, session_id, observed_at, event_time, evidence_class, time_status, clock_domain, calibration_ref, frame_id, transform_version, confidence, state, uncertainty, provenance, source_hash, visibility, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .bind(x.snapshot_id, x.site_ref, keyOk(x.session_id) ? x.session_id : null, new Date(x.observed_at).toISOString(), x.event_time ? new Date(x.event_time).toISOString() : null, x.evidence_class, time.status, time.clock_domain, keyOk(time.calibration_ref) ? time.calibration_ref : null, x.frame_id, x.transform_version || null, x.confidence ?? null, state, uncertainty, provenance, x.source_hash || null, visibility, t).run();
    return json({ ok: true, id: x.snapshot_id, visibility });
  }
  if (k === 'engram') {
    const x = body.engram || {}, content = boundedJson(x.content, 32000), provenance = boundedJson(x.provenance, 16000);
    if (!keyOk(x.engram_id) || !siteOk(x.site_ref) || !['episodic','semantic','spatial','procedural','causal','capability'].includes(x.memory_type) ||
        !['provisional','verified','disputed','superseded','retracted'].includes(x.status) || !evidenceOk(x.evidence_class) ||
        !Number.isFinite(x.confidence) || x.confidence < 0 || x.confidence > 1 || !content || !provenance ||
        !Array.isArray(x.provenance.source_refs) || x.provenance.source_refs.length > 64 || !x.provenance.source_refs.every(keyOk) || (x.status === 'verified' && !keyOk(x.provenance.verified_by))) return err(400, 'invalid engram contract; verified memories require verified_by and source_refs');
    for (const z of ['event_at','valid_from','valid_to','retention_until']) if (x[z] != null && !timeOk(x[z])) return err(400, z + ' must be an ISO timestamp');
    const visibility = visibilityFor(x.evidence_class, x.visibility, x);
    const updated = await db.prepare(`INSERT INTO engrams (id, site_ref, memory_type, subject_ref, event_at, valid_from, valid_to, status, evidence_class, confidence, content, provenance, supersedes, retention_until, visibility, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET memory_type=excluded.memory_type, subject_ref=excluded.subject_ref, event_at=excluded.event_at,
      valid_from=excluded.valid_from, valid_to=excluded.valid_to, status=excluded.status, evidence_class=excluded.evidence_class,
      confidence=excluded.confidence, content=excluded.content, provenance=excluded.provenance, supersedes=excluded.supersedes,
      retention_until=CASE WHEN engrams.retention_until IS NULL OR julianday(excluded.retention_until)<julianday(engrams.retention_until)
        THEN excluded.retention_until ELSE engrams.retention_until END, visibility=excluded.visibility
      WHERE engrams.site_ref=excluded.site_ref`)
      .bind(x.engram_id, x.site_ref, x.memory_type, keyOk(x.subject_ref) ? x.subject_ref : null, x.event_at || null, x.valid_from || null, x.valid_to || null, x.status, x.evidence_class, x.confidence, content, provenance, keyOk(x.supersedes) ? x.supersedes : null, x.retention_until ? new Date(x.retention_until).toISOString() : null, visibility, t).run();
    if (!updated.meta.changes) return err(409, 'memory identity already belongs to a different site');
    return json({ ok: true, id: x.engram_id, visibility });
  }
  if (k === 'clock_calibration') {
    const x = body.calibration || {}, evidence = boundedJson(x.evidence || {}, 16000);
    if (!keyOk(x.id) || !keyOk(x.session_id) || !keyOk(x.stream_id) || !keyOk(x.clock_domain) ||
        typeof x.method !== 'string' || !x.method || x.method.length > 160 || !keyOk(x.version) ||
        !['uncalibrated','candidate','calibrated','failed'].includes(x.status) || !evidenceOk(x.evidence_class) || !evidence ||
        (x.offset_ms != null && !Number.isFinite(x.offset_ms)) || (x.uncertainty_ms != null && (!Number.isFinite(x.uncertainty_ms) || x.uncertainty_ms < 0)) ||
        (x.status === 'calibrated' && (!Number.isFinite(x.offset_ms) || !Number.isFinite(x.uncertainty_ms)))) return err(400, 'invalid clock_calibration contract');
    await db.prepare('INSERT OR REPLACE INTO clock_calibrations (id, session_id, stream_id, clock_domain, offset_ms, uncertainty_ms, method, version, status, evidence_class, evidence, visibility, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .bind(x.id, x.session_id, x.stream_id, x.clock_domain, x.offset_ms ?? null, x.uncertainty_ms ?? null, x.method, x.version, x.status, x.evidence_class, evidence, 'private', t).run();
    return json({ ok: true, id: x.id, visibility: 'private' });
  }
  if (k === 'robot_capability') {
    const x = body.profile || {}, capability = boundedJson(x.capability, 32000);
    if (!keyOk(x.robot_id) || !keyOk(x.profile_version) || !/^[a-fA-F0-9]{32,128}$/.test(x.hardware_fingerprint || '') ||
        !evidenceOk(x.evidence_class) || !capability || (x.measured_at != null && !timeOk(x.measured_at)) ||
        (x.valid_until != null && !timeOk(x.valid_until))) return err(400, 'invalid robot_capability contract');
    const visibility = visibilityFor(x.evidence_class, x.visibility, x);
    await db.prepare('INSERT OR REPLACE INTO robot_capabilities (robot_id, profile_version, hardware_fingerprint, capability, evidence_class, measured_at, valid_until, source_run_id, visibility, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .bind(x.robot_id, x.profile_version, x.hardware_fingerprint, capability, x.evidence_class, x.measured_at || null, x.valid_until || null, keyOk(x.source_run_id) ? x.source_run_id : null, visibility, t).run();
    return json({ ok: true, robot_id: x.robot_id, profile_version: x.profile_version });
  }
  if (k === 'patrol_evaluation') {
    const x = body.evaluation || {}, metrics = boundedJson(x.metrics, 32000), intervals = boundedJson(x.intervals || {}, 16000), reasons = Array.isArray(x.gate_reasons) ? x.gate_reasons.slice(0,64).filter(v => typeof v === 'string').map(v => v.slice(0,512)) : [];
    if (!keyOk(x.evaluation_id) || !keyOk(x.suite_id) || !keyOk(x.scenario_id) || !keyOk(x.policy_id) || !keyOk(x.baseline_id) ||
        !keyOk(x.run_id) || !evidenceOk(x.evidence_class) || !/^[a-fA-F0-9]{64}$/.test(x.scenario_fingerprint || '') ||
        !keyOk(x.evaluator_version) || !metrics || !intervals || !['not_evaluated','pass','fail','blocked'].includes(x.gate_verdict) ||
        (x.gate_verdict === 'pass' && (x.evidence_class !== 'QUALIFIED' || typeof x.hardware_profile !== 'string' || !x.hardware_profile || !/^[a-fA-F0-9]{64}$/.test(x.paired_baseline_fingerprint || '')))) return err(400, 'invalid patrol_evaluation contract; a passing gate requires QUALIFIED evidence, hardware profile and paired fingerprint');
    const run = await db.prepare('SELECT status, visibility, config, summary FROM runs WHERE id = ?').bind(x.run_id).first();
    if (!run || run.status !== 'done') return err(409, 'patrol evaluation requires an existing completed run');
    const visibility = visibilityFor(x.evidence_class, x.visibility, x) === 'public' && run.visibility === 'public' && !fieldRow(run) ? 'public' : 'private';
    await db.prepare('INSERT OR REPLACE INTO patrol_evaluations (id, suite_id, scenario_id, policy_id, baseline_id, run_id, evidence_class, scenario_fingerprint, evaluator_version, hardware_profile, metrics, intervals, gate_verdict, gate_reasons, paired_baseline_fingerprint, visibility, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .bind(x.evaluation_id, x.suite_id, x.scenario_id, x.policy_id, x.baseline_id, x.run_id, x.evidence_class, x.scenario_fingerprint.toLowerCase(), x.evaluator_version, x.hardware_profile || null, metrics, intervals, x.gate_verdict, JSON.stringify(reasons), x.paired_baseline_fingerprint || null, visibility, t).run();
    return json({ ok: true, id: x.evaluation_id, visibility, release_eligible: false, note: 'Evaluation records are evidence, not deployment authorization.' });
  }
  if (k === 'item') {
    const it = body.item || {}; if (!TYPES.includes(it.type) || !it.id || !it.name) return err(400, 'item needs type, id, name');
    const card = it.card && typeof it.card === 'object' ? { ...it.card } : {};
    if (it.type === 'model') {
      const prev = await db.prepare('SELECT card FROM items WHERE type = ? AND id = ?').bind('model', it.id).first();
      const oldEval = parse(prev?.card, {}).eval || {};
      const newEval = card.eval && typeof card.eval === 'object' ? { ...card.eval } : null;
      if (oldEval.map50 != null && newEval && newEval.map50 != null) {
        const oldSha = String(oldEval.test_set_sha256 || ''), newSha = String(newEval.test_set_sha256 || '');
        if (oldSha && newSha && oldSha !== newSha) return err(409, 'refusing to replace a model card scored on a different test set');
        if (oldEval.map50 !== newEval.map50 && !newEval.previous) newEval.previous = { map50: oldEval.map50, scorer_version: oldEval.scorer_version ?? null, test_set_sha256: oldSha || null, superseded: true };
        card.eval = newEval;
      } else if (oldEval.map50 != null && !newEval) card.eval = oldEval;
    }
    await db.prepare('INSERT INTO items (type, id, name, visibility, summary, card, updated) VALUES (?,?,?,?,?,?,?) ON CONFLICT(type, id) DO UPDATE SET name=excluded.name, visibility=excluded.visibility, summary=excluded.summary, card=excluded.card, updated=excluded.updated')
      .bind(it.type, it.id, it.name, isField(card) ? 'private' : (it.visibility || 'public'), it.summary || '', JSON.stringify(card), t).run();
    return json({ ok: true });
  }
  if (k === 'run_start') {
    const r = body.run || {}; if (!r.id || !r.name) return err(400, 'run needs id and name');
    // Privacy is inherited from every referenced artifact. Unknown references fail closed:
    // a public run must never reveal the existence or metadata of a private/unknown model or suite.
    const restrictedItem = async (type, id) => {
      if (!id) return false;
      const item = await db.prepare('SELECT visibility, summary, card FROM items WHERE type = ? AND id = ?').bind(type, id).first();
      return !item || (item.visibility || 'public') !== 'public' || fieldRow(item);
    };
    const [datasetRestricted, modelRestricted, suiteRestricted] = await Promise.all([
      restrictedItem('dataset', r.dataset_id),
      restrictedItem('model', r.model_id),
      restrictedItem('suite', r.suite_id)
    ]);
    const runVisibility = isField(r) || isField(r.config) || isFieldDerived(r) || isFieldDerived(r.config) || datasetRestricted || modelRestricted || suiteRestricted
      ? 'private' : (r.visibility || 'public');
    const ins = await db.prepare('INSERT INTO runs (id, name, kind, visibility, model_id, dataset_id, suite_id, parent_id, node, status, config, summary, started) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .bind(r.id, r.name, r.kind || 'train', runVisibility, r.model_id || null, r.dataset_id || null, r.suite_id || null, r.parent_id || null, r.node || null, 'running', noPaths(JSON.stringify(r.config || {})), '{}', r.started || t).run().catch(e => ({ error: e }));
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
    if (body.summary && typeof body.summary === 'object') await stampAttestations(body.summary, env);
    const ended = body.status === 'running' ? null : typeof body.ended === 'string' && !isNaN(Date.parse(body.ended)) ? new Date(body.ended).toISOString() : t;   // a progress update keeps the run open
    const parent = typeof body.parent_id === 'string' && /^[\w.-]{1,80}$/.test(body.parent_id) ? body.parent_id : null;   // fills a missing lineage link, never rewrites one
    await db.prepare("UPDATE runs SET status = ?, summary = json_patch(COALESCE(NULLIF(summary, ''), '{}'), ?), ended = ?, parent_id = COALESCE(parent_id, ?) WHERE id = ?").bind(body.status || 'done', noPaths(JSON.stringify(body.summary || {})), ended, parent, body.run_id).run();
    if (isField(body.summary) || isFieldDerived(body.summary)) {
      await db.prepare("UPDATE runs SET visibility = 'private' WHERE id = ?").bind(body.run_id).run();
    } else if (body.visibility === 'public') {
      const cur = await db.prepare('SELECT id, visibility, dataset_id, model_id, suite_id, config, summary FROM runs WHERE id = ?').bind(body.run_id).first();
      const restrictedItem = async (type, id) => {
        if (!id) return false;
        const item = await db.prepare('SELECT visibility, summary, card FROM items WHERE type = ? AND id = ?').bind(type, id).first();
        return !item || (item.visibility || 'public') !== 'public' || fieldRow(item);
      };
      if (cur && !fieldRow(cur) && !fieldDerivedRow(cur)) {
        const [dR, mR, sR] = await Promise.all([restrictedItem('dataset', cur.dataset_id), restrictedItem('model', cur.model_id), restrictedItem('suite', cur.suite_id)]);
        if (!dR && !mR && !sR) await db.prepare("UPDATE runs SET visibility = 'public' WHERE id = ?").bind(body.run_id).run();
      }
    }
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
    // FIELD: frames never come here. An image or replay tagged FIELD, or filed under a FIELD run, is refused; a FIELD score makes its run private.
    // The check runs for every blob except eval blobs (handled below: a FIELD eval is stored and flips its run private,
    // and is never served publicly). A FIELD tag inside a JSON payload counts too, not just a top-level label.
    const ek = b.key.match(EVAL_KEY);
    if (!ek) {
      if (isField(b)) return err(403, 'FIELD data: frames and replays are not accepted, only metrics');
      if (b.ctype === 'application/json') {
        try { const inner = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(b.b64), c => c.charCodeAt(0)))); if (isField(inner)) return err(403, 'FIELD data: frames and replays are not accepted, only metrics'); } catch { /* not JSON: stored as is */ }
      }
      for (const seg of b.key.split('/').filter(z => /^run-[\w.-]{1,60}$/.test(z))) {
        const ru = await db.prepare('SELECT config, summary FROM runs WHERE id = ?').bind(seg).first();
        if (ru && fieldRow(ru)) return err(403, 'FIELD run: frames and replays are not accepted, only metrics');
      }
    }
    if (ek && b.ctype === 'application/json') {
      let e = null; try { e = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(b.b64), c => c.charCodeAt(0)))); } catch { /* not JSON: stored as is */ }
      if (e && isField(e)) await db.prepare("UPDATE runs SET visibility = 'private', summary = json_patch(COALESCE(NULLIF(summary, ''), '{}'), '{\"label\":\"FIELD\",\"source\":\"field\"}') WHERE id = ?").bind(ek[1]).run();
      if (e && typeof e === 'object' && e.attestation) { await stampAttestations(e, env); b.b64 = toB64(new TextEncoder().encode(JSON.stringify(e))); }
    }
    await db.prepare('INSERT OR REPLACE INTO blobs (key, ctype, b64, size, t) VALUES (?,?,?,?,?)').bind(b.key, b.ctype, b.b64, Math.round(b.b64.length * .75), t).run();
    return json({ ok: true, key: b.key });
  }
  return err(400, 'unknown kind');
}

// ---------- live heartbeat: POST /api/runs/<id>/heartbeat (runner or admin token, same as /api/ingest)
// Body: { run_id?, stage?, iter?, iters_total?, epoch?, progress?, metrics?, log_tail?, ts? }.
// The run must already exist (run_start first); a heartbeat never creates a run and never changes
// its status — it only records liveness. Omitted fields keep their previous value. Bounds are
// rejected, not silently truncated: log_tail > 2 KB, metrics > 4 KB, body > 64 KB → 413.
// A heartbeat that declares itself FIELD flips the run private, like run_end and eval blobs do;
// FIELD runs are hidden from the public by getRun's vis() gate, so their heartbeat never leaks.
async function heartbeat(env, id, body) {
  const db = env.DB;
  if (!body || typeof body !== 'object' || Array.isArray(body)) return err(400, 'heartbeat needs a JSON object');
  if (JSON.stringify(body).length > HEARTBEAT_MAX_BYTES) return err(413, 'heartbeat too large (64 KB max)');
  if (typeof body.run_id === 'string' && body.run_id !== id) return err(400, 'run_id does not match the URL');
  if (body.stage !== undefined && (typeof body.stage !== 'string' || body.stage.length > 80)) return err(400, 'stage must be a string of at most 80 characters');
  let badMsg = null;
  const checkNum = (v, name, min) => { if (v !== undefined && v !== null && (typeof v !== 'number' || !Number.isFinite(v) || v < min)) badMsg ||= `${name} must be a number >= ${min}`; };
  checkNum(body.iter, 'iter', 0); checkNum(body.iters_total, 'iters_total', 1); checkNum(body.epoch, 'epoch', 0); checkNum(body.progress, 'progress', 0);
  if (badMsg) return err(400, badMsg);
  const nowMs = Date.now();
  const tsMs = body.ts === undefined ? nowMs : parseTs(body.ts);
  if (body.ts !== undefined && tsMs == null) return err(400, 'ts must be an ISO time or epoch seconds/milliseconds');
  const atMs = Math.min(tsMs, nowMs);   // a runner clock ahead of the hub cannot fake freshness
  let metrics = null;
  if (body.metrics !== undefined && body.metrics !== null) {
    if (typeof body.metrics !== 'object' || Array.isArray(body.metrics)) return err(400, 'metrics must be an object of numbers');
    if (Object.keys(body.metrics).length > 32) return err(400, 'at most 32 metrics');
    if (Object.keys(body.metrics).some(k => k.length > 64)) return err(400, 'metric names must be at most 64 characters');
    metrics = Object.fromEntries(Object.entries(body.metrics).filter(([, v]) => Number.isFinite(v)));
    if (JSON.stringify(metrics).length > LIVE_METRICS_MAX_BYTES) return err(413, 'metrics too large (4 KB max)');
  }
  let logTail = null;
  if (body.log_tail !== undefined && body.log_tail !== null) {
    if (typeof body.log_tail !== 'string') return err(400, 'log_tail must be a string');
    if (body.log_tail.length > LOG_TAIL_MAX) return err(413, 'log_tail too large (2 KB max)');
    logTail = noPaths(body.log_tail);   // a home-folder path (and the username in it) never reaches the database
  }
  const heartbeatRow = () => db.prepare('SELECT id, status, ended, last_heartbeat_at, live_series FROM runs WHERE id = ?').bind(id).first();
  const run = await heartbeatRow();
  if (!run) return err(404, 'no such run');
  if (isField(body)) await db.prepare("UPDATE runs SET visibility = 'private', summary = json_patch(COALESCE(NULLIF(summary, ''), '{}'), '{\"label\":\"FIELD\",\"source\":\"field\"}') WHERE id = ?").bind(id).run();
  const ignored = row => json({ ok: true, run_id: id, ignored: true, ...liveOf(row) });
  if (run.status !== 'running') return ignored(run);
  const stage = body.stage === undefined ? null : body.stage;
  const iter = body.iter ?? null, itersTotal = body.iters_total ?? null, epoch = body.epoch ?? null;
  const progress = body.progress == null ? null : Math.min(1, Math.max(0, body.progress));
  const point = { t: Math.floor(atMs / 1000), iter, progress };
  if (stage) point.stage = stage;
  const series = asArr(run.live_series); series.push(point);
  const at = new Date(atMs).toISOString();
  const update = await db.prepare(`UPDATE runs SET last_heartbeat_at = ?, live_stage = COALESCE(?, live_stage), live_iter = COALESCE(?, live_iter), live_iters_total = COALESCE(?, live_iters_total), live_epoch = COALESCE(?, live_epoch), live_progress = COALESCE(?, live_progress), live_metrics = COALESCE(?, live_metrics), live_log_tail = COALESCE(?, live_log_tail), live_series = ? WHERE id = ? AND status = 'running'`)
    .bind(at, stage, iter, itersTotal, epoch, progress, metrics == null ? null : JSON.stringify(metrics), logTail, JSON.stringify(series.slice(-LIVE_SERIES_MAX)), id).run();
  if (!update.meta.changes) return ignored(await heartbeatRow() || run);
  return json({ ok: true, run_id: id, ...liveOf({ status: run.status, last_heartbeat_at: at }) });
}

// Which run a blob key belongs to, for the public read gate: a run-<id> segment, samples/<run_id>/,
// or a replay's sibling manifest.json (hj.replay/0.1, which carries run_id). Returns the run row or null.
async function runForBlob(env, key) {
  const seg = key.split('/').find(z => /^run-[\w.-]{1,60}$/.test(z));
  const id = seg || (key.match(/^samples\/([\w.-]+)\//) || [])[1];
  if (id) return env.DB.prepare('SELECT visibility, config, summary FROM runs WHERE id = ?').bind(id).first();
  if (key.startsWith('replays/')) {
    const manKey = key.endsWith('manifest.json') ? key : key.slice(0, key.lastIndexOf('/') + 1) + 'manifest.json';
    const man = await env.DB.prepare('SELECT b64 FROM blobs WHERE key = ?').bind(manKey).first();
    if (!man) return null;
    try { const m = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(man.b64), c => c.charCodeAt(0)))); if (!m.run_id) return null; return env.DB.prepare('SELECT visibility, config, summary FROM runs WHERE id = ?').bind(m.run_id).first(); } catch { return null; }
  }
  return null;
}

async function dbQuery(db, sql, args) {
  const q = db.prepare(sql);
  const bound = args.length ? q.bind(...args) : q;
  const result = await bound.all();
  return result.results || [];
}

async function route(req, env, url) {
  const p = url.pathname.replace(/\/+$/, ''); const r = await role(req, env); const m = req.method;
  if (p === '/api/health') return json({ ok: true, db: !!env.DB, time: nowIso() });

  // Operations apply only to derived memories for this site, never source recordings.
  if (p === '/api/admin/memory-retention') {
    if (r !== 'admin') return err(403, 'admin token required');
    if (!env.DB) return err(503, 'no D1 database bound');
    const site = url.searchParams.get('site'), id = url.searchParams.get('id');
    if (!/^[a-fA-F0-9]{16,64}$/.test(site || '')) return err(400, 'site reference required');
    const expired = "julianday(retention_until) <= julianday('now')";
    if (m === 'GET') {
      const counts = await env.DB.prepare(`SELECT COUNT(*) AS total,
        COUNT(CASE WHEN ${expired} THEN 1 END) AS expired,
        COUNT(CASE WHEN retention_until IS NULL THEN 1 END) AS no_deadline FROM engrams WHERE site_ref=?`).bind(site).first();
      return json({ ...counts, deleted: 0 });
    }
    if (m !== 'DELETE') return err(405, 'method not allowed');
    let stmt;
    if (id && /^[\w.:-]{1,96}$/.test(id) && !url.searchParams.has('scope')) {
      stmt = env.DB.prepare('DELETE FROM engrams WHERE site_ref=? AND id=?').bind(site, id);
    } else if (!url.searchParams.has('id') && url.searchParams.get('scope') === 'expired') {
      stmt = env.DB.prepare(`DELETE FROM engrams WHERE site_ref=? AND ${expired}`).bind(site);
    } else return err(400, 'specify one memory id or scope=expired');
    return json({ deleted: Number((await stmt.run()).meta.changes) });
  }
  if (p === '/api/admin/seed-catalog' && m === 'POST') {   // one-time: copy the descriptive public cards (robots, twins, scenarios, suites) into D1; no datasets, models or runs
    if (!env.DB) return err(503, 'no D1 database bound');
    if (r !== 'admin') return err(401, 'admin token required');
    const t = nowIso(); const stmt = env.DB.prepare('INSERT OR IGNORE INTO items (type, id, name, visibility, summary, card, updated) VALUES (?,?,?,?,?,?,?)');
    const rows = TYPES.flatMap(ty => DEMO.ITEMS[ty].filter(x => (x.visibility || 'public') === 'public' && ['robot', 'twin', 'scenario', 'suite'].includes(ty)).map(x => stmt.bind(ty, x.id, x.name, 'public', x.summary || '', JSON.stringify(x.card || {}), t)));
    await env.DB.batch(rows); return json({ ok: true, items: rows.length });
  }
  if (p === '/api/patrol-experiment' && m === 'POST') {
    if (!patrolAllowed(req)) return err(429, 'too many patrols');
    let body = {};
    try { body = await req.json(); } catch { return err(400, 'invalid JSON'); }
    const params = patrolParams(body);
    if (!params) return err(400, 'patrol request refused');
    if (!env.DB) return err(503, 'runner offline');
    const id = 'job-' + crypto.randomUUID().slice(0, 8);
    const t = nowIso();
    await env.DB.prepare('INSERT INTO jobs (id, type, params, node, status, created, updated) VALUES (?,?,?,?,?,?,?)').bind(id, 'patrol_experiment', JSON.stringify(params), null, 'queued', t, t).run();
    return json({ ok: true, id, status: 'queued' });
  }
  const patrolGet = p.match(/^\/api\/patrol-experiment\/(job-[\w-]+)$/);
  if (patrolGet && m === 'GET') {
    if (!env.DB) return err(503, 'runner offline');
    let row;
    try {
      row = await env.DB.prepare('SELECT id, status, result FROM jobs WHERE id = ? AND type = ?').bind(patrolGet[1], 'patrol_experiment').first();
    } catch {
      row = await env.DB.prepare('SELECT id, status, note AS result FROM jobs WHERE id = ? AND type = ?').bind(patrolGet[1], 'patrol_experiment').first();
    }
    if (!row) return err(404, 'no such patrol');
    let result = null;
    if (row.result) { try { result = JSON.parse(row.result); } catch { result = null; } }
    if (!result || result.label !== 'SIM' || result.weights || result.schema !== 'fsp.patrol-replay/0.1') result = null;
    return json({ id: row.id, status: row.status, result });
  }
  const writes = p === '/api/ingest' || p.startsWith('/api/jobs/') || (p === '/api/jobs' && m === 'POST') || /^\/api\/runs\/[\w.-]+\/heartbeat$/.test(p);
  if (writes) {
    if (!env.DB) return err(503, 'no D1 database bound: see docs/huggingjorge.md');
    if (r !== 'runner' && r !== 'admin') return err(401, 'runner or admin token required');
    let body = {}; if (m === 'POST') { const len = +(req.headers.get('content-length') || 0); if (len > 2_000_000) return err(413, 'body too large (2 MB max)'); try { const txt = await req.text(); if (txt.length > 2_000_000) return err(413, 'body too large (2 MB max)'); body = JSON.parse(txt); } catch { return err(400, 'invalid JSON'); } }
    const hm = p.match(/^\/api\/runs\/([\w.-]+)\/heartbeat$/);
    if (hm && m === 'POST') return heartbeat(env, hm[1], body);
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
      const note = (body.note || '').slice(0, 500);
      const replay = body.result && typeof body.result === 'object' && body.result.schema === 'fsp.patrol-replay/0.1' && body.result.label === 'SIM' && !body.result.weights
        ? JSON.stringify(body.result) : '';
      if (replay) {
        if (replay.length > 500000) return err(413, 'result too large');
        try {
          await env.DB.prepare('UPDATE jobs SET status = ?, run_id = COALESCE(?, run_id), note = ?, result = ?, updated = ? WHERE id = ?').bind(st, body.run_id || null, note, replay, nowIso(), mm[1]).run();
          return json({ ok: true });
        } catch { /* result column arrives with migration 0006 */ }
      }
      await env.DB.prepare('UPDATE jobs SET status = ?, run_id = COALESCE(?, run_id), note = ?, updated = ? WHERE id = ?').bind(st, body.run_id || null, note, nowIso(), mm[1]).run();
      return json({ ok: true });
    }
    return err(404, 'not found');
  }
  if (m !== 'GET') return err(405, 'method not allowed');

  const src = await source(env); const demo = src.demo;
  const meta = { demo, role: r, note: src.note };
  if (p === '/api/world') {
    if (!env.DB) return json({ ...meta, snapshots: [] });
    const site = url.searchParams.get('site'), limit = Math.max(1, Math.min(100, Number(url.searchParams.get('limit')) || 50));
    if (site && !/^[a-fA-F0-9]{16,64}$/.test(site)) return err(400, 'site reference must be an opaque hex token');
    const where = canSeePrivate(r) ? '1=1' : "visibility = 'public' AND evidence_class IN ('SIM','REPLAY')";
    const q = site ? dbQuery(env.DB, 'SELECT * FROM world_snapshots WHERE ' + where + ' AND site_ref = ? ORDER BY observed_at DESC LIMIT ?', [site, limit]) : dbQuery(env.DB, 'SELECT * FROM world_snapshots WHERE ' + where + ' ORDER BY observed_at DESC LIMIT ?', [limit]);
    const rows = await q;
    return json({ ...meta, snapshots: rows.map(x => ({ ...x, state: parse(x.state, {}), uncertainty: parse(x.uncertainty, {}), provenance: parse(x.provenance, {}) })) });
  }
  if (p === '/api/memory') {
    if (!env.DB) return json({ ...meta, memories: [] });
    const site = url.searchParams.get('site'), type = url.searchParams.get('type'), limit = Math.max(1, Math.min(100, Number(url.searchParams.get('limit')) || 50));
    if (site && !/^[a-fA-F0-9]{16,64}$/.test(site)) return err(400, 'site reference must be an opaque hex token');
    if (type && !['episodic','semantic','spatial','procedural','causal','capability'].includes(type)) return err(400, 'invalid memory type');
    const where = canSeePrivate(r) ? '1=1' : "visibility = 'public' AND evidence_class IN ('SIM','REPLAY')";
    let sql = `SELECT * FROM engrams WHERE (retention_until IS NULL OR julianday(retention_until) > julianday('now')) AND ` + where, args = [];
    if (site) { sql += ' AND site_ref = ?'; args.push(site); }
    if (type) { sql += ' AND memory_type = ?'; args.push(type); }
    sql += ' ORDER BY created_at DESC LIMIT ?'; args.push(limit);
    const rows = await env.DB.prepare(sql).bind(...args).all();
    return json({ ...meta, memories: rows.results.map(x => ({ ...x, content: parse(x.content, {}), provenance: parse(x.provenance, {}) })) });
  }
  if (p === '/api/assurance') {
    if (!env.DB) return json({ ...meta, evaluations: [] });
    const limit = Math.max(1, Math.min(100, Number(url.searchParams.get('limit')) || 50));
    const where = canSeePrivate(r) ? '1=1' : "visibility = 'public' AND evidence_class IN ('SIM','REPLAY')";
    const rows = await env.DB.prepare('SELECT * FROM patrol_evaluations WHERE ' + where + ' ORDER BY created_at DESC LIMIT ?').bind(limit).all();
    return json({ ...meta, evaluations: rows.results.map(x => ({ ...x, metrics: parse(x.metrics, {}), intervals: parse(x.intervals, {}), gate_reasons: parse(x.gate_reasons, []), release_eligible: false })) });
  }
  if (p === '/api/fleet/capabilities') {
    if (!env.DB) return json({ ...meta, profiles: [] });
    const where = canSeePrivate(r) ? '1=1' : "visibility = 'public' AND evidence_class IN ('SIM','REPLAY')";
    const rows = await env.DB.prepare('SELECT * FROM robot_capabilities WHERE ' + where + ' ORDER BY robot_id, created_at DESC LIMIT 100').all();
    return json({ ...meta, profiles: rows.results.map(x => ({ ...x, capability: parse(x.capability, {}) })) });
  }
  if (p === '/api/clock-calibrations') {
    if (!env.DB) return json({ ...meta, calibrations: [] });
    if (!canSeePrivate(r)) return err(404, 'not found');
    const session = url.searchParams.get('session');
    if (session && !/^[A-Za-z0-9._:-]{1,96}$/.test(session)) return err(400, 'invalid session reference');
    const rows = session
      ? await env.DB.prepare('SELECT * FROM clock_calibrations WHERE session_id = ? ORDER BY created_at DESC LIMIT 100').bind(session).all()
      : await env.DB.prepare('SELECT * FROM clock_calibrations ORDER BY created_at DESC LIMIT 100').all();
    return json({ ...meta, calibrations: rows.results.map(x => ({ ...x, evidence: parse(x.evidence, {}) })) });
  }
  if (p === '/api/observatory') return json({ ...meta, ...(await getObservatory(env, demo, r)) });
  if (p === '/api/summary') {
    const [items, runs, res, tel, jobs] = await Promise.all([listItems(env, demo, r), listRuns(env, demo, r), getResults(env, demo, null, r), getTelemetry(env, demo, 72, r), getJobs(env, demo, r)]);
    const counts = Object.fromEntries(TYPES.map(t => [t, items.filter(i => i.type === t).length]));
    return json({ ...meta, counts, runs: runs.slice(0, 12), jobs, nodes: tel.nodes, telemetry: tel.samples, results: res, items });
  }
  if (p === '/api/items') return json({ ...meta, items: await listItems(env, demo, r, url.searchParams.get('type')) });
  let mt = p.match(/^\/api\/items\/(\w+)\/(.+)$/);
  if (mt) { const it = await getItem(env, demo, r, mt[1], decodeURIComponent(mt[2])); return it ? json({ ...meta, item: it }) : err(404, 'not found'); }
  if (p === '/api/runs') {   // ?pipeline=<run id>: only the runs that name that full run (a strategy study started beside it)
    const pl = url.searchParams.get('pipeline'), all = await listRuns(env, demo, r);
    if (!pl) return json({ ...meta, runs: all });
    const mine = all.filter(x => x.config?.pipeline_run === pl || x.config?.pipeline_run_ref === pl);
    let hidden = 0;   // the public may know that members-only results exist beside a full run, never what they say
    if (!canSeePrivate(r) && env.DB) {
      const rows = await env.DB.prepare("SELECT visibility, config, summary FROM runs WHERE (json_extract(config, '$.pipeline_run') = ? OR json_extract(config, '$.pipeline_run_ref') = ?)").bind(pl, pl).all().catch(() => ({ results: [] }));
      hidden = (rows.results || []).filter(x => !projectVisible(x)).length;
    }
    return json({ ...meta, runs: mine, members_only: hidden });
  }
  mt = p.match(/^\/api\/runs\/([\w.-]+)\/telemetry$/);
  if (mt) { const x = await getRunTelemetry(env, demo, r, mt[1]); return x ? json({ ...meta, ...x }) : err(404, 'not found'); }
  mt = p.match(/^\/api\/runs\/([\w.-]+)\/live$/);   // lightweight live status, never served from the anonymous cache (see fetch)
  if (mt) {
    const run = await getRun(env, demo, r, mt[1]); if (!run) return err(404, 'not found');
    const { live_status, last_heartbeat_at, heartbeat_age_s, live_stage, live_iter, live_iters_total, live_epoch, live_progress, live_metrics, log_tail, live_series } = run;
    return json({ ...meta, run_id: mt[1], status: run.status, live_status, last_heartbeat_at, heartbeat_age_s, live_stage, live_iter, live_iters_total, live_epoch, live_progress, live_metrics, log_tail: canSeePrivate(r) ? log_tail : null, live_series });
  }
  if (p === '/api/evals') return json({ ...meta, evals: await getEvals(env, demo, r, { run: (url.searchParams.get('run') || '').replace(/[^\w.-]/g, ''), sha: (url.searchParams.get('sha') || '').replace(/[^0-9a-f]/g, ''), full: url.searchParams.get('full') === '1' }) });
  mt = p.match(/^\/api\/runs\/([\w.-]+)$/);
  if (mt) { const run = await getRun(env, demo, r, mt[1]); if (!run) return err(404, 'not found'); const { live_series, ...rest } = run; if (!canSeePrivate(r)) delete rest.log_tail; return json({ ...meta, run: rest }); }   // live_series lives on /live only
  if (p === '/api/analysis') return json({ ...meta, ...(await getAnalysis(env, demo, r)) });
  if (p === '/api/results') return json({ ...meta, results: await getResults(env, demo, url.searchParams.get('suite'), r) });
  if (p === '/api/telemetry') return json({ ...meta, ...(await getTelemetry(env, demo, +url.searchParams.get('hours') || 72, r)) });
  if (p === '/api/home') {   // compact public payload for the story page; never parse the full run archive
    const items = await listItems(env, demo, 'public');
    const counts = Object.fromEntries(TYPES.map(t => [t, items.filter(i => i.type === t).length]));
    if (demo) {
      const runs = vis(DEMO.RUNS, 'public');
      const x = runs[0], summary = x?.summary || {};
      const last = x ? { name: x.name, status: x.status, kind: x.kind, started: x.started, summary: { label: summary.label || null } } : null;
      return json({ demo, counts, runs: runs.length, running: runs.filter(x => x.status === 'running').length, last });
    }
    const publicRunFilter = publicRunSql('');
    const [stats, x] = await Promise.all([
      env.DB.prepare(`SELECT COUNT(*) AS n, SUM(CASE WHEN status = 'running' THEN 1 ELSE 0 END) AS running FROM runs WHERE ${publicRunFilter}`).first(),
      env.DB.prepare(`SELECT name, status, kind, started, summary FROM runs WHERE ${publicRunFilter} ORDER BY started DESC LIMIT 1`).first()
    ]);
    const summary = parse(x?.summary, {});
    const last = x ? { name: x.name, status: x.status, kind: x.kind, started: x.started, summary: { label: summary.label || null } } : null;
    return json({ demo, counts, runs: stats?.n || 0, running: stats?.running || 0, last });
  }
  if (p === '/api/field/status') { if (!canSeePrivate(r)) return err(404, 'not found'); return json({ ...meta, ...(await getFieldStatus(env, demo)) }); }
  if (p === '/api/jobs') return json({ ...meta, jobs: await getJobs(env, demo, r) });
  mt = p.match(/^\/api\/blob\/([a-z0-9][a-z0-9/_.-]{1,200})$/);
  if (mt && env.DB) {
    const row = await env.DB.prepare('SELECT ctype, b64 FROM blobs WHERE key = ?').bind(mt[1]).first();
    if (!row) return err(404, 'not found');
    const ek = mt[1].match(EVAL_KEY);
    if (ek) { const ev = (await getEvals(env, demo, r, { run: ek[1], full: true })).find(x => x.key === mt[1]); return ev ? json(ev.eval) : err(404, 'not found'); }
    // A blob's files follow its run's visibility, and the default is private: a key with no run, or whose run
    // row is gone, is not public. (Eval keys were gated above via getEvals.)
    let pub = false;
    if (mt[1].startsWith('private/')) {   // private/...: members, the runner and admin only (field calibrations the GPU machines read)
      if (!canSeePrivate(r)) return err(404, 'not found');
    } else if (!canSeePrivate(r)) {
      const run = await runForBlob(env, mt[1]);
      if (!run || run.visibility !== 'public' || fieldRow(run)) return err(404, 'not found');
      pub = true;
    }
    const bin = Uint8Array.from(atob(row.b64), c => c.charCodeAt(0));
    return new Response(bin, { headers: { 'content-type': row.ctype, 'cache-control': pub ? 'public, max-age=86400' : 'private, no-store' } });
  }
  return err(404, 'not found');
}

const API_CACHE = new Map();   // anonymous GET /api/* responses, per isolate, 15-60 s
// Unit ids never leave in an anonymous response. Members, the runner and admin still see the stored text.
function scrubUnitIds(text) { return String(text).replace(/\b(?:ubr-)?ugv-?\d[\w.-]*/gi, 'rover').replace(/\bubr-\d[\w.-]*/gi, 'rover'); }
async function forPublic(res) {
  if (!(res.headers.get('content-type') || '').includes('json')) return res;
  const body = scrubUnitIds(await res.text());
  return new Response(body, { status: res.status, headers: res.headers });
}

// Minimal gated landing page for /ubr/ when the visitor is not a verified member or admin.
// Deliberately plain: it says the area is private and points home, and reveals nothing about
// what sits behind the gate (no sub-page links, no numbers, no partner detail).
const UBR_GATED_PAGE = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Private area · FSP</title>
<meta name="robots" content="noindex, nofollow, noarchive">
<style>body{margin:0;background:#0d1110;color:#eceee9;font:17px/1.6 Archivo,system-ui,-apple-system,sans-serif;-webkit-font-smoothing:antialiased}main{max-width:640px;margin:0 auto;padding:22vh 28px 40px}.eb{font:500 12px/1 'IBM Plex Mono',ui-monospace,Menlo,monospace;letter-spacing:.16em;text-transform:uppercase;color:#ff6a2b;display:flex;align-items:center;gap:12px;margin:0 0 22px}.eb::before{content:"";width:22px;height:1px;background:#ff6a2b}h1{font-size:clamp(30px,5vw,44px);line-height:1.1;font-weight:500;letter-spacing:-.02em;margin:0}p{color:#949c97;margin:18px 0 0;max-width:52ch}a{color:#eceee9}</style>
</head>
<body>
<main>
<p class="eb">FSP &times; UBR</p>
<h1>This area is private.</h1>
<p>The UBR partner pages are open to verified members only. If you are on the UBR team, sign in with your member account and try again.</p>
<p><a href="/">Back to the public observatory &rarr;</a></p>
</main>
</body>
</html>`;
export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname === '/ubr' || url.pathname.startsWith('/ubr/')) {   // private partner pages: fail closed unless a verified Access member or the admin.
      // The runner token does NOT open them: it is pasted into shells on GPU machines and is meant for posting runs only.
      let r = 'public'; try { r = await role(req, env); } catch { /* stay public */ }
      // Gated landing page, still 404 and fail-closed: no private content, no sub-page links, noindex.
      if (r !== 'member' && r !== 'admin') return new Response(UBR_GATED_PAGE, { status: 404, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow' } });
      if (url.pathname === '/ubr') return Response.redirect(url.origin + '/ubr/', 301);
      const res = await env.ASSETS.fetch(req); const h = new Headers(res.headers); h.set('cache-control', 'private, no-store'); h.set('x-robots-tag', 'noindex, nofollow');
      return new Response(res.body, { status: res.status, headers: h });
    }
    if (url.pathname.startsWith('/api/')) {
      // anonymous reads are served from a short in-memory cache per isolate: every open run page polls every 20 s, and
      // each poll would otherwise read every run and metric row again (7 Dec: the free daily D1 read quota ran out).
      // /live is never cached: it is the endpoint run pages poll for fresh staleness.
      const anon = req.method === 'GET' && !/^\/api\/memory\/*$/.test(url.pathname) && !url.pathname.endsWith('/live') && !req.headers.get('authorization') && !req.headers.get('cf-access-jwt-assertion') && !(req.headers.get('cookie') || '').includes('CF_Authorization');
      if (anon) {
        const k = url.pathname + url.search, hit = API_CACHE.get(k), now = Date.now();
        if (hit && hit.exp > now) return new Response(hit.body, { status: 200, headers: hit.headers });
        let res; try { res = await route(req, env, url); } catch (e) { return err(500, 'internal error'); }
        res = await forPublic(res);
        if (res.status === 200 && (res.headers.get('content-type') || '').includes('json')) {
          const body = await res.text(), headers = Object.fromEntries(res.headers);
          if (API_CACHE.size > 400) API_CACHE.clear();
          API_CACHE.set(k, { body, headers, exp: now + (url.pathname === '/api/runs' || url.pathname.startsWith('/api/evals') ? 60e3 : 15e3) });
          return new Response(body, { status: 200, headers });
        }
        return res;
      }
      try {
        const res = await route(req, env, url);
        let who = 'public'; try { who = await role(req, env); } catch { /* stay public */ }
        return who === 'public' ? forPublic(res) : res;
      } catch (e) { return err(500, 'internal error'); }
    }
    return env.ASSETS.fetch(req);
  },
};
