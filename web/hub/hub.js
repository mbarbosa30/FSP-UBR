'use strict';
// huggingJorge hub: a small hash-routed app over /api/*. No dependencies; charts are hand-drawn SVG.
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const C = ['#2f5fd0', '#c4691b', '#2a8c82', '#7b5cc4', '#b8453a', '#7a8a2e', '#4a90b8', '#b5527f'];   // light theme: one accent blue, warm secondary, colourblind-safe
const LV = { measured: '#2e7d4f', derived: '#2f78c4', mapped: '#7b5cc4', assumed: '#b7791f', simulated: '#7a8086', decided: '#3d4247' };
const TYPES = { robot: 'Robots', twin: 'Twins', scenario: 'Scenarios', dataset: 'Datasets', model: 'Models', suite: 'Suites' };
const fmtN = n => n == null ? '–' : n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e4 ? Math.round(n / 1e3) + 'k' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'k' : String(+(+n).toFixed(3));
const pct = (v, d = 1) => v == null ? '–' : (v * 100).toFixed(d) + '%';
const ago = t => { const s = (Date.now() - Date.parse(t)) / 1e3; return s < 90 ? 'now' : s < 5400 ? Math.round(s / 60) + ' min ago' : s < 172800 ? Math.round(s / 3600) + ' h ago' : Math.round(s / 86400) + ' d ago'; };
const dur = (a, b) => { const h = ((b ? Date.parse(b) : Date.now()) - Date.parse(a)) / 3600e3; return h < 1 ? Math.round(h * 60) + ' min' : h.toFixed(1) + ' h'; };
const link = (type, id, label) => `<a href="#/item/${type}/${encodeURIComponent(id)}" style="color:var(--ink);border-bottom:1px dotted var(--line2)">${esc(label || id)}</a>`;

// ---------- api
const cache = {};
async function api(p) { if (cache[p]) return cache[p]; const r = await fetch('/api' + p); if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || r.status); const j = await r.json(); return (cache[p] = j); }
function setMode(d) { const b = $('#mode'); if (d.demo) { b.className = 'badge demo'; b.textContent = 'Demo data'; b.title = 'No measurements yet: showing public-safe demo data'; } else { b.className = 'badge live'; b.textContent = 'Live'; b.title = 'Connected to the registry database'; } }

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
    cols.forEach((c, j) => { const v = grid[i][j], a = 0.12 + 0.88 * v / max; g += `<rect x="${lw + j * cell + 1}" y="${y + 1}" width="${cell - 2}" height="${cell * 0.42 - 2}" rx="4" fill="#b7791f" opacity="${a.toFixed(2)}" data-tip="${esc(title)} ${esc(r)} · ${esc(c)}: ${esc(fmt(v))}"/><text x="${lw + j * cell + cell / 2}" y="${y + cell * 0.21 + 4}" text-anchor="middle" style="fill:${a > 0.55 ? '#ffffff' : 'var(--ink)'}">${esc(fmt(v))}</text>`; }); });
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
const card = (type, x) => `<a class="card" href="#/item/${type}/${encodeURIComponent(x.id)}"><span class="ty">${esc(type)}</span><h3>${esc(x.name)}</h3><span class="id">${esc(x.id)}</span><p>${esc(x.summary || '')}</p><div class="chips">${chipsFor(type, x).join('')}</div></a>`;
function chipsFor(type, x) { const c = x.card || {}, o = []; if (x.visibility === 'private') o.push('<span class="chip priv">private</span>');
  const na = Object.values(c.provenance || {}).filter(l => l === 'assumed').length; if (na) o.push(`<span class="chip" style="color:#b7791f">${na} assumed</span>`);
  if (type === 'dataset') { o.push(`<span class="chip">${fmtN(c.frames)} frames</span>`); if (c.source) o.push(`<span class="chip">${esc(c.source)}</span>`); if (c.size_gb) o.push(`<span class="chip">${c.size_gb} GB</span>`); }
  if (type === 'model') { if (c.family) o.push(`<span class="chip">${esc(c.family)}</span>`); const mv = c.map50 ?? c.eval?.map50; if (mv != null) { const e = c.eval || {}; o.push(`<span class="chip" title="Scores on different test sets or scorer versions are not comparable.">sim mAP50 ${m50(mv)}${e.images ? ' · ' + fmtN(e.images) + ' img' : ''}${e.test_set_sha256 ? ' · test ' + String(e.test_set_sha256).slice(0, 8) : ' · test unknown'}${(e.scorer_version ?? e.scorer?.version) != null ? ' · scorer v' + (e.scorer_version ?? e.scorer.version) : ''}</span>`); if (e.map50 != null) o.push(pendingTag(e).replace('class="lab warn"', 'class="chip lab warn"')); } if (c.jetson) o.push(`<span class="chip">${c.jetson.latency_ms} ms ${esc(c.jetson.precision)}</span>`); }
  if (type === 'robot') { o.push(`<span class="chip">${esc(c.form)}</span>`); o.push(`<span class="chip">${(c.sensors || []).length} sensors</span>`); }
  if (type === 'twin') (c.renderer || []).forEach(r => o.push(`<span class="chip">${esc(r)}</span>`));
  if (type === 'scenario') o.push(`<span class="chip">${esc(c.expected_finding || '')}</span>`);
  if (type === 'suite') o.push(`<span class="chip">${(c.scenarios || []).length} scenarios</span>`);
  if ((type === 'suite' && x.id === 'fsp/patrol-sim') || (type === 'model' && c.eval?.suite === 'fsp/patrol-sim')) o.push(ASSUMED_TAG.replace('class="lab warn"', 'class="chip lab warn"'));
  return o; }
const statusEl = s => `<span class="st ${esc(s)}">${esc(s)}</span>`;
function runResult(r) {   // the one number that says how a run went, by kind
  const S = r.summary || {};
  if (r.kind === 'pipeline') { const st = Object.values(S.stages || {}), done = st.filter(x => ['done', 'skipped'].includes(x.status)).length; return st.length ? `${done} of ${(r.config?.stages || st).length} stages` : '–'; }
  if (S.test_map50 != null) return `mAP50 ${m50(S.test_map50)}` + (S.delta_vs_parent_map50 != null ? ` <span style="color:${S.delta_vs_parent_map50 >= 0 ? 'var(--ok)' : 'var(--bad)'}">${S.delta_vs_parent_map50 >= 0 ? '+' : '−'}${Math.abs(S.delta_vs_parent_map50 * 100).toFixed(1)} pts</span>` : '');
  if (S.audio?.pooled?.macro_f1 != null) return `F1 ${S.audio.pooled.macro_f1.toFixed(2)}`;
  if (S.detect_rate != null) return `${pct(S.detect_rate, 0)} found` + (S.baseline_detect_rate != null ? ` <span class="dim">(rule ${pct(S.baseline_detect_rate, 0)})</span>` : '');
  if (S.kind === 'specs') return 'hardware sweep';
  if (S.kind === 'field_check') return 'robot comparison';
  if (S.zoo) return 'strategy study';
  if (S.best_map50 != null && S.epochs_done !== 0) return `val mAP50 ${m50(S.best_map50)}`;
  return '–';
}
function runsTable(runs, d) {
  const took = r => { const ms = (r.ended ? Date.parse(r.ended) : Date.now()) - Date.parse(r.started); return r.ended && ms < 60e3 ? '–' : dur(r.started, r.ended); };
  return `<div class="tw"><table class="runs"><tr><th>Run</th><th>Status</th><th>Result</th><th>Started</th><th>Took</th></tr>${runs.map(r => `<tr class="row" onclick="location.hash='#/run/${r.id}'"><td><a href="#/run/${r.id}" class="rn">${esc(r.name)}</a><div class="dim mono" style="font-size:12px">${esc(r.id)}</div></td><td>${statusEl(r.status)}</td><td class="mono">${runResult(r)}</td><td class="mut">${ago(r.started)}</td><td class="mono mut">${took(r)}</td></tr>`).join('')}</table></div>`;
}
function computeTimeline(tel, nodes, runs, key = 'gpu_util', h = 200, w = 640) {
  if (!tel.length) return `<div class="empty">No machine is reporting right now.</div>`;
  const series = nodes.map((n, i) => ({ name: n.name || n.id, color: C[i + 1], pts: tel.filter(s => s.node === n.id && s[key] != null).map(s => [Date.parse(s.t), s[key]]) }));
  const runCol = {}; runs.forEach((r, i) => runCol[r.id] = C[(i + 2) % C.length]);
  const bands = runs.filter(r => r.started).map(r => ({ x0: Date.parse(r.started), x1: r.ended ? Date.parse(r.ended) : Date.now(), color: runCol[r.id], label: `${r.name} on ${r.node}` }));
  const ts = tel.map(x => Date.parse(x.t)), span = ts.length ? Math.max(...ts) - Math.min(...ts) : 0;
  const fmtT = v => { const d = new Date(v); return d.getHours().toString().padStart(2, '0') + ':' + (span < 6 * 3600e3 ? d.getMinutes().toString().padStart(2, '0') : '00'); };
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
async function vDashboard(pipe = '') {
  const d = await api('/summary'); setMode(d);
  const byNew = (a, b) => Date.parse(b.updated || 0) - Date.parse(a.updated || 0);
  const models = d.items.filter(i => i.type === 'model').sort(byNew);
  const dets = models.filter(m => m.card?.eval?.map50 != null);   // detectors only: the audio model has its own scores
  const evm = d.runs.map(r => dets.find(m => m.card.eval.run_id === r.id)).find(Boolean) || dets[0]; const ev = evm?.card?.eval;
  const recall = ev?.recall ? Object.entries(ev.recall).filter(([, v]) => v != null).sort((a, b) => b[1] - a[1]).map(([k, v]) => [k.replace('_', ' '), v, v >= .9 ? 'var(--ok)' : v >= .6 ? C[0] : 'var(--bad)']) : [];
  const rc = ev?.range_check ? Object.entries(ev.range_check) : [];
  const pipes = d.runs.filter(r => r.kind === 'pipeline'), cur = pipes.find(r => r.status === 'running') || pipes[0];
  let hero = `<section class="hero"><div class="hero-top"><div><p class="hero-k">No full run yet</p><h1>Where everything stands</h1><p class="hero-meta">Start one from a GPU machine with one line.</p></div><a class="btn pri" href="#/start">Start a run</a></div></section>`;
  if (cur && typeof rpData === 'function') {
    const r = (await api('/runs/' + cur.id)).run, D = await rpData(r); rpTimeline(D);   // the timeline works out the expected finish
    const live = r.status === 'running', [t0, t1] = rpSpan(r), st = r.summary?.stages || {}, order = r.config?.stages || Object.keys(RP_STAGES);
    const now = order.find(k => st[k]?.status === 'running'), done = order.filter(k => ['done', 'skipped'].includes(st[k]?.status)).length;
    hero = `<section class="hero"><div class="hero-top"><div>
        <p class="hero-k"><span class="rp-state ${live ? 'live' : r.status}">${live ? 'Training now' : r.status === 'done' ? 'Finished' : esc(r.status)}</span></p>
        <h1>${esc(r.name)}</h1>
        <p class="hero-meta">${done} of ${order.length} stages${now ? ` · now ${esc((RP_STAGES[now] || now).toLowerCase())}` : ''} · ${rpDur(t1 - t0)} so far${D.eta ? ` · done around ${rpTime(D.eta)} UTC` : ''}</p></div>
      <a class="btn pri" href="#/run/${r.id}">Open the run</a></div>${rpInstruments(D)}</section>`;
  }
  return `${hero}
  <section class="sec"><div class="sec-h"><h2>The path every model takes</h2><p>From simulator images to a robot in the field. Each step links to its detail.</p></div>${pipe}</section>
  <section class="sec"><div class="sec-h"><h2>The latest detector</h2><p>${ev ? `${esc(evm.id)}, scored on ${ev.images} simulated test images (mAP50 ${m50(ev.map50)}).` : 'Appears once a model is scored.'} <a href="#/evaluate">All results</a></p></div>
  <div class="grid g12">
    ${panel('s6', 'What it finds', 'Share of objects found in the test images, by kind. Green from 90 %, amber from 60 %.', recall.length ? barsH(recall, { w: 520, fmt: v => pct(v, 0) }) : '<div class="empty">Appears after a run is scored</div>')}
    ${panel('s6', 'How far it sees', 'Found against tried at the robot\'s claimed ranges (30 m by day, 15 m at night, assumed until measured). Bars: the 95 % range of the true rate.', rc.length ? ciRows(rc.map(([k, v]) => ({ label: k, k: v.passes, n: v.trials }))) : '<div class="empty">Appears after a run is scored</div>')}
  </div></section>
  <section class="sec"><div class="sec-h"><h2>Recent runs</h2><p>Every training or test run, newest first. <a href="#/gym">All runs</a></p></div>${runsTable(d.runs.slice(0, 6))}</section>
  <section class="sec"><div class="sec-h"><h2>Machine load</h2><p>How busy each GPU machine was over the last 72 hours; shaded bands are runs. <a href="#/machines">Machines</a></p></div><div class="panel">${computeTimeline(d.telemetry, d.nodes, d.runs, 'gpu_util', 200, 1150)}</div></section>`;
}
function ciRows(rows, target = .95) {   // [{label, k, n}] → bar per row: dot = measured rate, band = 95 % range
  const w = MOB() ? MW() : 640, lw = MOB() ? 150 : 210, rowh = 34, X = scale(0, 1, lw, w - 110); let g = '';
  for (const v of [0, .5, .9, 1]) g += `<line class="gd" x1="${X(v)}" x2="${X(v)}" y1="0" y2="${rows.length * rowh}"/><text x="${X(v)}" y="${rows.length * rowh + 14}" text-anchor="middle">${v * 100}%</text>`;
  rows.forEach((r, i) => { const y = i * rowh + rowh / 2; if (!r.n) { g += `<text x="${lw - 10}" y="${y + 4}" text-anchor="end" style="fill:var(--ink)">${esc(r.label)}</text><text x="${lw}" y="${y + 4}" class="dim">no such objects in the test images</text>`; return; }
    const [lo, hi] = cp(r.k, r.n), p = r.k / r.n, col = verdict(r.k, r.n, target)[1];
    g += `<text x="${lw - 10}" y="${y + 4}" text-anchor="end" style="fill:var(--ink)">${esc(r.label)}</text><line x1="${X(lo)}" x2="${X(hi)}" y1="${y}" y2="${y}" stroke="${col}" stroke-width="7" stroke-linecap="round" opacity=".35"/><circle cx="${X(p)}" cy="${y}" r="5" fill="${col}" data-tip="${r.k} of ${r.n} found · ${pct(p)} · 95% range ${pct(lo)}–${pct(hi)}"/><text x="${w - 96}" y="${y + 4}">${r.k}/${r.n}</text>`; });
  return `<svg class="ch" viewBox="0 0 ${w} ${rows.length * rowh + 20}">${g}</svg>`;
}
function overlay(f, { labels = false } = {}) {   // boxes over a replay frame: green found, red dashed missed, amber false alarm
  const W = f.w || 800, H = f.h || 500; let g = '';
  const R = (b, col, dash, txt) => `<rect x="${b[0] * W}" y="${b[1] * H}" width="${(b[2] - b[0]) * W}" height="${(b[3] - b[1]) * H}" fill="none" stroke="${col}" stroke-width="${labels ? 2.5 : 3}" ${dash ? 'stroke-dasharray="7 5"' : ''}/>` + (labels && txt ? `<text x="${b[0] * W + 2}" y="${Math.max(12, b[1] * H - 4)}" style="fill:${col};font:600 12px var(--fm)">${esc(txt)}</text>` : '');
  for (const gt of f.gt || []) if (!gt[6]) g += R(gt.slice(1, 5), '#b8453a', true, `missed ${gt[0]}${gt[5] != null ? ' · ' + gt[5] + ' m' : ''}`);
  for (const p of f.pred || []) g += R(p.slice(1, 5), p[6] ? '#2e7d4f' : '#b7791f', false, `${p[6] ? '' : 'false alarm: '}${p[0]} ${Math.round(p[5] * 100)}%`);
  return `<svg class="ov" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">${g}</svg>`;
}
async function vExplore(type) {
  const d = await api('/items'); setMode(d); const q = (sessionStorage.getItem('hjq') || '').toLowerCase();
  const list = d.items.filter(i => (!type || i.type === type) && (!q || (i.name + i.id + (i.summary || '')).toLowerCase().includes(q)));
  return `<div class="eb">Explore</div><h1>${type ? TYPES[type] : 'Everything on the hub'}</h1><p class="sub">Cards describe each piece in a standard way, so a model can be matched to a robot, trained on a dataset and tested against a suite.</p>
  <div class="seg"><a href="#/explore" class="${!type ? 'on' : ''}">All · ${d.items.length}</a>${Object.entries(TYPES).map(([k, v]) => `<a href="#/explore/${k}" class="${type === k ? 'on' : ''}">${v} · ${d.items.filter(i => i.type === k).length}</a>`).join('')}</div>
  <input class="q" id="q" placeholder="Search cards…" value="${esc(q)}"><div class="cards">${list.map(x => card(x.type, x)).join('') || '<div class="empty">Nothing matches</div>'}</div>`;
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
    let rpFrame = null; if (c.replay) { try { rpFrame = (await (await fetch('/api/blob/' + c.replay)).json()).frames?.[0]; } catch {} }
    const top = (rc ? panel('s12', 'Architecture', `${esc(c.architecture?.family || rc.arch)} ${esc(c.architecture?.size || '')}${c.architecture?.params_m ? ' · ' + c.architecture.params_m + ' M parameters' : ''}${c.architecture?.input_px ? ' · trained at ' + c.architecture.input_px + ' px' : ''}. Recipe: <a href="#/gym/recipe/${rc.id}" style="color:var(--amb)">${esc(rc.name)}</a>.`, archFlow(rc)) : '') +
      (ev.map50 != null ? panel('s12', 'Indicators', 'Beyond the headline score: is it honest about its confidence, does it hold up in bad conditions, how far does it see, what does each answer cost?', indicatorTiles(ev)) : '') +
      (run ? panel('s6', 'How it trained', 'Validation score per epoch on images it never trained on.', lineChart({ series: [{ name: 'validation score', color: C[2], pts: run.series['val/map50'] || [] }], h: 170, xlab: 'epoch', yfmt: v => v.toFixed(2) }) + `<a class="btn" href="#/run/${run.id}" style="margin-top:8px">Training run →</a>`) : '') +
      (rec.length ? panel('s6', 'What it finds', `Share of objects found in ${ev.images} test images, by class. Synthetic test score (mAP50) ${m50(ev.map50)}; ${ev.ms_per_image} ms per image on the training machine (HOST, not a robot computer).`, barsH(rec, { fmt: v => pct(v, 0) })) : '') +
      (rpFrame ? panel('s6', 'Watch it', 'Test frames with its boxes: green found, red missed, amber false alarm.', `<a class="thumb" href="#/evaluate/watch/${encodeURIComponent(x.id)}"><img src="/api/blob/${esc(rpFrame.key)}" alt="Simulated test frame with the detector's boxes">${overlay(rpFrame)}</a>`) : '') +
      (ev.range_check ? panel('s6', 'How far it sees', 'Found / tried inside the robot\'s claimed ranges (assumed until measured).', ciRows(Object.entries(ev.range_check).map(([k, v]) => ({ label: k, k: v.passes, n: v.trials })))) : '');
    extra = top + `<div class="panel s7"><div class="hd"><h2>Lineage</h2></div>${lineage(all)}</div><div class="panel s5"><div class="hd"><h2>On the robot</h2></div>${c.jetson ? `<dl class="kv"><dt>board</dt><dd>${esc(c.jetson.board)}</dd><dt>precision</dt><dd>${esc(c.jetson.precision)}</dd><dt>latency</dt><dd>${c.jetson.latency_ms} ms</dd><dt>power</dt><dd>${c.jetson.power_w} W</dd></dl>` : '<div class="empty">No on-robot build measured yet</div>'}</div>` +
      (res.length ? `<div class="panel s12"><div class="hd"><h2>Benchmark evidence</h2><span class="mono">${esc(res[0].suite_id)}</span></div>${evidenceRows(res, x.id)}</div>` : ''); }
  if (type === 'scenario') { const res = (await api('/results')).results.filter(r => r.scenario_id === x.id);
    extra = `<div class="panel s12"><div class="hd"><h2>Results by model</h2><span class="mono">pass rate with 95% interval</span></div>${ciBars(res)}</div>`; }
  if (type === 'suite') extra = `<div class="panel s12"><div class="hd"><h2>Scenarios</h2></div><div class="cards">${(await api('/items?type=scenario')).items.filter(s => (c.scenarios || []).includes(s.id)).map(s => card('scenario', s)).join('')}</div><div style="margin-top:14px"><a class="btn a" href="#/evaluate/${x.id}">Open leaderboard →</a></div></div>`;
  if (type === 'twin') extra = `<div class="panel s12"><div class="hd"><h2>Layers</h2><span class="mono">strongest first</span></div><div class="chips">${(c.layers || []).map(l => `<span class="chip">${esc(l)}</span>`).join('') || '<span class="dim">not listed</span>'}</div><div class="note">Confidential twins publish only this card and a fingerprint; their files stay on the owner's hardware, where runners test against them.</div></div>`;
  const pv = c.provenance || {};
  const rows = Object.entries(c).filter(([k, v]) => k !== 'provenance' && (typeof v !== 'object' || v === null)).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${pv[k] ? `<span title="${esc(pv[k])}" style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${LV[pv[k]] || '#7a8086'};margin-right:8px"></span>` : ''}${esc(v)}${pv[k] ? ` <span class="dim mono" style="font-size:11.5px">${esc(pv[k])}</span>` : ''}</dd>`).join('');
  const pvCount = Object.values(pv).reduce((a, l) => (a[l] = (a[l] || 0) + 1, a), {});
  const pvBar = Object.keys(pvCount).length ? `<div class="legend" style="margin:0 0 14px">${Object.entries(pvCount).map(([l, n]) => `<span><i style="background:${LV[l] || '#7a8086'}"></i>${n} ${esc(l)}</span>`).join('')}</div>` : '';
  return `<a class="back" href="#/explore/${type}">← ${TYPES[type]}</a><div class="eb">${esc(type)}${x.visibility === 'private' ? ' · private' : ''}</div><h1>${esc(x.name)}${type === 'model' && typeof sigTag === 'function' ? ' ' + sigTag(c.eval?.attestation, null, 'test score') : ''}</h1><p class="sub"><span class="mono dim">${esc(x.id)}</span><br>${esc(x.summary || '')}</p>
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
async function vRuns() { const d = await api('/runs'); setMode(d); return `<div class="eb">Runs</div><h1>Training, evaluation and render runs</h1><p class="sub">Each run records its config, its curves, the node it ran on and what it produced.</p><div class="panel">${runsTable(d.runs)}</div>`; }
// vRun (the run page) and vCompare live in analytics.js
// fsp/patrol-sim: every sensor probability, false-alarm rate, speed and stuck risk in fsp_patrol/env.py is assumed, unless a
// run says which values came from a measured SIM detector run (config.param_sources). The label says so wherever it shows.
const ASSUMED_TAG = '<span class="lab warn" title="Patrol simulator: sensor values, speeds, energy and stuck risk are assumed (fsp_patrol/env.py), except where a run lists a value fed from a SIM detector run">assumed sensor parameters (SIM)</span>';
const ASSUMED_NOTE = `<p class="how" style="margin:-4px 0 14px">${ASSUMED_TAG} Synthetic sites. The camera detection rate can come from a SIM detector run (shown on each run page); radar, lidar, microphones, false alarms, speeds and stuck risk are assumed until field logs replace them.</p>`;
async function vBench(suite) {
  const d = await api('/results?suite=' + encodeURIComponent(suite)); setMode(d); const res = d.results; const scen = (await api('/items?type=scenario')).items; const suites = (await api('/items?type=suite')).items; const me = suites.find(x => x.id === suite);
  const models = [...new Set(res.map(r => r.model_id))]; const sids = [...new Set(res.map(r => r.scenario_id))]; const nm = id => (scen.find(s => s.id === id) || {}).name || id, known = id => scen.some(s => s.id === id);
  const cell = (s, m) => { const r = res.filter(x => x.scenario_id === s && x.model_id === m).at(-1); if (!r) return '<td class="dim">–</td>'; const p = r.passes / r.trials, [lo, hi] = cp(r.passes, r.trials), [v, col] = verdict(r.passes, r.trials, .95);
    return `<td data-tip="${r.passes}/${r.trials} · CI ${pct(lo)}–${pct(hi)} · ${v}"><div style="display:flex;align-items:center;gap:8px"><span class="mono" style="color:${col};min-width:46px">${pct(p, 0)}</span><div class="meter" style="width:80px"><b style="width:${p * 100}%;background:${col};opacity:.8"></b></div><span class="dim mono" style="font-size:11.5px">n=${r.trials}</span></div></td>`; };
  const agree = res.filter(r => r.extra?.field_rate != null).map((r, i) => ({ x: r.passes / r.trials, y: r.extra.field_rate, r: 6, label: '', tip: `${nm(r.scenario_id)} · ${r.model_id.split('/')[1]}<br>twin ${pct(r.passes / r.trials)} · field ${pct(r.extra.field_rate)}`, color: C[models.indexOf(r.model_id)] }));
  const ttd = res.filter(r => r.extra?.ttd_s_p50 && r.model_id === models.at(-1)).map(r => [nm(r.scenario_id).split(' · ')[0], r.extra.ttd_s_p50]);
  return `<div class="eb">Benchmark · ${esc(suite)}</div><h1>${esc(me ? me.name : 'Leaderboard')}</h1>${suites.length > 1 ? `<div class="chips" style="margin:6px 0 10px">${suites.map(x => `<a class="chip${x.id === suite ? ' on' : ''}" href="#/evaluate/${x.id}">${esc(x.name)}</a>`).join(' ')}</div>` : ''}<p class="sub">${esc(me?.summary || '')} Each cell is found ÷ tried, with its 95 % range. <b style="color:var(--ok)">Green</b>: proven above 95 % even on a cautious estimate. <b style="color:var(--amb)">Amber</b>: not enough tries yet to tell. <b style="color:var(--bad)">Red</b>: clearly below 95 %. Hover a cell for the numbers.</p>${suite === 'fsp/patrol-sim' ? ASSUMED_NOTE : ''}
  <div class="grid g12"><div class="panel s12"><div class="tw"><table><tr><th>Scenario</th>${models.map(m => `<th>${esc(m.split('/')[1])}</th>`).join('')}</tr>${sids.map(s => `<tr><td>${known(s) ? `<a href="#/item/scenario/${encodeURIComponent(s)}">${esc(nm(s))}</a>` : `<span>${esc(nice(s))}</span>`}</td>${models.map(m => cell(s, m)).join('')}</tr>`).join('')}</table></div></div>
  <div class="panel s6"><div class="hd"><h2>Twin vs field agreement</h2><span class="mono">same scenario, same model</span></div>${scatter(agree, { xlab: 'pass rate in twin', ylab: 'pass rate in field', xfmt: v => pct(v, 0), yfmt: v => pct(v, 0), diag: true, h: 260 })}<div class="note">Points below the diagonal: the twin is optimistic. A twin metric only gates releases once it ranks models the way the field does.</div></div>
  <div class="panel s6"><div class="hd"><h2>Time to detect</h2><span class="mono">median seconds · ${esc(models.at(-1) || '')}</span></div>${barsH(ttd, { fmt: v => v + ' s', color: C[4] })}</div></div>`;
}
async function vCompute() {
  const d = await api('/telemetry'); setMode(d); const runs = (await api('/runs')).runs;
  const last = n => d.samples.filter(s => s.node === n.id).at(-1) || {}; const r0 = v => v == null ? '–' : Math.round(v);
  const HOW = { gpu_util: ['GPU busy', 'Share of time the GPU was computing. Near 100 % during training is good; low means it waited on data.'],
    mem_gb: ['Memory in use', 'Memory the machine is using, in GB. The machine shares its memory between CPU and GPU.'],
    power_w: ['Power draw', 'Electrical power in watts. Multiply by hours for energy.'], temp_c: ['Temperature', 'GPU temperature in °C. Sustained readings above about 85 °C would slow it down.'] };
  const hrs = runs.filter(r => r.started && r.kind !== 'pipeline').map(r => [r.name + (runs.filter(q => q.name === r.name).length > 1 ? ' ' + r.id.slice(4, 8) : ''), +(((r.ended ? Date.parse(r.ended) : Date.now()) - Date.parse(r.started)) / 3600e3).toFixed(2), r.status === 'failed' ? 'var(--bad)' : C[0]]).filter(x => x[1] >= 0.05).slice(0, 16);   // the parts of a full run, not the full run itself; posted-at-end runs (no real duration) left out
  const kwh = n => { const xs = d.samples.filter(x => x.node === n.id && Date.parse(x.t) > Date.now() - 864e5).sort((a, b) => Date.parse(a.t) - Date.parse(b.t)); let e = 0;
    for (let i = 1; i < xs.length; i++) { const dt = Math.min(300, (Date.parse(xs[i].t) - Date.parse(xs[i - 1].t)) / 1000); e += (xs[i].power_w || 0) * dt; } return e / 3.6e6; };
  return `<div class="eb">Compute</div><h1>Machines and load</h1><p class="sub">Each GPU machine reports how busy it is while it trains (about every 40 s during a run). Shaded bands show which run was using it. A gap in a line means nothing was reporting then, not that the machine was idle. Times are your local clock.</p>
  <div class="grid g12">${d.nodes.length ? d.nodes.map(n => { const l = last(n); return panel('s6', esc(n.name || n.id), `Last report ${l.t ? ago(l.t) : '–'}.`, `<div class="kpis" style="grid-template-columns:repeat(4,1fr);margin-bottom:0"><div class="kpi"><b>${r0(l.gpu_util)}%</b><span>GPU busy</span></div><div class="kpi"><b>${r0(l.mem_gb)}</b><span>GB of ${n.mem_total_gb || '?'}</span></div><div class="kpi"><b>${r0(l.power_w)} W</b><span>power</span></div><div class="kpi"><b>${r0(l.temp_c)}°</b><span>temperature</span></div></div><div class="note" style="margin-top:12px">Energy in the last 24 h while reporting: <b>${kwh(n).toFixed(2)} kWh</b> (GPU board only) · status: ${l.t && Date.now() - Date.parse(l.t) < 15 * 60e3 ? '<span style="color:var(--ok)">working</span>' : 'idle or offline'}</div>`, esc(n.hw || '')); }).join('') : panel('s12', 'No machine reporting', 'Machines report while a run is going. Start one with the one-line command on the Connect page.', '')}
  ${Object.entries(HOW).map(([k, [t, how]]) => panel('s6', t, how, computeTimeline(d.samples, d.nodes, runs, k, 180), '72 h')).join('')}
  ${panel('s12', 'Time per run', 'Hours each training or test run held a machine, newest first (red: it failed). Runs that post only their result are left out.', hrs.length ? barsH(hrs, { w: 1000, fmt: v => v + ' h' }) : '<div class="empty">No runs yet</div>')}</div>`;
}
function vDocs() {
  return `<div class="eb">Start</div><h1>Start training, connect a machine, publish a card</h1><p class="sub">A runner on your own hardware posts cards, run curves, results and machine load. Raw data, confidential twins and weights never leave it.</p>
  <div class="grid g12">${panel('s12', 'Start training on a GPU machine: one line', 'Run this in a terminal on the machine, inside tmux so it keeps going if you disconnect. It downloads the scripts, renders training images from the simulator, trains a patrol detector, scores it and saves everything in ~/fsp-runs/. With the two export lines, curves and scores appear here live; without them everything stays on the machine.', `<pre>tmux new -s gym
export HJ_URL=https://${esc(location.host)}
export HJ_RUNNER_TOKEN='…'      # the RUNNER_TOKEN secret set in Cloudflare
curl -fsSL https://${esc(location.host)}/get/gym.sh | bash             # quick: ~10 min
curl -fsSL https://${esc(location.host)}/get/gym.sh | FULL=1 bash      # proper: ~1.5 h
curl -fsSL https://${esc(location.host)}/get/gym.sh | LONG=1 bash      # overnight: ~8–10 h
curl -fsSL https://${esc(location.host)}/get/gym.sh | FSP_FULL=1 bash  # the full run: detector, scoring, export, patrol policy, scorecard (paste again to resume)</pre>`)}
  <div class="panel s6"><div class="hd"><h2>1 · Log a training run</h2><span class="mono">runner/hj.py</span></div><pre>from hj import Hub
hub = Hub("https://${esc(location.host)}", token=os.environ["HJ_RUNNER_TOKEN"])
run = hub.start_run("det-B synth→real", kind="train",
        model_id="hj/patrol-det-b", dataset_id="fsp/patrol-synth-v1",
        config=cfg)
for epoch in range(cfg["epochs"]):
    ...
    run.log(epoch, {"train/loss": loss, "val/map50": m})
run.finish(summary={"best_map50": best})</pre></div>
  <div class="panel s6"><div class="hd"><h2>2 · Report machine load and take jobs</h2><span class="mono">runner/hj_agent.py</span></div><pre>export HJ_URL=https://${esc(location.host)}
export HJ_RUNNER_TOKEN=…        # from your secret store
python3 runner/hj_agent.py --node dgx-a \\
        --jobs runner/jobs.json  # only these job types run</pre><div class="note">The agent calls out to the hub; nothing on the machine is exposed. It runs only the commands listed in jobs.json.</div></div>
  <div class="panel s12"><div class="hd"><h2>Card types</h2><span class="mono">docs/huggingjorge.md</span></div><div class="tw"><table><tr><th>Type</th><th>Key fields</th></tr>
  <tr><td>robot</td><td class="mut" style="white-space:normal">form, size, speeds, slope limit, sensors with mount heights and fields of view, compute board, radio, battery</td></tr>
  <tr><td>twin</td><td class="mut" style="white-space:normal">renderers, frame, layers, data sources and licences, classification, fingerprint</td></tr>
  <tr><td>scenario</td><td class="mut" style="white-space:normal">fsp.scenario schema, placement by network reference, conditions, expected finding, pass criterion</td></tr>
  <tr><td>dataset</td><td class="mut" style="white-space:normal">source (synthetic / real), renderer, frames, classes, conditions coverage grid, labels, licence, seeds</td></tr>
  <tr><td>model</td><td class="mut" style="white-space:normal">family, base, adapter or quantisation, training data, scores, on-robot latency and power</td></tr>
  <tr><td>suite</td><td class="mut" style="white-space:normal">scenarios, metrics, evidence targets, gate rules</td></tr></table></div></div></div>`;
}


async function vWatch(id) {
  const all = (await api('/items?type=model')); setMode(all);
  const withRp = all.items.filter(m => m.card?.replay);
  if (!id) id = withRp[0]?.id;
  if (!id) return `<div class="eb">Watch</div><h1>Watch the model</h1><p class="sub">Sample frames from the robot camera with the model's detections drawn on top. They appear here after a run is scored.</p><div class="empty">No scored model with sample frames yet</div>`;
  const m = (await api('/items/model/' + id)).item; const man = await (await fetch('/api/blob/' + m.card.replay)).json();
  WATCH.frames = man.frames; WATCH.i = 0; WATCH.filter = 'all';
  const ev = m.card.eval || {};
  return `<div class="eb">Watch · ${esc(m.id)}</div><h1>What the model sees</h1><p class="sub">${man.frames.length} test frames from the robot's camera in the simulator, images the model never trained on. <b style="color:#2e7d4f">Green</b> = found, <b style="color:#b8453a">red dashed</b> = missed, <b style="color:#b7791f">amber</b> = false alarm. Confidence threshold ${Math.round(man.conf * 100)} %.</p>
  ${withRp.length > 1 ? `<div class="chips" style="margin:-10px 0 16px">${withRp.map(x => `<a class="chip${x.id === id ? ' on' : ''}" href="#/evaluate/watch/${encodeURIComponent(x.id)}">${esc(x.name)}</a>`).join(' ')}</div>` : ''}
  <div class="grid g12"><div class="panel s8"><div class="player" id="pl"></div>
    <div class="pctl"><button class="btn" id="pv" aria-label="Previous frame">◀</button><button class="btn a" id="pp" aria-label="Play or pause">▶ Play</button><button class="btn" id="nx" aria-label="Next frame">▶︎▶︎</button><input type="range" id="sl" min="0" value="0"><span class="mono" id="pn"></span>
    <select id="pf" class="btn"><option value="all">all frames</option><option value="err">with mistakes</option><option value="miss">with misses</option><option value="fa">with false alarms</option><option value="person">with people</option><option value="fence_damage">with fence damage</option><option value="night">night or dusk</option></select></div></div>
    <div class="panel s4"><div class="hd"><h2>This frame</h2></div><div id="pi"></div></div>
    ${panel('s12', 'Model at a glance', 'Overall numbers for this model on the whole test set.', `<dl class="kv"><dt>synthetic test mAP50</dt><dd>${m50(ev.map50)} ${pendingTag(ev)}</dd><dt>test images</dt><dd>${ev.images ?? '–'} · test set <span class="mono">${esc(String(ev.test_set_sha256 || '').slice(0, 8)) || 'older script'}</span> · scorer v${scorerV(ev)}</dd><dt>speed (HOST)</dt><dd>${ev.ms_per_image ?? '–'} ms per image</dd><dt>found, by class</dt><dd style="white-space:normal">${Object.entries(ev.recall || {}).filter(([, v]) => v != null).map(([k, v]) => `${esc(k.replace('_', ' '))} ${pct(v, 0)}`).join(' · ')}</dd></dl>${ev.run_id ? `<a class="btn" href="#/run/${ev.run_id}" style="margin-top:10px">Training run →</a>` : ''}`)}</div>`;
}
const WATCH = { frames: [], i: 0, filter: 'all', timer: null };
function watchList() { const f = WATCH.filter, F = WATCH.frames; return F.map((x, i) => [x, i]).filter(([x]) => f === 'all' || (f === 'err' && (x.misses || x.false_alarms)) || (f === 'miss' && x.misses) || (f === 'fa' && x.false_alarms) || (f === 'night' && ['night', 'dusk'].includes(x.cond?.tod)) || ((f === 'person' || f === 'fence_damage') && x.gt.some(g => g[0] === f))).map(([, i]) => i); }
function watchShow() {
  const L = watchList(), pl = $('#pl'); if (!pl) return; const sl = $('#sl'); sl.max = Math.max(0, L.length - 1);
  if (!L.length) { pl.innerHTML = '<div class="empty">No frames match</div>'; $('#pi').innerHTML = ''; $('#pn').textContent = '0 / 0'; return; }
  WATCH.i = Math.min(WATCH.i, L.length - 1); sl.value = WATCH.i; const f = WATCH.frames[L[WATCH.i]];
  pl.innerHTML = `<img src="/api/blob/${esc(f.key)}" alt="Simulated robot camera frame: ${f.gt.length} objects, ${f.gt.filter(g => g[6]).length} found, ${f.false_alarms} false alarms">${overlay(f, { labels: true })}`; $('#pn').textContent = `${WATCH.i + 1} / ${L.length}`;
  const c = f.cond || {}; const found = f.gt.filter(g => g[6]).length;
  $('#pi').innerHTML = `<dl class="kv"><dt>site</dt><dd>${esc(c.site || '–')}</dd><dt>light</dt><dd>${esc(c.tod || '–')}</dd><dt>weather</dt><dd>${esc(c.weather || '–')}</dd><dt>found</dt><dd>${found} of ${f.gt.length}</dd><dt>false alarms</dt><dd>${f.false_alarms}</dd></dl>
    <div class="flist">${f.gt.map(g => `<div><i style="background:${g[6] ? '#2e7d4f' : '#b8453a'}"></i>${esc(g[0].replace('_', ' '))}${g[5] != null ? ` <span class="dim">${g[5]} m</span>` : ''} <span class="dim">${g[6] ? 'found' : 'missed'}</span></div>`).join('')}${f.pred.filter(p => !p[6]).map(p => `<div><i style="background:#b7791f"></i>${esc(p[0].replace('_', ' '))} <span class="dim">false alarm · ${Math.round(p[5] * 100)}%</span></div>`).join('')}</div>`;
}
function watchBind() {
  if (!$('#pl')) return; const step = k => { const n = watchList().length; if (!n) return; WATCH.i = (WATCH.i + k + n) % n; watchShow(); };
  const stop = () => { clearInterval(WATCH.timer); WATCH.timer = null; $('#pp').textContent = '▶ Play'; };
  $('#pv').onclick = () => { stop(); step(-1); }; $('#nx').onclick = () => { stop(); step(1); };
  $('#pp').onclick = () => { if (WATCH.timer) return stop(); WATCH.timer = setInterval(() => { if (!$('#pl')) return stop(); step(1); }, 1400); $('#pp').textContent = '❚❚ Pause'; };
  $('#sl').oninput = e => { stop(); WATCH.i = +e.target.value; watchShow(); };
  $('#pf').onchange = e => { stop(); WATCH.filter = e.target.value; WATCH.i = 0; watchShow(); };
  watchShow();
}



// ---------- indicators beyond accuracy: each says what question it answers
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
  { id: 'real', name: 'Real fine-tune', status: 'needs data', family: 'detector', arch: 'RF-DETR small, from the overnight checkpoint', data: 'labelled frames from the real robot', epochs: 30, time: '~1 h', env: '', why: 'The step that decides deployment: synthetic-then-real against real-only on the same real test set.', evals: ['real test set', 'synthetic vs real-only A/B'] },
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
  const W = 1160, gap = 26, bw = (W - gap * (steps.length - 1)) / steps.length; let g = '';
  steps.forEach(([a, b], i) => { const x = i * (bw + gap); g += `<rect x="${x}" y="10" width="${bw}" height="62" rx="10" fill="var(--p2)" stroke="${i === 1 || (r.family === 'detector' && i === 2) ? FAM[r.family] : 'var(--line2)'}"/><text x="${x + 12}" y="34" style="fill:var(--ink);font:500 11.5px var(--f)">${esc(a)}</text><text x="${x + 12}" y="54" style="fill:var(--mut);font:400 11.5px var(--f)">${esc(b)}</text>${i < steps.length - 1 ? `<line x1="${x + bw}" x2="${x + bw + gap}" y1="41" y2="41" stroke="${FAM[r.family]}" stroke-width="1.5"/>` : ''}`; });
  return `<div class="tw"><svg class="ch" viewBox="0 0 ${W} 84" style="min-width:980px">${g}</svg></div>`;
}
const recStatus = s => `<span class="mono" style="font-size:11.5px;color:${s === 'ready' ? 'var(--ok)' : s === 'planned' ? 'var(--dim)' : 'var(--amb)'}">● ${s}</span>`;
function recipeCard(r) { return `<a class="card" href="#/gym/recipe/${r.id}" style="border-top:2px solid ${FAM[r.family]}"><div class="t"><b>${esc(r.name)}</b>${recStatus(r.status)}</div><div class="mut" style="font-size:12px;margin:4px 0 8px">${esc(r.arch)}</div><div class="mono" style="font-size:11.5px;color:var(--dim)">${esc(r.data)} · ${esc(r.time)}</div></a>`; }

async function vPipeline({ story = true } = {}) {   // the strip on the overview: where each stage stands, and what to do next
  const d = await api('/summary'); const ds = d.items.filter(i => i.type === 'dataset'), ms = d.items.filter(i => i.type === 'model');
  const frames = ds.reduce((a, x) => a + (x.card?.frames || 0), 0), running = d.runs.filter(r => r.status === 'running'), tested = d.results.length;
  const live = d.nodes.filter(n => d.telemetry.some(x => x.node === n.id && Date.now() - Date.parse(x.t) < 15 * 60e3)).length || (running.length ? 1 : 0);
  const onRobot = ms.filter(m => m.card?.jetson).length;
  const scored = ms.filter(m => m.card?.eval?.map50 != null), sets = new Set(scored.map(m => m.card.eval.test_set_sha256).filter(Boolean)).size;
  const st = [['Data', fmtN(frames), 'SIM frames rendered', '#/explore/dataset', frames > 0], ['Train', running.length ? running.length + ' live' : d.runs.length, running.length ? 'running now' : 'runs', '#/gym', d.runs.length > 0], ['Evaluate', scored.length, `models scored on ${sets || '?'} SIM test set${sets === 1 ? '' : 's'}`, '#/evaluate', scored.length > 0], ['Machines', live, 'reporting now', '#/machines', live > 0], ['On the robot', onRobot, 'builds measured', '#/explore/model', onRobot > 0]];
  const next = !frames ? 'Render training images: Start → one line on a GPU machine.' : running.length ? `Training “${running[0].name}”: follow it under Runs.` : !tested ? 'Score the latest model: Evaluate.' : !onRobot ? 'Next: export the best model to the robot computer and measure latency and watts.' : 'Next: field trials.';
  return (story ? storyEntry(d.runs) : '') + `<div class="pipe">${st.map(([a, v, l, h, ok], i) => `<a href="${h}" class="${ok ? 'ok' : ''}"><i>${i + 1}</i><span class="k3">${a}</span><b>${v}</b><span class="dim">${l}</span></a>`).join('')}</div><p class="note" style="margin:-8px 0 22px">${esc(next)}</p>`;
}

async function vTrain() {
  const d = await api('/runs'); setMode(d);
  const ok = r => !['cancelled', 'failed'].includes(r.status), full = d.runs.filter(r => r.kind === 'pipeline' && ok(r)).slice(0, 4);
  const rest = d.runs.filter(r => r.kind !== 'pipeline'), live = rest.filter(ok), off = rest.filter(r => !ok(r));
  const fullCard = r => { const st = Object.values(r.summary?.stages || {}), done = st.filter(x => ['done', 'skipped'].includes(x.status)).length, n = (r.config?.stages || st).length || 8;
    return `<a class="fr" href="#/run/${r.id}"><span>${statusEl(r.status)}</span><b>${esc(r.name)}</b><span class="mut">${done} of ${n} stages · started ${ago(r.started)}</span><i style="--p:${Math.round(100 * done / n)}%"></i></a>`; };
  return `<header class="ph"><h1>Runs</h1><p class="lead">Every training and test run on the GPU machines, newest first. A full run is one night: it trains the robot to see, hear and patrol, then checks the results. <a href="#/start">Start a run</a></p></header>
  ${full.length ? `<section class="sec first"><div class="sec-h"><h2>Full runs</h2><p>Open one for its stages, scores and what changed since the run before.</p></div><div class="frs">${full.map(fullCard).join('')}</div></section>` : ''}
  <section class="sec"><div class="sec-h"><h2>Training and test runs</h2><p>The parts of each full run and any run started on its own. Open one for its curves, settings and machine load.</p></div>${runsTable(live)}
  ${off.length ? fold(`${off.length} cancelled or failed`, 'restarted runs and runs that stopped early', runsTable(off)) : ''}</section>
  <section class="sec"><div class="sec-h"><h2>Recipes</h2><p>A recipe is a model, its data, its compute budget and the tests it must pass. Ready ones run with one line on a GPU machine; planned ones show where the stack goes next.</p></div><div class="cards">${RECIPES.map(recipeCard).join('')}</div></section>`;
}
async function vRecipe(id) {
  const r = RECIPES.find(x => x.id === id); if (!r) return '<div class="empty">No such recipe</div>';
  const ms = (await api('/items?type=model')).items.filter(m => (m.card?.recipe === r.id) || (r.family === 'detector' && m.card?.architecture?.family === 'RF-DETR' && (m.card?.architecture?.size || '').length && r.arch.toLowerCase().includes(m.card.architecture.size)));
  return `<a class="back" href="#/gym">← Gym</a><div class="eb">Recipe · ${esc(r.family)}</div><h1>${esc(r.name)}</h1><p class="sub">${esc(r.why)}</p>
  <div class="kpis"><div class="kpi"><b style="font-size:15px">${esc(r.arch)}</b><span>architecture</span></div><div class="kpi"><b style="font-size:15px">${esc(r.data)}</b><span>data</span></div><div class="kpi"><b>${r.epochs ?? '–'}</b><span>epochs</span></div><div class="kpi"><b style="font-size:15px">${esc(r.time)}</b><span>time</span></div><div class="kpi"><b style="font-size:15px">${recStatus(r.status)}</b><span>status</span></div><div class="kpi"><b>${ms.length}</b><span>models made</span></div></div>
  <div class="grid g12">${panel('s12', 'How the model works', 'From what the robot senses to the event an operator reads. The highlighted boxes are what this recipe trains.', archFlow(r))}
  ${panel('s6', 'Run it', r.status === 'ready' ? 'Paste on the GPU machine inside tmux. With HJ_URL and HJ_RUNNER_TOKEN exported, it reports here live.' : r.status === 'needs data' ? 'Waits for labelled frames from the real robot and the owner\'s approval to use them.' : 'Not built yet. The architecture and tests are set; the training script comes next.',
    r.status === 'ready' ? `<pre id="cmd-${r.id}">${esc(cmdFor(r))}</pre><button class="btn a" onclick="navigator.clipboard&&navigator.clipboard.writeText(document.getElementById('cmd-${r.id}').textContent);this.textContent='Copied'">Copy command</button>` : '<div class="empty">Not runnable yet</div>')}
  ${panel('s6', 'Tests it must pass', 'Every model from this recipe is scored the same way, so results line up on the leaderboards.', `<ul class="plain">${r.evals.map(e => `<li>${esc(e)}</li>`).join('')}</ul><a class="btn" href="#/evaluate" style="margin-top:8px">Leaderboards →</a>`)}
  ${ms.length ? panel('s12', 'Models from this recipe', '', `<div class="cards">${ms.map(m => card('model', m)).join('')}</div>`) : ''}</div>`;
}
function howWeEvaluate(models) {
  const sets = {}; for (const m of models) { const e = m.card?.eval; if (e?.test_set_sha256) { const s = (sets[e.test_set_sha256] ||= { n: e.images, m: [] }); s.m.push(m.name); } }
  const rows = Object.entries(sets).map(([h, s]) => `<tr><td class="mono">${esc(h.slice(0, 8))}</td><td class="mono">${fmtN(s.n)}</td><td>${esc(s.m.join(', '))}</td></tr>`).join('');
  const miss = [['1', 'Field set', 'Real, labelled frames from a robot camera, one camera profile at a time. Nothing a simulator score says can replace it. Waiting on frames and labels from a robot owner.'], ['2', 'Unseen site', 'Train on some sites, test on one held out whole (make_dataset --test-site). The gym supports it; no run yet.'], ['3', 'Latency on the Jetson', 'Every time per image here is HOST (the training machine). The robot computer needs its own number: TensorRT or ONNX on a Jetson-class board.'], ['4', 'False alarms per hour', 'Stored per image and condition today. Needs hours of empty patrol footage to turn into alerts per hour.'], ['5', 'Calibration', 'Expected calibration error exists over all predictions. Missing: per class, and on field frames, where it matters.'], ['6', 'Weather and night', 'Conditions are scored, but several cells have under 30 objects. Needs more renders per cell, then field night footage.'], ['7', 'Interval for mAP', 'Recall has exact intervals; mAP50 has none. Needs a per-image bootstrap, stored with each score.']];
  return fold('How we evaluate', 'what is scored, how, and what is still missing', `<div class="grid g12">
    ${panel('s6', 'What exists today ' + SIMB, 'Every number on this hub is SIM (rendered frames with exact labels). FIELD results are not published here.', `<dl class="kv"><dt>SIM test split</dt><dd style="white-space:normal">Held-out captures, chosen by sha1 of the capture name (10 % of captures), so frames of one scene never straddle train and test. Identified by a test-set fingerprint (sha256 of its annotation file).</dd><dt>slices</dt><dd style="white-space:normal">per class, camera profile, lens-height bin, time of day and weather, distance band</dd><dt>FIELD</dt><dd><b>none yet</b></dd></dl>${rows ? `<div class="tw" style="margin-top:12px"><table><tr><th>test set</th><th>images</th><th>models scored on it</th></tr>${rows}</table></div><p class="how" style="margin-top:8px">Scores on different test sets are never compared.</p>` : ''}`)}
    ${panel('s6', 'The scorer ' + SIMB, 'One file for every score: gym/detscore.py (version 3). v3 matches valid-size ground truth before ignoring small boxes, so scores from v1/v2 are not comparable and are marked pending rescore. The model comparison and the hub use the same code, so the same boxes always give the same number.', `<dl class="kv"><dt>hit</dt><dd style="white-space:normal">same class, IoU of 0.5 or more, each true box used once, highest confidence first</dd><dt>too small</dt><dd style="white-space:normal">true boxes shorter than 12 px are neither a miss nor a way to hit</dd><dt>mAP50</dt><dd style="white-space:normal">all-point average precision per class, averaged over classes that have true boxes</dd><dt>found, false alarms</dt><dd style="white-space:normal">at one working confidence (0.35)</dd><dt>guard</dt><dd style="white-space:normal">a score outside 0 to 1 stops the run from posting</dd><dt>intervals</dt><dd style="white-space:normal">Clopper-Pearson for a rate, Newcombe for a change between two rates, both tested against scipy and statsmodels</dd></dl>`)}
    ${panel('s12', 'What is missing, in the order we would add it', 'Field first: a simulator win says little about a real site until a field set confirms it.', `<div class="tw"><table><tr><th>#</th><th>test</th><th>why and what it needs</th></tr>${miss.map(([n, t, w]) => `<tr><td class="mono">${n}</td><td><b style="font-weight:500">${t}</b></td><td style="white-space:normal;min-width:260px">${w}</td></tr>`).join('')}</table></div><p class="how" style="margin-top:10px">Details and the reasoning: docs/evals.md in the repository.</p>`)}</div>`, true);
}
async function vEvaluate() {
  const suites = (await api('/items?type=suite')); setMode(suites); const res = (await api('/results')).results; const models = (await api('/items?type=model')).items;
  const lv = [['Per frame', 'Did it find each object? By class, light and weather.', 'fsp/detector-conditions-v0', true], ['Distance', 'How far away does it still see? Checked against the robot\'s claimed ranges.', 'fsp/detector-range-v0', true], ['Unseen site', 'Does it work at a site it never trained on? Recipe: Unseen site.', null, true], ['Closed loop', 'Patrol scenarios T1–T7 in the simulator: did the fleet catch it, how fast, how many false alarms?', 'fsp/threat-suite-v0', false], ['Field', 'The same scenarios staged on a real site; the only numbers that decide deployment.', null, false]];
  const n = sid => res.filter(r => r.suite_id === sid).reduce((a, r) => a + r.trials, 0);
  const rp = models.filter(m => m.card?.replay);
  return `<div class="eb">Evaluate</div><h1>Tests, leaderboards and replays.</h1><p class="sub">Models climb five levels of testing, each harder to pass and closer to the real world. Every cell shows found ÷ tried with its 95 % range, so a small test can never look like proof.</p>
  <div class="grid g12"><div class="s12" id="how-we-evaluate">${howWeEvaluate(models)}</div>${panel('s12', 'Five levels of evidence', 'Green dots have results; grey are set up but waiting for a model or a site.', `<div class="levels5">${lv.map(([a, b, sid, on], i) => `<a ${sid ? `href="#/evaluate/${sid}"` : i === 2 ? 'href="#/gym/recipe/unseen"' : ''} class="${on && sid && n(sid) ? 'on' : ''}"><i>${i + 1}</i><b>${a}</b><span>${b}</span>${sid ? `<em>${fmtN(n(sid))} tries, all models</em>` : ''}</a>`).join('')}</div>`)}
  ${panel('s7', 'Leaderboards', 'One per test suite. Open one to compare models row by row.', `<div class="cards">${suites.items.map(x => card('suite', x).replace('href="#/item/suite/' + encodeURIComponent(x.id) + '"', 'href="#/evaluate/' + x.id + '"')).join('')}</div>`)}
  ${panel('s12', 'Learning from data', 'Each dot is a scored model: how much its test score rose with more training images. Where the dots flatten, more of the same data stops helping and new kinds of data are needed.', scaling(models))}
  ${panel('s5', 'Watch a model', 'Test frames with the model\'s boxes: green found, red missed, amber false alarm.', rp.length ? rp.map(m => `<a class="btn" href="#/evaluate/watch/${encodeURIComponent(m.id)}" style="margin:0 6px 6px 0">${esc(m.name)}</a>`).join('') : '<div class="empty">Appears after a run is scored</div>')}</div>`;
}

// ---------- one page for results, one for machines
const RES_TABS = [['evaluate', 'Scores'], ['compare', 'Compare models'], ['explore', 'Models and data']];
function resShell(cur, inner) {
  return `<header class="ph"><h1>Results</h1><p class="lead">What each model and patrol policy achieves, on which test set, and how sure we can be. Every number is simulated unless it says field.</p>
    <nav class="seg" aria-label="Results">${RES_TABS.map(([k, t]) => `<a href="#/${k}"${k === cur ? ' class="on" aria-current="page"' : ''}>${t}</a>`).join('')}</nav></header><div class="sub-body">${inner}</div>`;
}
async function vMachines() {
  const [body, J] = await Promise.all([vCompute(), api('/jobs').catch(() => ({ jobs: [] }))]); const jobs = J.jobs || [];
  return `<header class="ph"><h1>Machines</h1><p class="lead">The GPU machines that train and test, how busy they are, and the work waiting for them. <a href="#/start">Start a run or connect a machine</a></p></header><div class="sub-body">${body}</div>` +
    (jobs.length ? `<section class="sec"><div class="sec-h"><h2>Job queue</h2><p>Work waiting for a GPU machine. Machines only take job types they have approved.</p></div><div class="tw"><table><tr><th>Job</th><th>Type</th><th>Status</th><th>Node</th><th>Created</th></tr>${jobs.map(j => `<tr><td class="mono">${esc(j.id)}</td><td>${esc(j.type)}</td><td>${statusEl(j.status)}</td><td class="mono mut">${esc(j.node || 'any')}</td><td class="mut">${ago(j.created)}</td></tr>`).join('')}</table></div></section>` : '');
}
// charts are drawn for a width (their viewBox); never blow one up past it, so chart text stays the size of the page's text
function fitCharts(root) {
  root.querySelectorAll('svg.ch, svg.vz, svg.rp-svg, .rp-card svg[viewBox], .panel svg[viewBox]').forEach(s => {
    if (s.classList.contains('ov') || s.classList.contains('ill') || s.closest('.thumb')) return;
    const w = s.viewBox?.baseVal?.width; if (w > 0) s.style.maxWidth = w + 'px';
  });
}

// ---------- router
async function render(top = true) {
  const h = decodeURIComponent(location.hash.slice(2)); const [a, ...rest] = h.split('/'); const app = $('#app');
  const tab = { evidence: 'evidence', data: 'evidence', robots: 'evidence', item: 'evidence', explore: 'evidence', evaluate: 'evidence', compare: 'evidence', results: 'evidence', bench: 'evidence', watch: 'evidence', lab: 'lab', runs: 'runs', field: 'field', gym: 'runs', train: 'runs', machines: 'runs', compute: 'runs', overview: 'runs', start: 'start', docs: 'start' }[a] ?? '';
  document.querySelectorAll('#tabs a').forEach(x => x.classList.toggle('on', x.dataset.r === tab));
  try {
    let html;
    // one structure: Run (tonight and any run's page), Evidence (every number, one way), Runs (every run, one table). Older
    // addresses land on the page that now holds their content. Canonical routes are #/evidence, #/lab, #/runs, #/field
    // and #/run/<id>; the pre-redesign views (vCompare, vBench, vEvaluate, vMachines, vExplore, vTrain, vDashboard)
    // are unreachable behind R below and are candidates for deletion in a follow-up with browser testing.
    const R = { data: '#/evidence', robots: '#/evidence', explore: '#/evidence', compare: '#/evidence', results: '#/evidence', bench: '#/evidence', gym: '#/runs', train: '#/runs', machines: '#/runs', compute: '#/runs', overview: '#/runs', next: '#/', docs: '#/start' };
    if (R[a] && !(a === 'gym' && rest[0] === 'recipe')) { location.replace(R[a]); return; }
    if (a === 'evaluate' && rest[0] !== 'watch') { location.replace('#/evidence'); return; }
    if (!a) html = await nxRun();
    else if (a === 'evidence') html = await nxEvidence() + await evPictures();
    else if (a === 'lab') html = await nxLab();
    else if (a === 'runs') html = await nxRuns();
    else if (a === 'field') html = await nxFieldStatus();
    else if (a === 'overview') html = await vDashboard(await vPipeline({ story: false }));
    else if (a === 'explore') html = resShell('explore', await vExplore(rest[0]));
    else if (a === 'item') html = await vItem(rest[0], rest.slice(1).join('/'));
    else if (a === 'gym' || a === 'train') html = rest[0] === 'recipe' ? await vRecipe(rest[1]) : await vTrain();
    else if (a === 'run') html = await vRun(rest[0]);
    else if (a === 'compare') html = resShell('compare', await vCompare(rest[0]));
    else if (a === 'evaluate') html = rest[0] === 'watch' ? await vWatch(rest.slice(1).join('/')) : rest.length ? await vBench(rest.join('/')) : resShell('evaluate', await vEvaluate());
    else if (a === 'machines') html = await vMachines();
    else if (a === 'start') html = vDocs();
    else html = '<div class="empty">Not found</div>';
    if (WATCH.timer) { clearInterval(WATCH.timer); WATCH.timer = null; }
    const openF = top ? null : [...app.querySelectorAll('details.fold')].map(d => d.open);   // keep folds as the reader left them on a refresh
    const kept = !top && typeof storyMorph === 'function' && storyMorph(app, html);   // the story page swaps only what changed, so the 20 s refresh never jumps
    if (!kept) { app.innerHTML = html; if (typeof storyIntro === 'function') storyIntro(app); } fitCharts(app); if (!kept && openF) app.querySelectorAll('details.fold').forEach((d, i) => { if (openF[i] != null) d.open = openF[i]; }); if (top) { window.scrollTo(0, 0); app.classList.remove('fade'); void app.offsetWidth; app.classList.add('fade'); } if (a === 'evaluate' && rest[0] === 'watch') watchBind();
    const q = $('#q'); if (q) q.oninput = e => { sessionStorage.setItem('hjq', e.target.value); const pos = e.target.selectionStart; render(false).then(() => { const n = $('#q'); n.focus(); n.setSelectionRange(pos, pos); }); };
  } catch (e) { app.innerHTML = `<div class="empty">Could not load: ${esc(e.message)}</div>`; }
}
addEventListener('hashchange', () => render(true)); render(true);
let TICK = 0;   // a running run page refreshes every 20 s, everything else every 60 s
setInterval(() => { TICK++; const run = location.hash.startsWith('#/run/'); if ((run && LIVE) || (TICK % 3 === 0 && (!location.hash.slice(2) || run || location.hash === '#/machines' || location.hash === '#/gym'))) { for (const k in cache) delete cache[k]; if (!document.hidden) render(false); } }, 20000);
