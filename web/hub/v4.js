// huggingJorge v4: three views, each led by one figure.
//   Run     (#/)        the full run as a night on the clock, then three races (seeing, hearing, patrolling) against their references
//   Data    (#/data)    what the models learn from and how far the detector sees, by distance, light and camera
//   Robots  (#/robots)  other robots and upgrades on the same simulated sites
// Older pages stay reachable (runs, results, machines) from the footer and from links on these views.

const V4 = { cob: 'var(--sig)', rust: 'var(--mut)', grn: '#949c97', vio: 'var(--ink)', ref: 'var(--mut)', ref2: 'var(--line2)', now: 'var(--ink)', ink: 'var(--ink)', mut: 'var(--mut)', line: 'var(--line)', paper: 'var(--bg)' };
const V4_TZ = 'Europe/Lisbon';
const v4Clock = t => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: V4_TZ });
const v4Day = t => new Date(t).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: V4_TZ });
const v4Pts = (d, k = 1) => d == null ? '–' : (d >= 0 ? '+' : '−') + Math.abs(d * 100).toFixed(k) + ' pts';
const v4Esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const v4W = (w) => MOB() ? Math.min(w, MW()) : w;

// sunrise and sunset (NOAA approximation) for the twin's home latitude: the night track shades real dusk and night
function v4Sun(dayMs, lat = 38.72, lon = -9.14) {
  const d = new Date(dayMs), start = Date.UTC(d.getUTCFullYear(), 0, 0), N = Math.floor((Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - start) / 864e5);
  const g = 2 * Math.PI / 365 * (N - 1), eq = 229.18 * (7.5e-5 + 1.868e-3 * Math.cos(g) - 3.2077e-2 * Math.sin(g) - 1.4615e-2 * Math.cos(2 * g) - 4.0849e-2 * Math.sin(2 * g));
  const dec = 6.918e-3 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 6.758e-3 * Math.cos(2 * g) + 9.07e-4 * Math.sin(2 * g) - 2.697e-3 * Math.cos(3 * g) + 1.48e-3 * Math.sin(3 * g);
  const r = Math.PI / 180, ha = (z) => Math.acos(Math.cos(z * r) / (Math.cos(lat * r) * Math.cos(dec)) - Math.tan(lat * r) * Math.tan(dec)) / r;
  const mid = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  const at = (z, sign) => mid + (720 - 4 * (lon + sign * ha(z)) - eq) * 60e3;
  return { rise: at(90.833, 1), set: at(90.833, -1), dawn: at(96, 1), dusk: at(96, -1) };   // civil twilight at 6 deg
}

// one line chart: series [{name, pts:[[x,y]], color, dash, w, ref}], shared y axis, legend when 2+, last value labelled
function v4Lines(S, o = {}) {
  const w = v4W(o.w || 380), h = o.h || 210, m = { l: 40, r: o.r ?? 86, t: 14, b: 30 };
  const all = S.flatMap(s => (s.pts || []).concat((s.band || []).flatMap(b => [[b[0], b[1][0]], [b[0], b[1][1]]]))); if (!all.length) return `<div class="v4-empty">${v4Esc(o.empty || 'No points yet')}</div>`;
  const xs = all.map(p => p[0]), ys = all.map(p => p[1]).concat(o.yInclude || []);
  let y0 = o.y0 ?? Math.min(...ys), y1 = o.y1 ?? Math.max(...ys); if (y1 - y0 < 1e-9) { y0 -= .05; y1 += .05; } const pad = (y1 - y0) * .08; y0 = o.y0 ?? y0 - pad; y1 = o.y1 ?? y1 + pad;
  const x0 = Math.min(...xs), x1 = Math.max(...xs, x0 + 1);
  const X = v => m.l + (w - m.l - m.r) * (v - x0) / (x1 - x0), Y = v => h - m.b - (h - m.t - m.b) * (v - y0) / (y1 - y0);
  let g = '';
  const ticks = [y0 + (y1 - y0) * .1, (y0 + y1) / 2, y1 - (y1 - y0) * .1];
  for (const t of ticks) g += `<line x1="${m.l}" x2="${w - m.r}" y1="${Y(t)}" y2="${Y(t)}" class="v4-grid"/><text x="${m.l - 6}" y="${Y(t) + 4}" text-anchor="end" class="v4-ax">${v4Esc((o.yfmt || (v => v.toFixed(2)))(t))}</text>`;
  g += `<text x="${m.l}" y="${h - 8}" class="v4-ax">${v4Esc(o.xname || '')} ${Math.round(x0)}</text><text x="${w - m.r}" y="${h - 8}" text-anchor="end" class="v4-ax">${Math.round(x1)}</text>`;
  if (o.gap && S.length >= 2 && S[0].pts?.length && S[1].pts?.length) {   // the gap between the first two series, shaded by who is ahead
    const A = S[0].pts, B = new Map(S[1].pts.map(p => [p[0], p[1]])), xsA = A.map(p => p[0]).filter(x => B.has(x)), lastB = S[1].pts.at(-1)[1];
    const bAt = x => B.has(x) ? B.get(x) : lastB;
    for (let i = 1; i < A.length; i++) { const [xa, ya] = A[i - 1], [xb, yb] = A[i], ba = bAt(xa), bb = bAt(xb), up = (ya + yb) / 2 >= (ba + bb) / 2;
      g += `<path d="M${X(xa)},${Y(ya)} L${X(xb)},${Y(yb)} L${X(xb)},${Y(bb)} L${X(xa)},${Y(ba)} Z" fill="${up ? V4.grn : V4.rust}" opacity=".13"/>`; }
    void xsA;
  }
  const labs = [];
  S.forEach(s => { if (s.band?.length > 1) g += `<path d="${s.band.map((b, i) => (i ? 'L' : 'M') + X(b[0]).toFixed(1) + ',' + Y(b[1][1]).toFixed(1)).join('')}${s.band.slice().reverse().map(b => 'L' + X(b[0]).toFixed(1) + ',' + Y(b[1][0]).toFixed(1)).join('')}Z" fill="${s.color}" opacity=".14"/>`; });   // 95 % bands under their lines
  S.forEach(s => { if (!s.pts?.length) return; const d = s.pts.map((p, i) => (i ? 'L' : 'M') + X(p[0]).toFixed(1) + ',' + Y(p[1]).toFixed(1)).join('');
    g += `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="${s.w || 2}" ${s.dash ? `stroke-dasharray="${s.dash}"` : ''} stroke-linejoin="round" stroke-linecap="round"/>`;
    const step = Math.max(1, Math.floor(s.pts.length / 40));
    s.pts.forEach((p, i) => { if (i % step === 0 || i === s.pts.length - 1) g += `<circle cx="${X(p[0])}" cy="${Y(p[1])}" r="7" fill="transparent" data-tip="${v4Esc(s.name)}, ${v4Esc(o.xname || 'step')} ${p[0]}: <b>${v4Esc((o.yfmt || (v => v.toFixed(3)))(p[1]))}</b>"/>`; });
    const last = s.pts.at(-1); g += `<circle cx="${X(last[0])}" cy="${Y(last[1])}" r="${s.ref ? 2.5 : 3.5}" fill="${s.color}"/>`;
    labs.push({ y: Y(last[1]), x: X(last[0]), t: `${s.name} ${(o.yfmt || (v => v.toFixed(2)))(last[1])}`, c: s.ref ? V4.mut : V4.ink }); });
  labs.sort((a, b) => a.y - b.y); let prev = -1e9; for (const l of labs) { const y = Math.max(l.y + 4, prev + 14); prev = y; g += `<text x="${w - m.r + 8}" y="${y}" class="v4-lab" style="fill:${l.c}">${v4Esc(l.t)}</text>`; }
  return `<svg class="v4-svg" viewBox="0 0 ${w} ${h}" style="max-width:${w}px" role="img" aria-label="${v4Esc(o.aria || 'chart')}">${g}</svg>`;
}

// ------------------------------------------------------------------ Run
const V4_LANES = [['render', 'Render worlds'], ['train', 'Train the eyes'], ['eval', 'Exam'], ['export', 'Export for the robot'], ['deploy', 'Shadow package'], ['audio', 'Train the ears'], ['nav', 'Learn the ground'], ['patrol', 'Train the patrol'], ['field_fa', 'Field false alarms'], ['posted', 'Post results']];
const V4_RECIPES = {
  'fsp-wide-v23': ['A page pays on a located hearing, and eyes inside 30 seconds are a bonus', 'False pages use an adapting budget of 0.1 per hour', 'Reward sanity stops the run if silence beats the scheduler', 'Patrol is calibrated from this run\'s vision and hearing eval', 'Three training seeds. v22 qualified none'],
  'fsp-wide-v22': ['Ear-layout runs first, scheduler only, robot ears against proposed post mics on the same worlds', 'Post ears pass only if located share rises with non-overlapping 95% Clopper-Pearson intervals, and false pages per hour and quiet windows do not get worse', 'A fresh cue holds a routine inspection instead of slewing the camera away', 'PPO does not start when the clone is more than 0.08 under the rule', 'Three training seeds before calling an arm. v21 qualified none'],
  'fsp-full-v5': ['Patrol learns from the installed loop, not the weaker rule: on development sites the loop finds 71 % of intruders to the rule\'s 29 %', 'A third of patrol practice on a real-site twin, read where it lives (members only)', 'Final race on the twin: learned, the installed loop and the old rule, 2 to 6 rovers', 'Detector stops once it stops improving, so the night goes to the patrol', 'Detector at 784 px, person recall by pixel height, dusk look only at dusk and night'],
  'fsp-full-v4': ['Detector input 784 px (was 640), for far, small people', 'Person recall measured by pixel height', 'Patrol builds on the simple rule and ships only if it beats it', 'Half the patrol practice runs as the calibrated robot (members only)', 'Dusk look from the field clip applied to dusk and night frames only', 'Hearing feeds the patrol at its real false-alarm rate', 'Other robots compared on the same sites'],
};

function v4NightTrack(D) {
  const { r, S, prev } = D, st = S.stages || {}, pst = prev?.summary?.stages || {}, now = Date.now(), live = r.status === 'running';
  const t0 = rpSpan(r)[0];
  const rows = V4_LANES.filter(([k]) => st[k] || pst[k]).map(([k, name]) => { const s = st[k] || {}, a = s.started ? Date.parse(s.started) : null, b = s.ended ? Date.parse(s.ended) : s.status === 'running' ? now : null;
    const ps = pst[k], dur = q => q?.started && q?.ended && q.status === 'done' ? Date.parse(q.ended) - Date.parse(q.started) : null;
    let pd = dur(ps);   // the last run's time for this stage; else the median over earlier full runs that finished it
    const med = ds => { ds = ds.filter(v => v != null && v > 0).sort((a, b) => a - b); return ds.length ? ds[Math.floor(ds.length / 2)] : null; };
    if (pd == null) pd = med((D.hist || []).filter(h => h.id !== r.id && h.kind === 'pipeline').map(h => dur(h.summary?.stages?.[k])));
    const RX = { train: /^det-/, audio: /^audio/, patrol: /^patrol policy/ };   // else: how long that kind of training run took when it finished
    if (pd == null && RX[k]) pd = med((D.hist || []).filter(h => RX[k].test(h.name || '') && h.status === 'done' && h.ended).map(h => Date.parse(h.ended) - Date.parse(h.started)));
    return { k, name, s, a, b, pd }; });
  let cur = now; for (const x of rows) { if (x.s.status === 'running' && x.pd) { x.eb = Math.max(now + 60e3, x.a + x.pd); cur = x.eb; } else if (!x.a && live && x.pd && !['skipped'].includes(x.s.status)) { x.ea = cur; x.eb = cur + x.pd; cur = x.eb; } }
  D.eta = live && cur > now ? cur : null;
  D.rows = rows; D.t0 = t0;
  const end = Math.max(live ? now : 0, ...rows.map(x => Math.max(x.b || 0, x.eb || 0)), t0 + 8 * 3600e3);
  const lo = t0 - 20 * 60e3, hi = end + 30 * 60e3;
  const w = 1160, lw = 150, rowH = 26, top = 46, H = top + rows.length * rowH + 30, X = t => lw + (w - lw - 16) * (t - lo) / (hi - lo);
  let g = '';
  // the sky: day, twilight and night across the span, as a band above the lanes and a wash behind them
  const days = []; for (let d = lo - 864e5; d <= hi + 864e5; d += 864e5) days.push(v4Sun(d));
  const sky = t => { for (const s of days) { if (t >= s.rise && t <= s.set) return 'day'; if ((t >= s.dawn && t < s.rise) || (t > s.set && t <= s.dusk)) return 'twilight'; } return 'night'; };
  const SKY = { day: '#f6f1df', twilight: '#e8c7a8', night: '#253244' };
  let seg = lo, kind = sky(lo); const stepT = 5 * 60e3;
  for (let t = lo + stepT; t <= hi + stepT; t += stepT) { const k = t > hi ? null : sky(t); if (k !== kind) { const xa = X(seg), xb = X(Math.min(t, hi));
      g += `<rect x="${xa}" y="16" width="${xb - xa}" height="6" rx="3" fill="${SKY[kind]}" data-tip="${kind === 'day' ? 'Daylight' : kind === 'twilight' ? 'Twilight' : 'Night'} in Lisbon, ${v4Clock(seg)} to ${v4Clock(Math.min(t, hi))}"/>`;
      if (kind === 'night') g += `<rect x="${xa}" y="${top - 6}" width="${xb - xa}" height="${rows.length * rowH + 10}" fill="${SKY.night}" opacity=".05"/>`;
      seg = t; kind = k; } }
  const sunEv = days.flatMap(s => [[s.set, 'sunset'], [s.rise, 'sunrise']]).filter(([t]) => t > lo && t < hi);
  if (!sunEv.length) { const s0 = days.find(s => s.set < lo && s.rise > lo) || days.find(s => s.rise > lo) || days[0], nx = days.find(s => s.rise > lo); g += `<text x="${lw}" y="10" class="v4-ax">${sky(lo) === 'night' ? `night all run long: sunset was ${v4Clock(days.filter(s => s.set < lo).at(-1)?.set || s0.set)}, sunrise ${v4Clock(nx?.rise || s0.rise)}` : 'daylight all run long'}</text>`; }
  for (const [t, n] of sunEv) g += `<text x="${X(t)}" y="10" text-anchor="middle" class="v4-ax">${n} ${v4Clock(t)}</text>`;
  // clock ticks every 2 h on the hour
  const h0 = Math.ceil(lo / 3600e3) * 3600e3, stepH = (hi - lo) > 14 * 3600e3 ? 3 : 2;
  for (let t = h0; t <= hi; t += 3600e3) { const hr = +v4Clock(t).slice(0, 2); if (hr % stepH) continue; g += `<line x1="${X(t)}" x2="${X(t)}" y1="${top - 8}" y2="${H - 24}" class="v4-grid"/><text x="${X(t)}" y="${H - 8}" text-anchor="middle" class="v4-ax">${v4Clock(t)}</text>`; }
  rows.forEach((x, i) => { const cy = top + i * rowH + rowH / 2, done = x.s.status === 'done', run = x.s.status === 'running', skip = x.s.status === 'skipped' || x.s.status === 'failed';
    g += `<text x="${lw - 12}" y="${cy + 4}" text-anchor="end" class="v4-row${run ? ' on' : ''}">${v4Esc(x.name)}</text>`;
    if (x.pd && x.a) g += `<line x1="${X(x.a)}" x2="${X(x.a + x.pd)}" y1="${cy + 8}" y2="${cy + 8}" stroke="${V4.ref2}" stroke-width="2" data-tip="Last run: ${rpDur(x.pd)}"/>`;
    if (x.ea) g += `<rect x="${X(x.ea)}" y="${cy - 6}" width="${Math.max(3, X(x.eb) - X(x.ea))}" height="12" rx="6" fill="none" stroke="${V4.ref}" stroke-dasharray="3 3" data-tip="${v4Esc(x.name)}: expected around ${v4Clock(x.ea)} to ${v4Clock(x.eb)} (as long as last run)"/>`;
    if (run && x.eb) g += `<rect x="${X(now)}" y="${cy - 6}" width="${Math.max(0, X(x.eb) - X(now))}" height="12" rx="6" fill="none" stroke="${V4.cob}" stroke-dasharray="3 3" opacity=".6" data-tip="About ${rpDur(x.eb - now)} left, judging by the last run"/>`;
    if (x.a != null) { const xa = X(x.a), xb = Math.max(xa + 6, X(x.b ?? x.a));
      g += `<rect x="${xa}" y="${cy - 6}" width="${xb - xa}" height="12" rx="6" fill="${skip ? V4.ref2 : run ? V4.cob : V4.ink}" ${run ? 'class="v4-pulse"' : ''} data-tip="${v4Esc(x.name)}: ${v4Clock(x.a)} to ${run ? 'now' : v4Clock(x.b)}, ${rpDur((x.b ?? x.a) - x.a)}${x.s.note ? '. ' + v4Esc(x.s.note) : ''}"/>`;
      if (done && x.pd) { const d = (x.b - x.a) - x.pd; if (Math.abs(d) > 2 * 60e3) g += `<text x="${xb + 6}" y="${cy + 4}" class="v4-ax" style="fill:${d < 0 ? V4.grn : V4.rust}">${d < 0 ? '−' : '+'}${rpDur(Math.abs(d))}</text>`; }
    } else if (!x.ea) g += `<line x1="${lw}" x2="${w - 16}" y1="${cy}" y2="${cy}" stroke="${V4.line}" stroke-dasharray="2 4"/>`;
  });
  if (live) g += `<line x1="${X(now)}" x2="${X(now)}" y1="${top - 10}" y2="${H - 24}" stroke="${V4.now}" stroke-width="2"/><text x="${X(now) + 5}" y="${top - 12}" class="v4-lab" style="fill:${V4.ink}">now ${v4Clock(now)}</text>`;
  if (D.eta) g += `<line x1="${X(D.eta)}" x2="${X(D.eta)}" y1="${top - 6}" y2="${H - 24}" stroke="${V4.ink}" stroke-dasharray="1 3"/><text x="${X(D.eta) - 5}" y="${top - 12}" text-anchor="end" class="v4-lab">done around ${v4Clock(D.eta)}</text>`;
  return `<div class="v4-track"><div class="v4-scroll"><svg class="v4-svg" viewBox="0 0 ${w} ${H}" style="max-width:${w}px" role="img" aria-label="The run's stages on the clock, with daylight and night">${g}</svg></div>
    <p class="v4-key"><span><i class="k-done"></i>done</span><span><i class="k-run"></i>running</span><span><i class="k-exp"></i>expected, as long as last run</span><span><i class="k-ref"></i>last run's length</span><span><i class="k-sky"></i>night in Lisbon</span></p></div>`;
}

function v4Race(title, ask, big, unit, delta, good, chart, foot) {
  return `<article class="v4-race"><h3>${title}</h3><p class="v4-ask">${ask}</p>
    <div class="v4-num">${big === '–' ? '<b class="wait">waiting</b>' : `<b>${big}</b>`}<small>${unit}</small>${delta ? `<span class="${good ? 'up' : 'dn'}">${v4Esc(delta)}</span>` : ''}</div>${chart}<p class="v4-foot">${foot}</p></article>`;
}

function v4Races(D) {
  const { det, aud, pat, pd, pa, pp } = D;
  const v50 = rpSer(det, 'val/map50', 'val/ema_mAP_50'), p50 = rpSer(pd, 'val/map50', 'val/ema_mAP_50');
  // The "last run" curve is the one run prevDetectorRun picked (runpage.js), named
  // with its run name and date — never a bare "last run" that could mean another run.
  const pdLabel = typeof prevDetectorLabel === 'function' ? prevDetectorLabel(pd) : '';
  const pdName = pdLabel ? 'last run: ' + pdLabel : 'last run';
  const eyesNow = v50.at(-1)?.[1], eyesPrev = p50.length ? (p50.find(p => p[0] === v50.at(-1)?.[0]) || p50.at(-1))[1] : null;
  const iv = det?.config?.images, ip = pd?.config?.images, sameVal = !iv || !ip || (iv.valid === ip.valid && iv.train === ip.train);   // different images: the curves are not comparable
  const eyes = v4Race('Seeing', 'Does the detector find more on images it never trained on than last run did?',
    eyesNow != null ? eyesNow.toFixed(3) : '–', 'validation mAP50', eyesNow != null && eyesPrev != null && sameVal ? `${eyesNow - eyesPrev >= 0 ? '+' : '−'}${Math.abs(eyesNow - eyesPrev).toFixed(3)} vs last run at this epoch` : '', eyesNow >= (eyesPrev ?? 0),
    v4Lines([{ name: 'tonight', pts: v50, color: V4.cob, w: 2.4 }, { name: pdName, pts: p50, color: V4.ref, dash: '4 3', w: 1.6, ref: true }], { xname: 'epoch', aria: 'detector validation score per epoch, tonight and last run', empty: det ? 'First epoch not finished yet' : 'Starts after the worlds are rendered' }),
    (!sameVal && eyesNow != null ? `Tonight trains and validates on new images (${iv.train} training, was ${ip.train}), so the two curves are not on the same footing; the exam compares both models on the same test images. ` : '') + (det?.summary?.test_map50 != null ? `Final exam on held-out test images: ${det.summary.test_map50.toFixed(3)}.` : 'The exam on held-out test images comes when training ends.'));
  const f1 = rpSer(aud, 'val/macro_f1'), pf1 = rpSer(pa, 'val/macro_f1'), rec = rpSer(aud, 'val/recall');
  const AU = aud?.summary?.audio, earN = AU?.pooled?.macro_f1 ?? f1.at(-1)?.[1], earP = pa?.summary?.audio?.pooled?.macro_f1 ?? pf1.at(-1)?.[1];
  const ears = v4Race('Hearing', 'Does it hear cutting, rattling and footsteps without crying wolf?',
    earN != null ? earN.toFixed(2) : '–', 'sound-event F1', earN != null && earP != null ? `${earN - earP >= 0 ? '+' : '−'}${Math.abs(earN - earP).toFixed(2)} vs last run` : '', earN >= (earP ?? 0),
    v4Lines([{ name: 'tonight', pts: f1, color: V4.cob, w: 2.4 }, { name: 'last run', pts: pf1, color: V4.ref, dash: '4 3', w: 1.6, ref: true }], { xname: 'epoch', aria: 'hearing F1 per epoch', empty: 'Trains after the detector is exported' }),
    (AU?.pooled?.recall != null ? `Finds ${pct(AU.pooled.recall, 0)} of sound events in test audio${AU.doa?.median_deg != null ? `; direction off by ${AU.doa.median_deg.toFixed(0)}° (median)` : ''}. ` : rec.length ? `Recall so far ${pct(rec.at(-1)[1], 0)}. ` : 'F1 balances found events against false ones. ') + 'Finished v21 site, SIM: only the three robots had ears, two arrays covered under 1% of the fence at once, and the scheduler reached 3 of 185 events a camera could see.');
  const vl = rpSer(pat, 'val/learned'), vr = rpSer(pat, 'val/rule'), L = vl.at(-1)?.[1], R = vr.at(-1)?.[1], ships = pat?.summary?.eval?.ships || pat?.summary?.ships;
  const pl = rpSer(pp, 'val/learned'), pr = rpSer(pp, 'val/rule'), ghost = !vl.length && pl.length >= 2;
  const patrol = v4Race('Patrolling', 'Does the learned patrol find more intruders than the installed loop, on sites it never saw?',
    L != null ? Math.round(L * 100) : '–', L != null ? '% found' : '', L != null && R != null ? `${v4Pts(L - R)} vs ${pat?.config?.teacher === 'loop' ? 'the installed loop' : 'the rule'} (${Math.round(R * 100)}%)` : '', L >= (R ?? 0),
    ghost ? v4Lines([{ name: 'last run, learned', pts: pl, color: V4.cob, w: 1.6, dash: '1 0' }, { name: 'rule', pts: pr, color: V4.ref, dash: '4 3', w: 1.6, ref: true }], { xname: 'iteration', gap: true, r: 118, yfmt: v => Math.round(v * 100) + '%', aria: 'patrol last run: learned against the rule' })
      : v4Lines([{ name: 'learned', pts: vl, color: V4.cob, w: 2.4 }, { name: pat?.config?.teacher === 'loop' ? 'installed loop' : 'rule', pts: vr, color: V4.ref, dash: '4 3', w: 1.6, ref: true }], { xname: 'iteration', gap: true, r: 118, yfmt: v => Math.round(v * 100) + '%', aria: 'patrol: learned policy against the rule on development sites', empty: 'Trains last, after hearing' }),
    ghost ? `Tonight trains last. Shown: the last run, where the learned patrol ended ${Math.round(Math.abs(pl.at(-1)[1] - pr.at(-1)[1]) * 100)} points ${pl.at(-1)[1] < pr.at(-1)[1] ? 'behind' : 'ahead of'} the rule. This run ships the rule unless the learned patrol clearly beats it.`
      : ships ? `Ships: <b>${ships === 'learned' ? 'the learned patrol' : 'the rule'}</b>.` : 'The rule ships unless the learned patrol clearly beats it. Green: learned ahead; red: behind.');
  return `<section class="v4-sec"><div class="v4-sh"><span class="sec-eyebrow">Tonight — live</span><h2>Three races tonight</h2><p>Each against its reference, on data held out from training. Hover a line for the value at each step.</p></div><div class="v4-races">${eyes}${ears}${patrol}</div></section>`;
}

function v4Recipe(r) {
  const vm = /\bv(\d+)\b/.exec(r.name || ''), k = vm ? 'fsp-full-v' + vm[1] : r.config?.recipe;
  const L = V4_RECIPES[k]; if (!L) return '';
  return `<section class="v4-sec v4-two"><div class="v4-sh"><h2>What is new in this run</h2><p>Changes since the last full run, in the order they act.</p></div><ol class="v4-steps">${L.map(x => `<li>${v4Esc(x)}</li>`).join('')}</ol></section>`;
}

function v4LearnedSoFar(D) {   // 03 · What we learned, while the run is still going: the twin race and the
  // scorecard slope only exist after patrol posts, so on a live run home had no 03
  // section at all. What tonight has already learned, from the same race series
  // the hero draws — best validation score so far, epochs scored, hearing and
  // patrol state — honestly labelled "so far", never a final number.
  const { det, aud, pat } = D;
  const v50 = rpSer(det, 'val/map50', 'val/ema_mAP_50'), best = v50.length ? Math.max(...v50.map(p => p[1])) : null;
  const eps = det?.config?.epochs, f1 = rpSer(aud, 'val/macro_f1').at(-1)?.[1];
  const vl = rpSer(pat, 'val/learned').at(-1)?.[1], vr = rpSer(pat, 'val/rule').at(-1)?.[1];
  const row = (k, v, s) => `<div class="rp-kpi"><b>${v}</b><span>${k} — ${s}</span></div>`;
  const tiles = [
    best != null ? row('Sees, best so far', best.toFixed(3), `validation mAP50, best of ${v50.length} epoch${v50.length === 1 ? '' : 's'}${eps ? ` of ${eps}` : ''} — the final exam comes at the end`) : row('Sees', '–', 'the detector has not scored an epoch yet'),
    f1 != null ? row('Hears, so far', f1.toFixed(2), 'sound-event F1, latest epoch — hearing trains after the detector') : row('Hears', '–', 'trains after the detector is exported'),
    vl != null ? row('Patrols, so far', Math.round(vl * 100) + '%', `intruders found on development sites${vr != null ? `, against ${Math.round(vr * 100)}% for the rule` : ''}`) : row('Patrols', '–', 'trains last, after hearing'),
  ].join('');
  return `<section class="v4-sec"><div class="v4-sh"><span class="sec-eyebrow">03 · What we learned</span><h2>What tonight has learned so far</h2><p>Live numbers from the races above, not final scores: the twin race and the run-against-run slope appear here once patrol posts.</p></div><div class="rp-kpis">${tiles}</div></section>`;
}

function v4Slope(D) {   // what came out: every scorecard row, last run to this run
  const rows = (D.S.scorecard?.layers || []).flatMap(l => (l.rows || []).filter(x => typeof x.value === 'number' && typeof x.before === 'number' && x.value <= 1.5 && x.before <= 1.5).map(x => ({ ...x, layer: l.layer }))).slice(0, 10);
  if (!rows.length) return '';
  const w = v4W(640), h = 40 + rows.length * 24, xa = 260, xb = w - 170; let g = `<text x="${xa}" y="14" text-anchor="middle" class="v4-ax">last run</text><text x="${xb}" y="14" text-anchor="middle" class="v4-ax">this run</text>`;
  const lo = Math.min(...rows.flatMap(x => [x.value, x.before])), hi = Math.max(...rows.flatMap(x => [x.value, x.before])), Y = v => 26 + (h - 40) * (1 - (v - lo) / Math.max(1e-9, hi - lo));
  rows.forEach(x => { const up = x.value >= x.before, c = Math.abs(x.value - x.before) < .005 ? V4.ref : up ? V4.grn : V4.rust;
    g += `<line x1="${xa}" x2="${xb}" y1="${Y(x.before)}" y2="${Y(x.value)}" stroke="${c}" stroke-width="2"/><circle cx="${xa}" cy="${Y(x.before)}" r="3.5" fill="${V4.ref}"/><circle cx="${xb}" cy="${Y(x.value)}" r="4" fill="${c}" data-tip="${v4Esc(x.name)}: ${x.before.toFixed(3)} → ${x.value.toFixed(3)}"/>
      <text x="${xb + 10}" y="${Y(x.value) + 4}" class="v4-lab">${v4Esc(x.name.length > 26 ? x.name.slice(0, 25) + '…' : x.name)}</text>`; });
  return `<section class="v4-sec"><div class="v4-sh"><span class="sec-eyebrow">03 · What we learned</span><h2>What changed against the last run</h2><p>Each line is one score on the same test data: green rose, red fell.</p></div><svg class="v4-svg" viewBox="0 0 ${w} ${h}" style="max-width:${w}px">${g}</svg></section>`;
}


function v4CamSpace() {   // where the training cameras sit: height above ground against field of view
  if (typeof V4_CAMS === 'undefined' || !V4_CAMS.length) return '';
  const w = 1000, h = 320, m = { l: 56, r: 20, t: 16, b: 40 }, X = v => m.l + (w - m.l - m.r) * (v - 70) / (175 - 70), Y = v => h - m.b - (h - m.t - m.b) * v / 0.7;
  let g = '';
  for (const v of [0, .2, .4, .6]) g += `<line x1="${m.l}" x2="${w - m.r}" y1="${Y(v)}" y2="${Y(v)}" class="v4-grid"/><text x="${m.l - 8}" y="${Y(v) + 4}" text-anchor="end" class="v4-ax">${Math.round(v * 100)} cm</text>`;
  for (const v of [80, 100, 120, 140, 160]) g += `<text x="${X(v)}" y="${h - 18}" text-anchor="middle" class="v4-ax">${v}°</text>`;
  g += `<text x="${(m.l + w - m.r) / 2}" y="${h - 2}" text-anchor="middle" class="v4-ax">field of view, left to right</text>`;
  g += `<rect x="${m.l}" y="${Y(0.6)}" width="${w - m.r - m.l}" height="${Y(0.35) - Y(0.6)}" fill="${V4.grn}" opacity=".06"/><text x="${w - m.r - 6}" y="${Y(0.6) + 14}" text-anchor="end" class="v4-ax">tall grass, 35 to 60 cm</text>`;
  V4_CAMS.forEach((c, i) => { const x0 = X(c.fov[0]), x1 = X(c.fov[1]), y0 = Y(c.h[1]), y1 = Y(c.h[0]), hh = Math.max(4, y1 - y0);
    g += `<rect x="${x0}" y="${y0 - (hh === 4 ? 2 : 0)}" width="${Math.max(4, x1 - x0)}" height="${hh}" rx="3" fill="${c.c}" fill-opacity="${c.soon ? .08 : .2}" stroke="${c.c}" stroke-width="1.6" ${c.soon ? 'stroke-dasharray="4 3"' : ''} data-tip="${v4Esc(c.label)}: ${Math.round(c.h[0] * 100)}–${Math.round(c.h[1] * 100)} cm up, ${c.fov[0]}–${c.fov[1]}° wide"/>`;
    const big = hh > 60, tx = big ? x0 + 8 : Math.max(x1, x0 + 4) + 8, ty = big ? y0 + 18 : y0 + hh / 2 + 4 + (c.dy || 0);
    g += `<text x="${tx}" y="${ty}" class="v4-lab" style="fill:${c.c === V4.ink ? V4.ink : c.c}">${v4Esc(c.label)}</text>`; });
  return `<div class="v4-scroll"><svg class="v4-svg" viewBox="0 0 ${w} ${h}" style="max-width:${w}px" role="img" aria-label="Training cameras by height and field of view">${g}</svg></div>`;
}


function v4PxCurve(px) {   // measured: recall by a person's pixel height, with the fitted curve the patrol sim uses
  if (!px?.bins?.length) return '<div class="v4-empty">Measured from the v4 run on: how tall a person must be, in pixels, to be found. The patrol simulator takes its camera model from this curve.</div>';
  const w = v4W(560), h = 240, m = { l: 44, r: 20, t: 14, b: 36 }, lx = v => Math.log10(v), X = v => m.l + (w - m.l - m.r) * (lx(v) - lx(12)) / (lx(320) - lx(12)), Y = v => h - m.b - (h - m.t - m.b) * v;
  let g = ''; for (const v of [0, .5, 1]) g += `<line x1="${m.l}" x2="${w - m.r}" y1="${Y(v)}" y2="${Y(v)}" class="v4-grid"/><text x="${m.l - 6}" y="${Y(v) + 4}" text-anchor="end" class="v4-ax">${v * 100}%</text>`;
  for (const v of [16, 32, 64, 128, 256]) g += `<text x="${X(v)}" y="${h - 18}" text-anchor="middle" class="v4-ax">${v} px</text>`;
  let d = ''; for (let p = 12; p <= 320; p *= 1.05) d += (d ? 'L' : 'M') + X(p).toFixed(1) + ',' + Y(1 / (1 + (px.px50 / p) ** px.hill)).toFixed(1);
  g += `<path d="${d}" fill="none" stroke="${V4.cob}" stroke-width="2.2"/><line x1="${X(px.px50)}" x2="${X(px.px50)}" y1="${Y(0)}" y2="${Y(.5)}" stroke="${V4.ink}" stroke-dasharray="2 3"/><text x="${X(px.px50) + 6}" y="${Y(.5) - 6}" class="v4-lab">half found at ${px.px50} px</text>`;
  for (const b of px.bins) g += `<circle cx="${X(b.px)}" cy="${Y(b.recall)}" r="${Math.min(9, 2 + Math.sqrt(b.trials) / 3)}" fill="${V4.cob}" fill-opacity=".25" stroke="${V4.cob}" data-tip="${b.found} of ${b.trials} people about ${b.px} px tall found"/>`;
  g += `<text x="${(m.l + w - m.r) / 2}" y="${h - 2}" text-anchor="middle" class="v4-ax">person height in the detector's input, pixels (log scale)</text>`;
  return `<svg class="v4-svg" viewBox="0 0 ${w} ${h}" style="max-width:${w}px" role="img" aria-label="Share of people found by pixel height">${g}</svg>`;
}

function v4Dumbbell(pc) {   // hearing per class: recall against precision, the gap is false alarms
  const R = Object.entries(pc || {}).filter(([, v]) => v.recall != null && v.precision != null).sort((a, b) => b[1].recall - a[1].recall); if (!R.length) return '<div class="v4-empty">Appears once a hearing model is scored</div>';
  const w = v4W(560), rh = 30, lw = 130, h = 30 + R.length * rh, X = v => lw + (w - lw - 50) * v; let g = '';
  for (const v of [0, .5, 1]) g += `<line x1="${X(v)}" x2="${X(v)}" y1="18" y2="${h}" class="v4-grid"/><text x="${X(v)}" y="12" text-anchor="middle" class="v4-ax">${v * 100}%</text>`;
  R.forEach(([k, v], i) => { const y = 30 + i * rh; g += `<text x="${lw - 10}" y="${y + 4}" text-anchor="end" class="v4-row">${v4Esc(k.replace(/_/g, ' '))}</text><line x1="${X(Math.min(v.recall, v.precision))}" x2="${X(Math.max(v.recall, v.precision))}" y1="${y}" y2="${y}" stroke="${V4.ref2}" stroke-width="5" stroke-linecap="round"/>
    <circle cx="${X(v.recall)}" cy="${y}" r="5.5" fill="${V4.cob}" data-tip="${v4Esc(k)}: finds ${Math.round(v.recall * 100)}% of these sounds"/><circle cx="${X(v.precision)}" cy="${y}" r="5.5" fill="#eceee9" stroke="${V4.rust}" stroke-width="2" data-tip="${v4Esc(k)}: ${Math.round(v.precision * 100)}% of its alerts are real"/>`; });
  return `<svg class="v4-svg" viewBox="0 0 ${w} ${h}" style="max-width:${w}px" role="img" aria-label="Hearing by sound: found against alerts that are real">${g}</svg><p class="v4-key"><span><i style="background:${V4.cob};border-radius:50%;width:10px;height:10px"></i>share of these sounds it finds</span><span><i style="border:2px solid ${V4.rust};border-radius:50%;background:#eceee9;width:10px;height:10px"></i>share of its alerts that are real</span></p>`;
}


function v4SideView() {   // one strip per robot: its camera, a person 20 m out, and how close 50 cm grass may stand before it hides the person's head
  const w = 1040, stripH = 108, gap = 18, lw = 190, H = V4_BOTS.length * (stripH + gap) + 24, D = 20, head = 1.6, grass = .5, maxH = 1.8;
  const X = d => lw + (w - lw - 70) * d / D; let g = '';
  for (const d of [0, 5, 10, 15, 20]) g += `<text x="${X(d)}" y="${H - 4}" text-anchor="middle" class="v4-ax">${d} m</text>`;
  V4_BOTS.forEach((b, i) => { const top = i * (stripH + gap) + 6, gy = top + stripH, Y = v => gy - (stripH - 8) * v / maxH;
    const blind = b.cam >= grass ? 0 : D * (grass - b.cam) / (head - b.cam);   // grass nearer than this hides the head
    g += `<text x="0" y="${top + 26}" class="v4-row" style="fill:${V4.ink};font-weight:600;font-size:14px">${v4Esc(b.name)}</text><text x="0" y="${top + 44}" class="v4-ax">camera ${Math.round(b.cam * 100)} cm up</text>`
      + `<text x="0" y="${top + 62}" class="v4-ax" style="fill:${blind ? V4.rust : V4.grn};font-weight:600">${blind ? `grass within ${blind.toFixed(1)} m hides them` : 'sees over 50 cm grass'}</text>`;
    g += `<line x1="${X(0)}" x2="${X(D)}" y1="${gy}" y2="${gy}" stroke="${V4.ink}" stroke-width="1"/>`;
    if (blind) g += `<rect x="${X(0)}" y="${Y(grass)}" width="${X(blind) - X(0)}" height="${gy - Y(grass)}" fill="${V4.rust}" opacity=".14" data-tip="${v4Esc(b.name)}: 50 cm grass anywhere in the first ${blind.toFixed(1)} m hides a person 20 m away"/>`;
    g += `<line x1="${X(blind || 0)}" x2="${X(D)}" y1="${Y(grass)}" y2="${Y(grass)}" stroke="${V4.grn}" stroke-dasharray="2 3" opacity=".6"/>`;
    g += `<line x1="${X(0)}" x2="${X(D)}" y1="${Y(b.cam)}" y2="${Y(head)}" stroke="${b.c}" stroke-width="1.6"/>`;
    g += `<circle cx="${X(0)}" cy="${Y(b.cam)}" r="5" fill="${V4.now}" stroke="${V4.ink}"/><rect x="${X(0) - 16}" y="${Y(b.body[1])}" width="16" height="${Math.max(3, Y(b.body[0]) - Y(b.body[1]))}" rx="2" fill="${b.c}"/>`;
    const px = X(D); g += `<circle cx="${px}" cy="${Y(head) + 4}" r="4" fill="${V4.ink}"/><line x1="${px}" x2="${px}" y1="${Y(head) + 8}" y2="${gy}" stroke="${V4.ink}" stroke-width="3" stroke-linecap="round"/>`;
  });
  const ex = ((stripH - 8) / maxH) / ((w - lw - 70) / D);
  g += `<text x="${X(D)}" y="12" text-anchor="end" class="v4-ax">person 1.7 m tall, 20 m away; heights drawn ${ex.toFixed(1)} times taller than distances</text>`;
  return `<div class="v4-scroll"><svg class="v4-svg" viewBox="0 0 ${w} ${H}" style="max-width:${w}px" role="img" aria-label="Each robot's sightline to a person 20 m away over 50 cm grass">${g}</svg></div>`;
}

