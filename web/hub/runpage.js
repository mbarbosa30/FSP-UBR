// The full-run page (kind pipeline): one daylight dashboard. Every section answers one question with a chart first
// and a sentence second. Data: the pipeline run, its linked detector / hearing / patrol runs, the runs posted beside it
// (spec sweep, strategy study, sim-against-field check), the previous full run (ghost curves, stage times) and telemetry.
// Charts are plain SVG drawn here; hover any mark for its numbers (the hub's [data-tip] tooltip).

const RP = { memo: {}, membersOnly: {} };
const rpEsc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const rpPct = (v, d = 0) => v == null ? '–' : (100 * v).toFixed(d) + '%';
const rpNum = (v, d = 0) => v == null ? '–' : (+v).toFixed(d);
const rpPts = (v, d = 1) => v == null ? '' : (v >= 0 ? '+' : '−') + Math.abs(100 * v).toFixed(d) + ' pts';
const rpDur = ms => { if (ms == null || !isFinite(ms)) return '–'; const m = Math.round(ms / 60e3); return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h ' + String(m % 60).padStart(2, '0'); };
const rpTime = t => t ? new Date(t).toISOString().slice(11, 16) : '–';
const rpDay = t => t ? new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }) : '';
const RPC = { cob: '#ff6a2b', cob2: '#9fd8b8', slate: '#949c97', slate2: '#5e6762', em: '#9fd8b8', amb: '#f2b04d', sig: '#ff8a7a', ink: '#eceee9', ink3: '#949c97', hair: 'rgba(236,238,233,.14)' };   // round 13: shared system — signal orange, mint, ink, amber, red
const RP_STAGES = { render: 'Render worlds', train: 'Train the eyes', eval: 'Exam', export: 'Edge export', audio: 'Train the ears', patrol: 'Train the patrol', field_fa: 'Field false alarms', posted: 'Posted' };

function rpTag(t) { const k = String(t).toUpperCase(); const c = { SIM: 'sim', FIELD: 'field', ASSUMED: 'ass', DGX: 'dgx' }[k] || 'sim';
  const why = { SIM: 'Simulated: synthetic worlds, never real footage', FIELD: 'Measured on a real robot', ASSUMED: 'Rests on assumed values', DGX: 'Measured on the training machine, not the robot' }[k] || '';
  return `<span class="rp-tag ${c}" data-tip="${rpEsc(why)}">${rpEsc(k === 'ASSUMED' ? 'assumed' : k === 'FIELD' ? 'field' : k === 'DGX' ? 'DGX' : 'sim')}</span>`; }

// One source of truth for "the last run's detector" (round 14). The home races
// and the story race used to mean two different runs by "last run": the story
// took the most recent earlier full run whose detector had finished, while the
// home races took the most recent earlier detector run regardless of status —
// 0.729 (v6's detector) against 0.91 (the v7-retry detector) at the same epoch.
// The rule, defined once here: the most recent detector run that started before
// this run's detector (or before this run, when it has no detector yet), by start
// time. Detector runs are kind 'train' named det-*. Every "last run" detector
// number comes from this helper, and is labelled with the run it came from, so
// two pages can never mean two different runs by "last run".
async function prevDetectorRun(r, det) {
  const all = await api('/runs').then(x => x.runs || []).catch(() => []);
  const before = Date.parse(det?.started || r.started);
  const cands = all.filter(x => x.kind === 'train' && /^det-/.test(x.name || '') && Date.parse(x.started) < before).sort((a, b) => Date.parse(b.started) - Date.parse(a.started));
  const id = cands[0]?.id;
  return id ? api('/runs/' + id).then(x => x.run).catch(() => null) : null;
}
function prevDetectorLabel(run) {   // "det-B 768 (full run, from ckpt) · 8 Dec", or '' when there is none
  return run ? `${run.name || run.id} · ${rpDay(run.started)}` : '';
}

// ---------------------------------------------------------------- data
async function rpData(r) {
  const S = r.summary || {}, links = S.links || {};
  const get = id => id ? api('/runs/' + id).then(x => x.run).catch(() => null) : Promise.resolve(null);
  const [det, aud, pat, navRun, side, tel] = await Promise.all([get(links.detector_run), get(links.audio_run), get(links.patrol_run), get(links.nav_run),
    api('/runs?pipeline=' + encodeURIComponent(r.id)).then(x => { RP.membersOnly[r.id] = x.members_only || 0; return x.runs || []; }).catch(() => []),
    api('/runs/' + encodeURIComponent(r.id) + '/telemetry').then(x => x.samples || []).catch(() => [])]);
  const full = async x => x && !x.summary ? await get(x.id) : x;
  const specs = await full(side.find(y => y.summary?.kind === 'specs' && y.summary?.specs) || null);
  const field = await full(side.find(y => y.summary?.kind === 'field_check' && y.summary?.field_check) || null);
  const study = await full(side.find(y => y.summary?.zoo) || null);
  const live = await api('/runs/' + encodeURIComponent(r.id) + '/live').catch(() => null);   // uncached on the Worker; the hub's 20 s refresh re-fetches it
  if (!RP.memo[r.id]) RP.memo[r.id] = (async () => {   // the previous full run: ghost curves and typical stage times (fetched once per page)
    const all = await api('/runs').then(x => x.runs || []).catch(() => []);
    const prev = all.filter(x => x.kind === 'pipeline' && x.id !== r.id && Date.parse(x.started) < Date.parse(r.started)).sort((a, b) => Date.parse(b.started) - Date.parse(a.started));
    const p = prev.find(x => x.summary?.links?.detector_run) || null;
    if (!p) return { prev: null, pd: await prevDetectorRun(r, det) };
    const L = p.summary.links;
    const [pd, pa, pp] = await Promise.all([prevDetectorRun(r, det), get(L.audio_run), get(L.patrol_run)]);
    return { prev: p, pd, pa, pp };
  })();
  const ref = await RP.memo[r.id].catch(() => ({ prev: null }));
  return { r, S, det, aud, pat, navRun, specs, field, study, tel, live, ...ref };
}
const rpSer = (run, ...keys) => { const s = run?.series || {}; for (const k of keys) if ((s[k] || []).length) return s[k]; return []; };
// The patrol record can be members-only. Its numeric training trace is then copied onto the public pipeline.
function rpPatrolTrace(D) {
  if (D.pat?.series && (D.pat.series['val/learned'] || D.pat.series.detect_rate)) return D.pat;
  const series = D.r?.series || {};
  if (series['val/learned'] || series.detect_rate) {
    const running = (D.r.live_status || D.r.status) === 'running' && D.r.live_stage === 'patrol';
    return { series, status: running ? 'running' : D.r.status };
  }
  return D.pat || null;
}
const rpRow = (S, layer, re) => ((S.scorecard?.layers || []).find(l => l.layer === layer)?.rows || []).find(x => re.test(x.name)) || null;

// ---------------------------------------------------------------- chart primitives
// labels beside points without overlaps: try right, left, above, below; drop the label (the tooltip stays) if none fits
function rpPlace(items, W, H, m, dots = []) {
  const boxes = dots.map(d => [d.x - 7, d.y - 7, d.x + 7, d.y + 7]), out = [];
  for (const it of items) { const w = it.t.length * 6.6 + 4, h = 13;
    const cand = [[it.x + 9, it.y + 4, 'start'], [it.x - 9, it.y + 4, 'end'], [it.x, it.y - 10, 'middle'], [it.x, it.y + 17, 'middle']];
    for (const [x, y, a] of cand) { const x0 = a === 'start' ? x : a === 'end' ? x - w : x - w / 2, b = [x0, y - 10, x0 + w, y - 10 + h];
      if (b[0] < m.l - 30 || b[2] > W - 2 || b[1] < 0 || b[3] > H - m.b + 4) continue;
      if (boxes.some(o => b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1])) continue;
      boxes.push(b); out.push(`<text x="${x}" y="${y}" text-anchor="${a}" class="rp-lab"${it.c ? ` style="fill:${it.c}"` : ''}>${rpEsc(it.t)}</text>`); break; } }
  return out.join('');
}
function rpScale(d0, d1, r0, r1) { const k = (r1 - r0) / ((d1 - d0) || 1); return v => r0 + (v - d0) * k; }
function rpTicks(a, b, n = 4) { const st = Math.pow(10, Math.floor(Math.log10((b - a) / n || 1))); const m = [1, 2, 2.5, 5, 10].find(x => (b - a) / (st * x) <= n) || 10; const s = st * m; const out = []; for (let v = Math.ceil(a / s) * s; v <= b + 1e-9; v += s) out.push(+v.toFixed(10)); return out; }

// a line chart: series [{name, pts:[[x,y]], color, dash, w, end:true}], marks [{x, label}], band {y0,y1}
function rpLines(series, o = {}) {
  const W = o.w || 520, H = o.h || 200, m = { l: 40, r: o.r ?? 64, t: 14, b: 26 };
  const xs = series.flatMap(s => s.pts.map(p => p[0])), ys = series.flatMap(s => s.pts.map(p => p[1])).concat(o.yref || []);
  if (!xs.length) return `<div class="rp-wait">${rpEsc(o.empty || 'Waiting for the first points')}</div>`;
  let y0 = o.ymin ?? Math.min(...ys), y1 = o.ymax ?? Math.max(...ys); if (y1 - y0 < 1e-9) { y0 -= 0.05; y1 += 0.05; } const pad = (y1 - y0) * 0.08; if (o.ymin == null) y0 -= pad; if (o.ymax == null) y1 += pad;
  const x0 = o.xmin ?? Math.min(...xs), x1 = Math.max(o.xmax ?? -Infinity, ...xs);
  const X = rpScale(x0, x1 || 1, m.l, W - m.r), Y = rpScale(y0, y1, H - m.b, m.t), yf = o.yfmt || (v => v.toFixed(2));
  let g = '';
  for (const t of rpTicks(y0, y1, 4)) g += `<line x1="${m.l}" x2="${W - m.r}" y1="${Y(t)}" y2="${Y(t)}" class="rp-grid"/><text x="${m.l - 8}" y="${Y(t) + 4}" text-anchor="end" class="rp-ax">${rpEsc(yf(t))}</text>`;
  for (const t of o.xticks || rpTicks(x0, x1, 5)) g += `<text x="${X(t)}" y="${H - 8}" text-anchor="middle" class="rp-ax">${rpEsc((o.xfmt || (v => v))(t))}</text>`;
  for (const mk of o.marks || []) g += `<line x1="${X(mk.x)}" x2="${X(mk.x)}" y1="${m.t}" y2="${H - m.b}" class="rp-mark"/><text x="${X(mk.x) + 4}" y="${m.t + 10}" class="rp-ax">${rpEsc(mk.label)}</text>`;
  const ends = [];
  for (const s of series) {
    if (!s.pts.length) continue;
    const d = s.pts.map((p, i) => (i ? 'L' : 'M') + X(p[0]).toFixed(1) + ',' + Y(p[1]).toFixed(1)).join('');
    g += `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="${s.w || 2}" ${s.dash ? `stroke-dasharray="${s.dash}"` : ''} stroke-linejoin="round" stroke-linecap="round"/>`;
    if (s.dots) for (const p of s.pts) g += `<circle cx="${X(p[0])}" cy="${Y(p[1])}" r="3" fill="#eceee9" stroke="${s.color}" stroke-width="1.6" data-tip="${rpEsc(s.name)} · ${rpEsc((o.xname || 'step') + ' ' + p[0])}: ${rpEsc(yf(p[1]))}"/>`;
    const L = s.pts.at(-1); g += `<circle cx="${X(L[0])}" cy="${Y(L[1])}" r="3.2" fill="${s.color}" data-tip="${rpEsc(s.name)}: ${rpEsc(yf(L[1]))}"/>`;
    if (s.end !== false) ends.push({ y: Y(L[1]), x: X(L[0]), s, v: L[1] });
  }
  ends.sort((a, b) => a.y - b.y); for (let i = 1; i < ends.length; i++) if (ends[i].y - ends[i - 1].y < 13) ends[i].y = ends[i - 1].y + 13;   // end labels never overlap
  for (const e of ends) g += `<text x="${W - m.r + 8}" y="${e.y + 4}" class="rp-lab" style="fill:${e.s.lab || e.s.color}">${rpEsc(e.s.name)}</text>`;
  return `<svg viewBox="0 0 ${W} ${H}" class="rp-svg" role="img" aria-label="${rpEsc(o.aria || 'chart')}">${g}</svg>`;
}

// sparkline with an optional ghost (the previous run)
function rpSpark(pts, ghost, color = RPC.cob) {
  const W = 220, H = 44, all = pts.concat(ghost || []); if (!pts.length) return `<svg viewBox="0 0 ${W} ${H}" class="rp-spark"></svg>`;
  const xs = all.map(p => p[0]), ys = all.map(p => p[1]); const X = rpScale(Math.min(...xs), Math.max(...xs) || 1, 2, W - 6), lo = Math.min(...ys), hi = Math.max(...ys), Y = rpScale(lo - (hi - lo) * .1 - 1e-9, hi + (hi - lo) * .1 + 1e-9, H - 3, 3);
  const path = P => P.map((p, i) => (i ? 'L' : 'M') + X(p[0]).toFixed(1) + ',' + Y(p[1]).toFixed(1)).join('');
  const L = pts.at(-1);
  return `<svg viewBox="0 0 ${W} ${H}" class="rp-spark" aria-hidden="true">${ghost?.length ? `<path d="${path(ghost)}" fill="none" stroke="${RPC.slate2}" stroke-width="1.6"/>` : ''}<path d="${path(pts)}" fill="none" stroke="${color}" stroke-width="2"/><circle cx="${X(L[0])}" cy="${Y(L[1])}" r="3" fill="${color}"/></svg>`;
}

// ---------------------------------------------------------------- sections
function rpSpan(r) {   // the run's real start and end: the earliest stage start (the hub card can be registered later) to the last stage end
  const st = Object.values(r.summary?.stages || {}), a = st.map(x => Date.parse(x.started)).filter(isFinite), b = st.map(x => Date.parse(x.ended)).filter(isFinite);
  const t0 = Math.min(Date.parse(r.started), ...a), t1 = r.status === 'running' ? Date.now() : Math.max(...b, r.ended ? Date.parse(r.ended) : 0, t0);
  return [t0, t1];
}
function rpHeader(D) {
  const { r, S } = D, live = r.live_status || (r.status === 'running' ? 'running' : r.status === 'done' ? 'finished' : r.status);
  const [t0, t1] = rpSpan(r);
  const st = S.stages || {}, order = r.config?.stages || Object.keys(RP_STAGES);
  const cur = order.find(k => st[k]?.status === 'running'), done = order.filter(k => ['done', 'skipped'].includes(st[k]?.status)).length;
  const stateTxt = live === 'running' ? 'Running' : live === 'stalled' ? `Stalled — no heartbeat for ${rpAge(r.heartbeat_age_s)}` : live === 'finished' ? 'Finished' : live === 'failed' ? 'Failed' : rpEsc(r.status);
  // Use the same execution status as the header badge, with any replacement
  // explained once instead of a second, conflicting status.
  const sup = typeof runSuperseded === 'function' ? runSuperseded(r) : '';
  return `<header class="rp-head">
    <div class="rp-id"><a href="#/runs" class="rp-back">Runs</a><h1>${rpEsc(r.name)}</h1>
      <div class="rp-meta"><span class="mono">${rpEsc(r.id)}</span><span class="rp-state ${live === 'running' ? 'live' : live === 'finished' ? 'done' : live === 'failed' ? 'failed' : live === 'stalled' ? 'stalled' : r.status}">${stateTxt}</span>${sup ? `<span>${sup}</span>` : ''}
      <span>Started ${rpDay(t0)} at ${rpTime(t0)} UTC</span><span class="mono">${rpDur(t1 - t0)}</span><span>${done} of ${order.length} stages${cur ? ` · now: ${rpEsc((RP_STAGES[cur] || cur).toLowerCase())}` : ''}</span>${D.eta ? `<span>done around ${rpTime(D.eta)} UTC</span>` : ''}${r.node ? `<span class="mono">${rpEsc(r.node)}</span>` : ''}${r.last_heartbeat_at ? `<span>Last heartbeat <time datetime="${rpEsc(r.last_heartbeat_at)}">${rpEsc(new Date(r.last_heartbeat_at).toLocaleString())}</time></span>` : ''}</div></div>
    <p class="rp-lede">Pipeline stages, linked results and the evidence recorded for this attempt.</p>
  </header>`;
}

// ---------------------------------------------------------------- live
// The living part of the page: what the runner last reported, how long ago, and whether it is
// still alive. The runner posts a heartbeat at least every 60 s while a run is going; the Worker
// marks a run stalled after 300 s without one (v6: patrol finished, the hub still said 'running').
// The hub already re-renders this page every 20 s while a run is live, so this section refreshes
// with it. Nothing here is invented: without a heartbeat the page says so, explicitly.
const rpAge = s => s == null ? '–' : s < 60 ? `${s} s` : s < 3600 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${Math.floor(s / 3600)} h ${Math.floor(s % 3600 / 60)} min`;
function rpLive(D) {
  const { r, pat, det, live } = D;
  const ls = r.live_status || (r.status === 'running' ? 'running' : r.status === 'done' ? 'finished' : r.status);
  // Live numbers come from whichever child is moving minute to minute — patrol's
  // during patrol, the detector's during train. The parent's own live_metrics
  // carry the forwarded child beat (gym/pipeline.py forward_heartbeat); the
  // child's own live_metrics are merged as well, so the section shows real
  // numbers even if a forward was dropped. The tiles follow the live stage:
  // detector numbers during train, patrol numbers otherwise — a patrol tile
  // during train would be a row of dashes, and a stale detector tile during
  // patrol would read as live.
  const lm = { ...(r.live_metrics || {}), ...((det && det.live_metrics) || {}), ...((pat && pat.live_metrics) || {}) };
  const childStage = pat?.live_stage;
  const curStage = r.live_stage === 'patrol' && childStage ? childStage : r.live_stage || live?.live_stage || null;
  const decision = r.summary?.patrol_decision || pat?.summary?.patrol_decision;
  const comparison = decision?.paired?.learned_minus_rule;
  const pp = value => value == null ? '–' : (Number(value) * 100).toFixed(2) + ' pp';
  const decisionCard = decision ? `<div class="rp-card"><h3>Patrol decision · SIM</h3>
    <p><b>${decision.ships === 'learned' ? 'Learned policy passed' : 'Keep the rule'}</b> · ${rpEsc(decision.ships_why || '')}</p>
    ${comparison ? `<p>Learned minus rule: ${pp(comparison.mean)} · 95% CI ${pp(comparison.ci95?.[0])} to ${pp(comparison.ci95?.[1])} · ${rpEsc(comparison.sites ?? '–')} development sites</p>` : ''}</div>` : '';
  const strategyStage = curStage?.startsWith('patrol-zoo');
  const evaluation = r.summary?.strategy_evaluation || pat?.summary?.strategy_evaluation;
  const evaluationLine = evaluation ? `<p>Optional strategy comparison: ${rpEsc(evaluation.status)}${evaluation.budget_s != null ? ` · limit ${rpEsc(evaluation.budget_s)} s` : ''}</p>` : '';
  const isTrain = curStage === 'train';
  // A finished/failed run that never reported anything live gets no section at all —
  // not an empty "Live" section full of dashes. A run that did report keeps its last report.
  if ((ls === 'finished' || ls === 'failed') && !decision && !live && r.last_heartbeat_at == null && Object.keys(lm).length === 0) return '';
  const isLive = ls === 'running' || ls === 'stalled';
  const series = (live?.live_series || []).filter(p => p.progress != null);
  const prog = live?.live_progress ?? r.live_progress;
  const bar = strategyStage
    ? `<span class="rp-val">${lm.zoo_total == null ? 'Episode progress unavailable' : `${rpEsc(lm.zoo_done ?? 0)} / ${rpEsc(lm.zoo_total)} episodes in this phase`}${lm.zoo_budget_s == null ? '' : ` · limit ${rpEsc(lm.zoo_budget_s)} s`}</span>`
    : prog != null ? `<div class="rp-prog" role="img" aria-label="progress ${Math.round(prog * 100)} percent"><i style="width:${Math.round(prog * 100)}%"></i></div><span class="rp-val">${Math.round(prog * 100)}%</span>` : '<span class="rp-val">no progress reported yet</span>';
  const m = (k, fmt) => lm[k] == null ? '–' : fmt(lm[k]);
  // Detector tiles while the eyes train (epoch is 0-based on the wire, so the
  // tile counts from 1); patrol tiles otherwise, as before.
  const ep = r.live_epoch ?? det?.live_epoch ?? null, eps = det?.config?.epochs ?? null;
  const detTiles = [
    ['Epoch', ep != null ? `${ep + 1}${eps ? ' of ' + eps : ''}` : '–', 'training epoch, this run'],
    ['Validation mAP50', m('val/map50', v => (+v).toFixed(3)), 'on held-out validation images — the final exam comes at the end'],
    ['Best so far', m('best_map50', v => (+v).toFixed(3)), 'best validation mAP50 in this run'],
    ['Training loss', m('train/loss', v => (+v).toFixed(2)), 'how wrong the model still is on its training images'],
  ];
  const patTiles = [
    ['Detecting', m('detect_rate', v => rpPct(v, 0)) + (lm.val_detect_rate != null ? ` <span class="rp-unit">(validation ${rpPct(lm.val_detect_rate, 0)})</span>` : ''), 'share of intruders found, latest patrol iteration'],
    ['Stale', m('stale_share', v => rpPct(v, 0)), 'share of the fence nobody has looked at recently'],
    ['False alerts', m('false_alerts_per_h', v => rpNum(v, 1)) + ' /h', 'unconfirmed alerts per hour'],
    ['Time to detect', m('ttd_median_s', v => rpNum(v, 0)) + ' s', 'median seconds from intrusion to detection'],
    ['Reward', m('reward', v => rpNum(v, 1)), 'patrol training reward, latest iteration'],
  ];
  const tiles = (isTrain ? detTiles : patTiles).map(([t, v, s]) => `<div class="rp-kpi"><b>${v}</b><span>${t} — ${s}</span></div>`).join('');
  const chart = series.length > 1 ? rpLines([{ name: 'progress', pts: series.map(p => [(p.t - series[0].t) / 60, p.progress]), color: RPC.cob, dots: false }],
      { w: 520, h: 120, r: 60, yfmt: v => Math.round(v * 100) + '%', xfmt: v => Math.round(v) + ' min', xname: 'minute', ymin: 0, ymax: 1, aria: 'run progress over time', empty: 'Waiting for the first heartbeat' })
    : `<div class="rp-wait">${ls === 'stalled' ? 'No heartbeat points yet — the runner has gone quiet' : ls === 'failed' || ls === 'finished' ? 'No heartbeat points were ever reported' : 'Waiting for the first heartbeat'}</div>`;
  const patrolCurve = !pat && (r.series?.detect_rate || []).length > 1 ? `<div style="margin-top:14px">${rpLines([{ name: 'training trace', pts: r.series.detect_rate, color: RPC.cob }], { w: 520, h: 180, r: 70, yfmt: v => Math.round(v * 100) + '%', xname: 'iteration', aria: 'patrol training detection by iteration' })}<p class="rp-foot">SIM training iterations. Not the held-out patrol score.</p></div>` : '';
  const tail = [...new Set([r.log_tail, det?.log_tail, pat?.log_tail].filter(Boolean))].join('\n');   // the parent's forwarded line and the child's own are the same line: show it once
  const childLink = isTrain && det ? `<p class="rp-foot"><a href="#/run/${rpEsc(det.id)}">Eyes detector training &rarr;</a> live curves, architecture, data and lineage for this stage.</p>`
    : curStage === 'patrol' && pat ? `<p class="rp-foot"><a href="#/run/${rpEsc(pat.id)}">Patrol training &rarr;</a> live curves and validation for this stage.</p>` : '';
  const stale = ls === 'stalled' ? `<div class="rp-stale" role="alert"><b>Stalled.</b> No heartbeat for ${rpAge(r.heartbeat_age_s)} — the runner may have died mid-stage, or the DGX lost its connection. The numbers below are the last thing it reported; do not read them as live. Check the DGX process and <span class="mono">full.log</span> before starting another run in the same folder.</div>`
    : ls === 'failed' ? `<div class="rp-stale rp-failed" role="alert"><b>Failed.</b> The run stopped in the ${rpEsc(r.live_stage || '—')} stage. The numbers below are the last thing it reported; do not read them as live. The failure is in the terminal log on the training machine.</div>` : '';
  // Age wording: a run that never sent a heartbeat must say so with its real start
  // time, not "judged by its start time" — that phrasing was wrong for a run started
  // hours earlier, and hid the fact that no heartbeat ever arrived.
  const age = r.heartbeat_age_s != null ? `heartbeat ${rpAge(r.heartbeat_age_s)} ago` : r.last_heartbeat_at != null ? 'heartbeat at ' + new Date(r.last_heartbeat_at).toLocaleTimeString('en-GB') : `no heartbeat was ever reported — the runner never reached the hub (started ${new Date(r.started).toLocaleString('en-GB')})`;
  // The section heading is the run's state, never "Live" for a dead run, and the
  // 20-second refresh is only promised while the run is actually running.
  const stateTitle = { running: 'Live', stalled: 'Stalled', failed: 'Failed', finished: 'Finished' }[ls] || 'Live';
  const stateSub = isLive ? 'What the runner last reported, and how long ago. A run is only "running" while its heartbeat is fresh.'
    : ls === 'failed' ? 'The run failed. What it last reported before it stopped — not live data.'
    : 'The run finished. Its final report — not live data.';
  const hasMetrics = ['detect_rate', 'stale_share', 'false_alerts_per_h', 'ttd_median_s', 'reward', 'val/map50', 'best_map50', 'train/loss'].some(k => lm[k] != null);
  return rpSection('live', stateTitle, stateSub,
    `${stale}${decisionCard}<div class="rp-card"><div class="rp-ch"><h3>${ls === 'running' ? 'Live now' : ls === 'stalled' ? 'Stalled' : ls === 'finished' ? 'Finished' : 'Failed'}</h3><span class="rp-tags"><span class="rp-tag ${ls === 'running' ? 'sim' : 'ass'}">${rpEsc(ls)}</span></span></div>
     <p class="rp-cs">${rpEsc(age)}${curStage ? ` · stage: ${rpEsc(curStage)}` : ''}${!strategyStage && r.live_iter != null ? ` · iteration ${r.live_iter}${r.live_iters_total ? ' of ' + r.live_iters_total : ''}` : ''}${(curStage === 'train' || curStage === 'audio') && r.live_epoch != null ? ` · epoch ${r.live_epoch}` : ''}${ls === 'running' ? ' · page refreshes every 20 s while live' : ''}</p>
     <div class="rp-livebar">${bar}</div>${evaluationLine}
     ${isLive || hasMetrics ? `<div class="rp-kpis" style="margin-top:14px">${tiles}</div>` : '<p class="rp-cs" style="margin-top:14px">No live metrics were ever reported — the run stopped before patrol reported anything.</p>'}
     ${strategyStage ? '' : `<div style="margin-top:14px">${chart}</div>`}
     ${patrolCurve}
     ${childLink}
     ${tail ? `<pre class="rp-log" aria-label="last reported log lines">${rpEsc(tail.slice(-2000))}</pre>` : (hasMetrics ? '<p class="rp-foot">Latest iteration above. The raw log stays on the training machine.</p>' : '<p class="rp-foot">No log lines reported yet.</p>')}
     <p class="rp-foot">Heartbeat: at least every 60 s while the run is alive, from the runner on the DGX. Stalled means no heartbeat for over 5 minutes. Only counts and log lines are posted here — no raw video, no telemetry, no private runs.</p></div>`);
}

// stage timeline: tonight's bars, the previous run's durations as hairlines underneath, "now" when live
function rpTimeline(D) {
  const { r, S, prev, pat } = D, st = S.stages || {}, order = (r.config?.stages || Object.keys(RP_STAGES)).filter(k => k in RP_STAGES || st[k]);
  const pst = prev?.summary?.stages || {}, now = Date.now(), t0 = rpSpan(r)[0];
  const rows = order.map(k => { const s = st[k] || {}, a = s.started ? Date.parse(s.started) : null, b = s.ended ? Date.parse(s.ended) : s.status === 'running' ? now : null;
    const ps = pst[k], pd = ps?.started && ps?.ended ? Date.parse(ps.ended) - Date.parse(ps.started) : null; return { k, s, a, b, pd }; });
  // while live: each running or waiting stage is expected to take what it took last time.
  // "Live" here means the heartbeat is fresh (live_status), not the stored status: a run
  // whose runner has gone quiet still says status 'running' in the registry, and projecting
  // an expected finish from that is how the hero said "23:00 expected finish" while the
  // section below said Stalled. A stalled run gets no ETA, no expected bars, no now-line.
  const runLive = (r.live_status || r.status) === 'running';
  let cursor = now; for (const x of rows) { if (runLive && x.s.status === 'running' && x.pd) { x.eb = Math.max(now, x.a + x.pd); cursor = x.eb; } else if (!x.a && runLive && x.pd) { x.ea = cursor; x.eb = cursor + x.pd; cursor = x.eb; } }
  const end = Math.max(now * (runLive ? 1 : 0), ...rows.map(x => Math.max(x.b || 0, x.eb || 0)), t0 + 3600e3);
  D.eta = runLive && !pat?.live_stage?.startsWith('patrol-zoo') && cursor > now ? cursor : null;
  const W = 1236, rowH = 30, m = { l: 150, r: 120, t: 24 }, H = m.t + rows.length * rowH + 10, X = rpScale(t0, end, m.l, W - m.r);
  let g = '';
  const hrs = (end - t0) / 3600e3, step = hrs > 12 ? 2 : 1;
  for (let h = 0; h <= hrs + 1e-9; h += step) { const x = X(t0 + h * 3600e3); g += `<line x1="${x}" x2="${x}" y1="${m.t - 6}" y2="${H - 6}" class="rp-grid"/><text x="${x}" y="${m.t - 10}" text-anchor="middle" class="rp-ax">${h} h</text>`; }
  rows.forEach((x, i) => { const y = m.t + i * rowH, cy = y + rowH / 2;
    g += `<text x="${m.l - 12}" y="${cy + 4}" text-anchor="end" class="rp-row">${rpEsc(RP_STAGES[x.k] || x.k)}</text>`;
    if (x.eb && x.s.status === 'running') g += `<rect x="${X(now)}" y="${cy - 7}" width="${Math.max(0, X(x.eb) - X(now))}" height="14" rx="3" class="rp-bar exp" data-tip="expected from the last run: about ${rpDur(x.eb - now)} left"/>`;
    if (x.ea) g += `<rect x="${X(x.ea)}" y="${cy - 7}" width="${Math.max(2, X(x.eb) - X(x.ea))}" height="14" rx="3" class="rp-bar exp" data-tip="${rpEsc(RP_STAGES[x.k] || x.k)}: about ${rpDur(x.pd)}, as last run"/>`;
    if (x.a != null) { const xa = X(x.a), xb = Math.max(xa + 3, X(x.b ?? x.a)); const running = x.s.status === 'running';
      g += `<rect x="${xa}" y="${cy - 7}" width="${xb - xa}" height="14" rx="3" class="rp-bar ${running ? 'run' : x.s.status}" data-tip="${rpEsc(RP_STAGES[x.k] || x.k)}: ${running ? 'running for ' : ''}${rpDur((x.b ?? x.a) - x.a)}${x.pd ? ` · last run ${rpDur(x.pd)}` : ''}"/>`;
      if (x.pd && x.s.status !== 'running') { const xp = X(x.a + x.pd); g += `<line x1="${xa}" x2="${xp}" y1="${cy + 10}" y2="${cy + 10}" stroke="${RPC.slate2}" stroke-width="2"/><line x1="${xp}" x2="${xp}" y1="${cy + 6}" y2="${cy + 14}" stroke="${RPC.slate}" stroke-width="1.5"/>`; }
      const d = (x.b ?? x.a) - x.a, faster = x.pd && x.s.status === 'done' ? d - x.pd : null;
      g += `<text x="${xb + 8}" y="${cy + 4}" class="rp-val">${rpDur(d)}${faster != null && Math.abs(faster) > 60e3 ? `<tspan class="${faster < 0 ? 'good' : 'bad'}"> ${faster < 0 ? '−' : '+'}${rpDur(Math.abs(faster))}</tspan>` : ''}</text>`;
    } else if (!x.ea) g += `<line x1="${m.l}" x2="${W - m.r}" y1="${cy}" y2="${cy}" class="rp-wait-line"/>`;
  });
  if (runLive) g += `<line x1="${X(now)}" x2="${X(now)}" y1="${m.t - 4}" y2="${H - 6}" class="rp-now"/>`;
  const early = pat?.summary?.stopped_early;
  const note = early ? `Patrol training stopped at iteration ${early.at_iter + 1}: no gain of ${(early.min_gain * 100).toFixed(1)} points for ${early.patience_validations} checks in a row, so ${early.saved_iters} iterations went to the stages after it.`
    : 'Patrol training stops by itself once validation stops improving; the time saved goes to the stages after it.';
  return rpSection('time', 'Where the night goes', 'Each stage against the same stage in the previous run (grey line underneath).',
    `<div class="rp-card"><svg viewBox="0 0 ${W} ${H}" class="rp-svg" role="img" aria-label="stage timeline">${g}</svg><p class="rp-foot">${rpEsc(note)}</p></div>`);
}

function rpInstruments(D) {
  const { S, det, aud, pat, pd, pa, pp, field } = D;
  const v50 = rpSer(det, 'val/map50', 'val/ema_mAP_50'), pv50 = rpSer(pd, 'val/map50', 'val/ema_mAP_50');
  const per = rpRow(S, 'perception', /^mAP50 \(all/), testV = per?.value ?? det?.summary?.test_map50, pb = det?.config?.previous_best;
  const before = per?.before ?? (pb?.test_map50 != null && pb.test_set_sha256 && pb.test_set_sha256 === det?.summary?.test_set_sha256 ? pb.test_map50 : null);   // only on the same test frames
  const f1 = rpSer(aud, 'val/macro_f1'), pf1 = rpSer(pa, 'val/macro_f1'), AU = aud?.summary?.audio || {};
  const trace = rpPatrolTrace(D);
  const vl = rpSer(trace, 'val/learned'), vr = rpSer(trace, 'val/rule'), train = rpSer(trace, 'detect_rate'), pvl = rpSer(pp, 'val/learned');
  const prow = rpRow(S, 'patrol', /^intruders detected/);
  const FC = field?.summary?.field_check, fr = k => (FC?.rows || []).find(x => x.key === k);
  const tile = (name, big, unit, delta, deltaGood, sub, spark, tags) => `<div class="rp-inst">
      <div class="rp-inst-h"><span>${name}</span><span class="rp-tags">${tags}</span></div>
      <div class="rp-big">${big}<small>${unit}</small></div>
      ${delta ? `<div class="rp-delta ${deltaGood ? 'good' : 'bad'}">${rpEsc(delta)}</div>` : '<div class="rp-delta"> </div>'}
      ${spark}<p>${rpEsc(sub)}</p></div>`;
  const see = testV != null ? tile('Sees', rpNum(testV, 3), '', before != null ? `${(testV - before >= 0 ? '+' : '−') + Math.abs(testV - before).toFixed(3)} on the same test frames` : '', testV >= (before ?? 0), 'Detector score (mAP50) on frames it never trained on', rpSpark(v50, pv50), rpTag('SIM'))
    : v50.length ? tile('Sees', rpNum(v50.at(-1)[1], 3), '', 'still training', true, 'Trainer\'s validation score; the exam comes at the end', rpSpark(v50, pv50), rpTag('SIM')) : tile('Sees', '–', '', '', true, 'Starts once the worlds are rendered', '', rpTag('SIM'));
  const hearV = AU.pooled?.macro_f1 ?? f1.at(-1)?.[1], hb = pa?.summary?.audio?.pooled?.macro_f1;
  const hear = hearV != null ? tile('Hears', rpNum(hearV, 2), '', hb != null ? `${hearV - hb >= 0 ? '+' : '−'}${Math.abs(hearV - hb).toFixed(2)} on the last run` : '', hearV >= (hb ?? 0), `Sound-event score (F1)${AU.doa?.median_deg != null ? `; direction off by ${AU.doa.median_deg.toFixed(0)}° (median)` : ''}`, rpSpark(f1, pf1), rpTag('SIM')) : tile('Hears', '–', '', '', true, 'Trains after the detector', '', rpTag('SIM'));
  const held = vl.length > 0;
  const L = prow?.value ?? (held ? vl.at(-1)?.[1] : train.at(-1)?.[1]), R = prow?.before ?? vr.at(-1)?.[1];
  const patrolSub = !held ? 'Latest training iteration. Not a held-out score.' : !prow && trace?.status === 'running' ? `Still training (${vl.length} checks so far): intruders found on sites it never trained on` : 'Intruders found on sites it never trained on';
  const patrol = L != null ? tile('Patrols', rpNum(100 * L, 0), '%', R != null ? `${rpPts(L - R, 1)} vs the simple rule${!prow && trace?.status === 'running' ? ', so far' : ''}` : '', L >= (R ?? 0), patrolSub, rpSpark(held ? vl : train, pvl), rpTag('SIM') + rpTag('ASSUMED')) : tile('Patrols', '–', '', '', true, 'Trains last', '', rpTag('SIM') + rpTag('ASSUMED'));
  const A = fr('assumed'), F = fr('fielded');
  const gap = A && F ? tile('Reality gap', rpNum(100 * F.found, 0), '%', `${rpPts(F.found - A.found, 0)} once the sim behaves like the real robot`, false, `Found by the robot as fielded today, against ${rpPct(A.found, 0)} under the old assumptions`,
      `<div class="rp-gapbar" aria-hidden="true"><i style="width:${100 * A.found / Math.max(A.found, .01)}%"></i><b style="width:${100 * F.found / Math.max(A.found, .01)}%"></b></div>`, rpTag('SIM') + rpTag('FIELD'))
    : tile('Reality gap', '–', '', '', true, RP.membersOnly[D.r.id] ? 'Measured against a real robot\'s logs: shown to members only' : D.r.status === 'running' ? 'Appears once the run checks the simulator against a robot\'s logs' : 'This run had no robot calibration to check against', '', rpTag('FIELD'));
  return `<section class="rp-insts" data-k="insts">${see}${hear}${patrol}${gap}</section>`;
}

function rpLearning(D) {
  const { det, aud, pat, pd, pa, pp, r } = D;
  const v50 = rpSer(det, 'val/map50', 'val/ema_mAP_50'), pv = rpSer(pd, 'val/map50', 'val/ema_mAP_50'), test = det?.summary?.test_map50;
  const c1 = rpLines([{ name: 'previous run', pts: pv, color: RPC.slate2, lab: RPC.slate, w: 1.8 }, { name: 'tonight', pts: v50, color: RPC.cob }], { w: 374, r: 78, h: 210, yfmt: v => v.toFixed(2), xfmt: v => v + 1, xname: 'epoch', marks: [], aria: 'detector validation score per epoch', empty: 'The detector has not started' });
  const f1 = rpSer(aud, 'val/macro_f1'), pf = rpSer(pa, 'val/macro_f1');
  const c2 = rpLines([{ name: 'previous run', pts: pf, color: RPC.slate2, lab: RPC.slate, w: 1.8 }, { name: 'tonight', pts: f1, color: RPC.cob }], { w: 374, r: 78, h: 210, yfmt: v => v.toFixed(2), xname: 'epoch', aria: 'hearing score per epoch', empty: 'Hearing trains after the detector' });
  const trace = rpPatrolTrace(D);
  const vl = rpSer(trace, 'val/learned'), vr = rpSer(trace, 'val/rule'), train = rpSer(trace, 'detect_rate');
  const early = pat?.summary?.stopped_early;
  const learnedPts = vl.length ? vl : train, learnedName = vl.length ? 'learned' : 'training trace';
  const c3 = rpLines([{ name: 'simple rule', pts: vr, color: RPC.slate, dash: '5 4', w: 1.6 }, { name: learnedName, pts: learnedPts, color: RPC.cob, dots: true }], { w: 374, r: 78, h: 210, yfmt: v => (100 * v).toFixed(0) + '%', xname: 'iteration', marks: early ? [{ x: early.last_gain_iter, label: 'last clear gain' }] : [], aria: 'patrol: learned policy against the rule', empty: r.live_stage === 'patrol' ? 'Patrol is training. The first posted point has not arrived.' : 'Patrol training starts last' });
  const patrolCaption = vl.length ? 'Share of intruders found on development sites, learned policy against the simple rule' : 'Share of intruders found on each training iteration. Not a sealed score.';
  const card = (t, s, c, tags) => `<div class="rp-card"><div class="rp-ch"><h3>${t}</h3><span class="rp-tags">${tags}</span></div><p class="rp-cs">${s}</p>${c}</div>`;
  return rpSection('learn', 'How it learned', 'Tonight against the previous run, on data held out from training.',
    `<div class="rp-g3">${card('Seeing', 'Validation score per epoch' + (test != null ? `; final exam ${test.toFixed(3)}` : ''), c1, rpTag('SIM'))}${card('Hearing', 'Sound-event F1 per epoch', c2, rpTag('SIM'))}${card('Patrolling', patrolCaption, c3, rpTag('SIM') + rpTag('ASSUMED'))}</div>`);
}

// sim against the field: what changed between assumption and measurement, then what closes the gap
function rpField(D) {
  const FC = D.field?.summary?.field_check;
  if (!FC) return rpSection('field', 'Sim against the real robot', 'How far the simulator\'s assumptions are from a real robot\'s logs.',
    `<div class="rp-card rp-empty">${RP.membersOnly[D.r.id] ? 'This run was checked against a real robot\'s logs. The comparison uses calibration numbers that are shown to members only.' : D.r.status === 'running' ? 'The comparison with a real robot\'s logs runs beside the patrol training and appears here when it is done.' : 'This run had no robot calibration to check against.'}</div>`);
  const P = FC.params || [], W = 485, rowH = 38, m = { l: 214, r: 66, t: 22 }, H = m.t + P.length * rowH + 4;
  const lg = v => Math.log10(Math.max(1e-3, v)), span = Math.max(1, ...P.map(p => p.assumed > 0 && p.field > 0 ? Math.abs(lg(p.field / p.assumed)) : 0)) * 1.15;
  const X = rpScale(-span, span, m.l, W - m.r); let g = '';
  for (const t of [-1, 0, 1].filter(t => Math.abs(t) <= span)) g += `<line x1="${X(t)}" x2="${X(t)}" y1="${m.t - 6}" y2="${H}" class="${t ? 'rp-grid' : 'rp-zero'}"/><text x="${X(t)}" y="${m.t - 10}" text-anchor="middle" class="rp-ax">${t ? (t > 0 ? '10× more' : '10× less') : 'as assumed'}</text>`;
  P.forEach((p, i) => { const cy = m.t + i * rowH + rowH / 2, ok = p.assumed > 0 && p.field > 0, rr = ok ? p.field / p.assumed : null, nu = !p.assumed && p.field, x1 = ok ? X(lg(rr)) : nu ? X(span) : X(0), off = nu ? 10 : rr == null ? 0 : Math.max(rr, 1 / rr);
    const col = off >= 2 ? RPC.amb : off >= 1.25 ? '#f2b04d' : RPC.em;   // how far off the assumption was, not whether that is good
    g += `<text x="${m.l - 14}" y="${cy + 4}" text-anchor="end" class="rp-row">${rpEsc(p.name)}</text><line x1="${X(0)}" x2="${x1}" y1="${cy}" y2="${cy}" stroke="${col}" stroke-width="3" stroke-linecap="round" opacity=".35"/>`
      + (ok && p.range && p.range[0] > 0 ? `<line x1="${X(lg(p.range[0] / p.assumed))}" x2="${X(lg(p.range[1] / p.assumed))}" y1="${cy}" y2="${cy}" stroke="${col}" stroke-width="9" stroke-linecap="round" opacity=".18" data-tip="likely between ${rpEsc(p.range[0])} and ${rpEsc(p.range[1])} ${rpEsc(p.unit)}"/>` : '')
      + `<circle cx="${X(0)}" cy="${cy}" r="5" fill="#eceee9" stroke="${RPC.slate}" stroke-width="1.6" data-tip="assumed: ${nu ? 'not modelled' : rpEsc(p.assumed) + ' ' + rpEsc(p.unit)}"/><circle cx="${x1}" cy="${cy}" r="6" fill="${col}" data-tip="${rpEsc(p.source || 'measured')}: ${rpEsc(p.field)} ${rpEsc(p.unit)}${p.range ? ` (likely ${rpEsc(p.range[0])} to ${rpEsc(p.range[1])})` : ''}"/>`
      + `<text x="${W - m.r + 10}" y="${cy + 4}" class="rp-val">${rpEsc(p.field)} <tspan class="rp-unit">${rpEsc(p.unit)}</tspan></text>`; });
  const dumb = `<svg viewBox="0 0 ${W} ${H}" class="rp-svg" role="img" aria-label="assumed against measured, per parameter">${g}</svg>`;
  // variants: found share with its 95% range, the assumed sim as a reference line
  const rows = FC.rows || [], A = rows.find(x => x.key === 'assumed'), base = rows.find(x => x.key === 'fielded');
  const vs = rows.filter(x => x.key !== 'assumed'), W2 = 695, rh = 30, m2 = { l: 262, r: 96, t: 22 }, H2 = m2.t + vs.length * rh + 6;
  const top = Math.max(A?.found || 0, ...vs.map(x => (base?.found ?? 0) + ((x.vs_fielded?.ci95 || [])[1] ?? 0)), ...vs.map(x => x.found)) * 1.08;
  const X2 = rpScale(0, top, m2.l, W2 - m2.r); let h = '';
  for (const t of rpTicks(0, top, 4)) h += `<line x1="${X2(t)}" x2="${X2(t)}" y1="${m2.t - 6}" y2="${H2}" class="rp-grid"/><text x="${X2(t)}" y="${m2.t - 10}" text-anchor="middle" class="rp-ax">${(100 * t).toFixed(0)}%</text>`;
  if (A) h += `<line x1="${X2(A.found)}" x2="${X2(A.found)}" y1="${m2.t - 6}" y2="${H2}" stroke="${RPC.amb}" stroke-dasharray="4 4" stroke-width="1.5"/><text x="${X2(A.found) - 6}" y="${H2 - 4}" text-anchor="end" class="rp-ax" style="fill:${RPC.amb}">old assumption ${rpPct(A.found, 0)}</text>`;
  vs.forEach((x, i) => { const cy = m2.t + i * rh + rh / 2, isBase = x.key === 'fielded', ci = x.vs_fielded?.ci95, lo = ci && base ? base.found + ci[0] : null, hi = ci && base ? base.found + ci[1] : null;
    const clear = ci && ci[0] > 0;
    h += `<text x="${m2.l - 12}" y="${cy + 4}" text-anchor="end" class="rp-row${isBase ? ' strong' : ''}">${rpEsc(x.label.replace(/^\+ /, ''))}</text>`
      + `<rect x="${m2.l}" y="${cy - 8}" width="${Math.max(2, X2(x.found) - m2.l)}" height="16" rx="3" fill="${isBase ? RPC.ink : clear ? RPC.cob : RPC.cob2}" data-tip="${rpEsc(x.label)}: ${rpPct(x.found, 1)} found${x.vs_fielded ? ` · ${rpPts(x.vs_fielded.mean)} vs as fielded (95%: ${rpPts(ci?.[0])} to ${rpPts(ci?.[1])})` : ''} · camera reach ${x.camera_reach_m} m"/>`
      + (lo != null ? `<line x1="${X2(Math.max(0, lo))}" x2="${X2(hi)}" y1="${cy}" y2="${cy}" stroke="${RPC.ink}" stroke-width="1.2" opacity=".55"/>` : '')
      + `<text x="${W2 - m2.r + 10}" y="${cy + 4}" class="rp-val">${rpPct(x.found, 1)}<tspan class="rp-unit"> · ${rpNum(x.camera_reach_m, 0)} m</tspan></text>`; });
  const bars = `<svg viewBox="0 0 ${W2} ${H2}" class="rp-svg" role="img" aria-label="intruders found by each upgrade">${h}</svg>`;
  const best = vs.filter(x => x.key !== 'fielded').sort((a, b) => b.found - a.found)[0];
  return rpSection('field', 'Sim against the real robot', 'The simulator rerun with numbers measured from a robot\'s own logs, then with possible upgrades. Same sites, same intruders.',
    `<div class="rp-g2 wide-right"><div class="rp-card"><div class="rp-ch"><h3>What the logs changed</h3><span class="rp-tags">${rpTag('FIELD')}</span></div><p class="rp-cs">Each parameter: the old assumption (hollow), the field value (filled) and how sure we are (the pale band). Every shift draws the uncertain ones from their band.</p>${dumb}</div>
     <div class="rp-card"><div class="rp-ch"><h3>What closes the gap</h3><span class="rp-tags">${rpTag('SIM')}${rpTag('FIELD')}</span></div><p class="rp-cs">Intruders found, 3 rovers. Dark bar: the robot as fielded. Blue: upgrades that clearly help; pale: no clear difference. Right: how far the camera reaches.</p>${bars}
     ${best && base ? `<p class="rp-foot">Biggest step: <b>${rpEsc(best.label.replace(/^\+ /, ''))}</b>, ${rpPct(best.found, 1)} against ${rpPct(base.found, 1)} as fielded. Upgrades are modelled on the measured camera, not yet measured themselves.</p>` : ''}</div></div>`);
}

function rpSpecs(D) {
  const X = D.specs?.summary?.specs;
  if (!X) return rpSection('hw', 'What-if hardware', 'Each change to the rover tried on its own, then in combinations.', `<div class="rp-card rp-empty">The spec sweep runs beside the training and posts here when it ends.</div>`);
  const pts = X.points || [], front = new Set(X.pareto || []), b = X.base || {};
  const W = 590, H = 300, m = { l: 48, r: 20, t: 16, b: 34 };
  const cs = pts.map(p => p.cost_units), ds = pts.map(p => p.detect_rate).filter(v => v != null);
  const Xs = rpScale(Math.min(...cs) * 0.9, Math.max(...cs) * 1.05, m.l, W - m.r), Ys = rpScale(Math.min(...ds) * 0.85, Math.max(...ds) * 1.08, H - m.b, m.t);
  let g = '';
  for (const t of rpTicks(Math.min(...ds) * 0.85, Math.max(...ds) * 1.08, 4)) g += `<line x1="${m.l}" x2="${W - m.r}" y1="${Ys(t)}" y2="${Ys(t)}" class="rp-grid"/><text x="${m.l - 8}" y="${Ys(t) + 4}" text-anchor="end" class="rp-ax">${(100 * t).toFixed(0)}%</text>`;
  for (const t of rpTicks(Math.min(...cs) * 0.9, Math.max(...cs) * 1.05, 5)) g += `<text x="${Xs(t)}" y="${H - 12}" text-anchor="middle" class="rp-ax">${t}</text>`;
  g += `<text x="${W - m.r}" y="${H - 1}" text-anchor="end" class="rp-ax">cost units (one rover = 100)</text>`;
  const fr = pts.filter(p => front.has(p.name) && p.detect_rate != null).sort((a, b) => a.cost_units - b.cost_units);
  if (fr.length > 1) g += `<path d="${fr.map((p, i) => (i ? 'L' : 'M') + Xs(p.cost_units) + ',' + Ys(p.detect_rate)).join('')}" fill="none" stroke="${RPC.em}" stroke-width="1.5" stroke-dasharray="3 3"/>`;
  const labs = [];
  for (const p of pts) { if (p.detect_rate == null) continue; const st = p.spec === 'stack', base = p.name === 'base', on = front.has(p.name);
    g += `<circle cx="${Xs(p.cost_units)}" cy="${Ys(p.detect_rate)}" r="${st || base ? 6.5 : 4.5}" fill="${base ? RPC.ink : st ? RPC.cob : on ? RPC.em : '#eceee9'}" stroke="${base ? RPC.ink : st ? RPC.cob : on ? RPC.em : RPC.slate}" stroke-width="1.5" data-tip="${rpEsc(p.label)}: ${rpPct(p.detect_rate, 0)} found · ${p.cost_units} cost units${p.wh_per_detection ? ` · ${Math.round(p.wh_per_detection)} Wh per detection` : ''}"/>`;
    if (st || base) labs.push({ x: Xs(p.cost_units), y: Ys(p.detect_rate), t: base ? 'as now' : p.label.split(':')[0].toLowerCase(), c: base ? RPC.ink : RPC.cob }); }
  g += rpPlace(labs, W, H, m, pts.filter(p => p.detect_rate != null).map(p => ({ x: Xs(p.cost_units), y: Ys(p.detect_rate) })));
  const scat = `<svg viewBox="0 0 ${W} ${H}" class="rp-svg" role="img" aria-label="cost against intruders found">${g}</svg>`;
  // sensitivity: for each spec, the worst and best option's change, with its cost change
  const sens = (X.sensitivity || []).filter(s => s.spec !== 'platform').slice(0, 12), W2 = 590, rh = 34, m2 = { l: 120, r: 16, t: 20 }, H2 = m2.t + sens.length * rh;
  const mx = Math.max(0.05, ...sens.flatMap(s => [Math.abs(s.low.d), Math.abs(s.high.d)])) * 1.1, X2 = rpScale(-mx, mx, m2.l, W2 - m2.r);
  let t = `<line x1="${X2(0)}" x2="${X2(0)}" y1="${m2.t - 8}" y2="${H2}" class="rp-zero"/><text x="${X2(-mx)}" y="${m2.t - 8}" class="rp-ax">finds fewer</text><text x="${X2(mx)}" y="${m2.t - 8}" text-anchor="end" class="rp-ax">finds more</text>`;
  sens.forEach((s, i) => { const cy = m2.t + i * rh + rh / 2; t += `<text x="${m2.l - 10}" y="${cy + 4}" text-anchor="end" class="rp-row">${rpEsc(s.title)}</text>`;
    for (const [o, col] of [[s.low, RPC.sig], [s.high, RPC.em]]) { if (o.d == null) continue; const a = X2(Math.min(0, o.d)), b2 = X2(Math.max(0, o.d));
      t += `<rect x="${a}" y="${cy - 8}" width="${Math.max(1.5, b2 - a)}" height="16" rx="2.5" fill="${o.d >= 0 ? RPC.em : RPC.sig}" opacity="${o.ci95 && (o.ci95[0] > 0 || o.ci95[1] < 0) ? 0.9 : 0.35}" data-tip="${rpEsc(o.label)}: ${rpPts(o.d)} (95%: ${rpPts(o.ci95?.[0])} to ${rpPts(o.ci95?.[1])}) · cost ${o.d_cost >= 0 ? '+' : ''}${o.d_cost}"/>`; } });
  const torn = `<svg viewBox="0 0 ${W2} ${H2}" class="rp-svg" role="img" aria-label="which spec matters most">${t}</svg>`;
  const kpi = (v, l) => `<div class="rp-kpi"><b>${v}</b><span>${l}</span></div>`;
  return rpSection('hw', 'What-if hardware', 'Every option tried on the same sites and intruders as the rover as it is now. Cost in relative units.',
    `<div class="rp-kpis">${kpi(rpPct(b.detect_rate, 0), 'found, rover as now')}${kpi(b.wh_per_detection != null ? Math.round(b.wh_per_detection) + ' Wh' : '–', 'energy per detection')}${kpi(rpNum(b.hours_per_charge, 1) + ' h', 'per charge')}${kpi(rpNum(b.false_alerts_per_h, 1), 'false alerts per hour, fleet')}</div>
     <div class="rp-g2"><div class="rp-card"><div class="rp-ch"><h3>Cost against detection</h3><span class="rp-tags">${rpTag('SIM')}${rpTag('ASSUMED')}</span></div><p class="rp-cs">Each dot is one change. Green: nothing cheaper finds more. Blue: combined stacks.</p>${scat}</div>
     <div class="rp-card"><div class="rp-ch"><h3>Which spec matters most</h3><span class="rp-tags">${rpTag('SIM')}</span></div><p class="rp-cs">Worst and best option per spec, in points of intruders found. Faded: within the noise.</p>${torn}</div></div>
     <a class="rp-more" href="#/run/${D.specs.id}">Every option and stack</a>`);
}

function rpEvidence(D) {
  const N = D.navRun?.summary?.navigation;
  const detector = D.S.data_card?.detector || D.det?.summary?.data_card;
  const dataset = detector?.dataset;
  const kit = D.pat?.config?.kit;
  const trials = D.pat?.summary?.data_card?.training_episode_counts;
  const fieldMix = D.pat?.config?.field_mix;
  const navigation = N ? `<div class="rp-card"><h3>Navigation · SIM</h3>
    <p>${rpEsc(N.missions_scored ?? '–')} missions on ${rpEsc(N.sites?.test ?? '–')} development sites.</p>
    <div class="rp-kpis">${Object.entries(N.planners || {}).map(([name, p]) =>
      `<div class="rp-kpi"><b>${rpPct(p.regret_mean, 1)}</b><span>${rpEsc(name)} · cost above the simulator’s optimum</span></div>`).join('')}</div>
    <a class="rp-more" href="#/run/${rpEsc(D.navRun.id)}">Navigation results</a></div>` : '';
  const detectorText = dataset ? `<p>Detector · ${detector.label === 'SIM' ? 'synthetic data' : rpEsc(detector.label || 'source unspecified')}.
    ${rpEsc(dataset.images?.train ?? '–')} training images and ${rpEsc(dataset.images?.test ?? '–')} test images.</p>` : '';
  const patrolText = kit?.length ? `<p>Patrol simulation · ${rpEsc(D.pat.config.rovers ?? '–')} rovers · ${rpEsc(kit.join(', '))}.
    ${fieldMix ? `Field-calibrated simulation target: ${rpPct(fieldMix)} of training episodes.` : ''}
    ${trials ? `Recorded episodes with field-sampled parameters: ${rpEsc(trials.ppo_parameter_sources?.field_sampled ?? 0)}.` : fieldMix ? 'Actual share unavailable in this run.' : ''}</p>` : '';
  if (!navigation && !detectorText && !patrolText) return '';
  return rpSection('evidence', 'Navigation and training data', 'Published comparisons and the data each model used.',
    navigation + (detectorText || patrolText ? `<div class="rp-card"><h3>Training sources</h3>${detectorText}${patrolText}</div>` : ''));
}

function rpStrategies(D) {
  const Z = D.study?.summary?.zoo || D.pat?.summary?.zoo;
  if (!Z) {
    const status = D.pat?.summary?.strategy_evaluation?.status;
    const running = D.pat?.live_stage?.startsWith('patrol-zoo') && D.pat?.status === 'running';
    const note = running ? 'The extended comparison is running. Its results are pending.'
      : status === 'skipped' ? 'The extended comparison was not requested.'
      : status === 'timed_out' ? 'The extended comparison reached its time limit.'
      : status === 'failed' ? 'The extended comparison failed.'
      : 'No extended comparison has been published for this run.';
    const scenarios = D.pat?.summary?.scenarios;
    const rows = Object.entries(scenarios?.learned || {}).map(([name, metric]) =>
      [scenarios.families?.[name]?.title || name, rpPct(metric.value, 1), rpPct(scenarios.ground_station?.[name]?.value, 1)]);
    const quick = Object.entries(D.pat?.series || {}).filter(([key, points]) => key.startsWith('suite/') && points.length);
    const results = rows.length ? `<h3>Held-out scenarios · SIM</h3><ul>${rows.map(([name, learned, rule]) =>
      `<li>${rpEsc(name)} · learned ${learned} · rule ${rule}</li>`).join('')}</ul>`
      : quick.length ? `<h3>Training checks by scenario · SIM</h3><p>Each percentage uses its own scenario metric.</p><ul>${quick.map(([name, points]) =>
        `<li>${rpEsc(name.slice(6).replaceAll('_', ' '))} · ${rpPct(points.at(-1)[1], 1)}</li>`).join('')}</ul>` : '';
    return rpSection('strat', 'Patrol strategies, ground and scale', note, results ? `<div class="rp-card">${results}</div>` : '');
  }
  const T = Z.titles || {}, names = Object.keys(Z.headline || {}), front = new Set(Z.pareto || []);
  // detection against exploitability
  const W = 450, H = 300, m = { l: 44, r: 16, t: 16, b: 36 };
  const P = names.map(n => ({ n, d: Z.headline[n].detect_rate, e: Z.attacker?.[n]?.exploitability, w: Z.headline[n].wh_per_detection, h: Z.attacker?.[n]?.route_entropy_bits })).filter(p => p.d != null && p.e != null);
  const e0 = Math.max(0, Math.min(...P.map(p => p.e)) - 0.08), e1 = Math.min(1.02, Math.max(...P.map(p => p.e)) + 0.05);
  const Xs = rpScale(e0, e1, m.l, W - m.r), Ys = rpScale(Math.min(...P.map(p => p.d)) * 0.8, Math.max(...P.map(p => p.d)) * 1.1, H - m.b, m.t);
  let g = '';
  for (const t of rpTicks(Math.min(...P.map(p => p.d)) * 0.8, Math.max(...P.map(p => p.d)) * 1.1, 4)) g += `<line x1="${m.l}" x2="${W - m.r}" y1="${Ys(t)}" y2="${Ys(t)}" class="rp-grid"/><text x="${m.l - 8}" y="${Ys(t) + 4}" text-anchor="end" class="rp-ax">${(100 * t).toFixed(0)}%</text>`;
  for (const t of rpTicks(e0, e1, 4)) g += `<text x="${Xs(t)}" y="${H - 14}" text-anchor="middle" class="rp-ax">${(100 * t).toFixed(0)}%</text>`;
  g += `<text x="${W - m.r}" y="${H - 1}" text-anchor="end" class="rp-ax">attacker success after watching (lower is safer)</text>`;
  const lab = []; for (const p of P) { const on = front.has(p.n), x = Xs(p.e), y = Ys(p.d), learned = /learn/.test(p.n);
    g += `<circle cx="${x}" cy="${y}" r="${on ? 6.5 : 5}" fill="${learned ? RPC.cob : on ? RPC.em : '#eceee9'}" stroke="${learned ? RPC.cob : on ? RPC.em : RPC.slate}" stroke-width="1.6" data-tip="${rpEsc(T[p.n] || p.n)}: ${rpPct(p.d, 0)} found · attacker wins ${rpPct(p.e, 0)}${p.w ? ` · ${Math.round(p.w)} Wh per detection` : ''}${p.h != null ? ` · route randomness ${p.h.toFixed(2)} bits` : ''}"/>`;
    lab.push({ x, y, t: T[p.n] || p.n }); }
  g += rpPlace(lab.map(l => ({ ...l, t: String(l.t).split(':')[0] })), W, H, m, lab);
  const sc = `<svg viewBox="0 0 ${W} ${H}" class="rp-svg" role="img" aria-label="detection against exploitability per strategy">${g}</svg>`;
  // scale: detection by site area, per strategy, at 3 rovers
  const S = (Z.scale || []), areas = [...new Set(S.map(x => x.area_ha))].sort((a, b) => a - b), rov = [...new Set(S.map(x => x.rovers))];
  const want = names.filter(n => /rule|learn|random|sweep|lawn/.test(n)).slice(0, 4).concat(names).filter((v, i, a) => a.indexOf(v) === i).slice(0, 4);
  const pal = [RPC.cob, RPC.ink, RPC.em, RPC.amb];
  const ser = want.map((n, i) => ({ name: String(T[n] || n).split(':')[0], color: pal[i], dots: true, pts: areas.map(a => { const x = S.filter(y => y.strategy === n && y.area_ha === a).sort((p, q) => q.rovers - p.rovers)[0]; return x?.detect_rate != null ? [a, x.detect_rate] : null; }).filter(Boolean) }));
  const c2 = rpLines(ser, { w: 337, h: 240, r: 124, yfmt: v => (100 * v).toFixed(0) + '%', xfmt: v => v + ' ha', xname: 'hectares', aria: 'detection as sites grow' });
  // terrain
  const TR = Z.terrain || [], lv = [...new Set(TR.map(x => x.terrain))].sort();
  const ter = want.map((n, i) => ({ name: String(T[n] || n).split(':')[0], color: pal[i], dots: true, pts: lv.map(l => { const x = TR.find(y => y.strategy === n && y.terrain === l); return x?.detect_rate != null ? [+l, x.detect_rate] : null; }).filter(Boolean) }));
  const lvName = { 0: 'smooth', 1: 'rough', 2: 'very rough' };
  const c3 = rpLines(ter, { w: 337, h: 240, r: 124, xticks: lv.map(Number), yfmt: v => (100 * v).toFixed(0) + '%', xfmt: v => lvName[v] ?? v, xname: 'ground', aria: 'detection by ground roughness' });
  // the strategy matrix: every strategy on every measure, each column shaded best (dark) to worst (light) for its own direction
  const ZH = Z.headline, ZA = Z.attacker || {};
  const cols = [['detect_rate', 'Intruders found', 1, v => rpPct(v, 0)], ['fresh_m_per_rover_h', 'Fence watched per rover-hour', 1, v => Math.round(v) + ' m'],
    ['fresh_m_per_wh', 'Fence watched per Wh', 1, v => v.toFixed(1) + ' m'], ['overlap_share', 'Looks a teammate just made', -1, v => rpPct(v, 0)],
    ['exploit', 'Attacker success', -1, v => rpPct(v, 0)], ['wh_per_detection', 'Energy per detection', -1, v => Math.round(v) + ' Wh'],
    ['moving_share', 'Time driving', 0, v => rpPct(v, 0)], ['spacing_m', 'Distance to nearest teammate', 0, v => Math.round(v) + ' m']];
  const val = (n, k) => k === 'exploit' ? ZA[n]?.exploitability : ZH[n]?.[k];
  const order = names.slice().sort((a, b) => (val(b, 'detect_rate') ?? -1) - (val(a, 'detect_rate') ?? -1));
  const shade = (k, dir, v) => { if (v == null || !dir) return ''; const vs = names.map(n => val(n, k)).filter(x => x != null); const lo = Math.min(...vs), hi = Math.max(...vs); if (hi - lo < 1e-9) return '';
    const q = dir > 0 ? (v - lo) / (hi - lo) : (hi - v) / (hi - lo); return `background:rgba(36,87,214,${(0.05 + 0.4 * q).toFixed(2)})`; };
  const usable = cols.filter(([k]) => names.some(n => val(n, k) != null));
  const gcols = `grid-template-columns:200px repeat(${usable.length},minmax(0,1fr))`;
  const matrix = `<div class="rp-card rp-tablecard rp-matrix"><div class="rp-heat" role="img" aria-label="Every strategy on every measure; darker is better within each column">
    <div class="rp-hrow rp-hhead" style="${gcols}"><span>Strategy</span>${usable.map(([, t, d]) => `<span class="num">${rpEsc(t)}<span class="rp-dir">${d ? (d > 0 ? 'higher is better' : 'lower is better') : 'context'}</span></span>`).join('')}</div>
    ${order.map(n => `<div class="rp-hrow${/^mix_|sentinel/.test(n) ? ' rp-combo' : ''}" style="${gcols}"><span>${rpEsc(T[n] || n)}${front.has(n) ? ' <span class="rp-chip good">on the front</span>' : ''}</span>${usable.map(([k, , d, f]) => { const v = val(n, k); return `<span class="num" style="${shade(k, d, v)}">${v == null ? '–' : f(v)}</span>`; }).join('')}</div>`).join('')}
    </div><p class="rp-foot" style="margin:0 16px 14px">Darker is better within each column. Fence watched counts only points nobody had looked at in the last 2 minutes; a look at a point a teammate just covered is wasted coordination. Mixed fleets give each rover a role.</p></div>`;
  // the best strategy depends on what the patrol is for: one card per mission, its top three
  const missions = [['Catch intruders on the fence', 'detect_rate', 1, v => rpPct(v, 0) + ' found'], ['Guard gates and key points', 'key_stale_share', -1, v => rpPct(1 - v, 0) + ' of time watched'],
    ['Cover ground per rover', 'fresh_m_per_rover_h', 1, v => Math.round(v) + ' m per hour'], ['Hard to game', 'exploit', -1, v => rpPct(1 - v, 0) + ' of attacks fail'],
    ['Stretch the battery', 'fresh_m_per_wh', 1, v => v.toFixed(1) + ' m per Wh'], ['Answer fast', 'ttd_median_s', -1, v => (v < 120 ? Math.round(v) + ' s' : Math.round(v / 60) + ' min') + ' to detect']];
  const mcards = missions.filter(([, k]) => names.some(n => val(n, k) != null)).map(([t, k, d, f]) => {
    const top = names.filter(n => val(n, k) != null).sort((a, b) => d * (val(b, k) - val(a, k))).slice(0, 3);
    return `<div class="rp-mission"><h4>${rpEsc(t)}</h4><ol>${top.map((n, j) => `<li${j ? '' : ' class="first"'}><span>${rpEsc(T[n] || n)}</span><b>${rpEsc(f(val(n, k)))}</b></li>`).join('')}</ol></div>`; }).join('');
  const mblock = mcards ? `<div class="rp-missions">${mcards}</div><p class="rp-note">The best way to patrol depends on what the patrol is for. A gate next to the charger needs no fast charging; a long fence does.</p>` : '';
  return rpSection('strat', 'Patrol strategies, ground and scale', `${names.length} ways to patrol on the same sites, then bigger sites${rov.length > 1 ? ' with more rovers' : ''} and rougher ground. An attacker watches ${Z.k_obs || 'a few'} shifts before striking.`,
    mblock + matrix + `<div class="rp-g3 first-wide" style="margin-top:16px"><div class="rp-card"><div class="rp-ch"><h3>Finds more, or is harder to game?</h3><span class="rp-tags">${rpTag('SIM')}${rpTag('ASSUMED')}</span></div><p class="rp-cs">Up is better, left is safer. Green: no strategy beats it on detection, safety and energy at once. Blue: the learned policy.</p>${sc}</div>
     <div class="rp-card"><div class="rp-ch"><h3>Bigger sites</h3><span class="rp-tags">${rpTag('SIM')}</span></div><p class="rp-cs">Intruders found as the site grows.</p>${c2}</div>
     <div class="rp-card"><div class="rp-ch"><h3>Rougher ground</h3><span class="rp-tags">${rpTag('SIM')}</span></div><p class="rp-cs">Hills, ditches, rubble and routes blocked without warning.</p>${c3}</div></div>`);
}

function rpScorecard(D) {
  const L = D.S.scorecard?.layers || [], learn = D.S.learnings || [];
  if (!L.length) return rpSection('score', 'Scorecard', 'Every number this run produced, against the best before it.', `<div class="rp-card rp-empty">Written when the run posts its results.</div>`);
  const names = { perception: 'Seeing', hearing: 'Hearing', patrol: 'Patrolling', edge: 'On the edge', scenarios: 'Scenarios', listening: 'Listening', trust: 'Trust', 'field false alarms': 'Field false alarms', provenance: 'Provenance' };
  const blocks = L.filter(l => l.rows?.length && l.layer !== 'provenance').map(l => `<div class="rp-card" style="margin-bottom:14px"><div class="rp-ch"><h3>${rpEsc(names[l.layer] || l.layer)}</h3></div>${typeof scoreRowsVisual === 'function' ? scoreRowsVisual(l.rows) : ''}</div>`).join('');
  return rpSection('score', 'Scorecard', 'Every number this run produced, against the best earlier result on the same test. Dot: tonight. Whisker: its 95% interval. Tall tick: before.',
    `<div class="rp-g2 wide-left"><div>${blocks}</div>
     <div class="rp-card"><div class="rp-ch"><h3>What changed</h3></div><ul class="rp-learn">${learn.map(x => `<li>${rpEsc(x)}</li>`).join('') || '<li class="mut">Nothing yet.</li>'}</ul></div></div>`);
}

function rpCompute(D) {
  const T = (D.tel || []).filter(x => x.t).sort((a, b) => Date.parse(a.t) - Date.parse(b.t));
  const run = D.det || D.r, cfg = run?.config || {}, summary = run?.summary || {};
  const env = cfg.environment || summary.environment || {};
  const training = cfg.training || summary.training || {};
  const arch = cfg.architecture || summary.architecture || {};
  const facts = [
    ['GPU', env.gpu_name], ['GPU driver', env.gpu_driver], ['CUDA / cuDNN', [env.cuda_runtime, env.cudnn].filter(v => v != null).join(' / ')],
    ['PyTorch / RF-DETR', [env.torch, env.rfdetr].filter(Boolean).join(' / ')], ['GPU memory', env.gpu_memory_gb != null ? env.gpu_memory_gb + ' GB' : null],
    ['Compute capability', env.gpu_compute_capability], ['CPU', env.cpu_model], ['Device', env.model_device],
    ['Parameter dtype', env.model_parameter_dtype], ['Python / host', [env.python, env.machine, env.platform ? String(env.platform).slice(0, 42) : null].filter(Boolean).join(' · ')],
    ['Architecture', [arch.family, arch.variant || arch.id].filter(Boolean).join(' · ')],
    ['Parameters / input', [arch.params_m != null ? arch.params_m + ' M' : null, arch.input_px != null ? arch.input_px + ' px' : null].filter(Boolean).join(' · ')],
  ].filter(([,v]) => v != null && v !== '');
  const factGrid = facts.length ? `<div class="rp-kpis">${facts.map(([k,v]) => `<div class="rp-kpi"><b>${rpEsc(v)}</b><span>${rpEsc(k)}</span></div>`).join('')}</div>` : '<p class="rp-cs">This run predates hardware/runtime provenance capture.</p>';
  const trainFacts = [
    ['Epochs', training.epochs_requested], ['Batch × accumulation', training.batch_size != null ? training.batch_size + ' × ' + (training.gradient_accumulation ?? '–') : null],
    ['Effective batch', training.effective_batch_size], ['Learning rate', training.learning_rate], ['Seed', training.seed],
    ['Early stop', training.early_stopping ? `patience ${training.early_stopping.patience} · min ${training.early_stopping.min_epochs}` : null],
    ['Optimizer', training.optimizer_settings_verified === false ? 'Library default · unresolved' : training.optimizer], ['Scheduler', training.optimizer_settings_verified === false ? 'Library default · unresolved' : training.scheduler], ['Precision policy', training.optimizer_settings_verified === false ? 'Library default · unverified' : training.precision]
  ].filter(([,v]) => v != null && v !== '');
  const trainGrid = trainFacts.length ? `<div class="rp-kpis">${trainFacts.map(([k,v]) => `<div class="rp-kpi"><b>${rpEsc(v)}</b><span>${rpEsc(k)}</span></div>`).join('')}</div>` : '';
  const unknown = training.optimizer_settings_verified === false
    ? '<p class="rp-foot">Reproducibility gap: the RF-DETR wrapper does not expose resolved optimizer, scheduler, weight decay, warm-up or effective mixed-precision settings. The run records this as unknown; do not assume library defaults are identical across versions.</p>' : '';
  const telemetry = T.length >= 3 ? (() => {
    const t0 = Date.parse(T[0].t), pts = k => T.filter(x => x[k] != null).map(x => [(Date.parse(x.t) - t0) / 60e3, x[k]]);
    return rpLines([{ name: 'GPU busy %', pts: pts('gpu_util'), color: RPC.cob }, { name: 'GPU power W', pts: pts('power_w'), color: RPC.amb }, { name: 'Temperature °C', pts: pts('temp_c'), color: RPC.slate }],
      { w: 1236, h: 170, r: 130, yfmt: v => v.toFixed(0), xfmt: v => Math.round(v) + ' min', xname: 'minute', aria: 'training machine telemetry' });
  })() : '<div class="rp-wait">No per-run machine telemetry was recorded. Hardware identity above is the host profile, not a live health trace.</div>';
  if (!facts.length && !trainFacts.length && !T.length) return '';
  return rpSection('machine', 'Run environment & compute', 'What actually trained the checkpoint, the settings we can prove, and the machine telemetry. DGX measurements are not rover performance.',
    `<div class="rp-g2 wide-left"><div class="rp-card"><div class="rp-ch"><h3>Hardware and software</h3><span class="rp-tags">${rpTag('DGX')}</span></div>${factGrid}</div>
      <div class="rp-card"><div class="rp-ch"><h3>Training recipe</h3><span class="rp-tags">${rpTag('SIM')}</span></div>${trainGrid}${unknown}</div></div>
      <div class="rp-card" style="margin-top:14px"><div class="rp-ch"><h3>Machine load over this run</h3></div>${telemetry}</div>`);
}

function rpSection(id, title, sub, body) {
  return `<section class="rp-sec" id="rp-${id}" data-k="${id}"><div class="rp-sh"><h2>${rpEsc(title)}</h2><p>${rpEsc(sub)}</p></div>${body}</section>`;
}

async function vRunPage(r) {
  const D = await rpData(r);
  LIVE = r.live_status ? r.live_status === 'running' : r.status === 'running';
  if (typeof setRunBadge === 'function') setRunBadge(r.live_status || (r.status === 'running' ? 'running' : r.status === 'done' ? 'finished' : r.status), r.heartbeat_age_s);
  if (typeof document !== 'undefined') document.title = `${r.name} · Hub`;
  const tl = rpTimeline(D);
  // The nav entry follows the section heading: 'Live' only while the run is live,
  // otherwise the run's state (Failed / Finished / Stalled).
  const liveLabel = { running: 'Live', stalled: 'Stalled', failed: 'Failed', finished: 'Finished', cancelled: 'Cancelled' }[r.live_status || (r.status === 'running' ? 'running' : r.status === 'done' ? 'finished' : r.status)] || 'Unknown';
  const machine = rpCompute(D);
  const nav = [['live', liveLabel], ['learn', 'Learning'], ['field', 'Sim vs robot'], ...(D.navRun?.summary?.navigation || D.S.data_card?.detector?.dataset || D.det?.summary?.data_card?.dataset || D.pat?.config?.kit?.length ? [['evidence', 'Navigation and data']] : []), ...(machine ? [['machine', 'Run environment']] : []), ['hw', 'Hardware'], ['strat', 'Strategies'], ['score', 'Scorecard']];
  return `<div class="rp">${rpHeader(D)}
    <nav class="rp-nav" aria-label="Sections">${nav.map(([k, t]) => `<a href="javascript:void 0" onclick="document.getElementById('rp-${k}').scrollIntoView({behavior:'smooth'})">${t}</a>`).join('')}</nav>
    ${rpLive(D)}${rpInstruments(D)}${tl}${rpLearning(D)}${rpField(D)}${rpEvidence(D)}${rpSpecs(D)}${rpStrategies(D)}${rpScorecard(D)}${machine}
    <p class="rp-colophon">Every number is simulated unless tagged field. Raw robot data never leaves its owner's machines; only metrics are posted here.</p></div>`;
}
