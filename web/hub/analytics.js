'use strict';
// huggingJorge run analytics: the live run page, eval charts and the comparison view. Loaded before hub.js and uses its
// helpers (api, esc, panel, lineChart, cp, pct, fmtN...) at call time. Every number says SIM or FIELD; this public hub
// only ever receives SIM scores. Charts are hand-drawn SVG with role="img" and a text label.

// ---------- small stats: wilson and newcombe live in stats.js
const pts = v => (v >= 0 ? '+' : '') + (v * 100).toFixed(1);
const sig = ci => ci[0] > 0 ? 'better' : ci[1] < 0 ? 'worse' : 'no clear change';
const sigCol = ci => ci[0] > 0 ? 'var(--ok)' : ci[1] < 0 ? 'var(--bad)' : 'var(--mut)';
const SIMB = '<span class="lab sim" title="Simulated: held-out rendered frames, not field data">SIM</span>';
// Restored (PR #3 deleted these three consts and num below while leaving their uses):
// ASSB labels assumed sensor values, DGXB labels DGX-measured numbers, tagFor maps a
// label to its badge (used by illus/viz/trust/story too), num formats a number or '–'.
const DGXB = '<span class="lab dgx" title="Measured on the DGX training GPU, not the robot computer">DGX</span>';
const ASSB = '<span class="lab warn" title="An assumed value: nobody has measured it yet">ASSUMED</span>';
const tagFor = l => ({ SIM: SIMB, FIELD: '<span class="lab field" title="Measured on real footage">FIELD</span>', DGX: DGXB, ASSUMED: ASSB }[String(l || '').toUpperCase()] || '');
const num = (v, d = 3) => v == null ? '–' : typeof v === 'number' ? String(+v.toFixed(d)) : esc(v);
// signed / unsigned (gym/provenance.py + gym/sign.py): an ed25519 signature over a manifest of artefact hashes.
// The browser re-checks it when the manifest and key came with it. A good signature says who holds the key, not that the
// numbers are right; compare the key id with the one the gym machine prints (python gym/sign.py pubkey).
const b64bytes = x => Uint8Array.from(atob(x), c => c.charCodeAt(0));
const hexOf = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
async function verifyAtt(a) {   // -> hub | verified | signed | bad | hashed | unsigned
  if (!a || typeof a !== 'object') return 'unsigned';
  if (a.hub_check && a.signed) return a.hub_check.ok ? 'hub' : 'bad';   // the Worker checked it when it was posted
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
  const hc = a?.hub_check, fp = hc?.key_fp ? ` · key fingerprint ${hc.key_fp.slice(0, 16)}…` : kid;
  if (!st || st === 'signed') st = hc?.ok && a?.signed ? 'hub' : st;
  const T = { hub: ['ok', 'signed ✓', `Ed25519 signature over the ${what} manifest, checked by the hub when it was posted (${hc?.at ? String(hc.at).slice(0, 10) : ''})${fp}${hc?.trusted_key === false ? ' · NOT one of the gym machine keys' : ''}. It says who signed these hashes, not that the numbers are right.`], verified: ['ok', 'signed', `Ed25519 signature over the ${what} manifest, checked in this browser${kid}`], signed: ['ok', 'signed', `Ed25519 signature present${kid}; not re-checked in this browser`],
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
  if (MOB()) w = Math.min(w, MW()); if (!rows.length) return '<div class="empty">No data</div>';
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
  if (MOB()) w = Math.min(w, MW()); if (!rows.length) return '<div class="empty">No data</div>';
  const lw = 110, bh = 10, rowh = 30, max = Math.max(1e-9, ...rows.flatMap(r => [r.a ?? 0, r.b ?? 0])), X = scale(0, max, lw, w - 90); let g = '';
  rows.forEach((r, i) => { const y = i * rowh + 4; g += `<text x="${lw - 8}" y="${y + 14}" text-anchor="end" style="fill:var(--ink)">${esc(r.label)}</text>`;
    if (r.a != null) g += `<rect x="${lw}" y="${y}" width="${Math.max(1, X(r.a) - lw)}" height="${bh}" rx="2" fill="${C[2]}" data-tip="${esc(r.label)} · ${esc(names[0])}: ${esc(fmt(r.a))}"/>`;
    if (r.b != null) g += `<rect x="${lw}" y="${y + bh + 2}" width="${Math.max(1, X(r.b) - lw)}" height="${bh}" rx="2" fill="${C[1]}" opacity=".85" data-tip="${esc(r.label)} · ${esc(names[1])}: ${esc(fmt(r.b))}"/>`;
    const d = r.a != null && r.b != null ? r.a - r.b : null;
    g += `<text x="${Math.max(X(r.a ?? 0), X(r.b ?? 0)) + 6}" y="${y + 14}" style="fill:${d == null ? 'var(--ink)' : d > 0.005 ? 'var(--ok)' : d < -0.005 ? 'var(--bad)' : 'var(--mut)'}">${esc(r.a != null ? fmt(r.a) : '–')}${d != null ? ` (${d >= 0 ? '+' : ''}${d.toFixed(2)})` : ''}</text>`; });
  return `<svg class="ch" viewBox="0 0 ${w} ${rows.length * rowh + 4}">${g}</svg>` + (rows.some(r => r.b != null) ? legend([[names[0], C[2]], [names[1], C[1]]]) : '');
}
function grid2(rows, cols, val, { fmt = v => v.toFixed(2), tip = () => '', w = 640, diverge = false } = {}) {   // heatmap that allows empty cells
  if (MOB()) w = Math.min(w, MW());
  const lw = Math.min(170, 18 + 8.4 * Math.max(4, ...rows.map(r => String(r).length))), hh = 36, cw = Math.min(96, (w - lw) / Math.max(1, cols.length)), ch = 30; let g = '';
  const vals = rows.flatMap(r => cols.map(c => val(r, c))).filter(v => v != null); const mx = Math.max(1e-9, ...vals.map(Math.abs)), mn = Math.min(...vals, 0);
  cols.forEach((c, j) => { const x = lw + j * cw + cw / 2, fit = Math.max(3, Math.floor(cw / 8.4)), t = String(c); let l1 = t, l2 = '';
    if (t.length > fit) { const cut = Math.max(t.lastIndexOf(' ', fit), t.lastIndexOf('-', fit)); l1 = cut > 0 ? t.slice(0, cut + (t[cut] === '-' ? 1 : 0)) : t.slice(0, fit); l2 = t.slice(l1.length).trim(); if (l2.length > fit) l2 = l2.slice(0, fit - 1) + '…'; }
    g += `<text x="${x}" y="${l2 ? 13 : 27}" text-anchor="middle">${esc(l1)}</text>${l2 ? `<text x="${x}" y="29" text-anchor="middle">${esc(l2)}</text>` : ''}`; });
  rows.forEach((r, i) => { const y = hh + i * ch; g += `<text x="${lw - 8}" y="${y + ch / 2 + 4}" text-anchor="end">${esc(r)}</text>`;
    cols.forEach((c, j) => { const v = val(r, c), x = lw + j * cw;
      if (v == null) { g += `<rect x="${x + 1}" y="${y + 1}" width="${cw - 2}" height="${ch - 2}" rx="4" fill="var(--p2)"/><text x="${x + cw / 2}" y="${y + ch / 2 + 4}" text-anchor="middle">–</text>`; return; }
      const a = diverge ? 0.15 + 0.85 * Math.abs(v) / mx : 0.12 + 0.88 * (v - mn) / Math.max(1e-9, (mx - mn)), col = diverge ? (v >= 0 ? '#9fd8b8' : '#ff8a7a') : '#f2b04d';
      g += `<rect x="${x + 1}" y="${y + 1}" width="${cw - 2}" height="${ch - 2}" rx="4" fill="${col}" opacity="${a.toFixed(2)}" data-tip="${esc(r)} · ${esc(c)}: ${esc(fmt(v))}${esc(tip(r, c))}"/><text x="${x + cw / 2}" y="${y + ch / 2 + 4}" text-anchor="middle" style="fill:${a > 0.55 ? '#eceee9' : 'var(--ink)'}">${esc(fmt(v))}</text>`; }); });
  return `<svg class="ch" viewBox="0 0 ${lw + cols.length * cw} ${hh + rows.length * ch}">${g}</svg>`;
}
function reliability(bins, w = MOB() ? MW() : 600) {   // calibration: predicted confidence against the share that was right, dot area = predictions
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
    <div class="mono mut" style="font-size:12px;margin-top:6px">${el.toFixed(0)} of ${cap ? cap + ' min cap' : total.toFixed(0) + ' min planned'}${epMin ? ` · ${epMin.toFixed(1)} min per epoch · ${fits} of ${c.epochs || '?'} epochs fit` : ''}${run.status === 'running' ? ` · training ends about ${hhmm(eta)} (your clock), then scoring` : ''}</div>`;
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

// ---------- readable pieces: folds, ghost bars, the three questions
const scorerV = e => +(e?.scorer?.version ?? e?.scorer_version ?? 1);
const isSim = e => String(e?.label || 'SIM').toUpperCase() !== 'FIELD';
// An eval made before gym/detscore.py (5c0be90) used the older scorer. Its numbers stay visible but are marked until the rescore replaces them.
const PENDING_WHY = 'Scored with scorer v1 or v2, before gym/detscore.py v3 (which matches valid-size ground truth before ignoring small boxes). The re-score with scorer v3 (FIX_SCORES=1 on the gym machine) will replace this number. Treat it as provisional until then.';
const pendingTag = e => e && isSim(e) && scorerV(e) < 3 ? `<span class="lab warn" title="${esc(PENDING_WHY)}">pending rescore</span>` : '';
const fold = (title, hint, body, open = false) => `<details class="fold"${open ? ' open' : ''}><summary><span>${title}</span><em>${hint}</em></summary><div class="fb">${body}</div></details>`;
const more = (n, body) => `<details class="more"><summary>Show all ${n}</summary>${body}</details>`;
function ghostBars(rows, { fmt = v => v.toFixed(2), names = ['this run', 'parent'], label = 'values' } = {}) {   // small sorted bars, worst first; the parent is a pale ghost behind
  rows = rows.filter(r => r.a != null).sort((x, y) => x.a - y.a); if (!rows.length) return '<div class="empty">No data</div>';
  const aria = `${label}, worst first: ` + rows.map(r => `${r.label} ${fmt(r.a)}${r.b != null ? ` (${names[1]} ${fmt(r.b)})` : ''}`).join('; ');
  return `<div class="gb" role="img" aria-label="${esc(aria)}">${rows.map(r => { const d = r.b != null ? r.a - r.b : null;
    return `<div class="gr"><span class="gl">${esc(r.label)}</span><span class="gt">${r.b != null ? `<i style="width:${(Math.min(1, r.b) * 100).toFixed(1)}%" data-tip="${esc(names[1])}: ${esc(fmt(r.b))}"></i>` : ''}<b style="width:${(Math.min(1, r.a) * 100).toFixed(1)}%" data-tip="${esc(r.label)} · ${esc(names[0])}: ${esc(fmt(r.a))}"></b></span><span class="gv">${esc(fmt(r.a))}${d != null ? `<em class="${d > 0.005 ? 'up' : d < -0.005 ? 'dn' : ''}">${pts(d)} pts</em>` : ''}</span></div>`; }).join('')}</div>` +
    (rows.some(r => r.b != null) ? legend([[names[0], C[2]], [names[1] + ' (ghost)', 'rgba(47,120,196,.45)']]) : '');
}
// slices: [{key,label,a:[p,lo,hi,n],b,note,noteCol,sig}] -> only the ones whose change against the parent excludes zero, with "show all"
function sliceBlock(rows, nm, hasRef, opts = {}) {
  if (!rows.length) return '';
  const f = r => alt(forest(r, { names: nm }), opts.alt || 'Recall per slice');
  if (!hasRef) { const worst = rows.slice().sort((x, y) => (x.a?.[0] ?? 2) - (y.a?.[0] ?? 2)).slice(0, 5); return `<p class="how">No parent on the same test images, so no changes to show. The ${worst.length} lowest slices:</p>${f(worst)}${rows.length > worst.length ? more(rows.length, f(rows)) : ''}`; }
  const sg = rows.filter(r => r.sig); const body = sg.length ? f(sg) : '<p class="how" style="margin:0">No slice changed clearly against the parent: every change interval includes zero.</p>';
  return `${body}${rows.length > sg.length ? more(rows.length, f(rows) + (opts.table ? opts.table : '')) : ''}`;
}
// worst slices by recall at the working confidence; slices under 30 objects are too small to rank
function failSlices(ev, R) {
  const out = [], add = (kind, label, k, n, rr) => { if (n >= 30 && !/unknown|^any/.test(label)) { const p = k / n, [lo, hi] = cp(k, n), d = rr?.[1] ? newcombe(k, n, rr[0], rr[1]) : null; out.push({ kind, label, k, n, p, lo, hi, rp: rr?.[1] ? rr[0] / rr[1] : null, d }); } };
  const rc = R ? classRecall(R) : {}, rcond = R ? condRecall(R) : {};
  for (const [c, [k, n]] of Object.entries(classRecall(ev))) add('class', c.replace('_', ' '), k, n, rc[c]);
  for (const [kind, nameK] of [['profile', 'camera'], ['hbin', 'lens height']]) for (const [key, v] of Object.entries(ev.by_camera?.[kind] || {})) { const x = v.recall_all, y = R?.by_camera?.[kind]?.[key]?.recall_all; if (x?.trials) add(nameK, key, x.passes, x.trials, y?.trials ? [y.passes, y.trials] : null); }
  for (const [c, [k, n]] of Object.entries(condRecall(ev))) add('condition', c.replace('-', ' · '), k, n, rcond[c]);
  return out.sort((a, b) => a.p - b.p).slice(0, 3);
}
// Q1: is this run better than its parent?
function qParent(fin, ref, refName, r) {
  if (!fin) return { word: '–', cls: '', body: r.status === 'running' ? 'Not scored yet. The test score appears a few minutes after training ends.' : 'No test score posted for this run yet.' };
  const tag = `${SIMB} ${pendingTag(fin)}`;
  if (!r.parent_id && !ref) return { word: 'No parent', cls: '', body: `Trained from ${esc(r.config?.init && r.config.init !== 'coco' ? r.config.init : 'COCO pre-trained weights')}, so there is nothing to compare with. Test mAP50 <b>${(+fin.map50).toFixed(3)}</b> on ${fmtN(fin.images)} test images. ${tag}` };
  if (!ref) return { word: 'Unknown', cls: '', body: `The parent was not scored on the same test images, so a fair change cannot be shown. Test mAP50 <b>${(+fin.map50).toFixed(3)}</b> on ${fmtN(fin.images)} images. ${tag}` };
  const [k, n] = overall(fin), [rk, rn] = overall(ref), d = newcombe(k, n, rk, rn), dm = fin.map50 - ref.map50;
  const ci = fin.map50_ci95, ciTxt = ci ? ` 95% CI ${(+ci[0]).toFixed(3)} to ${(+ci[1]).toFixed(3)} (per-image bootstrap, ${fmtN(fin.images)} images)` : ' No interval was stored with this score: re-score with the current gym scorer to add the per-image bootstrap interval.';
  const word = !d ? 'Unknown' : d[0] > 0 && dm >= 0 ? 'Yes' : d[1] < 0 && dm <= 0 ? 'No' : d[0] > 0 || d[1] < 0 ? 'Mixed' : 'Not clearly';
  const verdictTxt = !d ? '' : d[0] > 0 ? 'The interval is above zero, so the gain is not noise.' : d[1] < 0 ? 'The interval is below zero, so it got worse.' : 'The interval includes zero, so this test cannot tell the two apart.';
  return { word, cls: word === 'Yes' ? 'ok' : word === 'No' ? 'bad' : 'mid', body: `mAP50 <b>${(+fin.map50).toFixed(3)}</b> against ${(+ref.map50).toFixed(3)} for ${esc(refName)}: <b>${pts(dm)} pts</b>.${ciTxt}</p><p style="margin-top:8px">Found at confidence ${fin.conf ?? ''}: ${pct(k / n)} against ${pct(rk / rn)}, <b>${pts(d[2])} pts</b>, 95% CI ${pts(d[0])} to ${pts(d[1])}. ${verdictTxt}</p><p class="dim" style="margin-top:8px;font-size:12.5px">${SIMB} ${fmtN(fin.images)} test images, ${fmtN(n)} objects. The interval treats the two models as independent, so it is cautious. ${pendingTag(fin)}` };
}
// Q3: did the machine behave? one line, with a verdict colour
function qMachine(r, samp, t0, t1, epDone) {
  const c = r.config || {}, s = r.summary || {}, win = samp.filter(x => { const t = Date.parse(x.t); return t >= t0 && t <= t1; });
  const avg = k => { const v = win.filter(x => x[k] != null).map(x => x[k]); return v.length ? sum(v) / v.length : null; };
  const gpu = avg('gpu_util'), w = avg('power_w'), peakT = win.some(x => x.temp_c != null) ? Math.max(...win.filter(x => x.temp_c != null).map(x => x.temp_c)) : null;
  const el = (t1 - t0) / 60e3, cap = +c.max_minutes || 0, plan = c.epochs || null, bits = [];
  if (gpu != null) bits.push(`GPU ${gpu.toFixed(0)}% busy`); if (w != null) bits.push(w.toFixed(0) + ' W'); if (peakT != null) bits.push(`peak ${peakT}°C`);
  bits.push(cap ? `${el.toFixed(0)} of ${cap} min cap (${(100 * el / cap).toFixed(0)}%)` : `${el.toFixed(0)} min`); if (plan) bits.push(`${epDone} of ${plan} epochs`);
  let word = 'Yes', cls = 'ok', why = '';
  if (r.status === 'cancelled') { word = 'Cancelled'; cls = 'mid'; why = 'The run was cancelled. Any readings describe the work before it stopped.'; }
  else if (r.status === 'failed') { word = 'Unknown'; cls = 'mid'; why = `Execution failed after ${epDone} epochs. This record does not identify a machine fault.`; }
  else if (r.live_status === 'stalled') { word = 'Stalled'; cls = 'mid'; why = 'No recent runner heartbeat.'; }
  else if (r.status === 'running') { word = 'So far'; cls = 'mid'; why = 'Still running.'; }
  else if (s.time_capped) { word = 'Mostly'; cls = 'mid'; why = 'The time cap stopped training before the planned epochs.'; }
  else if (!win.length) { word = 'Unknown'; cls = 'mid'; why = 'No machine readings for this run (they are only recorded while hj_agent runs with the token).'; }
  else if (peakT != null && peakT >= 85) { word = 'Hot'; cls = 'mid'; why = 'GPU temperature reached 85°C or more; the card may have throttled.'; }
  else if (gpu != null && gpu < 50) { word = 'Idle GPU'; cls = 'mid'; why = 'The GPU was under half busy: data loading or the CPU was probably the limit.'; }
  else if (plan && epDone < plan) { word = 'Short'; cls = 'mid'; why = 'Fewer epochs finished than planned.'; }
  return { word, cls, body: `${bits.join(' · ')}.${why ? ' ' + why : ''}${win.length ? `<span class="dim" style="display:block;margin-top:6px">${win.length} readings, about every 40 s. Power is the GPU board only.</span>` : ''}`, gpu, w, peakT, win };
}

// ---------- eval detail (an eval is the eval.json eval_detector.py writes), against the parent on the same images when there is one
function calibrationPanel(I) {   // overall curve, then one small curve per class when the eval stored them
  const byClass = I.calibration_by_class || {};
  const entries = Object.entries(byClass).filter(([, v]) => v?.bins?.length).sort((a, b) => (b[1].ece ?? 0) - (a[1].ece ?? 0));
  const perClass = !entries.length ? `<p class="how" style="margin-top:10px"><b>Per-class calibration: not stored in this eval.</b> The scorer now stores one calibration curve per class alongside the overall curve (gym/eval_detector.py); this eval was posted before that, so a class the model is overconfident about cannot be seen separately. Re-score with the current gym scorer to add it.</p>`
    : `<p class="how" style="margin-top:10px">Per class, worst calibration gap first. A class can be honest overall and overconfident on its own — that is what these curves are for.</p><div class="grid g12">${entries.map(([c, v]) => { const n = v.bins.reduce((x, b) => x + (b[3] || 0), 0);
      return `<div class="s6"><div class="mono" style="font-size:12.5px;margin-bottom:2px">${esc(c.replace('_', ' '))} · ECE ${(v.ece * 100).toFixed(1)} pts · ${fmtN(n)} predictions</div>${reliability(v.bins, MOB() ? MW() : 280)}</div>`; }).join('')}</div>`;
  return panel('s6', 'Calibration', 'Each dot: predictions grouped by stated confidence. On the dashed line, 80% sure means right 80% of the time. Below it: overconfident.', reliability(I.calibration_bins) + perClass);
}
function evalDetail(ev, ref, refName) {
  const same = ref && ref.test_set_sha256 && ref.test_set_sha256 === ev.test_set_sha256; const R = same ? ref : null; const nm = ['this model', refName || 'parent'];
  const I = ev.indicators || {}, [k, n] = overall(ev), [rk, rn] = R ? overall(R) : [0, 0];
  const dOver = R && rn ? newcombe(k, n, rk, rn) : null;
  const ciTxt = ev.map50_ci95 ? `95% CI ${(+ev.map50_ci95[0]).toFixed(3)} to ${(+ev.map50_ci95[1]).toFixed(3)} (bootstrap)` : 'no interval stored';
  const tiles = [
    ['test mAP50', (+ev.map50).toFixed(3), R ? `${pts(ev.map50 - R.map50)} pts vs ${esc(nm[1])} · ${ciTxt}` : `${fmtN(ev.images)} test images · ${ciTxt}`, R ? (ev.map50 >= R.map50 ? 'var(--ok)' : 'var(--bad)') : null],
    ['found at conf ' + (ev.conf ?? ''), n ? pct(k / n) : '–', dOver ? `${pts(dOver[2])} pts, 95% CI ${pts(dOver[0])} to ${pts(dOver[1])}: ${sig(dOver)}` : `${k} of ${n} objects`, dOver ? sigCol(dOver) : null],
    ['calibration gap', I.calibration_error != null ? (I.calibration_error * 100).toFixed(1) + ' pts' : '–', (R?.indicators?.calibration_error != null ? `${esc(nm[1])}: ${(R.indicators.calibration_error * 100).toFixed(1)} pts · ` : '') + 'expected calibration error over all predictions; lower is more honest'],
    ['robustness', I.robustness != null ? pct(I.robustness, 0) : '–', (I.worst_condition ? `worst ${esc(I.worst_condition)}${R?.indicators?.robustness != null ? ` · ${esc(nm[1])} ${pct(R.indicators.robustness, 0)}` : ''} · ` : '') + 'worst over best condition recall; noisy when a condition has few objects'],
    ['time per image', ev.ms_per_image != null ? ev.ms_per_image + ' ms' : '–', `at ${ev.resolution || '?'} px, HOST (the training machine, not a Jetson)${ev.inference?.mode && ev.inference.mode !== 'eager' ? ', ' + esc(ev.inference.mode) : ''}`],
    ['energy per image', I.joules_per_image != null ? I.joules_per_image + ' J' : '–', I.avg_power_w != null ? `${I.avg_power_w} W GPU board while scoring, HOST` : ''],
  ].map(([a, b, c, col]) => `<div class="ind"><b style="color:${col || 'var(--ink)'}">${b}</b><span class="n">${a}</span><span class="h">${c}</span></div>`).join('');
  const classes = [...new Set([...Object.keys(ev.ap50 || {}), ...Object.keys(R?.ap50 || {})])];
  const cr = classRecall(ev), rcr = R ? classRecall(R) : {};
  const recRows = classes.filter(c => cr[c]?.[1]).map(c => { const [a, b] = cr[c], rr = rcr[c]; const d = rr?.[1] ? newcombe(a, b, rr[0], rr[1]) : null;
    return { label: c.replace('_', ' '), a: ciRow(a, b), b: rr?.[1] ? ciRow(rr[0], rr[1]) : null, note: d ? `${pts(d[2])} [${pts(d[0])}, ${pts(d[1])}]` : `${a}/${b}`, noteCol: d ? sigCol(d) : null }; });
  const cam = kind => { const A = ev.by_camera?.[kind] || {}, B = R?.by_camera?.[kind] || {}; const keys = [...new Set([...Object.keys(A), ...Object.keys(B)])].sort((x, y) => (parseInt(x) || 0) - (parseInt(y) || 0) || x.localeCompare(y));
    return keys.map(key => { const a = A[key], b = B[key]; const d = a?.recall_all?.trials && b?.recall_all?.trials ? newcombe(a.recall_all.passes, a.recall_all.trials, b.recall_all.passes, b.recall_all.trials) : null;
      return { key, label: key, a: camRow(a), b: camRow(b), map50: [a?.map50, b?.map50], images: a?.images, sig: d ? (d[0] > 0 ? 1 : d[1] < 0 ? -1 : 0) : null, note: d ? `${pts(d[2])} [${pts(d[0])}, ${pts(d[1])}]` : a ? `n=${a.recall_all?.trials}` : '', noteCol: d ? sigCol(d) : null }; }); };
  const prof = cam('profile'), hb = cam('hbin');
  const sg = rows => rows.map(r => ({ ...r, sig: r.sig === 0 ? null : r.sig }));
  const ph = ev.by_camera?.profile_hbin || {}; const phR = [...new Set(Object.keys(ph).map(x => x.split('|')[0]))].sort(), phC = [...new Set(Object.keys(ph).map(x => x.split('|')[1]))].sort((x, y) => (parseInt(x) || 0) - (parseInt(y) || 0));
  const cond = condRecall(ev), rcond = R ? condRecall(R) : {}; const condKeys = Object.keys(cond).filter(c => cond[c][1] >= 10).sort((x, y) => cond[x][0] / cond[x][1] - cond[y][0] / cond[y][1]);
  const condRows = condKeys.map(c => { const d = rcond[c]?.[1] ? newcombe(cond[c][0], cond[c][1], rcond[c][0], rcond[c][1]) : null; return { label: c.replace('-', ' · '), a: ciRow(...cond[c]), b: rcond[c]?.[1] ? ciRow(...rcond[c]) : null, note: d ? `${pts(d[2])} [${pts(d[0])}, ${pts(d[1])}]` : `${cond[c][0]}/${cond[c][1]}`, noteCol: d ? sigCol(d) : c === I.worst_condition ? 'var(--bad)' : null, sig: d ? (d[0] > 0 ? 1 : d[1] < 0 ? -1 : null) : null }; });
  const rc = Object.entries(ev.range_check || {}).map(([lab, v]) => { const r = R?.range_check?.[lab]; return { label: lab, a: v.trials ? ciRow(v.passes, v.trials) : null, b: r?.trials ? ciRow(r.passes, r.trials) : null, note: `${v.passes}/${v.trials}` }; });
  const r50 = Object.entries(I.range50 || {});
  const scope = `${fmtN(ev.images)} held-out ${esc(ev.split || 'test')} images · test set <span class="mono">${esc(String(ev.test_set_sha256 || '').slice(0, 10))}</span> · scorer v${scorerV(ev)}${same ? ` · ${esc(nm[1])} scored on the same images` : ref ? ' · the parent was scored on a different test set, so no deltas' : ''}`;
  const method = '<p class="how">Intervals: Clopper-Pearson (exact) for one rate, Newcombe hybrid-score for the change between two rates. Objects are counted as independent and the two models as unpaired, so changes are cautious and every interval is a little too narrow for objects that share an image.</p>' + (ev.map50_ci95 ? `<p class="hub-note"><b>mAP50 interval: ${(+ev.map50_ci95[0]).toFixed(3)} to ${(+ev.map50_ci95[1]).toFixed(3)}.</b> Per-image bootstrap (${esc(String(ev.map50_bootstrap?.n_boot || 2000))} resamples of ${fmtN(ev.images)} test images, seed ${esc(String(ev.map50_bootstrap?.seed ?? ''))}): each resample draws images with replacement and recomputes mAP50, so the interval is about the headline score. It is a little too narrow for the same reason — objects in one image are correlated.</p>` : '<p class="hub-note"><b>mAP50 interval: not stored with this score.</b> The scorer now stores per-image scores with each eval and bootstraps them (gym/detscore.py <span class="mono">bootstrap_map50</span>); this eval was posted before that, so no interval exists for it. Showing a made-up interval would be worse than showing none — re-score with the current gym scorer to add it.</p>');
  const f1 = fold('Test score in detail ' + labTag(ev), 'tiles, score per class, found per class', `<p class="how mono">${scope}</p><div class="inds">${tiles}</div>${method}<div class="grid g12" style="margin-top:14px">
    ${panel('s6', 'Score per class (AP50), worst first', `Average precision at IoU 0.5${R ? `. Pale ghost bar: ${esc(nm[1])} on the same images; the number is the change in points` : ''}.`, ghostBars(classes.map(c => ({ label: c.replace('_', ' '), a: ev.ap50?.[c], b: R?.ap50?.[c] })), { names: nm, label: 'AP50 per class' }))}
    ${panel('s6', 'Found per class, with 95% intervals', `Share of objects found at confidence ${ev.conf ?? ''}; bars are Clopper-Pearson.${R ? ' Right column: change in points with its Newcombe interval; green or red only when the interval excludes zero.' : ''}`, alt(forest(recRows, { names: nm }), 'Recall per class with confidence intervals'))}</div>`);
  const sliceNote = R ? 'Only slices whose change against the parent excludes zero are drawn.' : 'Recall with its 95% interval.';
  const f2 = prof.length || hb.length ? fold('Camera profile and lens height ' + labTag(ev), 'only the slices that clearly changed', `<div class="grid g12">
    ${prof.length ? panel('s6', 'By camera profile', `${sliceNote} Each camera profile is one robot camera setup.`, sliceBlock(sg(prof), nm, !!R, { alt: 'Recall per camera profile', table: camTable(prof, nm) })) : ''}
    ${hb.length ? panel('s6', 'By lens height', `${sliceNote} Bins from 10 to 61 cm; few objects in a bin means a wide interval.`, sliceBlock(sg(hb), nm, !!R, { alt: 'Recall per lens height bin', table: camTable(hb, nm) })) : ''}
    ${phR.length ? panel('s12', 'Profile x lens height', 'mAP50 in each cell where both exist; hover for images and recall. Empty cells: that camera never sits at that height.', alt(grid2(phR, phC, (r, c) => ph[r + '|' + c]?.map50 ?? null, { tip: (r, c) => { const x = ph[r + '|' + c]; return x ? ` · ${x.images} images · recall ${pct(x.recall_all?.recall)} (n=${x.recall_all?.trials})` : ''; } }), 'mAP50 by camera profile and lens height')) : ''}</div>`) : '';
  const f3 = fold('Conditions, range and calibration ' + labTag(ev), 'weather and light, distance, honesty of confidence', `<div class="grid g12">
    ${condRows.length ? panel('s6', 'Robustness by condition', `Recall per time of day and weather, worst first. ${R ? 'Only conditions that changed clearly are drawn first; ' : ''}Robustness = worst / best = ${I.robustness != null ? pct(I.robustness, 0) : '–'}.`, sliceBlock(condRows, nm, !!R, { alt: 'Recall by condition' })) : ''}
    ${calibrationPanel(I)}
    ${rc.length || r50.length ? panel('s6', 'Range', 'Found inside the robot\'s claimed ranges (claims assumed until measured), and the distance where recall first drops below one in two.', (rc.length ? alt(forest(rc, { names: nm, lw: MOB() ? 150 : 220 }), 'Recall within claimed ranges') : '') + (r50.length ? pairBars(r50.map(([k, v]) => ({ label: k.replace('_', ' '), a: parseFloat(v), b: R ? parseFloat(R.indicators?.range50?.[k]) : null })).filter(r => r.a != null || r.b != null), { names: nm, fmt: v => v.toFixed(0) + ' m' }) : '')) : ''}</div>`);
  return f1 + f2 + f3;
}

function camTable(rows, nm) {   // mAP50 per slice, this model against its parent: paired bars carry the same numbers the table did
  return pairBars(rows.map(r => ({ label: r.label, a: r.map50[0], b: r.map50[1] })), { names: nm, fmt: v => v.toFixed(3) });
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
  if (sp) { const splits = Object.keys(sp.images || {}); const hm = (title, o) => { const keys = [...new Set(splits.flatMap(s => Object.keys(o?.[s] || {})))].sort((x, y) => (parseInt(x) || 0) - (parseInt(y) || 0) || x.localeCompare(y));
      return `<h3 style="font-size:13px;margin:12px 0 2px">${esc(title)}</h3>` + grid2(keys, splits, (r, c) => o?.[c]?.[r] ?? null, { fmt: v => fmtN(v), tip: (r, c) => ` images in the ${c} split` }) + `<p class="how">Images per ${esc(title.toLowerCase())} and split; darker is more. Totals: ${splits.map(s => `${esc(s)} ${fmtN(sp.images[s] ?? 0)}`).join(' · ')}.</p>`; };
    data = `${hm('Camera profile', sp.by_profile)}${hm('Lens height', sp.by_height_bin)}<div class="note">${esc(sp.label || 'SIM: rendered frames, exact labels')}. Split rule: ${esc(sp.split_rule || '–')}. Manifest fingerprints: ${Object.entries(sp.manifest_sha256 || {}).map(([s, h]) => `${esc(s)} <span class="mono">${esc(String(h).slice(0, 10))}</span>`).join(' · ')}.</div>`; }
  const splitTotal = sp?.images ? sum(Object.values(sp.images)) : 0, cardFrames = dataset?.card?.frames, mism = splitTotal && cardFrames && splitTotal !== cardFrames;
  return panel('s6', 'Model architecture and lineage', 'What was trained, from what, at which input size and budget. Lineage follows each run back to the checkpoint it started from.', `<dl class="kv">${kv.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v}</dd>`).join('')}</dl>${lin}`) +
    panel('s6', 'Data it learned from ' + SIMB, `Images per split by camera profile and lens height${dataset ? `, from the <a href="#/item/dataset/${encodeURIComponent(dataset.id)}" style="color:var(--amb)">dataset card</a>` : ''}. Boxes per class: ${sp?.boxes ? Object.entries(sp.boxes).map(([k, v]) => `${esc(k.replace('_', ' '))} ${fmtN(v)}`).join(', ') : '–'}.${mism ? ` The splits add up to <b>${fmtN(splitTotal)}</b> images; the dataset card header says ${fmtN(cardFrames)} frames rendered. The splits are what was trained and scored on, and the splits include low-025-rgbd frames that the card header does not count.` : ''}`, data);
}

// ---------- the run page: three answers on top, everything else folded
async function vRun(id) {
  const d = await api('/runs/' + id); setMode(d); const r = d.run, s = r.series || {}, c = r.config || {};
  if (r.kind === 'pipeline') return typeof nxRun === 'function' ? nxRun(r.id) : vRunPage(r);
  if ((r.summary?.kind === 'specs' || r.config?.recipe === 'specs') && typeof vSpecs === 'function') return vSpecs(r);   // spec sweep: web/hub/specs.js
  if ((r.summary?.kind === 'audio' || r.config?.recipe === 'audio') && typeof vAudioRun === 'function') return vAudioRun(r);   // fsp_audio runs: web/hub/audio.js
  // Same source of truth as the pipeline hero (next.js) and rpLive: live_status, not
  // r.status, which still says 'running' after the runner has gone quiet.
  const ls = r.live_status || (r.status === 'running' ? 'running' : r.status);
  const disp = typeof runDisplayStatus === 'function' ? runDisplayStatus(r) : { key: ls, label: ls };
  const runSup = typeof runSuperseded === 'function' ? runSuperseded(r) : '';
  LIVE = ls === 'running'; if (typeof setRunBadge === 'function') setRunBadge(ls, r.heartbeat_age_s);
  const t0 = Date.parse(r.started), t1 = r.ended ? Date.parse(r.ended) : Date.now();
  let samp = []; try { samp = (await api(`/runs/${id}/telemetry`)).samples; } catch { const tel = await api('/telemetry'); samp = tel.samples.filter(x => x.node === r.node && Date.parse(x.t) >= t0 - 60e3 && Date.parse(x.t) <= t1 + 60e3); }
  let [model, dataset, evs] = await Promise.all([r.model_id ? api('/items/model/' + r.model_id).then(x => x.item).catch(() => null) : null, r.dataset_id ? api('/items/dataset/' + r.dataset_id).then(x => x.item).catch(() => null) : null, api(`/evals?run=${encodeURIComponent(id)}&full=1`).then(x => x.evals).catch(() => [])]);
  const chain = [r]; for (let p = r.parent_id, i = 0; p && i < 5; i++) { const x = await api('/runs/' + p).then(y => y.run).catch(() => null); if (!x) break; chain.push(x); p = x.parent_id; }
  const sup = evs.filter(x => x.eval.superseded_by && x.eval.role !== 'baseline'); evs = evs.filter(x => !x.eval.superseded_by);   // a replaced score is kept, listed below, and never used for the headline
  const fin = (evs.filter(x => x.eval.role === 'final').at(-1) || evs.filter(x => x.eval.role !== 'baseline' && x.eval.role !== 'field-fa').at(-1))?.eval || (model?.card?.eval?.run_id === id ? model.card.eval : null);
  let ref = null, refName = chain[1]?.name || 'parent';
  if (fin?.test_set_sha256) { const same = await api(`/evals?sha=${fin.test_set_sha256.slice(0, 12)}&full=1`).then(x => x.evals.filter(y => !y.eval.superseded_by)).catch(() => []);
    const pick = same.find(x => x.run_id === r.parent_id) || same.find(x => x.eval.role === 'baseline' && x.eval.for_run === id) || same.find(x => x.eval.role === 'baseline' && x.run_id === id);
    if (pick) { ref = pick.eval; refName = pick.run_id === id ? 'parent (baseline)' : pick.run.name; } }
  const R = ref && fin && ref.test_set_sha256 === fin.test_set_sha256 ? ref : null;
  const faEv = evs.find(x => x.eval.role === 'field-fa');
  if (faEv && !fin) return fieldFaRun(r, faEv.eval);   // a field-fa run has no detector score: its own page, not NaN tiles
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
  const epDone = v50.length || loss.length || 0;
  // machine numbers use the run window only; the fetched readings include two minutes either side
  const win = samp.filter(x => { const t = Date.parse(x.t); return t >= t0 && t <= t1; });
  const kwh = (() => { const xs = win.filter(x => x.power_w != null); let e = 0; for (let i = 1; i < xs.length; i++) { const dt = Math.min(300, (Date.parse(xs[i].t) - Date.parse(xs[i - 1].t)) / 1000); e += xs[i].power_w * dt; } return xs.length > 1 ? e / 3.6e6 : null; })();
  const hours = (t1 - t0) / 3600e3, trainImgs = c.images?.train || dataset?.card?.splits?.images?.train || fin?.indicators?.train_images || model?.card?.eval?.indicators?.train_images || null;
  const ips = trainImgs && epMin ? trainImgs / (epMin * 60) : null;
  const plateau = best && last ? best[1] - last[1] : null, gain3 = v50.length > 3 ? v50.at(-1)[1] - v50.at(-4)[1] : null;
  // telemetry charts with epoch ticks
  const ts = samp.map(x => Date.parse(x.t)), tlo = Math.min(...ts), thi = Math.max(...ts);
  const epochBands = steps.filter(k => st[k] * 1000 > tlo && st[k] * 1000 < thi).map(k => ({ x0: st[k] * 1000 - Math.max(4e3, (thi - tlo) / 400), x1: st[k] * 1000 + Math.max(4e3, (thi - tlo) / 400), color: '#5e6762', label: `epoch ${k} logged` }));
  const tchart = (key, name, fmt, col, yhi) => alt(lineChart({ series: [{ name, color: col, pts: samp.filter(x => x[key] != null).map(x => [Date.parse(x.t), x[key]]) }], w: 420, h: 170, ylo: 0, yhi, xfmt: hhmm, yfmt: fmt, area: true, bands: epochBands, gap: 300e3 }), `${name} during the run`);
  const TEL = [['gpu_util', 'GPU busy', v => v.toFixed(0) + '%', C[1], 100], ['power_w', 'GPU board power', v => v.toFixed(0) + ' W', C[4]], ['mem_gb', 'Memory in use (shared with the CPU)', v => v.toFixed(0) + ' GB', C[3]], ['temp_c', 'GPU temperature', v => v.toFixed(0) + '°C', C[5]], ['disk_used_pct', 'Disk used', v => v.toFixed(0) + '%', C[6], 100]];
  const tagged = samp.filter(x => x.run_id === id).length;
  const lossParts = Object.keys(s).filter(k => k.startsWith('train/loss_') && !k.endsWith('_aux')), partName = { 'train/loss_ce': 'class (what it is)', 'train/loss_bbox': 'box position', 'train/loss_giou': 'box overlap' };
  const sigRun = await signBadge(r.summary?.attestation, 'training artefacts'), sigEval = fin ? await signBadge(fin.attestation, 'test score') : '';
  // the three answers
  const q1 = qParent(fin, ref, refName, r), fails = fin ? failSlices(fin, R) : [], q3 = qMachine(r, samp, t0, t1, epDone);
  const failList = !fin ? '<span class="dim">No test score yet.</span>' : fails.length ? `<ol class="fails">${fails.map(f => `<li><b>${esc(f.label)}</b> <span class="dim">${esc(f.kind)}</span><span class="mono"> found ${pct(f.p, 0)}</span> <span class="dim">(95% CI ${pct(f.lo, 0)} to ${pct(f.hi, 0)}, ${fmtN(f.n)} objects)</span>${f.d ? ` <span class="mono" style="color:${sigCol(f.d)}">${f.d[0] > 0 || f.d[1] < 0 ? pts(f.d[2]) + ' pts vs parent' : 'no clear change vs parent'}</span>` : ''}</li>`).join('')}</ol><span class="dim" style="display:block;margin-top:6px">Lowest recall at confidence ${fin.conf ?? ''}. Slices under 30 objects are not ranked. ${SIMB}</span>` : '<span class="dim">No slice with 30 or more objects.</span>';
  const trio = `<div class="trio">
    <section class="q ${q1.cls}" aria-labelledby="q1"><h2 id="q1">Better than its parent?</h2><div class="qa">${q1.word}</div><p>${q1.body}</p></section>
    <section class="q" aria-labelledby="q2"><h2 id="q2">Where does it fail?</h2><div class="qa sm">${fin && fails[0] ? esc(fails[0].label) : '–'}</div>${failList}</section>
    <section class="q ${q3.cls}" aria-labelledby="q3"><h2 id="q3">Did the machine behave?</h2><div class="qa">${q3.word}</div><p>${q3.body}</p></section></div>`;
  const curves = `<div class="grid g12">
    ${panel('s6', 'Validation score per epoch ' + SIMB, `mAP50 (loose), mAP75 and mAP 50 to 95 (strict) on the validation split, not the test split. Best mAP50 ${best ? (+best[1]).toFixed(3) + ' at epoch ' + best[0] : '–'}${plateau != null && plateau > 0.002 ? `; the last epoch is ${(plateau * 100).toFixed(1)} pts below the best, so later epochs did not help` : ''}${gain3 != null ? `; last 3 epochs ${pts(gain3)} pts` : ''}.`,
      alt(lineChart({ series: [{ name: 'mAP50', color: C[2], pts: v50 }, { name: 'mAP75', color: C[1], pts: v75 }, { name: 'mAP 50 to 95', color: C[3], pts: vmap }].filter(x => x.pts.length), xfmt: v => 'ep ' + v, yfmt: v => v.toFixed(2), h: 210, bands: best ? [{ x0: best[0] - 0.15, x1: best[0] + 0.15, color: '#9fd8b8', label: 'best epoch ' + best[0] }] : [] }), 'Validation mAP per epoch'))}
    ${panel('s6', 'Training loss', 'How wrong the model still is on its training images (the sum of its parts). It should fall, then flatten. Not comparable between runs with different settings.', alt(lineChart({ series: [{ name: 'total', color: C[0], pts: loss }, ...lossParts.map((k, i) => ({ name: partName[k] || k.replace('train/', ''), color: C[i + 3], pts: s[k], dash: true }))].filter(x => x.pts?.length), xfmt: v => 'ep ' + v, yfmt: v => v.toFixed(2), h: 210 }), 'Training loss per epoch'))}
    ${panel('s6', 'Minutes per epoch', 'Wall time of each epoch including its validation pass. A jump usually means the machine was shared or data loading slowed.', alt(lineChart({ series: [{ name: 'minutes', color: C[5], pts: perEp }], xfmt: v => 'ep ' + v, yfmt: v => v.toFixed(1), h: 170, ylo: 0, area: true }), 'Minutes per epoch'))}
    ${panel('s6', 'Learning rate', 'Step size per epoch (the head and the backbone can differ).', alt(lineChart({ series: [{ name: 'lr', color: C[1], pts: s['train/lr'] || [] }, { name: 'lr min', color: C[6], pts: s['train/lr_min'] || [], dash: true }].filter(x => x.pts.length), xfmt: v => 'ep ' + v, yfmt: v => v.toExponential(0), h: 170 }), 'Learning rate per epoch'))}</div>`;
  const avgOf = k => win.some(x => x[k] != null) ? sum(win.filter(x => x[k] != null).map(x => x[k])) / win.filter(x => x[k] != null).length : null, maxOf = k => win.some(x => x[k] != null) ? Math.max(...win.filter(x => x[k] != null).map(x => x[k])) : null;
  const facts = [['epochs done', `${epDone} of ${c.epochs ?? '?'}`], ['per epoch (last 3)', epMin ? epMin.toFixed(1) + ' min' : '–'], ['training images per second', ips ? ips.toFixed(1) + ' (includes the validation pass)' : '–'], ['wall time', hours.toFixed(2) + ' h on one GPU'], ['energy', kwh != null ? kwh.toFixed(3) + ' kWh, GPU board only' : '–'], ['average power', avgOf('power_w') != null ? avgOf('power_w').toFixed(1) + ' W' : '–'], ['peak temperature', maxOf('temp_c') != null ? maxOf('temp_c') + '°C' : '–'], ['peak memory', maxOf('mem_gb') != null ? maxOf('mem_gb').toFixed(1) + ' GB' : '–']];
  const machine = `${panel('s12', 'Time budget', 'Elapsed time against the cap. When the cap hits, training stops cleanly and the best checkpoint so far is scored.', capBar(r, epMin) || '<div class="empty">No time cap or epoch timing for this run</div>', c.max_minutes ? c.max_minutes + ' min cap' : '')}
    <div class="panel s12" style="margin-top:14px"><div class="hd"><h2>Machine during this run</h2><span class="mono">${samp.length} readings · ${tagged ? tagged + ' tagged with this run' : 'matched by machine and time window'}</span></div><p class="how">Readings about every 40 s while the run was going; times are your local clock. Thin light lines mark when each epoch was logged.${samp.length ? '' : ' None in this window: load is only recorded while quickstart.sh runs with the token.'}</p>
    <div class="grid g12" style="gap:12px">${TEL.map(([k, n, f, col, yhi]) => `<div class="s4"><div class="mono mut" style="font-size:12.5px;margin-bottom:4px">${n}</div>${tchart(k, n, f, col, yhi)}</div>`).join('')}<div class="s4"><div class="mono mut" style="font-size:12.5px;margin-bottom:4px">Run facts</div><dl class="kv">${facts.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl></div></div></div>`;
  const supPanel = sup.length ? panel('s12', 'Superseded score', 'An earlier score of this run, replaced after the scoring code was corrected. Kept for the record; the score above is the one that counts.', `<div class="mono">${sup.map(x => `mAP50 ${(+x.eval.map50).toFixed(3)} (scorer v${x.eval.scorer?.version || 1}) replaced by ${(+x.eval.superseded_by.map50).toFixed(3)} (scorer v${x.eval.superseded_by.scorer_version}), ${esc(String(x.eval.superseded_by.at || '').slice(0, 10))}`).join('<br>')}</div>`) : '';
  const arch = await archPanel(r, model, dataset, chain);
  const noScore = panel('s12', 'Test score ' + SIMB, 'Scored on the held-out test split when training ends (per class, per camera profile and lens height with 95% intervals, robustness, calibration, range, energy).', `<div class="empty">${r.status === 'running' ? 'Appears a few minutes after training ends.' : 'No test score posted for this run yet.'}</div>`);
  const pend = fin ? pendingTag(fin) : '';
  return `<a class="back" href="#/runs">&larr; Runs</a><div class="eb">${esc(r.kind)} run · ${esc(r.id)}</div><h1>${esc(r.name)} ${labTag(r.summary?.label ? r.summary : r.config)} ${pend} ${sigRun}${sigEval ? ` <span class="dim" style="font-size:12.5px;vertical-align:4px">test</span>${sigEval}` : ''}</h1>
  <p class="sub">${statusEl(disp.key)}${ls === 'stalled' ? ` · no heartbeat for ${rpAge(r.heartbeat_age_s)}` : ''}${runSup ? ` · ${runSup}` : ''} · on <span class="mono">${esc(r.node || '–')}</span> · started ${ago(r.started)} · ${r.ended ? 'took' : 'running for'} ${dur(r.started, r.ended)}${r.parent_id ? ` · fine-tunes <a href="#/run/${esc(r.parent_id)}" style="color:var(--amb)">${esc(chain[1]?.name || r.parent_id)}</a>` : ''}${r.model_id ? ` · model <a href="#/item/model/${encodeURIComponent(r.model_id)}" style="color:var(--amb)">${esc(short(r.model_id))}</a>` : ''} · <a href="#/lab" style="color:var(--amb)">compare models in the Lab &rarr;</a>${c.backfilled ? ' · <span class="dim">posted after training (no live machine tags)</span>' : ''}</p>
  ${pend ? `<p class="hub-note"><b>Provisional score.</b> ${esc(PENDING_WHY)}</p>` : ''}
  ${trio}
  <div class="folds">
  ${fin ? evalDetail(fin, ref, refName) : `<div class="grid g12">${noScore}</div>`}
  ${fin?.corruptions?.by ? fold('Weather and lens effects ' + SIMB + ' ' + ASSB, 'the same test images with fog, lens raindrops and dusk glare', `<div class="grid g12">${corruptionPanel(fin.corruptions)}</div>`) : ''}
  ${fin?.operating_points || r.summary?.edge ? fold('Operating points and speed', 'recall at a false-alarm budget (SIM), latency after export (DGX)', `<div class="grid g12">${opPanel(fin)}${edgePanel(r.summary?.edge)}</div>`) : ''}
  ${faEv ? fold('Field false alarms ' + labTag(faEv.eval), 'alerts per hour on real empty footage, private', `<div class="grid g12">${fieldFaPanel(faEv.eval)}</div>`) : ''}
  ${patrolCurves(r)}
  ${r.summary?.telemetry?.summary ? fold('Simulated sensor telemetry ' + SIMB + ' ' + ASSB, 'detections per sensor, DoA bearings, battery, slip events', telemetryView({ ...r.summary.telemetry.summary, sha256: r.summary.telemetry.sha256 })) : ''}
  ${r.summary?.data_card ? fold('Data card ' + SIMB, 'simulator build, dataset version, sites and seeds, camera profiles, streams', `<div class="grid g12">${dataCardPanel(r.summary.data_card, r.summary.telemetry)}</div>`) : ''}
  ${fold('Learning curves ' + SIMB, 'validation score, loss, time per epoch, learning rate', curves)}
  ${fold('Machine and time budget', 'GPU, power, memory, temperature, time against the cap', machine)}
  ${fold('Model, data and lineage ' + SIMB, 'architecture, split counts, parent chain', `<div class="grid g12">${arch}</div>`)}
  ${fold('Settings', 'exactly what this run used', `<pre>${esc(JSON.stringify(c, null, 2))}</pre>`)}
  ${supPanel ? fold('Superseded scores', 'kept for the record', `<div class="grid g12">${supPanel}</div>`) : ''}
  </div>`;
}


// ---------- scorecard: dot-and-whisker rows, the same grammar as the Evidence page (dot = value, whisker =
// 95% interval, tall tick = baseline). A row is coloured better/worse only when its interval clears the baseline.
const scLower = n => /lower is better|time to detect|stuck|stranded|false al|error|latency|\bms\b|gap|over the best|difference/i.test(n);
function scoreRowsVisual(rows) {
  const share = r => typeof r.value === 'number' && r.value >= 0 && r.value <= 1 && (!r.ci95 || r.ci95[1] <= 1) && (r.before == null || (r.before >= 0 && r.before <= 1)) && !/difference|per km|per h|per 6 h|per rover|median s|deg|ms/i.test(r.name);
  const fmt = (r, v) => { if (typeof v !== 'number') return v == null ? '–' : String(v); if (share(r)) return Math.round(v * 1000) / 10 + '%'; const a = Math.abs(v); return a >= 1000 ? Math.round(v).toLocaleString('en-GB') : a >= 100 ? v.toFixed(0) : a >= 10 ? v.toFixed(1) : a >= 1 ? v.toFixed(2) : v.toFixed(3); };
  const verdict = r => {
    if (typeof r.value !== 'number') return { k: 'none', t: 'not measured' };
    const lo = r.ci95?.[0], hi = r.ci95?.[1], low = scLower(r.name);
    if (/difference/i.test(r.name) && r.ci95) return hi < 0 ? { k: 'up', t: 'better, interval clear of zero' } : lo > 0 ? { k: 'down', t: 'worse, interval clear of zero' } : { k: 'flat', t: 'no clear difference' };
    if (r.before == null) return { k: 'only', t: r.ci95 ? 'measured, no baseline' : 'measured once, no interval' };
    if (!r.ci95) return { k: 'flat', t: (low ? r.value < r.before : r.value > r.before) ? 'ahead, no interval to test it' : 'behind, no interval to test it' };
    const above = lo > r.before, below = hi < r.before;
    if (!above && !below) return { k: 'flat', t: 'no clear difference' };
    return (low ? below : above) ? { k: 'up', t: 'better, interval clears the baseline' } : { k: 'down', t: 'worse, interval clears the baseline' };
  };
  return `<div class="ev-head"><span>claim</span><span>value, 95% interval, baseline</span><span>value</span><span>baseline</span><span>sample</span><span>source</span><span>what it shows</span></div>` + rows.map(r => {
    const V = verdict(r), W = 260, H = 28, pad = 6, sh = share(r);
    const nums = [r.value, r.before, ...(r.ci95 || [])].filter(x => typeof x === 'number');
    let lo = sh ? 0 : Math.min(0, ...nums), hi = sh ? 1 : Math.max(...nums, 0) * 1.12 || 1; if (hi === lo) hi = lo + 1;
    const X = v => pad + (v - lo) / (hi - lo) * (W - 2 * pad);
    let g = `<line x1="${pad}" x2="${W - pad}" y1="${H / 2}" y2="${H / 2}" class="ev-axis"/>`;
    if (/difference/i.test(r.name) && lo < 0) g += `<line x1="${X(0)}" x2="${X(0)}" y1="4" y2="${H - 4}" class="ev-zero"/>`;
    if (r.ci95) g += `<line x1="${X(r.ci95[0])}" x2="${X(r.ci95[1])}" y1="${H / 2}" y2="${H / 2}" class="ev-ci ${V.k}"/><line x1="${X(r.ci95[0])}" x2="${X(r.ci95[0])}" y1="${H / 2 - 5}" y2="${H / 2 + 5}" class="ev-ci ${V.k}"/><line x1="${X(r.ci95[1])}" x2="${X(r.ci95[1])}" y1="${H / 2 - 5}" y2="${H / 2 + 5}" class="ev-ci ${V.k}"/>`;
    if (typeof r.before === 'number') g += `<line x1="${X(r.before)}" x2="${X(r.before)}" y1="3" y2="${H - 3}" class="ev-base"/>`;
    if (typeof r.value === 'number') g += `<circle cx="${X(r.value)}" cy="${H / 2}" r="5" class="ev-dot ${V.k}"/>`;
    const svg = typeof r.value === 'number' ? `<svg viewBox="0 0 ${W} ${H}" class="ev-svg" role="img" aria-label="${esc(r.name)}: ${fmt(r, r.value)}${r.ci95 ? `, 95% interval ${fmt(r, r.ci95[0])} to ${fmt(r, r.ci95[1])}` : ''}${r.before != null ? `, baseline ${fmt(r, r.before)}` : ''}">${g}</svg>` : `<span class="ev-gap">${esc((r.note || 'no number yet').slice(0, 90))}</span>`;
    const src = r.label || 'SIM';
    const extra = r.p95 != null ? ` <small>p95 ${num(r.p95)} ms · ${fmtN(r.fps)} fps</small>` : '';
    return `<div class="ev-row" data-tip="${esc([V.t, r.before_name ? 'baseline: ' + r.before_name : '', r.note || ''].filter(Boolean).join(' · '))}">
      <span class="ev-name">${esc(r.name)}</span>${svg}
      <span class="ev-val">${fmt(r, r.value)}${extra}${r.ci95 ? `<small>${fmt(r, r.ci95[0])} to ${fmt(r, r.ci95[1])}</small>` : ''}</span>
      <span class="ev-base-t">${r.before != null ? `${fmt(r, r.before)}<small>${esc(r.before_name || 'previous best')}</small>` : ''}</span>
      <span class="ev-n">${r.n != null ? 'n ' + Number(r.n).toLocaleString('en-GB') : ''}</span>
      <span class="ev-src s-${String(src).toLowerCase()}" title="${esc({ FIELD: 'measured on the robot', SIM: 'simulated', DGX: 'measured on the GPU machine', ASSUMED: 'a value we chose' }[src] || '')}">${esc(src)}</span>
      <span class="ev-v ${V.k}">${esc(V.t)}</span></div>`;
  }).join('');
}
function scorecardTable(sc) {
  if (!sc?.layers?.length) return '<div class="empty">The scorecard is written when the run posts (last stage).</div>';
  return sc.layers.map(L => `<div class="layer"><h3>${esc(L.layer)}</h3>${L.note ? `<p class="how">${esc(L.note)}${L.test_set_sha256 ? ` · test set <span class="mono">${esc(L.test_set_sha256.slice(0, 12))}</span>` : ''}${L.before_from ? ` · before = ${esc(typeof L.before_from === 'object' ? `${L.before_from.file || ''} (mAP50 ${L.before_from.map50 ?? '–'})` : L.before_from)}` : ''}</p>` : ''}
    ${L.rows?.length ? scoreRowsVisual(L.rows) : '<p class="dim">Nothing measured in this layer yet.</p>'}
    ${L.param_sources ? `<details class="fold"><summary><span>Where each patrol sensor value came from</span><em>fed from the detector vs assumed</em></summary><div class="fb"><dl class="kv">${Object.entries(L.param_sources).filter(([k]) => !k.startsWith('_')).map(([k, v]) => `<dt>${esc(k)}</dt><dd style="white-space:normal">${esc(v)}</dd>`).join('')}</dl></div></details>` : ''}</div>`).join('');
}
function opPanel(ev) {   // recall at a fixed false-positive budget, from gym/detscore.operating_points: the curve, not the table
  const op = ev?.operating_points; if (!op?.by_class) return '';
  return panel('s12', 'Recall at a fixed false-alarm budget ' + SIMB, esc(op.metric || '') + '. Bars: 95% Clopper-Pearson intervals. Synthetic frames only; field false alarms are measured separately on real footage.', (typeof opCurve === 'function' ? opCurve(op) : '') + `<p class="how" style="margin-top:10px"><b>False alarms per hour: not measurable from this score.</b> The scorer stores false alarms per image and per condition, but per hour needs hours of empty patrol footage, the alert rule (for example 2 detections in 5 frames), and the patrol frame rate — none of which this eval records. False alarms per hour on real footage are measured by gym/field_fa.py and shown on its own (private) field-fa run page; patrol false alerts per rover-hour are on the patrol run page; audio false alarms per hour are on the hearing run page.</p>`);
}
function fieldFaPanel(ev) {   // a field-fa eval (gym/field_fa.py, posted by post_run.py --field-fa): alerts per hour on real footage
  const models = ev.models || [];
  if (!models.length) return '<div class="empty">No model was scored on this footage.</div>';
  const rule = ev.alert_rule, hours = ev.hours;
  const head = `<p class="how">${hours != null ? `<b>${(+hours).toFixed(2)} h</b> of real footage in ${ev.clips ?? '–'} clips` : 'Real footage'} · alert = ${rule ? `${rule.k} detections in ${rule.n} ${esc(rule.unit || 'consecutive frames')}` : 'alert rule not recorded'}${ev.absent?.length ? ` · classes absent from the footage (every alert on them is a false alarm): ${ev.absent.map(x => esc(String(x).replace('_', ' '))).join(', ')}` : ''}. No labels: only absent classes give false-alarm numbers; the rest are detection rates.</p>`;
  const perModel = models.map(m => {
    const rows = Object.entries(m.classes || {}).map(([c, r]) => {
      const fa = r.false_alarms, ci = fa?.alerts_per_hour_ci95 || r.alerts_per_hour_ci95;
      return { label: c.replace('_', ' ') + (fa ? ' · absent' : ''), a: [fa ? fa.alerts_per_hour : r.alerts_per_hour, ci?.[0], ci?.[1], fa ? fa.alerts : r.alerts],
        note: `${r.alerts ?? '–'} alerts · ${r.detections ?? '–'} detections${fa ? ' · all false alarms' : ' · detection rate, not false alarms'}` };
    }).filter(r => r.a[0] != null).sort((a, b) => (b.a[0] ?? 0) - (a.a[0] ?? 0));
    const hi = Math.max(1, ...rows.flatMap(r => [r.a[2] ?? r.a[0] ?? 0]));
    return panel('s12', `${esc(m.name)} · false alarms per hour ` + '<span class="lab field" title="Measured on field data">FIELD</span>',
      `Thresholds: deployed ${m.deployed_conf ? Object.entries(m.deployed_conf).map(([c, v]) => `${esc(c.replace('_', ' '))} ${v}`).join(', ') : 'default ' + (m.conf_default ?? '')} · median latency ${m.latency_ms_median ?? '–'} ms (${esc(m.latency_label || '')}). Dots with 95% Poisson intervals; hours come from the video frame count and fps, not from kept frames.`,
      rows.length ? alt(forest(rows, { lo: 0, hi, fmt: v => (+v).toFixed(1) + ' /h', names: ['alerts per hour'] }), 'False alarm alerts per hour by class') : '<div class="empty">No classes scored for this model.</div>');
  }).join('');
  const notes = (ev.notes || []).map(n => `<p class="how">${esc(n)}</p>`).join('');
  return head + perModel + notes;
}
async function fieldFaRun(r, ev) {   // a run whose only eval is a field-fa one: no detector score to show, so no NaN tiles
  const sig = await signBadge(ev.attestation, 'field false alarms');
  return `<a class="back" href="#/runs">&larr; Runs</a><div class="eb">eval run · ${esc(r.id)}</div><h1>${esc(r.name)} ${labTag(ev)} ${sig}</h1>
  <p class="sub">${statusEl(typeof runDisplayStatus === 'function' ? runDisplayStatus(r).key : r.status)} · started ${ago(r.started)}${r.ended ? ' · took ' + dur(r.started, r.ended) : ''} · private FIELD run — metrics only, no frames or crops leave the gym machine</p>
  <div class="grid g12">${fieldFaPanel(ev)}</div>
  <div class="folds">${fold('Settings', 'exactly what this run used', `<pre>${esc(JSON.stringify(r.config || {}, null, 2))}</pre>`)}</div>`;
}
function edgePanel(e) {   // speed after export: the latency strip, not the table
  if (!e?.by_input) return '';
  const skipped = Object.entries(e.by_input).flatMap(([res, row]) => Object.entries(row).filter(([, v]) => v.p50_ms == null).map(([k, v]) => `${res} ${k.replace('_', ' ')}: ${v.skipped || v.error || v.latency_error || 'not measured'}`));
  return panel('s12', 'Speed after export ' + DGXB, esc(e.latency_label || 'DGX GPU, not the robot computer') + '. Dot: p50; bar: p50 to p95; tick: mean; the line is a 30 fps budget. The robot computer was not touched; its latency is unknown until measured there.', (typeof latencyStrip === 'function' ? latencyStrip(e) : '') + (skipped.length ? `<p class="how" style="margin-top:10px">Not built or not timed: ${skipped.map(esc).join(' · ')}.</p>` : ''));
}
function patrolCurves(r) {   // patrol policy runs (fsp_patrol/train.py): per-iteration curves, sensor values partly assumed
  const s = r.series || {}; if (!s.detect_rate?.length) return '';
  const k = [['detect_rate', 'intruders detected (share)', C[2], v => pct(v, 0)], ['false_alerts_per_h', 'false alerts per rover-hour', C[4], v => v.toFixed(1)], ['reward', 'episode reward', C[0], v => fmtN(v)], ['stale_share', 'fence share gone stale', C[1], v => pct(v, 0)]];
  return fold('Patrol curves ' + SIMB + ' ' + ASSB, 'per training iteration; sensor values assumed unless fed from a detector', `<div class="grid g12">${k.filter(([x]) => s[x]?.length).map(([x, n, col, f]) => panel('s6', n, '', alt(lineChart({ series: [{ name: n, color: col, pts: s[x] }], xfmt: v => 'it ' + v, yfmt: f, h: 190 }), n + ' per iteration'))).join('')}</div>`, true);
}

// ---------- data card and simulated telemetry (gym/datacard.py, fsp_patrol/telemetry.py)
const ONLY_CAMERA = 'The detector trains and is tested on camera frames only. Mics (direction of arrival), radar, lidar, IMU, battery and comms exist only in the patrol sim, as behavioural models with assumed numbers until field logs replace them.';
const short12 = x => x ? `<span class="mono">${esc(String(x).slice(0, 12))}</span>` : '<span class="dim">not recorded</span>';
function dataCardPanel(dc, tel) {
  if (!dc) return '';
  const det = dc.detector || (dc.dataset ? dc : null), pat = dc.patrol || (dc.patrol_sites ? dc : null), code = dc.code || det?.code || {};
  const kv = rows => `<dl class="kv">${rows.filter(r => r[1] != null && r[1] !== '').map(([k, v]) => `<dt>${k}</dt><dd style="white-space:normal">${v}</dd>`).join('')}</dl>`;
  const detRows = det ? [
    ['dataset', `${esc(det.dataset?.id || '–')} · version ${short12(det.dataset?.version)}`],
    ['images', det.dataset?.images ? Object.entries(det.dataset.images).map(([s, n]) => `${esc(s)} ${fmtN(n)}`).join(' · ') : null],
    ['simulator', `${esc(det.simulator?.renderer || '')} · generation ${esc((det.simulator?.sim_gen || []).join(', ') || '–')} · build ${det.simulator?.build_sha256 ? det.simulator.build_sha256.map(short12).join(', ') : `<span class="dim">${esc(det.simulator?.note || 'not recorded')}</span>`}`],
    ['scenarios (sites)', Object.entries(det.scenarios || {}).map(([s, n]) => `${esc(s)} ${n}`).join(' · ') || null],
    ['seeds', Object.entries(det.seeds || {}).map(([s, r]) => `${esc(s)}: <span class="mono">${esc(r)}</span>`).join(' · ') || null],
    ['camera profiles', `${Object.entries(det.camera_profiles || {}).map(([p, n]) => `${esc(p)} ${fmtN(n)}`).join(' · ') || '–'} · profiles file ${short12(det.camera_profiles_sha256)}`],
    ['test set', short12(det.test_set_sha256)],
    ['detector input', esc(det.detector_input || 'camera RGB only')]] : [];
  const streams = { ...(det?.streams || {}), ...(pat?.streams || tel?.streams || {}) };
  const params = tel?.params || {};
  const srcOf = k => { const hit = Object.entries(params).filter(([p]) => p.startsWith(k + '.')).map(([, v]) => v.source); return hit.length ? [...new Set(hit.map(s => /^SIM detector/.test(s) ? 'SIM detector' : s))].join(', ') : (k === 'camera' && det ? 'SIM frames' : 'assumed'); };
  const sFlow = Object.keys(streams).length ? `<div class="sflow" role="img" aria-label="Data streams: camera frames feed the detector; every other stream feeds only the patrol simulator as a behavioural model">${Object.entries(streams).map(([k, v]) => { const feeds = k === 'camera'; return `<div class="sf-row"><span class="sf-stream"><b>${esc(k)}</b><small>${esc(v.type)}</small><em>${esc(v.use || v.model || '')}</em></span><span class="sf-arrow" aria-hidden="true">→</span><span class="sf-target${feeds ? ' det' : ''}">${feeds ? 'detector' : 'patrol sim only'}<small>${feeds ? 'trains and is tested on it' : esc(srcOf(k))}</small></span></div>`; }).join('')}</div>` : '';
  const patRows = pat ? [
    ['patrol sites', `train: ${esc(pat.patrol_sites?.train || '–')} · eval: ${esc(pat.patrol_sites?.eval || '–')}${pat.patrol_sites?.telemetry ? ` · telemetry: ${esc(pat.patrol_sites.telemetry.join(', '))}` : ''}`],
    ['site generator', esc(pat.generator || '')],
    ['rovers and kit', `${esc(pat.rovers ?? '')} · ${esc((pat.kit || []).join(', '))} + IMU, odometry, battery, comms`],
    ['telemetry stream', pat.telemetry?.schema ? `<span class="mono">${esc(pat.telemetry.schema)}</span> · ${fmtN(pat.telemetry.events)} events · sha256 ${short12(pat.telemetry.sha256)} (in the signed patrol manifest)` : null],
    ['sensor values', pat.param_sources ? Object.entries(pat.param_sources).filter(([k]) => !k.startsWith('_')).map(([k, v]) => `${esc(k)}: <span class="dim">${esc(v)}</span>`).join('<br>') : null]] : [];
  const codeRows = [['gym bundle', code.gym_bundle_sha256 ? short12(code.gym_bundle_sha256) : null], ['code commit', code.git_commit ? short12(code.git_commit) : null]];
  return panel('s12', 'Data card ' + SIMB, esc(ONLY_CAMERA), `${kv([...detRows, ...patRows, ...codeRows])}${sFlow ? `<h3 style="font-size:13.5px;margin:14px 0 6px">Streams</h3>${sFlow}` : ''}`);
}
function telemetryView(t) {
  if (!t?.hits_per_bin) return '';
  const bh = t.bin_h || 0.5, xs = n => Array.from({ length: n }, (_, i) => i * bh);
  const small = Object.keys(t.hits_per_bin).map(k => { const h = t.hits_per_bin[k], f = t.false_alerts_per_bin?.[k] || [], x = xs(h.length);
    return `<div class="s3"><div class="mono mut" style="font-size:12.5px;margin-bottom:4px">${esc(k)}</div>${alt(lineChart({ series: [{ name: 'real intruder hits', color: C[2], pts: h.map((v, i) => [x[i], v]) }, { name: 'false alerts', color: C[4], pts: f.map((v, i) => [x[i], v]), dash: true }], w: 300, h: 150, ylo: 0, xfmt: v => v + ' h', yfmt: v => v.toFixed(0) }), `${k}: hits and false alerts per ${bh} h`)}</div>`; }).join('');
  const doa = (t.doa || []).map(([h, b, e]) => ({ x: h, y: e, r: 3, color: C[1], tip: `${h.toFixed(2)} h · bearing ${b}° · error ${e}°` }));
  const bat = Object.entries(t.battery || {}).map(([r, pts], i) => ({ name: 'rover ' + r, color: C[i % C.length], pts }));
  const slipCol = { slip_caught: C[2], stuck: C[5], stranded: C[4] };
  const slips = (t.slips || []).map(([h, r, ev]) => ({ x: h, y: +r, r: 4, color: slipCol[ev] || C[3], tip: `${ev.replace('_', ' ')} · rover ${r} · ${h.toFixed(2)} h` }));
  const sites = t.sites?.length ? `sites ${t.sites.join(', ')}` : '';
  return `<div class="grid g12">
    ${panel('s12', 'Detections per sensor over time ' + SIMB + ' ' + ASSB, `Per ${bh} h, pooled over ${esc(sites)}. Solid: hits on a real (simulated) intruder; dashed: false alerts. Rates come from assumed sensor values, except camera detection when it is fed from the detector.`, `<div class="grid g12" style="gap:12px">${small}</div>`)}
    ${panel('s6', 'Mic array: direction-of-arrival error ' + SIMB + ' ' + ASSB, `Bearing error of each heard intruder (degrees) over the shift. The error model is Gaussian with an assumed spread of ${esc(t.doa_sigma_deg_assumed)}°. A bearing only: no audio is simulated or stored.`, doa.length ? alt(scatter(doa, { w: 520, h: 220, xlab: 'hours', ylab: 'error °', xfmt: v => v.toFixed(1), yfmt: v => v.toFixed(0) }), 'DoA bearing error over time') : '<div class="empty">No intruder was heard on these sites.</div>')}
    ${panel('s6', 'Battery per rover ' + SIMB + ' ' + ASSB, `Wh over the shift on site ${esc(t.sites?.[0] ?? '')}, capacity ${esc(t.battery_wh)} Wh (assumed). Rises are charging.`, bat.length ? alt(lineChart({ series: bat, w: 520, h: 220, ylo: 0, yhi: t.battery_wh, xfmt: v => v.toFixed(1) + ' h', yfmt: v => v.toFixed(0) }), 'Battery per rover') : '<div class="empty">No data</div>')}
    ${panel('s6', 'IMU slip guard, stuck and stranded ' + SIMB + ' ' + ASSB, 'Each dot is one event by rover and time. Green: a slip the IMU caught; yellow: stuck anyway; red: battery empty away from a charger.', slips.length ? alt(scatter(slips, { w: 520, h: 200, xlab: 'hours', ylab: 'rover', xfmt: v => v.toFixed(1), yfmt: v => Number.isInteger(+(+v).toFixed(6)) ? String(Math.round(v)) : '' }), 'Slip, stuck and stranded events') : '<div class="empty">No slip, stuck or stranded events.</div>')}
    ${panel('s6', 'Odometry and comms ' + SIMB + ' ' + ASSB, 'Distance driven per rover on the first site, and the share of decisions on LTE vs the LoRa fallback (a 2-state assumed model).', `<dl class="kv">${Object.entries(t.odometry_km || {}).map(([r, km]) => `<dt>rover ${esc(r)}</dt><dd>${esc(km)} km</dd>`).join('')}${Object.entries(t.comms_share || {}).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${pct(v, 0)}</dd>`).join('')}${t.sha256 ? `<dt>stream</dt><dd class="mono">${esc(t.schema || '')} · ${esc(String(t.sha256).slice(0, 12))}</dd>` : ''}</dl>`)}
  </div>`;
}

// ---------- scenario families, curriculum and the advanced charts of a full run (fsp_patrol/scenarios.py)
function boxes(rows, { w = 560, fmt = v => v.toFixed(0), unit = '' } = {}) {   // one horizontal box per row: min, q1, median, q3, max
  if (MOB()) w = Math.min(w, MW());
  rows = rows.filter(r => r.vals?.length); if (!rows.length) return '<div class="empty">No detections yet</div>';
  const q = (a, p) => { const s = [...a].sort((x, y) => x - y), i = (s.length - 1) * p, lo = Math.floor(i); return s[lo] + (s[Math.ceil(i)] - s[lo]) * (i - lo); };
  const lw = 190, bh = 26, hi = Math.max(...rows.flatMap(r => r.vals)), X = scale(0, hi || 1, lw, w - 16); let g = '';
  rows.forEach((r, i) => { const y = i * (bh + 10) + 6, [a, b, m, c, d] = [0, .25, .5, .75, 1].map(p => q(r.vals, p));
    g += `<text x="${lw - 8}" y="${y + bh / 2 + 4}" text-anchor="end">${esc(r.label)}</text><line x1="${X(a)}" x2="${X(d)}" y1="${y + bh / 2}" y2="${y + bh / 2}" stroke="var(--mut)"/>
      <rect x="${X(b)}" y="${y + 3}" width="${Math.max(2, X(c) - X(b))}" height="${bh - 6}" rx="3" fill="${C[1]}" fill-opacity=".3" stroke="${C[1]}" data-tip="${esc(r.label)}: median ${esc(fmt(m))}${unit}, middle half ${esc(fmt(b))} to ${esc(fmt(c))}${unit}, n=${r.vals.length}"/>
      <line x1="${X(m)}" x2="${X(m)}" y1="${y + 2}" y2="${y + bh - 2}" stroke="var(--ink)" stroke-width="2"/><text x="${X(d) + 6}" y="${y + bh / 2 + 4}" style="fill:var(--mut)">n=${r.vals.length}</text>`; });
  for (const v of ticks(0, hi || 1, 5)) g += `<text x="${X(v)}" y="${rows.length * (bh + 10) + 18}" text-anchor="middle">${esc(fmt(v))}${unit}</text>`;
  return `<svg class="ch" viewBox="0 0 ${w} ${rows.length * (bh + 10) + 26}">${g}</svg>`;
}
function spider(axes, { size = 340, series = [] } = {}) {   // axes: [{name}], series: [{name, color, vals: [0..1 or null]}]
  const n = axes.length; if (n < 3) return '<div class="empty">Needs at least three measured indicators</div>';
  const cx = size / 2 + 130, cy = size / 2 + 10, R = size / 2 - 30, pt = (i, v) => [cx + R * v * Math.sin(2 * Math.PI * i / n), cy - R * v * Math.cos(2 * Math.PI * i / n)];
  let g = [0.25, 0.5, 0.75, 1].map(r => `<polygon points="${axes.map((_, i) => pt(i, r).join(',')).join(' ')}" fill="none" stroke="var(--line2)"/>`).join('');
  axes.forEach((a, i) => { const [x, y] = pt(i, 1.13); g += `<line x1="${cx}" y1="${cy}" x2="${pt(i, 1)[0]}" y2="${pt(i, 1)[1]}" stroke="var(--line2)"/><text x="${x}" y="${y + 4}" text-anchor="${x < cx - 5 ? 'end' : x > cx + 5 ? 'start' : 'middle'}">${esc(a.name)}</text>`; });
  series.forEach(s => { const ps = s.vals.map((v, i) => pt(i, v ?? 0)); g += `<polygon points="${ps.map(p => p.join(',')).join(' ')}" fill="${s.color}" fill-opacity=".18" stroke="${s.color}" stroke-width="2" ${s.dash ? 'stroke-dasharray="5 4"' : ''}/>` + ps.map((p, i) => s.vals[i] == null ? '' : `<circle cx="${p[0]}" cy="${p[1]}" r="4" fill="${s.color}" data-tip="${esc(s.name)} · ${esc(axes[i].name)}: ${(s.vals[i] * 100).toFixed(0)}%"/>`).join(''); });
  return `<svg class="ch" viewBox="0 0 ${size + 260} ${size + 20}">${g}</svg>` + legend(series.map(s => [s.name, s.color]));
}
function siteMap(m, stale, tracks, { w = 520 } = {}) {   // obstacles, fence segments coloured by staleness, key spots, docks, rover tracks
  if (!m?.obst) return '<div class="empty">No site map yet</div>';
  if (MOB()) w = Math.min(w, MW());
  const G = m.grid, k = w / G; let g = '';
  m.obst.forEach((row, y) => { for (let x = 0; x < row.length; x++) if (row[x] === '#' && x > 1 && y > 1 && x < G - 2 && y < G - 2) g += `<rect x="${x * k}" y="${y * k}" width="${k + .3}" height="${k + .3}" fill="var(--line2)"/>`; });
  g += `<rect x="${1.5 * k}" y="${1.5 * k}" width="${(G - 3) * k}" height="${(G - 3) * k}" fill="none" stroke="var(--mut)" stroke-dasharray="3 3"/>`;
  Object.values(tracks || {}).forEach((t, i) => { g += `<polyline points="${t.map(([x, y]) => `${(x + .5) * k},${(y + .5) * k}`).join(' ')}" fill="none" stroke="${C[(i + 1) % C.length]}" stroke-width="1.6" stroke-opacity=".75"/>`; });
  const mx = 15; (m.segs || []).forEach(([x, y], i) => { const v = Math.min(1, (stale?.[i] ?? 0) / mx); g += `<circle cx="${(x + .5) * k}" cy="${(y + .5) * k}" r="${k * 0.75}" fill="rgb(${Math.round(79 + 176 * v)},${Math.round(208 - 118 * v)},${Math.round(127 - 53 * v)})" data-tip="fence segment ${i}: ${stale?.[i] ?? '–'} min since seen"/>`; });
  (m.keys || []).forEach(([x, y], i) => { const X = (x + .5) * k, Y = (y + .5) * k, r = k * 1.4; g += `<polygon points="${X},${Y - r} ${X + r},${Y} ${X},${Y + r} ${X - r},${Y}" fill="#f2b04d" stroke="#eceee9" data-tip="key spot ${i + 1}"/>`; });
  (m.docks || []).forEach(([x, y]) => { g += `<rect x="${(x - .6) * k}" y="${(y - .6) * k}" width="${k * 2.2}" height="${k * 2.2}" fill="#9fd8b8" stroke="#eceee9" data-tip="dock"/>`; });
  return `<svg class="ch" viewBox="0 0 ${w} ${w}">${g}</svg>` + legend([['fence seen recently', '#9fd8b8'], ['fence stale 15 min+', '#ff8a7a'], ['key spot', '#f2b04d'], ['dock', '#9fd8b8'], ...Object.keys(tracks || {}).map((r, i) => ['rover ' + r + ' track', C[(i + 1) % C.length]])]);
}
function staleStrip(stale, { w = 520 } = {}) {   // fence segments (rows) x time (columns), colour = minutes since seen
  if (!stale?.length) return '';
  if (MOB()) w = Math.min(w, MW());
  const nS = stale[0][1].length, cw = (w - 40) / stale.length, rh = Math.max(3, Math.min(6, 180 / nS)); let g = '';
  stale.forEach(([h, v], j) => v.forEach((m, i) => { const t = Math.min(1, m / 15); g += `<rect x="${40 + j * cw}" y="${14 + i * rh}" width="${cw + .3}" height="${rh + .3}" fill="rgb(${Math.round(79 + 176 * t)},${Math.round(208 - 118 * t)},${Math.round(127 - 53 * t)})" data-tip="${h} h · segment ${i}: ${m} min"/>`; }));
  g += `<text x="40" y="10">fence segments (rows) over the shift</text><text x="40" y="${nS * rh + 28}">0 h</text><text x="${w}" y="${nS * rh + 28}" text-anchor="end">${stale.at(-1)[0]} h</text>`;
  return `<svg class="ch" style="margin-top:12px" viewBox="0 0 ${w} ${nS * rh + 34}">${g}</svg>`;
}
const PRESENT_KEY = 'hj-present';
function togglePresent() { document.body.classList.toggle('present'); try { localStorage.setItem(PRESENT_KEY, document.body.classList.contains('present') ? '1' : ''); } catch { } }
// presenter mode has no switch on the page any more: clear a flag an older version may have left, which enlarged every page
try { localStorage.removeItem(PRESENT_KEY); } catch { }
function familyCards(scn, ps) {
  const fam = scn?.families || FAMILY_FALLBACK, live = f => (ps?.['suite/' + f] || []);
  return `<div class="fams">${Object.entries(fam).map(([f, m]) => { const L = scn?.learned?.[f], B = scn?.ground_station?.[f], lv = live(f), last = lv.at(-1);
    const lb = f === 'low_battery', fmt = v => v == null ? '–' : lb ? (v / 60).toFixed(0) + ' min' : pct(v, 0);
    const val = L ? `${fmt(L.value)}${L.ci95 ? ` <span class="dim">(${pct(L.ci95[0], 0)} to ${pct(L.ci95[1], 0)})</span>` : lb && L.pass_ci95 ? ` <span class="dim">pass ${pct(L.pass_share, 0)} of episodes</span>` : ''}` : last ? `${fmt(last[1])} <span class="dim">live, quick check (2 episodes)</span>` : '<span class="dim">waiting for the first check</span>';
    const met = scn?.pass ? (scn.pass[f] ? '<span class="lab ok-t">target met</span>' : '<span class="lab warn">target not met</span>') : '';
    return `<section class="fam" aria-label="${esc(m.title)}"><h3>${esc(m.title)} ${SIMB} ${ASSB}</h3><p><b>What happens.</b> ${esc(m.what)}</p><p><b>What it tests.</b> ${esc(m.tests)}</p>
      <p><b>Metric.</b> ${esc(m.metric)} · <b>Target</b>: ${esc(m.pass_bar.replace(/\s*\(target\)\s*$/, ''))}</p><div class="fv">${val}</div>${B ? `<div class="dim">ground-station rule: ${fmt(B.value)}</div>` : ''}${met}${lv.length > 1 ? spark(lv, C[2], 220, 34) : ''}</section>`; }).join('')}</div>`;
}
const FAMILY_FALLBACK = {"unseen_layout": {"title": "Unseen layout", "what": "A site layout the policy has never seen: new buildings, internal fences with gaps, docks and key spots.", "tests": "Whether the policy learned general patrol habits instead of memorising maps.", "metric": "intruders detected (share)", "pass_bar": "at least the ground-station rule on the same seeds (target)"}, "weather": {"title": "Weather degradation", "what": "Rain for two hours lowers camera and lidar detection; gusty wind raises mic false alarms.", "tests": "Leaning on the sensors that still work and not drowning the operator in false alerts.", "metric": "intruders detected (share)", "pass_bar": "at least the ground-station rule on the same seeds (target)"}, "sensor_fault": {"title": "Sensor fault", "what": "Mid-shift one rover's camera goes blind and another rover's battery drains 2.5x faster than expected.", "tests": "Covering for a degraded teammate and getting home before the battery runs out.", "metric": "intruders detected (share)", "pass_bar": "at least the ground-station rule, and no rover stranded (target)"}, "comms_loss": {"title": "Comms loss", "what": "For two hours the link drops: an alert reaches the other rovers only if its message gets through (random packet loss).", "tests": "Acting on what each rover senses itself when alerts are not shared.", "metric": "intruders detected (share)", "pass_bar": "at least the ground-station rule on the same seeds (target)"}, "distraction": {"title": "Distraction", "what": "A loud cue on one fence (nothing there) while a quiet person approaches a key spot elsewhere.", "tests": "Checking the cue without abandoning the protected key spots.", "metric": "key-spot intruder caught (share of episodes)", "pass_bar": "at least the ground-station rule, key spots watched as often (target)"}, "low_battery": {"title": "Low-battery handover", "what": "Three rovers start at 30% battery and the site has one dock.", "tests": "Taking turns at the dock without leaving key spots unwatched.", "metric": "longest key-spot gap, s (lower is better)", "pass_bar": "no rover stranded and no key spot unwatched for more than 15 min (target)"}};   // the six families as defined in fsp_patrol/scenarios.py, shown until the run posts its own copy
async function advancedParts(pat, det, S) {   // the extra charts, keyed so each chapter of the story page can take its own
  const P = pat?.summary || {}, scn = P.scenarios, sc = P.scaling, rc = P.range_curves, ps = pat?.series || {}, tel = P.telemetry?.summary;
  let fin = null; if (det) { const evs = await api(`/evals?run=${encodeURIComponent(det.id)}&full=1`).then(x => x.evals).catch(() => []); fin = (evs.filter(x => !x.eval.superseded_by && x.eval.role === 'final').at(-1) || evs.at(-1))?.eval || null; }
  const out = {};
  // 1-2. efficiency vs coverage frontier, and rover-count scaling
  if (sc?.learned) {
    const pts = [...sc.learned.map(r => ({ x: r.wh_per_km2_h, y: r.coverage, label: String(r.rovers), color: C[2], r: 7, tip: `learned, ${r.rovers} rovers: ${fmtN(r.wh_per_km2_h)} Wh/km²/h, coverage ${pct(r.coverage, 0)}, detected ${pct(r.detect_rate, 0)}` })),
      ...(sc.ground_station || []).map(r => ({ x: r.wh_per_km2_h, y: r.coverage, label: String(r.rovers), color: C[4], r: 5, tip: `ground-station rule, ${r.rovers} rovers: ${fmtN(r.wh_per_km2_h)} Wh/km²/h, coverage ${pct(r.coverage, 0)}` }))];
    out.frontier = (panel('s6', 'Efficiency vs coverage ' + SIMB + ' ' + ASSB, 'Energy per km² of site per hour against the share of fence seen in the last 15 min, for 1 to 5 rovers (the number by each dot). Up and left is better. Green: learned policy; orange: ground-station rule.', alt(scatter(pts, { w: 560, h: 280, xlab: 'Wh per km² per hour', ylab: 'coverage', yfmt: v => pct(v, 0) }), 'Energy vs coverage frontier')));
    out.scaling = (panel('s6', 'More rovers: detection and coverage ' + SIMB + ' ' + ASSB, 'Development sites, 1 to 5 rovers. Solid: learned policy; dashed: ground-station rule.', alt(lineChart({ series: [{ name: 'detected (learned)', color: C[2], pts: sc.learned.map(r => [r.rovers, r.detect_rate]) }, { name: 'coverage (learned)', color: C[1], pts: sc.learned.map(r => [r.rovers, r.coverage]) }, { name: 'detected (rule)', color: C[2], dash: true, pts: (sc.ground_station || []).map(r => [r.rovers, r.detect_rate]) }, { name: 'coverage (rule)', color: C[1], dash: true, pts: (sc.ground_station || []).map(r => [r.rovers, r.coverage]) }].filter(s => s.pts.every(p => p[1] != null)), w: 560, h: 260, ylo: 0, yhi: 1, xfmt: v => v + ' rovers', yfmt: v => pct(v, 0) }), 'Detection and coverage vs number of rovers')));
  }
  // 3. efficacy vs distance
  if (rc?.model) {
    const ser = Object.entries(rc.model).map(([k, v], i) => ({ name: `${k} (assumed model, day)`, color: C[(i + 1) % C.length], dash: true, pts: [[0, v.p_day], [v.range_m, v.p_day], [v.range_m + 0.01, 0], [50, 0]] }));
    const mid = { '0-10m': 5, '10-20m': 15, '20-35m': 27.5, '35m+': 42 };
    const camD = {}; (rc.camera_detector || []).forEach(r => { if (r.recall != null && mid[r.band] != null) (camD[r.tod] ||= []).push([mid[r.band], r.recall]); });
    Object.entries(camD).forEach(([tod, pts], i) => ser.push({ name: `camera detector, person, ${tod} (SIM frames)`, color: i ? C[3] : C[0], width: 3, pts: pts.sort((a, b) => a[0] - b[0]) }));
    out.distance = (panel('s6', 'Detection vs distance per sensor ' + SIMB + ' ' + ASSB, 'Dashed: the patrol sim\'s assumed sensor models (probability per look inside range). Solid: the detector\'s measured recall for people by distance band on held-out synthetic frames.', alt(lineChart({ series: ser, w: 560, h: 260, ylo: 0, yhi: 1, xfmt: v => v + ' m', yfmt: v => pct(v, 0) }), 'Detection probability vs range per sensor')));
  }
  // 4. time to detect per family
  if (scn?.learned) out.ttd = (panel('s6', 'Time to detect per scenario family ' + SIMB + ' ' + ASSB, 'Seconds from an intruder arriving to the first sensor hit, learned policy, unseen layouts. Box: middle half; line: median.', alt(boxes(Object.entries(scn.learned).map(([f, v]) => ({ label: scn.families?.[f]?.title || f, vals: v.ttd_s || [] })), { unit: ' s' }), 'Time to detect by scenario family')));
  // 5. coverage heatmap
  if (tel?.map) { const last = tel.stale_min?.at(-1)?.[1]; out.map = (panel('s6', 'Site coverage map ' + SIMB, `Development site ${esc(tel.sites?.[0] ?? '')}: fence segments coloured by minutes since a rover last saw them at the end of the shift, key spots, docks and each rover's track. Below: every segment over the shift.`, alt(siteMap(tel.map, last, tel.tracks), 'Site map with staleness, key spots, docks and rover tracks') + alt(staleStrip(tel.stale_min), 'Fence staleness over time'))); }
  // 6. false alarms vs recall
  const op = fin?.operating_points;
  if (op?.by_class) { const B = op.budgets_fp_per_1k_frames || [1, 5, 10]; const ser = Object.entries(op.by_class).map(([c, v], i) => ({ name: c.replace('_', ' '), color: C[i % C.length], pts: B.map(b => [b, v[String(b)]?.recall]).filter(p => p[1] != null) })).filter(s => s.pts.length);
    out.fa = (panel('s6', 'False alarms vs recall (detector) ' + SIMB, 'Recall per class when the threshold allows 1, 5 or 10 false positives per 1,000 frames without that class. Per hour needs the field frame rate, so it is not converted here.', alt(lineChart({ series: ser, w: 560, h: 260, ylo: 0, yhi: 1, xfmt: v => v + ' / 1k', yfmt: v => pct(v, 0) }), 'Recall vs false positives per 1,000 frames'))); }
  if (scn?.learned) { const pts = Object.entries(scn.learned).map(([f, v], i) => ({ x: v.false_alerts_per_h, y: v.detect_rate ?? 0, label: scn.families?.[f]?.title || f, color: C[i % C.length], r: 7, tip: `${f}: ${v.false_alerts_per_h} false alerts per rover-hour, ${pct(v.detect_rate, 0)} detected` }));
    out.fascatter = (panel('s6', 'Patrol: false alerts vs detection per family ' + SIMB + ' ' + ASSB, 'Each family on unseen layouts. False alerts come from assumed sensor rates, so read the spread between families, not the level.', alt(scatter(pts, { w: 560, h: 260, xlab: 'false alerts per rover-hour', ylab: 'detected', yfmt: v => pct(v, 0) }), 'False alerts vs detection by family'))); }
  // 7. energy per rover
  if (tel?.battery) out.energy = (panel('s6', 'Energy timeline per rover ' + SIMB + ' ' + ASSB, `Battery Wh over a 6 h shift on site ${esc(tel.sites?.[0] ?? '')}; rises are charging at a dock. Capacity and draw are assumed.`, alt(lineChart({ series: Object.entries(tel.battery).map(([r, pts], i) => ({ name: 'rover ' + r, color: C[(i + 1) % C.length], pts })), w: 560, h: 240, ylo: 0, yhi: tel.battery_wh, xfmt: v => v.toFixed(1) + ' h', yfmt: v => v.toFixed(0) }), 'Battery per rover')));
  // 8. detector under weather
  const cor = fin?.corruptions;
  if (cor?.by) out.weather = (corruptionPanel(cor));
  // 9. scorecard spider
  const row = (layer, re) => S.scorecard?.layers?.find(l => l.layer === layer)?.rows?.find(r => re.test(r.name));
  const ax = [['mAP50', row('perception', /^mAP50 \(all/)], ['recall ≤5 FP/1k', (S.scorecard?.layers?.find(l => l.layer === 'perception')?.rows || []).filter(r => /<= 5 FP/.test(r.name)).sort((a, b) => a.value - b.value)[0]], ['intruders detected', row('patrol', /^intruders detected/)], ['fence coverage', row('patrol', /^fence coverage/)],
    ['scenario targets met', scn?.pass ? { value: Object.values(scn.pass).filter(Boolean).length / Object.values(scn.pass).length } : null], ['key spots watched', scn?.learned ? { value: Object.values(scn.learned).reduce((a, v) => a + (v.key_watched_share || 0), 0) / Object.keys(scn.learned).length } : null]].filter(([, r]) => r?.value != null);
  if (ax.length >= 3) out.spider = (panel('s6', 'Scorecard at a glance ' + SIMB, 'Each axis 0 to 100%: detector quality, recall at a fixed false-alarm budget, patrol detection, coverage, scenario targets met and key-spot watching. Dashed: the ground-station rule, drawn only when it has a number on every axis. FIELD and DGX numbers are not on this chart.', alt(spider(ax.map(([n]) => ({ name: n })), { series: [{ name: 'this run', color: C[2], vals: ax.map(([, r]) => r.value) }, { name: 'ground-station rule', color: C[4], dash: true, vals: ax.map(([, r]) => r.before ?? null) }].filter(s => s.vals.every(v => v != null)) }), 'Scorecard radar chart')));
  return { parts: out, fin };
}

function corruptionPanel(cor) {
  return panel('s6', 'Detector under weather and lens effects ' + SIMB + ' ' + ASSB, `mAP50 on the same ${esc(cor.images)} held-out test images (test set ${esc(String(cor.test_set_sha256 || '').slice(0, 10))}), clean and with image-space fog, lens raindrops and dusk glare (assumed strengths). Synthetic effects, not field weather.`,
    alt(barsH([['clean', cor.clean?.map50 ?? 0, C[2]], ...Object.entries(cor.by).map(([k, v], i) => [k, v.map50 ?? 0, C[(i + 3) % C.length]])], { w: 560, fmt: v => v.toFixed(3) }), 'Detector mAP50 clean vs corrupted'));
}
