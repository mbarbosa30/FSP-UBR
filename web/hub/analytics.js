'use strict';
// huggingJorge run analytics: the live run page, eval charts and the comparison view. Loaded before hub.js and uses its
// helpers (api, esc, panel, lineChart, cp, pct, fmtN...) at call time. Every number says SIM or FIELD; this public hub
// only ever receives SIM scores. Charts are hand-drawn SVG with role="img" and a text label.

// ---------- small stats
function wilson(k, n, z = 1.959964) { if (!n) return [0, 1]; const p = k / n, d = 1 + z * z / n, c = (p + z * z / (2 * n)) / d, h = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d; return [Math.max(0, c - h), Math.min(1, c + h)]; }
function newcombe(k1, n1, k2, n2) {   // 95 % interval for the difference of two rates (new minus reference), Newcombe's hybrid score method
  const p1 = k1 / n1, p2 = k2 / n2, [l1, u1] = wilson(k1, n1), [l2, u2] = wilson(k2, n2), d = p1 - p2;
  return [d - Math.sqrt((p1 - l1) ** 2 + (u2 - p2) ** 2), d + Math.sqrt((u1 - p1) ** 2 + (p2 - l2) ** 2)];
}
const pts = v => (v >= 0 ? '+' : '') + (v * 100).toFixed(1);
const sig = ci => ci[0] > 0 ? 'better' : ci[1] < 0 ? 'worse' : 'no clear change';
const sigCol = ci => ci[0] > 0 ? 'var(--ok)' : ci[1] < 0 ? 'var(--bad)' : 'var(--mut)';
const SIMB = '<span class="lab sim" title="Simulated: held-out rendered frames, not field data">SIM</span>';
// signed / unsigned (gym/provenance.py + gym/sign.py): an ed25519 signature over a manifest of artefact hashes.
// The browser re-checks it when the manifest and key came with it. A good signature says who holds the key, not that the
// numbers are right; compare the key id with the one the gym machine prints (python gym/sign.py pubkey).
const b64bytes = x => Uint8Array.from(atob(x), c => c.charCodeAt(0));
const hexOf = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
async function verifyAtt(a) {   // -> verified | signed | bad | hashed | unsigned
  if (!a || typeof a !== 'object') return 'unsigned';
  if (!a.signed || !a.sig || !a.pubkey) return a.manifest_sha256 ? 'hashed' : 'unsigned';
  if (!a.manifest_b64 || !globalThis.crypto?.subtle) return 'signed';
  try {
    const m = b64bytes(a.manifest_b64);
    if (hexOf(await crypto.subtle.digest('SHA-256', m)) !== a.manifest_sha256) return 'bad';
    const k = await crypto.subtle.importKey('raw', b64bytes(a.pubkey), { name: 'Ed25519' }, false, ['verify']);
    return (await crypto.subtle.verify({ name: 'Ed25519' }, k, b64bytes(a.sig), m)) ? 'verified' : 'bad';
  } catch { return 'signed'; }   // this browser has no Ed25519: shown as signed, not verified
}
function sigTag(a, st, what = 'artefacts') {
  st = st || (a?.signed ? 'signed' : a?.manifest_sha256 ? 'hashed' : 'unsigned');
  const kid = a?.key_id ? ` · key ${a.key_id}` : '';
  const T = { verified: ['ok', 'signed', `Ed25519 signature over the ${what} manifest, checked in this browser${kid}`], signed: ['ok', 'signed', `Ed25519 signature present${kid}; not re-checked in this browser`],
    bad: ['bad', 'bad signature', `The signature or manifest hash does not check out${kid}. Do not trust these ${what}.`], hashed: ['no', 'unsigned', `The ${what} are hashed and chained on the gym machine, but not signed (no key there yet)`],
    unsigned: ['no', 'unsigned', `No signature: posted before signing existed, or by an older gym script`] }[st];
  return `<span class="lab sig ${T[0]}" title="${esc(T[2])}">${T[1]}</span>`;
}
async function signBadge(a, what) { return a ? sigTag(a, await verifyAtt(a), what) : sigTag(null, 'unsigned', what); }
const labTag = e => String(e?.label || 'SIM').toUpperCase() === 'FIELD' ? '<span class="lab field" title="Measured on field data">FIELD</span>' : SIMB;
const alt = (svg, label) => svg.replace(/<svg class="ch"/, `<svg class="ch" role="img" aria-label="${esc(label)}"`);
const hhmm = v => { const d = new Date(v); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };
const short = id => String(id || '').split('/').pop();
const sum = a => a.reduce((x, y) => x + y, 0);

// ---------- charts
function forest(rows, { w = 640, lo = 0, hi = 1, fmt = v => pct(v, 0), names = ['this run', 'reference'], lw: lw0 } = {}) {   // rows: [{label, a:[p,lo,hi,n], b:[p,lo,hi,n]?, note}]
  if (MOB()) w = Math.min(w, 420); if (!rows.length) return '<div class="empty">No data</div>';
  const lw = lw0 || (MOB() ? 110 : 150), rw = MOB() ? 0 : 150, rowh = 30, X = scale(lo, hi, lw, w - rw - 10); let g = '';
  for (const v of ticks(lo, hi, 4)) g += `<line class="gd" x1="${X(v)}" x2="${X(v)}" y1="0" y2="${rows.length * rowh}"/><text x="${X(v)}" y="${rows.length * rowh + 14}" text-anchor="middle">${esc(fmt(v))}</text>`;
  rows.forEach((r, i) => { const y = i * rowh + rowh / 2;
    g += `<text x="${lw - 10}" y="${y + 4}" text-anchor="end" style="fill:var(--ink)">${esc(r.label)}</text>`;
    const one = (v, col, dy, who) => { if (!v || v[0] == null) return ''; const [p, l, h, n] = v; return `<line x1="${X(l ?? p)}" x2="${X(h ?? p)}" y1="${y + dy}" y2="${y + dy}" stroke="${col}" stroke-width="5" stroke-linecap="round" opacity=".38"/><circle cx="${X(p)}" cy="${y + dy}" r="4.5" fill="${col}" data-tip="${esc(r.label)} · ${esc(who)}: ${esc(fmt(p))}${l != null ? ` · 95% CI ${esc(fmt(l))} to ${esc(fmt(h))}` : ''}${n ? ` · n=${n}` : ''}"/>`; };
    g += one(r.b, C[1], 5, names[1]) + one(r.a, C[2], r.b ? -5 : 0, names[0]);
    if (r.note && rw) g += `<text x="${w - rw + 4}" y="${y + 4}" style="fill:${r.noteCol || 'var(--mut)'}">${esc(r.note)}</text>`; });
  return `<svg class="ch" viewBox="0 0 ${w} ${rows.length * rowh + 20}">${g}</svg>` + (rows.some(r => r.b) ? legend([[names[0], C[2]], [names[1], C[1]]]) : '');
}
function pairBars(rows, { w = 640, fmt = v => v.toFixed(2), names = ['this run', 'reference'] } = {}) {   // rows: [{label, a, b}]
  if (MOB()) w = Math.min(w, 420); if (!rows.length) return '<div class="empty">No data</div>';
  const lw = 110, bh = 10, rowh = 30, max = Math.max(1e-9, ...rows.flatMap(r => [r.a ?? 0, r.b ?? 0])), X = scale(0, max, lw, w - 90); let g = '';
  rows.forEach((r, i) => { const y = i * rowh + 4; g += `<text x="${lw - 8}" y="${y + 14}" text-anchor="end" style="fill:var(--ink)">${esc(r.label)}</text>`;
    if (r.a != null) g += `<rect x="${lw}" y="${y}" width="${Math.max(1, X(r.a) - lw)}" height="${bh}" rx="2" fill="${C[2]}" data-tip="${esc(r.label)} · ${esc(names[0])}: ${esc(fmt(r.a))}"/>`;
    if (r.b != null) g += `<rect x="${lw}" y="${y + bh + 2}" width="${Math.max(1, X(r.b) - lw)}" height="${bh}" rx="2" fill="${C[1]}" opacity=".85" data-tip="${esc(r.label)} · ${esc(names[1])}: ${esc(fmt(r.b))}"/>`;
    const d = r.a != null && r.b != null ? r.a - r.b : null;
    g += `<text x="${Math.max(X(r.a ?? 0), X(r.b ?? 0)) + 6}" y="${y + 14}" style="fill:${d == null ? 'var(--ink)' : d > 0.005 ? 'var(--ok)' : d < -0.005 ? 'var(--bad)' : 'var(--mut)'}">${esc(r.a != null ? fmt(r.a) : '–')}${d != null ? ` (${d >= 0 ? '+' : ''}${d.toFixed(2)})` : ''}</text>`; });
  return `<svg class="ch" viewBox="0 0 ${w} ${rows.length * rowh + 4}">${g}</svg>` + (rows.some(r => r.b != null) ? legend([[names[0], C[2]], [names[1], C[1]]]) : '');
}
function grid2(rows, cols, val, { fmt = v => v.toFixed(2), tip = () => '', w = 640, diverge = false } = {}) {   // heatmap that allows empty cells
  if (MOB()) w = Math.min(w, 420);
  const lw = Math.min(170, 18 + 8.4 * Math.max(4, ...rows.map(r => String(r).length))), hh = 36, cw = Math.min(96, (w - lw) / Math.max(1, cols.length)), ch = 30; let g = '';
  const vals = rows.flatMap(r => cols.map(c => val(r, c))).filter(v => v != null); const mx = Math.max(1e-9, ...vals.map(Math.abs)), mn = Math.min(...vals, 0);
  cols.forEach((c, j) => { const x = lw + j * cw + cw / 2, fit = Math.max(3, Math.floor(cw / 8.4)), t = String(c); let l1 = t, l2 = '';
    if (t.length > fit) { const cut = Math.max(t.lastIndexOf(' ', fit), t.lastIndexOf('-', fit)); l1 = cut > 0 ? t.slice(0, cut + (t[cut] === '-' ? 1 : 0)) : t.slice(0, fit); l2 = t.slice(l1.length).trim(); if (l2.length > fit) l2 = l2.slice(0, fit - 1) + '…'; }
    g += `<text x="${x}" y="${l2 ? 13 : 27}" text-anchor="middle">${esc(l1)}</text>${l2 ? `<text x="${x}" y="29" text-anchor="middle">${esc(l2)}</text>` : ''}`; });
  rows.forEach((r, i) => { const y = hh + i * ch; g += `<text x="${lw - 8}" y="${y + ch / 2 + 4}" text-anchor="end">${esc(r)}</text>`;
    cols.forEach((c, j) => { const v = val(r, c), x = lw + j * cw;
      if (v == null) { g += `<rect x="${x + 1}" y="${y + 1}" width="${cw - 2}" height="${ch - 2}" rx="4" fill="var(--p2)"/><text x="${x + cw / 2}" y="${y + ch / 2 + 4}" text-anchor="middle">–</text>`; return; }
      const a = diverge ? 0.15 + 0.85 * Math.abs(v) / mx : 0.12 + 0.88 * (v - mn) / Math.max(1e-9, (mx - mn)), col = diverge ? (v >= 0 ? '#4fd07f' : '#ff5a4a') : '#ffb000';
      g += `<rect x="${x + 1}" y="${y + 1}" width="${cw - 2}" height="${ch - 2}" rx="4" fill="${col}" opacity="${a.toFixed(2)}" data-tip="${esc(r)} · ${esc(c)}: ${esc(fmt(v))}${esc(tip(r, c))}"/><text x="${x + cw / 2}" y="${y + ch / 2 + 4}" text-anchor="middle" style="fill:${a > 0.55 ? '#140e00' : 'var(--ink)'}">${esc(fmt(v))}</text>`; }); });
  return `<svg class="ch" viewBox="0 0 ${lw + cols.length * cw} ${hh + rows.length * ch}">${g}</svg>`;
}
function reliability(bins, w = 600) {   // calibration: predicted confidence against the share that was right, dot area = predictions
  if (!bins?.length) return '<div class="empty">No calibration bins in this eval</div>';
  const h = w * 0.5, P = { l: 40, r: 10, t: 10, b: 30 }, X = scale(0, 1, P.l, w - P.r), Y = scale(0, 1, h - P.b, P.t), mx = Math.max(...bins.map(b => b[3])); let g = '';
  for (const v of [0, .25, .5, .75, 1]) g += `<line class="gd" x1="${P.l}" x2="${w - P.r}" y1="${Y(v)}" y2="${Y(v)}"/><text x="${P.l - 6}" y="${Y(v) + 4}" text-anchor="end">${v * 100}%</text><text x="${X(v)}" y="${h - 12}" text-anchor="middle">${v * 100}%</text>`;
  g += `<line x1="${X(0)}" y1="${Y(0)}" x2="${X(1)}" y2="${Y(1)}" stroke="var(--line2)" stroke-dasharray="4 4"/>`;
  g += `<path d="${bins.map((b, i) => (i ? 'L' : 'M') + X(b[1]).toFixed(1) + ' ' + Y(b[2]).toFixed(1)).join('')}" fill="none" stroke="${C[0]}" stroke-width="1.5"/>`;
  for (const b of bins) g += `<circle cx="${X(b[1])}" cy="${Y(b[2])}" r="${(3 + 9 * Math.sqrt(b[3] / mx)).toFixed(1)}" fill="${C[0]}" fill-opacity=".3" stroke="${C[0]}" data-tip="said ${pct(b[1], 0)} sure · right ${pct(b[2], 0)} of the time · ${fmtN(b[3])} predictions"/>`;
  g += `<text x="${w - P.r}" y="${h - 1}" text-anchor="end" style="fill:var(--mut)">confidence</text>`;
  return alt(`<svg class="ch" viewBox="0 0 ${w} ${h}">${g}</svg>`, 'Calibration diagram: predicted confidence against observed accuracy');
}
function capBar(run, epMin) {   // elapsed against the time cap, and where the epochs land
  const c = run.config || {}, cap = +c.max_minutes || 0, t0 = Date.parse(run.started), t1 = run.ended ? Date.parse(run.ended) : Date.now(), el = (t1 - t0) / 60e3;
  if (!cap && run.status !== 'running') return '';
  const total = cap || (epMin && c.epochs ? epMin * c.epochs : 0); if (!total) return '';
  const fits = epMin ? Math.min(c.epochs || 1e9, Math.floor(cap ? cap / epMin : c.epochs)) : null;
  const w = 100 * Math.min(1, el / total), plan = epMin && c.epochs ? Math.min(total, epMin * c.epochs) : total;
  const eta = new Date(t0 + plan * 60e3);
  return `<div class="capbar" role="img" aria-label="${esc(`${el.toFixed(0)} of ${total.toFixed(0)} minutes used`)}"><b style="width:${w.toFixed(1)}%"></b>${plan < total ? `<i style="left:${(100 * plan / total).toFixed(1)}%" title="planned epochs end here"></i>` : ''}</div>
    <div class="mono mut" style="font-size:13px;margin-top:6px">${el.toFixed(0)} of ${cap ? cap + ' min cap' : total.toFixed(0) + ' min planned'}${epMin ? ` · ${epMin.toFixed(1)} min per epoch · ${fits} of ${c.epochs || '?'} epochs fit` : ''}${run.status === 'running' ? ` · training ends about ${hhmm(eta)} (your clock), then scoring` : ''}</div>`;
}

// ---------- eval helpers (an eval is the eval.json eval_detector.py writes)
function classRecall(e) {   // {class: [k, n]} from rows, else from by_class (compact)
  const o = {}; if (e.rows) for (const r of e.rows) { const x = (o[r.class] ||= [0, 0]); x[0] += r.passes; x[1] += r.trials; }
  else for (const [c, v] of Object.entries(e.by_class || {})) o[c] = [v.passes, v.trials];
  return o;
}
function condRecall(e) { const o = {}; if (e.rows) for (const r of e.rows) { const x = (o[r.condition] ||= [0, 0]); x[0] += r.passes; x[1] += r.trials; } else for (const [c, v] of Object.entries(e.by_condition || {})) o[c] = [v.passes, v.trials]; return o; }
const overall = e => { const v = Object.values(classRecall(e)); return [sum(v.map(x => x[0])), sum(v.map(x => x[1]))]; };
const ciRow = (k, n) => n ? [k / n, ...cp(k, n), n] : null;
const camRow = x => x?.recall_all?.trials ? [x.recall_all.recall, x.recall_all.ci95?.[0], x.recall_all.ci95?.[1], x.recall_all.trials] : null;

function evalPanels(ev, ref, refName) {   // everything a scored test says, against the parent on the same images when there is one
  const same = ref && ref.test_set_sha256 && ref.test_set_sha256 === ev.test_set_sha256; const R = same ? ref : null; const nm = ['this model', refName || 'parent'];
  const I = ev.indicators || {}, [k, n] = overall(ev), [rk, rn] = R ? overall(R) : [0, 0];
  const dOver = R && rn ? newcombe(k, n, rk, rn) : null;
  const tiles = [
    ['test mAP50', (+ev.map50).toFixed(3), R ? `${pts(ev.map50 - R.map50)} pts vs ${esc(nm[1])}` : `${fmtN(ev.images)} test images`, R ? (ev.map50 >= R.map50 ? 'var(--ok)' : 'var(--bad)') : null],
    ['recall at conf ' + (ev.conf ?? ''), n ? pct(k / n) : '–', dOver ? `${pts(dOver[0] + (dOver[1] - dOver[0]) / 2)} pts, 95% CI ${pts(dOver[0])} to ${pts(dOver[1])}: ${sig(dOver)}` : `${k} of ${n} objects`, dOver ? sigCol(dOver) : null],
    ['calibration gap', I.calibration_error != null ? (I.calibration_error * 100).toFixed(1) + ' pts' : '–', R?.indicators?.calibration_error != null ? `${esc(nm[1])}: ${(R.indicators.calibration_error * 100).toFixed(1)} pts` : 'lower is more honest'],
    ['robustness', I.robustness != null ? pct(I.robustness, 0) : '–', I.worst_condition ? `worst ${esc(I.worst_condition)}${R?.indicators?.robustness != null ? ` · ${esc(nm[1])} ${pct(R.indicators.robustness, 0)}` : ''}` : ''],
    ['time per image', ev.ms_per_image != null ? ev.ms_per_image + ' ms' : '–', `at ${ev.resolution || '?'} px, HOST (the training machine, not a Jetson)${ev.inference?.mode && ev.inference.mode !== 'eager' ? ', ' + esc(ev.inference.mode) : ''}`],
    ['energy per image', I.joules_per_image != null ? I.joules_per_image + ' J' : '–', I.avg_power_w != null ? `${I.avg_power_w} W while scoring` : ''],
  ].map(([a, b, c, col]) => `<div class="ind"><b style="color:${col || 'var(--ink)'}">${b}</b><span class="n">${a}</span><span class="h">${c}</span></div>`).join('');
  const classes = [...new Set([...Object.keys(ev.ap50 || {}), ...Object.keys(R?.ap50 || {})])];
  const cr = classRecall(ev), rcr = R ? classRecall(R) : {};
  const recRows = classes.filter(c => cr[c]?.[1]).map(c => { const [a, b] = cr[c], rr = rcr[c]; const d = rr?.[1] ? newcombe(a, b, rr[0], rr[1]) : null;
    return { label: c.replace('_', ' '), a: ciRow(a, b), b: rr?.[1] ? ciRow(rr[0], rr[1]) : null, note: d ? `${pts((a / b) - rr[0] / rr[1])} [${pts(d[0])}, ${pts(d[1])}]` : `${a}/${b}`, noteCol: d ? sigCol(d) : null }; });
  const cam = kind => { const A = ev.by_camera?.[kind] || {}, B = R?.by_camera?.[kind] || {}; const keys = [...new Set([...Object.keys(A), ...Object.keys(B)])].sort((x, y) => (parseInt(x) || 0) - (parseInt(y) || 0) || x.localeCompare(y));
    return keys.map(key => { const a = A[key], b = B[key]; const d = a?.recall_all?.trials && b?.recall_all?.trials ? newcombe(a.recall_all.passes, a.recall_all.trials, b.recall_all.passes, b.recall_all.trials) : null;
      return { key, label: key, a: camRow(a), b: camRow(b), map50: [a?.map50, b?.map50], images: a?.images, note: d ? `${pts(a.recall_all.recall - b.recall_all.recall)} [${pts(d[0])}, ${pts(d[1])}]` : a ? `n=${a.recall_all?.trials}` : '', noteCol: d ? sigCol(d) : null }; }); };
  const prof = cam('profile'), hb = cam('hbin');
  const ph = ev.by_camera?.profile_hbin || {}; const phR = [...new Set(Object.keys(ph).map(x => x.split('|')[0]))].sort(), phC = [...new Set(Object.keys(ph).map(x => x.split('|')[1]))].sort((x, y) => (parseInt(x) || 0) - (parseInt(y) || 0));
  const cond = condRecall(ev), rcond = R ? condRecall(R) : {}; const condKeys = Object.keys(cond).filter(c => cond[c][1] >= 10).sort((x, y) => cond[x][0] / cond[x][1] - cond[y][0] / cond[y][1]);
  const rc = Object.entries(ev.range_check || {}).map(([lab, v]) => { const r = R?.range_check?.[lab]; return { label: lab, a: v.trials ? ciRow(v.passes, v.trials) : null, b: r?.trials ? ciRow(r.passes, r.trials) : null, note: `${v.passes}/${v.trials}` }; });
  const r50 = Object.entries(I.range50 || {});
  const scope = `${fmtN(ev.images)} held-out ${esc(ev.split || 'test')} images · test set <span class="mono">${esc(String(ev.test_set_sha256 || '').slice(0, 10))}</span>${same ? ` · ${esc(nm[1])} scored on the same images` : ref ? ' · the parent was scored on a different test set, so no deltas' : ''}`;
  return `<div class="panel s12"><div class="hd"><h2>Test score ${labTag(ev)}</h2><span class="mono">${scope}</span></div><div class="inds">${tiles}</div></div>
  ${panel('s6', 'Score per class (AP50) ' + SIMB, `Average precision at IoU 0.5 per class${R ? `, against ${esc(nm[1])} on the same images; the number in brackets is the change` : ''}.`, alt(pairBars(classes.map(c => ({ label: c.replace('_', ' '), a: ev.ap50?.[c], b: R?.ap50?.[c] })), { names: nm }), 'AP50 per class'))}
  ${panel('s6', 'Found per class, with 95% intervals ' + SIMB, `Share of objects found at confidence ${ev.conf ?? ''}. Bars are exact Clopper-Pearson intervals.${R ? ' Right column: change in points with a Newcombe 95% interval; green or red only when the interval excludes zero.' : ''}`, alt(forest(recRows, { names: nm }), 'Recall per class with confidence intervals'))}
  ${prof.length ? panel('s6', 'By camera profile ' + SIMB, 'Recall with its 95% interval per robot camera profile. mAP50 per profile in the tooltip table below.', alt(forest(prof, { names: nm }), 'Recall per camera profile') + camTable(prof, nm)) : ''}
  ${hb.length ? panel('s6', 'By lens height ' + SIMB, 'Same, per lens-height bin from 10 to 61 cm. Few objects in a bin means a wide interval: it proves little either way.', alt(forest(hb, { names: nm }), 'Recall per lens height bin') + camTable(hb, nm)) : ''}
  ${phR.length ? panel('s6', 'Profile x lens height ' + SIMB, 'mAP50 in each cell where both exist; hover for images and recall. Empty cells: that camera never sits at that height.', alt(grid2(phR, phC, (r, c) => ph[r + '|' + c]?.map50 ?? null, { tip: (r, c) => { const x = ph[r + '|' + c]; return x ? ` · ${x.images} images · recall ${pct(x.recall_all?.recall)} (n=${x.recall_all?.trials})` : ''; } }), 'mAP50 by camera profile and lens height')) : (prof.length ? panel('s6', 'Profile x lens height ' + SIMB, 'Appears for runs scored with the current scoring script, which keeps the joint cells.', '<div class="empty">Not in this eval</div>') : '')}
  ${condKeys.length ? panel('s6', 'Robustness by condition ' + SIMB, `Recall per time of day and weather, worst first. Robustness = worst / best = ${I.robustness != null ? pct(I.robustness, 0) : '–'}.`, alt(forest(condKeys.map(c => ({ label: c.replace('-', ' · '), a: ciRow(...cond[c]), b: rcond[c]?.[1] ? ciRow(...rcond[c]) : null, note: `${cond[c][0]}/${cond[c][1]}`, noteCol: c === I.worst_condition ? 'var(--bad)' : null })), { names: nm }), 'Recall by condition')) : ''}
  ${panel('s6', 'Calibration ' + SIMB, 'Each dot: predictions grouped by stated confidence. On the dashed line, 80% sure means right 80% of the time. Below it: overconfident.', reliability(I.calibration_bins))}
  ${rc.length || r50.length ? panel('s6', 'Range ' + SIMB, 'Found inside the robot\'s claimed ranges (claims assumed until measured), and the distance where recall first drops below one in two.', (rc.length ? alt(forest(rc, { names: nm, lw: MOB() ? 150 : 220 }), 'Recall within claimed ranges') : '') + (r50.length ? `<div class="tw"><table><tr><th>class · light</th><th>range50</th>${R ? `<th>${esc(nm[1])}</th>` : ''}</tr>${r50.map(([k, v]) => `<tr><td>${esc(k.replace('_', ' '))}</td><td class="mono">${esc(v)}</td>${R ? `<td class="mono mut">${esc(R.indicators?.range50?.[k] || '–')}</td>` : ''}</tr>`).join('')}</table></div>` : '')) : ''}`;
}
function camTable(rows, nm) {
  return `<div class="tw" style="margin-top:8px"><table><tr><th>slice</th><th>images</th><th>mAP50</th>${rows.some(r => r.map50[1] != null) ? `<th>${esc(nm[1])}</th><th>change</th>` : ''}</tr>${rows.map(r => `<tr><td>${esc(r.label)}</td><td class="mono">${r.images ?? '–'}</td><td class="mono">${r.map50[0] != null ? (+r.map50[0]).toFixed(3) : '–'}</td>${rows.some(x => x.map50[1] != null) ? `<td class="mono mut">${r.map50[1] != null ? (+r.map50[1]).toFixed(3) : '–'}</td><td class="mono" style="color:${r.map50[0] != null && r.map50[1] != null ? (r.map50[0] >= r.map50[1] ? 'var(--ok)' : 'var(--bad)') : 'var(--mut)'}">${r.map50[0] != null && r.map50[1] != null ? pts(r.map50[0] - r.map50[1]) + ' pts' : '–'}</td>` : ''}</tr>`).join('')}</table></div>`;
}

// ---------- architecture and data card
async function archPanel(r, model, dataset, chain) {
  const c = r.config || {}, a = model?.card?.architecture || {}, sp = dataset?.card?.splits;
  const kv = [['family', `${a.family || c.family || 'RF-DETR'} ${a.size || c.size || ''}`], ['parameters', (a.params_m || c.params_m) ? (a.params_m || c.params_m) + ' M' : '–'], ['backbone', a.backbone || 'DINOv2 vision transformer'], ['decoder', a.decoder || 'DETR queries, no NMS'],
    ['input', (c.resolution || a.input_px) ? `${c.resolution || a.input_px} x ${c.resolution || a.input_px} px` : 'model default'], ['classes', (a.classes || dataset?.card?.classes || []).join(', ') || '–'],
    ['starts from', c.init && c.init !== 'coco' ? `${esc(c.init)}${r.parent_id ? ` of <a href="#/run/${esc(r.parent_id)}" style="color:var(--amb)">${esc(chain[1]?.name || r.parent_id)}</a>` : ''}` : 'COCO pre-trained weights'],
    ['batch', `${c.batch ?? '–'} x ${c.grad_accum ?? 1} accumulation · lr ${c.lr ?? '–'}`], ['budget', `${c.epochs ?? '?'} epochs${c.max_minutes ? ` or ${c.max_minutes} min, whichever first` : ''}`],
    ['dataset', r.dataset_id ? `<a href="#/item/dataset/${encodeURIComponent(r.dataset_id)}" style="color:var(--amb)">${esc(r.dataset_id)}</a>` : '–']];
  const lin = chain.length > 1 ? `<div class="lineage-row">${chain.map((x, i) => `${i ? '<span class="dim">&larr;</span>' : ''}<a href="#/run/${esc(x.id)}" class="chip${i === 0 ? ' on' : ''}">${esc(x.name)}${x.summary?.best_map50 != null ? ` · val ${(+x.summary.best_map50).toFixed(2)}` : ''}</a>`).join(' ')}</div>` : '';
  let data = '<div class="empty">Split counts appear once the run is posted with the current scripts (post_run.py adds them to the dataset card).</div>';
  if (sp) { const splits = Object.keys(sp.images || {}); const tbl = (title, o) => { const keys = [...new Set(splits.flatMap(s => Object.keys(o?.[s] || {})))].sort((x, y) => (parseInt(x) || 0) - (parseInt(y) || 0) || x.localeCompare(y));
      return `<div class="tw"><table><tr><th>${title}</th>${splits.map(s => `<th>${esc(s)}</th>`).join('')}</tr>${keys.map(k => `<tr><td>${esc(k)}</td>${splits.map(s => `<td class="mono">${(o[s]?.[k] ?? 0).toLocaleString('en')}</td>`).join('')}</tr>`).join('')}<tr><td class="mut">all images</td>${splits.map(s => `<td class="mono mut">${(sp.images[s] ?? 0).toLocaleString('en')}</td>`).join('')}</tr></table></div>`; };
    data = `${tbl('camera profile', sp.by_profile)}<div style="height:10px"></div>${tbl('lens height', sp.by_height_bin)}<div class="note">${esc(sp.label || 'SIM: rendered frames, exact labels')}. Split rule: ${esc(sp.split_rule || '–')}. Manifest fingerprints: ${Object.entries(sp.manifest_sha256 || {}).map(([s, h]) => `${esc(s)} <span class="mono">${esc(String(h).slice(0, 10))}</span>`).join(' · ')}.</div>`; }
  return panel('s6', 'Model architecture and lineage', 'What was trained, from what, at which input size and budget. Lineage follows each run back to the checkpoint it started from.', `<dl class="kv">${kv.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v}</dd>`).join('')}</dl>${lin}`) +
    panel('s6', 'Data it learned from ' + SIMB, `Images per split by camera profile and lens height${dataset ? `, from the <a href="#/item/dataset/${encodeURIComponent(dataset.id)}" style="color:var(--amb)">dataset card</a>` : ''}. Boxes per class: ${sp?.boxes ? Object.entries(sp.boxes).map(([k, v]) => `${esc(k.replace('_', ' '))} ${fmtN(v)}`).join(', ') : '–'}.`, data);
}

// ---------- the run page
async function vRun(id) {
  const d = await api('/runs/' + id); setMode(d); const r = d.run, s = r.series || {}, c = r.config || {};
  const t0 = Date.parse(r.started), t1 = r.ended ? Date.parse(r.ended) : Date.now();
  let samp = []; try { samp = (await api(`/runs/${id}/telemetry`)).samples; } catch { const tel = await api('/telemetry'); samp = tel.samples.filter(x => x.node === r.node && Date.parse(x.t) >= t0 - 60e3 && Date.parse(x.t) <= t1 + 60e3); }
  let [model, dataset, evs] = await Promise.all([r.model_id ? api('/items/model/' + r.model_id).then(x => x.item).catch(() => null) : null, r.dataset_id ? api('/items/dataset/' + r.dataset_id).then(x => x.item).catch(() => null) : null, api(`/evals?run=${encodeURIComponent(id)}&full=1`).then(x => x.evals).catch(() => [])]);
  const chain = [r]; for (let p = r.parent_id, i = 0; p && i < 5; i++) { const x = await api('/runs/' + p).then(y => y.run).catch(() => null); if (!x) break; chain.push(x); p = x.parent_id; }
  const sup = evs.filter(x => x.eval.superseded_by && x.eval.role !== 'baseline'); evs = evs.filter(x => !x.eval.superseded_by);   // a replaced score is kept, listed below, and never used for the headline
  const fin = (evs.filter(x => x.eval.role === 'final').at(-1) || evs.filter(x => x.eval.role !== 'baseline').at(-1))?.eval || (model?.card?.eval?.run_id === id ? model.card.eval : null);
  let ref = null, refName = chain[1]?.name || 'parent';
  if (fin?.test_set_sha256) { const same = await api(`/evals?sha=${fin.test_set_sha256.slice(0, 12)}&full=1`).then(x => x.evals.filter(y => !y.eval.superseded_by)).catch(() => []);
    const pick = same.find(x => x.run_id === r.parent_id) || same.find(x => x.eval.role === 'baseline' && x.eval.for_run === id) || same.find(x => x.eval.role === 'baseline' && x.run_id === id);
    if (pick) { ref = pick.eval; refName = pick.run_id === id ? 'parent (baseline)' : pick.run.name; } }
  // curves and derived numbers
  const v50 = s['val/map50'] || s['val/ema_mAP_50'] || [], vmap = s['val/map'] || s['val/ema_mAP_50_95'] || [], v75 = s['val/ema_mAP_75'] || s['val/mAP_75'] || [], loss = s['train/loss'] || [];
  const best = v50.length ? v50.reduce((a, b) => b[1] > a[1] ? b : a) : null, last = v50.at(-1);
  const st = r.step_t || {}, steps = Object.keys(st).map(Number).sort((a, b) => a - b);
  let perEp = steps.length > 1 ? steps.slice(1).map((k, i) => [k, (st[k] - st[steps[i]]) / 60]) : [];
  const avgSeries = s['time/epoch_min'] || [], fromAvg = avgSeries.map(([k, v], i) => [k, i ? v * (k + 1) - avgSeries[i - 1][1] * (avgSeries[i - 1][0] + 1) : v]);
  const med = a => { const x = a.map(p => p[1]).sort((p, q) => p - q); return x.length ? x[x.length >> 1] : 0; };
  const sane = a => a.filter(p => p[1] > 0 && p[1] < 10 * (med(a) || 1e9));
  perEp = sane(perEp); if (perEp.length < Math.min(2, fromAvg.length) || (fromAvg.length > perEp.length + 1)) perEp = sane(fromAvg);
  const epMin = perEp.length ? sum(perEp.slice(-3).map(p => p[1])) / perEp.slice(-3).length : avgSeries.at(-1)?.[1];
  const kwh = (() => { const xs = samp.filter(x => x.power_w != null); let e = 0; for (let i = 1; i < xs.length; i++) { const dt = Math.min(300, (Date.parse(xs[i].t) - Date.parse(xs[i - 1].t)) / 1000); e += xs[i].power_w * dt; } return xs.length > 1 ? e / 3.6e6 : null; })();
  const gpuAvg = samp.filter(x => x.gpu_util != null).length ? sum(samp.filter(x => x.gpu_util != null).map(x => x.gpu_util)) / samp.filter(x => x.gpu_util != null).length : null;
  const hours = (t1 - t0) / 3600e3, trainImgs = c.images?.train || dataset?.card?.splits?.images?.train || fin?.indicators?.train_images || model?.card?.eval?.indicators?.train_images || null;
  const ips = trainImgs && epMin ? trainImgs / (epMin * 60) : null;
  const plateau = best && last ? best[1] - last[1] : null;
  const gain3 = v50.length > 3 ? v50.at(-1)[1] - v50.at(-4)[1] : null;
  // telemetry charts with epoch ticks
  const ts = samp.map(x => Date.parse(x.t)), tlo = Math.min(...ts), thi = Math.max(...ts);
  const epochBands = steps.filter(k => st[k] * 1000 > tlo && st[k] * 1000 < thi).map(k => ({ x0: st[k] * 1000 - Math.max(4e3, (thi - tlo) / 400), x1: st[k] * 1000 + Math.max(4e3, (thi - tlo) / 400), color: '#ece8e0', label: `epoch ${k} logged` }));
  const tchart = (key, name, fmt, col, yhi) => alt(lineChart({ series: [{ name, color: col, pts: samp.filter(x => x[key] != null).map(x => [Date.parse(x.t), x[key]]) }], w: 420, h: 170, ylo: 0, yhi, xfmt: hhmm, yfmt: fmt, area: true, bands: epochBands }), `${name} during the run`);
  const TEL = [['gpu_util', 'GPU busy', v => v.toFixed(0) + '%', C[1], 100], ['power_w', 'Power', v => v.toFixed(0) + ' W', C[4]], ['mem_gb', 'Memory in use', v => v.toFixed(0) + ' GB', C[3]], ['temp_c', 'GPU temperature', v => v.toFixed(0) + '°C', C[5]], ['disk_used_pct', 'Disk used', v => v.toFixed(0) + '%', C[6], 100]];
  const tagged = samp.filter(x => x.run_id === id).length;
  const kpi = (v, l, t = '') => `<div class="kpi" title="${esc(t)}"><b>${v}</b><span>${l}</span></div>`;
  const evTop = fin ? `${(+fin.map50).toFixed(3)}${ref && ref.test_set_sha256 === fin.test_set_sha256 ? `<i style="color:${fin.map50 >= ref.map50 ? 'var(--ok)' : 'var(--bad)'}">${pts(fin.map50 - ref.map50)}</i>` : ''}` : '–';
  const lossParts = Object.keys(s).filter(k => k.startsWith('train/loss_') && !k.endsWith('_aux')), partName = { 'train/loss_ce': 'class (what it is)', 'train/loss_bbox': 'box position', 'train/loss_giou': 'box overlap' };
  const sigRun = await signBadge(r.summary?.attestation, 'training artefacts'), sigEval = fin ? await signBadge(fin.attestation, 'test score') : '';
  return `<a class="back" href="#/gym">&larr; Runs</a><div class="eb">${esc(r.kind)} run · ${esc(r.id)}</div><h1>${esc(r.name)} ${labTag(r.summary?.label ? r.summary : r.config)} ${sigRun}${sigEval ? ` <span class="dim" style="font-size:13px;vertical-align:4px">test</span>${sigEval}` : ''}</h1>
  <p class="sub">${statusEl(r.status)} · on <span class="mono">${esc(r.node || '–')}</span> · started ${ago(r.started)} · ${r.ended ? 'took' : 'running for'} ${dur(r.started, r.ended)}${r.parent_id ? ` · fine-tunes <a href="#/run/${esc(r.parent_id)}" style="color:var(--amb)">${esc(chain[1]?.name || r.parent_id)}</a>` : ''}${r.model_id ? ` · model <a href="#/item/model/${encodeURIComponent(r.model_id)}" style="color:var(--amb)">${esc(short(r.model_id))}</a>` : ''} · <a href="#/compare${fin?.test_set_sha256 ? '/' + fin.test_set_sha256.slice(0, 12) : ''}" style="color:var(--amb)">compare models &rarr;</a>${c.backfilled ? ' · <span class="dim">posted after training (no live machine tags)</span>' : ''}</p>
  <div class="kpis kpis8">
    ${kpi(best ? (+best[1]).toFixed(3) : '–', `best val mAP50 ${best ? '· epoch ' + best[0] : ''}`, 'Best validation mAP50 during training (SIM, validation split)')}
    ${kpi(evTop, `test mAP50${ref ? ' vs parent' : ''}`, 'mAP50 on the held-out test split after training (SIM); the small number is the change against the parent on the same images')}
    ${kpi(`${v50.length || loss.length || 0}<small> / ${c.epochs ?? '?'}</small>`, 'epochs done', 'Validation passes logged so far against the planned epochs')}
    ${kpi(epMin ? epMin.toFixed(1) + '<small> min</small>' : '–', 'per epoch (last 3)', 'Wall time per epoch, from when each epoch was logged')}
    ${kpi(ips ? ips.toFixed(1) : '–', 'images / s trained', 'Training images per epoch divided by the epoch time')}
    ${kpi(kwh != null ? kwh.toFixed(2) : '–', 'kWh (GPU board)', 'Integrated GPU power readings in the run window; the whole machine draws more')}
    ${kpi(hours.toFixed(2), 'GPU hours', 'Wall time on one GPU')}
    ${kpi(gpuAvg != null ? gpuAvg.toFixed(0) + '%' : '–', 'GPU busy (avg)', 'Average GPU utilisation in the run window')}</div>
  <div class="grid g12">
  ${panel('s12', 'Time budget', 'Elapsed time against the cap. When the cap hits, training stops cleanly and the best checkpoint so far is scored.', capBar(r, epMin) || '<div class="empty">No time cap or epoch timing for this run</div>', c.max_minutes ? c.max_minutes + ' min cap' : '')}
  ${panel('s6', 'Validation score per epoch ' + SIMB, `mAP50 (loose), mAP75 and mAP 50 to 95 (strict) on the validation split. Best mAP50 ${best ? (+best[1]).toFixed(3) + ' at epoch ' + best[0] : '–'}${plateau != null && plateau > 0.002 ? `; the last epoch is ${(plateau * 100).toFixed(1)} pts below the best, a sign of plateau or overfitting` : ''}${gain3 != null ? `; last 3 epochs ${pts(gain3)} pts` : ''}.`,
    alt(lineChart({ series: [{ name: 'mAP50', color: C[2], pts: v50 }, { name: 'mAP75', color: C[1], pts: v75 }, { name: 'mAP 50 to 95', color: C[3], pts: vmap }].filter(x => x.pts.length), xfmt: v => 'ep ' + v, yfmt: v => v.toFixed(2), h: 210, bands: best ? [{ x0: best[0] - 0.15, x1: best[0] + 0.15, color: '#4fd07f', label: 'best epoch ' + best[0] }] : [] }), 'Validation mAP per epoch'))}
  ${panel('s6', 'Training loss', 'How wrong the model still is on its training images, total and by part. It should fall, then flatten.', alt(lineChart({ series: [{ name: 'total', color: C[0], pts: loss }, ...lossParts.map((k, i) => ({ name: partName[k] || k.replace('train/', ''), color: C[i + 3], pts: s[k], dash: true }))].filter(x => x.pts?.length), xfmt: v => 'ep ' + v, yfmt: v => v.toFixed(2), h: 210 }), 'Training loss per epoch'))}
  ${panel('s6', 'Minutes per epoch', 'Wall time of each epoch. A jump usually means the machine was shared or data loading slowed.', alt(lineChart({ series: [{ name: 'minutes', color: C[5], pts: perEp }], xfmt: v => 'ep ' + v, yfmt: v => v.toFixed(1), h: 170, ylo: 0, area: true }), 'Minutes per epoch'))}
  ${panel('s6', 'Learning rate', 'Step size per epoch (the head and the backbone can differ).', alt(lineChart({ series: [{ name: 'lr', color: C[1], pts: s['train/lr'] || [] }, { name: 'lr min', color: C[6], pts: s['train/lr_min'] || [], dash: true }].filter(x => x.pts.length), xfmt: v => 'ep ' + v, yfmt: v => v.toExponential(0), h: 170 }), 'Learning rate per epoch'))}
  <div class="panel s12"><div class="hd"><h2>Machine during this run</h2><span class="mono">${samp.length} samples · ${tagged ? tagged + ' tagged with this run' : 'matched by machine and time window'}</span></div><p class="how">Readings every 30 s from the GPU machine while the run was going. Thin light lines mark when each epoch was logged.${samp.length ? '' : ' None in this window: load is only recorded while quickstart.sh runs with the token.'}</p>
    <div class="grid g12" style="gap:12px">${TEL.map(([k, n, f, col, yhi]) => `<div class="s4"><div class="mono mut" style="font-size:13px;margin-bottom:4px">${n}</div>${tchart(k, n, f, col, yhi)}</div>`).join('')}<div class="s4"><div class="mono mut" style="font-size:13px;margin-bottom:4px">Summary</div><dl class="kv"><dt>energy</dt><dd>${kwh != null ? kwh.toFixed(3) + ' kWh' : '–'}</dd><dt>avg power</dt><dd>${samp.some(x => x.power_w != null) ? (sum(samp.filter(x => x.power_w != null).map(x => x.power_w)) / samp.filter(x => x.power_w != null).length).toFixed(1) + ' W' : '–'}</dd><dt>peak temp</dt><dd>${samp.some(x => x.temp_c != null) ? Math.max(...samp.filter(x => x.temp_c != null).map(x => x.temp_c)) + '°C' : '–'}</dd><dt>peak memory</dt><dd>${samp.some(x => x.mem_gb != null) ? Math.max(...samp.filter(x => x.mem_gb != null).map(x => x.mem_gb)).toFixed(1) + ' GB' : '–'}</dd><dt>kWh per val pt</dt><dd>${kwh && best && v50.length > 1 && best[1] > v50[0][1] ? (kwh / ((best[1] - v50[0][1]) * 100)).toFixed(3) : '–'}</dd></dl></div></div></div>
  ${sup.length ? panel('s12', 'Superseded score', 'An earlier score of this run, replaced after the scoring code was corrected. Kept for the record; the score above is the one that counts.', `<div class="mono">${sup.map(x => `mAP50 ${(+x.eval.map50).toFixed(3)} (scorer v${x.eval.scorer?.version || 1}) replaced by ${(+x.eval.superseded_by.map50).toFixed(3)} (scorer v${x.eval.superseded_by.scorer_version}), ${esc(String(x.eval.superseded_by.at || '').slice(0, 10))}`).join('<br>')}</div>`) : ''}
  ${fin ? evalPanels(fin, ref, refName) : panel('s12', 'Test score ' + SIMB, 'Scored on the held-out test split when training ends (per class, per camera profile and lens height with 95% intervals, robustness, calibration, range, energy).', `<div class="empty">${r.status === 'running' ? 'Appears a few minutes after training ends.' : 'No test score posted for this run yet.'}</div>`)}
  ${await archPanel(r, model, dataset, chain)}
  ${panel('s12', 'Settings', 'Exactly what this run used, so it can be repeated.', `<pre>${esc(JSON.stringify(c, null, 2))}</pre>`, esc(r.dataset_id || ''))}</div>`;
}

// ---------- comparison: models scored on the same test images
async function vCompare(shaSel) {
  const [E, M, RU] = await Promise.all([api('/evals').catch(() => ({ evals: [] })), api('/items?type=model'), api('/runs')]); setMode(RU);
  const evs = E.evals.filter(x => String(x.eval.label || 'SIM').toUpperCase() !== 'FIELD' && !x.eval.superseded_by);
  const groups = {}; for (const x of evs) (groups[x.eval.test_set_sha256 || 'unknown'] ||= []).push(x);
  const keys = Object.keys(groups).sort((a, b) => groups[b].length - groups[a].length || Date.parse(groups[b].at(-1).posted) - Date.parse(groups[a].at(-1).posted));
  const sel = keys.find(k => shaSel && k.startsWith(shaSel)) || keys[0];
  const nameOf = x => `${x.run.name}${x.eval.role === 'baseline' ? ' (as baseline)' : x.eval.role === 'rescore' ? ' (re-score)' : ''}`;
  const cardRows = M.items.filter(m => m.card?.eval?.map50 != null).map(m => ({ m, e: m.card.eval }));
  let body = '';
  if (sel) {
    const G = groups[sel].slice().sort((a, b) => b.eval.map50 - a.eval.map50); const ref = G.find(x => x.eval.role === 'baseline') || G.at(-1);
    const classes = [...new Set(G.flatMap(x => Object.keys(x.eval.ap50 || {})))];
    const profs = [...new Set(G.flatMap(x => Object.keys(x.eval.by_camera?.profile || {})))].sort(), hbs = [...new Set(G.flatMap(x => Object.keys(x.eval.by_camera?.hbin || {})))].sort((a, b) => (parseInt(a) || 0) - (parseInt(b) || 0));
    const [rk, rn] = overall(ref.eval);
    const lab = new Map(); G.forEach(x => { let l = String(x.run.name).slice(0, 20) + (x.eval.role === 'baseline' ? ' (base)' : ''); if ([...lab.values()].includes(l)) l += ' ' + x.run_id.slice(4, 10); lab.set(x, l); });
    const byLab = new Map([...lab].map(([x, l]) => [l, x])), L = x => lab.get(x), X_ = l => byLab.get(l);
    const tbl = `<div class="tw"><table><tr><th>model · run</th><th>label</th><th>mAP50</th><th>vs ref</th><th>recall (95% CI)</th><th>recall vs ref (95% CI)</th><th>calib. gap</th><th>robustness</th><th>ms / img</th><th>J / img</th></tr>${G.map(x => { const e = x.eval, [k, n] = overall(e), ci = cp(k, n), isRef = x === ref, d = !isRef && rn && n ? newcombe(k, n, rk, rn) : null;
      return `<tr><td><a href="#/run/${esc(x.run_id)}" style="color:var(--ink);border-bottom:1px dotted var(--line2)">${esc(nameOf(x))}</a><div class="dim mono" style="font-size:12px">${esc(short(x.run.model_id || e.model_id || ''))} · ${esc(e.size || '')} @ ${esc(e.resolution || '?')} px</div></td><td>${labTag(e)}</td><td class="mono">${(+e.map50).toFixed(3)}</td><td class="mono" style="color:${isRef ? 'var(--mut)' : e.map50 >= ref.eval.map50 ? 'var(--ok)' : 'var(--bad)'}">${isRef ? 'reference' : pts(e.map50 - ref.eval.map50) + ' pts'}</td><td class="mono">${n ? `${pct(k / n)} <span class="dim">${pct(ci[0])} to ${pct(ci[1])}</span>` : '–'}</td><td class="mono" style="color:${d ? sigCol(d) : 'var(--mut)'}">${d ? `${pts(k / n - rk / rn)} [${pts(d[0])}, ${pts(d[1])}]` : isRef ? '–' : ''}</td><td class="mono">${e.indicators?.calibration_error != null ? (e.indicators.calibration_error * 100).toFixed(1) + ' pts' : '–'}</td><td class="mono">${e.indicators?.robustness != null ? pct(e.indicators.robustness, 0) : '–'}<div class="dim" style="font-size:12px">${esc(e.indicators?.worst_condition || '')}</div></td><td class="mono">${e.ms_per_image ?? '–'}</td><td class="mono">${e.indicators?.joules_per_image ?? '–'}</td></tr>`; }).join('')}</table></div>`;
    const recallForest = alt(forest(G.map(x => { const [k, n] = overall(x.eval); return { label: L(x), a: n ? ciRow(k, n) : null, note: `n=${n}` }; }), { lw: MOB() ? 150 : 200, lo: Math.max(0, Math.min(...G.map(x => { const [k, n] = overall(x.eval); return n ? cp(k, n)[0] : 1; })) - 0.05), hi: 1, names: ['recall'] }), 'Overall recall per model with 95% intervals');
    const apGrid = alt(grid2(G.map(L), classes.map(c => c.replace('_', ' ')), (r, c) => X_(r)?.eval.ap50?.[c.replace(' ', '_')] ?? null), 'AP50 per class and model');
    const camGrid = (kind, keys, what) => keys.length ? alt(grid2(G.map(L), keys, (r, c) => X_(r)?.eval.by_camera?.[kind]?.[c]?.map50 ?? null, { tip: (r, c) => { const v = X_(r)?.eval.by_camera?.[kind]?.[c]; return v ? ` · ${v.images} images · recall ${pct(v.recall_all?.recall)} (95% CI ${pct(v.recall_all?.ci95?.[0])} to ${pct(v.recall_all?.ci95?.[1])}, n=${v.recall_all?.trials})` : ''; } }), 'mAP50 per ' + what + ' per model') : '';
    const profGrid = camGrid('profile', profs, 'camera profile') + (hbs.length ? '<div style="height:12px"></div>' + camGrid('hbin', hbs, 'lens height') : '');
    const deltaGrid = G.length > 1 ? alt(grid2(G.filter(x => x !== ref).map(L), classes.map(c => c.replace('_', ' ')), (r, c) => { const a = X_(r)?.eval.ap50?.[c.replace(' ', '_')], b = ref.eval.ap50?.[c.replace(' ', '_')]; return a != null && b != null ? a - b : null; }, { diverge: true, fmt: v => pts(v) }), 'Change in AP50 per class against the reference') : '';
    const e0 = G[0].eval;
    body = `${panel('s12', `Same test images ${SIMB}`, `${fmtN(e0.images)} held-out ${esc(e0.split || 'test')} images, fingerprint <span class="mono">${esc(String(sel).slice(0, 12))}</span>. Same images, same matching rules (IoU ${e0.iou ?? 0.5}, confidence ${e0.conf ?? ''}), so these rows compare fairly. Reference: <b>${esc(nameOf(ref))}</b>. Recall changes carry Newcombe 95% intervals: green or red only when the interval excludes zero.`, tbl)}
      ${panel('s6', 'Recall with 95% intervals ' + SIMB, 'All objects at the working confidence, exact Clopper-Pearson intervals. Overlapping bars: the test cannot tell these models apart.', recallForest)}
      ${panel('s6', 'AP50 per class ' + SIMB, 'Each cell is one model on one class. Brighter is higher.', apGrid)}
      ${deltaGrid ? panel('s6', 'Change per class against the reference ' + SIMB, 'AP50 points gained (green) or lost (red) per class.', deltaGrid) : ''}
      ${profGrid ? panel('s6', 'By camera profile and lens height ' + SIMB, 'mAP50 per camera profile, then per lens-height bin. Hover for recall with its interval.', profGrid) : ''}`;
  }
  const shaOf = e => String(e.test_set_sha256 || '').slice(0, 12);
  const cards = `<div class="tw"><table><tr><th>model</th><th>label</th><th>test mAP50</th><th>test images</th><th>test set</th><th>size @ input</th><th>run</th></tr>${cardRows.map(({ m, e }) => `<tr><td><a href="#/item/model/${encodeURIComponent(m.id)}" style="color:var(--ink);border-bottom:1px dotted var(--line2)">${esc(m.name)}</a></td><td>${labTag(e)} ${sigTag(e.attestation, null, 'test score')}</td><td class="mono">${m50(e.map50)}</td><td class="mono">${fmtN(e.images)}</td><td class="mono">${shaOf(e) ? `<a href="#/compare/${esc(shaOf(e))}" style="color:var(--amb)">${esc(shaOf(e).slice(0, 8))}</a>` : '<span class="dim">older script</span>'}</td><td class="mono">${esc(m.card?.architecture?.size || e.size || '–')} @ ${esc(e.resolution || m.card?.architecture?.input_px || 'default')}</td><td class="mono">${e.run_id ? `<a href="#/run/${esc(e.run_id)}" style="color:var(--amb)">${esc(e.run_id)}</a>` : '–'}</td></tr>`).join('')}</table></div>`;
  return `<div class="eb">Compare</div><h1>Models side by side ${SIMB}</h1><p class="sub">Scores only compare on the same test images. Pick a test set; every row in it was scored on identical frames with the same rules. All numbers on this public hub are SIM (held-out rendered frames). Field results are not published here.</p>
  ${keys.length > 1 ? `<div class="seg" role="tablist" aria-label="Test sets">${keys.map(k => `<a href="#/compare/${esc(k.slice(0, 12))}" class="${k === sel ? 'on' : ''}" role="tab" aria-selected="${k === sel}">${esc(groups[k][0].eval.images)} images · ${esc(k.slice(0, 8))} · ${groups[k].length} scores</a>`).join('')}</div>` : ''}
  <div class="grid g12">${body || panel('s12', 'No shared scores yet', 'Scores land here when a run is scored with the current scripts (eval_detector.py with the token, or post_run.py afterwards).', '<div class="empty">Nothing to compare yet</div>')}
  ${panel('s12', 'Latest score on each model card ' + SIMB, 'Headline numbers as each card has them. Rows on different test sets are not comparable: follow the test-set link to see models scored on the same images.', cards)}</div>`;
}
