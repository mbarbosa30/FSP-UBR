// The hardware and software spec sweep (fsp_patrol/specs.py): which change to the rover helps patrol most, for its cost and
// its energy. One spec at a time against the rover as now (site-paired), then three stacks on base and very rough sites.
const SPEC_ORDER = ['camera', 'night', 'hearing', 'compute', 'battery', 'speed', 'kit', 'rovers', 'charger', 'traction', 'habits', 'terrain'];
const SPEC_COL = { camera: '#9fd8b8', compute: '#6a4ce2', battery: '#9fd8b8', speed: '#f2b04d', kit: '#00b894', rovers: '#f47230', charger: '#ee7fac', traction: '#ff8a7a', night: '#3b3f9e', hearing: '#0f8f8f', habits: '#8a6d1d', terrain: '#7a4a2a' };
const ptsOf = d => d == null ? '–' : (d >= 0 ? '+' : '−') + Math.abs(d * 100).toFixed(1) + ' pts';
const cuOf = d => d == null ? '–' : d === 0 ? 'same cost' : (d > 0 ? '+' : '−') + Math.abs(d) + ' cost units';

function specTornado(X, W0) {   // per spec: its worst and best option, in detection points against the rover as now
  const S = (X.sensitivity || []).filter(s => s.spec !== 'platform'); if (!S.length) return '';
  const mob = MOB(); let w = mob ? MW() : (W0 || 900);
  const cT = mob ? 0 : (w < 800 ? 118 : 150), cL = mob ? 0 : (w < 800 ? 150 : 190), cR = mob ? 0 : (w < 800 ? 150 : 190), rh = mob ? 64 : 42, P = { t: 16, b: 30 }, h = P.t + P.b + rh * S.length;
  const m = Math.max(0.05, ...S.flatMap(s => [s.low.d, s.high.d]).map(Math.abs)) * 1.25;
  const x0 = mob ? 14 : cT + cL, x1 = w - (mob ? 14 : cR), Xd = v => x0 + (x1 - x0) * (Math.max(-m, Math.min(m, v)) + m) / (2 * m);
  let g = `<line x1="${Xd(0)}" x2="${Xd(0)}" y1="${P.t - 6}" y2="${h - P.b + 4}" stroke="var(--line2)" stroke-width="1.5"/><text x="${Xd(0)}" y="${h - 10}" text-anchor="middle">as now</text>`;
  const tk = Math.round(m * 0.8 * 20) / 20; if (tk) for (const t of [-tk, tk]) g += `<text x="${Xd(t)}" y="${h - 10}" text-anchor="middle">${ptsOf(t)}</text>`;
  S.forEach((s, i) => {
    const y = P.t + rh * i + (mob ? 40 : rh / 2), col = SPEC_COL[s.spec] || '#949c97';
    if (mob) g += `<text x="${x0}" y="${y - 22}" style="fill:var(--ink);font-weight:600">${esc(s.title)}</text><text x="${x0}" y="${y - 9}" style="font-size:11px">${esc(shortOpt(s.low.label))} → ${esc(shortOpt(s.high.label))}</text>`;
    else { const nar = w < 800, so = l => { const t = shortOpt(l); return nar && t.length > 22 ? t.slice(0, 21) + '…' : t; };
      g += `<text x="0" y="${y + 4}" style="fill:var(--ink);font-weight:600">${esc(nar && s.title.length > 14 ? s.title.split(' ')[0] : s.title)}</text><text x="${cT + cL - 14}" y="${y + 4}" text-anchor="end" style="font-size:11.5px"><title>${esc(s.low.label)}</title>${esc(so(s.low.label))}</text><text x="${w - cR + 14}" y="${y + 4}" style="font-size:11.5px"><title>${esc(s.high.label)}</title>${esc(so(s.high.label))}</text>`; }
    const a = Xd(Math.min(s.low.d, 0)), b = Xd(Math.max(s.high.d, 0));
    g += `<line x1="${x0}" x2="${x1}" y1="${y}" y2="${y}" stroke="var(--line)" stroke-width="1"/><rect x="${a}" y="${y - 5}" width="${Math.max(2, b - a)}" height="10" rx="5" fill="${col}" fill-opacity=".22"/>`;
    for (const e of [s.low, s.high]) {
      if (e.ci95) g += `<line x1="${Xd(e.ci95[0])}" x2="${Xd(e.ci95[1])}" y1="${y}" y2="${y}" stroke="${col}" stroke-width="2" stroke-opacity=".45"/>`;
      g += `<circle cx="${Xd(e.d)}" cy="${y}" r="7" fill="${col}" stroke="var(--p1)" stroke-width="2" data-tip="${esc(e.label)}: ${ptsOf(e.d)} intruders found (95% range over sites ${ptsOf(e.ci95?.[0])} to ${ptsOf(e.ci95?.[1])}), ${cuOf(e.d_cost)}"/>`;
    }
  });
  if (!mob) g += `<text x="${cT + cL - 14}" y="${P.t - 4}" text-anchor="end" style="font-size:11px">worst option</text><text x="${w - cR + 14}" y="${P.t - 4}" style="font-size:11px">best option</text>`;
  return `<svg class="ch vz" viewBox="0 ${-8} ${w} ${h + 8}" style="max-width:${w}px" role="img" aria-label="Change in intruders found, worst and best option of each spec">${g}</svg>`;
}
const shortOpt = l => { const t = l.replace(/ \(as now\)/, '').replace(/ \(stronger motors\)/, ''); return t.length > 30 ? t.slice(0, 29) + '…' : t; };

function specMap(D) {   // cost against detection: every option, the rover as now, the stacks; the best trade-offs joined
  const pts = (D.points || []).filter(p => p.detect_rate != null && p.cost_units != null); if (!pts.length) return '';
  let w = 760, h = 380; if (MOB()) { w = MW(); h = 300; }
  const P = { l: 52, r: 24, t: 18, b: 44 };
  const cx = pts.map(p => p.cost_units), cy = pts.map(p => p.detect_rate);
  const [xa, xb] = fitDomain(cx, { minSpan: 50 }), [ya, yb] = fitDomain(cy, { clamp: [0, 1], minSpan: .15 });
  const X = scale(xa, xb, P.l, w - P.r), Y = scale(ya, yb, h - P.b, P.t);
  let g = '';
  for (const t of ticks(ya, yb, 4)) g += `<line class="gd" x1="${P.l}" x2="${w - P.r}" y1="${Y(t)}" y2="${Y(t)}"/><text x="${P.l - 8}" y="${Y(t) + 4}" text-anchor="end">${p0(t)}</text>`;
  for (const t of ticks(xa, xb, 5)) g += `<text x="${X(t)}" y="${h - P.b + 18}" text-anchor="middle">${Math.round(t)}</text>`;
  g += `<text x="${(P.l + w - P.r) / 2}" y="${h - 6}" text-anchor="middle">fleet cost, units (one rover as now = 100)</text>`;
  const front = new Set(D.pareto || []), fr = pts.filter(p => front.has(p.name)).sort((a, b) => a.cost_units - b.cost_units);
  if (fr.length > 1) g += `<polyline points="${fr.map(p => X(p.cost_units).toFixed(1) + ',' + Y(p.detect_rate).toFixed(1)).join(' ')}" fill="none" stroke="var(--ink)" stroke-width="1.2" stroke-dasharray="4 4" stroke-opacity=".5"/>`;
  const labs = [];
  for (const p of pts) {
    const x = X(p.cost_units), y = Y(p.detect_rate), tip = `${esc(p.label)}: ${p0(p.detect_rate)} found, ${p.cost_units} cost units, ${p.wh_per_detection ?? '–'} Wh per intruder found${front.has(p.name) ? ' · best trade-off' : ''}`;
    if (p.spec === 'base') g += `<circle cx="${x}" cy="${y}" r="9" fill="none" stroke="var(--ink)" stroke-width="2.5" data-tip="${tip}"/><text x="${x + 13}" y="${y + 4}" style="fill:var(--ink);font-weight:600">as now</text>`;
    else if (p.spec === 'stack') { g += `<path d="M${x} ${y - 9}L${x + 9} ${y}L${x} ${y + 9}L${x - 9} ${y}Z" fill="var(--ink)" stroke="var(--p1)" stroke-width="2" data-tip="${tip}"/>`; labs.push({ x, y, t: p.label }); }
    else g += `<circle cx="${x}" cy="${y}" r="${front.has(p.name) ? 6.5 : 5}" fill="${SPEC_COL[p.spec] || '#949c97'}" stroke="var(--p1)" stroke-width="1.5" data-tip="${tip}"/>`;
  }
  const bx = X(D.base?.cost_units ?? 0), by = Y(D.base?.detect_rate ?? 0); labs.sort((a, b) => a.y - b.y); let prev = -1e9;
  for (const l of labs) { let ly = Math.max(l.y + 4, prev + 15); if (Math.abs(ly - by - 4) < 12 && Math.abs(l.x - bx) < 90) ly = by + 20; prev = ly; g += `<text x="${l.x + 14}" y="${ly}" style="fill:var(--ink);font-size:11.5px">${esc(l.t)}</text>`; }
  const leg = SPEC_ORDER.filter(k => pts.some(p => p.spec === k)).map(k => `<span class=""><i style="background:${SPEC_COL[k]}"></i>${esc((D.spec_titles || {})[k] || k)}</span>`).join('');
  return `<div class="legend">${leg}<span class=""><i style="background:none;border:2px solid var(--ink)"></i>as now</span><span class=""><i style="background:var(--ink);transform:rotate(45deg);border-radius:1px"></i>stacks</span></div><svg class="ch vz" viewBox="0 0 ${w} ${h}" style="max-width:${w}px" role="img" aria-label="Fleet cost against intruders found, every option">${g}</svg>`;
}

function stackCards(X) {
  return `<div class="six spec-stacks">${(X.stacks || []).filter(s => s.stack !== 'now').map(s => {
    const b = s.base, hd = s.hard, ch = Object.values(s.choice || {}), same = (X.stacks || []).find(o => o.stack !== 'now' && o.stack !== s.stack && (X.stacks || []).indexOf(o) < (X.stacks || []).indexOf(s) && JSON.stringify(o.choice) === JSON.stringify(s.choice));
    return `<div class="six-t" style="cursor:default"><b class="six-h">${esc(s.title.split(':')[0])}</b><span class="six-s">${esc(s.title.split(':')[1] || '')}</span>
      <span class="six-num">${ptsOf(b.vs_now?.mean)}<small>intruders found</small></span>
      <span class="six-s">${ptsOf(hd.vs_now?.mean)} on a large, very rough site · ${b.cost_units} cost units (now ${X.base?.cost_units}) · ${b.hours_per_charge ?? '–'} h per charge · ${b.wh_per_detection != null ? Math.round(b.wh_per_detection) : '–'} Wh per intruder found (now ${Math.round(X.base?.wh_per_detection)}) · ${b.false_alerts_per_h ?? '–'} false alerts per hour (now ${X.base?.false_alerts_per_h})</span>
      ${same ? `<span class="six-s">same changes as ${esc(same.title.split(':')[0])}</span>` : ''}<ul class="spec-ch">${ch.length ? ch.map(c => `<li>${esc(c.label)}</li>`).join('') : '<li>no change passed the bar</li>'}</ul></div>`; }).join('')}</div>`;
}

function cameraBars(X) {
  const m = X.camera_measured || {}, L = { cam_720p: '720p sensor', cam_480p: '480p sensor', cam_360p: '360p sensor', jpeg_q30: 'compressed stream (JPEG q30)', motion_blur: 'motion blur (fast rover, slow shutter)', low_light: 'low light (small sensor at dusk)', fog: 'fog', rain: 'rain on the lens', glare: 'glare' };
  const SH = { cam_720p: '720p', cam_480p: '480p', cam_360p: '360p', jpeg_q30: 'compressed', motion_blur: 'motion blur', low_light: 'low light', fog: 'fog', rain: 'rain', glare: 'glare' };
  const rows = Object.entries(m).filter(([k]) => L[k]).map(([k, v]) => ({ label: MOB() ? SH[k] : L[k], v: Math.min(1.2, v), note: `${(v * 100).toFixed(0)}% of clean` }));
  if (!rows.length) return '';
  return `<div style="max-width:720px">${hbarsCI(rows.map(r => ({ ...r, note: '' })), { max: 1.2, fmt: v => (v * 100).toFixed(0) + '% of clean', lw: MOB() ? 100 : 230, w: MOB() ? MW() : 700 })}</div>`;
}

function specTable(X) {
  const rows = (X.rows || []).slice().sort((a, b) => SPEC_ORDER.indexOf(a.spec) - SPEC_ORDER.indexOf(b.spec));
  if (!rows.length) return '<div class="empty">No options yet.</div>';
  const m = Math.max(0.02, ...rows.flatMap(r => [r.vs_base?.mean, ...(r.vs_base?.ci95 || [])]).map(v => Math.abs(v ?? 0))) * 1.1;
  const groups = [];
  rows.forEach(r => { const t = (X.spec_titles || {})[r.spec] || r.spec; let g = groups.find(x => x.t === t); if (!g) groups.push(g = { t, rows: [] });
    g.rows.push({ label: r.label, a: r.vs_base ? [r.vs_base.mean, ...(r.vs_base.ci95 || [null, null])] : [null],
      note: [r.cost_units != null ? `${r.cost_units} cost units` : null, r.wh_per_detection != null ? `${r.wh_per_detection} Wh/intruder` : null, r.measured || 'assumed'].filter(Boolean).join(' · ') }); });
  return `<p class="how">Each dot: change in intruders found against the rover as now, in points; the whisker is its 95% range over sites. The rover as now sits at 0. ${X.base?.detect_rate != null ? `As now: ${p0(X.base.detect_rate)} intruders found, ${X.base?.cost_units} cost units, ${X.base?.wh_per_detection ?? '–'} Wh per intruder, ${X.base?.hours_per_charge ?? '–'} h per charge, ${X.base?.stuck_per_6h ?? '–'} stuck per 6 h.` : ''}</p>` +
    groups.map(g => `<h3 style="font-size:13.5px;margin:14px 0 2px">${esc(g.t)}</h3>` + (typeof forest === 'function' ? forest(g.rows, { lo: -m, hi: m, fmt: v => ptsOf(v), names: ['option', 'as now'] }) : '')).join('');
}

async function vSpecs(r) { return `<div class="story imm spec-page"><section class="im-s"><div class="im-tin">${await vSpecsBody(r)}</div></section></div>`; }
async function vSpecsBody(r) {
  LIVE = r.status === 'running';
  const X = r.summary?.specs;
  const head = `<a class="back" href="#/runs">&larr; Runs</a><div class="eb">spec sweep · ${esc(r.id)}</div><h1>What to improve on the rover ${SIMB} ${tagsOf('ASSUMED')}</h1>
    <p class="sub">${statusEl(typeof runDisplayStatus === 'function' ? runDisplayStatus(r).key : r.status)} · started ${ago(r.started)}${r.config?.pipeline_run_ref ? ` · beside <a href="#/run/${esc(r.config.pipeline_run_ref)}">${esc(r.config.pipeline_run_ref)}</a>` : ''}</p>`;
  if (!X) return head + '<div class="empty">Results appear when the sweep finishes.</div>';
  const top = (X.sensitivity || [])[0], best = (X.stacks || []).find(s => s.stack === 'value');
  const means = top ? `${esc(top.title)} moves detection most: from ${ptsOf(top.low.d)} (${esc(shortOpt(top.low.label))}) to ${ptsOf(top.high.d)} (${esc(shortOpt(top.high.label))}).` : '';
  const camNote = Object.keys(X.camera_measured || {}).length ? `Camera image quality measured on the detector's own test images (${X.camera_measured_from?.images ?? '–'} images); frame rate, power and range are assumed.` : 'Camera effects are assumed: run gym/spec_sweep.sh on the DGX to measure them on the detector.';
  const nS = (X.rows || [])[0]?.vs_base?.sites; return head + `<p class="hub-note">Every option runs on the same ${nS ? nS + ' sites' : 'sites'} (${esc((X.sites || '').split(', ').slice(1).join(', ') || 'several shifts each')}) and intruder arrivals as the rover as now, with the ground-station rule driving (it adapts to any kit). ${esc(camNote)} Costs: ${esc(X.costs)}. Everything here is a simulation with assumed values; it ranks where to measure next, it does not replace measuring.${X.caveat ? ' ' + esc(X.caveat) : ''}</p>
    ${specAnswers(X)}
    <div class="grid g12">
      ${panel('s12', 'Which change moves detection most ' + SIMB + ' ' + tagsOf('ASSUMED'), 'Each row is one spec. Dots: its worst and its best option, in points of intruders found against the rover as now; thin line: the 95% range over sites. Longer rows matter more.', specTornado(X) + (means ? `<p class="means">${means}</p>` : ''))}
      ${platformFig(X) ? panel('s12', 'Other robots on the same sites ' + SIMB + ' ' + tagsOf('ASSUMED'), 'Each row is a whole fleet on the same sites, intruders and patrol rule as this rover (3 robots unless said). Left: intruders found against this rover, with the 95% range over sites. Then hours per charge and getting stuck per 6 h. Body figures are the makers\' where published; walking power, camera reach and stuck chances are assumed.', platformFig(X)) : ''}
      ${panel('s12', 'Cost against detection ' + SIMB + ' ' + tagsOf('ASSUMED'), 'Every option as one dot, coloured by spec. Up is better, left is cheaper. The dashed line joins the best trade-offs: nothing else is both cheaper and better.', specMap(X))}
      ${(X.stacks || []).length < 2 ? panel('s12', 'Three stacks to consider ' + SIMB, '', '<p class="means">No change passed the bar on these sites: none gained 2 points or more with a 95% range clear of a loss, and no saving cost under 2 points. More sites, or measured instead of assumed values, may separate them.</p>') : ''}${(X.stacks || []).length < 2 ? '' : panel('s12', 'Three stacks to consider ' + SIMB + ' ' + tagsOf('ASSUMED'), 'The changes combined and tried together, on the base sites and on a large, very rough site, against the rover as now.' + ((X.stacks_skipped || []).length ? ' Not shown: ' + X.stacks_skipped.join(', ') + ' (no change qualified).' : ''), stackCards(X))}
      ${cameraBars(X) ? panel('s12', 'Camera settings, measured on the detector ' + SIMB, 'Person recall under each camera setting, as a share of recall on the clean test frames (same images, same detector). Only settings below the renders\' own resolution can be measured this way.', cameraBars(X)) : ''}
      ${panel('s12', 'Every option', 'The numbers behind the charts.', specTable(X))}
    </div>`;
}

function specAnswers(X) {   // the sweep in three sentences: what pays, what saves, what does not matter
  const R = (X.rows || []).filter(r => r.vs_base && r.spec !== 'platform'), sure = r => (r.vs_base.ci95 || [0])[0] > 0, clear0 = r => r.vs_base.ci95 && r.vs_base.ci95[0] <= 0 && r.vs_base.ci95[1] >= 0;
  const pays = R.filter(sure).sort((a, b) => b.vs_base.mean / Math.max(1, b.d_cost) - a.vs_base.mean / Math.max(1, a.d_cost)).slice(0, 3);
  const hurts = R.filter(r => (r.vs_base.ci95 || [0, 0])[1] < 0).sort((a, b) => a.vs_base.mean - b.vs_base.mean).slice(0, 2);
  const none = [...new Set(R.filter(clear0).map(r => (X.spec_titles || {})[r.spec] || r.spec))].filter(t => !R.some(r => ((X.spec_titles || {})[r.spec] || r.spec) === t && !clear0(r)));
  const v = (X.stacks || []).find(s => s.stack === 'value');
  return `<div class="spec-ans">
    <div><b>Pays off</b><p>${pays.map(r => `${esc(r.label.replace(/ \(.*\)/, ''))} <span class="up">${ptsOf(r.vs_base.mean)}</span> for ${cuOf(r.d_cost)}`).join('; ') || 'no single change clearly helps'}.</p></div>
    <div><b>Hurts</b><p>${hurts.map(r => `${esc(r.label.replace(/ \(.*\)/, ''))} <span class="dn">${ptsOf(r.vs_base.mean)}</span>`).join('; ') || 'nothing clearly hurts'}.</p></div>
    <div><b>Makes no clear difference</b><p>${none.length ? esc(none.join(', ').toLowerCase()) : 'every spec moved detection'}: save the money, or measure before spending it.</p></div>
    ${v?.base?.vs_now ? `<div><b>Best value together</b><p>${Object.values(v.choice || {}).map(c => esc(c.label)).join(' + ')}: <span class="up">${ptsOf(v.base.vs_now.mean)}</span>, ${Math.round((v.base.cost_units / X.base.cost_units - 1) * 100)}% more cost, ${Math.round((v.base.wh_per_detection / X.base.wh_per_detection - 1) * 100)}% energy per intruder found${v.base.false_alerts_per_h > X.base.false_alerts_per_h * 1.3 ? `, but false alerts rise to ${v.base.false_alerts_per_h} per hour` : ''}.</p></div>` : ''}</div>`;
}

function platformFig(X) {   // other robots: change in intruders found, hours per charge, stuck per 6 h, one row each
  const R = (X.rows || []).filter(r => r.spec === 'platform' && r.vs_base); if (!R.length) return '';
  const B = X.base || {}, rows = [{ label: 'This rover (as calibrated)', d: 0, ci: null, h: B.hours_per_charge, st: B.stuck_per_6h, p: null, base: true }]
    .concat(R.map(r => ({ label: r.label, d: r.vs_base.mean, ci: r.vs_base.ci95, h: r.hours_per_charge, st: r.stuck_per_6h, p: r.platform || {} })));
  const mob = MOB(), w = mob ? MW() : 900, lw = mob ? 0 : 250, rh = mob ? 74 : 50, top = 24, h = top + rh * rows.length + 8;
  const c1 = [lw + 10, lw + (w - lw) * 0.52], c2 = [c1[1] + 24, c1[1] + 24 + (w - c1[1] - 48) * 0.5], c3 = [c2[1] + 24, w - 6];
  const m = Math.max(0.05, ...rows.flatMap(r => [r.d, ...(r.ci || [])]).map(Math.abs)) * 1.1;
  const Xd = v => c1[0] + (c1[1] - c1[0]) * (Math.max(-m, Math.min(m, v)) + m) / (2 * m);
  const hM = Math.max(1, ...rows.map(r => r.h || 0)), sM = Math.max(0.5, ...rows.map(r => r.st || 0));
  const bar = (c, v, M, col, t) => v == null ? '' : `<rect x="${c[0]}" y="-5" width="${Math.max(1.5, (c[1] - c[0]) * v / M)}" height="10" rx="3" fill="${col}"/><text x="${c[0] + (c[1] - c[0]) * v / M + 6}" y="4" style="font-size:11.5px">${t}</text>`;
  let g = `<text x="${Xd(0)}" y="12" text-anchor="middle" style="font-size:11px">intruders found vs this rover</text><text x="${c2[0]}" y="12" style="font-size:11px">hours per charge</text><text x="${c3[0]}" y="12" style="font-size:11px">stuck per 6 h</text>`;
  g += `<line x1="${Xd(0)}" x2="${Xd(0)}" y1="${top}" y2="${h - 8}" stroke="var(--line2)" stroke-width="1.5"/>`;
  rows.forEach((r, i) => {
    const y = top + rh * i + (mob ? 52 : rh / 2), col = r.base ? 'var(--ink)' : r.d >= 0 ? '#9fd8b8' : '#ff8a7a', sure = r.ci && (r.ci[0] > 0 || r.ci[1] < 0);
    const sub = r.p ? [r.p.price_usd ? '$' + r.p.price_usd : '', r.p.battery_wh ? r.p.battery_wh + ' Wh' : '', r.p.mass_kg ? r.p.mass_kg + ' kg' : '', r.p.eye_m ? 'eye ' + r.p.eye_m + ' m' : '', (r.p.kit || []).join(' + ')].filter(Boolean).join(' · ') : 'camera + radar + lidar';
    g += mob ? `<text x="0" y="${y - 32}" style="fill:var(--ink);font-weight:600">${esc(r.label)}</text><text x="0" y="${y - 18}" style="font-size:11px">${esc(sub)}</text>`
             : `<text x="0" y="${y - 2}" style="fill:var(--ink);font-weight:600"><title>${esc(r.p?.notes || '')}</title>${esc(r.label.length > 34 ? r.label.slice(0, 33) + '…' : r.label)}</text><text x="0" y="${y + 13}" style="font-size:11px">${esc(sub.length > 44 ? sub.slice(0, 43) + '…' : sub)}</text>`;
    g += `<line x1="${c1[0]}" x2="${c1[1]}" y1="${y}" y2="${y}" stroke="var(--line)"/>`;
    if (r.ci) g += `<line x1="${Xd(r.ci[0])}" x2="${Xd(r.ci[1])}" y1="${y}" y2="${y}" stroke="${col}" stroke-width="2.5" stroke-opacity=".5"/>`;
    g += `<circle cx="${Xd(r.d)}" cy="${y}" r="${r.base ? 5 : 7}" fill="${sure || r.base ? col : 'var(--p1)'}" stroke="${col}" stroke-width="2" data-tip="${esc(r.label)}: ${r.base ? 'the reference' : ptsOf(r.d) + ' (95% ' + ptsOf(r.ci?.[0]) + ' to ' + ptsOf(r.ci?.[1]) + ')'}"/>`;
    if (!r.base) g += `<text x="${Xd(r.d)}" y="${y - 11}" text-anchor="middle" style="font-size:11px">${ptsOf(r.d)}</text>`;
    g += `<g transform="translate(0 ${y})">${bar(c2, r.h, hM, '#9fd8b8', r.h != null ? r.h + ' h' : '')}${bar(c3, r.st, sM, '#f2b04d', r.st ?? '')}</g>`;
  });
  return `<svg class="ch vz" viewBox="0 0 ${w} ${h}" style="max-width:${w}px" role="img" aria-label="Other robots against this rover: intruders found, hours per charge, stuck per 6 hours">${g}</svg>`;
}
