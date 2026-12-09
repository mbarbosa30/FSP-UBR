// Preview of the merged hub (#/next, #/next/data, #/next/robots): every view leads with something you can see (the detector's
// own frames, a shift from above), and takes in the old pages' sections that belong to it, so the footer pages can go.

const NX = { replay: null, tel: null };
async function nxReplay(models) {   // the latest detector's held-out frames with its boxes (model card -> replay manifest)
  const m = models.filter(x => x.card?.replay).sort((a, b) => Date.parse(b.updated || 0) - Date.parse(a.updated || 0))[0]; if (!m) return null;
  if (NX.replay?.id === m.id) return NX.replay;
  const man = await fetch('/api/blob/' + m.card.replay).then(r => r.ok ? r.json() : null).catch(() => null); if (!man?.frames?.length) return null;
  return (NX.replay = { id: m.id, name: m.name || m.id, man, ev: m.card.eval || {} });
}
const nxFound = f => f.gt.filter(g => g[6]).length;
function nxFrame(f, cap, { focus = null, verdict = null } = {}) {   // one frame with its boxes; focus [x0,y0,x1,y1] zooms onto that object
  const n = f.gt.length, k = nxFound(f), fa = f.false_alarms || 0, ar = (f.w || 16) / (f.h || 9);
  // Only zoom when the frame's real dimensions are known — guessing the shape leaves an
  // empty band below the frame. Without w/h, render unzoomed at the image's own shape.
  if (focus && !(f.w && f.h)) focus = null;
  let zs = '', boxAr = '';
  if (focus) {   // a window about 5 times the object's height, at the frame's own shape, kept inside the frame
    const bh = Math.max(.04, focus[3] - focus[1]), ch = Math.min(1, Math.max(.28, bh * 5)), cw = Math.min(1, ch);   // in fractions of the frame: same fraction both ways keeps the shape
    const cx = (focus[0] + focus[2]) / 2, cy = (focus[1] + focus[3]) / 2, x = Math.max(0, Math.min(1 - cw, cx - cw / 2)), y = Math.max(0, Math.min(1 - ch, cy - ch / 2));
    zs = ` style="position:absolute;width:${(100 / cw).toFixed(2)}%;left:${(-x / cw * 100).toFixed(2)}%;top:${(-y / ch * 100).toFixed(2)}%"`; boxAr = ` style="aspect-ratio:${ar.toFixed(3)}"`;
  }
  const head = verdict != null ? `<b class="${verdict ? 'ok' : 'bad'}">${verdict ? 'found' : 'missed'}</b>` : `<b class="${k === n && !fa ? 'ok' : 'bad'}">${k} of ${n}</b>`;
  return `<figure class="nx-fr"><div class="nx-img${focus ? ' zoom' : ''}"${boxAr}><div class="nx-zi"${zs}><img src="/api/blob/${v4Esc(f.key)}" alt="Simulated robot camera frame: ${k} of ${n} objects found, ${fa} false alarms" loading="lazy">${overlay(f)}</div></div>
    <figcaption>${head} ${cap ? v4Esc(cap) : ''}${fa ? ` <span class="fa">${fa} false alarm${fa > 1 ? 's' : ''}</span>` : ''}</figcaption></figure>`;
}

// ------------------------------------------------------------------ Run

// the night as an instrument: one dotted ring per stage, an arc along it from its start to its end, a hand at "now"
const NX_SHORT = { render: 'render', train: 'eyes', eval: 'exam', export: 'export', audio: 'ears', patrol: 'patrol', field_fa: 'field', posted: 'post' };
function nxDial(D, big, sub) {
  const rows = (D.rows || []).filter(x => NX_SHORT[x.k]), live = (D.r.live_status || D.r.status) === 'running', now = Date.now(), t0 = D.t0;
  if (!rows.length) return '';
  const end = Math.max(D.eta || 0, ...rows.map(x => Math.max(x.b || 0, x.eb || 0)), live ? now : 0, t0 + 6 * 3600e3), span = 330;
  const C = 250, R0 = 190, dR = Math.min(30, 150 / rows.length), A = t => (-90 + span * Math.max(0, Math.min(1, (t - t0) / (end - t0)))) * Math.PI / 180;
  const P = (t, r) => [C + r * Math.cos(A(t)), C + r * Math.sin(A(t))];
  const arc = (a, b, r) => { if (b - a < 60e3) b = a + 60e3; const [x0, y0] = P(a, r), [x1, y1] = P(b, r); return `M${x0.toFixed(1)} ${y0.toFixed(1)}A${r} ${r} 0 ${A(b) - A(a) > Math.PI ? 1 : 0} 1 ${x1.toFixed(1)} ${y1.toFixed(1)}`; };
  let g = '';
  { const days = []; for (let d = t0 - 864e5; d <= end + 864e5; d += 864e5) days.push(v4Sun(d)); const kind = t => { for (const q of days) { if (t >= q.rise && t <= q.set) return 'day'; if ((t >= q.dawn && t < q.rise) || (t > q.set && t <= q.dusk)) return 'tw'; } return 'night'; };
    const col = { day: '#f3efe2', tw: '#e9b48d', night: '#8d8c86' }, n = 90; let a = t0, k0 = kind(t0);
    for (let i = 1; i <= n; i++) { const t = t0 + (end - t0) * i / n, k = i === n ? null : kind(t); if (k !== k0) { g += `<path d="${arc(a, t, R0 + 26)}" fill="none" stroke="${col[k0]}" stroke-width="3" data-tip="${k0 === 'day' ? 'Daylight' : k0 === 'tw' ? 'Twilight' : 'Night'} in Lisbon, ${v4Clock(a)} to ${v4Clock(t)}"/>`; a = t; k0 = k; } } }
  rows.forEach((x, i) => {
    const r = R0 - i * dR, a = x.a ?? x.ea, b = x.b ?? x.eb ?? (x.s.status === 'running' ? now : null), run = x.s.status === 'running', done = x.s.status === 'done', exp = x.a == null;
    g += `<circle cx="${C}" cy="${C}" r="${r}" fill="none" stroke="var(--ink)" stroke-opacity=".22" stroke-dasharray="1 4.5" stroke-linecap="round"/>`;
    g += `<text x="${C - 9}" y="${C - r + 4}" text-anchor="end" class="nx-dl${run ? ' on' : ''}">${NX_SHORT[x.k]}</text>`;
    if (a && b) g += `<path d="${arc(a, b, r)}" fill="none" stroke="${exp ? 'var(--ink)' : run ? 'var(--sig)' : 'var(--ink)'}" stroke-width="${exp ? 2 : 7}" stroke-linecap="round" ${exp ? 'stroke-opacity=".45" stroke-dasharray="0.1 6"' : ''} data-tip="${v4Esc(x.name)}: ${v4Clock(a)} to ${v4Clock(b)}${exp ? ' (expected)' : ''}"/>`;
    if (run && x.eb && x.eb > now) g += `<path d="${arc(now, x.eb, r)}" fill="none" stroke="var(--sig)" stroke-width="2" stroke-linecap="round" stroke-dasharray="0.1 6" data-tip="Expected until ${v4Clock(x.eb)}"/>`;
  });
  const h0 = Math.ceil(t0 / 3600e3) * 3600e3, step = (end - t0) > 9 * 3600e3 ? 3 : 2;
  for (let t = h0; t <= end; t += 3600e3) { const hr = +v4Clock(t).slice(0, 2); if (hr % step) continue; const [x0, y0] = P(t, R0 + 26), [x1, y1] = P(t, R0 + 33), [tx, ty] = P(t, R0 + 58); g += `<line x1="${x0}" y1="${y0}" x2="${x1}" y2="${y1}" stroke="var(--ink)" stroke-opacity=".5"/><text x="${tx}" y="${ty + 4}" text-anchor="middle" class="nx-dh">${String(hr).padStart(2, '0')}</text>`; }
  // No vertical axis line here: a full-height orange line with orange dots at its ends
  // read on the page as a spine glued to the text (round 6 removed the CSS spine, but this
  // SVG line was the one left drawing it in the hero dial). The hour ticks and the "now"
  // hand already mark time; the line carried no data, so it is gone, not restyled.
  if (live) { const [nx, ny] = P(now, R0 + 26); g += `<line x1="${C}" y1="${C}" x2="${nx}" y2="${ny}" stroke="var(--ink)" stroke-width="1.2"/><circle cx="${nx}" cy="${ny}" r="7" fill="var(--ink)" stroke="var(--bg)" stroke-width="2.5" class="v4-pulse" data-tip="Now, ${v4Clock(now)}"/>`; }
  if (D.eta) { const [ex, ey] = P(D.eta, R0 + 26); g += `<circle cx="${ex}" cy="${ey}" r="5" fill="var(--bg)" stroke="var(--ink)" stroke-width="1.5" data-tip="Done around ${v4Clock(D.eta)}"/>`; }
  g += `<text x="${C}" y="${C + 22}" text-anchor="middle" class="nx-dn">${v4Esc(big)}</text><text x="${C}" y="${C + 46}" text-anchor="middle" class="nx-ds">${v4Esc(sub)}</text>`;
  return `<svg class="v4-svg nx-dial" viewBox="0 0 500 500" role="img" aria-label="The night as rings: one per stage, with an arc from its start to its end and a hand at the current time">${g}</svg>`;
}
// a 5 x 5 grid of dots filled orange by how far through the run's main stage it is
const nxDots = f => { let g = ''; const on = Math.round(25 * Math.max(0, Math.min(1, f || 0))); for (let i = 0; i < 25; i++) g += `<circle cx="${(i % 5) * 14 + 5}" cy="${Math.floor(i / 5) * 14 + 5}" r="4" fill="${i < on ? 'var(--sig)' : 'var(--ink)'}" fill-opacity="${i < on ? 1 : .16}"/>`; return `<svg class="nx-dots5" viewBox="0 0 66 66" aria-hidden="true">${g}</svg>`; };


// the patrol on the real-site twin: intruders found and fence kept fresh against fleet size, one line per plan
function nxTwin(pat) {
  const T = pat?.summary?.twin; if (!T?.race) return '';
  const R = T.race, names = { learned: 'learned patrol', ubr_loop: "UBR's loop", ground_station_rule: 'old rule' };
  const sty = { learned: { color: 'var(--ink)', w: 2.4 }, ubr_loop: { color: 'var(--sig)', w: 2 }, ground_station_rule: { color: '#949c97', dash: '4 4', w: 1.6, ref: true } };
  const ser = key => Object.keys(R).map(p => ({ name: names[p] || p, pts: Object.entries(R[p]).map(([n, v]) => [+n, v[key]]).filter(x => x[1] != null).sort((a, b) => a[0] - b[0]), ...(sty[p] || {}) }));
  const v = (T.verdict || []).map(x => `<li><b>${x.rovers} rovers</b><span>${names[x.best] || x.best} finds ${Math.round((x.best_rate || 0) * 100)}% · UBR's loop ${Math.round((x.loop_rate || 0) * 100)}%</span></li>`).join('');
  const site = T.site || {};
  return `<section class="v4-sec"><div class="v4-sh"><span class="sec-eyebrow">03 · What we learned</span><h2>The patrol on the real site</h2><p>The site twin${site.perimeter_m ? `, ${(site.perimeter_m / 1000).toFixed(1)} km of fence` : ''}: every plan on the same intruders and seeds, from 2 to 6 rovers. Members only.</p></div>
    <div class="grid g12"><div class="s6 nx-flat"><h3 class="v4-h4">Intruders found</h3>${v4Lines(ser('detect_rate'), { w: 520, h: 240, r: 120, xname: 'rovers', y0: 0, y1: 1, yfmt: v => Math.round(v * 100) + '%' })}</div>
    <div class="s6 nx-flat"><h3 class="v4-h4">Fence seen within 15 minutes</h3>${v4Lines(ser('fence_fresh_share'), { w: 520, h: 240, r: 120, xname: 'rovers', y0: 0, y1: 1, yfmt: v => Math.round(v * 100) + '%' })}</div></div>
    ${v ? `<ol class="nx-steps" style="margin-top:22px">${v}</ol>` : ''}
    <p class="v4-foot">${v4Esc(pat.summary?.reference ? 'Reference: ' + pat.summary.reference + '. ' : '')}Ships: ${v4Esc(pat.summary?.ships || 'the reference')}${pat.summary?.ships_why ? ' (' + v4Esc(pat.summary.ships_why) + ')' : ''}.</p></section>`;
}

async function nxRun(id) {
  const d = await api('/summary'); setMode(d);
  const pipes = d.runs.filter(r => r.kind === 'pipeline'), cur = (id && { id }) || pipes.find(r => r.status === 'running') || pipes[0];
  if (!cur) return `<section class="v4-hero"><h1>No full run yet</h1><a class="v4-btn" href="#/start">Start a run</a></section>`;
  const r = (await api('/runs/' + cur.id)).run, D = await rpData(r);
  // One source of truth for live/stalled: live_status from the /live endpoint (rpData),
  // the same value rpLive() shows below. r.status alone still says 'running' after the
  // runner has gone quiet, which is how the hero said Live while the section said Stalled.
  const ls = r.live_status || (r.status === 'running' ? 'running' : r.status === 'done' ? 'finished' : r.status);
  const live = ls === 'running', stalled = ls === 'stalled';
  const disp = typeof runDisplayStatus === 'function' ? runDisplayStatus(r) : { key: ls, label: ls };
  LIVE = live; if (typeof setRunBadge === 'function') setRunBadge(ls, r.heartbeat_age_s);
  // A deep link must say which run this is: the hero used to show only the run's name,
  // so #/run/<id> for the current run looked identical to the hub home and the id appeared
  // nowhere. Show the id, start and node under the run line, and put the run in the title.
  // The status is the same live_status label everywhere (runDisplayStatus): a run the hub
  // marked cancelled reads Failed here, in the header badge and in the run list, with the
  // cancellation explained once below instead of a second, conflicting status.
  if (typeof document !== 'undefined') document.title = `${r.name} · Hub`;
  const sup = typeof runSuperseded === 'function' ? runSuperseded(r) : '';
  const runIdLine = `<p class="nx-id mono">${v4Esc(r.id)} · started ${v4Esc(v4Day(Date.parse(r.started)))} ${v4Esc(v4Clock(Date.parse(r.started)))} · ${v4Esc(r.node || '—')} · ${v4Esc(disp.label)}${sup ? ` · ${sup}` : ''}</p>`;
  D.hist = (await api('/runs').catch(() => ({ runs: pipes }))).runs || pipes; const track = v4NightTrack(D);
  if (rpSer(D.pp, 'val/learned').length < 3) {   // the last patrol with a real learning curve, when the last full run's patrol was cut short
    for (const x of D.hist.filter(h => /^patrol policy/.test(h.name || '') && h.id !== D.pat?.id).sort((a, b) => Date.parse(b.started) - Date.parse(a.started)).slice(0, 5)) {
      const f = (await api('/runs/' + x.id).catch(() => null))?.run; if (rpSer(f, 'val/learned').length >= 3) { D.pp = f; break; } } }
  const st = r.summary?.stages || {}, running = V4_LANES.find(([k]) => st[k]?.status === 'running');
  const stallAge = stalled ? rpAge(r.heartbeat_age_s) : null;
  const det = D.det, ep = rpSer(det, 'val/map50', 'val/ema_mAP_50').length, eps = det?.config?.epochs, it = rpSer(D.pat, 'reward').length;
  const doing = stalled ? `Stalled — no heartbeat for ${stallAge}` : !live ? (r.status === 'done' ? 'Finished' : 'Stopped') : running?.[0] === 'train' ? (ep ? `Training the eyes, epoch ${ep}${eps ? ' of ' + eps : ''}` : `Training the eyes, first of ${eps || 'its'} epochs`) : running?.[0] === 'patrol' ? `Training the patrol, iteration ${it || 1}` : running ? running[1] : 'Between stages';
  // the lead: one validation frame re-scored as tonight's detector learns; last run's frames until tonight posts one
  let smp = await epochSamples(det?.config?.samples_key), whose = 'tonight';
  if (!smp && D.pd?.config?.samples_key) { smp = await epochSamples(D.pd.config.samples_key); whose = 'last run'; }
  const pdLabel = typeof prevDetectorLabel === 'function' ? prevDetectorLabel(D.pd) : '';
  const fr = (smp?.frames || []).slice(-4);
  const last = fr.at(-1), series = fr.map(f => [f.epoch + 1, nxFound(f)]);
  const film = last ? `<div class="nx-lead"><div>${typeof filmTiles === 'function' ? filmTiles([{ f: { ...last, w: last.w || smp.w, h: last.h || smp.h, key: last.key || smp.key }, cap: `epoch ${last.epoch + 1}` }]).replace(/<p class="flegend">[\s\S]*?<\/p>/, '') : nxFrame(last, `epoch ${last.epoch + 1}`)}</div>
      <div class="nx-lead-t"><p class="nx-big">${nxFound(last)}<small> of ${last.gt.length}</small></p><p>objects found in this held-out frame by ${whose === 'tonight' ? 'tonight\'s' : 'last run\'s'} detector at epoch ${last.epoch + 1}${last.false_alarms ? `, with ${last.false_alarms} false alarm${last.false_alarms > 1 ? 's' : ''}` : ''}.</p>
      ${v4Lines([{ name: 'found', pts: series, color: V4.cob, w: 2.2 }], { w: 320, h: 140, r: 60, xname: 'epoch', yfmt: v => String(Math.round(v)), y0: 0, y1: last.gt.length, aria: 'objects found in this frame per epoch' })}
      <p class="v4-key"><span><i class="k-ok"></i>found</span><span><i class="k-miss"></i>missed</span><span><i class="k-fa"></i>false alarm</span></p>${whose === 'tonight' ? '' : `<p class="v4-foot">Last run's detector${pdLabel ? `: ${v4Esc(pdLabel)}` : ''}. Tonight's detector replaces this after its first epochs.</p>`}</div></div>` : '';
  const machine = d.telemetry?.length ? `<div class="nx-mach">${computeTimeline(d.telemetry, d.nodes, d.runs, 'gpu_util', 120, 1160)}</div>` : '';
  // 03 · What we learned is two conditional sections — the twin race (needs
  // patrol's twin) and the run-against-run slope (needs a posted scorecard) —
  // so on a live run, before patrol posts, home had no 03 section at all. When
  // neither exists yet, say what tonight has already learned, from the live
  // race series; when either exists it renders instead, as before.
  const twin03 = nxTwin(D.pat), slope03 = v4Slope(D);
  const learned03 = (twin03 || slope03) ? twin03 + slope03 : (typeof v4LearnedSoFar === 'function' ? v4LearnedSoFar(D) : '');
  // 03 must never silently vanish again: if the fallback above ever comes back
  // empty (a script failed to load, a future refactor drops it), home still
  // shows an honest 03 instead of numbering that jumps 02 → 04.
  const learned03Safe = learned03 || `<section class="v4-sec"><div class="v4-sh"><span class="sec-eyebrow">03 · What we learned</span><h2>What tonight has learned so far</h2><p>Nothing scored yet — the detector has not finished its first epoch, and patrol has not run. The twin race and the run-against-run slope appear here once patrol posts.</p></div></section>`;
  const prog = eps ? Math.min(1, ep / eps) : 0, onTrain = running?.[0] === 'train', onPat = running?.[0] === 'patrol';
  const big = stalled ? (onTrain ? String(ep || 1) : onPat ? String(it || 1) : '·') : !live ? '✓' : onTrain ? String(ep || 1) : onPat ? String(it || 1) : '·', sub = stalled ? `stalled${onTrain && eps ? ` at epoch ${ep || 1} of ${eps}` : onPat ? ` at iteration ${it || 1}` : ''}` : !live ? (r.status === 'done' ? 'finished' : 'stopped') : onTrain ? `of ${eps || '?'} epochs` : onPat ? (it === 1 ? 'iteration' : 'iterations') : (running ? running[1].toLowerCase() : 'between stages');
  const dial = nxDial(D, big, sub);
  // Previous runs: three lines at the very bottom, nothing more. The home page is
  // the current run; the archive lives at #/runs. The old eight-row full-run history
  // with stage dots is gone from home — it crowded out the live charts.
  const prev = pipes.filter(p => p.id !== r.id).slice(0, 3).map(p => {
    const pd = typeof runDisplayStatus === 'function' ? runDisplayStatus(p) : { key: p.status, label: p.status };
    const res = p.summary?.test_map50 != null ? `test mAP50 ${p.summary.test_map50.toFixed(3)}` : p.summary?.scorecard ? 'scorecard posted' : (p.live_status || p.status);
    return `<a class="nx-prev-row" href="#/run/${p.id}"><span class="nx-prev-n">${v4Esc(p.name)}</span><span class="nx-prev-s ${v4Esc(pd.key || '')}">${v4Esc(pd.label)}</span><span class="nx-prev-r">${v4Esc(res)}</span><span class="nx-prev-t">${v4Esc(v4Day(Date.parse(p.started)))}</span></a>`;
  }).join('');
  return `<section class="v4-hero nx-hero nx-top">
    <div class="nx-topl"><p class="sec-eyebrow">01 · Tonight — the current run, live</p><p class="v4-runline"><span class="v4-state ${disp.key === 'running' ? 'live' : disp.key}">${v4Esc(disp.label)}</span> ${v4Esc(r.name)}</p>
      ${runIdLine}
      <div class="nx-numrow">${nxDots(onTrain ? prog : live ? 0 : 1)}<div class="nx-num">${v4Esc(big)}<small>${v4Esc(sub)}</small></div></div>
      <h1>${v4Esc(doing)}.</h1>
      ${D.eta && !stalled ? `<p class="nx-eta"><b>${v4Clock(D.eta)}</b> expected finish, Lisbon time</p>` : ''}
      <p class="v4-key nx-rk"><span><i class="k-done"></i>done</span><span><i class="k-run"></i>running</span><span><i class="k-exp"></i>expected</span><span><i class="nx-kn"></i>now</span></p></div>
    <div class="nx-topr">${dial}</div></section>
    ${typeof pxGateBanner === 'function' ? pxGateBanner(r) : ''}
    ${rpLive(D)}
    ${v4Races(D)}
    ${nxParts(r)}
    ${film ? `<section class="v4-sec"><div class="v4-sh"><span class="sec-eyebrow">02 · What happened</span><h2>What the detector sees right now</h2><p>A held-out frame, re-scored as it learns.</p></div>${film}</section>` : ''}
    <section class="v4-sec nx-fold-sec"><details class="nx-fold"><summary>The same night as a timeline, with daylight</summary>${track}</details></section>
    ${learned03Safe}
    ${v4Recipe(r) ? `<div>${v4Recipe(r).replace('v4-sec v4-two', 'nx-inner')}</div>` : ''}
    ${nxModels(D)}
    ${machine ? `<section class="v4-sec"><div class="v4-sh"><h2>The GPU machine</h2><p>Load over the last three days; shaded bands are runs.</p></div>${machine}</section>` : ''}
    <section class="v4-sec nx-prev"><div class="v4-sh"><span class="sec-eyebrow">Archive</span><h2>Previous runs</h2><p>Three lines, nothing more — the full archive is on the Runs page.</p></div><div class="nx-prev-list">${prev}</div><p class="nx-more"><a href="#/runs">All runs →</a></p></section>`;
}

// 04 Models: the model this run is building, as big numbers. The frontier chart —
// every model, accuracy against compute on the same test set — lives in the Lab;
// home shows this run's own model only, never a list of old ones.
function nxModels(D) {
  const det = D.det;
  const val = rpSer(det, 'val/map50', 'val/ema_mAP_50').at(-1)?.[1], test = det?.summary?.test_map50;
  const ep = rpSer(det, 'val/map50', 'val/ema_mAP_50').length, eps = det?.config?.epochs;
  const body = det ? `<div class="nx-models">
      <div class="nx-model"><b>${test != null ? test.toFixed(3) : val != null ? val.toFixed(3) : '–'}</b><span>${test != null ? 'test mAP50, on frames it never trained on' : val != null ? 'validation mAP50 so far — the final exam comes at the end' : 'no score yet'}</span><small><a href="#/run/${v4Esc(det.id)}">${v4Esc(det.name || det.id)}</a></small></div>
      <div class="nx-model"><b>${ep}${eps ? ` <small>of ${eps}</small>` : ''}</b><span>epochs scored</span><small>validation score per epoch, in the races above</small></div>
      <a class="nx-model link" href="#/lab"><b>Lab ↗</b><span>See the frontier</span><small>accuracy against compute, same test set only</small></a></div>`
    : `<p class="v4-foot">The detector has not started yet — the frontier appears in the <a href="#/lab">Lab</a> once it scores.</p>`;
  return `<section class="v4-sec"><div class="v4-sh"><span class="sec-eyebrow">04 · Models</span><h2>The model this run is building</h2><p>One detector, scored on frames it never trained on. The frontier — every model, accuracy against compute — is in the Lab.</p></div>${body}</section>`;
}

function nxParts(r) {   // tonight's run is made of runs: each opens with its curves, architecture, data card and lineage
  const L = r.summary?.links || {}, st = r.summary?.stages || {};
  const parts = [['detector_run', 'Eyes', 'detector training: curves, architecture, data, lineage', 'train'], ['audio_run', 'Ears', 'hearing: per-sound scores and false alarms', 'audio'], ['patrol_run', 'Patrol', 'policy training and the race against UBR\'s loop', 'patrol']].filter(([k]) => L[k]);
  if (!parts.length) return '';
  return `<section class="v4-sec"><div class="v4-sh"><h2>Open each part of this run</h2><p>Every stage is its own run, with its full analytics.</p></div><div class="nx-parts">${parts.map(([k, t, d, s]) => `<a class="nx-part" href="#/run/${v4Esc(L[k])}"><b>${t}</b><span>${d}</span><i class="nx-dot ${st[s]?.status || 'none'}"></i></a>`).join('')}</div></section>`;
}

// ------------------------------------------------------------------ Data
function nxMosaic(man) {   // held-out frames with a person in them, by light (rows) and that person's distance (columns)
  const bands = [[0, 10, 'under 10 m'], [10, 20, '10 to 20 m'], [20, 35, '20 to 35 m'], [35, 999, 'beyond 35 m']], tods = ['day', 'dusk', 'night'];
  const pick = (tod, [lo, hi]) => { const c = man.frames.filter(f => (f.cond?.tod || 'day') === tod && f.gt.some(g => g[0] === 'person' && g[5] != null && g[5] >= lo && g[5] < hi));
    return c.sort((a, b) => (nxFound(a) / a.gt.length) - (nxFound(b) / b.gt.length))[Math.floor(c.length / 2)] || null; };   // the median frame of the cell, not the best
  const cells = tods.map(t => bands.map(b => pick(t, b)));
  if (!cells.flat().some(Boolean)) return '';
  return `<div class="nx-mosaic"><span></span>${bands.map(b => `<span class="nx-col">${b[2]}</span>`).join('')}
    ${tods.map((t, i) => `<span class="nx-rowh">${t}</span>${cells[i].map((f, j) => { if (!f) return '<div class="nx-none">no frame</div>';
      const p = f.gt.filter(g => g[0] === 'person' && g[5] >= bands[j][0] && g[5] < bands[j][1]).sort((a, b) => b[5] - a[5])[0];
      return nxFrame(f, `person at ${Math.round(p[5])} m`, { focus: p.slice(1, 5), verdict: !!p[6] }); }).join('')}`).join('')}</div>`;
}


// how far it sees a person, drawn as reach: a half-disc, light in three slices, distance outward, each cell shaded by the share found
function nxSightFan(by) {
  const P = (by || []).filter(x => x.class === 'person' && x.band !== '?' && x.trials);
  if (!P.length) return '<div class="v4-empty">Appears once a detector is scored with distances.</div>';
  const bands = [...new Set(P.map(x => x.band))].sort((a, b) => parseFloat(a) - parseFloat(b)), tods = ['day', 'dusk', 'night'].filter(t => P.some(x => x.tod === t));
  const W = 640, H = 392, cx = W / 2, cy = H - 34, r0 = 56, rw = Math.min(62, (cy - r0 - 26) / bands.length), mids = { '0-10m': 5, '10-20m': 15, '20-35m': 27.5, '35m+': 42 };
  const ang = (i, k) => Math.PI - (Math.PI / tods.length) * (i + k), pt = (a, r) => [cx + r * Math.cos(a), cy - r * Math.sin(a)];
  const ramp = v => { const a = [226, 224, 219], b = [238, 75, 15], t = Math.max(0, Math.min(1, v)); return `rgb(${a.map((x, i) => Math.round(x + (b[i] - x) * t)).join(',')})`; };
  let g = '';
  tods.forEach((t, i) => {
    const a0 = ang(i, 0), a1 = ang(i, 1), curve = [];
    bands.forEach((b, j) => {
      const c = P.find(x => x.band === b && x.tod === t), ri = r0 + j * rw, ro = ri + rw - 2; if (!c) return;
      const v = c.passes / c.trials, [x0, y0] = pt(a0, ro), [x1, y1] = pt(a1, ro), [x2, y2] = pt(a1, ri), [x3, y3] = pt(a0, ri), [tx, ty] = pt((a0 + a1) / 2, (ri + ro) / 2);
      g += `<path d="M${x0} ${y0}A${ro} ${ro} 0 0 1 ${x1} ${y1}L${x2} ${y2}A${ri} ${ri} 0 0 0 ${x3} ${y3}Z" fill="${ramp(v)}" stroke="var(--bg)" stroke-width="2" data-tip="People ${v4Esc(b)} away at ${t}: ${c.passes} of ${c.trials} found"/><text x="${tx}" y="${ty + 4}" text-anchor="middle" class="nx-fc" style="fill:${v > .6 ? '#eceee9' : 'var(--ink)'}">${Math.round(v * 100)}</text>`;
      if (mids[b] != null) curve.push([mids[b], v]);
    });
    const [lx, ly] = pt((a0 + a1) / 2, r0 + bands.length * rw + 16), an = tods.length > 1 && i === 0 ? 'end' : tods.length > 1 && i === tods.length - 1 ? 'start' : 'middle'; g += `<text x="${lx}" y="${ly}" text-anchor="${an}" class="nx-fl">${t}</text>`;
    let half = null; for (let k = 1; k < curve.length; k++) if (curve[k - 1][1] >= .5 && curve[k][1] < .5) { const f = (curve[k - 1][1] - .5) / (curve[k - 1][1] - curve[k][1]); half = curve[k - 1][0] + f * (curve[k][0] - curve[k - 1][0]); break; }
    const note = half != null ? `half found at about ${Math.round(half)} m` : curve.length && curve.at(-1)[1] >= .5 ? 'still above half at the far band' : curve.length ? 'under half already close in' : '';
    if (note) { g += `<text x="${lx}" y="${ly + 16}" text-anchor="${an}" class="nx-fn">${note}</text>`; }
  });
  g += `<circle cx="${cx}" cy="${cy}" r="${r0 - 6}" fill="none" stroke="var(--ink)" stroke-opacity=".25" stroke-dasharray="1 4"/><circle cx="${cx}" cy="${cy}" r="5" fill="var(--ink)"/>`;
  bands.forEach((b, j) => { const [x, y] = pt(Math.PI, r0 + j * rw + rw / 2); g += `<text x="${x}" y="${cy + 20}" text-anchor="middle" class="nx-fb">${v4Esc(b)}</text>`; });
  g += `<line x1="${cx - r0 - bands.length * rw - 6}" x2="${cx + r0 + bands.length * rw + 6}" y1="${cy}" y2="${cy}" stroke="var(--ink)" stroke-opacity=".5"/>`;
  return `<svg class="v4-svg nx-fan" viewBox="0 0 ${W} ${H}" style="max-width:${W}px" role="img" aria-label="Share of people found by distance and light, drawn as a half-disc centred on the camera">${g}</svg><p class="v4-foot">The camera is the dot. Each cell is the share of people found at that distance in that light.</p>`;
}

async function nxData() {
  const d = await api('/summary'); setMode(d);
  const models = d.items.filter(i => i.type === 'model'), rp = await nxReplay(models);
  const det = models.filter(m => m.card?.eval?.map50 != null).sort((a, b) => Date.parse(b.updated || 0) - Date.parse(a.updated || 0))[0];
  const evs = det?.card?.eval?.run_id ? (await api('/evals?run=' + encodeURIComponent(det.card.eval.run_id) + '&full=1').catch(() => ({ evals: [] }))).evals || [] : [];
  const E = (evs.filter(x => !x.eval?.superseded_by).at(-1) || evs[0])?.eval || det?.card?.eval || {};
  const runs = (await api('/runs').catch(() => ({ runs: [] }))).runs || [];
  const audRun = runs.filter(x => x.summary?.kind === 'audio' && x.summary?.audio?.per_class).sort((a, b) => Date.parse(b.started) - Date.parse(a.started))[0], A = audRun?.summary?.audio || {};
  const ds = d.items.filter(i => i.type === 'dataset'), img = ds.find(x => x.card?.camera_profiles) || ds[0];
  const mosaic = rp ? nxMosaic(rp.man) : '';
  const detail = E.map50 != null && typeof evalDetail === 'function' ? evalDetail(E, null, null) : '';
  const lead = mosaic ? `<h1>Where the detector starts to miss: the same test images, by light and distance.</h1>
      <p class="v4-lede">${v4Esc(rp.name)} on frames it never trained on. Each cell zooms onto one person in the middle frame of its kind, not the best one. Green box found, red dashed missed, amber a false alarm.</p>${mosaic}`
    : `<h1>The detector trains on ${img?.card?.frames ? Number(img.card.frames).toLocaleString('en-GB') : 'rendered'} images from cameras at knee height or lower.</h1>`;
  return `<section class="v4-hero nx-hero"><p class="v4-runline">Data and scores, all simulated unless marked field</p>${lead}</section>
    <section class="v4-sec v4-split"><div><div class="v4-sh"><h2>How far it sees a person</h2><p>${E.images ? `${E.images} held-out images; ` : ''}share found by distance and light. Darker is better.</p></div>${nxSightFan(E.by_range)}</div>
      <div><div class="v4-sh"><h2>How tall a person must be</h2><p>In pixels at the detector's input; camera reach on any robot follows from this and the lens.</p></div>${v4PxCurve(E.person_px)}</div></section>
    <section class="v4-sec"><div class="v4-sh"><h2>The cameras it trains on</h2><p>Each box is a camera family the renderer draws from, by height above ground and width of view. Dashed ones join in the next runs.</p></div>${v4CamSpace()}</section>
    <section class="v4-sec v4-split"><div><div class="v4-sh"><h2>What it hears, and how often it is wrong</h2><p>${A.pooled?.recall != null ? `Finds ${pct(A.pooled.recall, 0)} of sound events overall. ` : ''}A wide gap means many false alarms for that sound.</p></div>${v4Dumbbell(A.per_class)}</div>
      ${(() => { const sc = typeof scaling === 'function' ? scaling(models) : ''; return sc.includes('<svg') ? `<div><div class="v4-sh"><h2>More data, better scores?</h2><p>Each dot is a scored model: test score against training images. Where dots flatten, new kinds of data matter more than more of the same.</p></div>${sc}</div>` : `<div><div class="v4-sh"><h2>What the sounds are</h2><p>${A.clips ? v4Esc(A.clips) + ' clips. ' : ''}Simulated scenes from a 4-microphone array; direction off by ${A.doa?.median_deg != null ? Math.round(A.doa.median_deg) + '°' : '–'} (median) when it hears something.</p></div></div>`; })()}</section>
    ${detail ? `<section class="v4-sec nx-detail"><div class="v4-sh"><h2>The latest detector in detail</h2><p>Per class, per camera, by condition, and whether its confidence can be trusted. <a href="#/lab">Compare models</a> · <a href="#/evaluate/watch">Watch every frame</a></p></div>${detail}</section>` : ''}`;
}

// ------------------------------------------------------------------ Robots
async function nxRobots() {
  const d = await api('/summary'); setMode(d);
  const runs = (await api('/runs')).runs || [];
  const patRuns = runs.filter(r => /^patrol policy/.test(r.name) && r.status === 'done').sort((a, b) => Date.parse(b.started) - Date.parse(a.started));
  let pat = null; for (const r of patRuns.slice(0, 4)) { const f = (await api('/runs/' + r.id).catch(() => null))?.run; if (f?.summary?.telemetry?.summary?.map) { pat = f; break; } }
  const T = pat?.summary?.telemetry?.summary, parts = pat && typeof advancedParts === 'function' ? await advancedParts(pat, null, {}) : {};
  const sp = runs.filter(r => r.name === 'hardware and software spec sweep' && r.status === 'done').sort((a, b) => Date.parse(b.started) - Date.parse(a.started));
  let X = null; for (const r of sp.slice(0, 3)) { const f = (await api('/runs/' + r.id).catch(() => null))?.run; if (f?.summary?.specs) { X = f.summary.specs; if ((X.rows || []).some(x => x.spec === 'platform')) break; } }
  const shift = T?.map ? `<div class="nx-shift"><div>${nxSiteMap(T.map, T.stale_end || T.stale_min?.at(-1)?.[1], T.tracks, 620)}</div><div><h3>One six-hour shift, from above</h3>
      <p>${v4Esc(String(pat.summary?.kit || pat.config?.kit || ['camera', 'radar', 'lidar']).replace(/,/g, ', '))} rovers on a site they never trained on${T.sites?.[0] != null ? ` (site ${v4Esc(T.sites[0])})` : ''}. The fence is coloured by how long since a rover last saw it at the end of the shift; lines are each rover's route.</p><h3 class="nx-h4">The whole shift, segment by segment</h3>${nxStrip(T.stale_min, 460)}<p class="v4-foot">Each row is one fence segment from start to end of the shift. Long dark bands are stretches no rover looked at.</p></div></div>` : '';
  const sim = ['scaling', 'frontier', 'distance', 'ttd'].map(k => parts[k]).filter(Boolean).join('');
  return `<section class="v4-hero nx-hero"><p class="v4-runline">Robots and patrols, simulated on sites they never trained on</p>
    <h1>${shift ? 'Most of the fence goes unwatched for long stretches. Where the rovers drive decides which parts.' : 'The lower the camera, the farther grass reaches into its view.'}</h1>${shift || v4SideView()}</section>
    ${shift ? `<section class="v4-sec"><div class="v4-sh"><h2>The lower the camera, the farther grass reaches into its view</h2><p>Each strip follows one robot's line of sight to the head of a person 20 m away. Red is where 50 cm grass, standing anywhere in it, hides that person.</p></div>${v4SideView()}</section>` : ''}
    ${X && typeof platformFig === 'function' ? `<section class="v4-sec"><div class="v4-sh"><h2>Whole fleets, side by side</h2><p>Three robots of one kind on the same sites. Body figures are the makers' where published; walking power, camera reach and stuck chances are assumed.</p></div>${platformFig(X) || ''}</section>
    <section class="v4-sec"><div class="v4-sh"><h2>Upgrades to one rover</h2><p>Each row is one change: its worst and best option, in points of intruders found.</p></div>${typeof specTornado === 'function' ? specTornado(X, 1040) : ''}</section>` : ''}
    ${sim ? `<section class="v4-sec nx-detail"><div class="v4-sh"><h2>How the patrol behaves</h2><p>More rovers, energy against coverage, detection against distance per sensor, and time to detect.</p></div><div class="grid g12">${sim}</div></section>` : ''}
    ${!X || !sim ? `<section class="v4-sec"><div class="v4-empty nx-wait">${[!X && 'fleet comparison and upgrades', !sim && 'patrol charts'].filter(Boolean).join(' and ')} appear once the spec sweep and the patrol stage of a full run have posted.</div></section>` : ''}
    <section class="v4-sec nx-next"><div class="v4-sh"><h2>What the next runs have to prove</h2><p>The simulator is only as good as its assumptions. These are the open questions, in the order a field trial would answer them.</p></div>
      <ol class="nx-steps">
        <li><b>A real fence at dusk and at night.</b><span>Measure the pixel height at which a person is found half the time, and compare it with the simulated 60 px.</span></li>
        <li><b>The top camera on the rover.</b><span>You noted that the rover has a camera on top. The simulator does not model it yet, so its reach is unmeasured.</span></li>
        <li><b>Rovers and quadrupeds on one shift.</b><span>A mixed fleet, one ground rover and one Go2, on the same route plan. Nothing in the simulator models that yet.</span></li>
        <li><b>Hearing without false alarms.</b><span>Fence rattle is the weakest sound: in the last hearing model, only 38% of its detections were right.</span></li>
      </ol></section>`;
}

// the shift from above, in the hub's own palette: staleness is one sequential hue (pale = just watched, deep rust = unwatched 15 min+)
const nxStale = v => { const t = Math.max(0, Math.min(1, v / 15)), a = [222, 221, 216], b = [238, 75, 15]; return `rgb(${a.map((x, i) => Math.round(x + (b[i] - x) * t)).join(',')})`; };
function nxSiteMap(m, stale, tracks, w = 620) {
  if (!m?.obst) return ''; const G = m.grid, k = w / G; let g = '';
  m.obst.forEach((row, y) => { for (let x = 0; x < row.length; x++) if (row[x] === '#' && x > 1 && y > 1 && x < G - 2 && y < G - 2) g += `<rect x="${x * k}" y="${y * k}" width="${k + .3}" height="${k + .3}" fill="#949c97"/>`; });
  const TC = ['var(--ink)', 'var(--sig)', '#949c97', '#c8cec9'];
  Object.values(tracks || {}).forEach((t, i) => { g += `<polyline points="${t.map(([x, y]) => `${(x + .5) * k},${(y + .5) * k}`).join(' ')}" fill="none" stroke="${TC[i % TC.length]}" stroke-width="1.8" stroke-opacity=".7" stroke-linejoin="round"/>`; });
  (m.segs || []).forEach(([x, y], i) => { const v = stale?.[i] ?? 0; g += `<rect x="${(x + .1) * k}" y="${(y + .1) * k}" width="${k * .8}" height="${k * .8}" rx="${k * .2}" fill="${nxStale(v)}" data-tip="Fence segment ${i + 1}: ${Math.round(v)} min since a rover last saw it"/>`; });
  (m.keys || []).forEach(([x, y], i) => { const X = (x + .5) * k, Y = (y + .5) * k, r = k * 1.3; g += `<polygon points="${X},${Y - r} ${X + r},${Y} ${X},${Y + r} ${X - r},${Y}" fill="var(--ink)" stroke="var(--bg)" data-tip="Key spot ${i + 1}"/>`; });
  (m.docks || []).forEach(([x, y]) => { g += `<rect x="${(x - .6) * k}" y="${(y - .6) * k}" width="${k * 2.2}" height="${k * 2.2}" rx="2" fill="var(--ink)" data-tip="Dock"/>`; });
  const lg = `<p class="v4-key"><span><i style="background:${nxStale(0)}"></i>just watched</span><span><i style="background:${nxStale(7)}"></i>7 min</span><span><i style="background:${nxStale(15)}"></i>15 min or more</span><span><i style="background:var(--ink);width:10px;height:10px;transform:rotate(45deg);border-radius:1px"></i>key spot</span><span><i style="background:#141a18;width:10px;height:10px;border-radius:2px"></i>dock</span>${Object.keys(tracks || {}).map((r, i) => `<span><i style="height:3px;background:${TC[i % TC.length]};border-radius:0"></i>rover ${v4Esc(r)}</span>`).join('')}</p>`;
  return `<svg class="v4-svg" viewBox="0 0 ${w} ${w}" style="max-width:${w}px" role="img" aria-label="Site from above: fence coloured by minutes unwatched, docks, key spots and rover routes">${g}</svg>${lg}`;
}
function nxStrip(stale, w = 460) {   // fence segments (rows) through the shift (columns)
  if (!stale?.length) return ''; const nS = stale[0][1].length, cw = (w - 30) / stale.length, rh = Math.max(3, Math.min(6, 200 / nS)); let g = '';
  stale.forEach(([h, v], j) => v.forEach((m, i) => { g += `<rect x="${30 + j * cw}" y="${i * rh}" width="${cw + .3}" height="${rh + .3}" fill="${nxStale(m)}" data-tip="${h} h, segment ${i + 1}: ${Math.round(m)} min unwatched"/>`; }));
  g += `<text x="30" y="${nS * rh + 16}" class="v4-ax">start</text><text x="${w}" y="${nS * rh + 16}" text-anchor="end" class="v4-ax">${stale.at(-1)[0]} h</text><text x="24" y="${nS * rh / 2}" text-anchor="end" class="v4-ax" transform="rotate(-90 24 ${nS * rh / 2})">fence</text>`;
  return `<svg class="v4-svg" viewBox="0 0 ${w} ${nS * rh + 22}" style="max-width:${w}px" role="img" aria-label="Every fence segment through the shift">${g}</svg>`;
}
