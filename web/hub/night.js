// The night's own pictures for the run page (story.js): the schedule of the night as it really unfolds, tonight's
// learning curves racing last night's, and the machine's pulse. Drawn on the run page's dark palette.
const NIGHT_STAGES = [['render', 'World'], ['train', 'Seeing'], ['eval', 'Weather'], ['export', 'Speed'], ['audio', 'Hearing'], ['patrol', 'Patrol + Trust'], ['posted', 'Proof']];
const nightHM = t => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

// moving average, so a noisy training curve reads as a trend; the raw points stay as a faint trace
function smoothPts(pts, k) {
  if (!pts || pts.length < 5) return pts || []; k = k || Math.max(2, Math.round(pts.length / 25));
  return pts.map((q, i) => { const a = Math.max(0, i - k), b = Math.min(pts.length, i + k + 1); let s = 0; for (let j = a; j < b; j++) s += pts[j][1]; return [q[0], s / (b - a)]; });
}

// the night as a schedule: what ran when, what runs now, and when the rest should land (from earlier runs' stage times)
function nightTimeline(stages, durs, t0) {
  const now = Date.now(); let cur = t0; const rows = [];
  for (const [k, name] of NIGHT_STAGES) {
    const s = stages[k] || {}, d = durs[k] || (k === 'posted' ? 2 * 60e3 : 10 * 60e3), st = s.started ? Date.parse(s.started) : null, en = s.ended ? Date.parse(s.ended) : null;
    if (s.status === 'skipped') { rows.push({ k, name, skip: true }); continue; }
    if (en && st) { rows.push({ k, name, a: st, b: en, kind: s.status === 'failed' ? 'bad' : 'done' }); cur = en; continue; }
    if (st) { const proj = Math.max(now + 60e3, st + d); rows.push({ k, name, a: st, b: now, p: proj, kind: 'now' }); cur = proj; continue; }
    const a = Math.max(cur, now); rows.push({ k, name, a, b: a + d, kind: 'next' }); cur = a + d;
  }
  const mob = typeof MOB === 'function' && MOB(), T0 = t0, T1 = Math.max(cur, now + 30 * 60e3), W = mob ? 380 : 720, lw = mob ? 96 : 112, rh = mob ? 30 : 32, P = { t: 30, b: 34 }, H = P.t + P.b + rh * rows.length;
  const X = t => lw + (W - lw - (mob ? 24 : 70)) * (t - T0) / Math.max(1, T1 - T0);
  let g = '';
  const step = (T1 - T0) > (mob ? 4 : 6) * 3600e3 ? (mob ? 3 : 2) * 3600e3 : 3600e3, first = Math.ceil(T0 / step) * step;
  for (let t = first; t <= T1; t += step) g += `<line x1="${X(t)}" x2="${X(t)}" y1="${P.t - 8}" y2="${H - P.b + 6}" stroke="var(--line)"/><text x="${X(t)}" y="${H - 10}" text-anchor="middle">${nightHM(t)}</text>`;
  rows.forEach((r, i) => {
    const y = P.t + i * rh + rh / 2;
    g += `<text x="0" y="${y + 4}" style="fill:${r.kind === 'now' ? 'var(--im-acc)' : r.kind === 'next' ? 'var(--dim)' : 'var(--ink)'};font-size:12px">${esc(r.name)}</text>`;
    if (r.skip) { g += `<text x="${lw}" y="${y + 4}" style="font-size:11.5px;fill:var(--dim)">skipped</text>`; return; }
    const tip = r.kind === 'done' ? `${r.name}: ${nightHM(r.a)} to ${nightHM(r.b)}, ${mins(r.b - r.a)}` : r.kind === 'now' ? `${r.name}: running since ${nightHM(r.a)}, expected to end about ${nightHM(r.p)} (from earlier runs)` : `${r.name}: expected about ${nightHM(r.a)} to ${nightHM(r.b)} (from earlier runs)`;
    if (r.kind === 'done' || r.kind === 'bad') g += `<rect x="${X(r.a)}" y="${y - 8}" width="${Math.max(3, X(r.b) - X(r.a))}" height="16" rx="4" fill="${r.kind === 'bad' ? '#ff8a7a' : 'rgba(238,242,248,.7)'}" data-tip="${esc(tip)}"/>`;
    else if (r.kind === 'now') g += `<rect x="${X(r.a)}" y="${y - 8}" width="${Math.max(3, X(r.b) - X(r.a))}" height="16" rx="4" fill="var(--im-acc)" data-tip="${esc(tip)}"/><rect x="${X(r.b)}" y="${y - 8}" width="${Math.max(0, X(r.p) - X(r.b))}" height="16" rx="4" fill="url(#nt-h)" stroke="var(--im-acc)" stroke-opacity=".6" data-tip="${esc(tip)}"/>`;
    else g += `<rect x="${X(r.a)}" y="${y - 8}" width="${Math.max(3, X(r.b) - X(r.a))}" height="16" rx="4" fill="none" stroke="var(--line2)" stroke-dasharray="3 3" data-tip="${esc(tip)}"/>`;
  });
  g += `<line x1="${X(now)}" x2="${X(now)}" y1="${P.t - 14}" y2="${H - P.b + 6}" stroke="var(--im-acc)" stroke-width="1.5"/><text x="${X(now)}" y="${P.t - 18}" text-anchor="middle" style="fill:var(--im-acc);font-size:11.5px">now ${nightHM(now)}</text>`;
  const last = rows.filter(r => !r.skip).at(-1), end = last ? (last.p || last.b) : now;
  return { svg: `<svg class="ch vz nt" viewBox="0 -6 ${W} ${H + 6}" role="img" aria-label="The night as a schedule: stages done, running and expected"><defs><pattern id="nt-h" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" fill="rgba(245,176,65,.12)"/><line x1="0" y1="0" x2="0" y2="6" stroke="rgba(245,176,65,.55)" stroke-width="2"/></pattern></defs>${g}</svg>`, end };
}

// tonight's curve against the last finished run's, on the same steps; an optional fixed reference (the rule)
function raceChart({ tonight, last, ref, refName = 'rule', lastWhen = 'last run', vsName = 'the last run', nowName = 'tonight', fmt = v => v.toFixed(3), dfmt = null, xname = 'epoch', N = null, smooth = false }) {
  if (!tonight?.length && !last?.length) return '';
  const T = smooth ? smoothPts(tonight) : tonight || [], L = smooth ? smoothPts(last) : last || [];
  const mob = typeof MOB === 'function' && MOB(), W = mob ? 360 : 640, H = mob ? 230 : 260, P = { l: mob ? 40 : 52, r: mob ? 64 : 96, t: 18, b: 34 }, xs = [...T, ...L].map(q => q[0]).concat(N ? [N - 1] : []), ys = [...T, ...L].map(q => q[1]).concat(ref != null ? [ref] : []);
  const x0 = Math.min(0, ...xs), x1 = Math.max(1, ...xs); let y0 = Math.min(...ys), y1 = Math.max(...ys); const pad = Math.max(0.01, (y1 - y0) * 0.15); y0 -= pad; y1 += pad;
  const X = v => P.l + (W - P.l - P.r) * (v - x0) / (x1 - x0), Y = v => H - P.b - (H - P.t - P.b) * (v - y0) / (y1 - y0);
  const path = pts => pts.map((q, i) => (i ? 'L' : 'M') + X(q[0]).toFixed(1) + ' ' + Y(q[1]).toFixed(1)).join('');
  let g = '', note = '';
  for (const t of ticks(y0, y1, 4)) g += `<line class="gd" x1="${P.l}" x2="${W - P.r}" y1="${Y(t)}" y2="${Y(t)}"/><text x="${P.l - 8}" y="${Y(t) + 4}" text-anchor="end">${fmt(t)}</text>`;
  for (const t of ticks(x0, x1, mob ? 3 : 5)) g += `<text x="${X(t)}" y="${H - 10}" text-anchor="middle">${mob ? '' : xname + ' '}${Math.round(t) + 1}</text>`;
  if (ref != null) g += `<line x1="${P.l}" x2="${W - P.r}" y1="${Y(ref)}" y2="${Y(ref)}" stroke="#ff6a2b" stroke-width="1.5" stroke-dasharray="5 4"/><text x="${W - P.r + 8}" y="${Y(ref) + 4}" style="fill:#ff6a2b;font-size:11.5px">${esc(refName)} ${fmt(ref)}</text>`;
  if (smooth && tonight?.length > 4) g += `<path d="${path(tonight)}" fill="none" stroke="#9fd8b8" stroke-opacity=".25" stroke-width="1"/>`;
  if (L.length) { g += `<path d="${path(L)}" fill="none" stroke="rgba(238,242,248,.45)" stroke-width="1.8" stroke-dasharray="6 4"/>`; const e = L.at(-1); g += `<text x="${X(e[0]) + 8}" y="${Y(e[1]) + 4}" style="font-size:11.5px;fill:var(--dim)">${esc(lastWhen)} ${fmt(e[1])}</text>`; }
  if (T.length) { g += `<path d="${path(T)}" fill="none" stroke="#9fd8b8" stroke-width="2.6"/>`; const e = T.at(-1); g += `<circle cx="${X(e[0])}" cy="${Y(e[1])}" r="5" fill="#9fd8b8" stroke="#0f1b31" stroke-width="2"/><text x="${X(e[0]) + 9}" y="${Y(e[1]) < P.t + 20 ? Y(e[1]) + 18 : Y(e[1]) - 8}" style="font-size:12px;fill:var(--ink);font-weight:500">${esc(nowName)} ${fmt(e[1])}</text>`;
    const m = L.find(q => q[0] === e[0]) || L.filter(q => q[0] <= e[0]).at(-1);
    if (m) { const d = e[1] - m[1]; note = `<p class="race-n ${d >= 0 ? 'up' : 'dn'}">${Math.abs(d) < 1e-9 ? 'Level with' : d > 0 ? 'Ahead of' : 'Behind'} ${esc(vsName)}${Math.abs(d) < 1e-9 ? '' : ` by <b>${(dfmt || fmt)(Math.abs(d))}</b>`} at the same ${xname} (${xname} ${Math.round(e[0]) + 1}).</p>`; } }
  return note + `<svg class="ch vz race" viewBox="0 0 ${W} ${H}" role="img" aria-label="Tonight against the last finished run">${g}</svg>`;
}

// the machine's pulse: GPU busy, power and temperature over the night, and the energy spent so far
function nightPulse(samples) {
  const s = (samples || []).filter(x => x.t).sort((a, b) => Date.parse(a.t) - Date.parse(b.t)); if (s.length < 2) return '';
  let kwh = 0; for (let i = 1; i < s.length; i++) { const dt = (Date.parse(s[i].t) - Date.parse(s[i - 1].t)) / 3600e3; if (dt > 0 && dt < 0.25 && s[i].power_w != null) kwh += s[i].power_w * dt / 1000; }
  const last = s.at(-1), W = 300, H = 44, t0 = Date.parse(s[0].t), t1 = Date.parse(last.t);
  const line = (key, mx, col) => { const pts = s.filter(x => x[key] != null); if (pts.length < 2) return ''; return `<path d="${pts.map((x, i) => (i ? 'L' : 'M') + (W * (Date.parse(x.t) - t0) / Math.max(1, t1 - t0)).toFixed(1) + ' ' + (H - 3 - (H - 6) * Math.min(1, x[key] / mx)).toFixed(1)).join('')}" fill="none" stroke="${col}" stroke-width="1.6"/>`; };
  const mxW = Math.max(50, ...s.map(x => x.power_w || 0));
  return `<div class="im-pulse"><svg viewBox="0 0 ${W} ${H}" aria-hidden="true">${line('gpu_util', 100, '#9fd8b8')}${line('power_w', mxW, '#f5b041')}</svg>
    <div><b>${last.gpu_util ?? '–'}%</b><span>GPU busy</span></div><div><b>${last.power_w != null ? Math.round(last.power_w) : '–'} W</b><span>GPU power</span></div><div><b>${last.temp_c ?? '–'}°</b><span>GPU temperature</span></div><div><b>${kwh < 1 ? (kwh * 1000).toFixed(0) + ' Wh' : kwh.toFixed(2) + ' kWh'}</b><span>energy so far</span></div></div>`;
}
