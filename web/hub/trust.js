'use strict';
// huggingJorge, "Can you trust this patrol?": the proof-of-patrol certificate, the strategy zoo, a watching attacker, site size
// and fleet, the policy's own doubt, export parity and the sim-to-real gap. Data: the patrol run's summary (zoo, certificate,
// paired, telemetry.offline), the detector run's edge.parity and the pipeline's sim_gap. Every number keeps its label.
// Loaded after analytics.js and viz.js, before story.js. Charts are hand-drawn SVG like the rest of the hub.

// strategy colours follow the entity, never its rank (validated: dataviz validate_palette.js, light, adjacent pairs pass;
// four slots are under 3:1 on white, so every mark is also direct-labelled and every chart has a table view)
const ST_ORDER = ['learned', 'rule', 'info_gain', 'fixed', 'randomized', 'sectors', 'reactive', 'random'];
const ST_COL = { learned: '#9fd8b8', rule: '#f47230', info_gain: '#00b894', fixed: '#f2a600', randomized: '#ee7fac', sectors: '#008a17', reactive: '#6a4ce2', random: '#ec4647' };
const stName = (zoo, k) => (zoo?.titles || {})[k] || k.replace('_', ' ');
const stKeys = zoo => ST_ORDER.filter(k => zoo?.headline?.[k]);
const p0 = v => v == null ? '–' : (v * 100).toFixed(0) + '%';

// ---- 1. the certificate: one row per claim, its value on its own scale with the 95% range, and the rule beside it
function certCard(cert, zoo, sig = '') {
  if (!cert?.claims?.length) return '';
  const rule = k => { const h = zoo?.headline?.rule || {}, a = zoo?.attacker?.rule || {};
    return { 'intruders detected': h.detect_rate, 'fence watched': h.coverage, 'key spots overdue': h.key_stale_share, 'attack window found by a watching attacker': a.exploitability,
      'route unpredictability': a.route_entropy_bits, 'energy per km': h.wh_per_km, 'rovers stranded': h.stranded_per_6h }[k]; };
  const share = c => /share|bits/.test(c.unit) ? (/bits/.test(c.unit) ? [0, Math.max(3, c.value || 0, rule(c.claim) || 0)] : [0, 1]) : null;
  const fmt = c => v => v == null ? '–' : /share/.test(c.unit) ? p0(v) : /bits/.test(c.unit) ? (+v).toFixed(2) : /Wh/.test(c.unit) ? (+v).toFixed(0) : (+v).toFixed(2);
  const W = 220, rows = cert.claims.map(c => { const d = share(c), f = fmt(c), rv = rule(c.claim);
    let bar = '';
    if (d) { const X = v => 4 + (W - 8) * Math.max(0, Math.min(1, (v - d[0]) / (d[1] - d[0])));
      bar = `<svg class="cbar" viewBox="0 0 ${W} 34" role="img" aria-label="${esc(c.claim)}: ${esc(f(c.value))}${rv != null ? ', rule ' + esc(f(rv)) : ''}"><rect x="4" y="7" width="${W - 8}" height="8" rx="4" fill="var(--p2)"/><text x="4" y="31" font-size="10" style="fill:var(--dim)">${esc(f(d[0]))}</text><text x="${W - 4}" y="31" font-size="10" text-anchor="end" style="fill:var(--dim)">${esc(f(d[1]))}</text>`
        + (c.ci95 ? `<line x1="${X(c.ci95[0])}" x2="${X(c.ci95[1])}" y1="11" y2="11" stroke="${ST_COL.learned}" stroke-opacity=".35" stroke-width="8" stroke-linecap="round" data-tip="95% range ${esc(f(c.ci95[0]))} to ${esc(f(c.ci95[1]))}"/>` : '')
        + (rv != null ? `<path d="M${X(rv)} 4l5 7-5 7-5-7z" fill="${ST_COL.rule}" stroke="var(--p1)" stroke-width="2" data-tip="ground-station rule: ${esc(f(rv))}"/>` : '')
        + `<circle cx="${X(c.value ?? 0)}" cy="11" r="5.5" fill="${ST_COL.learned}" stroke="var(--p1)" stroke-width="2" data-tip="${esc(cert.title)}: ${esc(f(c.value))}"/></svg>`; }
    const better = rv == null || c.value == null ? '' : (c.better === 'higher' ? c.value > rv : c.value < rv) ? '<span class="cv ok">better than the rule</span>' : Math.abs(c.value - rv) < 1e-9 ? '<span class="cv">same as the rule</span>' : '<span class="cv no">worse than the rule</span>';
    return `<div class="crow"><span class="cn">${esc(c.claim)}<em>${esc(c.unit)} · ${c.better === 'higher' ? 'higher is better' : 'lower is better'}</em></span><b class="mono">${esc(f(c.value))}</b>${bar || '<span></span>'}${better}</div>`; }).join('');
  const vs = cert.vs_rule;
  return `<div class="cert"><div class="cert-h"><span class="eb">Proof of patrol · ${esc(cert.schema || '')}</span><h3>${esc(cert.title)} on ${esc(cert.sites)} unseen sites ${tagFor('SIM')} ${tagFor('ASSUMED')} ${sig}</h3>
    <p class="dim">${esc(cert.reading || '')}</p></div>${rows}
    ${vs ? `<p class="cert-f"><b>Against the rule, site by site:</b> ${vs.mean >= 0 ? '+' : ''}${(vs.mean * 100).toFixed(1)} points of detection (95% range ${(vs.ci95?.[0] * 100).toFixed(1)} to ${(vs.ci95?.[1] * 100).toFixed(1)}, ${vs.sites} sites): <b>${esc(vs.verdict)}</b>.</p>` : ''}
    <p class="cert-f dim">Blue dot: this policy. Band: its 95% range. Orange diamond: the ground-station rule on the same sites. ${cert.bundle_sha256 ? `Code bundle <span class="mono">${esc(String(cert.bundle_sha256).slice(0, 12))}</span>.` : ''}</p></div>`;
}

// ---- 2. the strategy map: detection (up) against what a watching attacker finds (left is safer); dot size = energy per detection
function strategyMap(zoo, { w = 700, h = 380 } = {}) {
  const ks = stKeys(zoo); if (!ks.length) return '';
  if (MOB()) w = Math.min(w, MW());
  const P = { l: 46, r: MOB() ? 128 : 150, t: 18, b: 46 }, H = zoo.headline, A = zoo.attacker, front = new Set(zoo.pareto || []);
  const ys = ks.flatMap(k => [H[k].detect_rate, ...(H[k].detect_ci95 || [])]).filter(v => v != null), [y0, y1] = fitDomain(ys, { clamp: [0, 1], minSpan: 0.2 });
  const X = scale(0, 1, P.l, w - P.r), Y = scale(y0, y1, h - P.b, P.t), whs = ks.map(k => H[k].wh_per_detection).filter(v => v != null);
  const R = v => v == null ? 6 : 5 + 9 * Math.sqrt((v - Math.min(...whs)) / Math.max(1e-9, Math.max(...whs) - Math.min(...whs)));
  let g = '';
  for (const t of (MOB() ? [0, .5, 1] : [0, .25, .5, .75, 1])) g += `<line class="gd" x1="${X(t)}" x2="${X(t)}" y1="${P.t}" y2="${h - P.b}"/><text x="${X(t)}" y="${h - P.b + 16}" text-anchor="middle">${p0(t)}</text>`;
  for (const t of ticks(y0, y1, 4)) g += `<line class="gd" x1="${P.l}" x2="${w - P.r}" y1="${Y(t)}" y2="${Y(t)}"/><text x="${P.l - 8}" y="${Y(t) + 4}" text-anchor="end">${p0(t)}</text>`;
  g += `<text x="${(P.l + w - P.r) / 2}" y="${h - 8}" text-anchor="middle">attack windows a watching attacker finds (lower is safer)</text><text transform="translate(14 ${(P.t + h - P.b) / 2}) rotate(-90)" text-anchor="middle">intruders detected</text>`;
  g += `<text x="${P.l + 8}" y="${P.t + 14}" class="corner">safer and sharper ↖</text>`;
  const fr = ks.filter(k => front.has(k)).sort((a, b) => A[a].exploitability - A[b].exploitability);
  if (fr.length > 1) g += `<path d="${fr.map((k, i) => (i ? 'L' : 'M') + X(A[k].exploitability).toFixed(1) + ' ' + Y(H[k].detect_rate).toFixed(1)).join('')}" fill="none" stroke="var(--line2)" stroke-width="2" stroke-dasharray="5 5"/>`;
  for (const k of ks) { const x = X(A[k].exploitability), y = Y(H[k].detect_rate), col = ST_COL[k], ci = H[k].detect_ci95, ce = A[k].exploitability_ci95;
    if (ci) g += `<line x1="${x}" x2="${x}" y1="${Y(ci[0])}" y2="${Y(ci[1])}" stroke="${col}" stroke-opacity=".45" stroke-width="2"/>`;
    if (ce) g += `<line x1="${X(ce[0])}" x2="${X(ce[1])}" y1="${y}" y2="${y}" stroke="${col}" stroke-opacity=".45" stroke-width="2"/>`; }
  for (const k of ks) { const x = X(A[k].exploitability), y = Y(H[k].detect_rate), r = R(H[k].wh_per_detection), col = ST_COL[k];
    const tipT = `${esc(stName(zoo, k))}<br>detected ${p0(H[k].detect_rate)} (95% ${p0(H[k].detect_ci95?.[0])} to ${p0(H[k].detect_ci95?.[1])})<br>attack windows ${p0(A[k].exploitability)} · route ${A[k].route_entropy_bits ?? '–'} bits<br>fence watched ${p0(H[k].coverage)} · ${H[k].wh_per_detection ?? '–'} Wh per detection${front.has(k) ? '<br><b>on the Pareto front</b>' : ''}`;
    g += `<circle cx="${x}" cy="${y}" r="${r + 7}" fill="transparent" data-tip="${tipT}"/><circle cx="${x}" cy="${y}" r="${r}" fill="${col}" stroke="var(--p1)" stroke-width="2" pointer-events="none"/>`;
    if (front.has(k)) g += `<circle cx="${x}" cy="${y}" r="${r + 4}" fill="none" stroke="var(--ink)" stroke-width="1.5" pointer-events="none"/>`;
  }
  // direct labels in a right-hand gutter, stacked so they never collide, each tied to its dot by a thin leader
  const lab = ks.map(k => ({ k, x: X(A[k].exploitability), y: Y(H[k].detect_rate) })).sort((a, b) => a.y - b.y); let prev = -1e9;
  for (const L of lab) { L.ly = Math.max(L.y, prev + 15); prev = L.ly; }
  const over = prev - (h - P.b); if (over > 0) lab.forEach(L => { L.ly -= over; });
  const gx = w - P.r + 14;
  for (const L of lab) g += `<path d="M${L.x + R(H[L.k].wh_per_detection) + 2} ${L.y}C${gx - 18} ${L.y} ${gx - 18} ${L.ly} ${gx - 4} ${L.ly}" fill="none" stroke="${ST_COL[L.k]}" stroke-opacity=".55" stroke-width="1.2"/><circle cx="${gx}" cy="${L.ly}" r="3" fill="${ST_COL[L.k]}"/><text x="${gx + 7}" y="${L.ly + 4}" style="fill:var(--ink)">${esc(stName(zoo, L.k))}</text>`;
  return `<svg class="ch vz" viewBox="0 0 ${w} ${h}" style="max-width:${w}px" role="img" aria-label="Strategy map: detection against attack windows found, one dot per strategy">${g}</svg>`
    + `<p class="dim" style="font-size:12px;margin:6px 0 0">Dot size: energy per detection (bigger costs more). Ring and dashed line: the ${gl('Pareto front')}, strategies no other beats on detection, attack windows and energy at once. Lines through dots: 95% ranges.</p>`;
}

// ---- 3. paired against the rule: the difference in detection, site by site, with its bootstrap 95% range
function vsRuleChart(zoo, { w = 640 } = {}) {
  const ks = stKeys(zoo).filter(k => zoo.headline[k].vs_rule); if (!ks.length) return '';
  if (MOB()) w = Math.min(w, MW());
  const rows = ks.map(k => ({ k, ...zoo.headline[k].vs_rule })), lim = Math.max(0.1, ...rows.flatMap(r => (r.ci95 || [r.mean]).map(Math.abs))) * 1.1;
  const lw = 150, rowh = 28, X = scale(-lim, lim, lw, w - 110); let g = `<line x1="${X(0)}" x2="${X(0)}" y1="0" y2="${rows.length * rowh}" stroke="var(--line2)" stroke-width="1.5"/>`;
  for (const t of ticks(-lim, lim, 4)) g += `<text x="${X(t)}" y="${rows.length * rowh + 14}" text-anchor="middle">${t > 0 ? '+' : ''}${(t * 100).toFixed(0)}</text>`;
  rows.forEach((r, i) => { const y = i * rowh + rowh / 2, col = ST_COL[r.k], v = r.verdict || '';
    g += `<text x="${lw - 10}" y="${y + 4}" text-anchor="end" style="fill:var(--ink)">${esc(stName(zoo, r.k))}</text>`;
    if (r.ci95) g += `<line x1="${X(r.ci95[0])}" x2="${X(r.ci95[1])}" y1="${y}" y2="${y}" stroke="${col}" stroke-width="6" stroke-linecap="round" opacity=".4"/>`;
    g += `<circle cx="${X(r.mean)}" cy="${y}" r="5.5" fill="${col}" stroke="var(--p1)" stroke-width="2" data-tip="${esc(stName(zoo, r.k))} minus rule: ${(r.mean * 100).toFixed(1)} pts (95% ${(r.ci95?.[0] * 100).toFixed(1)} to ${(r.ci95?.[1] * 100).toFixed(1)}), ${r.sites} sites"/>`;
    g += `<text x="${w - 104}" y="${y + 4}" style="fill:var(--mut)">${/better/.test(v) ? '▲ better' : /worse/.test(v) ? '▼ worse' : '● no clear difference'}</text>`; });
  return `<svg class="ch vz" viewBox="0 0 ${w} ${rows.length * rowh + 22}" style="max-width:${w}px" role="img" aria-label="Detection minus the ground-station rule, site-paired, per strategy">${g}</svg><p class="dim" style="font-size:12px;margin:4px 0 0">Points of detection against the rule on the same sites and intruders. Right of the line: better.</p>`;
}

// ---- 4. the attacker: how often a watching attacker finds a free window, against a naive one, and how predictable each route is
function attackerChart(zoo, { w = 640 } = {}) {
  const ks = stKeys(zoo).filter(k => zoo.attacker?.[k]); if (!ks.length) return '';
  if (MOB()) w = Math.min(w, MW());
  const A = zoo.attacker, lw = 150, rowh = 30, X = scale(0, 1, lw, w - 190), mxH = Math.max(1, ...ks.map(k => A[k].route_entropy_bits || 0)); let g = '';
  for (const t of [0, .5, 1]) g += `<line class="gd" x1="${X(t)}" x2="${X(t)}" y1="0" y2="${ks.length * rowh}"/><text x="${X(t)}" y="${ks.length * rowh + 14}" text-anchor="middle">${p0(t)}</text>`;
  ks.sort((a, b) => A[a].exploitability - A[b].exploitability).forEach((k, i) => { const y = i * rowh + rowh / 2, a = A[k], col = ST_COL[k];
    g += `<text x="${lw - 10}" y="${y + 4}" text-anchor="end" style="fill:var(--ink)">${esc(stName(zoo, k))}</text>`;
    g += `<rect x="${lw}" y="${y - 6}" width="${Math.max(2, X(a.exploitability) - lw)}" height="12" rx="4" fill="${col}" data-tip="${esc(stName(zoo, k))}: a watching attacker found a ${Math.round(zoo.attack_s / 60)} min window ${p0(a.exploitability)} of the time${a.exploitability_ci95 ? ` (95% ${p0(a.exploitability_ci95[0])} to ${p0(a.exploitability_ci95[1])})` : ''}; a naive one ${p0(a.naive_window)}"/>`;
    if (a.exploitability_ci95) g += `<line x1="${X(a.exploitability_ci95[0])}" x2="${X(a.exploitability_ci95[1])}" y1="${y}" y2="${y}" stroke="var(--ink)" stroke-width="1.5" opacity=".55"/>`;
    g += `<line x1="${X(a.naive_window)}" x2="${X(a.naive_window)}" y1="${y - 9}" y2="${y + 9}" stroke="var(--ink)" stroke-width="2" stroke-dasharray="2 2" data-tip="naive attacker (random point, random time): ${p0(a.naive_window)}"/>`;
    const ex = w - 172, bw = 86 * (a.route_entropy_bits || 0) / mxH;
    g += `<rect x="${ex}" y="${y - 4}" width="${Math.max(1.5, bw)}" height="8" rx="3" fill="var(--p3)"/><text x="${ex + bw + 6}" y="${y + 4}" style="fill:var(--mut)">${a.route_entropy_bits != null ? (+a.route_entropy_bits).toFixed(2) : '–'}</text>`; });
  g += `<text x="${w - 172}" y="-4" style="fill:var(--mut)">route bits per decision</text>`;
  return `<svg class="ch vz" viewBox="0 -16 ${w} ${ks.length * rowh + 36}" style="max-width:${w}px" role="img" aria-label="Attack windows found per strategy, and route unpredictability">${g}</svg><p class="dim" style="font-size:12px;margin:4px 0 0">Bar: share of attacks a watching attacker got through unseen for ${Math.round(zoo.attack_s / 60)} min after picking its spot from ${zoo.k_obs} observed shifts, on ${zoo.k_test} fresh shifts. Dotted tick: a naive attacker. Grey: bits of choice per decision (0 = a fixed loop anyone can learn).</p>`;
}

// ---- 5. site size and fleet: detection and fence watched as sites grow, per strategy
function scaleGrids(zoo) {
  const S = zoo?.scale || []; if (!S.length) return '';
  const cols = [...new Map(S.map(r => [`${r.area_ha} ha · ${r.rovers} rovers`, 1])).keys()], ks = stKeys(zoo).filter(k => S.some(r => r.strategy === k));
  const val = key => (row, col) => { const k = ks.find(x => stName(zoo, x) === row), r = S.find(x => x.strategy === k && `${x.area_ha} ha · ${x.rovers} rovers` === col); return r?.[key] ?? null; };
  const rows = ks.map(k => stName(zoo, k));
  return `<div class="vfg">${fig('Intruders detected as sites grow', tagsOf('SIM', 'ASSUMED'), grid2(rows, cols, val('detect_rate'), { fmt: v => p0(v), w: 640 }), 'Bigger sites get more buildings, internal fences and fence-line intruders (in proportion to fence length).', { read: 'Rows: strategies. Columns: site area and fleet size. Darker: more intruders found.' })}
    ${fig('Energy per detection as sites grow', tagsOf('SIM', 'ASSUMED'), grid2(rows, cols, val('wh_per_detection'), { fmt: v => v == null ? '–' : (+v).toFixed(0), w: 640 }), 'Wh drawn by the whole fleet for each intruder found. Assumed draw per surface.', { read: 'Darker: more energy per intruder found (worse).' })}</div>`;
}

// ---- 6. the policy's own doubt, from the decisions in its telemetry
function doubtTiles(off) {
  if (!off) return '';
  const dp = off.decision_p, low = off.low_confidence_share, ee = off.energy_model_error_wh;
  return [low != null ? kn(p0(low), 'decisions taken with under 50% confidence', tagsOf('SIM'), 'where a confident patrol is closest to breaking: the input of a self-doubt hand-off') : '',
    dp ? kn((+dp[1]).toFixed(2), 'median probability of the chosen move', tagsOf('SIM'), `5% of decisions under ${(+dp[0]).toFixed(2)}`) : '',
    off.agree != null ? kn(off.agree ? 'agrees' : 'differs', 'offline scorer against the sim', tagsOf('SIM'), 'detection recomputed from the telemetry stream alone') : '',
    ee ? kn((+ee[2]).toFixed(1) + '<small> Wh</small>', 'energy model error, 95th percentile per move', tagsOf('SIM', 'ASSUMED'), 'used minus predicted; non-zero only under battery faults in the sim') : ''].join('');
}

// ---- 7. how far the simulated frames are from the real rover clip
function simGapChart(gap) {
  if (!gap) return '';
  const e = Object.entries(gap).filter(([, v]) => v != null).slice(0, 10);
  if (!e.length) return '';
  const nm = k => k.replace(/_/g, ' ').replace('deg', '°').replace('shake ', 'shake, ');
  return barsH(e.map(([k, v]) => [nm(k), v, v > 1 ? '#ff6a2b' : v > 0.5 ? '#f2b04d' : '#9fd8b8']), { w: 560, fmt: v => v.toFixed(2) });
}

function trustTable(zoo) {   // was a 9-column table: now one small bar panel per measure, same numbers, no scrolling sideways
  const ks = stKeys(zoo); if (!ks.length) return '';
  const H = zoo.headline, A = zoo.attacker;
  const name = k => stName(zoo, k) + ((zoo.pareto || []).includes(k) ? ' · Pareto' : '');
  const grp = (title, fn, fmt, note) => { const es = ks.map(k => [name(k), fn(k), ST_COL[k]]).filter(([, v]) => v != null); if (!es.length) return '';
    return panel('s6', title, note || '', barsH(es, { fmt })); };
  return `<div class="grid g12">${[
    grp('Intruders found', k => H[k].detect_rate, v => p0(v), '95% ranges are on the chart above (against the rule).'),
    grp('Fence watched', k => H[k].coverage, v => p0(v), 'Share of the fence seen in the last 2 minutes.'),
    grp('Attack windows a watching attacker finds', k => A[k]?.exploitability, v => p0(v), 'Share of shifts the attacker slips through.'),
    grp('Wh per detection', k => H[k].wh_per_detection, v => Math.round(v) + ' Wh'),
    grp('Wh per km driven', k => H[k].wh_per_km, v => (+v).toFixed(1) + ' Wh/km'),
    grp('Route unpredictability', k => A[k]?.route_entropy_bits, v => (+v).toFixed(2) + ' bits per decision'),
    grp('Key spots overdue', k => H[k].key_stale_share, v => p0(v), 'Share of key spots unseen for 15 minutes or more.'),
  ].filter(Boolean).join('')}</div>`;
}


// ---- terrain: detection as the ground gets rougher and routes get blocked without warning, one line per strategy
function terrainChart(zoo, { w = 640, h = 300 } = {}) {
  const T = zoo?.terrain || []; if (!T.length) return '';
  if (MOB()) w = Math.min(w, MW());
  const lv = [...new Set(T.map(r => r.terrain))].sort(), ks = stKeys(zoo).filter(k => T.some(r => r.strategy === k)), LBL = zoo.terrain_levels || {};
  const P = { l: 46, r: 150, t: 16, b: 40 }, X = i => P.l + (w - P.l - P.r) * (lv.length > 1 ? i / (lv.length - 1) : .5);
  const ys = T.map(r => r.detect_rate).filter(v => v != null), [y0, y1] = fitDomain(ys, { clamp: [0, 1], minSpan: .2 }), Y = scale(y0, y1, h - P.b, P.t);
  let g = '';
  for (const t of ticks(y0, y1, 4)) g += `<line class="gd" x1="${P.l}" x2="${w - P.r}" y1="${Y(t)}" y2="${Y(t)}"/><text x="${P.l - 8}" y="${Y(t) + 4}" text-anchor="end">${p0(t)}</text>`;
  lv.forEach((l, i) => { g += `<text x="${X(i)}" y="${h - 14}" text-anchor="middle">${esc(LBL[l] || 'level ' + l)}</text>`; });
  const ends = [];
  for (const k of ks) { const pts = lv.map((l, i) => { const r = T.find(x => x.strategy === k && x.terrain === l); return r?.detect_rate != null ? [X(i), Y(r.detect_rate), r] : null; }).filter(Boolean);
    if (!pts.length) continue; const col = ST_COL[k], hi = k === 'learned' || k === 'rule';
    g += `<polyline points="${pts.map(p => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ')}" fill="none" stroke="${col}" stroke-width="${hi ? 3 : 1.6}" stroke-opacity="${hi ? 1 : .55}"/>`;
    for (const [x, y, r] of pts) g += `<circle cx="${x}" cy="${y}" r="${hi ? 5 : 3.5}" fill="${col}" stroke="var(--p1)" stroke-width="1.5" data-tip="${esc(stName(zoo, k))}, ${esc(LBL[r.terrain] || r.terrain)}: detected ${p0(r.detect_rate)} · stuck ${r.stuck_per_6h}/shift · detours ${r.detours_per_6h}/shift · ${r.wh_per_detection ?? '–'} Wh per detection"/>`;
    ends.push({ k, y: pts.at(-1)[1] }); }
  ends.sort((a, b) => a.y - b.y); let prev = -1e9; for (const e of ends) { e.ly = Math.max(e.y, prev + 14); prev = e.ly; }
  for (const e of ends) g += `<text x="${w - P.r + 10}" y="${e.ly + 4}" style="fill:var(--ink)"><tspan style="fill:${ST_COL[e.k]}">●</tspan> ${esc(stName(zoo, e.k))}</text>`;
  return `<svg class="ch vz" viewBox="0 0 ${w} ${h}" style="max-width:${w}px" role="img" aria-label="Intruders detected as the terrain gets rougher, per strategy">${g}</svg>`;
}

// ---- the six new tests: one tile each, a small picture and one number, in the words used with the partner
function miniDots(vals, { w = 200, h = 34, fmt = p0 } = {}) {   // one dot per strategy on a 0..max line
  const v = vals.filter(x => x[1] != null); if (!v.length) return '';
  const mx = Math.max(...v.map(x => x[1])) || 1, X = x => 8 + (w - 16) * x / mx;
  return `<svg viewBox="0 0 ${w} ${h}" class="mini"><line x1="8" x2="${w - 8}" y1="${h / 2}" y2="${h / 2}" stroke="var(--line2)" stroke-width="2"/>${v.map(([k, x]) => `<circle cx="${X(x).toFixed(1)}" cy="${h / 2}" r="${k === 'learned' || k === 'rule' ? 6.5 : 4.5}" fill="${ST_COL[k] || '#949c97'}" stroke="var(--p1)" stroke-width="1.5" data-tip="${esc(k)}: ${esc(fmt(x))}"/>`).join('')}</svg>`;
}
function miniLine(series, { w = 200, h = 54 } = {}) {   // series: [[k, [[x, y]...]]], shared y 0..1
  const xs = series.flatMap(([, p]) => p.map(q => q[0])); if (!xs.length) return '';
  const x0 = Math.min(...xs), x1 = Math.max(...xs), X = x => 8 + (w - 16) * (x1 > x0 ? (x - x0) / (x1 - x0) : .5), ys = series.flatMap(([, p]) => p.map(q => q[1])), y1 = Math.max(.2, ...ys), Y = y => h - 6 - (h - 12) * y / y1;
  return `<svg viewBox="0 0 ${w} ${h}" class="mini">${series.map(([k, p]) => `<polyline points="${p.map(q => X(q[0]).toFixed(1) + ',' + Y(q[1]).toFixed(1)).join(' ')}" fill="none" stroke="${ST_COL[k]}" stroke-width="${k === 'learned' || k === 'rule' ? 2.6 : 1.2}" stroke-opacity="${k === 'learned' || k === 'rule' ? 1 : .5}"/>`).join('')}</svg>`;
}
function sixGo(id) {   // open the chart behind a tile
  const el = document.querySelector(`[data-d="${id}"]`) || document.getElementById(id); if (!el) return;
  if (el.tagName === 'DETAILS') el.open = true;
  el.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
}
function sixTests(zoo, off) {
  if (!zoo?.headline) return '';
  const H = zoo.headline, A = zoo.attacker, me = H.learned ? 'learned' : 'rule', ks = stKeys(zoo), nm = k => stName(zoo, k);
  const t = [];
  // 1 cost / efficiency / capacity / performance
  t.push(['Cost vs efficiency vs capacity vs performance', miniDots(ks.map(k => [k, H[k].wh_per_detection]), { fmt: v => Math.round(v) + ' Wh' }),
    H[me].wh_per_detection != null ? `${Math.round(H[me].wh_per_detection)}<small> Wh per intruder found</small>` : '–',
    `${nm(me)} · rule ${H.rule?.wh_per_detection != null ? Math.round(H.rule.wh_per_detection) + ' Wh' : '–'} · ${(zoo.pareto || []).length} on the Pareto front`, 'c55-pareto']);
  // 2 much larger areas
  const sc = zoo.scale || [], byS = k => sc.filter(r => r.strategy === k && r.detect_rate != null).map(r => [r.area_ha, r.detect_rate]).sort((a, b) => a[0] - b[0]);
  const big = sc.filter(r => r.strategy === me).sort((a, b) => b.area_ha - a.area_ha)[0];
  t.push(['Much larger areas to patrol', miniLine(ks.map(k => [k, byS(k)]).filter(x => x[1].length > 1)), big ? `${p0(big.detect_rate)}<small> found at ${big.area_ha} ha</small>` : '–',
    big ? `${big.rovers} rovers, ${Math.round((big.area_ha || 0) / ((sc.find(r => r.strategy === me && r.grid === 48)?.area_ha) || 1))}x the base site` : 'runs with the zoo', 'c55-scale']);
  // 3 terrain
  const T = zoo.terrain || [], tr = l => T.find(r => r.strategy === me && r.terrain === l);
  const lvls = [...new Set(T.map(r => r.terrain))].sort(), byT = k => T.filter(r => r.strategy === k && r.detect_rate != null).map(r => [r.terrain, r.detect_rate]);
  const t0 = tr(lvls[0]), t2 = tr(lvls.at(-1));
  t.push(['Sharper, unexpected terrain', T.length ? miniLine(ks.map(k => [k, byT(k)]).filter(x => x[1].length > 1)) : '', t2 ? `${p0(t2.detect_rate)}<small> found on very rough ground</small>` : '<small>in the next study</small>',
    t0 && t2 ? `${((t2.detect_rate - t0.detect_rate) * 100).toFixed(0)} pts vs original ground · ${t2.detours_per_6h} detours and ${t2.stuck_per_6h} stuck per shift on hills and ditches` : 'hills, ditches, rough ground and routes blocked without warning', 'c55-terrain']);
  // 4 set them free
  const fr = ['random', 'randomized', 'info_gain'].filter(k => A[k]);
  t.push(['Random exploration ("set them free")', miniDots([...fr, me].map(k => [k, A[k]?.exploitability])), A[me] ? `${p0(A[me].exploitability)}<small> attack windows, ${nm(me)}</small>` : '–',
    fr.map(k => `${nm(k)} ${p0(A[k].exploitability)}`).join(' · ') + ' (lower is safer)', 'c55-att']);
  // 5 telemetry: effort per detection
  const eff = H[me].detections_per_rover_h ? 1 / H[me].detections_per_rover_h : null;
  t.push(['More telemetry: effort per detection', miniDots(ks.map(k => [k, H[k].detections_per_rover_h ? 1 / H[k].detections_per_rover_h : null]), { fmt: v => v.toFixed(1) + ' rover-h' }),
    eff != null ? `${eff.toFixed(1)}<small> rover-hours per intruder found</small>` : '–', `${H[me].wh_per_km ?? '–'} Wh/km · ${H[me].km_per_h ?? '–'} km/h driven` + (off?.low_confidence_share != null ? ` · unsure in ${p0(off.low_confidence_share)} of decisions` : ''), off ? 'c55-doubt' : 'c55-table']);
  // 6 several strategies
  const best = [...ks].sort((a, b) => (H[b].detect_rate ?? 0) - (H[a].detect_rate ?? 0))[0];
  t.push(['Several patrol strategies', miniDots(ks.map(k => [k, H[k].detect_rate])), `${ks.length}<small> strategies, same sites and intruders</small>`, `most found: ${nm(best)} ${p0(H[best].detect_rate)}`, 'c55-table']);
  return `<div class="six">${t.map(([ti, vis, num, sub, id], i) => `<button type="button" class="six-t" onclick="sixGo('${id}')" aria-label="${esc(ti)}: open the chart"><span class="six-n">${i + 1}</span><b class="six-h">${esc(ti)}</b><span class="six-v">${vis}</span><span class="six-num">${num}</span><span class="six-s">${esc(sub)}</span></button>`).join('')}</div>`;
}

// ---- the chapter
function trustChapter(pat, S, sig) {
  const P = pat?.summary || {}, zoo = P.zoo, cert = P.certificate, off = P.telemetry?.offline, gap = S.sim_gap;
  if (!zoo && !cert) return { hero: fig('Proof of patrol', tagsOf('SIM'), wait(pat ? 'Written when the patrol stage finishes: the strategy zoo, the attacker and the certificate run after training.' : 'Appears with the patrol stage.')), nums: '', learned: '', details: [] };
  const L = zoo?.headline?.learned, Aa = zoo?.attacker?.learned, best = zoo ? stKeys(zoo).sort((a, b) => (zoo.headline[b].detect_rate ?? 0) - (zoo.headline[a].detect_rate ?? 0))[0] : null;
  const hero = cert ? certCard(cert, zoo, sig) : '';
  const nums = [Aa ? kn(p0(Aa.exploitability), 'attack windows a watching attacker finds', tagsOf('SIM', 'ASSUMED'), `rule ${p0(zoo.attacker.rule?.exploitability)} · ${Math.round(zoo.attack_s / 60)} min unseen`) : '',
    Aa ? kn((Aa.route_entropy_bits ?? 0).toFixed(2) + '<small> bits</small>', 'route unpredictability', tagsOf('SIM'), `fixed loop ${zoo.attacker.fixed?.route_entropy_bits ?? '–'} · random ${zoo.attacker.random?.route_entropy_bits ?? '–'}`) : '',
    L ? kn(L.wh_per_detection != null ? (+L.wh_per_detection).toFixed(0) + '<small> Wh</small>' : '–', 'energy per intruder found', tagsOf('SIM', 'ASSUMED'), `${L.wh_per_km ?? '–'} Wh/km driven`) : ''].join('');
  const six = zoo ? `<div class="after six-w"><h3 class="ah">The six new tests ${tagsOf('SIM', 'ASSUMED')}${P._study ? ` <span class="dim" style="font-weight:400">from a strategy study run beside this one${(zoo.policy || '').match(/saved (\S+ \S+)/) ? ', with the learned policy saved ' + esc(zoo.policy.match(/saved (\S+ \S+)/)[1]) : ''}</span>` : ''}</h3>${sixTests(zoo, off)}</div>` : '';
  const SX = P._specs?.X, top = SX?.sensitivity?.[0];
  const specLink = SX ? `<div class="after"><h3 class="ah">What to improve on the rover ${tagsOf('SIM', 'ASSUMED')}</h3><a class="six-t" style="text-decoration:none;max-width:560px;min-height:0;border:1px solid var(--line);border-radius:10px" href="#/run/${esc(P._specs.id)}"><b class="six-h">Hardware and software spec sweep</b><span class="six-s">Camera, computer, battery, speed, sensors, fleet size, charging and traction, one at a time against the rover as now${top ? `. Moves detection most: ${esc(top.title.toLowerCase())}` : ''}.</span><span class="six-s" style="color:var(--acc,#9fd8b8);font-weight:600">Open the sweep</span></a></div>` : '';
  const after = six + specLink + (zoo ? `<div class="after" id="c55-pareto"><h3 class="ah">The strategy map ${tagsOf('SIM', 'ASSUMED')} <abbr class="gl info" tabindex="0" data-tip="${glq('Eight ways to patrol the same unseen sites with the same intruders: a random walk, a fixed loop, a loop that answers alerts, sectors, randomized coverage, information gain (Bayesian search), the ground-station rule and the learned policy. Up: intruders found. Left: fewer windows for an attacker who watched the patrol first. Dot size: energy per intruder found.')}">how to read</abbr></h3>${strategyMap(zoo)}</div>` : '');
  const dets = [];
  if (zoo) dets.push(sdet('c55-att', 'The attacker and the rule', 'attack windows per strategy, route predictability, site-paired difference against the rule',
    `<div class="vfg">${fig('What a watching attacker finds', tagsOf('SIM', 'ASSUMED'), attackerChart(zoo), '', { read: 'An attacker watches a few shifts, picks the fence point most often left alone for long enough, then strikes right after a rover leaves it. A route anyone can learn is easy to beat, even with good average coverage.' })}${fig('Against the ground-station rule, site by site', tagsOf('SIM', 'ASSUMED'), vsRuleChart(zoo), '', { read: 'Each strategy minus the rule on the same sites and intruders, with a bootstrap 95% range over sites. A range that crosses zero is not a difference.' })}</div>`));
  if (zoo?.terrain?.length) dets.push(sdet('c55-terrain', 'Sharper, unexpected terrain', 'detection on original, rough and very rough ground with routes blocked without warning', fig('Intruders found as the ground gets rougher', tagsOf('SIM', 'ASSUMED'), terrainChart(zoo), '', { read: 'Every site has hills, mounds and ditches; rough and very rough ground make them two and five times taller (up to about 13 m across a site), add rubble, banks and tall grass, and block routes without warning for 20 to 60 min. Slopes slow a rover uphill, cost climbing energy, make getting stuck likelier, are impassable above about 23 degrees, hide intruders behind crests, and shake the camera. Thick lines: the learned policy and the rule.' })));
  if (zoo?.scale?.length) dets.push(sdet('c55-scale', 'Bigger sites and fleets', 'detection and energy per detection from 1x to 9x the area', scaleGrids(zoo)));
  if (off) dets.push(sdet('c55-doubt', 'The policy\'s own doubt', 'how sure it was of each move, from its telemetry', `<div class="trio3">${doubtTiles(off)}</div>`));
  if (gap) dets.push(sdet('c55-gap', 'How far the simulation is from the real rover clip', 'feature by feature, in field spreads', fig('Sim-to-real gap of the training frames', tagsOf('SIM'), simGapChart(gap), 'Shake, blur, exposure, skyline and clutter of the rendered frames against the aggregate signature of a real low-camera clip (numbers only, no frames). 0: same distribution; 1: one field spread apart.', { read: 'Longest bars first: these are what the next render should change.' })));
  if (zoo) dets.push(sdet('c55-table', 'Every strategy as bars', 'the numbers behind the charts', trustTable(zoo)));
  const learned = L && Aa ? `The learned policy found ${p0(L.detect_rate)} of intruders and left a watching attacker a ${Math.round(zoo.attack_s / 60)} min window ${p0(Aa.exploitability)} of the time (rule: ${p0(zoo.headline.rule?.detect_rate)} and ${p0(zoo.attacker.rule?.exploitability)}). ${best && best !== 'learned' ? `${esc(stName(zoo, best))} found the most (${p0(zoo.headline[best].detect_rate)}). ` : ''}On the Pareto front: ${(zoo.pareto || []).map(k => esc(stName(zoo, k))).join(', ') || 'none'} (SIM, assumed sensors and energy).` : '';
  return { hero, nums, after, learned, details: dets };
}
