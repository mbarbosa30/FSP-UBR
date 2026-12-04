'use strict';
// huggingJorge hub: a small hash-routed app over /api/*. No dependencies; charts are hand-drawn SVG.
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const C = ['#ffb000', '#5cc8ff', '#4fd07f', '#c792ff', '#ff7a59', '#e8e36b', '#7ee0d0', '#f48fb1'];
const LV = { measured: '#4fd07f', derived: '#5cc8ff', mapped: '#c792ff', assumed: '#ffb000', simulated: '#9aa09d', decided: '#f1ede5' };
const TYPES = { robot: 'Robots', twin: 'Twins', scenario: 'Scenarios', dataset: 'Datasets', model: 'Models', suite: 'Suites' };
const fmtN = n => n == null ? '–' : n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e4 ? Math.round(n / 1e3) + 'k' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'k' : String(+(+n).toFixed(3));
const pct = (v, d = 1) => v == null ? '–' : (v * 100).toFixed(d) + '%';
const ago = t => { const s = (Date.now() - Date.parse(t)) / 1e3; return s < 90 ? 'now' : s < 5400 ? Math.round(s / 60) + ' min ago' : s < 172800 ? Math.round(s / 3600) + ' h ago' : Math.round(s / 86400) + ' d ago'; };
const dur = (a, b) => { const h = ((b ? Date.parse(b) : Date.now()) - Date.parse(a)) / 3600e3; return h < 1 ? Math.round(h * 60) + ' min' : h.toFixed(1) + ' h'; };
const link = (type, id, label) => `<a href="#/item/${type}/${encodeURIComponent(id)}" style="color:var(--ink);border-bottom:1px dotted var(--line2)">${esc(label || id)}</a>`;

// ---------- api
const cache = {};
async function api(p) { if (cache[p]) return cache[p]; const r = await fetch('/api' + p); if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || r.status); return (cache[p] = await r.json()); }
function setMode(d) { const b = $('#mode'); if (d.demo) { b.className = 'badge demo'; b.textContent = 'Demo data'; b.title = 'No measurements yet: showing public-safe demo data'; } else { b.className = 'badge live'; b.textContent = 'Live'; b.title = 'Connected to the registry database'; } }

// ---------- stats: Clopper–Pearson interval and zero-failure evidence
function betacf(a, b, x) { let qab = a + b, qap = a + 1, qam = a - 1, c = 1, d = 1 - qab * x / qap; if (Math.abs(d) < 1e-30) d = 1e-30; d = 1 / d; let h = d;
  for (let m = 1; m <= 200; m++) { const m2 = 2 * m; let aa = m * (b - m) * x / ((qam + m2) * (a + m2)); d = 1 + aa * d; if (Math.abs(d) < 1e-30) d = 1e-30; c = 1 + aa / c; if (Math.abs(c) < 1e-30) c = 1e-30; d = 1 / d; h *= d * c;
    aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2)); d = 1 + aa * d; if (Math.abs(d) < 1e-30) d = 1e-30; c = 1 + aa / c; if (Math.abs(c) < 1e-30) c = 1e-30; d = 1 / d; const del = d * c; h *= del; if (Math.abs(del - 1) < 3e-12) break; } return h; }
function lgamma(z) { const g = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5]; let x = z, y = z, t = x + 5.5; t -= (x + 0.5) * Math.log(t); let s = 1.000000000190015; for (const c of g) s += c / ++y; return -t + Math.log(2.5066282746310005 * s / x); }
function ibeta(x, a, b) { if (x <= 0) return 0; if (x >= 1) return 1; const bt = Math.exp(lgamma(a + b) - lgamma(a) - lgamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  return x < (a + 1) / (a + b + 2) ? bt * betacf(a, b, x) / a : 1 - bt * betacf(b, a, 1 - x) / b; }
function invb(p, a, b) { let lo = 0, hi = 1; for (let i = 0; i < 64; i++) { const m = (lo + hi) / 2; ibeta(m, a, b) < p ? lo = m : hi = m; } return (lo + hi) / 2; }
function cp(k, n, al = 0.05) { if (!n) return [0, 1]; return [k === 0 ? 0 : invb(al / 2, k, n - k + 1), k === n ? 1 : invb(1 - al / 2, k + 1, n - k)]; }
const zeroFail = (target, al = 0.05) => Math.ceil(Math.log(al) / Math.log(target));   // 0.95 → 59, 0.99 → 299
const lower1 = (k, n, al = 0.05) => k === 0 || !n ? 0 : invb(al, k, n - k + 1);           // one-sided 95% lower bound: the claim test
function verdict(k, n, target) { const [, hi] = cp(k, n); const lo = lower1(k, n); if (lo >= target - 1e-9) return ['proven', 'var(--ok)']; if (hi < target) return ['below target', 'var(--bad)']; return ['needs more tries', 'var(--amb)']; }

// ---------- tooltips
const tip = $('#tip');
document.addEventListener('mousemove', e => { const t = e.target.closest('[data-tip]'); if (!t) { tip.style.opacity = 0; return; } tip.innerHTML = t.getAttribute('data-tip'); tip.style.opacity = 1;
  const x = Math.min(e.clientX + 14, innerWidth - tip.offsetWidth - 8), y = Math.min(e.clientY + 14, innerHeight - tip.offsetHeight - 8); tip.style.left = x + 'px'; tip.style.top = y + 'px'; });
document.addEventListener('touchstart', () => { tip.style.opacity = 0; }, { passive: true });

// ---------- charts
function scale(d0, d1, r0, r1) { const k = d1 === d0 ? 0 : (r1 - r0) / (d1 - d0); return v => r0 + (v - d0) * k; }
function ticks(a, b, n = 4) { if (a === b) return [a]; const s = Math.pow(10, Math.floor(Math.log10((b - a) / n))); const st = [1, 2, 2.5, 5, 10].map(m => m * s).find(x => (b - a) / x <= n) || s * 10; const o = []; for (let v = Math.ceil(a / st) * st; v <= b + 1e-9; v += st) o.push(+v.toFixed(10)); return o; }
const MOB = () => innerWidth < 720;   // narrow screens: draw charts narrower so their text stays readable
function lineChart({ series, w = 640, h = 220, yfmt = fmtN, xfmt = v => v, ylo, yhi, xlab = '', area = false, bands = [] }) {
  if (MOB()) { h = Math.max(150, Math.round(h * Math.min(1, 420 / w) * 1.35)); w = Math.min(w, 420); }
  const pts = series.flatMap(s => s.pts); if (!pts.length) return '<div class="empty">No data yet</div>';
  const P = { l: 44, r: 10, t: 10, b: 26 }; let x0 = Math.min(...pts.map(p => p[0])), x1 = Math.max(...pts.map(p => p[0]));
  let y0 = ylo ?? Math.min(...pts.map(p => p[1])), y1 = yhi ?? Math.max(...pts.map(p => p[1])); if (y0 === y1) { y0 -= 1; y1 += 1; } const pad = (y1 - y0) * 0.06; if (ylo == null) y0 -= pad; if (yhi == null) y1 += pad;
  const X = scale(x0, x1, P.l, w - P.r), Y = scale(y0, y1, h - P.b, P.t); let g = '';
  for (const b of bands) g += `<rect x="${X(b.x0)}" y="${P.t}" width="${Math.max(1, X(b.x1) - X(b.x0))}" height="${h - P.b - P.t}" fill="${b.color}" opacity=".09" data-tip="${esc(b.label)}"/>`;
  for (const v of ticks(y0, y1)) g += `<line class="gd" x1="${P.l}" x2="${w - P.r}" y1="${Y(v)}" y2="${Y(v)}"/><text x="${P.l - 6}" y="${Y(v) + 3.5}" text-anchor="end">${esc(yfmt(v))}</text>`;
  const xt = ticks(x0, x1, 5); for (const v of xt) g += `<text x="${X(v)}" y="${h - 8}" text-anchor="middle">${esc(xfmt(v))}</text>`;
  if (xlab) g += `<text x="${w - P.r}" y="${h - 8}" text-anchor="end" style="fill:var(--mut)">${esc(xlab)}</text>`;
  series.forEach((s, i) => { const col = s.color || C[i % C.length]; const d = s.pts.map((p, j) => (j ? 'L' : 'M') + X(p[0]).toFixed(1) + ' ' + Y(p[1]).toFixed(1)).join('');
    if (area && s.pts.length) g += `<path d="${d}L${X(s.pts.at(-1)[0])} ${h - P.b}L${X(s.pts[0][0])} ${h - P.b}Z" fill="${col}" opacity=".12"/>`;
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
    cols.forEach((c, j) => { const v = grid[i][j], a = 0.12 + 0.88 * v / max; g += `<rect x="${lw + j * cell + 1}" y="${y + 1}" width="${cell - 2}" height="${cell * 0.42 - 2}" rx="4" fill="#ffb000" opacity="${a.toFixed(2)}" data-tip="${esc(title)} ${esc(r)} · ${esc(c)}: ${esc(fmt(v))}"/><text x="${lw + j * cell + cell / 2}" y="${y + cell * 0.21 + 4}" text-anchor="middle" style="fill:${a > 0.55 ? '#140e00' : 'var(--ink)'}">${esc(fmt(v))}</text>`; }); });
  return `<svg class="ch" viewBox="0 0 ${W} ${Hh}">${g}</svg>`;
}
function barsH(entries, { w = 420, fmt = fmtN, color = C[1] } = {}) {
  const max = Math.max(...entries.map(e => e[1]), 1), lw = 104, bh = 20; let g = '';
  entries.forEach(([k, v, col], i) => { const y = i * (bh + 6), bw = (w - lw - 52) * v / max; g += `<text x="${lw - 8}" y="${y + 14}" text-anchor="end">${esc(k)}</text><rect x="${lw}" y="${y + 2}" width="${Math.max(1, bw)}" height="${bh - 4}" rx="3" fill="${col || color}" data-tip="${esc(k)}: ${esc(fmt(v))}"/><text x="${lw + bw + 6}" y="${y + 14}" style="fill:var(--ink)">${esc(fmt(v))}</text>`; });
  return `<svg class="ch" viewBox="0 0 ${w} ${entries.length * (bh + 6)}">${g}</svg>`;
}
function scatter(points, { w = 520, h = 260, xlab = '', ylab = '', xfmt = fmtN, yfmt = fmtN, logX = false, diag = false } = {}) {
  if (MOB()) w = Math.min(w, 420);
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
  if (MOB()) w = Math.min(w, 520);
  const s = (card.sensors || []).filter(x => x.mount_h_m); const top = Math.max(1.4, ...s.map(x => x.mount_h_m + .2), card.height_m || 0); const Y = scale(0, top, h - 24, 12); const X0 = 70;
  let g = `<line class="ax" x1="20" x2="${w - 10}" y1="${Y(0)}" y2="${Y(0)}"/><text x="${w - 10}" y="${Y(0) + 16}" text-anchor="end">ground</text>`;
  for (const v of ticks(0, top, 4)) g += `<text x="16" y="${Y(v) + 3.5}" text-anchor="end">${v} m</text><line class="gd" x1="20" x2="${w - 10}" y1="${Y(v)}" y2="${Y(v)}"/>`;
  const bodyH = card.form === 'humanoid' ? (card.height_m || 1.3) : card.form === 'multirotor' ? .25 : Math.min(...s.map(x => x.mount_h_m), .45) - .05;
  g += `<rect x="${X0 - 26}" y="${Y(bodyH)}" width="52" height="${Y(0) - Y(bodyH)}" rx="6" fill="var(--p3)" stroke="var(--line2)"/>`;
  s.forEach((x, i) => { const col = C[i % C.length], y = Y(x.mount_h_m), half = (x.hfov_deg || 60) / 2 * Math.PI / 180 * 0.18, L = w - X0 - 40;
    g += `<path d="M${X0 + 26} ${y}L${X0 + 26 + L} ${y - L * Math.tan(half)}L${X0 + 26 + L} ${y + L * Math.tan(half)}Z" fill="${col}" opacity=".07"/><circle cx="${X0 + 26}" cy="${y}" r="4" fill="${col}" data-tip="${esc(x.type)} ${esc(x.model || '')} at ${x.mount_h_m} m"/><text x="${X0 + 44 + i * 150}" y="${y - 8}" style="fill:${col}">${esc(x.type)} · ${x.mount_h_m} m</text>`; });
  return `<svg class="ch" viewBox="0 0 ${w} ${h}">${g}</svg>`;
}

// ---------- pieces
const card = (type, x) => `<a class="card" href="#/item/${type}/${encodeURIComponent(x.id)}"><span class="ty">${esc(type)}</span><h3>${esc(x.name)}</h3><span class="id">${esc(x.id)}</span><p>${esc(x.summary || '')}</p><div class="chips">${chipsFor(type, x).join('')}</div></a>`;
function chipsFor(type, x) { const c = x.card || {}, o = []; if (x.visibility === 'private') o.push('<span class="chip priv">private</span>');
  const na = Object.values(c.provenance || {}).filter(l => l === 'assumed').length; if (na) o.push(`<span class="chip" style="color:#ffb000">${na} assumed</span>`);
  if (type === 'dataset') { o.push(`<span class="chip">${fmtN(c.frames)} frames</span>`); if (c.source) o.push(`<span class="chip">${esc(c.source)}</span>`); if (c.size_gb) o.push(`<span class="chip">${c.size_gb} GB</span>`); }
  if (type === 'model') { if (c.family) o.push(`<span class="chip">${esc(c.family)}</span>`); if (c.map50 != null) o.push(`<span class="chip">mAP50 ${c.map50}</span>`); if (c.jetson) o.push(`<span class="chip">${c.jetson.latency_ms} ms ${esc(c.jetson.precision)}</span>`); }
  if (type === 'robot') { o.push(`<span class="chip">${esc(c.form)}</span>`); o.push(`<span class="chip">${(c.sensors || []).length} sensors</span>`); }
  if (type === 'twin') (c.renderer || []).forEach(r => o.push(`<span class="chip">${esc(r)}</span>`));
  if (type === 'scenario') o.push(`<span class="chip">${esc(c.expected_finding || '')}</span>`);
  if (type === 'suite') o.push(`<span class="chip">${(c.scenarios || []).length} scenarios</span>`);
  return o; }
const statusEl = s => `<span class="st ${esc(s)}">${esc(s)}</span>`;
function runsTable(runs, d) {
  return `<div class="tw"><table><tr><th>Run</th><th>Status</th><th>Kind</th><th>Model</th><th>Node</th><th>Started</th><th>Time</th><th>Best</th></tr>${runs.map(r => `<tr class="row" onclick="location.hash='#/run/${r.id}'"><td><b style="font-weight:500">${esc(r.name)}</b><div class="dim mono" style="font-size:11px">${esc(r.id)}</div></td><td>${statusEl(r.status)}</td><td class="mut">${esc(r.kind)}</td><td class="mut">${esc(r.model_id || '–')}</td><td class="mono mut">${esc(r.node || '–')}</td><td class="mut">${ago(r.started)}</td><td class="mono">${dur(r.started, r.ended)}</td><td class="mono">${r.summary?.best_map50 != null ? 'mAP ' + r.summary.best_map50 : r.summary?.trials ? r.summary.trials + ' trials' : '–'}</td></tr>`).join('')}</table></div>`;
}
function computeTimeline(tel, nodes, runs, key = 'gpu_util', h = 200, w = 640) {
  const series = nodes.map((n, i) => ({ name: n.name || n.id, color: C[i + 1], pts: tel.filter(s => s.node === n.id && s[key] != null).map(s => [Date.parse(s.t), s[key]]) }));
  const runCol = {}; runs.forEach((r, i) => runCol[r.id] = C[(i + 2) % C.length]);
  const bands = runs.filter(r => r.started).map(r => ({ x0: Date.parse(r.started), x1: r.ended ? Date.parse(r.ended) : Date.now(), color: runCol[r.id], label: `${r.name} on ${r.node}` }));
  const ts = tel.map(x => Date.parse(x.t)), span = ts.length ? Math.max(...ts) - Math.min(...ts) : 0;
  const fmtT = v => { const d = new Date(v); return d.getHours().toString().padStart(2, '0') + ':' + (span < 6 * 3600e3 ? d.getMinutes().toString().padStart(2, '0') : '00'); };
  return lineChart({ series, h, w, xfmt: fmtT, yfmt: key === 'gpu_util' ? v => v + '%' : key === 'power_w' ? v => v + ' W' : key === 'mem_gb' ? v => v + ' GB' : v => v + '°', ylo: 0, yhi: key === 'gpu_util' ? 100 : undefined, bands, area: true });
}
// ---------- plain words: every panel says what it shows and how to read it
const panel = (cls, title, how, body, right = '') => `<div class="panel ${cls}"><div class="hd"><h2>${title}</h2>${right ? `<span class="mono">${right}</span>` : ''}</div>${how ? `<p class="how">${how}</p>` : ''}${body}</div>`;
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
    return `<div class="evrow"><span>${esc(a)} <span class="dim">${esc(b)}</span></span><div class="meter" data-tip="${r.passes} of ${r.trials} found · 95% range ${pct(lo)}–${pct(hi)} · to show ≥${target * 100}% with no misses takes ${need} tries"><b class="${v === 'proven' ? 'ok' : ''}" style="width:${(prog * 100).toFixed(0)}%;background:${col}"></b></div><span class="mono" style="font-size:12px;color:${col}">${r.passes}/${r.trials} · ${v}</span></div>`; }).join('');
}

// ---------- views
async function latestReplay(models) {
  const m = models.find(x => x.card?.replay); if (!m) return null;
  try { const r = await fetch('/api/blob/' + m.card.replay); if (!r.ok) return null; return { model: m, man: await r.json() }; } catch { return null; }
}
async function vDashboard() {
  const d = await api('/summary'); setMode(d);
  const byNew = (a, b) => Date.parse(b.updated || 0) - Date.parse(a.updated || 0);
  const models = d.items.filter(i => i.type === 'model').sort(byNew), datasets = d.items.filter(i => i.type === 'dataset');
  const running = d.runs.filter(r => r.status === 'running'), latest = running[0] || d.runs.find(r => r.kind === 'train') || d.runs[0];
  const gpuH = d.runs.reduce((a, r) => a + (r.ended ? (Date.parse(r.ended) - Date.parse(r.started)) / 3600e3 : 0), 0);
  const frames = datasets.reduce((a, x) => a + (x.card?.frames || 0), 0);
  const results = d.results; const evm = models.find(m => m.card?.eval); const ev = evm?.card?.eval;
  const suiteModels = [...new Set(results.map(r => r.model_id))]; const evModel = evm?.id && suiteModels.includes(evm.id) ? evm.id : suiteModels.at(-1);
  const runDetail = latest ? (await api('/runs/' + latest.id)).run : null; const rp = await latestReplay(models);
  const ds = datasets.find(x => x.card?.coverage) || datasets[0]; const shipModels = models.filter(m => m.card?.jetson && m.card.family === 'detector');
  const best = runDetail?.summary?.best_map50 ?? (runDetail?.series?.['val/map50'] || []).reduce((a, p) => Math.max(a, p[1]), 0);
  const kpi = (v, label, how) => `<div class="kpi" title="${esc(how)}"><b>${v}</b><span>${label}</span></div>`;
  const recall = ev?.recall ? Object.entries(ev.recall).filter(([, v]) => v != null).sort((a, b) => b[1] - a[1]).map(([k, v]) => [k.replace('_', ' '), v, v >= .9 ? 'var(--ok)' : v >= .6 ? C[0] : 'var(--bad)']) : [];
  const rc = ev?.range_check ? Object.entries(ev.range_check) : [];
  const f0 = rp?.man?.frames?.[0];
  return `<div class="eb">Gym</div><h1>Training, load and evidence.</h1><p class="sub">Where the patrol models are trained and tested. The DGX trains them on simulator images and reports only numbers here: how training went, what each model finds, and how sure we can be.</p>
  <div class="kpis">
    ${kpi(models.length, 'models', 'Trained models with a card on the hub')}
    ${kpi(fmtN(frames), 'training images', 'Labelled images in all datasets')}
    ${kpi(fmtN(results.reduce((a, r) => a + r.trials, 0)), 'objects tested', 'Objects the models were asked to find in held-out test images')}
    ${kpi(running.length + (running.length ? '<i>● live</i>' : ''), 'training now', 'Runs in progress')}
    ${kpi(gpuH < 1 ? Math.round(gpuH * 60) + ' min' : gpuH.toFixed(1) + ' h', 'GPU time used', 'Wall-clock time of finished runs')}
    ${kpi(best ? (+best).toFixed(2) : '–', 'latest score', 'Best validation mAP50 of the latest run: 0 finds nothing, 1 is perfect')}
  </div>
  <div class="grid g12">
    ${panel('s7', runDetail ? (running.length ? 'Training now: ' : 'Latest run: ') + esc(runDetail.name) : 'Latest run', 'Top: the training loss, how wrong the model still is (should fall). Bottom: the validation score on images it never trained on (should rise). One step on the x-axis is one pass over the training images.',
      runDetail ? lineChart({ series: [{ name: 'training loss', pts: runDetail.series['train/loss'] || [] }], w: 640, h: 150, xlab: 'epoch', area: true }) + lineChart({ series: [{ name: 'validation score', color: C[2], pts: runDetail.series['val/map50'] || [] }], w: 640, h: 130, yfmt: v => v.toFixed(2), xlab: 'epoch' }) + `<a class="btn" href="#/run/${runDetail.id}" style="margin-top:10px">Open run →</a>` : '<div class="empty">No runs yet</div>', runDetail ? statusEl(runDetail.status) : '')}
    ${panel('s5', 'What the latest model finds', `Share of objects it found in the test images, by kind of object. Green ≥ 90 %, amber ≥ 60 %, red below. ${ev ? `Measured on ${ev.images} test images.` : ''}`,
      recall.length ? barsH(recall, { w: 460, fmt: v => pct(v, 0) }) + `<div class="note">${esc(evm.id)} · overall mAP50 ${ev.map50} · ${ev.ms_per_image} ms per image on the DGX</div>` : '<div class="empty">Appears after a run is scored</div>')}
    ${panel('s5', 'Watch the model', 'Sample test images from the robot camera with the model\'s boxes on top: green = found, red dashed = missed, amber = false alarm.',
      f0 ? `<a href="#/watch/${encodeURIComponent(rp.model.id)}" class="thumb"><img src="/api/blob/${esc(f0.key)}" alt="">${overlay(f0)}</a><a class="btn a" href="#/watch/${encodeURIComponent(rp.model.id)}" style="margin-top:10px">Play ${rp.man.frames.length} frames →</a>` : '<div class="empty">Appears after a run is scored with sample frames</div>')}
    ${panel('s7', 'How far it sees', 'Found / tried for the robot\'s claimed detection ranges (30 m by day, 15 m at night: assumed until measured on the robot). Bars show the 95 % range of the true rate.',
      rc.length ? ciRows(rc.map(([k, v]) => ({ label: k, k: v.passes, n: v.trials }))) : '<div class="empty">Appears after a run is scored</div>')}
    ${panel('s7', 'Evidence toward ≥ 95 % detection', 'Each row is one kind of object in one light and weather. The bar fills as tests accumulate: proving ≥ 95 % with no misses takes 59 tries. "Proven" only when even the cautious estimate clears 95 %.',
      evidenceRows(results, evModel), esc(evModel || ''))}
    ${panel('s5', 'Training data', 'What the models learn from. All synthetic: rendered by the simulator with exact labels.',
      ds ? (ds.card?.coverage ? heatmap(ds.card.coverage.weather, ds.card.coverage.tod, ds.card.coverage.weather.map((_, wi) => ds.card.coverage.tod.map((__, ti) => ds.card.coverage.grid[ti][wi])), { title: 'frames' }) : `<dl class="kv"><dt>images</dt><dd>${fmtN(ds.card?.frames)}</dd><dt>scenes</dt><dd>${fmtN(ds.card?.captures)}</dd><dt>sites</dt><dd>${esc((ds.card?.sites || []).join(', '))}</dd><dt>camera</dt><dd>${esc(ds.card?.camera || '')}</dd><dt>conditions</dt><dd style="white-space:normal">${esc(ds.card?.conditions || '')}</dd></dl>`) +
        (ds.card?.classes && !Array.isArray(ds.card.classes) ? `<div style="margin-top:14px">${barsH(Object.entries(ds.card.classes).sort((a, b) => b[1] - a[1]), { w: 420 })}</div>` : '') : '<div class="empty">No dataset yet</div>', esc(ds?.id || ''))}
    ${panel('s12', 'Machine load', 'How busy each GPU machine is (0–100 %). Shaded bands mark when a run was using it; hover them for the run name.', computeTimeline(d.telemetry, d.nodes, d.runs, 'gpu_util', 220, 1300), 'last 72 h')}
    ${shipModels.length ? panel('s6', 'Accuracy vs on-robot cost', 'Right = slower on the robot, up = better at night, bigger bubble = more power.', scatter(shipModels.map((m, i) => ({ x: m.card.jetson.latency_ms, y: m.card.map50_night ?? m.card.map50, r: 4 + m.card.jetson.power_w * 0.7, label: m.name.replace('Patrol detector ', 'det-'), tip: `${m.name}<br>night mAP50 ${m.card.map50_night} · ${m.card.jetson.latency_ms} ms · ${m.card.jetson.power_w} W`, color: C[i] })), { xlab: 'latency ms', ylab: 'night mAP50', yfmt: v => v.toFixed(2), h: 230 })) : ''}
    ${models.some(m => m.card?.parent) ? panel('s6', 'Model family tree', 'Which model was trained from which.', lineage(models) + legend([['detector', C[0]], ['quantised build', C[2]], ['vision-language', C[3]]])) : ''}
    ${panel('s12', 'Recent runs', 'Every training or test run, newest first. Click one for its curves.', runsTable(d.runs.slice(0, 8)), '<a href="#/runs">all runs →</a>')}
    ${d.jobs.length ? panel('s12', 'Job queue', 'Work waiting for a GPU machine to pick up. Machines only take job types they have approved.', `<div class="tw"><table><tr><th>Job</th><th>Type</th><th>Status</th><th>Node</th><th>Params</th><th>Created</th></tr>${d.jobs.map(j => `<tr><td class="mono">${esc(j.id)}</td><td>${esc(j.type)}</td><td>${statusEl(j.status)}</td><td class="mono mut">${esc(j.node || 'any')}</td><td class="mono mut" style="white-space:normal;max-width:360px">${esc(JSON.stringify(j.params))}</td><td class="mut">${ago(j.created)}</td></tr>`).join('')}</table></div>`) : ''}
  </div>`;
}
function ciRows(rows, target = .95) {   // [{label, k, n}] → bar per row: dot = measured rate, band = 95 % range
  const w = MOB() ? 420 : 640, lw = MOB() ? 150 : 210, rowh = 34, X = scale(0, 1, lw, w - 60); let g = '';
  for (const v of [0, .5, .9, 1]) g += `<line class="gd" x1="${X(v)}" x2="${X(v)}" y1="0" y2="${rows.length * rowh}"/><text x="${X(v)}" y="${rows.length * rowh + 14}" text-anchor="middle">${v * 100}%</text>`;
  rows.forEach((r, i) => { const y = i * rowh + rowh / 2; if (!r.n) { g += `<text x="${lw - 10}" y="${y + 4}" text-anchor="end" style="fill:var(--ink)">${esc(r.label)}</text><text x="${lw}" y="${y + 4}" class="dim">no such objects in the test images</text>`; return; }
    const [lo, hi] = cp(r.k, r.n), p = r.k / r.n, col = verdict(r.k, r.n, target)[1];
    g += `<text x="${lw - 10}" y="${y + 4}" text-anchor="end" style="fill:var(--ink)">${esc(r.label)}</text><line x1="${X(lo)}" x2="${X(hi)}" y1="${y}" y2="${y}" stroke="${col}" stroke-width="7" stroke-linecap="round" opacity=".35"/><circle cx="${X(p)}" cy="${y}" r="5" fill="${col}" data-tip="${r.k} of ${r.n} found · ${pct(p)} · 95% range ${pct(lo)}–${pct(hi)}"/><text x="${w - 84}" y="${y + 4}">${r.k}/${r.n}</text>`; });
  return `<svg class="ch" viewBox="0 0 ${w} ${rows.length * rowh + 20}">${g}</svg>`;
}
function overlay(f, { labels = false } = {}) {   // boxes over a replay frame: green found, red dashed missed, amber false alarm
  const W = f.w || 800, H = f.h || 500; let g = '';
  const R = (b, col, dash, txt) => `<rect x="${b[0] * W}" y="${b[1] * H}" width="${(b[2] - b[0]) * W}" height="${(b[3] - b[1]) * H}" fill="none" stroke="${col}" stroke-width="${labels ? 2.5 : 3}" ${dash ? 'stroke-dasharray="7 5"' : ''}/>` + (labels && txt ? `<text x="${b[0] * W + 2}" y="${Math.max(12, b[1] * H - 4)}" style="fill:${col};font:600 13px var(--fm)">${esc(txt)}</text>` : '');
  for (const gt of f.gt || []) if (!gt[6]) g += R(gt.slice(1, 5), '#ff5a4a', true, `missed ${gt[0]}${gt[5] != null ? ' · ' + gt[5] + ' m' : ''}`);
  for (const p of f.pred || []) g += R(p.slice(1, 5), p[6] ? '#4fd07f' : '#ffb000', false, `${p[6] ? '' : 'false alarm: '}${p[0]} ${Math.round(p[5] * 100)}%`);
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
  if (type === 'robot') extra = (c.brain ? panel('s12', 'Brain', 'What this robot thinks with and its job in a mixed fleet. Generic profile: values are assumed until measured on the robot. <a href="/ecosystem/#brains" style="color:var(--amb)">Compare all robot brains →</a>',
    `<div class="chips" style="margin-bottom:12px">${(c.brain.roles || []).map(x => `<span class="chip">${esc(x)}</span>`).join(' ')}</div><dl class="kv"><dt>compute</dt><dd>${esc(c.brain.compute_tier || '')}</dd><dt>models</dt><dd style="white-space:normal">${esc((c.brain.models || []).join(' · '))}</dd><dt>fusion</dt><dd style="white-space:normal">${esc(c.brain.fusion || '')}</dd><dt>channels</dt><dd style="white-space:normal">${esc((c.brain.channels || []).join(' · '))}</dd><dt>helps by</dt><dd style="white-space:normal">${esc(c.brain.helps_by || '')}</dd></dl>`, esc(c.brain.class || '')) : '') +
    `<div class="panel s12"><div class="hd"><h2>Sensor mounts</h2><span class="mono">side view · what each sensor can and cannot see</span></div>${sensorMount(c)}</div>`;
  if (type === 'dataset' && c.coverage) extra = `<div class="panel s6"><div class="hd"><h2>Conditions coverage</h2><span class="mono">frames</span></div>${heatmap(c.coverage.weather, c.coverage.tod, c.coverage.weather.map((_, wi) => c.coverage.tod.map((__, ti) => c.coverage.grid[ti][wi])), { title: 'frames' })}</div><div class="panel s6"><div class="hd"><h2>Class balance</h2><span class="mono">labelled instances</span></div>${barsH(Object.entries(c.classes || {}).sort((a, b) => b[1] - a[1]))}</div>`;
  if (type === 'model') { const all = (await api('/items?type=model')).items; const res = (await api('/results')).results.filter(r => r.model_id === x.id);
    extra = `<div class="panel s7"><div class="hd"><h2>Lineage</h2></div>${lineage(all)}</div><div class="panel s5"><div class="hd"><h2>On the robot</h2></div>${c.jetson ? `<dl class="kv"><dt>board</dt><dd>${esc(c.jetson.board)}</dd><dt>precision</dt><dd>${esc(c.jetson.precision)}</dd><dt>latency</dt><dd>${c.jetson.latency_ms} ms</dd><dt>power</dt><dd>${c.jetson.power_w} W</dd></dl>` : '<div class="empty">No on-robot build measured yet</div>'}</div>` +
      (res.length ? `<div class="panel s12"><div class="hd"><h2>Benchmark evidence</h2><span class="mono">${esc(res[0].suite_id)}</span></div>${evidenceRows(res, x.id)}</div>` : ''); }
  if (type === 'scenario') { const res = (await api('/results')).results.filter(r => r.scenario_id === x.id);
    extra = `<div class="panel s12"><div class="hd"><h2>Results by model</h2><span class="mono">pass rate with 95% interval</span></div>${ciBars(res)}</div>`; }
  if (type === 'suite') extra = `<div class="panel s12"><div class="hd"><h2>Scenarios</h2></div><div class="cards">${(await api('/items?type=scenario')).items.filter(s => (c.scenarios || []).includes(s.id)).map(s => card('scenario', s)).join('')}</div><div style="margin-top:14px"><a class="btn a" href="#/bench/${x.id}">Open leaderboard →</a></div></div>`;
  if (type === 'twin') extra = `<div class="panel s12"><div class="hd"><h2>Layers</h2><span class="mono">strongest first</span></div><div class="chips">${(c.layers || []).map(l => `<span class="chip">${esc(l)}</span>`).join('') || '<span class="dim">not listed</span>'}</div><div class="note">Confidential twins publish only this card and a fingerprint; their files stay on the owner's hardware, where runners test against them.</div></div>`;
  const pv = c.provenance || {};
  const rows = Object.entries(c).filter(([k, v]) => k !== 'provenance' && (typeof v !== 'object' || v === null)).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${pv[k] ? `<span title="${esc(pv[k])}" style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${LV[pv[k]] || '#9aa09d'};margin-right:8px"></span>` : ''}${esc(v)}${pv[k] ? ` <span class="dim mono" style="font-size:11px">${esc(pv[k])}</span>` : ''}</dd>`).join('');
  const pvCount = Object.values(pv).reduce((a, l) => (a[l] = (a[l] || 0) + 1, a), {});
  const pvBar = Object.keys(pvCount).length ? `<div class="legend" style="margin:0 0 14px">${Object.entries(pvCount).map(([l, n]) => `<span><i style="background:${LV[l] || '#9aa09d'}"></i>${n} ${esc(l)}</span>`).join('')}</div>` : '';
  return `<a class="back" href="#/explore/${type}">← ${TYPES[type]}</a><div class="eb">${esc(type)}${x.visibility === 'private' ? ' · private' : ''}</div><h1>${esc(x.name)}</h1><p class="sub"><span class="mono dim">${esc(x.id)}</span><br>${esc(x.summary || '')}</p>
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
async function vRun(id) {
  const d = await api('/runs/' + id); setMode(d); const r = d.run; const tel = await api('/telemetry'); const s = r.series || {};
  const t0 = Date.parse(r.started), t1 = r.ended ? Date.parse(r.ended) : Date.now(); const samp = tel.samples.filter(x => x.node === r.node && Date.parse(x.t) >= t0 - 60e3 && Date.parse(x.t) <= t1 + 60e3);
  const main = ['train/loss', 'val/map50'].filter(k => s[k]);
  const lossParts = Object.keys(s).filter(k => k.startsWith('train/loss_') && !k.endsWith('_aux'));
  const valAll = ['val/mAP_50', 'val/mAP_75', 'val/mAP_50_95'].filter(k => s[k]);
  const lr = ['train/lr'].filter(k => s[k]);
  const avg = k => { const v = samp.filter(x => x[k] != null); return v.length ? v.reduce((a, x) => a + x[k], 0) / v.length : null; }; const kwh = avg('power_w') != null ? avg('power_w') * (t1 - t0) / 3600e3 / 1000 : null;
  const model = r.model_id ? await api('/items/model/' + r.model_id).catch(() => null) : null; const ev = model?.item?.card?.eval;
  const partName = { 'train/loss_ce': 'class (what it is)', 'train/loss_bbox': 'box position', 'train/loss_giou': 'box overlap' };
  return `<a class="back" href="#/runs">← Runs</a><div class="eb">${esc(r.kind)} run · ${esc(r.id)}</div><h1>${esc(r.name)}</h1><p class="sub">${statusEl(r.status)} · on <span class="mono">${esc(r.node || '–')}</span> · started ${ago(r.started)} · took ${dur(r.started, r.ended)}${r.parent_id ? ` · continues <a href="#/run/${r.parent_id}" style="color:var(--amb)">${esc(r.parent_id)}</a>` : ''}${model?.item?.card?.replay ? ` · <a href="#/watch/${encodeURIComponent(r.model_id)}" style="color:var(--amb)">watch the model →</a>` : ''}</p>
  <div class="kpis">
    <div class="kpi" title="Best validation mAP50 during training (0–1)"><b>${r.summary?.best_map50 ?? '–'}</b><span>best validation score</span></div>
    <div class="kpi" title="mAP50 on the held-out test images after training"><b>${ev?.map50 ?? '–'}</b><span>test score</span></div>
    <div class="kpi" title="Average GPU utilisation while the run was going"><b>${avg('gpu_util') != null ? avg('gpu_util').toFixed(0) + '%' : '–'}</b><span>GPU busy</span></div>
    <div class="kpi" title="Energy, from the machine's power readings"><b>${kwh != null ? kwh.toFixed(2) : '–'}</b><span>kWh used</span></div>
    <div class="kpi" title="Passes over the training images"><b>${s['train/loss'] ? s['train/loss'].length : '–'}</b><span>epochs</span></div>
    <div class="kpi"><b>${r.model_id ? esc(r.model_id.split('/')[1]) : '–'}</b><span>model</span></div></div>
  <div class="grid g12">${main.map(k => panel('s6', metricName(k), metricHow(k), lineChart({ series: [{ name: metricName(k), color: k.includes('val') ? C[2] : C[0], pts: s[k] }], xlab: 'epoch', yfmt: k.includes('map') ? v => v.toFixed(2) : fmtN, area: true }), s[k].length + ' points')).join('')}
  ${valAll.length ? panel('s6', 'Validation scores, loose to strict', 'mAP50 counts a box as right when it overlaps the true one by half; mAP75 asks for three quarters; mAP 50–95 averages all levels. The gap between them shows how tight the boxes are.', lineChart({ series: valAll.map((k, i) => ({ name: k.replace('val/', '').replace('_', ' '), color: C[i + 1], pts: s[k] })), xlab: 'epoch', yfmt: v => v.toFixed(2) })) : ''}
  ${lossParts.length ? panel('s6', 'What the loss is made of', 'The training loss split into its parts: naming the object correctly, placing the box, and box overlap. All should fall.', lineChart({ series: lossParts.map((k, i) => ({ name: partName[k] || k.replace('train/', ''), color: C[i + 3], pts: s[k] })), xlab: 'epoch', yfmt: v => v.toFixed(2) })) : ''}
  ${lr.length ? panel('s6', 'Learning rate', 'How big each learning step is. It usually warms up, then decays so the model settles.', lineChart({ series: [{ name: 'learning rate', color: C[1], pts: s['train/lr'] }], h: 170, xlab: 'epoch', yfmt: v => v.toExponential(0) })) : ''}
  ${panel('s6', 'Machine load during the run', 'GPU busy (%) and power draw while this run was going. Low GPU use usually means the run waited on data.', samp.length ? lineChart({ series: [{ name: 'GPU busy %', color: C[1], pts: samp.map(x => [Date.parse(x.t), x.gpu_util]) }, { name: 'power, % of 240 W', color: C[4], pts: samp.map(x => [Date.parse(x.t), (x.power_w || 0) / 2.4]) }], h: 180, ylo: 0, yhi: 100, xfmt: v => { const t = new Date(v); return t.getHours() + ':' + String(t.getMinutes()).padStart(2, '0'); }, yfmt: v => v.toFixed(0) }) : '<div class="empty">No load reports during this run</div>')}
  ${panel('s6', 'Settings', 'The settings this run used, so it can be repeated exactly.', `<pre>${esc(JSON.stringify(r.config, null, 2))}</pre>`, esc(r.dataset_id || ''))}</div>`;
}
async function vBench(suite) {
  const d = await api('/results?suite=' + encodeURIComponent(suite)); setMode(d); const res = d.results; const scen = (await api('/items?type=scenario')).items; const suites = (await api('/items?type=suite')).items; const me = suites.find(x => x.id === suite);
  const models = [...new Set(res.map(r => r.model_id))]; const sids = [...new Set(res.map(r => r.scenario_id))]; const nm = id => (scen.find(s => s.id === id) || {}).name || id, known = id => scen.some(s => s.id === id);
  const cell = (s, m) => { const r = res.filter(x => x.scenario_id === s && x.model_id === m).at(-1); if (!r) return '<td class="dim">–</td>'; const p = r.passes / r.trials, [lo, hi] = cp(r.passes, r.trials), [v, col] = verdict(r.passes, r.trials, .95);
    return `<td data-tip="${r.passes}/${r.trials} · CI ${pct(lo)}–${pct(hi)} · ${v}"><div style="display:flex;align-items:center;gap:8px"><span class="mono" style="color:${col};min-width:46px">${pct(p, 0)}</span><div class="meter" style="width:80px"><b style="width:${p * 100}%;background:${col};opacity:.8"></b></div><span class="dim mono" style="font-size:11.5px">n=${r.trials}</span></div></td>`; };
  const agree = res.filter(r => r.extra?.field_rate != null).map((r, i) => ({ x: r.passes / r.trials, y: r.extra.field_rate, r: 6, label: '', tip: `${nm(r.scenario_id)} · ${r.model_id.split('/')[1]}<br>twin ${pct(r.passes / r.trials)} · field ${pct(r.extra.field_rate)}`, color: C[models.indexOf(r.model_id)] }));
  const ttd = res.filter(r => r.extra?.ttd_s_p50 && r.model_id === models.at(-1)).map(r => [nm(r.scenario_id).split(' · ')[0], r.extra.ttd_s_p50]);
  return `<div class="eb">Benchmark · ${esc(suite)}</div><h1>${esc(me ? me.name : 'Leaderboard')}</h1>${suites.length > 1 ? `<div class="chips" style="margin:6px 0 10px">${suites.map(x => `<a class="chip${x.id === suite ? ' on' : ''}" href="#/bench/${x.id}">${esc(x.name)}</a>`).join(' ')}</div>` : ''}<p class="sub">${esc(me?.summary || '')} Each cell is found ÷ tried, with its 95 % range. <b style="color:var(--ok)">Green</b>: proven above 95 % even on a cautious estimate. <b style="color:var(--amb)">Amber</b>: not enough tries yet to tell. <b style="color:var(--bad)">Red</b>: clearly below 95 %. Hover a cell for the numbers.</p>
  <div class="grid g12"><div class="panel s12"><div class="tw"><table><tr><th>Scenario</th>${models.map(m => `<th>${esc(m.split('/')[1])}</th>`).join('')}</tr>${sids.map(s => `<tr><td>${known(s) ? `<a href="#/item/scenario/${encodeURIComponent(s)}">${esc(nm(s))}</a>` : `<span>${esc(nice(s))}</span>`}</td>${models.map(m => cell(s, m)).join('')}</tr>`).join('')}</table></div></div>
  <div class="panel s6"><div class="hd"><h2>Twin vs field agreement</h2><span class="mono">same scenario, same model</span></div>${scatter(agree, { xlab: 'pass rate in twin', ylab: 'pass rate in field', xfmt: v => pct(v, 0), yfmt: v => pct(v, 0), diag: true, h: 260 })}<div class="note">Points below the diagonal: the twin is optimistic. A twin metric only gates releases once it ranks models the way the field does.</div></div>
  <div class="panel s6"><div class="hd"><h2>Time to detect</h2><span class="mono">median seconds · ${esc(models.at(-1) || '')}</span></div>${barsH(ttd, { fmt: v => v + ' s', color: C[4] })}</div></div>`;
}
async function vCompute() {
  const d = await api('/telemetry'); setMode(d); const runs = (await api('/runs')).runs;
  const last = n => d.samples.filter(s => s.node === n.id).at(-1) || {}; const r0 = v => v == null ? '–' : Math.round(v);
  const HOW = { gpu_util: ['GPU busy', 'Share of time the GPU was computing. Near 100 % during training is good; low means it waited on data.'],
    mem_gb: ['Memory in use', 'Memory the machine is using, in GB. The DGX Spark shares 121 GB between CPU and GPU.'],
    power_w: ['Power draw', 'Electrical power in watts. Multiply by hours for energy.'], temp_c: ['Temperature', 'GPU temperature in °C. Sustained readings above about 85 °C would slow it down.'] };
  const hrs = runs.filter(r => r.started).map((r, i) => [r.name, +(((r.ended ? Date.parse(r.ended) : Date.now()) - Date.parse(r.started)) / 3600e3).toFixed(2), C[i % C.length]]);
  const kwh = n => { const xs = d.samples.filter(x => x.node === n.id && Date.parse(x.t) > Date.now() - 864e5).sort((a, b) => Date.parse(a.t) - Date.parse(b.t)); let e = 0;
    for (let i = 1; i < xs.length; i++) { const dt = Math.min(300, (Date.parse(xs[i].t) - Date.parse(xs[i - 1].t)) / 1000); e += (xs[i].power_w || 0) * dt; } return e / 3.6e6; };
  return `<div class="eb">Compute</div><h1>Machines and load</h1><p class="sub">Each GPU machine reports how busy it is while it trains (every 30 s during a run). Shaded bands show which run was using it. Empty charts just mean no machine is reporting right now.</p>
  <div class="grid g12">${d.nodes.length ? d.nodes.map(n => { const l = last(n); return panel('s6', esc(n.name || n.id), `Last report ${l.t ? ago(l.t) : '–'}.`, `<div class="kpis" style="grid-template-columns:repeat(4,1fr);margin-bottom:0"><div class="kpi"><b>${r0(l.gpu_util)}%</b><span>GPU busy</span></div><div class="kpi"><b>${r0(l.mem_gb)}</b><span>GB of ${n.mem_total_gb || '?'}</span></div><div class="kpi"><b>${r0(l.power_w)} W</b><span>power</span></div><div class="kpi"><b>${r0(l.temp_c)}°</b><span>temperature</span></div></div><div class="note" style="margin-top:12px">Energy in the last 24 h: <b>${kwh(n).toFixed(2)} kWh</b> · status: ${l.t && Date.now() - Date.parse(l.t) < 15 * 60e3 ? '<span style="color:var(--ok)">working</span>' : 'idle or offline'}</div>`, esc(n.hw || '')); }).join('') : panel('s12', 'No machine reporting', 'Machines report while a run is going. Start one with the one-line command on the Connect page.', '')}
  ${Object.entries(HOW).map(([k, [t, how]]) => panel('s6', t, how, computeTimeline(d.samples, d.nodes, runs, k, 180), '72 h')).join('')}
  ${panel('s12', 'Time per run', 'How long each run held a machine, in hours.', hrs.length ? barsH(hrs, { w: 1000, fmt: v => v + ' h' }) : '<div class="empty">No runs yet</div>')}</div>`;
}
function vDocs() {
  return `<div class="eb">Connect</div><h1>Connect a machine, publish a card</h1><p class="sub">A runner on your own hardware posts cards, run curves, results and machine load. Raw data, confidential twins and weights never leave it.</p>
  <div class="grid g12">${panel('s12', 'Start training on a GPU machine: one line', 'Run this in a terminal on the machine, inside tmux so it keeps going if you disconnect. It downloads the scripts, renders training images from the simulator, trains a patrol detector, scores it and saves everything in ~/fsp-runs/. With the two export lines, curves and scores appear here live; without them everything stays on the machine.', `<pre>tmux new -s gym
export HJ_URL=https://${esc(location.host)}
export HJ_RUNNER_TOKEN='…'      # the RUNNER_TOKEN secret set in Cloudflare
curl -fsSL https://${esc(location.host)}/get/gym.sh | bash             # quick: ~10 min
FULL=1 curl -fsSL https://${esc(location.host)}/get/gym.sh | bash      # proper: ~1.5 h
LONG=1 curl -fsSL https://${esc(location.host)}/get/gym.sh | bash      # overnight: ~8–10 h</pre>`)}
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
  return `<div class="eb">Watch · ${esc(m.id)}</div><h1>What the model sees</h1><p class="sub">${man.frames.length} test frames from the robot's camera in the simulator, images the model never trained on. <b style="color:#4fd07f">Green</b> = found, <b style="color:#ff5a4a">red dashed</b> = missed, <b style="color:#ffb000">amber</b> = false alarm. Confidence threshold ${Math.round(man.conf * 100)} %.</p>
  ${withRp.length > 1 ? `<div class="chips" style="margin:-10px 0 16px">${withRp.map(x => `<a class="chip${x.id === id ? ' on' : ''}" href="#/watch/${encodeURIComponent(x.id)}">${esc(x.name)}</a>`).join(' ')}</div>` : ''}
  <div class="grid g12"><div class="panel s8"><div class="player" id="pl"></div>
    <div class="pctl"><button class="btn" id="pv">◀</button><button class="btn a" id="pp">▶ Play</button><button class="btn" id="nx">▶︎▶︎</button><input type="range" id="sl" min="0" value="0"><span class="mono" id="pn"></span>
    <select id="pf" class="btn"><option value="all">all frames</option><option value="err">with mistakes</option><option value="miss">with misses</option><option value="fa">with false alarms</option><option value="person">with people</option><option value="fence_damage">with fence damage</option><option value="night">night or dusk</option></select></div></div>
    <div class="panel s4"><div class="hd"><h2>This frame</h2></div><div id="pi"></div></div>
    ${panel('s12', 'Model at a glance', 'Overall numbers for this model on the whole test set.', `<dl class="kv"><dt>test score (mAP50)</dt><dd>${ev.map50 ?? '–'}</dd><dt>test images</dt><dd>${ev.images ?? '–'}</dd><dt>speed on the DGX</dt><dd>${ev.ms_per_image ?? '–'} ms per image</dd><dt>found, by class</dt><dd style="white-space:normal">${Object.entries(ev.recall || {}).filter(([, v]) => v != null).map(([k, v]) => `${esc(k.replace('_', ' '))} ${pct(v, 0)}`).join(' · ')}</dd></dl>${ev.run_id ? `<a class="btn" href="#/run/${ev.run_id}" style="margin-top:10px">Training run →</a>` : ''}`)}</div>`;
}
const WATCH = { frames: [], i: 0, filter: 'all', timer: null };
function watchList() { const f = WATCH.filter, F = WATCH.frames; return F.map((x, i) => [x, i]).filter(([x]) => f === 'all' || (f === 'err' && (x.misses || x.false_alarms)) || (f === 'miss' && x.misses) || (f === 'fa' && x.false_alarms) || (f === 'night' && ['night', 'dusk'].includes(x.cond?.tod)) || ((f === 'person' || f === 'fence_damage') && x.gt.some(g => g[0] === f))).map(([, i]) => i); }
function watchShow() {
  const L = watchList(), pl = $('#pl'); if (!pl) return; const sl = $('#sl'); sl.max = Math.max(0, L.length - 1);
  if (!L.length) { pl.innerHTML = '<div class="empty">No frames match</div>'; $('#pi').innerHTML = ''; $('#pn').textContent = '0 / 0'; return; }
  WATCH.i = Math.min(WATCH.i, L.length - 1); sl.value = WATCH.i; const f = WATCH.frames[L[WATCH.i]];
  pl.innerHTML = `<img src="/api/blob/${esc(f.key)}" alt="">${overlay(f, { labels: true })}`; $('#pn').textContent = `${WATCH.i + 1} / ${L.length}`;
  const c = f.cond || {}; const found = f.gt.filter(g => g[6]).length;
  $('#pi').innerHTML = `<dl class="kv"><dt>site</dt><dd>${esc(c.site || '–')}</dd><dt>light</dt><dd>${esc(c.tod || '–')}</dd><dt>weather</dt><dd>${esc(c.weather || '–')}</dd><dt>found</dt><dd>${found} of ${f.gt.length}</dd><dt>false alarms</dt><dd>${f.false_alarms}</dd></dl>
    <div class="flist">${f.gt.map(g => `<div><i style="background:${g[6] ? '#4fd07f' : '#ff5a4a'}"></i>${esc(g[0].replace('_', ' '))}${g[5] != null ? ` <span class="dim">${g[5]} m</span>` : ''} <span class="dim">${g[6] ? 'found' : 'missed'}</span></div>`).join('')}${f.pred.filter(p => !p[6]).map(p => `<div><i style="background:#ffb000"></i>${esc(p[0].replace('_', ' '))} <span class="dim">false alarm · ${Math.round(p[5] * 100)}%</span></div>`).join('')}</div>`;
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

// ---------- router
async function render(top = true) {
  const h = decodeURIComponent(location.hash.slice(2)); const [a, ...rest] = h.split('/'); const app = $('#app');
  document.querySelectorAll('#tabs a').forEach(x => x.classList.toggle('on', x.dataset.r === (a === 'item' ? 'explore' : a === 'run' ? 'runs' : a || '')));
  try {
    let html;
    if (!a) html = await vDashboard();
    else if (a === 'explore') html = await vExplore(rest[0]);
    else if (a === 'item') html = await vItem(rest[0], rest.slice(1).join('/'));
    else if (a === 'runs') html = await vRuns();
    else if (a === 'run') html = await vRun(rest[0]);
    else if (a === 'bench') html = await vBench(rest.join('/'));
    else if (a === 'compute') html = await vCompute();
    else if (a === 'watch') html = await vWatch(rest.join('/'));
    else if (a === 'docs') html = vDocs();
    else html = '<div class="empty">Not found</div>';
    if (WATCH.timer) { clearInterval(WATCH.timer); WATCH.timer = null; }
    app.innerHTML = html; if (top) window.scrollTo(0, 0); if (a === 'watch') watchBind();
    const q = $('#q'); if (q) q.oninput = e => { sessionStorage.setItem('hjq', e.target.value); const pos = e.target.selectionStart; render(false).then(() => { const n = $('#q'); n.focus(); n.setSelectionRange(pos, pos); }); };
  } catch (e) { app.innerHTML = `<div class="empty">Could not load: ${esc(e.message)}</div>`; }
}
addEventListener('hashchange', () => render(true)); render(true);
setInterval(() => { if (!location.hash.slice(2) || location.hash.startsWith('#/run/') || location.hash === '#/compute') { for (const k in cache) delete cache[k]; if (!document.hidden) render(false); } }, 60000);
