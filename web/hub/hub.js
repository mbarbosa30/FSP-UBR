'use strict';
// LIVE: whether the run page currently shown is a run still going. Declared here, once, so the
// 20 s refresh in this file never throws ReferenceError: every run view assigns it (vRun,
// vRunPage, nxRun, vSpecs, vAudioRun, story) and the refresh reads it. Before this declaration
// it was assigned-but-never-declared, so the first refresh tick threw in strict mode and the
// hub never refreshed a live run page.
let LIVE = false;
// huggingJorge hub: a small hash-routed app over /api/*. No dependencies; charts are hand-drawn SVG.
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const C = ['#ff6a2b', '#9fd8b8', '#eceee9', '#f2b04d', '#ff8a7a', '#949c97', '#5e6762', '#ff8a5c'];   // round 13: the shared system — orange first, mint second, ink, amber, red. No blue.
const LV = { measured: '#9fd8b8', derived: '#eceee9', mapped: '#9fd8b8', assumed: '#f2b04d', simulated: '#949c97', decided: '#eceee9' };
const TYPES = { robot: 'Robots', twin: 'Twins', scenario: 'Scenarios', dataset: 'Datasets', model: 'Models', suite: 'Suites' };
const fmtN = n => n == null ? '–' : n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e4 ? Math.round(n / 1e3) + 'k' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'k' : String(+(+n).toFixed(3));
const pct = (v, d = 1) => v == null ? '–' : (v * 100).toFixed(d) + '%';
const ago = t => { const s = (Date.now() - Date.parse(t)) / 1e3; return s < 90 ? 'now' : s < 5400 ? Math.round(s / 60) + ' min ago' : s < 172800 ? Math.round(s / 3600) + ' h ago' : Math.round(s / 86400) + ' d ago'; };
const dur = (a, b) => { const h = ((b ? Date.parse(b) : Date.now()) - Date.parse(a)) / 3600e3; return h < 1 ? Math.round(h * 60) + ' min' : h.toFixed(1) + ' h'; };
const link = (type, id, label) => `<a href="#/item/${type}/${encodeURIComponent(id)}" style="color:var(--ink);border-bottom:1px dotted var(--line2)">${esc(label || id)}</a>`;

// ---------- api
const cache = {};
async function api(p) { if (cache[p]) return cache[p]; const r = await fetch('/api' + p); if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || r.status); const j = await r.json(); return (cache[p] = j); }
function setMode(d) { const b = $('#mode'); if (d.demo) { b.className = 'badge demo'; b.textContent = 'Demo data'; b.title = 'No measurements yet: showing public-safe demo data'; } else { b.className = 'badge'; b.textContent = 'Connected'; b.title = 'Connected to the registry database'; } }
// The header badge must never read as run state on its own: setMode above paints it
// neutral ("Connected", no green) on every page. Only the run views below overwrite it
// with the run's own live_status — green Live only while a run is actually reporting.
// A page that never calls setRunBadge (Lab, Evidence, Runs, Field) keeps "Connected".
function setRunBadge(ls, age_s) { const b = $('#mode'); if (!b) return; const stalled = ls === 'stalled', live = ls === 'running', failed = ls === 'failed', finished = ls === 'finished';
  b.className = 'badge' + (stalled ? ' stalled' : live ? ' live' : failed ? ' failed' : finished ? ' finished' : '');
  b.textContent = stalled ? 'Stalled' : live ? 'Live' : failed ? 'Failed' : finished ? 'Finished' : ls === 'cancelled' ? 'Cancelled' : 'Connected';
  b.title = stalled ? 'No heartbeat' + (age_s != null ? ' for ' + Math.round(age_s / 60) + ' min' : ' for over 5 min') + ' — the runner has gone quiet' : live ? 'Run is reporting' : failed ? 'The latest run failed — see its run page' : finished ? 'The latest run finished' : ls === 'cancelled' ? 'The latest run was cancelled' : 'Connected to the registry database'; }
// Stored cancellations also take precedence during a staggered Worker rollout.
function runDisplayStatus(r) { const ls = r.status === 'cancelled' ? 'cancelled' : r.live_status || (r.status === 'done' ? 'finished' : r.status);
  const map = { running: ['running', 'Live'], stalled: ['stalled', 'Stalled'], finished: ['finished', 'Finished'], failed: ['failed', 'Failed'], cancelled: ['cancelled', 'Cancelled'] };
  const [key, label] = map[ls] || ['unknown', 'Unknown'];
  return { key, label, ls }; }
function runSuperseded(r) { const by = r.summary?.superseded_by; if (!by) return '';
  return `Cancelled — superseded by <a href="#/run/${esc(by)}" style="color:var(--amb)">${esc(by)}</a>`; }

// stats (Clopper-Pearson, Wilson, Newcombe, zero-failure) live in stats.js, loaded before this file

// ---------- tooltips
const tip = $('#tip');
document.addEventListener('mousemove', e => { const t = e.target.closest('[data-tip]'); if (!t) { tip.style.opacity = 0; return; } tip.innerHTML = t.getAttribute('data-tip'); tip.style.opacity = 1;
  const x = Math.min(e.clientX + 14, innerWidth - tip.offsetWidth - 8), y = Math.min(e.clientY + 14, innerHeight - tip.offsetHeight - 8); tip.style.left = x + 'px'; tip.style.top = y + 'px'; });
document.addEventListener('touchstart', () => { tip.style.opacity = 0; }, { passive: true });
document.addEventListener('focusin', e => { const t = e.target.closest ? e.target.closest('[data-tip]') : null; if (!t) { tip.style.opacity = 0; return; } tip.innerHTML = t.getAttribute('data-tip'); tip.style.opacity = 1; const r = t.getBoundingClientRect(); tip.style.left = Math.min(r.left, innerWidth - tip.offsetWidth - 8) + 'px'; tip.style.top = Math.min(r.bottom + 8, innerHeight - tip.offsetHeight - 8) + 'px'; });
document.addEventListener('focusout', () => { tip.style.opacity = 0; });

// ---------- charts
function scale(d0, d1, r0, r1) { const k = d1 === d0 ? 0 : (r1 - r0) / (d1 - d0); return v => r0 + (v - d0) * k; }
function ticks(a, b, n = 4) { if (a === b) return [a]; const s = Math.pow(10, Math.floor(Math.log10((b - a) / n))); const st = [1, 2, 2.5, 5, 10].map(m => m * s).find(x => (b - a) / x <= n) || s * 10; const o = []; for (let v = Math.ceil(a / st) * st; v <= b + 1e-9; v += st) o.push(+v.toFixed(10)); return o; }
const MOB = () => innerWidth < 720;
const MW = () => Math.max(280, Math.min(420, innerWidth - 96));   // chart width on narrow screens: about the width of its box, so SVG text is not shrunk   // narrow screens: draw charts narrower so their text stays readable
function lineChart({ series, w = 640, h = 220, yfmt = fmtN, xfmt = v => v, ylo, yhi, xlab = '', area = false, bands = [], gap = 0 }) {   // gap: ms; a hole in the data longer than this breaks the line instead of drawing a made-up slope
  if (MOB()) { h = Math.max(150, Math.round(h * Math.min(1, MW() / w) * 1.35)); w = Math.min(w, MW()); }
  const pts = series.flatMap(s => s.pts); if (!pts.length) return '<div class="empty">No data yet</div>';
  const P = { l: 44, r: 10, t: 10, b: 26 }; let x0 = Math.min(...pts.map(p => p[0])), x1 = Math.max(...pts.map(p => p[0]));
  let y0 = ylo ?? Math.min(...pts.map(p => p[1])), y1 = yhi ?? Math.max(...pts.map(p => p[1])); if (y0 === y1) { y0 -= 1; y1 += 1; } const pad = (y1 - y0) * 0.06; if (ylo == null) y0 -= pad; if (yhi == null) y1 += pad;
  const X = scale(x0, x1, P.l, w - P.r), Y = scale(y0, y1, h - P.b, P.t); let g = '';
  for (const b of bands) g += `<rect x="${X(b.x0)}" y="${P.t}" width="${Math.max(1, X(b.x1) - X(b.x0))}" height="${h - P.b - P.t}" fill="${b.color}" opacity=".09" data-tip="${esc(b.label)}"/>`;
  for (const v of ticks(y0, y1)) g += `<line class="gd" x1="${P.l}" x2="${w - P.r}" y1="${Y(v)}" y2="${Y(v)}"/><text x="${P.l - 6}" y="${Y(v) + 3.5}" text-anchor="end">${esc(yfmt(v))}</text>`;
  const xt = ticks(x0, x1, 5); for (const v of xt) g += `<text x="${X(v)}" y="${h - 8}" text-anchor="middle">${esc(xfmt(v))}</text>`;
  if (xlab) g += `<text x="${w - P.r}" y="${h - 8}" text-anchor="end" style="fill:var(--mut)">${esc(xlab)}</text>`;
  series.forEach((s, i) => { const col = s.color || C[i % C.length]; const segs = []; s.pts.forEach((p, j) => { if (!j || (gap && p[0] - s.pts[j - 1][0] > gap)) segs.push([]); segs.at(-1).push(p); });
    const d = segs.map(sg => sg.map((p, j) => (j ? 'L' : 'M') + X(p[0]).toFixed(1) + ' ' + Y(p[1]).toFixed(1)).join('')).join('');
    if (area) for (const sg of segs) g += `<path d="${sg.map((p, j) => (j ? 'L' : 'M') + X(p[0]).toFixed(1) + ' ' + Y(p[1]).toFixed(1)).join('')}L${X(sg.at(-1)[0])} ${h - P.b}L${X(sg[0][0])} ${h - P.b}Z" fill="${col}" opacity=".12"/>`;
    g += `<path d="${d}" fill="none" stroke="${col}" stroke-width="${s.width || 1.8}" stroke-linejoin="round" ${s.dash ? 'stroke-dasharray="4 4"' : ''}/>`;
    const last = s.pts.at(-1); if (last) g += `<circle cx="${X(last[0])}" cy="${Y(last[1])}" r="3" fill="${col}" data-tip="${esc(s.name)}: ${esc(yfmt(last[1]))}"/>`; });
  g += `<line class="ax" x1="${P.l}" x2="${w - P.r}" y1="${h - P.b}" y2="${h - P.b}"/>`;
  return `<svg class="ch" viewBox="0 0 ${w} ${h}">${g}</svg>` + (series.length > 1 ? legend(series.map((s, i) => [s.name, s.color || C[i % C.length]])) : '');
}
const legend = items => `<div class="legend">${items.map(([n, c]) => `<span><i style="background:${c}"></i>${esc(n)}</span>`).join('')}</div>`;
function spark(pts, col = C[0], w = 120, h = 28) { if (!pts || pts.length < 2) return ''; const ys = pts.map(p => p[1]), X = scale(pts[0][0], pts.at(-1)[0], 2, w - 2), Y = scale(Math.min(...ys), Math.max(...ys) || 1, h - 3, 3);
  return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" style="display:block"><path d="${pts.map((p, i) => (i ? 'L' : 'M') + X(p[0]).toFixed(1) + ' ' + Y(p[1]).toFixed(1)).join('')}" fill="none" stroke="${col}" stroke-width="1.5"/></svg>`; }
function heatmap(rows, cols, grid, { w = 460, fmt = fmtN, title = '' } = {}) {
  const max = Math.max(...grid.flat(), 1), lw = 62, hh = 22, cell = Math.min(110, (w - lw) / cols.length); const W = lw + cols.length * cell, Hh = hh + rows.length * (cell * 0.42);
  let g = cols.map((c, j) => `<text x="${lw + j * cell + cell / 2}" y="14" text-anchor="middle">${esc(c)}</text>`).join('');
  rows.forEach((r, i) => { const y = hh + i * cell * 0.42; g += `<text x="${lw - 8}" y="${y + cell * 0.21 + 4}" text-anchor="end">${esc(r)}</text>`;
    cols.forEach((c, j) => { const v = grid[i][j], a = 0.12 + 0.88 * v / max; g += `<rect x="${lw + j * cell + 1}" y="${y + 1}" width="${cell - 2}" height="${cell * 0.42 - 2}" rx="4" fill="#ff6a2b" opacity="${a.toFixed(2)}" data-tip="${esc(title)} ${esc(r)} · ${esc(c)}: ${esc(fmt(v))}"/><text x="${lw + j * cell + cell / 2}" y="${y + cell * 0.21 + 4}" text-anchor="middle" style="fill:${a > 0.55 ? '#ffffff' : 'var(--ink)'}">${esc(fmt(v))}</text>`; }); });
  return `<svg class="ch" viewBox="0 0 ${W} ${Hh}">${g}</svg>`;
}
function barsH(entries, { w = 420, fmt = fmtN, color = C[1] } = {}) {
  if (MOB()) w = Math.min(w, MW());
  const max = Math.max(...entries.map(e => e[1]), 1), lw = Math.min(230, Math.max(104, Math.round(8.6 * Math.max(...entries.map(e => String(e[0]).length)) + 14))), bh = 20; let g = '';
  entries.forEach(([k, v, col], i) => { const y = i * (bh + 6), bw = (w - lw - 52) * v / max; g += `<text x="${lw - 8}" y="${y + 14}" text-anchor="end">${esc(k)}</text><rect x="${lw}" y="${y + 2}" width="${Math.max(1, bw)}" height="${bh - 4}" rx="3" fill="${col || color}" data-tip="${esc(k)}: ${esc(fmt(v))}"/><text x="${lw + bw + 6}" y="${y + 14}" style="fill:var(--ink)">${esc(fmt(v))}</text>`; });
  return `<svg class="ch" viewBox="0 0 ${w} ${entries.length * (bh + 6)}">${g}</svg>`;
}
function scatter(points, { w = 520, h = 260, xlab = '', ylab = '', xfmt = fmtN, yfmt = fmtN, logX = false, diag = false } = {}) {
  if (MOB()) w = Math.min(w, MW());
  if (!points.length) return '<div class="empty">No data yet</div>';
  const P = { l: 46, r: 24, t: 14, b: 34 }; const tx = v => logX ? Math.log10(v) : v; const xs = points.map(p => tx(p.x)), ys = points.map(p => p.y);
  let x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys); const px = (x1 - x0 || 1) * .12, py = (y1 - y0 || .1) * .15; x0 -= px; x1 += px; y0 -= py; y1 += py;
  if (diag) { x0 = y0 = Math.min(x0, y0); x1 = y1 = Math.max(x1, y1); }
  const X = scale(x0, x1, P.l, w - P.r), Y = scale(y0, y1, h - P.b, P.t); let g = '';
  for (const v of ticks(y0, y1)) g += `<line class="gd" x1="${P.l}" x2="${w - P.r}" y1="${Y(v)}" y2="${Y(v)}"/><text x="${P.l - 6}" y="${Y(v) + 3.5}" text-anchor="end">${esc(yfmt(v))}</text>`;
  for (const v of ticks(x0, x1, 5)) g += `<text x="${X(v)}" y="${h - 18}" text-anchor="middle">${esc(xfmt(logX ? Math.pow(10, v) : v))}</text>`;
  if (diag) g += `<line x1="${X(x0)}" y1="${Y(y0)}" x2="${X(x1)}" y2="${Y(y1)}" stroke="var(--line2)" stroke-dasharray="4 4"/>`;
  g += `<text x="${w - P.r}" y="${h - 3}" text-anchor="end" style="fill:var(--mut)">${esc(xlab)}</text><text x="${P.l}" y="${P.t - 1}" style="fill:var(--mut)">${esc(ylab)}</text>`;
  points.forEach((p, i) => { const r = p.r || 6, col = p.color || C[i % C.length]; g += `<circle cx="${X(tx(p.x))}" cy="${Y(p.y)}" r="${r}" fill="${col}" fill-opacity=".28" stroke="${col}" stroke-width="1.5" data-tip="${esc(p.tip || p.label)}"/>`;
    if (p.label) { const right = X(tx(p.x)) > w * 0.62; g += `<text x="${X(tx(p.x)) + (right ? -r - 5 : r + 5)}" y="${Y(p.y) + 3.5}" text-anchor="${right ? 'end' : 'start'}" style="fill:var(--ink)">${esc(p.label)}</text>`; } });
  return `<svg class="ch" viewBox="0 0 ${w} ${h}">${g}</svg>`;
}
// model lineage: columns by depth
function lineage(models, w = 640) {
  const byId = Object.fromEntries(models.map(m => [m.id, m])); const depth = m => m && m.card?.base && byId[m.card.base] ? 1 + depth(byId[m.card.base]) : 0;
  const cols = {}; models.forEach(m => (cols[depth(m)] ||= []).push(m)); const nd = Object.keys(cols).length; const bw = 168, bh = 40, gx = (w - bw) / Math.max(1, nd - 1);
  const H = Math.max(...Object.values(cols).map(c => c.length)) * (bh + 16) + 8; const pos = {}; let g = '';
  Object.entries(cols).forEach(([d, ms]) => ms.forEach((m, i) => { pos[m.id] = { x: nd === 1 ? 0 : d * gx, y: 4 + i * (bh + 16) + (H - ms.length * (bh + 16)) / 2 }; }));
  models.forEach(m => { const b = m.card?.base && pos[m.card.base]; if (!b) return; const a = pos[m.id]; g += `<path d="M${b.x + bw} ${b.y + bh / 2}C${b.x + bw + 40} ${b.y + bh / 2} ${a.x - 40} ${a.y + bh / 2} ${a.x} ${a.y + bh / 2}" fill="none" stroke="var(--line2)" stroke-width="1.5"/>`; });
  models.forEach(m => { const p = pos[m.id], fam = m.card?.family === 'vlm' ? C[3] : m.card?.quantised ? C[2] : C[0];
    g += `<a href="#/item/model/${encodeURIComponent(m.id)}"><rect x="${p.x}" y="${p.y}" width="${bw}" height="${bh}" rx="8" fill="var(--p2)" stroke="${fam}" stroke-opacity=".7" data-tip="${esc(m.name)}<br>${esc(m.card?.jetson ? m.card.jetson.precision + ' · ' + m.card.jetson.latency_ms + ' ms on ' + m.card.jetson.board : 'no on-robot build yet')}"/>
    <text x="${p.x + 10}" y="${p.y + 17}" style="fill:var(--ink);font-size:11.5px">${esc(m.name.length > 25 ? m.name.slice(0, 24) + '…' : m.name)}</text><text x="${p.x + 10}" y="${p.y + 31}">${esc(m.card?.quantised || m.card?.adapter || m.card?.family || '')}</text></a>`; });
  return `<svg class="ch" viewBox="-2 0 ${w + 4} ${H}">${g}</svg>`;
}
// robot side view: sensor mount heights and fields of view
function sensorMount(card, w = 900, h = 240) {
  if (MOB()) w = Math.min(w, MW());
  const s = (card.sensors || []).filter(x => x.mount_h_m); const top = Math.max(1.4, ...s.map(x => x.mount_h_m + .2), card.height_m || 0); const Y = scale(0, top, h - 24, 12); const X0 = 70;
  let g = `<line class="ax" x1="20" x2="${w - 10}" y1="${Y(0)}" y2="${Y(0)}"/><text x="${w - 10}" y="${Y(0) + 16}" text-anchor="end">ground</text>`;
  for (const v of ticks(0, top, 4)) g += `<text x="16" y="${Y(v) + 3.5}" text-anchor="end">${v} m</text><line class="gd" x1="20" x2="${w - 10}" y1="${Y(v)}" y2="${Y(v)}"/>`;
  const bodyH = card.form === 'humanoid' ? (card.height_m || 1.3) : card.form === 'multirotor' ? .25 : Math.min(...s.map(x => x.mount_h_m), .45) - .05;
  g += `<rect x="${X0 - 26}" y="${Y(bodyH)}" width="52" height="${Y(0) - Y(bodyH)}" rx="6" fill="var(--p3)" stroke="var(--line2)"/>`;
  s.forEach((x, i) => { const col = C[i % C.length], y = Y(x.mount_h_m), half = (x.hfov_deg || 60) / 2 * Math.PI / 180 * 0.18, L = w - X0 - 40;
    g += `<path d="M${X0 + 26} ${y}L${X0 + 26 + L} ${y - L * Math.tan(half)}L${X0 + 26 + L} ${y + L * Math.tan(half)}Z" fill="${col}" opacity=".07"/><circle cx="${X0 + 26}" cy="${y}" r="4" fill="${col}" data-tip="${esc(x.type)} ${esc(x.model || '')} at ${x.mount_h_m} m"/><text x="${X0 + 44 + i * 150}" y="${y - 8}" style="fill:${col}">${esc(x.type)} · ${x.mount_h_m} m</text>`; });
  return `<div class="tw"><svg class="ch" viewBox="0 0 ${w} ${h}" style="min-width:560px">${g}</svg></div>`;
}

// ---------- pieces
// fsp/patrol-sim: every sensor probability, false-alarm rate, speed and stuck risk in fsp_patrol/env.py is assumed, unless a
// run says which values came from a measured SIM detector run (config.param_sources). The label says so wherever it shows.
// (Restored: PR #3 deleted this const while leaving its use in chipsFor below.)
const ASSUMED_TAG = '<span class="lab warn" title="Patrol simulator: sensor values, speeds, energy and stuck risk are assumed (fsp_patrol/env.py), except where a run lists a value fed from a SIM detector run">assumed sensor parameters (SIM)</span>';
const card = (type, x) => `<a class="card" href="#/item/${type}/${encodeURIComponent(x.id)}"><span class="ty">${esc(type)}</span><h3>${esc(x.name)}</h3><span class="id">${esc(x.id)}</span><p>${esc(x.summary || '')}</p><div class="chips">${chipsFor(type, x).join('')}</div></a>`;
function chipsFor(type, x) { const c = x.card || {}, o = []; if (x.visibility === 'private') o.push('<span class="chip priv">private</span>');
  const na = Object.values(c.provenance || {}).filter(l => l === 'assumed').length; if (na) o.push(`<span class="chip" style="color:var(--amb)">${na} assumed</span>`);
  if (type === 'dataset') { o.push(`<span class="chip">${fmtN(c.frames)} frames</span>`); if (c.source) o.push(`<span class="chip">${esc(c.source)}</span>`); if (c.size_gb) o.push(`<span class="chip">${c.size_gb} GB</span>`); }
  if (type === 'model') { if (c.family) o.push(`<span class="chip">${esc(c.family)}</span>`); const mv = c.map50 ?? c.eval?.map50; if (mv != null) { const e = c.eval || {}; o.push(`<span class="chip" title="Scores on different test sets or scorer versions are not comparable.">sim mAP50 ${m50(mv)}${e.images ? ' · ' + fmtN(e.images) + ' img' : ''}${e.test_set_sha256 ? ' · test ' + String(e.test_set_sha256).slice(0, 8) : ' · test unknown'}${(e.scorer_version ?? e.scorer?.version) != null ? ' · scorer v' + (e.scorer_version ?? e.scorer.version) : ''}</span>`); if (e.map50 != null) o.push(pendingTag(e).replace('class="lab warn"', 'class="chip lab warn"')); } if (c.jetson) o.push(`<span class="chip">${c.jetson.latency_ms} ms ${esc(c.jetson.precision)}</span>`); }
  if (type === 'robot') { o.push(`<span class="chip">${esc(c.form)}</span>`); o.push(`<span class="chip">${(c.sensors || []).length} sensors</span>`); }
  if (type === 'twin') (c.renderer || []).forEach(r => o.push(`<span class="chip">${esc(r)}</span>`));
  if (type === 'scenario') o.push(`<span class="chip">${esc(c.expected_finding || '')}</span>`);
  if (type === 'suite') o.push(`<span class="chip">${(c.scenarios || []).length} scenarios</span>`);
  if ((type === 'suite' && x.id === 'fsp/patrol-sim') || (type === 'model' && c.eval?.suite === 'fsp/patrol-sim')) o.push(ASSUMED_TAG.replace('class="lab warn"', 'class="chip lab warn"'));
  return o; }
const statusEl = s => { const k = s === 'finished' ? 'done' : s; const label = { done: 'Finished', failed: 'Failed', cancelled: 'Cancelled' }[k] || s; return `<span class="st ${esc(k)}">${esc(label)}</span>`; };
function runResult(r) {   // the one number that says how a run went, by kind
  const S = r.summary || {};
  if (r.kind === 'pipeline') { const st = Object.values(S.stages || {}), done = st.filter(x => x.status === 'done').length; const skipped = st.filter(x => x.status === 'skipped').length; return st.length ? `${done} complete${skipped ? ' · ' + skipped + ' skipped' : ''}` : '–'; }
  if (S.test_map50 != null) return `mAP50 ${m50(S.test_map50)}` + (S.delta_vs_parent_map50 != null ? ` <span style="color:${S.delta_vs_parent_map50 >= 0 ? 'var(--ok)' : 'var(--bad)'}">${S.delta_vs_parent_map50 >= 0 ? '+' : '−'}${Math.abs(S.delta_vs_parent_map50 * 100).toFixed(1)} pts</span>` : '');
  if (S.audio?.patrol_hearing?.pooled_recall != null) return `intrusion ${(S.audio.patrol_hearing.pooled_recall * 100).toFixed(0)}% at 1/h`;
  if (S.audio?.pooled?.macro_f1 != null) return `F1 ${S.audio.pooled.macro_f1.toFixed(2)} <span class="dim">classification</span>`;
  if (S.detect_rate != null) return `${pct(S.detect_rate, 0)} found` + (S.baseline_detect_rate != null ? ` <span class="dim">(rule ${pct(S.baseline_detect_rate, 0)})</span>` : '');
  if (S.kind === 'specs') return 'hardware sweep';
  if (S.kind === 'field_check') return 'robot comparison';
  if (S.zoo) return 'strategy study';
  if (S.best_map50 != null && S.epochs_done !== 0) return `val mAP50 ${m50(S.best_map50)}`;
  return '–';
}
function computeTimeline(tel, nodes, runs, key = 'gpu_util', h = 200, w = 640) {
  if (!tel.length) return `<div class="empty">No machine is reporting right now.</div>`;
  // sort each series chronologically: the line, the gap breaks and the axis must agree, whatever
  // order the API returns the samples in — an unsorted series draws a zigzag across the chart.
  const series = nodes.map((n, i) => ({ name: n.name || n.id, color: C[i + 1], pts: tel.filter(s => s.node === n.id && s[key] != null).map(s => [Date.parse(s.t), s[key]]).sort((a, b) => a[0] - b[0]) }));
  const runCol = {}; runs.forEach((r, i) => runCol[r.id] = C[(i + 2) % C.length]);
  const bands = runs.filter(r => r.started).map(r => ({ x0: Date.parse(r.started), x1: r.ended ? Date.parse(r.ended) : Date.now(), color: runCol[r.id], label: `${r.name} on ${r.node}` }));
  const ts = tel.map(x => Date.parse(x.t)), span = ts.length ? Math.max(...ts) - Math.min(...ts) : 0;
  // hour-only labels read out of order once the ticks cross midnight: the live span ticks at
  // 06 Dec 09:40, 23:33, 07 Dec 13:26, 08 Dec 03:20, shown as "09:00, 23:00, 13:00, 03:00".
  // Repeat the day on the first tick of each new day so the order is visible.
  const multiDay = ts.length > 1 && new Date(Math.min(...ts)).toDateString() !== new Date(Math.max(...ts)).toDateString();
  let lastDay = '';
  const fmtT = v => { const d = new Date(v); const hhmm = d.getHours().toString().padStart(2, '0') + ':' + d.getMinutes().toString().padStart(2, '0'); if (!multiDay) return hhmm; const day = d.getDate() + ' ' + d.toLocaleDateString('en-GB', { month: 'short' }); const pfx = day === lastDay ? '' : day + ' '; lastDay = day; return pfx + hhmm; };
  return lineChart({ series, h, w, xfmt: fmtT, yfmt: key === 'gpu_util' ? v => v + '%' : key === 'power_w' ? v => v + ' W' : key === 'mem_gb' ? v => v + ' GB' : v => v + '°', ylo: 0, yhi: key === 'gpu_util' ? 100 : undefined, bands, area: true, gap: 15 * 60e3 });
}
// every score says where it comes from; a value outside 0..1 is a scoring bug, never shown as a result
const m50 = v => v == null ? '–' : v > 1 ? '<span style="color:var(--bad)" title="Outside 0–1: produced by a scoring bug, fixed. Re-score this model.">invalid</span>' : (+v).toFixed(2);
// ---------- plain words: every panel says what it shows and how to read it
const panel = (cls, title, how, body, right = '') => `<div class="panel ${cls}"><div class="hd"><h2>${title}</h2>${right ? `<span class="mono">${right}</span>` : ''}</div>${how ? `<p class="how">${how}</p>` : ''}${body}</div>`;
const sum3 = o => Object.values(o || {}).reduce((x, y) => x + y, 0);
const nice = id => { const m = String(id).match(/^([\w ]+)@(.+)$/); if (!m) return id; return `${m[1].replace('_', ' ')} · ${m[2].replace(/-/g, ' ').replace('·', ' · ')}`; };
const sid = id => { const t = String(id).split('/').pop(); const m = t.match(/^(t\d+|c\d+)-(.*)$/); return m ? [m[1].toUpperCase(), m[2].replace(/-/g, ' ')] : [nice(id), '']; };
const METRIC = {
  'train/loss': ['Training loss', 'How wrong the model still is on the images it learns from. It should fall and then flatten; lower is better.'],
  'val/map50': ['Validation score (mAP50)', 'On images held back from training: how well it finds objects with a box overlapping the true one by at least half, averaged over classes. 0 = finds nothing, 1 = perfect.'],
  'val/map': ['Strict validation score (mAP 50–95)', 'The same score, but also rewarding tight boxes. Always lower than mAP50.'],
  'time/epoch_min': ['Minutes per epoch', 'How long one pass over the training images takes.'],
};
const metricName = k => (METRIC[k] || [k])[0], metricHow = k => (METRIC[k] || [null, ''])[1];

function evidenceRows(results, model, target = 0.95) {
  const rows = results.filter(r => r.model_id === model && !String(r.scenario_id).includes('/c1'));
  if (!rows.length) return '<div class="empty">No results for this model yet</div>';
  return rows.map(r => { const [lo, hi] = cp(r.passes, r.trials); const [v, col] = verdict(r.passes, r.trials, target);
    const need = zeroFail(target); const prog = Math.min(1, r.trials / need); const [a, b] = sid(r.scenario_id);
    return `<div class="evrow"><span>${esc(a)} <span class="dim">${esc(b)}</span></span><div class="meter" data-tip="${r.passes} of ${r.trials} found · 95% range ${pct(lo)}–${pct(hi)} · to show ≥${target * 100}% with no misses takes ${need} tries"><b class="${v === 'proven' ? 'ok' : ''}" style="width:${(prog * 100).toFixed(0)}%;background:${col}"></b></div><span class="mono" style="font-size:11.5px;color:${col}">${r.passes}/${r.trials} · ${v}</span></div>`; }).join('');
}

function evidenceSummary(results, model, target = 0.95) {   // one line: how many cells are proven, below target or need more tries
  const rows = results.filter(r => r.model_id === model && !String(r.scenario_id).includes('/c1') && r.trials > 0), n = { proven: 0, 'below target': 0, 'needs more tries': 0 };
  for (const r of rows) n[verdict(r.passes, r.trials, target)[0]]++;
  return rows.length ? `<p style="margin:0 0 10px"><b>${rows.length}</b> cells (an object kind in one light, weather or distance): <span style="color:var(--ok)">${n.proven} proven</span> · <span style="color:var(--bad)">${n['below target']} below target</span> · <span style="color:var(--amb)">${n['needs more tries']} need more tries</span>. Proving ${Math.round(target * 100)}% with no misses takes ${zeroFail(target)} tries, and most cells here have far fewer.</p>` : '';
}
// ---------- views
async function latestReplay(models) {
  const m = models.find(x => x.card?.replay); if (!m) return null;
  try { const r = await fetch('/api/blob/' + m.card.replay); if (!r.ok) return null; return { model: m, man: await r.json() }; } catch { return null; }
}
function ciRows(rows, target = .95) {   // [{label, k, n}] → bar per row: dot = measured rate, band = 95 % range
  const w = MOB() ? MW() : 640, lw = MOB() ? 150 : 210, rowh = 34, X = scale(0, 1, lw, w - 110); let g = '';
  for (const v of [0, .5, .9, 1]) g += `<line class="gd" x1="${X(v)}" x2="${X(v)}" y1="0" y2="${rows.length * rowh}"/><text x="${X(v)}" y="${rows.length * rowh + 14}" text-anchor="middle">${v * 100}%</text>`;
  rows.forEach((r, i) => { const y = i * rowh + rowh / 2; if (!r.n) { g += `<text x="${lw - 10}" y="${y + 4}" text-anchor="end" style="fill:var(--ink)">${esc(r.label)}</text><text x="${lw}" y="${y + 4}" class="dim">no such objects in the test images</text>`; return; }
    const [lo, hi] = cp(r.k, r.n), p = r.k / r.n, col = verdict(r.k, r.n, target)[1];
    g += `<text x="${lw - 10}" y="${y + 4}" text-anchor="end" style="fill:var(--ink)">${esc(r.label)}</text><line x1="${X(lo)}" x2="${X(hi)}" y1="${y}" y2="${y}" stroke="${col}" stroke-width="7" stroke-linecap="round" opacity=".35"/><circle cx="${X(p)}" cy="${y}" r="5" fill="${col}" data-tip="${r.k} of ${r.n} found · ${pct(p)} · 95% range ${pct(lo)}–${pct(hi)}"/><text x="${w - 96}" y="${y + 4}">${r.k}/${r.n}</text>`; });
  return `<svg class="ch" viewBox="0 0 ${w} ${rows.length * rowh + 20}">${g}</svg>`;
}
function overlay(f, { labels = false, minConf = 0 } = {}) {   // boxes over a replay frame: green found, red dashed missed, amber false alarm; preds below minConf are hidden, never re-scored
  const W = f.w || 800, H = f.h || 500; let g = '';
  const R = (b, col, dash, txt) => `<rect x="${b[0] * W}" y="${b[1] * H}" width="${(b[2] - b[0]) * W}" height="${(b[3] - b[1]) * H}" fill="none" stroke="${col}" stroke-width="${labels ? 2.5 : 3}" ${dash ? 'stroke-dasharray="7 5"' : ''}/>` + (labels && txt ? `<text x="${b[0] * W + 2}" y="${Math.max(12, b[1] * H - 4)}" style="fill:${col};font:600 12px var(--fm)">${esc(txt)}</text>` : '');
  for (const gt of f.gt || []) if (!gt[6]) g += R(gt.slice(1, 5), '#ff8a7a', true, `missed ${gt[0]}${gt[5] != null ? ' · ' + gt[5] + ' m' : ''}`);
  for (const p of f.pred || []) if (p[5] == null || p[5] >= minConf) g += R(p.slice(1, 5), p[6] ? '#9fd8b8' : '#f2b04d', false, `${p[6] ? '' : 'false alarm: '}${p[0]} ${Math.round(p[5] * 100)}%`);
  return `<svg class="ov" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">${g}</svg>`;
}
async function vItem(type, id) {
  const d = await api(`/items/${type}/${encodeURIComponent(id)}`); setMode(d); const x = d.item, c = x.card || {}; let extra = '';
  if (type === 'robot') extra = (c.brain ? panel('s12', 'Brain', 'What this robot thinks with and its job in a mixed fleet. Generic profile: values are assumed until measured on the robot. <a href="/system/#stack" style="color:var(--amb)">Compare all robot brains →</a>',
    `<div class="chips" style="margin-bottom:12px">${(c.brain.roles || []).map(x => `<span class="chip">${esc(x)}</span>`).join(' ')}</div><dl class="kv"><dt>compute</dt><dd>${esc(c.brain.compute_tier || '')}</dd><dt>models</dt><dd style="white-space:normal">${esc((c.brain.models || []).join(' · '))}</dd><dt>fusion</dt><dd style="white-space:normal">${esc(c.brain.fusion || '')}</dd><dt>channels</dt><dd style="white-space:normal">${esc((c.brain.channels || []).join(' · '))}</dd><dt>helps by</dt><dd style="white-space:normal">${esc(c.brain.helps_by || '')}</dd></dl>`, esc(c.brain.class || '')) : '') +
    `<div class="panel s12"><div class="hd"><h2>Sensor mounts</h2><span class="mono">side view · what each sensor can and cannot see</span></div>${sensorMount(c)}</div>`;
  if (type === 'dataset' && c.coverage) extra = `<div class="panel s6"><div class="hd"><h2>Conditions coverage</h2><span class="mono">frames</span></div>${heatmap(c.coverage.weather, c.coverage.tod, c.coverage.weather.map((_, wi) => c.coverage.tod.map((__, ti) => c.coverage.grid[ti][wi])), { title: 'frames' })}</div><div class="panel s6"><div class="hd"><h2>Class balance</h2><span class="mono">labelled instances</span></div>${barsH(Object.entries(c.classes || {}).sort((a, b) => b[1] - a[1]))}</div>`;
  if (type === 'model') { const all = (await api('/items?type=model')).items; const res = (await api('/results')).results.filter(r => r.model_id === x.id);
    const ev = c.eval || {}, rc = RECIPES.find(r => r.id === c.recipe) || (c.architecture?.family === 'RF-DETR' ? RECIPES.find(r => r.arch.toLowerCase().endsWith(c.architecture.size || 'x')) : null);
    const run = ev.run_id ? (await api('/runs/' + ev.run_id).catch(() => null))?.run : null;
    const rec = Object.entries(ev.recall || {}).filter(([, v]) => v != null).sort((a, b) => b[1] - a[1]).map(([k, v]) => [k.replace('_', ' '), v, v >= .9 ? 'var(--ok)' : v >= .6 ? C[0] : 'var(--bad)']);
    const rpFrame = (await loadReplayManifest(x))?.frames[0];
    const top = (rc ? panel('s12', 'Architecture', `${esc(c.architecture?.family || rc.arch)} ${esc(c.architecture?.size || '')}${c.architecture?.params_m ? ' · ' + c.architecture.params_m + ' M parameters' : ''}${c.architecture?.input_px ? ' · trained at ' + c.architecture.input_px + ' px' : ''}. Recipe: <a href="#/gym/recipe/${rc.id}" style="color:var(--amb)">${esc(rc.name)}</a>.`, archFlow(rc)) : '') +
      (ev.map50 != null ? panel('s12', 'Indicators', 'Beyond the headline score: is it honest about its confidence, does it hold up in bad conditions, how far does it see, what does each answer cost?', indicatorTiles(ev)) : '') +
      (run ? panel('s6', 'How it trained', 'Validation score per epoch on images it never trained on.', lineChart({ series: [{ name: 'validation score', color: C[2], pts: run.series['val/map50'] || [] }], h: 170, xlab: 'epoch', yfmt: v => v.toFixed(2) }) + `<a class="btn" href="#/run/${run.id}" style="margin-top:8px">Training run →</a>`) : '') +
      (rec.length ? panel('s6', 'What it finds', `Share of objects found in ${ev.images} test images, by class. Synthetic test score (mAP50) ${m50(ev.map50)}; ${ev.ms_per_image} ms per image on the training machine (HOST, not a robot computer).`, barsH(rec, { fmt: v => pct(v, 0) })) : '') +
      (rpFrame ? panel('s6', 'Watch it', 'Test frames with its boxes: green found, red missed, amber false alarm.', `<a class="thumb" href="#/evaluate/watch/${encodeURIComponent(x.id)}"><img src="/api/blob/${esc(rpFrame.key)}" alt="Simulated test frame with the detector's boxes">${overlay(rpFrame)}</a>`) : '') +
      (ev.range_check ? panel('s6', 'How far it sees', 'Found / tried inside the robot\'s claimed ranges (assumed until measured).', ciRows(Object.entries(ev.range_check).map(([k, v]) => ({ label: k, k: v.passes, n: v.trials })))) : '');
    extra = top + `<div class="panel s7"><div class="hd"><h2>Lineage</h2></div>${lineage(all)}</div><div class="panel s5"><div class="hd"><h2>On the robot</h2></div>${c.jetson ? `<dl class="kv"><dt>board</dt><dd>${esc(c.jetson.board)}</dd><dt>precision</dt><dd>${esc(c.jetson.precision)}</dd><dt>latency</dt><dd>${c.jetson.latency_ms} ms</dd><dt>power</dt><dd>${c.jetson.power_w} W</dd></dl>` : '<div class="empty">No target-device measurement is listed on this card</div>'}</div>` +
      (res.length ? `<div class="panel s12"><div class="hd"><h2>Benchmark evidence</h2><span class="mono">${esc(res[0].suite_id)}</span></div>${evidenceRows(res, x.id)}</div>` : ''); }
  if (type === 'scenario') { const res = (await api('/results')).results.filter(r => r.scenario_id === x.id);
    extra = `<div class="panel s12"><div class="hd"><h2>Results by model</h2><span class="mono">pass rate with 95% interval</span></div>${ciBars(res)}</div>`; }
  if (type === 'suite') extra = `<div class="panel s12"><div class="hd"><h2>Scenarios</h2></div><div class="cards">${(await api('/items?type=scenario')).items.filter(s => (c.scenarios || []).includes(s.id)).map(s => card('scenario', s)).join('')}</div><div style="margin-top:14px"><a class="btn a" href="/#analysis">Explore benchmarks</a></div></div>`;
  if (type === 'twin') extra = `<div class="panel s12"><div class="hd"><h2>Layers</h2><span class="mono">strongest first</span></div><div class="chips">${(c.layers || []).map(l => `<span class="chip">${esc(l)}</span>`).join('') || '<span class="dim">not listed</span>'}</div><div class="note">Confidential twins publish only this card and a fingerprint; their files stay on the owner's hardware, where runners test against them.</div></div>`;
  const pv = c.provenance || {};
  const rows = Object.entries(c).filter(([k, v]) => k !== 'provenance' && (typeof v !== 'object' || v === null)).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${pv[k] ? `<span title="${esc(pv[k])}" style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${LV[pv[k]] || '#949c97'};margin-right:8px"></span>` : ''}${esc(v)}${pv[k] ? ` <span class="dim mono" style="font-size:11.5px">${esc(pv[k])}</span>` : ''}</dd>`).join('');
  const pvCount = Object.values(pv).reduce((a, l) => (a[l] = (a[l] || 0) + 1, a), {});
  const pvBar = Object.keys(pvCount).length ? `<div class="legend" style="margin:0 0 14px">${Object.entries(pvCount).map(([l, n]) => `<span><i style="background:${LV[l] || '#949c97'}"></i>${n} ${esc(l)}</span>`).join('')}</div>` : '';
  return `<a class="back" href="/#registry">Registry</a><div class="eb">${esc(type)}${x.visibility === 'private' ? ' · private' : ''}</div><h1>${esc(x.name)}${type === 'model' && typeof sigTag === 'function' ? ' ' + sigTag(c.eval?.attestation, null, 'test score') : ''}</h1><p class="sub"><span class="mono dim">${esc(x.id)}</span><br>${esc(x.summary || '')}</p>
  <div class="grid g12"><div class="panel s5"><div class="hd"><h2>Card</h2><span class="mono">updated ${ago(x.updated)}</span></div>${pvBar}<dl class="kv">${rows}</dl></div>
  <div class="panel s7"><div class="hd"><h2>Use it</h2><span class="mono">python · hj client</span></div><pre>from hj import Hub
hub = Hub("https://${esc(location.host)}")
${type} = hub.get("${esc(type)}", "${esc(x.id)}")
print(${type}["card"])</pre><div style="margin-top:12px"><details><summary class="mono mut" style="cursor:pointer">Full card JSON</summary><pre style="margin-top:10px">${esc(JSON.stringify(c, null, 2))}</pre></details></div></div>${extra}</div>`;
}
function ciBars(res, w = 640) {
  if (!res.length) return '<div class="empty">No results yet</div>'; const lw = 170, rowh = 30, X = scale(0, 1, lw, w - 60); let g = '';
  for (const v of [0, .5, .9, .95, 1]) g += `<line class="gd" x1="${X(v)}" x2="${X(v)}" y1="0" y2="${res.length * rowh}"/><text x="${X(v)}" y="${res.length * rowh + 14}" text-anchor="middle">${v * 100}%</text>`;
  res.forEach((r, i) => { const [lo, hi] = cp(r.passes, r.trials), y = i * rowh + rowh / 2, p = r.passes / r.trials, col = verdict(r.passes, r.trials, .95)[1];
    g += `<text x="${lw - 10}" y="${y + 4}" text-anchor="end" style="fill:var(--ink)">${esc(r.model_id.split('/')[1])}</text><line x1="${X(lo)}" x2="${X(hi)}" y1="${y}" y2="${y}" stroke="${col}" stroke-width="6" stroke-linecap="round" opacity=".35"/><circle cx="${X(p)}" cy="${y}" r="5" fill="${col}" data-tip="${r.passes}/${r.trials} · ${pct(p)} · CI ${pct(lo)}–${pct(hi)}"/><text x="${X(hi) + 10}" y="${y + 4}">${r.trials} trials</text>`; });
  return `<svg class="ch" viewBox="0 0 ${w} ${res.length * rowh + 20}">${g}</svg>`;
}
function vDocs() {
  return `<div class="eb">Start</div><h1>Start an experiment</h1><p class="sub">A runner on your own hardware posts cards, run curves, results and machine load. Raw data, confidential twins and weights never leave it.</p>
  <div class="grid g12">${panel('s12', 'Prepare and run the experiment', 'Run this in a terminal on the machine, inside tmux so it keeps going if you disconnect. It downloads the scripts, renders training images from the simulator, trains a patrol detector, scores it and saves everything in ~/fsp-runs/. With the two export lines, curves and scores appear here live; without them everything stays on the machine.', `<pre>tmux new -s gym
export HJ_URL=https://${esc(location.host)}
export HJ_RUNNER_TOKEN='…'      # the RUNNER_TOKEN secret set in Cloudflare
curl -fsSL https://${esc(location.host)}/get/gym.sh | bash             # quick: ~10 min
curl -fsSL https://${esc(location.host)}/get/gym.sh | FULL=1 bash      # proper: ~1.5 h
curl -fsSL https://${esc(location.host)}/get/gym.sh | LONG=1 bash      # overnight: ~8–10 h
curl -fsSL https://${esc(location.host)}/get/gym.sh | FSP_FULL=1 bash  # the full run: detector, scoring, export, patrol policy, scorecard (paste again to resume)</pre>`)}
  <div class="panel s6"><div class="hd"><h2>Publish run evidence</h2><span class="mono">runner/hj.py</span></div><pre>from hj import Hub
hub = Hub("https://${esc(location.host)}", token=os.environ["HJ_RUNNER_TOKEN"])
run = hub.start_run("det-B synth→real", kind="train",
        model_id="hj/patrol-det-b", dataset_id="fsp/patrol-synth-v1",
        config=cfg)
for epoch in range(cfg["epochs"]):
    ...
    run.log(epoch, {"train/loss": loss, "val/map50": m})
run.finish(summary={"best_map50": best})</pre></div>
  <div class="panel s6"><div class="hd"><h2>Connect a compute node</h2><span class="mono">runner/hj_agent.py</span></div><pre>export HJ_URL=https://${esc(location.host)}
export HJ_RUNNER_TOKEN=…        # from your secret store
python3 runner/hj_agent.py --node dgx-a \\
        --jobs runner/jobs.json  # only these job types run</pre><div class="note">The agent calls out to the hub; nothing on the machine is exposed. It runs only the commands listed in jobs.json.</div></div>
  <div class="panel s12"><div class="hd"><h2>Card types</h2><span class="mono">docs/huggingjorge.md</span></div><div class="cards">${[['robot', 'form, size, speeds, slope limit, sensors with mount heights and fields of view, compute board, radio, battery'], ['twin', 'renderers, frame, layers, data sources and licences, classification, fingerprint'], ['scenario', 'fsp.scenario schema, placement by network reference, conditions, expected finding, pass criterion'], ['dataset', 'source (synthetic / real), renderer, frames, classes, conditions coverage grid, labels, licence, seeds'], ['model', 'family, base, adapter or quantisation, training data, scores, on-robot latency and power'], ['suite', 'scenarios, metrics, evidence targets, gate rules']].map(([t, f]) => `<div class="card" style="cursor:default"><span class="ty">${t}</span><h3 style="margin:6px 0">${t}</h3><div class="chips">${f.split(', ').map(x => `<span class="chip">${esc(x)}</span>`).join('')}</div></div>`).join('')}</div></div></div>`;
}


async function loadReplayManifest(model) {
  const key = model?.card?.replay;
  if (typeof key !== 'string' || !key) return null;
  try {
    const response = await fetch('/api/blob/' + key, { signal: AbortSignal.timeout(6000) });
    if (!response.ok) return null;
    const manifest = await response.json();
    if (!Array.isArray(manifest?.frames) || !manifest.frames.length) return null;
    const boxes = rows => Array.isArray(rows) && rows.every(box => Array.isArray(box) && typeof box[0] === 'string');
    return manifest.frames.every(frame => typeof frame?.key === 'string' && frame.key && boxes(frame.gt) && boxes(frame.pred))
      ? manifest : null;
  } catch {
    return null;
  }
}

async function defaultReplay(models) {
  const candidates = models.filter(model => model.card?.replay)
    .sort((a, b) => (Date.parse(b.updated) || 0) - (Date.parse(a.updated) || 0));
  for (const model of candidates) {
    const manifest = await loadReplayManifest(model);
    if (manifest) return { model, manifest };
  }
  return null;
}

async function vWatch(id) {
  const all = await api('/items?type=model'); setMode(all);
  const withRp = all.items.filter(m => m.card?.replay);
  let selected = id ? all.items.find(m => m.id === id) : null;
  if (id && !selected) selected = (await api('/items/model/' + encodeURIComponent(id)).catch(() => null))?.item;
  const explicitManifest = id ? await loadReplayManifest(selected) : null;
  const available = explicitManifest ? { model: selected, manifest: explicitManifest }
    : await defaultReplay(withRp.filter(model => model.id !== id));
  const options = current => withRp.length > 1 ? `<div class="chips replay-models" aria-label="Model replays">${withRp.map(x => `<a class="chip${x.id === current ? ' on' : ''}" href="#/evaluate/watch/${encodeURIComponent(x.id)}"${x.id === current ? ' aria-current="page"' : ''}>${esc(x.name || x.id)}</a>`).join(' ')}</div>` : '';
  if (!available || (id && !explicitManifest)) {
    const cardLink = selected ? `<a class="btn" href="#/item/model/${encodeURIComponent(selected.id)}">Open model card</a>` : '';
    const alternative = available ? `<a class="btn" href="#/evaluate/watch/${encodeURIComponent(available.model.id)}">View ${esc(available.model.name || available.model.id)} replay</a>` : '';
    return `${resultsSubNav('watch')}<div class="eb">Detector replay</div><h1>${id ? 'Replay unavailable' : 'Watch the model'}</h1>
      <p class="sub">${id ? `No usable replay was available for ${esc(selected?.name || id)}.` : 'No published detector replay is available here yet.'}</p>
      <div class="replay-models">${cardLink} ${alternative} <a class="btn" href="#/evidence">Browse recorded evidence</a></div>${options(id)}`;
  }
  const { model: m, manifest: man } = available;
  id = m.id;
  WATCH.frames = man.frames; WATCH.i = 0; WATCH.filter = 'all'; WATCH.conf = man.conf ?? 0.35; WATCH.cls = 'all';
  const ev = m.card.eval || {};
  const classes = [...new Set(man.frames.flatMap(f => [...(f.gt || []).map(g => g[0]), ...(f.pred || []).map(p => p[0])]))].sort();
  // round 13: detections by class, as bars — found of all labelled objects of that
  // class across these test frames. Same frames the filmstrip below plays.
  const clsCounts = classes.map(c => { const gt = man.frames.flatMap(f => f.gt || []).filter(g => g[0] === c); const found = gt.filter(g => g[6]).length;
    return [`${c.replace('_', ' ')} · ${found}/${gt.length} found`, found, found === gt.length ? '#9fd8b8' : '#ff6a2b']; });
  const clsChart = clsCounts.length ? barsH(clsCounts, { fmt: v => String(v) }) : '';
  return `${typeof resultsSubNav === 'function' ? resultsSubNav('watch') : ''}<div class="eb">Watch · ${esc(m.id)}</div><h1>What the model sees</h1><p class="sub">${man.frames.length} test frames from the robot's camera in the simulator, images the model never trained on. <b style="color:var(--mint)">Mint</b> = found, <b style="color:var(--bad)">red dashed</b> = missed, <b style="color:var(--amb)">amber</b> = false alarm. The slider below re-draws the boxes at a higher confidence; it never re-scores the model.</p>
  <div class="replay-models"><a class="btn" href="#/item/model/${encodeURIComponent(m.id)}">Model card</a>${ev.run_id ? ` <a class="btn" href="#/run/${encodeURIComponent(ev.run_id)}">Source run</a>` : ''}</div>
  ${options(id)}
  <div class="grid g12">${clsChart ? `<div class="panel s12"><div class="hd"><h2>Detections by class</h2><span class="mono">${man.frames.length} test frames</span></div><p class="how">Found of all labelled objects of that class across these test frames. Orange where it still misses some.</p>${clsChart}</div>` : ''}<div class="panel s8"><div class="player" id="pl"></div>
    <div class="pctl"><button class="btn" id="pv" aria-label="Previous frame">◀</button><button class="btn a" id="pp" aria-label="Play or pause">▶ Play</button><button class="btn" id="nx" aria-label="Next frame">▶︎▶︎</button><input type="range" id="sl" min="0" value="0" aria-label="Frame"><span class="mono" id="pn"></span>
    <select id="pf" class="btn" aria-label="Filter frames"><option value="all">all frames</option><option value="err">with mistakes</option><option value="miss">with misses</option><option value="fa">with false alarms</option><option value="person">with people</option><option value="fence_damage">with fence damage</option><option value="night">night or dusk</option></select>
    <label class="wctl">confidence ≥ <output id="cfv" for="cf">${Math.round(WATCH.conf * 100)}%</output><input type="range" id="cf" min="0" max="100" step="5" value="${Math.round(WATCH.conf * 100)}" aria-label="Minimum confidence for shown detections"></label>
    <select id="pc" class="btn" aria-label="Show only frames containing this class"><option value="all">all classes</option>${classes.map(c => `<option value="${esc(c)}">${esc(c.replace('_', ' '))}</option>`).join('')}</select></div></div>
    <div class="panel s4"><div class="hd"><h2>This frame</h2></div><div id="pi"></div></div>
    ${panel('s12', 'Model at a glance', 'Overall numbers for this model on the whole test set.', `<dl class="kv"><dt>synthetic test mAP50</dt><dd>${m50(ev.map50)} ${pendingTag(ev)}${ev.map50_ci95 ? ` <span class="dim">95% CI ${(+ev.map50_ci95[0]).toFixed(3)} to ${(+ev.map50_ci95[1]).toFixed(3)} (per-image bootstrap)</span>` : ' <span class="dim">(no interval stored with this score)</span>'}</dd><dt>test images</dt><dd>${ev.images ?? '–'} · test set <span class="mono">${esc(String(ev.test_set_sha256 || '').slice(0, 8)) || 'older script'}</span> · scorer v${scorerV(ev)}</dd><dt>speed (HOST)</dt><dd>${ev.ms_per_image ?? '–'} ms per image</dd><dt>found, by class</dt><dd style="white-space:normal">${Object.entries(ev.recall || {}).filter(([, v]) => v != null).map(([k, v]) => `${esc(k.replace('_', ' '))} ${pct(v, 0)}`).join(' · ')}</dd></dl>${ev.run_id ? `<a class="btn" href="#/run/${ev.run_id}" style="margin-top:10px">Training run →</a>` : ''}`)}</div>`;
}
const WATCH = { frames: [], i: 0, filter: 'all', conf: 0.35, cls: 'all', timer: null };
function watchList() { const f = WATCH.filter, F = WATCH.frames, cls = WATCH.cls; return F.map((x, i) => [x, i]).filter(([x]) => (cls === 'all' || x.gt.some(g => g[0] === cls) || x.pred.some(p => p[0] === cls)) && (f === 'all' || (f === 'err' && (x.misses || x.false_alarms)) || (f === 'miss' && x.misses) || (f === 'fa' && x.false_alarms) || (f === 'night' && ['night', 'dusk'].includes(x.cond?.tod)) || ((f === 'person' || f === 'fence_damage') && x.gt.some(g => g[0] === f)))).map(([, i]) => i); }
function watchShow() {
  const L = watchList(), pl = $('#pl'); if (!pl) return; const sl = $('#sl'); sl.max = Math.max(0, L.length - 1);
  if (!L.length) { pl.innerHTML = '<div class="empty">No frames match</div>'; $('#pi').innerHTML = ''; $('#pn').textContent = '0 / 0'; return; }
  WATCH.i = Math.min(WATCH.i, L.length - 1); sl.value = WATCH.i; const f = WATCH.frames[L[WATCH.i]];
  const visFA = f.pred.filter(p => !p[6] && (p[5] ?? 1) >= WATCH.conf).length;
  pl.innerHTML = `<img src="/api/blob/${esc(f.key)}" alt="Simulated robot camera frame: ${f.gt.length} objects, ${f.gt.filter(g => g[6]).length} found, ${visFA} false alarms shown at ${Math.round(WATCH.conf * 100)}% confidence">${overlay(f, { labels: true, minConf: WATCH.conf })}`; $('#pn').textContent = `${WATCH.i + 1} / ${L.length}`;
  const c = f.cond || {}; const found = f.gt.filter(g => g[6]).length;
  $('#pi').innerHTML = `<dl class="kv"><dt>site</dt><dd>${esc(c.site || '–')}</dd><dt>light</dt><dd>${esc(c.tod || '–')}</dd><dt>weather</dt><dd>${esc(c.weather || '–')}</dd><dt>found</dt><dd>${found} of ${f.gt.length}</dd><dt>false alarms</dt><dd>${visFA}${visFA !== f.false_alarms ? ` <span class="dim">(${f.false_alarms} at the scored threshold)</span>` : ''}</dd></dl>
    <div class="flist">${f.gt.map(g => `<div><i style="background:${g[6] ? '#9fd8b8' : '#ff8a7a'}"></i>${esc(g[0].replace('_', ' '))}${g[5] != null ? ` <span class="dim">${g[5]} m</span>` : ''} <span class="dim">${g[6] ? 'found' : 'missed'}</span></div>`).join('')}${f.pred.filter(p => !p[6] && (p[5] ?? 1) >= WATCH.conf).map(p => `<div><i style="background:var(--amb)"></i>${esc(p[0].replace('_', ' '))} <span class="dim">false alarm · ${Math.round(p[5] * 100)}%</span></div>`).join('')}</div>`;
}
function watchBind() {
  if (!$('#pl')) return; const step = k => { const n = watchList().length; if (!n) return; WATCH.i = (WATCH.i + k + n) % n; watchShow(); };
  const stop = () => { clearInterval(WATCH.timer); WATCH.timer = null; $('#pp').textContent = '▶ Play'; };
  $('#pv').onclick = () => { stop(); step(-1); }; $('#nx').onclick = () => { stop(); step(1); };
  $('#pp').onclick = () => { if (WATCH.timer) return stop(); WATCH.timer = setInterval(() => { if (!$('#pl')) return stop(); step(1); }, 1400); $('#pp').textContent = '❚❚ Pause'; };
  $('#sl').oninput = e => { stop(); WATCH.i = +e.target.value; watchShow(); };
  $('#pf').onchange = e => { stop(); WATCH.filter = e.target.value; WATCH.i = 0; watchShow(); };
  $('#cf').oninput = e => { WATCH.conf = +e.target.value / 100; $('#cfv').textContent = e.target.value + '%'; watchShow(); };
  $('#pc').onchange = e => { stop(); WATCH.cls = e.target.value; WATCH.i = 0; watchShow(); };
  watchShow();
}



// Results sub-nav: Evidence | Lab | Watch, inside the Results views. All three
// highlight Results in the top nav; this strip says which sub-view you are in.
const resultsSubNav = cur => `<nav class="seg" aria-label="Evidence tools">${[['evidence', 'Evidence', '#/evidence'], ['lab', 'Model Lab', '#/lab'], ['watch', 'Detector replay', '#/evaluate/watch']].map(([k, l, h]) => `<a href="${h}" class="${k === cur ? 'on' : ''}">${l}</a>`).join('')}</nav>`;
function indicatorTiles(ev) {
  const I = ev.indicators || {}, t = [];
  const tile = (v, name, how, col = 'var(--ink)') => `<div class="ind"><b style="color:${col}">${v}</b><span class="n">${name}</span><span class="h">${how}</span></div>`;
  if (I.calibration_error != null) t.push(tile((I.calibration_error * 100).toFixed(1) + ' pts', 'Calibration gap', 'When it says 80 % sure, how far from 80 % right it is. Lower is more honest.', I.calibration_error < .05 ? 'var(--ok)' : I.calibration_error < .12 ? 'var(--amb)' : 'var(--bad)'));
  if (I.robustness != null) t.push(tile(pct(I.robustness, 0), 'Robustness', `Worst condition against best${I.worst_condition ? ` (worst: ${esc(nice('x@' + I.worst_condition).replace('x · ', ''))})` : ''}. 100 % means weather and light do not matter.`, I.robustness >= .9 ? 'var(--ok)' : I.robustness >= .7 ? 'var(--amb)' : 'var(--bad)'));
  Object.entries(I.range50 || {}).slice(0, 4).forEach(([k, v]) => t.push(tile(esc(String(v).replace(/(\d+)m\+?$/, '$1 m')), 'Range · ' + esc(k.replace('_', ' ')), 'Distance at which it starts missing more than it finds.')));
  if (I.joules_per_image != null) t.push(tile(I.joules_per_image + ' J', 'Energy per image', `At ${I.avg_power_w} W on the training machine. On the robot this is the number that sets battery life.`));
  if (I.train_images) t.push(tile(fmtN(I.train_images), 'Training images', 'How much data this score cost. See Evaluate for score against data.'));
  if (ev.ms_per_image) t.push(tile(ev.ms_per_image + ' ms', 'Time per image', 'On the training machine; the robot computer will be slower.'));
  return t.length ? `<div class="inds">${t.join('')}</div>` : '<div class="empty">Appears when a run is scored with the current scoring script</div>';
}
function scaling(models) {   // score against training images, one point per scored model, only models scored on the same test images
  const ok = models.filter(m => m.card?.eval?.map50 != null && m.card.eval.indicators?.train_images && m.card.eval.test_set_sha256);
  const bySet = {}; for (const m of ok) (bySet[m.card.eval.test_set_sha256] ||= []).push(m);
  const best = Object.values(bySet).sort((x, y) => new Set(y.map(m => m.card.eval.indicators.train_images)).size - new Set(x.map(m => m.card.eval.indicators.train_images)).size || y.length - x.length)[0] || [];
  if (new Set(best.map(m => m.card.eval.indicators.train_images)).size < 3) return `<div class="empty">Needs 3 or more models trained on different amounts of data and scored on the same test images. Today the scored models either share one training size or sit on different test sets, so a curve would mislead. It appears when the data-scaling runs are done.</div>`;
  const pts = best.map((m, i) => ({ x: m.card.eval.indicators.train_images, y: m.card.eval.map50, r: 6, label: m.name, tip: `${esc(m.name)}<br>${fmtN(m.card.eval.indicators.train_images)} images · mAP50 ${m.card.eval.map50}`, color: C[i % C.length] }));
  return scatter(pts, { xlab: 'training images (log)', ylab: 'test mAP50 (one test set)', logX: true, yfmt: v => v.toFixed(2), h: 240 });
}

// ---------- recipes: what the GPU machines can train, as architectures with data, budget and the tests they must pass
const RECIPES = [
  { id: 'quick', name: 'Quick check', status: 'ready', family: 'detector', arch: 'RF-DETR nano', data: '60 scenes · 480 images', epochs: 12, time: '~10 min on a DGX Spark', env: '', why: 'Proves the whole pipeline works end to end: render, train, score, report.', evals: ['by class × light × weather', 'by distance'] },
  { id: 'full', name: 'Proper run', status: 'ready', family: 'detector', arch: 'RF-DETR small', data: '300 scenes · 2,400 images', epochs: 40, time: '~1.5 h', env: 'FULL=1', why: 'The first model worth comparing: enough data for every class and condition.', evals: ['by class × light × weather', 'by distance'] },
  { id: 'long', name: 'Overnight', status: 'ready', family: 'detector', arch: 'RF-DETR small', data: '1,500 scenes · 12,000 images', epochs: 60, time: '~8–10 h', env: 'LONG=1', why: 'The synthetic pre-train that real data will start from.', evals: ['by class × light × weather', 'by distance'] },
  { id: 'unseen', name: 'Unseen site', status: 'ready', family: 'detector', arch: 'RF-DETR small', data: '300 scenes, one site held out', epochs: 40, time: '~1.5 h', env: 'FULL=1 TEST_SITE=lab', why: 'Asks the honest question: does it work at a site it has never seen?', evals: ['unseen site', 'by distance'] },
  { id: 'real', name: 'Real fine-tune', status: 'needs data', family: 'detector', arch: 'RF-DETR small, from the overnight checkpoint', data: 'labelled frames from the real robot', epochs: 30, time: '~1 h', env: '', why: 'Compare synthetic-then-real training with real-only training on the same frozen field test.', evals: ['real test set', 'synthetic vs real-only A/B'] },
  { id: 'change', name: 'Change detection', status: 'planned', family: 'change', arch: 'Two-frame Siamese network on before/after views', data: 'before/after pairs from the simulator', epochs: 40, time: '~2 h', env: '', why: 'Finds what is new or missing since the last round: bags, open gates, fence damage.', evals: ['planted changes found', 'false changes per round'] },
  { id: 'thermal', name: 'Thermal anomaly', status: 'planned', family: 'anomaly', arch: 'Per-waypoint "map of normal" plus a small anomaly scorer', data: 'thermal frames per waypoint over days', epochs: 20, time: '~1 h', env: '', why: 'Hot spots and leaks that a person detector would never flag.', evals: ['hot spots found', 'alarms per night'] },
  { id: 'writer', name: 'Event writer', status: 'planned', family: 'vlm', arch: 'Compact vision-language model (~4B) with LoRA', data: 'frames plus sighting events', epochs: 3, time: '~6 h', env: '', why: 'Writes one short, structured report per alert: what, where, how sure.', evals: ['fields correct', 'no invented objects'] },
  { id: 'policy', name: 'Patrol policy', status: 'ready', family: 'policy', arch: 'Candidate-scoring network: copies the ground-station rule, then PPO', data: 'seeded synthetic sites, 2 to 3 rovers; camera, radar, lidar, microphones, IMU slip guard; fusion with a second-sensor rule', epochs: 300, time: '~1–2 h on CPU', env: 'PATROL=1 (ROVERS=3, MICS=1, SENSORS=camera,radar,lidar,mics)', why: 'Chooses where each rover goes next so the fence stays fresh, key spots stay watched and nobody strands; scored against the ground-station rule on sites it never saw.', evals: ['intruders found ÷ arrived, per setup', 'fence stale share', 'stuck and stranded per 6 h'] },
];
const FAM = { detector: C[0], change: C[1], anomaly: C[4], vlm: C[3], policy: C[2] };
const cmdFor = r => `curl -fsSL https://${location.host}/get/gym.sh | ${r.env ? r.env + ' ' : ''}bash`;
function archFlow(r) {   // the model as a pipeline, input to sighting
  const steps = { detector: [['Camera frame', '1280×720 RGB'], ['Backbone', 'DINOv2 vision transformer'], ['Decoder', 'DETR queries'], ['Boxes', '7 classes + confidence'], ['On the robot', 'tracker and filters'], ['Sighting', 'one event, with evidence']],
    change: [['Before + after', 'same waypoint'], ['Shared encoder', 'twin branches'], ['Difference', 'feature change map'], ['Regions', 'what changed'], ['Sighting', 'new, missing, moved']],
    anomaly: [['Thermal frame', 'per waypoint'], ['Map of normal', 'learned over days'], ['Score', 'how unusual'], ['Hot spot', 'with temperature'], ['Sighting', 'with evidence']],
    vlm: [['Alert + frames', 'from the detector'], ['Vision encoder', 'image tokens'], ['Language model', '~4B, LoRA-tuned'], ['Structured event', 'what · where · how sure'], ['Operator', 'reads one line']],
    policy: [['Fleet state', 'positions, battery, freshness'], ['Policy', 'trained in simulation'], ['Assignments', 'who goes where'], ['Navigation', 'deterministic, safe'], ['Coverage', 'measured per segment']] }[r.family];
  return `<ol class="recipe-flow">${steps.map(([name, detail], i) => `<li${i === 1 || (r.family === 'detector' && i === 2) ? ' class="recipe-trained"' : ''}>
    <strong>${esc(name)}</strong><span>${esc(detail)}</span></li>`).join('')}</ol>`;
}
const recStatus = s => `<span class="mono" style="font-size:11.5px;color:${s === 'ready' ? 'var(--ok)' : s === 'planned' ? 'var(--dim)' : 'var(--amb)'}">● ${s}</span>`;
function recipeCard(r) { return `<a class="card" href="#/gym/recipe/${r.id}" style="border-top:2px solid ${FAM[r.family]}"><div class="t"><b>${esc(r.name)}</b>${recStatus(r.status)}</div><div class="mut" style="font-size:12px;margin:4px 0 8px">${esc(r.arch)}</div><div class="mono" style="font-size:11.5px;color:var(--dim)">${esc(r.data)} · ${esc(r.time)}</div></a>`; }
function gymChart(series, label, lo, hi) {
  const rows = (series || []).map(p => [+p[0], +p[1]]).filter(p => Number.isFinite(p[1]));
  if (rows.length < 2) return '';
  const W = 640, H = 180, L = 44, R = 12, T = 16, B = 28;
  const x0 = rows[0][0], x1 = rows[rows.length - 1][0];
  const X = v => L + (rows.length === 1 ? (W - L - R) / 2 : ((v - x0) / (x1 - x0 || 1)) * (W - L - R));
  const Y = v => T + (H - T - B) - ((Math.max(lo, Math.min(hi, v)) - lo) / (hi - lo || 1)) * (H - T - B);
  const ticks = [lo, (lo + hi) / 2, hi].map(t => `<line x1="${L}" x2="${W - R}" y1="${Y(t)}" y2="${Y(t)}" stroke="var(--line)"/><text x="2" y="${Y(t) + 4}" fill="var(--body)" font-size="12">${t}</text>`).join('');
  const d = rows.map((p, i) => (i ? 'L' : 'M') + X(p[0]).toFixed(1) + ' ' + Y(p[1]).toFixed(1)).join(' ');
  return `<svg class="ds-ch" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}"><g>${ticks}</g><path d="${d}" fill="none" stroke="var(--sig)" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
}
async function nxGym() {
  const d = await api('/summary'); setMode(d);
  const pipes = (d.runs || []).filter(r => r.kind === 'pipeline').sort((a, b) => Date.parse(b.started) - Date.parse(a.started));
  const current = pipes.find(r => (r.live_status || r.status) === 'running') || pipes[0];
  const full = current ? (await api('/runs/' + encodeURIComponent(current.id)).catch(() => null))?.run : null;
  const run = full || current;
  const series = (run && run.series) || {};
  const learned = gymChart(series['val/learned'], 'Validation finds', 0, 1);
  const rule = gymChart(series['val/rule'], 'Loop on the same check', 0, 1);
  const mix = gymChart(series.detect_rate, 'Training mix finds', 0, 1);
  const iter = run && run.live_iter != null ? run.live_iter : '–';
  const total = run && run.live_iters_total != null ? run.live_iters_total : '–';
  const ready = RECIPES.filter(r => r.status === 'ready').length;
  return `<section class="v4-hero nx-hero"><p class="v4-runline">Gym · SIM</p><h1>${iter}<span style="font-size:.4em;color:var(--mut)"> / ${total}</span></h1><p class="v4-lede">${run ? esc(run.name || run.id) : 'No run'} · this night trains the response head. Movement stays the loop. The score is eyes within 30 seconds, then how fast that brain lands on the next site. The flat pair below is the old check.</p></section>
    <section class="v4-sec v4-split"><div><h2>The check</h2>${learned || '<p class="v4-empty">No validation series yet.</p>'}</div><div><h2>The loop</h2>${rule || ''}</div></section>
    <section class="v4-sec"><h2>Training mix</h2><p class="v4-foot">Finds inside the changing training scenarios. Not a result.</p>${mix || '<p class="v4-empty">No training series yet.</p>'}</section>
    <section class="v4-sec"><h2>${ready} recipes ready</h2><div class="grid g12" style="grid-template-columns:repeat(auto-fill,minmax(240px,1fr))">${RECIPES.map(recipeCard).join('')}</div></section>`;
}


async function vRecipe(id) {
  const r = RECIPES.find(x => x.id === id); if (!r) return '<div class="empty">No such recipe</div>';
  const ms = (await api('/items?type=model')).items.filter(m => (m.card?.recipe === r.id) || (r.family === 'detector' && m.card?.architecture?.family === 'RF-DETR' && (m.card?.architecture?.size || '').length && r.arch.toLowerCase().includes(m.card.architecture.size)));
  return `<a class="back" href="#/gym">Runs</a><div class="eb">Recipe · ${esc(r.family)}</div><h1>${esc(r.name)}</h1><p class="sub">${esc(r.why)}</p>
  <div class="kpis"><div class="kpi"><b style="font-size:15px">${esc(r.arch)}</b><span>architecture</span></div><div class="kpi"><b style="font-size:15px">${esc(r.data)}</b><span>data</span></div><div class="kpi"><b>${r.epochs ?? '–'}</b><span>epochs</span></div><div class="kpi"><b style="font-size:15px">${esc(r.time)}</b><span>time</span></div><div class="kpi"><b style="font-size:15px">${recStatus(r.status)}</b><span>status</span></div><div class="kpi"><b>${ms.length}</b><span>models made</span></div></div>
  <div class="grid g12">${panel('s12', 'How the model works', 'From what the robot senses to the event an operator reads. The highlighted boxes are what this recipe trains.', archFlow(r))}
  ${panel('s6', 'Run it', r.status === 'ready' ? 'Paste on the GPU machine inside tmux. With HJ_URL and HJ_RUNNER_TOKEN exported, it reports here live.' : r.status === 'needs data' ? 'Waits for labelled frames from the real robot and the owner\'s approval to use them.' : 'Not built yet. The architecture and tests are set; the training script comes next.',
    r.status === 'ready' ? `<pre id="cmd-${r.id}">${esc(cmdFor(r))}</pre><button class="btn a" onclick="navigator.clipboard&&navigator.clipboard.writeText(document.getElementById('cmd-${r.id}').textContent);this.textContent='Copied'">Copy command</button>` : '<div class="empty">Not runnable yet</div>')}
  ${panel('s6', 'Tests it must pass', 'These are the intended evaluations. Match the frozen test and scorer before comparing results.', `<ul class="plain">${r.evals.map(e => `<li>${esc(e)}</li>`).join('')}</ul><a class="btn" href="#/evaluate" style="margin-top:8px">Leaderboards →</a>`)}
  ${ms.length ? panel('s12', 'Models from this recipe', '', `<div class="cards">${ms.map(m => card('model', m)).join('')}</div>`) : ''}</div>`;
}
function fitCharts(root) {
  root.querySelectorAll('svg.ch, svg.vz, svg.rp-svg, .rp-card svg[viewBox], .panel svg[viewBox]').forEach(s => {
    if (s.classList.contains('ov') || s.classList.contains('ill') || s.closest('.thumb')) return;
    const w = s.viewBox?.baseVal?.width; if (w > 0) s.style.maxWidth = w + 'px';
  });
}

// ---------- router
// Renders overlap: the 20 s refresh and a hashchange navigation each await slow
// API calls, and whichever resolves last used to win — so a refresh that started
// on the parent page could resolve after the navigation to a child run and paint
// the parent view back over it (the header pill had already flipped to the
// child's Live, because vRun sets the badge while its slow fetches are still
// running). A render owns the page only if the hash is unchanged since it
// started and no newer render has begun; otherwise it returns without touching
// the DOM. A navigation also drops the API cache, so the new page never paints
// from another run's cached responses.
let RENDER_SEQ = 0;
async function render(top = true) {
  const seq = ++RENDER_SEQ;
  const h0 = location.hash;
  if (top) for (const k in cache) delete cache[k];
  const [a, ...rest] = location.hash.slice(2).split('/').map(segment => {
    try { return decodeURIComponent(segment); } catch { return segment; }
  });
  const app = $('#app');
  // Hub pages use the same destinations as the public Observatory.
  const TAB = { '': 'gym', command: 'gym', evidence: 'record', data: 'data', robots: 'data', item: 'lab', explore: 'record', evaluate: 'record', compare: 'record', results: 'record', bench: 'record', watch: 'record', lab: 'lab', runs: 'runs', gym: 'gym', train: 'gym', machines: 'gym', compute: 'gym', overview: 'gym', run: 'runs', story: 'tonight', field: 'field', start: 'gym', docs: 'gym' };
  const tab = TAB[a] ?? '';
  if (typeof window.FSP?.setNav === 'function') window.FSP.setNav(tab);
  try {
    let html;
    // one structure: Run (tonight and any run's page), Evidence (every number, one way), Runs (every run, one table). Older
    // addresses land on the page that now holds their content. Canonical routes are #/evidence, #/lab, #/runs, #/field
    // and #/run/<id>. The pre-redesign views (vCompare, vBench, vEvaluate, vMachines, vExplore, vTrain, vDashboard,
    // vRuns, vCompute, vPipeline, howWeEvaluate, resShell, runsTable) were deleted in the hub visual overhaul; their
    // routes still redirect below, so old links and bookmarks keep working.
    const R = { robots: '#/data', explore: '#/evidence', compare: '#/evidence', results: '#/evidence', bench: '#/evidence', watch: '#/evaluate/watch', train: '#/gym', machines: '#/gym', compute: '#/gym', overview: '#/gym', next: '#/', docs: '#/start' };
    if (R[a]) { location.replace(R[a]); return; }
    if (a === 'evaluate' && rest[0] !== 'watch') { location.replace('#/evidence'); return; }
    if (!a || a === 'command') html = await commandRoom();
    else if (a === 'evidence') html = await nxEvidence() + await evPictures();
    else if (a === 'data') html = await nxData();
    else if (a === 'lab') html = await nxLab();
    else if (a === 'runs') html = await nxRuns();
    else if (a === 'gym') html = rest[0] === 'recipe' ? await vRecipe(rest[1]) : await nxGym();
    else if (a === 'field') html = await nxFieldStatus();
    else if (a === 'story') { location.replace('/story/'); return; }
    else if (a === 'item') html = await vItem(rest[0], rest.slice(1).join('/'));
    else if (a === 'run') html = await vRun(rest[0]);
    else if (a === 'evaluate') html = rest[0] === 'watch' ? await vWatch(rest.slice(1).join('/')) : '<div class="empty">Not found</div>';
    else if (a === 'start') html = vDocs();
    else html = '<div class="empty">Not found</div>';
    if (location.hash !== h0 || seq !== RENDER_SEQ) return;   // superseded: a newer navigation or refresh owns the page now
    if (WATCH.timer) { clearInterval(WATCH.timer); WATCH.timer = null; }
    const openF = top ? null : [...app.querySelectorAll('details.fold')].map(d => d.open);   // keep folds as the reader left them on a refresh
    const kept = !top && typeof storyMorph === 'function' && storyMorph(app, html);   // the story page swaps only what changed, so the 20 s refresh never jumps
    if (!kept) { app.innerHTML = html; if (typeof storyIntro === 'function') storyIntro(app); } fitCharts(app); if (!kept && openF) app.querySelectorAll('details.fold').forEach((d, i) => { if (openF[i] != null) d.open = openF[i]; }); if (top) { window.scrollTo(0, 0); app.classList.remove('fade'); void app.offsetWidth; app.classList.add('fade'); } if (a === 'evaluate' && rest[0] === 'watch') watchBind(); if (a === 'lab' && typeof labBind === 'function') labBind(); if (a === 'runs' && typeof runsBind === 'function') runsBind();
    const q = $('#q'); if (q) q.oninput = e => { sessionStorage.setItem('hjq', e.target.value); const pos = e.target.selectionStart; render(false).then(() => { const n = $('#q'); n.focus(); n.setSelectionRange(pos, pos); }); };
  } catch (e) { if (location.hash !== h0 || seq !== RENDER_SEQ) return; app.innerHTML = `<div class="empty" role="alert">Could not load the hub: ${esc(e.message)}. <button class="btn" onclick="location.reload()">Retry</button></div>`; }
}
addEventListener('hashchange', () => render(true));
// Boot watchdog: if the first render has not replaced the compact loader within 10 s
// (API unreachable, or a fetch that never settles), say so instead of spinning forever.
// render()'s own catch handles a fast failure; this covers a hung one. A later
// successful render replaces this message, so it never sticks around wrongly.
setTimeout(() => { const b = document.querySelector('#boot'); if (b) b.outerHTML = `<div class="empty" role="alert">Could not reach the training machine — the hub API did not answer. Check the connection, then <button class="btn" onclick="location.reload()">retry</button>. The API itself is at <a href="/api/summary">/api/summary</a>.</div>`; }, 10000);
render(true);
let TICK = 0;   // a running run page refreshes every 20 s, everything else every 60 s.
// The 60 s tick used to cover only home, run and runs: Lab, Evidence, Field and
// Story sat stale until the reader navigated away. They refresh with the rest now
// (render(false) keeps the scroll; the story swaps only what changed). Watch
// refreshes only while paused or stopped — a refresh mid-play would restart it.
setInterval(() => { TICK++; const h = location.hash, run = h.startsWith('#/run/');
  const watchPlaying = h.startsWith('#/evaluate/watch') && WATCH.timer;
  const command = !h.slice(2) || h === '#/command';
  const refreshable = command || run || h === '#/runs' || h === '#/lab' || h === '#/evidence' || h === '#/field' || h === '#/story' || h.startsWith('#/evaluate/watch');
  if (command && !LIVE) return;
  if ((run && LIVE) || (TICK % 3 === 0 && refreshable && !watchPlaying)) { for (const k in cache) delete cache[k]; if (!document.hidden) render(false); } }, 20000);
