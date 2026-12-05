'use strict';
// huggingJorge, full-run page told as a story: six chapters, one per stage, a progress spine and three headline numbers that grow.
// Everything on it comes from the same /api/runs data as before; nothing here changes what the gym posts. Every number keeps its label
// (SIM, FIELD, DGX, ASSUMED). Loaded after analytics.js (labels, charts, scorecard) and before hub.js.

const CHAPTERS = [
  { id: 'c1', stages: ['render'], short: 'World', title: 'Building the world',
    line: 'We draw thousands of synthetic camera frames of simulated sites, from several camera heights. A slice is locked away as a test the model never sees.' },
  { id: 'c2', stages: ['train'], short: 'Seeing', title: 'Learning to see',
    line: 'The detector looks at each frame, guesses what is in it and where, then is graded on frames it has not trained on. Every lap over the data is an epoch, and the score should climb.' },
  { id: 'c3', stages: ['eval'], short: 'Weather', title: 'Facing bad weather',
    line: 'The final exam on held-out frames, then again with fog, lens raindrops and dusk glare added. The gap shows what bad conditions cost.' },
  { id: 'c4', stages: ['export'], short: 'Speed', title: 'Getting fast enough',
    line: 'A robot has to decide quickly. We convert the model and time it, here on the DGX GPU. The robot computer has not been touched, so its speed is still unknown.' },
  { id: 'c5', stages: ['patrol'], short: 'Patrol', title: 'Learning to patrol',
    line: 'Simulated rovers learn to share a site: where to go, which cue to check, when to charge. Then they face six tests on layouts they have never seen.' },
  { id: 'c6', stages: ['field_fa', 'posted'], short: 'Proof', title: 'What this proves, and what it does not',
    line: 'The night in one tally, every number labelled, and a plain list of what is still unproven.' }];
const SHOWS = ['The pipeline runs end to end and can be repeated: render, train, score, export, patrol, post.', 'How the detector and the patrol policy do on synthetic data, with each number tied to a test set and a label.', 'Whether each result was signed when it was posted (see the badge at the top).'];
const NOT_SHOWS = ['Field performance. No labelled field test set is scored in this run, so no FIELD number is claimed.', 'Speed on the robot computer. Timings here are the DGX GPU only.', 'Anything about mics, radar, lidar, IMU, battery or comms. Those exist only in the patrol sim, with assumed numbers.', 'Safety of any robot. Scenario results are simulator behaviour under assumed conditions, not a safety claim.'];
const ENGINES = { pytorch: 'PyTorch', onnx: 'ONNX', trt_fp16: 'TensorRT FP16' };

const mins = ms => ms < 90e3 ? 'under 2 min' : ms < 5400e3 ? Math.round(ms / 60e3) + ' min' : (ms / 3600e3).toFixed(1) + ' h';
const sNum = (v, d = 3) => v == null ? '–' : (+v).toFixed(d);
const tagsOf = (...l) => l.map(tagFor).join(' ');
const kn = (val, cap, tags, sub = '') => `<div class="kn"><b>${val}</b><span class="kc">${cap} ${tags}</span>${sub ? `<span class="ks">${sub}</span>` : ''}</div>`;
const bar = (label, frac, valHtml, { good = false, sub = '' } = {}) => `<div class="br"><span class="bl">${esc(label)}</span><span class="bt" role="presentation"><i style="width:${Math.max(1.5, Math.min(100, frac * 100)).toFixed(1)}%"${good ? ' class="hi"' : ''}></i></span><span class="bv">${valHtml}</span>${sub ? `<span class="bs">${sub}</span>` : ''}</div>`;
const sdet = (id, title, hint, body, open = false) => `<details class="sd" data-d="${id}"${open ? ' open' : ''}><summary><span>${title}</span><em>${hint}</em></summary><div class="sdb">${body}</div></details>`;
const sub = (t, body) => `<div class="sdi"><h3>${t}</h3>${body}</div>`;
const hero = (cap, tags, body) => `<figure class="hero"><figcaption>${cap} ${tags}</figcaption>${body}</figure>`;
const wait = t => `<div class="hero-wait">${t}</div>`;

function lineHero(pts, { fmt, ylo, yhi, xfmt, aria, w = 640, h = 230 }) {
  if (!pts || pts.length < 2) return wait('The curve appears once a second point arrives.');
  return alt(lineChart({ series: [{ name: aria, color: C[0], pts, width: 2.4 }], xfmt, yfmt: fmt, ylo, yhi, w, h, area: true }), aria);
}
const floorTo = (v, s) => Math.floor(v / s) * s;
const scRow = (S, layer, re) => S.scorecard?.layers?.find(l => l.layer === layer)?.rows?.find(r => re.test(r.name));

function chapterState(order, stages, runStatus) {   // one state per chapter: done, now, next, skipped, failed
  const st = CHAPTERS.map(c => { const ss = c.stages.map(k => stages[k]?.status || 'waiting'); const real = c.stages.filter(k => order.includes(k)).length;
    if (!real) return 'skipped';
    if (ss.includes('failed')) return 'failed';
    if (ss.includes('running')) return 'now';
    if (ss.every(x => x === 'done' || x === 'skipped')) return ss.every(x => x === 'skipped') ? 'skipped' : 'done';
    if (c.stages.includes('posted') && stages.posted?.status === 'done') return 'done';
    return 'next'; });
  if (runStatus === 'running' && !st.includes('now') && !st.includes('failed')) { const i = st.indexOf('next'); if (i >= 0) st[i] = 'now'; }
  return st;
}

function etaTrain(S, det, v50) {   // epochs so far, capped by the training time cap; an estimate, said so
  const N = det?.config?.epochs, s = S.stages?.train; if (!N || !s?.started || s.status !== 'running' || !v50.length) return null;
  const done = v50.at(-1)[0] + 1, el = Date.now() - Date.parse(s.started); if (done >= N) return 'wrapping up';
  let rem = el / done * (N - done); const cap = det.config.max_minutes ? Date.parse(s.started) + det.config.max_minutes * 60e3 - Date.now() : null;
  if (cap != null && cap < rem) rem = Math.max(cap, 0);
  return rem < 60e3 ? 'wrapping up' : 'about ' + mins(rem) + ' left (estimate from the epochs so far)';
}
function etaPatrol(S, pat) {
  const N = pat?.config?.iters, s = S.stages?.patrol, p = pat?.series?.detect_rate; if (!N || !s?.started || s.status !== 'running' || !p?.length) return null;
  const done = p.at(-1)[0] + 1; if (done >= N) return 'wrapping up with the six tests';
  return 'about ' + mins((Date.now() - Date.parse(s.started)) / done * (N - done)) + ' of training left (estimate), then the six tests';
}
function fracOf(k, S, det, pat, v50) {   // progress of a running stage, 0..1, or null when it cannot be derived
  if (k === 'train' && det?.config?.epochs && v50.length) return Math.min(1, (v50.at(-1)[0] + 1) / det.config.epochs);
  if (k === 'patrol' && pat?.config?.iters && pat.series?.detect_rate?.length) return Math.min(1, (pat.series.detect_rate.at(-1)[0] + 1) / pat.config.iters);
  return null;
}

async function vFullRun(r) {
  const S = r.summary || {}, stages = S.stages || {}, order = r.config?.stages || Object.keys(STAGE_NAMES), links = S.links || {};
  LIVE = r.status === 'running';
  const [det, pat] = await Promise.all([links.detector_run ? api('/runs/' + links.detector_run).then(x => x.run).catch(() => null) : null, links.patrol_run ? api('/runs/' + links.patrol_run).then(x => x.run).catch(() => null) : null]);
  const ds = det?.series || {}, ps = pat?.series || {}, v50 = ds['val/map50'] || ds['val/ema_mAP_50'] || [], loss = ds['train/loss'] || [];
  const { parts, fin } = await advancedParts(pat, det, S);
  const state = chapterState(order, stages, r.status), nowI = state.indexOf('now'), doneN = state.filter(x => x === 'done' || x === 'skipped').length;
  const sig = S.attestation ? await signBadge(S.attestation, 'run') : '';
  const edge = det?.summary?.edge, posted = stages.posted?.status === 'done';
  const took = k => { const s = stages[k]; return s?.started && s.ended ? dur(s.started, s.ended) : ''; };
  const stNote = k => stages[k]?.note ? `<p class="note-line">${esc(stages[k].note)}</p>` : '';

  // ---- headline numbers that grow
  const perc = scRow(S, 'perception', /^mAP50 \(all/), patr = scRow(S, 'patrol', /^intruders detected/);
  const bestEdge = (() => { if (!edge?.by_input) return null; const res = Object.keys(edge.by_input).sort((a, b) => b - a); for (const rs of res) for (const k of ['trt_fp16', 'onnx', 'pytorch']) { const v = edge.by_input[rs][k]; if (v?.p95_ms != null) return { res: rs, k, v }; } return null; })();
  const hSee = perc?.value != null ? { v: perc.value, d: 3, sub: perc.before != null ? `held-out test, was ${sNum(perc.before)} for the best earlier model on the same test set` : 'held-out test frames', tags: tagsOf('SIM') }
    : v50.length ? { v: v50.at(-1)[1], d: 3, sub: v50.length > 1 ? `validation, started at ${sNum(v50[0][1])}` : 'validation, after the first epoch', tags: tagsOf('SIM') } : null;
  const hSpeed = bestEdge ? { v: bestEdge.v.p95_ms, d: 1, unit: ' ms', sub: `p95 per frame, ${ENGINES[bestEdge.k] || bestEdge.k} at ${bestEdge.res} px, not the robot computer`, tags: tagsOf('DGX') } : null;
  const pd = ps.detect_rate || [];
  const hPat = patr?.value != null ? { v: patr.value * 100, d: 0, unit: '%', sub: `intruders found${patr.before != null ? `, ground-station rule ${(patr.before * 100).toFixed(0)}%` : ''}`, tags: tagsOf('SIM', 'ASSUMED') }
    : pd.length ? { v: pd.at(-1)[1] * 100, d: 0, unit: '%', sub: pd.length > 1 ? `intruders found in training, started at ${(pd[0][1] * 100).toFixed(0)}%` : 'intruders found in training', tags: tagsOf('SIM', 'ASSUMED') } : null;
  const hl = (id, name, h, soon) => `<div class="hl${h ? '' : ' off'}"><span class="hn">${name}</span>${h ? `<b data-u="${id}" data-num="${h.v}" data-dec="${h.d}" data-unit="${esc(h.unit || '')}">${(+h.v).toFixed(h.d)}${esc(h.unit || '')}</b><span class="hs">${h.tags} ${h.sub}</span>` : `<b class="soft">–</b><span class="hs">${soon}</span>`}</div>`;

  // ---- chapters
  const body = [];
  // 1 world
  { const im = det?.config?.images || S.data_card?.detector?.dataset?.images, dc = S.data_card;
    const L = [];
    if (im) L.push(hero('Frames in the world', tagsOf('SIM'), `<div class="trio3">${[['train', im.train], ['validation', im.valid ?? im.val], ['test, locked away', im.test]].filter(x => x[1] != null).map(([n, v]) => `<div class="big"><b>${fmtN(v)}</b><span>${n}</span></div>`).join('')}</div>`));
    else L.push(hero('Frames in the world', tagsOf('SIM'), wait(state[0] === 'now' ? 'Rendering. The counts appear when the detector run starts.' : 'Counts appear once the detector run starts.')));
    body.push({ hero: L.join(''), nums: '', learned: im ? `The world is built${took('render') ? ' in ' + took('render') : ''}. Finished renders from earlier runs are reused, so this stage can be quick.` : '',
      details: dc ? [sdet('c1-card', 'Data card', 'simulator build, versions, sites, camera profiles and where each number came from', `<div class="grid g12">${dataCardPanel(dc, S.telemetry)}</div>`)] : [] }); }
  // 2 seeing
  { const N = det?.config?.epochs, doneE = v50.length ? v50.at(-1)[0] + 1 : 0, lo = v50.length ? Math.max(0, floorTo(Math.min(...v50.map(p => p[1])) - 0.1, 0.05)) : 0;
    const perCls = Object.keys(ds).filter(k => /AP/.test(k) && !/mAP/.test(k)).slice(0, 8);
    const eta = etaTrain(S, det, v50);
    const L = [hero('Validation mAP50 per epoch', tagsOf('SIM'), det ? lineHero(v50, { fmt: v => v.toFixed(2), ylo: lo, yhi: 1, xfmt: v => Number.isInteger(v) ? 'ep ' + (v + 1) : '', aria: 'Detector validation mAP50 per epoch', w: 640 }) : wait('The detector run links here as soon as training starts.'))];
    const n = det ? [kn(N ? `${doneE} of ${N}` : doneE, 'epochs', ''), v50.length ? kn(sNum(v50.at(-1)[1]), 'validation mAP50', tagsOf('SIM'), v50.length > 1 ? `first epoch ${sNum(v50[0][1])}` : '') : '', ''].join('') : '';
    body.push({ hero: L.join(''), nums: n, learned: stages.train?.status === 'done' && v50.length > 1 ? `Validation mAP50 went from ${sNum(v50[0][1])} after the first epoch to ${sNum(v50.at(-1)[1])} after epoch ${v50.at(-1)[0] + 1} (SIM, validation split, not the test split).` : '',
      details: det ? [sdet('c2-more', 'Loss, per-class scores and settings', 'how wrong it still is, which classes lag',
        sub('Training loss', 'Should fall, then flatten.' + alt(lineChart({ series: [{ name: 'loss', color: C[0], pts: loss }], xfmt: v => Number.isInteger(v) ? 'ep ' + (v + 1) : '', yfmt: v => v.toFixed(2), h: 190 }), 'Detector training loss per epoch')) +
        (perCls.length ? sub('Average precision per class ' + tagsOf('SIM'), alt(lineChart({ series: perCls.map((k, i) => ({ name: k.replace(/^val\//, ''), color: C[(i + 1) % C.length], pts: ds[k] })).filter(x => x.pts.length), xfmt: v => Number.isInteger(v) ? 'ep ' + (v + 1) : '', yfmt: v => v.toFixed(2), h: 210 }), 'Per class average precision per epoch')) : '') +
        sub('Settings', `<dl class="kv">${[['model', `${det.config?.family || ''} ${det.config?.size || ''}${det.config?.params_m ? ' · ' + det.config.params_m + ' M parameters' : ''}`], ['input', det.config?.resolution ? det.config.resolution + ' px' : ''], ['batch', det.config?.batch], ['time cap', det.config?.max_minutes ? det.config.max_minutes + ' min' : ''], ['run', `<a href="#/run/${esc(det.id)}" style="color:var(--amb)">${esc(det.name)}</a> · ${esc(det.status)}`]].filter(x => x[1]).map(([k, v]) => `<dt>${k}</dt><dd>${typeof v === 'string' && v.startsWith('<a') ? v : esc(v)}</dd>`).join('')}</dl>`))] : [] }); }
  // 3 weather
  { const cor = fin?.corruptions, clean = cor?.clean?.map50, by = Object.entries(cor?.by || {});
    const worst = by.length && clean != null ? by.map(([k, v]) => [k, v.map50 ?? 0]).sort((a, b) => a[1] - b[1])[0] : null;
    const L = cor?.by ? hero(`Detector mAP50 on the same ${esc(cor.images)} test images`, tagsOf('SIM', 'ASSUMED'), `<div class="bars">${bar('clean', clean, sNum(clean), { good: true })}${by.map(([k, v]) => bar(k.replace('_', ' '), v.map50 ?? 0, `${sNum(v.map50)} <small>${clean != null ? ((v.map50 - clean) >= 0 ? '+' : '') + ((v.map50 - clean) * 100).toFixed(1) + ' pts' : ''}</small>`)).join('')}</div><p class="fine">Fog, raindrops and glare are drawn onto the image with assumed strengths. They are not real weather on a real lens. Clean here is the same image subset, so it can differ a little from the whole-test-set number.</p>`)
      : hero('Detector under weather and lens effects', tagsOf('SIM', 'ASSUMED'), wait(state[2] === 'now' ? 'Scoring now. The bars appear when the exam finishes.' : 'Appears after the detector is scored.'));
    const nums = [fin?.map50 != null || perc?.value != null ? kn(sNum(perc?.value ?? fin?.map50), 'test mAP50, whole test set', tagsOf('SIM'), perc?.before != null ? `best earlier model on the same test set: ${sNum(perc.before)}` : '') : '', worst ? kn(((worst[1] - clean) * 100).toFixed(1) + ' pts', `worst case: ${esc(worst[0].replace('_', ' '))}`, tagsOf('SIM', 'ASSUMED')) : ''].join('');
    const det3 = [];
    if (fin?.operating_points) det3.push(opPanel(fin));
    if (parts.fa) det3.push(parts.fa);
    if (parts.distance) det3.push(parts.distance);
    body.push({ hero: L, nums, learned: cor?.by && worst ? `Clean test mAP50 ${sNum(clean)}. The worst effect was ${esc(worst[0].replace('_', ' '))} at ${sNum(worst[1])}, a drop of ${((clean - worst[1]) * 100).toFixed(1)} pts (SIM, assumed strengths).` : '',
      details: det3.length ? [sdet('c3-more', 'Operating points and detection by distance', 'recall at a false-alarm budget, each sensor against range', `<div class="grid g12">${det3.join('')}</div>`)] : [] }); }
  // 4 speed
  { const res = edge?.by_input ? Object.keys(edge.by_input).sort((a, b) => b - a)[0] : null, row = res ? edge.by_input[res] : null;
    const eng = row ? Object.entries(ENGINES).map(([k, n]) => [k, n, row[k]]).filter(x => x[2]?.p50_ms != null) : [];
    const mx = Math.max(...eng.map(x => x[2].p50_ms), 1);
    const L = eng.length ? hero(`Time per frame at ${res} px, lower is better`, tagsOf('DGX'), `<div class="bars">${eng.map(([k, n, v]) => bar(n, v.p50_ms / mx, `${sNum(v.p50_ms, 1)} ms <small>p95 ${sNum(v.p95_ms, 1)}</small>`, { good: k === 'trt_fp16' })).join('')}</div><p class="fine">${esc(edge.latency_label || 'DGX GPU, not the robot computer')}. Batch of one image. The robot computer was not touched.</p>`)
      : hero('Time per frame', tagsOf('DGX'), wait(state[3] === 'now' ? 'Exporting and timing now.' : 'Appears after the model is exported.'));
    const nums = bestEdge ? kn(sNum(bestEdge.v.fps, 0) + ' fps', `${ENGINES[bestEdge.k] || bestEdge.k} at ${bestEdge.res} px`, tagsOf('DGX'), 'on the DGX GPU; the robot computer will be slower and is unmeasured') : '';
    body.push({ hero: L, nums, learned: bestEdge ? `${ENGINES[bestEdge.k] || bestEdge.k} at ${bestEdge.res} px takes ${sNum(bestEdge.v.p95_ms, 1)} ms at p95 on the DGX GPU. The number for the robot computer does not exist yet.` : '',
      details: edge ? [sdet('c4-more', 'All sizes and engines', 'p50 and p95 latency, fps, which engines ran', `<div class="grid g12">${edgePanel(edge)}</div>`)] : [] }); }
  // 5 patrol
  { const N = pat?.config?.iters, scn = pat?.summary?.scenarios, done5 = stages.patrol?.status === 'done' && N ? N : pd.length ? pd.at(-1)[0] + 1 : 0, eta = etaPatrol(S, pat);
    const L = hero('Intruders found, per training iteration', tagsOf('SIM', 'ASSUMED'), pat ? lineHero(pd, { fmt: v => pct(v, 0), ylo: 0, yhi: 1, xfmt: v => Number.isInteger(v) ? 'it ' + (v + 1) : '', aria: 'Share of intruders detected per training iteration', w: 640 }) + '<p class="fine">Sensor ranges, hit rates and false alarms are assumed values in the simulator, so watch the trend more than the level.</p>' : wait('The patrol policy links here when its stage starts.'));
    const fam = scn?.families || (pat ? FAMILY_FALLBACK : null), pass = scn?.pass ? Object.values(scn.pass).filter(Boolean).length : null;
    const nums = [pat && N ? kn(`${done5} of ${N}`, 'iterations', '') : '', patr?.value != null ? kn(pct(patr.value, 0), 'intruders found', tagsOf('SIM', 'ASSUMED'), patr.before != null ? `ground-station rule: ${pct(patr.before, 0)}${patr.ci95 ? `, 95% interval ${pct(patr.ci95[0], 0)} to ${pct(patr.ci95[1], 0)}` : ''}` : '') : '', pass != null ? kn(`${pass} of ${Object.keys(scn.pass).length}`, 'scenario targets met', tagsOf('SIM', 'ASSUMED'), 'targets are goals, not claims') : ''].join('');
    const tests = fam ? `<ul class="tests">${Object.entries(fam).map(([f, m]) => { const Lr = scn?.learned?.[f], lv = ps['suite/' + f]?.at(-1), fm = v => f === 'low_battery' ? (v / 60).toFixed(0) + ' min' : pct(v, 0); return `<li><span>${esc(m.title)}</span><b>${Lr ? fm(Lr.value) : lv ? fm(lv[1]) : '–'}</b><i class="${scn?.pass ? (scn.pass[f] ? 'ok' : 'no') : ''}" title="${scn?.pass ? (scn.pass[f] ? 'target met' : 'target not met') : ''}"></i></li>`; }).join('')}</ul>` : '';
    const cur = Object.keys(ps).some(k => k.startsWith('fail/')) ? sub('Learning from failures ' + tagsOf('SIM'), '<p class="fine">Share of training episodes per scenario family that failed. Failed seeds come back changed at 3 times the weight, so falling lines mean it is learning from its misses.</p>' + alt(lineChart({ series: Object.keys(ps).filter(k => k.startsWith('fail/')).map((k, i) => ({ name: scn?.families?.[k.slice(5)]?.title || pat.summary?.scenarios?.families?.[k.slice(5)]?.title || k.slice(5).replace('_', ' '), color: C[i % C.length], pts: ps[k] })), xfmt: v => Number.isInteger(v) ? 'it ' + (v + 1) : '', yfmt: v => pct(v, 0), ylo: 0, yhi: 1, w: 800, h: 250 }), 'Failure rate per scenario family over training')) : '';
    const pk = [['false_alerts_per_h', 'False alerts per rover-hour (assumed sensor rates)', C[4], v => v.toFixed(1)], ['reward', 'Episode reward', C[0], v => fmtN(v)], ['ttd_median_s', 'Time to detect, median seconds', C[1], v => v.toFixed(0)]].filter(([k]) => ps[k]?.length > 1);
    const curves = pk.length ? sub('Other training curves ' + tagsOf('SIM', 'ASSUMED'), `<div class="grid g12">${pk.map(([k, n, col, f]) => `<div class="s6"><h4>${n}</h4>${alt(lineChart({ series: [{ name: n, color: col, pts: ps[k] }], xfmt: v => Number.isInteger(v) ? 'it ' + (v + 1) : '', yfmt: f, h: 170 }), n + ' per iteration')}</div>`).join('')}</div>`) : '';
    const dets = [];
    if (pat) dets.push(sdet('c5-tests', 'The six tests, in full', 'what each one does, its metric, its target and the live value', familyCards(scn, ps) + cur));
    const more = ['frontier', 'scaling', 'ttd', 'fascatter', 'map', 'energy'].map(k => parts[k]).filter(Boolean).join('');
    if (more || curves || S.telemetry) dets.push(sdet('c5-more', 'More charts', 'efficiency against coverage, more rovers, time to detect, site map, energy, sensor telemetry', (curves || '') + (more ? `<div class="grid g12">${more}</div>` : '') + (S.telemetry ? sub('Simulated sensor telemetry ' + tagsOf('SIM', 'ASSUMED'), telemetryView(S.telemetry)) : '')));
    body.push({ hero: L, nums, after: tests ? `<div class="tests-w"><span class="kc">The six tests, live ${tagsOf('SIM', 'ASSUMED')}</span>${tests}</div>` : '', learned: patr?.value != null ? `Found ${pct(patr.value, 0)} of intruders${patr.before != null ? ` against ${pct(patr.before, 0)} for the ground-station rule on the same seeds` : ''} (SIM, assumed sensors)${pass != null ? `, and met ${pass} of ${Object.keys(scn.pass).length} scenario targets` : ''}.` : '', details: dets }); }
  // 6 proof
  { const sc = S.scorecard, ledger = [];
    const add = (name, row, f = v => sNum(v), extra = '') => { if (row?.value != null) ledger.push(`<tr><td>${name}</td><td>${tagFor(row.label)} ${extra}</td><td class="mono">${f(row.value)}</td><td class="mono dim">${row.before != null ? f(row.before) + (row.before_name ? ' ' + esc(row.before_name) : '') : '–'}</td></tr>`); };
    add('Detector mAP50, held-out test', scRow(S, 'perception', /^mAP50 \(all/));
    add('Weakest class recall at 5 false positives per 1,000 frames', (sc?.layers?.find(l => l.layer === 'perception')?.rows || []).filter(x => /<= 5 FP/.test(x.name) && x.value != null).sort((a, b) => a.value - b.value)[0], v => pct(v, 0));
    { const e = (sc?.layers?.find(l => l.layer === 'edge')?.rows || []).filter(x => x.value != null && /trt_fp16|onnx/.test(x.name)).at(-1); if (e) ledger.push(`<tr><td>Speed, ${esc(e.name.split(':')[0].replace(/^(\w+) @/, (m, k) => (ENGINES[k] || k) + ' @'))}</td><td>${tagFor('DGX')}</td><td class="mono nw">p50 ${sNum(e.value, 1)} ms, p95 ${sNum(e.p95, 1)} ms</td><td class="mono dim">–</td></tr>`); }
    add('Intruders found by the learned patrol policy', patr, v => pct(v, 0), tagFor('ASSUMED'));
    add('Fence coverage', scRow(S, 'patrol', /^fence coverage/), v => pct(v, 0), tagFor('ASSUMED'));
    const ff = sc?.layers?.find(l => l.layer === 'field false alarms');
    const L = hero('The night in one tally', '', ledger.length ? `<div class="tw"><table class="ledger"><tr><th>Indicator</th><th>Label</th><th>Value</th><th>Before</th></tr>${ledger.join('')}${ff?.rows?.length ? '' : '<tr><td>Anything measured on real robots or footage</td><td><span class="lab field" title="Measured on real footage">FIELD</span></td><td class="mono">none yet</td><td class="mono dim">–</td></tr>'}</table></div>` : wait(state[5] === 'now' ? 'Posting. The tally is written when the run posts (last stage).' : 'Written when the run posts (last stage).'));
    const two = `<div class="two"><div><h3>What it shows</h3><ul>${SHOWS.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div><div class="not"><h3>What it does not show</h3><ul>${NOT_SHOWS.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div></div>`;
    const learn = (S.learnings || []).length ? `<ul class="learn">${S.learnings.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '<p class="dim">Written when the run posts: what changed against the previous best on the same test set.</p>';
    const dets = [sdet('c6-learn', 'What changed since the last run', 'plain sentences written by the gym', learn, (S.learnings || []).length > 0 && posted), sdet('c6-card', 'Full scorecard', 'every indicator with its label, interval and the previous best', scorecardTable(sc), false)];
    if (parts.spider) dets.push(sdet('c6-spider', 'Scorecard at a glance', 'six axes on one chart', `<div class="grid g12">${parts.spider}</div>`));
    body.push({ hero: L, nums: two, learned: '', details: dets }); }

  // ---- assemble
  const when = (i, c) => { const k = c.stages.find(x => stages[x]?.status === 'running') || c.stages[0], s = stages[k] || {}, st = state[i];
    return st === 'done' ? `<span class="pill done">Done${i < 5 && took(k) ? ' · ' + took(k) : ''}</span>`
      : st === 'now' ? `<span class="pill now"><i class="pulse"></i>Now${s.started ? ' · ' + dur(s.started) : ''}</span>`
      : st === 'failed' ? `<span class="pill bad">Stopped · paste the same line again to resume</span>`
      : st === 'skipped' ? '<span class="pill">Skipped in this run</span>' : '<span class="pill">Coming next</span>'; };
  const chap = CHAPTERS.map((c, i) => { const st = state[i], b = body[i], isNext = st === 'next' || st === 'skipped';
    const ch = `<div class="ch-h"><span class="ch-n" aria-hidden="true">${st === 'done' ? '✓' : i + 1}</span><div><h2><span class="vh">Chapter ${i + 1}: </span>${esc(c.title)}</h2>${when(i, c)}</div></div><p class="ch-p">${esc(c.line)}</p>`;
    const stage = c.stages.find(k => stages[k]?.status === 'running');
    const eta = st === 'now' ? (i === 1 ? etaTrain(S, det, v50) : i === 4 ? etaPatrol(S, pat) : null) : null;
    const fin6 = r.status === 'done' || posted, lastDone = state.lastIndexOf('done', nowI >= 0 ? nowI : 99), full = st !== 'done' || fin6 || i === lastDone;   // older finished chapters fold their chart away while the run is live, so the current chapter stays near the top
    const gridHtml = isNext ? '' : `<div class="ch-g">${b.hero}<div class="ch-n2">${b.nums || ''}</div></div>${b.after || ''}`;
    const inner = isNext ? '' : `${st === 'now' && (eta || (stage && stages[stage]?.note)) ? `<p class="eta">${eta ? esc(eta) : ''}${eta && stages[stage]?.note ? ' · ' : ''}${stage && stages[stage]?.note ? esc(stages[stage].note) : ''}</p>` : ''}${full ? gridHtml : ''}${st === 'done' && b.learned ? `<p class="learned"><b>What it learned.</b> ${b.learned}</p>` : st === 'now' && b.learned ? `<p class="learned"><b>So far.</b> ${b.learned}</p>` : ''}${full ? '' : sdet(c.id + '-view', 'Show the chart and numbers', 'folded while the run moves on', gridHtml)}${(b.details || []).join('')}`;
    return `<section class="chap ${st}${!isNext && !full ? ' cmp' : ''}" id="story-${c.id}" data-k="${c.id}" aria-label="Chapter ${i + 1}: ${esc(c.title)}"${st === 'now' ? ' aria-current="step"' : ''}>${ch}${inner}</section>`; }).join('');
  const fracNow = nowI >= 0 ? (() => { const k = CHAPTERS[nowI].stages.find(x => stages[x]?.status === 'running'); return k ? fracOf(k, S, det, pat, v50) : null; })() : null;
  const p = r.status === 'done' || posted ? 1 : Math.min(1, (doneN + (nowI >= 0 ? (fracNow ?? 0.5) : 0)) / (CHAPTERS.length - 1));
  const spine = `<ol class="spine" aria-label="Chapters of this run" data-u="spine" style="--p:${p.toFixed(3)}">${CHAPTERS.map((c, i) => `<li class="${state[i]}"><button type="button" onclick="storyGo('${c.id}')" ${state[i] === 'now' ? 'aria-current="step"' : ''}><span class="dot">${state[i] === 'done' ? '✓' : i + 1}</span><span class="sl2">${c.short}</span></button></li>`).join('')}</ol>`;
  const where = r.status === 'done' || posted ? 'Finished' : nowI >= 0 ? `Chapter ${nowI + 1} of ${CHAPTERS.length}: ${CHAPTERS[nowI].title}` : state.includes('failed') ? 'Paused: a stage stopped' : 'Starting';
  const stat = `${statusEl(r.status)} · on <span class="mono">${esc(r.node || '–')}</span> · started ${ago(r.started)} · ${r.ended ? 'took' : 'running for'} ${dur(r.started, r.ended)}${LIVE ? ' · <span class="dim">refreshes every 20 s</span>' : ''}`;
  return `<div class="story"><div class="topbar"><a class="back" href="#/gym">&larr; Runs</a><button class="btn present-btn" onclick="togglePresent()" aria-pressed="${!!document.body?.classList.contains('present')}">Presenter view</button></div>
  <header class="sh"><div class="eb">full run · ${esc(r.id)}</div><h1>${esc(r.name)} ${tagsOf('SIM')} ${sig}</h1><p class="sl" data-u="status">${stat}</p>
  <p class="intro">One paste on the training machine, one night. A patrol team learns to see, copes with bad weather, runs fast enough, then learns to patrol together. All of it is simulated and every number carries its label.</p></header>
  <nav class="spine-w" aria-label="Progress"><p class="where" data-u="where">${esc(where)}</p>${spine}</nav>
  <div class="hls">${hl('hl-see', 'Sees', hSee, 'after the first epoch')}${hl('hl-speed', 'Speed', hSpeed, 'after chapter 4')}${hl('hl-pat', 'Patrols', hPat, 'after chapter 5 starts')}</div>
  <div class="chs">${chap}</div></div>`;
}

// ---- the page keeps its place on the 20 s refresh: only changed chapters are swapped, numbers glide, open sections stay open
function storyGo(id) { const el = document.getElementById('story-' + id); if (el) el.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' }); }
const NOANIM = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
function glide(el, to, dec, unit) {
  const from = parseFloat(el.dataset.num); el.dataset.num = to; if (!isFinite(from) || from === to || NOANIM()) { el.textContent = (+to).toFixed(dec) + unit; return; }
  const t0 = performance.now(), D = 900; cancelAnimationFrame(el._raf);
  const step = t => { const k = Math.min(1, (t - t0) / D), e = 1 - Math.pow(1 - k, 3); el.textContent = (from + (to - from) * e).toFixed(dec) + unit; if (k < 1) el._raf = requestAnimationFrame(step); };
  el._raf = requestAnimationFrame(step);
}
function storyMorph(app, html) {
  const old = app.querySelector('.story'); if (!old || !html.includes('class="story"')) return false;
  const t = document.createElement('template'); t.innerHTML = html; const nu = t.content.querySelector('.story');
  const keys = [...nu.querySelectorAll('[data-k]')].map(x => x.dataset.k), oks = [...old.querySelectorAll('[data-k]')].map(x => x.dataset.k);
  if (keys.join() !== oks.join()) return false;
  for (const n of nu.querySelectorAll('[data-k]')) {
    const o = old.querySelector(`[data-k="${n.dataset.k}"]`); if (o.outerHTML === n.outerHTML) continue;
    const openState = {}; o.querySelectorAll('details[data-d]').forEach(d => { openState[d.dataset.d] = d.open; });
    n.querySelectorAll('details[data-d]').forEach(d => { if (d.dataset.d in openState) d.open = openState[d.dataset.d]; });
    o.replaceWith(n);
  }
  const hlO = old.querySelectorAll('.hl'); nu.querySelectorAll('.hl').forEach((n, i) => { const o = hlO[i]; if (!o) return;
    if (o.classList.contains('off') !== n.classList.contains('off')) o.replaceWith(n); else { const a = o.querySelector('.hs'), b = n.querySelector('.hs'); if (a && b && a.innerHTML !== b.innerHTML) a.innerHTML = b.innerHTML; } });
  for (const n of nu.querySelectorAll('[data-u]')) {
    const o = old.querySelector(`[data-u="${n.dataset.u}"]`); if (!o) continue;
    if (n.dataset.num != null) { o.className = n.className; glide(o, +n.dataset.num, +n.dataset.dec, n.dataset.unit || ''); continue; }
    if (o.className !== n.className) o.className = n.className;
    if (o.getAttribute('style') !== n.getAttribute('style')) o.setAttribute('style', n.getAttribute('style') || '');
    if (o.innerHTML !== n.innerHTML) o.innerHTML = n.innerHTML;
  }
  return true;
}

// ---- entry point on the overview and the Runs page: a calm card that says where the latest full run is
function storyEntry(runs) {
  const full = runs.find(r => r.kind === 'pipeline'); if (!full) return '';
  const order = full.config?.stages || Object.keys(STAGE_NAMES), st = chapterState(order, full.summary?.stages || {}, full.status), i = st.indexOf('now');
  const done = st.filter(x => x === 'done' || x === 'skipped').length, fin = full.status === 'done' || st.every(x => x === 'done' || x === 'skipped');
  const head = fin ? 'The latest full run is finished' : i >= 0 ? `Now in chapter ${i + 1} of 6: ${CHAPTERS[i].title}` : st.includes('failed') ? 'A stage stopped; paste the same line to resume' : 'The next full run is starting';
  return `<a class="story-entry" href="#/run/${esc(full.id)}"><div class="se-t"><span class="eb">${fin ? 'Latest full run' : 'Full run in progress'}</span><b>${esc(head)}</b><span class="se-s">Follow it as a story: seeing, weather, speed, patrol, and what it proves. ${tagFor('SIM')}</span></div><ol class="se-d" aria-hidden="true">${st.map(x => `<li class="${x}"></li>`).join('')}</ol><span class="se-go">Follow the story &rarr;</span></a>`;
}
