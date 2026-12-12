'use strict';
// huggingJorge viz: light, hand-built SVG charts for the full-run story. Hairline grids, 1.5 px data strokes, adaptive
// scales that fit the data (with a faint 0-to-1 context strip where zooming could mislead), deltas and reference lines.
// No dependencies. Every chart returns an SVG string with role="img" and an aria-label; numbers keep their labels outside.
const VA = '#9fd8b8', VB = '#ff6a2b', VC = ['#9fd8b8', '#ff6a2b', '#0f766e', '#7c3aed', '#b91c1c', '#4d7c0f', '#0369a1', '#be185d'];
const vw = w => MOB() ? Math.max(300, Math.min(w, innerWidth - 56)) : w;
function fitDomain(vals, { clamp = null, minSpan = 0, pad = 0.18, include = [] } = {}) {   // a domain that hugs the data, padded, never narrower than minSpan
  const v = [...vals, ...include].filter(x => x != null && isFinite(x)); if (!v.length) return [0, 1];
  let lo = Math.min(...v), hi = Math.max(...v); const span = Math.max(hi - lo, minSpan || Math.abs(hi) * 0.02 || 1e-6), mid = (lo + hi) / 2;
  lo = Math.min(lo, mid - span / 2); hi = Math.max(hi, mid + span / 2); const p = (hi - lo) * pad; lo -= p; hi += p;
  if (clamp) { lo = Math.max(clamp[0], lo); hi = Math.min(clamp[1], hi); }
  const st = (() => { const t = ticks(lo, hi, 4); return t.length > 1 ? t[1] - t[0] : (hi - lo) / 4; })();
  lo = Math.floor(lo / st + 1e-9) * st; hi = Math.ceil(hi / st - 1e-9) * st; if (clamp) { lo = Math.max(clamp[0], lo); hi = Math.min(clamp[1], hi); }
  return [+lo.toFixed(10), +hi.toFixed(10)];
}
const svgOpen = (w, h, label) => `<svg class="ch vz" viewBox="0 0 ${w} ${h}" style="max-width:${w}px" role="img" aria-label="${esc(label)}">`;
const pth = (pts, X, Y) => pts.map((p, j) => (j ? 'L' : 'M') + X(p[0]).toFixed(1) + ' ' + Y(p[1]).toFixed(1)).join('');
function ema(pts, a = 0.35) { let s = null; return pts.map(([x, y]) => [x, s = s == null ? y : s + a * (y - s)]); }
function contextStrip(lo, hi, cur, { w = 160, fmt = v => v.toFixed(2) } = {}) {   // where the zoomed window sits on the full 0..1 range
  const X = v => 4 + (w - 8) * Math.max(0, Math.min(1, v));
  return `<span class="ctx" title="The chart is zoomed to ${fmt(lo)} to ${fmt(hi)}. This strip shows that window on the full 0 to 1 scale."><svg viewBox="0 0 ${w} 14" width="${w}" height="14" aria-hidden="true"><line x1="4" x2="${w - 4}" y1="7" y2="7" class="ctx-l"/><rect x="${X(lo)}" y="3" width="${Math.max(2, X(hi) - X(lo))}" height="8" rx="2" class="ctx-w"/>${cur != null ? `<circle cx="${X(cur)}" cy="7" r="2.6" class="ctx-d"/>` : ''}<text x="4" y="14" class="ctx-t">0</text><text x="${w - 4}" y="14" text-anchor="end" class="ctx-t">1</text></svg><em>zoomed to ${fmt(lo)} to ${fmt(hi)} of 0 to 1</em></span>`;
}

// line chart: adaptive y, optional EMA, interval ribbon, best marker, reference lines and a delta note
function vzLine({ series, band = null, refs = [], w = 600, h = 240, xfmt = v => v, yfmt = v => v.toFixed(2), clamp = null, minSpan = 0, best = false, smooth = false, label = 'chart', delta = null, endLabel = true, lowerBetter = false }) {
  w = vw(w); const all = series.flatMap(s => s.pts); if (all.length < 2) return '<div class="hero-wait">The curve appears once a second point arrives.</div>';
  const P = { l: 40, r: endLabel ? 64 : 14, t: 22, b: 26 };
  const x0 = Math.min(...all.map(p => p[0])), x1 = Math.max(...all.map(p => p[0]));
  const [y0, y1] = fitDomain(all.map(p => p[1]).concat(band ? band.flatMap(b => [b[1], b[2]]) : []), { clamp, minSpan, include: refs.map(r => r.y) });
  const X = scale(x0, x1 === x0 ? x0 + 1 : x1, P.l, w - P.r), Y = scale(y0, y1, h - P.b, P.t); let g = svgOpen(w, h, label);
  for (const v of ticks(y0, y1, 4)) g += `<line class="gd" x1="${P.l}" x2="${w - P.r}" y1="${Y(v)}" y2="${Y(v)}"/><text x="${P.l - 8}" y="${Y(v) + 4}" text-anchor="end">${esc(yfmt(v))}</text>`;
  for (const v of ticks(x0, x1, 5)) { const t = xfmt(v); if (t !== '') g += `<text x="${X(v)}" y="${h - 6}" text-anchor="middle">${esc(t)}</text>`; }
  if (band?.length > 1) g += `<path d="${band.map((b, j) => (j ? 'L' : 'M') + X(b[0]).toFixed(1) + ' ' + Y(b[2]).toFixed(1)).join('')}${[...band].reverse().map(b => 'L' + X(b[0]).toFixed(1) + ' ' + Y(b[1]).toFixed(1)).join('')}Z" class="band"/>`;
  for (const r of refs) g += `<line x1="${P.l}" x2="${w - P.r}" y1="${Y(r.y)}" y2="${Y(r.y)}" class="ref" style="stroke:${r.color || VB}"/><text x="${w - P.r - 2}" y="${Y(r.y) - 5}" text-anchor="end" class="reft" style="fill:${r.color || VB}">${esc(r.label)}</text>`;
  series.forEach((s, i) => { const col = s.color || VC[i % VC.length];
    if (smooth && s.pts.length > 3) { g += `<path d="${pth(s.pts, X, Y)}" fill="none" stroke="${col}" stroke-width="1.2" stroke-opacity=".4"${s.dash ? ' stroke-dasharray="3 3"' : ''}/>`; const e = ema(s.pts); if (i === 0 && series.length === 1) g += `<path d="${pth(e, X, Y)}L${X(e.at(-1)[0]).toFixed(1)} ${h - P.b}L${X(e[0][0]).toFixed(1)} ${h - P.b}Z" fill="${col}" class="area"/>`; g += `<path d="${pth(e, X, Y)}" fill="none" stroke="${col}" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round" pathLength="1" class="ln"/>`; }
    else g += `<path d="${pth(s.pts, X, Y)}" fill="none" stroke="${col}" stroke-width="${s.width || 2}" stroke-linejoin="round"${s.dash ? ' stroke-dasharray="4 3"' : ' pathLength="1" class="ln"'}/>`;
    const last = s.pts.at(-1); g += `<circle cx="${X(last[0])}" cy="${Y(last[1])}" r="3" fill="var(--p1)" stroke="${col}" stroke-width="1.5" data-tip="${esc(s.name)}: ${esc(yfmt(last[1]))}"/>`;
    if (endLabel) g += `<text x="${X(last[0]) + 8}" y="${Y(last[1]) + 4}" class="endv" style="fill:${col}">${esc(yfmt(last[1]))}</text>`; });
  if (best && series[0]?.pts.length > 2) { const b = series[0].pts.reduce((a, p) => p[1] > a[1] ? p : a); g += `<line x1="${X(b[0])}" x2="${X(b[0])}" y1="${P.t - 6}" y2="${h - P.b}" class="bestl"/><circle cx="${X(b[0])}" cy="${Y(b[1])}" r="3.5" class="bestd"/>${w >= 480 ? `<text x="${w - P.r}" y="${P.t - 10}" text-anchor="end" class="bestt">best ${esc(yfmt(b[1]))} at ${esc(xfmt(b[0]) || b[0])}</text>` : ''}`; }
  if (delta) g += `<text x="${P.l}" y="12" class="delta${/^[-\u2212]/.test(delta) !== lowerBetter ? ' dn' : ''}">${esc(delta)}</text>`;
  g += '</svg>';
  return g + (series.length > 1 ? `<div class="vleg">${series.map((s, i) => `<span><i style="background:${s.color || VC[i % VC.length]}${s.dash ? ';opacity:.6' : ''}"></i>${esc(s.name)}</span>`).join('')}${refs.map(r => `<span><i class="dash" style="border-color:${r.color || VB}"></i>${esc(r.label)}</span>`).join('')}</div>` : '');
}

function smallMultiples(items, { w = 190, h = 92, yfmt = v => v.toFixed(2), xfmt = v => v, label = 'small multiples' } = {}) {   // items: [{name, pts}] each on its own fitted scale
  const cell = it => { const p = it.pts; if (!p || p.length < 2) return ''; const [y0, y1] = fitDomain(p.map(q => q[1]), { clamp: [0, 1], minSpan: 0.04 });
    const X = scale(p[0][0], p.at(-1)[0], 4, w - 4), Y = scale(y0, y1, h - 16, 6), d = p.at(-1)[1] - p[0][1];
    return `<div class="sm"><div class="smh"><span>${esc(it.name)}</span><b>${esc(yfmt(p.at(-1)[1]))}</b><em class="${d >= 0 ? 'up' : 'dn'}">${d >= 0 ? '+' : ''}${yfmt(d)}</em></div><svg class="ch vz" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(it.name)}"><line class="gd" x1="4" x2="${w - 4}" y1="${Y(y0)}" y2="${Y(y0)}"/><line class="gd" x1="4" x2="${w - 4}" y1="${Y(y1)}" y2="${Y(y1)}"/><text x="4" y="${h - 3}">${esc(yfmt(y0))}</text><text x="${w - 4}" y="${h - 3}" text-anchor="end">${esc(yfmt(y1))}</text><path d="${pth(p, X, Y)}" fill="none" stroke="${VA}" stroke-width="1.5"/><circle cx="${X(p.at(-1)[0])}" cy="${Y(p.at(-1)[1])}" r="2.5" fill="${VA}"/></svg></div>`; };
  const html = items.map(cell).join(''); return html ? `<div class="sms" role="group" aria-label="${esc(label)}">${html}</div>` : '';
}

// dumbbell: one row per class, clean dot and one dot per corruption, a hairline from clean to the worst
function dumbbell(rows, cols, { w = 600, fmt = v => v.toFixed(2), label = 'dumbbell chart' } = {}) {   // rows: [{name, clean, by:{fog:v,...}}]
  w = vw(w); const lw = Math.min(150, Math.max(80, 8 * Math.max(...rows.map(r => r.name.length)))), rh = 30, h = rows.length * rh + 34;
  const vals = rows.flatMap(r => [r.clean, ...Object.values(r.by)]).filter(v => v != null); const [x0, x1] = fitDomain(vals, { clamp: [0, 1], minSpan: 0.08 });
  const X = scale(x0, x1, lw + 8, w - 16); let g = svgOpen(w, h, label);
  for (const v of ticks(x0, x1, 5)) g += `<line class="gd" x1="${X(v)}" x2="${X(v)}" y1="6" y2="${h - 24}"/><text x="${X(v)}" y="${h - 8}" text-anchor="middle">${esc(fmt(v))}</text>`;
  rows.forEach((r, i) => { const y = 18 + i * rh, vs = Object.entries(r.by).filter(([, v]) => v != null); if (r.clean == null) return;
    const lo = Math.min(r.clean, ...vs.map(x => x[1])), hi = Math.max(r.clean, ...vs.map(x => x[1]));
    g += `<text x="${lw}" y="${y + 4}" text-anchor="end" class="rowl${r.strong ? ' strong' : ''}">${esc(r.name)}</text><line x1="${X(lo)}" x2="${X(hi)}" y1="${y}" y2="${y}" class="dbl"/>`;
    vs.forEach(([k, v]) => { const j = cols.indexOf(k); g += `<circle cx="${X(v)}" cy="${y}" r="4.5" fill="${VC[(j + 1) % VC.length]}" fill-opacity=".9" data-tip="${esc(r.name)}, ${esc(k)}: ${esc(fmt(v))} (${(v - r.clean >= 0 ? '+' : '') + ((v - r.clean) * 100).toFixed(1)} pts)"/>`; });
    g += `<circle cx="${X(r.clean)}" cy="${y}" r="5" fill="var(--p1)" stroke="var(--ink)" stroke-width="1.5" data-tip="${esc(r.name)}, clean: ${esc(fmt(r.clean))}"/>`; });
  return g + `</svg><div class="vleg"><span><i class="ring"></i>clean</span>${cols.map((k, j) => `<span><i style="background:${VC[(j + 1) % VC.length]}"></i>${esc(k)}</span>`).join('')}</div>`;
}

// operating curve: recall per class at each false-positive budget, with Clopper-Pearson bars and the chosen budget marked
function opCurve(op, { w = 600, h = 230, chosen = 5, label = 'recall at each false positive budget' } = {}) {
  const B = op?.budgets_fp_per_1k_frames || [1, 5, 10], cls = Object.entries(op?.by_class || {}); if (!cls.length) return '';
  w = vw(w); const P = { l: 44, r: 110, t: 14, b: 30 }, lx = v => Math.log10(v);
  const vals = cls.flatMap(([, v]) => B.flatMap(b => { const x = v[String(b)] || {}; return [x.recall, ...(x.ci95 || [])]; }));
  const [y0, y1] = fitDomain(vals, { clamp: [0, 1], minSpan: 0.1 }); const X = scale(lx(B[0]), lx(B.at(-1)), P.l, w - P.r), Y = scale(y0, y1, h - P.b, P.t); let g = svgOpen(w, h, label);
  for (const v of ticks(y0, y1, 4)) g += `<line class="gd" x1="${P.l}" x2="${w - P.r}" y1="${Y(v)}" y2="${Y(v)}"/><text x="${P.l - 8}" y="${Y(v) + 4}" text-anchor="end">${pct(v, 0)}</text>`;
  B.forEach(b => { g += `<text x="${X(lx(b))}" y="${h - 10}" text-anchor="middle">${b} / 1k</text>`; });
  if (B.includes(chosen)) g += `<line x1="${X(lx(chosen))}" x2="${X(lx(chosen))}" y1="${P.t}" y2="${h - P.b}" class="ref" style="stroke:${VB}"/><text x="${X(lx(chosen)) + 5}" y="${P.t + 10}" class="reft" style="fill:${VB}">operating point</text>`;
  cls.forEach(([c, v], i) => { const col = VC[i % VC.length], pts = B.map(b => [b, v[String(b)]]).filter(([, x]) => x?.recall != null);
    pts.forEach(([b, x]) => { if (x.ci95) g += `<line x1="${X(lx(b)) + (i - cls.length / 2) * 3}" x2="${X(lx(b)) + (i - cls.length / 2) * 3}" y1="${Y(x.ci95[0])}" y2="${Y(x.ci95[1])}" stroke="${col}" stroke-opacity=".45" stroke-width="2"/>`; });
    if (pts.length > 1) g += `<path d="${pts.map(([b, x], j) => (j ? 'L' : 'M') + X(lx(b)).toFixed(1) + ' ' + Y(x.recall).toFixed(1)).join('')}" fill="none" stroke="${col}" stroke-width="1.5"/>`;
    pts.forEach(([b, x]) => { g += `<circle cx="${X(lx(b))}" cy="${Y(x.recall)}" r="3" fill="var(--p1)" stroke="${col}" stroke-width="1.5" data-tip="${esc(c)}: recall ${pct(x.recall, 0)} at ${b} false positives per 1,000 frames${x.ci95 ? ` (95% CI ${pct(x.ci95[0], 0)} to ${pct(x.ci95[1], 0)})` : ''}"/>`; });
    const L = pts.at(-1); if (L) g += `<text x="${X(lx(L[0])) + 8}" y="${Y(L[1].recall) + 4}" class="endv" style="fill:${col}">${esc(c.replace('_', ' '))}</text>`; });
  return g + '</svg>';
}

// latency: one row per engine, p50 dot, p50 to p95 range, mean tick; the real-time budget as a line or as headroom text
function latencyStrip(edge, { w = 600, budgetMs = 33.3, label = 'latency per engine' } = {}) {
  const res = edge?.by_input ? Object.keys(edge.by_input).sort((a, b) => b - a) : []; if (!res.length) return '';
  const rows = []; res.forEach(r => [['pytorch', 'PyTorch FP32'], ['onnx', 'ONNX'], ['trt_fp16', 'TensorRT FP16']].forEach(([k, n]) => { const v = edge.by_input[r][k]; if (v?.p50_ms != null) rows.push({ name: `${n} · ${r} px`, ...v }); }));
  rows.push({ name: 'TensorRT INT8', skipped: 'not built yet: needs a calibration set and a check on real frames' });
  w = vw(w); const lw = Math.min(170, w * 0.34), rh = 30, h = rows.length * rh + 40, mx = Math.max(...rows.filter(r => r.p95_ms != null).map(r => r.p95_ms));
  const show = budgetMs <= mx * 2.2, [x0, x1] = [0, fitDomain([mx, ...(show ? [budgetMs] : [])], { pad: 0.12 })[1]];
  const X = scale(x0, x1, lw + 8, w - 20); let g = svgOpen(w, h, label);
  for (const v of ticks(x0, x1, 5)) g += `<line class="gd" x1="${X(v)}" x2="${X(v)}" y1="6" y2="${h - 30}"/><text x="${X(v)}" y="${h - 14}" text-anchor="middle">${esc(fmtN(v))} ms</text>`;
  if (show) g += `<line x1="${X(budgetMs)}" x2="${X(budgetMs)}" y1="2" y2="${h - 30}" class="ref" style="stroke:${VB}"/><text x="${X(budgetMs) - 4}" y="12" text-anchor="end" class="reft" style="fill:${VB}">30 fps budget</text>`;
  rows.forEach((r, i) => { const y = 20 + i * rh; g += `<text x="${lw}" y="${y + 4}" text-anchor="end" class="rowl">${esc(r.name)}</text>`;
    if (r.p50_ms == null) { g += `<text x="${lw + 10}" y="${y + 4}" class="dimt">${esc(r.skipped || 'not measured')}</text>`; return; }
    g += `<line x1="${X(r.p50_ms)}" x2="${X(r.p95_ms ?? r.p50_ms)}" y1="${y}" y2="${y}" stroke="${VA}" stroke-opacity=".28" stroke-width="7" stroke-linecap="round"/>${r.mean_ms != null ? `<line x1="${X(r.mean_ms)}" x2="${X(r.mean_ms)}" y1="${y - 6}" y2="${y + 6}" stroke="var(--mut)" stroke-width="1"/>` : ''}<circle cx="${X(r.p50_ms)}" cy="${y}" r="4" fill="${VA}" data-tip="${esc(r.name)}: p50 ${r.p50_ms} ms, p95 ${r.p95_ms} ms${r.fps ? ', ' + fmtN(r.fps) + ' fps' : ''}"/><text x="${X(r.p95_ms ?? r.p50_ms) + 8}" y="${y + 4}" class="endv">${(+r.p50_ms).toFixed(1)} ms</text>`; });
  g += '</svg>';
  const best = Math.min(...rows.filter(r => r.p95_ms != null).map(r => r.p95_ms));
  return g + `<div class="vleg"><span><i style="background:${VA}"></i>p50</span><span><i class="bar"></i>p50 to p95</span><span><i class="tick"></i>mean</span>${show ? '' : `<span class="hd">a 30 fps budget (33 ms, assumed frame rate) is off the scale: the fastest engine has about ${(budgetMs / best).toFixed(0)}x headroom at p95 on this GPU</span>`}</div>`;
}

// efficiency frontier: energy per km² per hour against share detected, Wilson 95% ellipses, rover count on each point
function frontier(sc, { w = 600, h = 280, label = 'energy against detection, one point per rover count' } = {}) {
  const L = sc?.learned || [], G = sc?.ground_station || []; if (!L.length) return '';
  w = vw(w); const P = { l: 48, r: 20, t: 16, b: 40 }, all = [...L, ...G];
  const [x0, x1] = fitDomain(all.map(r => r.wh_per_km2_h), { pad: 0.12 }), [y0, y1] = fitDomain(all.flatMap(r => [r.detect_rate, ...(r.detect_ci95 || [])]), { clamp: [0, 1], minSpan: 0.1 });
  const X = scale(x0, x1, P.l, w - P.r), Y = scale(y0, y1, h - P.b, P.t); let g = svgOpen(w, h, label);
  for (const v of ticks(y0, y1, 4)) g += `<line class="gd" x1="${P.l}" x2="${w - P.r}" y1="${Y(v)}" y2="${Y(v)}"/><text x="${P.l - 8}" y="${Y(v) + 4}" text-anchor="end">${pct(v, 0)}</text>`;
  for (const v of ticks(x0, x1, 5)) g += `<text x="${X(v)}" y="${h - 22}" text-anchor="middle">${esc(fmtN(v))}</text>`;
  g += `<text x="${w - P.r}" y="${h - 6}" text-anchor="end" class="axt">Wh per km² per hour (less is better)</text><text x="${P.l}" y="${P.t - 4}" class="axt">detected (more is better)</text>`;
  [[G, VB], [L, VA]].forEach(([rows, col]) => { if (rows.length > 1) g += `<path d="${pth(rows.map(r => [r.wh_per_km2_h, r.detect_rate]), X, Y)}" fill="none" stroke="${col}" stroke-width="1.25" stroke-opacity=".6"/>`;
    rows.forEach(r => { const ci = r.detect_ci95; if (ci) g += `<ellipse cx="${X(r.wh_per_km2_h)}" cy="${(Y(ci[0]) + Y(ci[1])) / 2}" rx="7" ry="${Math.max(3, (Y(ci[0]) - Y(ci[1])) / 2)}" fill="${col}" fill-opacity=".12" stroke="${col}" stroke-opacity=".4"/>`;
      g += `<circle cx="${X(r.wh_per_km2_h)}" cy="${Y(r.detect_rate)}" r="3.5" fill="${col}" data-tip="${r.rovers} rovers: ${fmtN(r.wh_per_km2_h)} Wh/km²/h, detected ${pct(r.detect_rate, 0)}${ci ? ` (95% ${pct(ci[0], 0)} to ${pct(ci[1], 0)})` : ''}, coverage ${pct(r.coverage, 0)}"/><text x="${X(r.wh_per_km2_h) + 9}" y="${Y(r.detect_rate) - 6}" class="dimt">${r.rovers}</text>`; }); });
  return g + `</svg><div class="vleg"><span><i style="background:${VA}"></i>learned policy</span><span><i style="background:${VB}"></i>ground-station rule</span><span class="hd">ellipse: 95% Wilson interval on detection; numbers: rovers</span></div>`;
}

// rover scaling with the marginal gain per added rover and where it flattens
function scalingCurve(sc, { w = 600, h = 250, label = 'detection against number of rovers' } = {}) {
  const L = sc?.learned || [], G = sc?.ground_station || []; if (L.length < 2) return '';
  w = vw(w); const P = { l: 48, r: 90, t: 20, b: 30 };
  const [y0, y1] = fitDomain([...L, ...G].flatMap(r => [r.detect_rate, ...(r.detect_ci95 || [])]), { clamp: [0, 1], minSpan: 0.1 }), X = scale(L[0].rovers, L.at(-1).rovers, P.l, w - P.r), Y = scale(y0, y1, h - P.b, P.t); let g = svgOpen(w, h, label);
  for (const v of ticks(y0, y1, 4)) g += `<line class="gd" x1="${P.l}" x2="${w - P.r}" y1="${Y(v)}" y2="${Y(v)}"/><text x="${P.l - 8}" y="${Y(v) + 4}" text-anchor="end">${pct(v, 0)}</text>`;
  L.forEach(r => { g += `<text x="${X(r.rovers)}" y="${h - 8}" text-anchor="middle">${r.rovers}</text>`; });
  const band = L.filter(r => r.detect_ci95).map(r => [r.rovers, ...r.detect_ci95]);
  if (band.length > 1) g += `<path d="${band.map((b, j) => (j ? 'L' : 'M') + X(b[0]) + ' ' + Y(b[2])).join('')}${[...band].reverse().map(b => 'L' + X(b[0]) + ' ' + Y(b[1])).join('')}Z" class="band"/>`;
  if (G.length > 1) g += `<path d="${pth(G.map(r => [r.rovers, r.detect_rate]), X, Y)}" fill="none" stroke="${VB}" stroke-width="1.25" stroke-dasharray="4 3"/><text x="${X(G.at(-1).rovers) + 8}" y="${Y(G.at(-1).detect_rate) + 4}" class="endv" style="fill:${VB}">rule</text>`;
  g += `<path d="${pth(L.map(r => [r.rovers, r.detect_rate]), X, Y)}" fill="none" stroke="${VA}" stroke-width="1.6"/><text x="${X(L.at(-1).rovers) + 8}" y="${Y(L.at(-1).detect_rate) + 4}" class="endv" style="fill:${VA}">learned</text>`;
  let flat = null; L.forEach((r, i) => { g += `<circle cx="${X(r.rovers)}" cy="${Y(r.detect_rate)}" r="3" fill="var(--p1)" stroke="${VA}" stroke-width="1.5"/>`;
    if (i) { const d = (r.detect_rate - L[i - 1].detect_rate) * 100; g += `<text x="${(X(r.rovers) + X(L[i - 1].rovers)) / 2}" y="${Math.min(Y(r.detect_rate), Y(L[i - 1].detect_rate)) - 10}" text-anchor="middle" class="gain">${d >= 0 ? '+' : ''}${d.toFixed(0)} pts</text>`; if (flat == null && d < 3) flat = L[i - 1].rovers; } });
  if (flat != null) g += `<line x1="${X(flat)}" x2="${X(flat)}" y1="${P.t}" y2="${h - P.b}" class="bestl"/><text x="${X(flat) + 5}" y="${h - P.b - 6}" class="bestt">gains under 3 pts per rover after ${flat}</text>`;
  return g + `</svg><div class="vleg"><span class="hd">x: rovers on development sites · shaded: 95% Wilson interval · labels: gain per added rover</span></div>`;
}

// detection probability against distance, one layered step per sensor (assumed model), camera detector bands measured (SIM)
function rangeLayers(rc, { w = 600, h = 260, label = 'detection probability against distance per sensor' } = {}) {
  const M = Object.entries(rc?.model || {}); if (!M.length) return '';
  w = vw(w); const P = { l: 44, r: 20, t: 14, b: 30 }, mxR = Math.max(...M.map(([, v]) => v.range_m)) * 1.15;
  const X = scale(0, mxR, P.l, w - P.r), Y = scale(0, 1, h - P.b, P.t); let g = svgOpen(w, h, label);
  for (const v of [0, .25, .5, .75, 1]) g += `<line class="gd" x1="${P.l}" x2="${w - P.r}" y1="${Y(v)}" y2="${Y(v)}"/><text x="${P.l - 8}" y="${Y(v) + 4}" text-anchor="end">${pct(v, 0)}</text>`;
  for (const v of ticks(0, mxR, 6)) g += `<text x="${X(v)}" y="${h - 10}" text-anchor="middle">${v} m</text>`;
  M.sort((a, b) => b[1].range_m - a[1].range_m).forEach(([k, v], i) => { const col = VC[(i + 2) % VC.length];
    g += `<path d="M${X(0)} ${Y(v.p_day)}H${X(v.range_m)}V${Y(0)}H${X(0)}Z" fill="${col}" fill-opacity=".07"/><path d="M${X(0)} ${Y(v.p_day)}H${X(v.range_m)}V${Y(0)}" fill="none" stroke="${col}" stroke-width="1.5"/>`;
    if (v.p_night != null) g += `<path d="M${X(0)} ${Y(v.p_night)}H${X(v.range_m)}" fill="none" stroke="${col}" stroke-width="1.25" stroke-dasharray="3 3"/>`;
    g += `<text x="${X(v.range_m) - 4}" y="${Y(v.p_day) - 5}" text-anchor="end" class="endv" style="fill:${col}">${esc(k)} ${v.range_m} m${v.los ? '' : ', no line of sight needed'}</text>`; });
  const mid = { '0-10m': 5, '10-20m': 15, '20-35m': 27.5, '35m+': 42 };
  (rc.camera_detector || []).forEach(r => { const x = mid[r.band]; if (x == null || r.recall == null) return; const night = r.tod !== 'day';
    if (r.ci95) g += `<line x1="${X(x)}" x2="${X(x)}" y1="${Y(r.ci95[0])}" y2="${Y(r.ci95[1])}" stroke="var(--ink)" stroke-opacity=".5"/>`;
    g += `<circle cx="${X(x) + (night ? 4 : 0)}" cy="${Y(r.recall)}" r="3.5" fill="${night ? 'var(--p1)' : 'var(--ink)'}" stroke="var(--ink)" stroke-width="1.25" data-tip="camera detector, person, ${esc(r.band)}, ${esc(r.tod)}: ${pct(r.recall, 0)}${r.n ? ' (n=' + r.n + ')' : ''}"/>`; });
  return g + `</svg><div class="vleg"><span><i style="background:var(--mut)"></i>step: assumed sensor model, day</span><span><i class="dash" style="border-color:var(--mut)"></i>night</span><span><i class="ring"></i>camera detector by distance (SIM frames, day filled, night hollow, 95% bars)</span></div>`;
}

// time to detect: empirical CDF per scenario family
function ttdCdf(scn, { w = 600, h = 250, label = 'time to detect, cumulative share' } = {}) {
  const F = Object.entries(scn?.learned || {}).filter(([, v]) => v.ttd_s?.length); if (!F.length) return '';
  w = vw(w); const P = { l: 44, r: 16, t: 14, b: 30 }, all = F.flatMap(([, v]) => v.ttd_s), [, x1] = fitDomain(all, { pad: 0.05 });
  const X = scale(0, x1, P.l, w - P.r), Y = scale(0, 1, h - P.b, P.t); let g = svgOpen(w, h, label);
  for (const v of [0, .5, 1]) g += `<line class="gd" x1="${P.l}" x2="${w - P.r}" y1="${Y(v)}" y2="${Y(v)}"/><text x="${P.l - 8}" y="${Y(v) + 4}" text-anchor="end">${pct(v, 0)}</text>`;
  for (const v of ticks(0, x1, 5)) g += `<text x="${X(v)}" y="${h - 10}" text-anchor="middle">${fmtN(v)} s</text>`;
  const ends = []; F.forEach(([f, v], i) => { const s = [...v.ttd_s].sort((a, b) => a - b), col = VC[i % VC.length]; let d = `M${X(0)} ${Y(0)}`;
    s.forEach((t, j) => { d += `H${X(t).toFixed(1)}V${Y((j + 1) / s.length).toFixed(1)}`; }); g += `<path d="${d}H${X(x1)}" fill="none" stroke="${col}" stroke-width="1.4"/>`; ends.push([Y(1) + 10 + i * 15, col, scn.families?.[f]?.title || f, s[Math.floor(s.length / 2)]]); });
  return g + `</svg><div class="vleg">${ends.map(([, col, n, md]) => `<span><i style="background:${col}"></i>${esc(n)} <span class="hd">median ${fmtN(md)} s</span></span>`).join('')}</div>`;
}

// shift clock: the patrol shift as a dial, one wedge per time bin, stacked hits per sensor
function shiftClock(tel, { size = 300, label = 'detections per sensor around the shift' } = {}) {
  const H = tel?.hits_per_bin; if (!H) return ''; const ks = Object.keys(H), nb = H[ks[0]]?.length || 0; if (!nb) return '';
  const tot = Array.from({ length: nb }, (_, b) => ks.reduce((a, k) => a + (H[k][b] || 0), 0)), mx = Math.max(...tot, 1);
  const cx = size / 2 + 10, cy = size / 2, R0 = size * 0.14, R1 = size / 2 - 16, a = b => -Math.PI / 2 + 2 * Math.PI * b / nb;
  const arc = (r0, r1, b) => { const A0 = a(b) + 0.03, A1 = a(b + 1) - 0.03, p = (r, A) => `${(cx + r * Math.cos(A)).toFixed(1)} ${(cy + r * Math.sin(A)).toFixed(1)}`; return `M${p(r0, A0)}L${p(r1, A0)}A${r1} ${r1} 0 0 1 ${p(r1, A1)}L${p(r0, A1)}A${r0} ${r0} 0 0 0 ${p(r0, A0)}Z`; };
  let g = svgOpen(size + 180, size, label); [0.5, 1].forEach(f => { g += `<circle cx="${cx}" cy="${cy}" r="${R0 + (R1 - R0) * f}" fill="none" class="gdc"/>`; });
  for (let b = 0; b < nb; b++) { let r = R0; ks.forEach((k, i) => { const v = H[k][b] || 0; if (!v) return; const r2 = r + (R1 - R0) * v / mx; g += `<path d="${arc(r, r2, b)}" fill="${VC[(i + 2) % VC.length]}" fill-opacity=".62" stroke="var(--p1)" stroke-width="1" data-tip="${esc(k)}, ${(b * (tel.bin_h || .5)).toFixed(1)} to ${((b + 1) * (tel.bin_h || .5)).toFixed(1)} h: ${v} hits"/>`; r = r2; }); }
  const hrs = nb * (tel.bin_h || .5); [0, .25, .5, .75].forEach(f => { const A = -Math.PI / 2 + 2 * Math.PI * f; g += `<text x="${cx + (R1 + 10) * Math.cos(A)}" y="${cy + (R1 + 10) * Math.sin(A) + 4}" text-anchor="middle">${(hrs * f).toFixed(1)} h</text>`; });
  g += `<text x="${cx}" y="${cy - 2}" text-anchor="middle" class="ctr">${hrs.toFixed(0)} h</text><text x="${cx}" y="${cy + 14}" text-anchor="middle">shift</text>`;
  ks.forEach((k, i) => { g += `<rect x="${size + 34}" y="${30 + i * 20}" width="10" height="10" rx="2" fill="${VC[(i + 2) % VC.length]}"/><text x="${size + 50}" y="${39 + i * 20}">${esc(k)} ${ks.length ? H[k].reduce((x, y) => x + y, 0) : ''}</text>`; });
  return g + '</svg>';
}

// energy per rover: Wh drawn and Wh put back at a dock over the shift, from the battery trace
function energyStack(tel, { w = 600, label = 'energy drawn and recharged per rover' } = {}) {
  const B = Object.entries(tel?.battery || {}); if (!B.length) return '';
  const rows = B.map(([r, pts]) => { let used = 0, chg = 0; for (let i = 1; i < pts.length; i++) { const d = pts[i][1] - pts[i - 1][1]; if (d < 0) used -= d; else chg += d; } return { r, used, chg, end: pts.at(-1)?.[1] }; });
  w = vw(w); const lw = 80, rh = 28, h = rows.length * rh + 34, mx = Math.max(...rows.map(x => x.used + x.chg), 1), [, x1] = fitDomain([mx], { pad: 0.1 });
  const X = scale(0, x1, lw, w - 70); let g = svgOpen(w, h, label);
  for (const v of ticks(0, x1, 5)) g += `<line class="gd" x1="${X(v)}" x2="${X(v)}" y1="4" y2="${h - 26}"/><text x="${X(v)}" y="${h - 10}" text-anchor="middle">${fmtN(v)} Wh</text>`;
  rows.forEach((x, i) => { const y = 10 + i * rh; g += `<text x="${lw - 8}" y="${y + 12}" text-anchor="end" class="rowl">rover ${esc(x.r)}</text><rect x="${X(0)}" y="${y + 2}" width="${X(x.used) - X(0)}" height="14" rx="2" fill="${VA}" fill-opacity=".75" data-tip="rover ${esc(x.r)}: ${fmtN(x.used)} Wh drawn"/><rect x="${X(x.used)}" y="${y + 2}" width="${X(x.used + x.chg) - X(x.used)}" height="14" rx="2" fill="${VB}" fill-opacity=".6" data-tip="rover ${esc(x.r)}: ${fmtN(x.chg)} Wh recharged"/><text x="${X(x.used + x.chg) + 6}" y="${y + 13}" class="dimt">ends at ${fmtN(x.end)} Wh</text>`; });
  return g + `</svg><div class="vleg"><span><i style="background:${VA}"></i>drawn</span><span><i style="background:${VB}"></i>recharged at a dock</span><span class="hd">battery ${esc(tel.battery_wh ?? '')} Wh, draw and capacity assumed</span></div>`;
}

// scenario matrix: one small panel per family, learned value with its interval against the ground-station rule, its own scale
function scenarioMatrix(scn, ps, fams) {
  const F = Object.entries(fams || {}); if (!F.length) return '';
  return `<div class="mx">${F.map(([f, m]) => { const L = scn?.learned?.[f], B = scn?.ground_station?.[f], live = ps?.['suite/' + f]?.at(-1), lb = f === 'low_battery';
    const v = L?.value ?? live?.[1], ci = L?.ci95, b = B?.value, fmt = x => x == null ? '–' : lb ? (x / 60).toFixed(0) + ' min' : pct(x, 0);
    const met = scn?.pass ? (scn.pass[f] ? 'met' : 'not met') : null;
    let svg = ''; if (v != null) { const vals = [v, b, ...(ci || [])].filter(x => x != null), [x0, x1] = lb ? fitDomain(vals, { pad: .2 }) : fitDomain(vals, { clamp: [0, 1], minSpan: .1 }); const W = 200, X = scale(x0, x1, 6, W - 6);
      svg = `<svg class="ch vz" viewBox="0 0 ${W} 34" role="img" aria-label="${esc(m.title)}: ${fmt(v)}${b != null ? ', rule ' + fmt(b) : ''}"><line x1="6" x2="${W - 6}" y1="16" y2="16" class="gd"/>${ci ? `<line x1="${X(ci[0])}" x2="${X(ci[1])}" y1="16" y2="16" stroke="${VA}" stroke-opacity=".35" stroke-width="6" stroke-linecap="round"/>` : ''}${b != null ? `<path d="M${X(b)} 9l5 7-5 7-5-7z" fill="none" stroke="${VB}" stroke-width="1.4"/>` : ''}<circle cx="${X(v)}" cy="16" r="4" fill="${VA}"/><text x="6" y="33" class="dimt">${esc(fmt(x0))}</text><text x="${W - 6}" y="33" text-anchor="end" class="dimt">${esc(fmt(x1))}</text></svg>`; }
    return `<div class="mxc${met === 'met' ? ' ok' : met ? ' no' : ''}"><div class="mxh"><span>${esc(m.title)}</span>${met ? `<em>${met}</em>` : ''}</div><b>${fmt(v)}</b><span class="mxs">${L ? (ci ? `95% ${fmt(ci[0])} to ${fmt(ci[1])}` : '') : live ? 'live quick check, 2 episodes' : 'waiting for the first check'}${b != null ? ` · rule ${fmt(b)}` : ''}</span>${svg}<span class="mxm">${esc(m.metric)}</span></div>`; }).join('')}</div><div class="vleg"><span><i style="background:${VA}"></i>learned, with 95% Wilson interval</span><span><i class="diamond"></i>ground-station rule</span><span class="hd">each panel has its own scale; targets are goals, not claims</span></div>`;
}

const slot = (title, why) => `<figure class="slot"><figcaption>${esc(title)} ${tagFor('SIM')}</figcaption><div class="slot-b"><span>Coming next</span>${esc(why)}</div></figure>`;

// ---------- hearing (fsp_audio + fsp_patrol/listening.py), all SIM; range models ASSUMED
// hearing against distance: camera, hearing and fused per-look curves (assumed models) plus the audio model's measured recall by range
function hearRange(R, rec, { w = 600, h = 250, label = 'detection chance against distance: camera, hearing and both' } = {}) {
  const d = R?.distance_m || []; const recs = Object.entries(rec || {}).map(([b, v]) => { const m = String(b).match(/^(\d+)\.\.(\d+)$/), g = String(b).match(/^>=(\d+)$/); return { x: m ? (+m[1] + +m[2]) / 2 : g ? +g[1] + 10 : null, b, ...v }; }).filter(r => r.x != null && r.recall != null);
  if (!d.length && !recs.length) return '';
  w = vw(w); const P = { l: 44, r: 16, t: 14, b: 30 }, x1 = Math.max(...d, ...recs.map(r => r.x + 5), 20);
  const X = scale(0, x1, P.l, w - P.r), Y = scale(0, 1, h - P.b, P.t); let g = svgOpen(w, h, label);
  for (const v of [0, .25, .5, .75, 1]) g += `<line class="gd" x1="${P.l}" x2="${w - P.r}" y1="${Y(v)}" y2="${Y(v)}"/><text x="${P.l - 8}" y="${Y(v) + 4}" text-anchor="end">${pct(v, 0)}</text>`;
  for (const v of ticks(0, x1, 5)) g += `<text x="${X(v)}" y="${h - 10}" text-anchor="middle">${fmtN(v)} m</text>`;
  const S = [[R?.camera?.day, 'camera, day', VA, ''], [R?.camera?.night, 'camera, night', VA, '4 3'], [R?.hearing?.loud_clear, 'hearing, loud sound', VB, ''], [R?.hearing?.normal_clear, 'hearing, voice or rattle', VB, '4 3'], [R?.fused_normal_voice?.night, 'camera and ears, night', VC[2], '']].filter(s => s[0]?.length === d.length);
  S.forEach(([ys, , col, dash], i) => { g += `<path d="${pth(d.map((x, j) => [x, ys[j]]), X, Y)}" fill="none" stroke="${col}" stroke-width="${i === 4 ? 2.6 : 2}" stroke-linejoin="round"${dash ? ` stroke-dasharray="${dash}"` : ' pathLength="1" class="ln"'}/>`; });
  recs.forEach(r => { const [lo, hi] = r.ci95 || [r.recall, r.recall]; g += `<line x1="${X(r.x)}" x2="${X(r.x)}" y1="${Y(lo)}" y2="${Y(hi)}" stroke="var(--ink)" stroke-width="1.4"/><circle cx="${X(r.x)}" cy="${Y(r.recall)}" r="4" fill="var(--p1)" stroke="var(--ink)" stroke-width="1.6" data-tip="audio model, ${esc(r.b)} m: ${pct(r.recall, 0)} found (95% ${pct(lo, 0)} to ${pct(hi, 0)}, n=${r.n})"/>`; });
  return g + `</svg><div class="vleg">${S.map(([, n, col, dash]) => `<span><i${dash ? ' class="dash"' : ''} style="${dash ? 'border-color' : 'background'}:${col}"></i>${esc(n)}</span>`).join('')}${recs.length ? '<span><i class="ring"></i>audio model, measured in SIM, 95% bars</span>' : ''}</div>`;
}

// direction fan: how wide the guessed bearing is around the true one. Inner wedge: median error, outer: 90th percentile; dashed: simple baseline
function doaFan(doa, base, { w = 320, h = 200, label = 'direction error fan', mini = false } = {}) {
  if (doa?.median_deg == null) return '';
  const cx = w / 2, cy = h - (mini ? 6 : 22), R = Math.min(cx - (mini ? 6 : 18), cy - (mini ? 4 : 14)), A = a => (Math.min(90, a) - 90) * Math.PI / 180, pt = (a, r) => [(cx + r * Math.cos(A(a))).toFixed(1), (cy + r * Math.sin(A(a))).toFixed(1)];
  const wedge = (e, r) => { const [x0, y0] = pt(-e, r), [x1, y1] = pt(e, r); return `M${cx} ${cy}L${x0} ${y0}A${r} ${r} 0 0 1 ${x1} ${y1}Z`; };
  let g = svgOpen(w, h, label);
  g += `<path d="M${cx - R} ${cy}A${R} ${R} 0 0 1 ${cx + R} ${cy}" class="gd" fill="none"/>`;
  for (const a of [-90, -60, -30, 0, 30, 60, 90]) { const [x, y] = pt(a, R), [tx, ty] = pt(a, R + 11); g += `<line x1="${cx}" y1="${cy}" x2="${x}" y2="${y}" class="gd"/>${mini ? '' : `<text x="${tx}" y="${(+ty + 4).toFixed(1)}" text-anchor="middle" class="axt">${a === 0 ? 'true' : (a > 0 ? '+' : '') + a + '°'}</text>`}`; }
  if (doa.p90_deg != null) g += `<path d="${wedge(doa.p90_deg, R * .92)}" fill="${VA}" fill-opacity=".10" stroke="none" data-tip="9 in 10 bearings within ${doa.p90_deg}°"/>`;
  g += `<path d="${wedge(doa.median_deg, R * .92)}" fill="${VA}" fill-opacity=".32" stroke="${VA}" stroke-width="1.2" data-tip="half of the bearings within ${doa.median_deg}°"/>`;
  if (base?.median_deg != null) g += `<path d="${wedge(base.median_deg, R * .7)}" fill="none" stroke="${VB}" stroke-width="1.8" stroke-dasharray="4 3" data-tip="simple baseline: half within ${base.median_deg}°"/>`;
  const [ax, ay] = pt(0, R * .98); g += `<line x1="${cx}" y1="${cy}" x2="${ax}" y2="${ay}" stroke="var(--ink)" stroke-width="2"/><circle cx="${cx}" cy="${cy}" r="5" fill="var(--ink)"/>`;
  return g + `</svg><div class="vleg"><span><i style="background:${VA}"></i>half of bearings within ${esc(doa.median_deg)}°</span>${doa.p90_deg != null ? `<span><i class="bar"></i>9 in 10 within ${esc(doa.p90_deg)}°</span>` : ''}${base?.median_deg != null ? `<span><i class="dash" style="border-color:${VB}"></i>simple baseline, half within ${esc(base.median_deg)}°</span>` : ''}</div>`;
}
function doaFans(by, { label = 'direction error by distance' } = {}) {   // small fans, one per distance band
  const E = Object.entries(by || {}); if (!E.length) return '';
  return `<div class="fans" role="group" aria-label="${esc(label)}">${E.map(([b, v]) => `<div class="fan"><div class="smh"><span>${esc(String(b).replace('..', ' to ').replace('>=', 'over '))} m</span><b>${esc(Math.round(v.median_deg))}°</b></div>${doaFan(v, null, { w: 150, h: 84, mini: true, label: 'direction error at ' + b + ' m' }).replace(/<div class="vleg">[\s\S]*$/, '')}</div>`).join('')}</div>`;
}

// microphones on vs off on the same seeds, per listening family: paired bars from zero with 95% Wilson whiskers and the change in points
function pairedBars(L, fams, { w = 620, label = 'intruders detected with microphones on and off, per family' } = {}) {
  const rows = Object.entries(L?.learned || {}).filter(([, v]) => v.on?.detect_rate != null && v.off?.detect_rate != null); if (!rows.length) return '';
  w = vw(w); const lw = MOB() ? 104 : 170, rh = 40, h = rows.length * rh + 30, mx = Math.max(...rows.flatMap(([, v]) => [v.on.detect_ci95?.[1] ?? v.on.detect_rate, v.off.detect_ci95?.[1] ?? v.off.detect_rate]));
  const [, x1] = fitDomain([0, mx], { clamp: [0, 1], pad: 0.06 }), X = scale(0, x1, lw, w - 58); let g = svgOpen(w, h, label);
  for (const v of ticks(0, x1, 4)) g += `<line class="gd" x1="${X(v)}" x2="${X(v)}" y1="2" y2="${h - 24}"/><text x="${X(v)}" y="${h - 8}" text-anchor="middle">${pct(v, 0)}</text>`;
  rows.forEach(([f, v], i) => { const y = 6 + i * rh, t = fams?.[f]?.title || f.replace(/_/g, ' '), dd = (v.on.detect_rate - v.off.detect_rate) * 100;
    g += `<text x="${lw - 10}" y="${y + 17}" text-anchor="end" class="rowl">${esc(t)}</text>`;
    [['on', VA, 0], ['off', VB, 14]].forEach(([k, col, o]) => { const a = v[k], ci = a.detect_ci95; g += `<rect x="${X(0)}" y="${y + o + 2}" width="${Math.max(1, X(a.detect_rate) - X(0)).toFixed(1)}" height="11" rx="2" fill="${col}" fill-opacity="${k === 'on' ? .85 : .55}" data-tip="${esc(t)}, microphones ${k}: ${pct(a.detect_rate, 0)}${ci ? ` (95% ${pct(ci[0], 0)} to ${pct(ci[1], 0)})` : ''}"/>${ci ? `<line x1="${X(ci[0])}" x2="${X(ci[1])}" y1="${y + o + 7.5}" y2="${y + o + 7.5}" stroke="var(--ink)" stroke-width="1.3"/>` : ''}`; });
    g += `<text x="${w - 4}" y="${y + 17}" text-anchor="end" class="gain${dd < 0 ? ' neg' : ''}">${dd >= 0 ? '+' : ''}${dd.toFixed(0)} pts</text>`; });
  return g + `</svg><div class="vleg"><span><i style="background:${VA}"></i>microphones on</span><span><i style="background:${VB};opacity:.6"></i>microphones off</span><span><i class="tick"></i>95% Wilson interval</span><span class="hd">same policy, same seeds; only the ears differ</span></div>`;
}

// sentinel: what a parked, listening rover costs in power and what it buys in detections
function sentinelChart(hd, { w = 420, label = 'sentinel power and detections' } = {}) {
  if (!hd || hd.detect_on == null) return '';
  w = vw(w); const half = (w - 24) / 2, h = 150; let g = svgOpen(w, h, label);
  const pw = [['parked, listening', hd.parked_w, VA], ['driving', hd.moving_w, 'var(--dim)']].filter(x => x[1] != null), pmx = Math.max(1, ...pw.map(x => x[1]));
  g += `<text x="0" y="12" class="axt">power draw, W ${'\u00b7'} assumed</text>`;
  pw.forEach(([n, v, col], i) => { const y = 26 + i * 40, bw = (half - 120) * v / pmx; g += `<text x="0" y="${y + 13}" class="rowl">${esc(n)}</text><rect x="0" y="${y + 18}" width="${Math.max(2, bw).toFixed(1)}" height="12" rx="2" fill="${col}" fill-opacity=".8"/><text x="${(bw + 6).toFixed(1)}" y="${y + 28}" class="endv" style="fill:var(--ink)">${esc((+v).toFixed(0))} W</text>`; });
  const ox = half + 24, dt = [['microphones on', hd.detect_on, VA], ['microphones off', hd.detect_off, VB]].filter(x => x[1] != null);
  g += `<text x="${ox}" y="12" class="axt">intruders detected, low-battery test</text>`;
  dt.forEach(([n, v, col], i) => { const y = 26 + i * 40, bw = (half - 70) * v; g += `<text x="${ox}" y="${y + 13}" class="rowl">${esc(n)}</text><rect x="${ox}" y="${y + 18}" width="${Math.max(2, bw).toFixed(1)}" height="12" rx="2" fill="${col}" fill-opacity=".8"/><text x="${(ox + bw + 6).toFixed(1)}" y="${y + 28}" class="endv" style="fill:var(--ink)">${pct(v, 0)}</text>`; });
  if (hd.ear_coverage != null) g += `<text x="${ox}" y="${h - 8}" class="dimt">fence covered by ear while parked: ${pct(hd.ear_coverage, 0)}</text>`;
  return g + '</svg>';
}
