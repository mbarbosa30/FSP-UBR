const PREV_MEMO = {};
'use strict';
// huggingJorge, full-run page told as a story: six chapters, one per stage, a progress spine and three headline numbers that grow.
// Everything on it comes from the same /api/runs data as before; nothing here changes what the gym posts. Every number keeps its label
// (SIM, FIELD, DGX, ASSUMED). Loaded after analytics.js (labels, charts, scorecard) and before hub.js.

const CHAPTERS = [   // line: static HTML (glossary terms), written here, never from data
  { id: 'c1', stages: ['render'], short: 'World', ill: 'world', title: 'Building the world',
    line: 'Thousands of synthetic frames of simulated sites. A slice is locked away as the final exam.' },
  { id: 'c2', stages: ['train'], short: 'Seeing', ill: 'see', title: 'Learning to see',
    line: `The detector guesses what is in each frame and where. Its score (${gl('mAP50')}) should climb every ${gl('epoch')}.` },
  { id: 'c3', stages: ['eval'], short: 'Weather', ill: 'weather', title: 'Facing bad weather',
    line: 'The final exam, then again with fog, raindrops and glare.' },
  { id: 'c4', stages: ['export'], short: 'Speed', ill: 'speed', title: 'Getting fast enough',
    line: 'Converted and timed on the DGX GPU. The robot computer is not measured yet.' },
  { id: 'c45', stages: ['audio'], short: 'Hearing', ill: 'hear', title: 'Learning to listen',
    line: `Four microphones hear what a camera cannot, and which way it came from (${gl('DoA')}). Then the patrol runs twice: ears on, ears off.` },
  { id: 'c5', stages: ['patrol'], short: 'Patrol', ill: 'patrol', title: 'Learning to patrol',
    line: 'Simulated rovers learn to share a site, then face layouts they have never seen.' },
  { id: 'c55', stages: ['patrol'], short: 'Trust', ill: 'trust', title: 'Can you trust this patrol?',
    line: 'Eight ways to patrol the same unseen sites, an attacker who watches before striking, bigger sites, and a certificate anyone can check.' },
  { id: 'c6', stages: ['field_fa', 'posted'], short: 'Proof', ill: 'proof', title: 'What this proves, and what it does not',
    line: 'The night in one tally, every number labelled.' }];
const CHI = id => CHAPTERS.findIndex(c => c.id === id);
const SHOWS = ['The whole night runs end to end and repeats', 'Every number tied to a test set and a label', 'What the ears add, same seeds on and off', 'Signed results, checked by the hub'];
const NOT_SHOWS = ['Field performance: no real test set yet', 'Speed on the robot: DGX only', 'Real hearing: microphones simulated', 'Radar, lidar, IMU in the field', 'Safety of any robot'];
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
  const st = CHAPTERS.map(c => { const ss = c.stages.filter(k => order.includes(k)).map(k => stages[k]?.status || 'waiting'); const real = c.stages.filter(k => order.includes(k)).length;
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
  const done = p.at(-1)[0] + 1; if (done >= N) return 'wrapping up with the scenario tests';
  return 'about ' + mins((Date.now() - Date.parse(s.started)) / done * (N - done)) + ' of training left (estimate), then the scenario tests';
}
function etaAudio(S, aud) {
  const N = aud?.config?.epochs, s = S.stages?.audio, f = aud?.series?.['val/macro_f1']; if (!N || !s?.started || s.status !== 'running' || !f?.length) return null;
  const done = f.at(-1)[0] + 1; if (done >= N) return 'wrapping up with the test scenes';
  return 'about ' + mins((Date.now() - Date.parse(s.started)) / done * (N - done)) + ' left (estimate from the epochs so far)';
}
function fracOf(k, S, det, pat, v50, aud) {   // progress of a running stage, 0..1, or null when it cannot be derived
  if (k === 'audio' && aud?.config?.epochs && aud.series?.['val/macro_f1']?.length) return Math.min(1, (aud.series['val/macro_f1'].at(-1)[0] + 1) / aud.config.epochs);
  if (k === 'train' && det?.config?.epochs && v50.length) return Math.min(1, (v50.at(-1)[0] + 1) / det.config.epochs);
  if (k === 'patrol' && pat?.config?.iters && pat.series?.detect_rate?.length) return Math.min(1, (pat.series.detect_rate.at(-1)[0] + 1) / pat.config.iters);
  return null;
}

const tipOf = (...t) => glq(t.filter(Boolean).join(' ').replace(/<[^>]+>/g, ''));
const fig = (title, tags, body, note = '', x = {}) => body ? `<figure class="vf${x.wide ? ' wide' : ''}"><figcaption>${title} ${tags}${x.read || note ? ` <abbr class="gl info" tabindex="0" data-tip="${tipOf(x.read, note)}">how to read</abbr>` : ''}</figcaption>${body}${x.means ? `<p class="means">${x.means}</p>` : ''}</figure>` : '';
const sgn = (d, f) => (d >= 0 ? '+' : '') + f(d);

async function vFullRun(r) {
  const S = r.summary || {}, stages = S.stages || {}, order = r.config?.stages || Object.keys(RP_STAGES), links = S.links || {};   // RP_STAGES, as in runpage.js: the old fallback named a constant that never existed anywhere, so any run without config.stages threw ReferenceError here and the router's catch turned #/story into "Could not load the hub"
  LIVE = r.status === 'running';
  const get = id => id ? api('/runs/' + id).then(x => x.run).catch(() => null) : null;
  let [det, pat0, aud, film, studies] = await Promise.all([get(links.detector_run), get(links.patrol_run), get(links.audio_run), filmData().catch(() => null),
    api('/runs?pipeline=' + encodeURIComponent(r.id)).then(x => x.runs || []).catch(() => [])]);
  // the six new tests: from the patrol stage when it has run them, else from a strategy study started beside this run (fsp_patrol/study.py)
  const specs = studies.find(y => y.summary?.kind === 'specs' && y.summary?.specs) || null; studies = studies.filter(y => y.summary?.zoo);
  const study = studies[0] || null, pat = pat0;
  let patT = pat0?.summary?.zoo || !study ? pat0 : { ...(pat0 || {}), summary: { ...(pat0?.summary || {}), zoo: study.summary.zoo, certificate: study.summary.certificate, _study: study.id } };
  if (patT && specs) patT = { ...patT, summary: { ...(patT.summary || {}), _specs: { id: specs.id, X: specs.summary.specs } } };
  const prevRefP = PREV_MEMO[r.id] ? Promise.resolve(PREV_MEMO[r.id]) : (async () => {   // the most recent earlier full run that finished each stage (audio, patrol): tonight's reference while a chapter waits. The detector reference is NOT picked here — it comes from the one shared rule, prevDetectorRun in runpage.js (most recent detector run that started before this run's detector), so the story race can never mean a different run than the home races.
    const all = await api('/runs').then(x => x.runs || []).catch(() => []);
    const pipes = all.filter(x => x.kind === 'pipeline' && x.id !== r.id && Date.parse(x.started) < Date.parse(r.started)).sort((a, b) => Date.parse(b.started) - Date.parse(a.started));
    const pick = (key, ok) => { for (const pp of pipes) { const id = pp.summary?.links?.[key], x = id && all.find(y => y.id === id); if (x && x.status === 'done' && ok(x)) return { id, from: pp }; } return null; };
    const want = [['audio_run', x => x.summary?.audio?.pooled], ['patrol_run', x => x.summary?.detect_rate != null]];
    const got = {}; await Promise.all(want.map(async ([k, ok]) => { const f = pick(k, ok); if (f) got[k] = { run: await get(f.id), from: f.from }; }));
    const durs = {}; for (const [k] of NIGHT_STAGES) { const d = pipes.map(pp => pp.summary?.stages?.[k]).filter(x => x?.status === 'done' && x.started && x.ended).map(x => Date.parse(x.ended) - Date.parse(x.started)).filter(x => x > 0).slice(0, 3).sort((a, b) => a - b); if (d.length) durs[k] = d[Math.floor(d.length / 2)]; }
    Object.defineProperty(got, '_durs', { value: durs, enumerable: false });
    PREV_MEMO[r.id] = got; return got; })();   // earlier runs do not change while this page is open: fetched once
  const pulseP = api('/runs/' + encodeURIComponent(r.id) + '/telemetry').then(x => x.samples || []).catch(() => []);
  const [prevRef, pulseS] = await Promise.all([prevRefP.catch(() => ({})), pulseP]);
  // The one "last run" detector, by the same rule the home races use — never the
  // finished-only pick prevRef used to carry, which meant v6's detector (0.729)
  // while home showed the v7-retry detector (0.91) at the same epoch.
  const pdRun = typeof prevDetectorRun === 'function' ? await prevDetectorRun(r, det).catch(() => null) : null;
  const pdLabel = typeof prevDetectorLabel === 'function' ? prevDetectorLabel(pdRun) : '';
  const smp = await epochSamples(det?.config?.samples_key);
  const AU = aud?.summary?.audio || null, as = aud?.series || {}, af1 = as['val/macro_f1'] || [];
  const ds = det?.series || {}, ps = pat?.series || {}, v50 = ds['val/map50'] || ds['val/ema_mAP_50'] || [], loss = ds['train/loss'] || [];
  const { parts, fin } = await advancedParts(pat, det, S);
  const state = chapterState(order, stages, r.status);
  if (pat && pat.status !== 'running' && !patT?.summary?.zoo && stages.patrol?.status === 'done') state[CHI('c55')] = 'skipped';   // runs before recipe v3 have no strategy zoo
  const nowI = state.indexOf('now'), doneN = state.filter(x => x === 'done' || x === 'skipped').length;
  const sig = S.attestation ? await signBadge(S.attestation, 'run') : '';
  const edge = det?.summary?.edge, posted = stages.posted?.status === 'done', P = pat?.summary || {}, scn = P.scenarios;
  const tel = P.telemetry?.summary || S.telemetry?.summary || (S.telemetry?.hits_per_bin ? S.telemetry : null);
  const took = k => { const s = stages[k]; if (!s?.started || !s.ended) return ''; return Date.parse(s.ended) - Date.parse(s.started) < 60e3 ? 'under a minute' : dur(s.started, s.ended); };
  const ep = x => Number.isInteger(x) ? 'ep ' + (x + 1) : '', it = x => Number.isInteger(x) ? 'it ' + (x + 1) : '';

  // ---- headline numbers that grow
  const perc = scRow(S, 'perception', /^mAP50 \(all/), patr = scRow(S, 'patrol', /^intruders detected/);
  const bestEdge = (() => { if (!edge?.by_input) return null; const res = Object.keys(edge.by_input).sort((a, b) => b - a); for (const rs of res) for (const k of ['trt_fp16', 'onnx', 'pytorch']) { const v = edge.by_input[rs][k]; if (v?.p95_ms != null) return { res: rs, k, v }; } return null; })();
  const pd = ps.detect_rate || [];
  const hSee = perc?.value != null ? { v: perc.value, d: 3, delta: perc.before != null ? sgn(perc.value - perc.before, x => x.toFixed(3)) + ' vs best earlier model' : '', sub: 'held-out test frames', tags: tagsOf('SIM') }
    : fin?.map50 != null ? (() => { const pb = det?.config?.previous_best, same = pb?.test_map50 != null && pb.test_set_sha256 && pb.test_set_sha256 === fin.test_set_sha256;   // the fair before/after: same test frames, same scorer
        return { v: fin.map50, d: 3, delta: same ? sgn(fin.map50 - pb.test_map50, x => x.toFixed(3)) + ' vs the previous best' : '', sub: same ? 'test mAP50 · same test frames, same scorer' : 'test mAP50 · no earlier model on these test frames', tags: tagsOf('SIM') }; })()
    : v50.length ? { v: v50.at(-1)[1], d: 3, delta: 'still training', sub: 'trainer\'s own validation score; the fair test score comes when training ends', tags: tagsOf('SIM') } : null;
  const hSpeed = bestEdge ? { v: bestEdge.v.p95_ms, d: 1, unit: ' ms', delta: '', sub: 'p95 per frame · DGX GPU, not the robot', tags: tagsOf('DGX') } : null;
  const hPat = patr?.value != null ? { v: patr.value * 100, d: 0, unit: '%', delta: patr.before != null ? sgn((patr.value - patr.before) * 100, x => x.toFixed(0)) + ' pts vs ground-station rule' : '', sub: 'intruders found on unseen sites', tags: tagsOf('SIM', 'ASSUMED') }
    : (ps['val/learned'] || []).length ? (() => { const L = ps['val/learned'].at(-1)[1], R = (ps['val/rule'] || []).at(-1)?.[1];   // learned and rule on the same development sites, during training
        return { v: L * 100, d: 0, unit: '%', delta: R != null ? sgn((L - R) * 100, x => x.toFixed(0)) + ' pts vs the rule, same sites' : '', sub: 'intruders found on development sites, while training', tags: tagsOf('SIM', 'ASSUMED') }; })()
    : pd.length ? { v: pd.at(-1)[1] * 100, d: 0, unit: '%', delta: 'practice shifts', sub: 'hardest scenarios on rough ground; the fair score against the rule comes at the end', tags: tagsOf('SIM', 'ASSUMED') } : null;
  const doa = AU?.doa, doaB = AU?.baseline?.doa_oracle_frames;
  const hHear = doa?.median_deg != null ? { v: doa.median_deg, d: 0, unit: '°', down: true, delta: doaB?.median_deg != null ? sgn(doa.median_deg - doaB.median_deg, x => x.toFixed(0)) + '° vs simple baseline' : '', sub: 'median direction error, test scenes', tags: tagsOf('SIM') }
    : af1.length ? { v: af1.at(-1)[1], d: 2, delta: af1.length > 1 ? sgn(af1.at(-1)[1] - af1[0][1], x => x.toFixed(2)) + ' since epoch 1' : '', sub: 'sound F1, validation scenes', tags: tagsOf('SIM') } : null;
  const hl = (id, name, h, soon) => `<div class="hl${h ? '' : ' off'}"><span class="hn">${name}</span>${h ? `<b data-u="${id}" data-num="${h.v}" data-dec="${h.d}" data-unit="${esc(h.unit || '')}">${(+h.v).toFixed(h.d)}${esc(h.unit || '')}</b>${h.delta ? `<span class="hd2${/^[-\u2212]/.test(h.delta) !== !!h.down ? ' dn' : ''}">${esc(h.delta)}</span>` : ''}<span class="hs">${h.tags} ${esc(h.sub)}</span>` : `<b class="soft">–</b><span class="hs">${soon}</span>`}</div>`;

  const body = []; let twoHtml = '';
  // 1 world
  { const im = det?.config?.images || S.data_card?.detector?.dataset?.images, dc = S.data_card, tot = im ? (im.train || 0) + (im.valid ?? im.val ?? 0) + (im.test || 0) : 0;
    const split = im ? `<div class="split" role="img" aria-label="frames per split">${[['train', im.train, VA], ['validation', im.valid ?? im.val, VC[2]], ['test, locked away', im.test, VB]].filter(x => x[1]).map(([n, v, c]) => `<span style="flex:${v};background:${c}" title="${n}: ${v}"></span>`).join('')}</div><div class="trio3">${[['train', im.train], ['validation', im.valid ?? im.val], ['test, locked away', im.test]].filter(x => x[1] != null).map(([n, v]) => `<div class="big"><b>${fmtN(v)}</b><span>${n} · ${pct(v / tot, 0)}</span></div>`).join('')}</div>` : '';
    const wf = typeof frameWaffle === 'function' ? frameWaffle(im) : '';
    body.push({ hero: fig('Frames in the world', tagsOf('SIM'), wf || split || wait(state[0] === 'now' ? 'Rendering. The counts appear when the detector run starts.' : 'Counts appear once the detector run starts.'), '', im ? { read: 'One bar, three parts: frames to learn from, frames to check progress on, and frames locked away for the final exam.', means: `${fmtN(im.test)} frames (${pct(im.test / tot, 0)}) are never seen in training, so the final score is an honest exam, not a memory test.` } : {}), nums: '',
      learned: im ? `Ready${took('render') ? ' in ' + took('render') : ''}: finished renders from earlier runs are reused.` : '',
      details: dc ? [sdet('c1-card', 'Data card', 'simulator build, versions, sites, camera profiles and where each number came from', `<div class="grid g12">${dataCardPanel(dc, S.telemetry)}</div>`)] : [] }); }
  // 2 seeing
  { const N = det?.config?.epochs, doneE = v50.length ? v50.at(-1)[0] + 1 : 0, perCls = Object.keys(ds).filter(k => /AP/.test(k) && !/mAP/.test(k)).slice(0, 8);
    const [lo, hi] = v50.length > 1 ? fitDomain(v50.map(p => p[1]), { clamp: [0, 1], minSpan: 0.04 }) : [0, 1];
    const pb = det?.config?.previous_best, pbRef = [];   // the previous best's validation number comes from the gym scorer, this curve from the trainer's own: not drawn on the same axis
    const chart = det ? vzLine({ h: 200, series: [{ name: 'validation mAP50', pts: v50, color: VA }], refs: pbRef, xfmt: ep, yfmt: v => v.toFixed(3), clamp: [0, 1], minSpan: 0.04, best: true, smooth: true, label: 'Detector validation mAP50 per epoch',
      delta: v50.length > 1 ? `${sgn(v50.at(-1)[1] - v50[0][1], x => x.toFixed(3))} since epoch 1` : null }) + (v50.length > 1 ? contextStrip(lo, hi, v50.at(-1)[1], { fmt: v => v.toFixed(2) }) : '') : wait('The detector run links here as soon as training starts.');
    const n = det ? [kn(N ? `${doneE}<small> / ${N}</small>` : doneE, 'epochs', ''), v50.length ? kn(sNum(v50.at(-1)[1]), 'validation mAP50', tagsOf('SIM'), v50.length > 1 ? `best ${sNum(Math.max(...v50.map(p => p[1])))} · first epoch ${sNum(v50[0][1])}` : '') : ''].join('') : '';
    const lossChart = loss.length > 1 ? vzLine({ series: [{ name: 'loss', pts: loss, color: VA }], xfmt: ep, yfmt: v => v.toFixed(2), smooth: true, label: 'Training loss per epoch', delta: `${sgn(loss.at(-1)[1] - loss[0][1], x => x.toFixed(2))} since epoch 1`, lowerBetter: true }) : '';
    const sm = smallMultiples(perCls.map(k => ({ name: k.replace(/^val\//, '').replace(/^AP_?/, '').replace('_', ' '), pts: ds[k] })), { yfmt: v => v.toFixed(2), label: 'Average precision per class' });
    const fresh = det && det.config?.init === 'coco', pbNote = pbRef.length ? ` Dashed line: the previous best model on the same validation frames, scored before this run started (gym scorer, so close to but not identical with the per-epoch number).` : '';
    const n2 = n + (pb?.test_map50 != null ? kn(sNum(pb.test_map50), 'previous best, test mAP50', tagsOf('SIM'), 'same test frames; the new model is scored against it at the end') : '');
    const tiles = smp?.frames?.length >= 2 ? smp.frames.slice(-4).map(f => ({ f, cap: 'epoch ' + (f.epoch + 1) })) : film ? film.map(x => ({ f: x.f, cap: fsDay(x.made) + (x.run === det?.id ? ' · this run' : '') })) : null;
    const fdn = t => t.f.gt.filter(g => g[6]).length, pre = smp ? 'after ' : 'on ';
    const filmFig = tiles ? fig(smp ? 'One validation frame, epoch by epoch' : 'Same simulated frame, our detector over the last days', tagsOf('SIM'), filmTiles(tiles, { ghost: smp ? '' : 'This run, epoch by epoch. Appears once the trainer posts one sample frame per epoch.' }), smp ? 'The model\'s boxes after each epoch on one fixed validation frame.' : 'Replays the scorer already posted for earlier detectors, matched by scene. Each model had its own test set, so this is one frame, not a score.', { read: 'Green: found. Red dashed: missed. Amber: false alarm.', means: `${fdn(tiles[0])} of ${tiles[0].f.gt.length} objects found ${pre}${tiles[0].cap}, ${fdn(tiles.at(-1))} ${pre}${tiles.at(-1).cap}.` }) : '';
    body.push({ top: filmFig, hero: fig(fresh ? 'Validation mAP50 per epoch, learning from scratch' : 'Validation mAP50 per epoch', tagsOf('SIM'), chart, det && v50.length > 1 ? (fresh ? 'It starts from the public pretrained RF-DETR weights, which know everyday objects but nothing about patrol sites, so the curve climbs as it learns. ' : '') + 'The scale zooms to where the score moves; the strip shows where that sits on 0 to 1.' + pbNote : '', v50.length > 1 ? { read: `Left to right: each ${gl('epoch')}. Up: ${gl('mAP50')}, how well the boxes match (1.0 is perfect). Thin line: each epoch; thick line: the trend.${pbRef.length ? ' Dashed: the previous best model.' : ''}`, means: (() => { const cur = v50.at(-1)[1], d0 = cur - v50[0][1]; const vsPb = pb?.val_map50 != null ? (cur >= pb.val_map50 ? ` It is already ${(cur - pb.val_map50).toFixed(3)} above the previous best.` : ` It is ${(pb.val_map50 - cur).toFixed(3)} below the previous best so far.`) : ''; return `${d0 >= 0 ? 'Climbing' : 'Dipping'}: ${sNum(v50[0][1])} after epoch 1, ${sNum(cur)} now.${vsPb}`; })() } : {}), nums: n2,
      learned: stages.train?.status === 'done' && v50.length > 1 ? `Validation mAP50 went from ${sNum(v50[0][1])} after the first epoch to ${sNum(v50.at(-1)[1])} after epoch ${v50.at(-1)[0] + 1}, best ${sNum(Math.max(...v50.map(p => p[1])))} (SIM, validation split, not the test split).` : '',
      details: det ? [sdet('c2-more', 'Loss, each class and settings', 'how wrong it still is, which classes lag',
        `<div class="vfg">${fig('Training loss', '', lossChart, '', { read: 'How wrong the model still is on the training frames. Lower is better.', means: loss.length > 1 ? `Down from ${loss[0][1].toFixed(2)} to ${loss.at(-1)[1].toFixed(2)}; it should fall, then flatten.` : '' })}${sm ? fig('Average precision per class', tagsOf('SIM'), sm, 'Each panel has its own scale. The number in colour is the change since epoch 1.') : ''}</div>` +
        sub('Settings', `<dl class="kv">${[['model', `${det.config?.family || ''} ${det.config?.size || ''}${det.config?.params_m ? ' · ' + det.config.params_m + ' M parameters' : ''}`], ['input', det.config?.resolution ? det.config.resolution + ' px' : ''], ['batch', det.config?.batch], ['time cap', det.config?.max_minutes ? det.config.max_minutes + ' min' : ''], ['run', `<a href="#/run/${esc(det.id)}">${esc(det.name)}</a> · ${esc(det.status)}`]].filter(x => x[1]).map(([k, v]) => `<dt>${k}</dt><dd>${typeof v === 'string' && v.startsWith('<a') ? v : esc(v)}</dd>`).join('')}</dl>`))] : [] }); }
  // 3 weather
  { const cor = fin?.corruptions, clean = cor?.clean?.map50, by = Object.entries(cor?.by || {}), cols = by.map(([k]) => k);
    const worst = by.length && clean != null ? by.map(([k, v]) => [k, v.map50 ?? 0]).sort((a, b) => a[1] - b[1])[0] : null;
    const rows = cor?.by ? [{ name: 'all classes', strong: true, clean, by: Object.fromEntries(by.map(([k, v]) => [k, v.map50])) }, ...Object.keys(cor.clean?.ap50 || {}).map(c => ({ name: c.replace('_', ' '), clean: cor.clean.ap50[c], by: Object.fromEntries(by.map(([k, v]) => [k, v.ap50?.[c]])) }))] : [];
    const L = cor?.by ? fig(`Clean against fog, raindrops and glare, same ${esc(cor.images)} test images`, tagsOf('SIM', 'ASSUMED'), dumbbell(rows, cols, { fmt: v => v.toFixed(2), label: 'Detector score clean and under each corruption, per class' }), 'Effects are drawn onto the image with assumed strengths, not real weather on a real lens. Clean here is the same image subset, so it can differ a little from the whole-test-set number.', { read: 'Each row is one kind of object. The ring is the clean score; each coloured dot is the score with that effect added. Further left is worse.', means: worst ? `${esc(worst[0].replace('_', ' '))} hurts most: ${((clean - worst[1]) * 100).toFixed(1)} points lower than clean.${rows.length > 1 ? ` The weakest object under it is ${esc((rows.slice(1).map(r => [r.name, r.by[worst[0]]]).filter(x => x[1] != null).sort((a, b) => a[1] - b[1])[0] || ['?'])[0])}.` : ''}` : '' })
      : fig('Detector under weather and lens effects', tagsOf('SIM', 'ASSUMED'), wait(state[2] === 'now' ? 'Scoring now. The chart appears when the exam finishes.' : 'Appears after the detector is scored.'));
    const nums = [fin?.map50 != null || perc?.value != null ? kn(sNum(perc?.value ?? fin?.map50), 'test mAP50, whole test set', tagsOf('SIM'), perc?.before != null ? `best earlier model on the same test set: ${sNum(perc.before)}` : '') : '', worst ? kn(((worst[1] - clean) * 100).toFixed(1) + '<small> pts</small>', `worst case: ${esc(worst[0].replace('_', ' '))}`, tagsOf('SIM', 'ASSUMED')) : ''].join('');
    const oc = fin?.operating_points ? opCurve(fin.operating_points) : '';
    body.push({ hero: L, nums, learned: cor?.by && worst ? `Clean mAP50 ${sNum(clean)} on the subset. The worst effect was ${esc(worst[0].replace('_', ' '))} at ${sNum(worst[1])}, ${((clean - worst[1]) * 100).toFixed(1)} pts lower (SIM, assumed strengths).` : '',
      details: oc ? [sdet('c3-more', 'Operating points', 'recall per class at 1, 5 and 10 false positives per 1,000 frames', fig('Recall at a false-positive budget', tagsOf('SIM'), oc, 'Per hour needs the field frame rate, so it is not converted here.', { read: `Left to right: how many false alarms we allow per 1,000 frames. Up: the share of real objects found (${gl('recall')}). Bars: ${gl('Clopper-Pearson')} 95% ranges. The dashed line is the ${gl('operating point')}.`, means: 'Allowing a few more false alarms buys more finds; the gap between lines shows which objects are hardest.' }) + '<p class="hub-note"><b>False alarms per hour: not available for the detector.</b> The scorer stores false alarms per image and per 1,000 frames; turning that into per hour needs the patrol frame rate, which is not recorded. Patrol false alerts per rover-hour are on the patrol run page.</p>')] : [] }); }
  // 4 speed
  { const ls = edge ? latencyStrip(edge) : '';
    const ring = typeof budgetRing === 'function' && edge ? budgetRing(edge) : '';
    const L = ls ? fig(ring ? 'How much of a 30 fps frame the detector uses' : 'Time per frame by engine, batch of one', tagsOf('DGX'), ring || ls, `${esc(edge.latency_label || 'DGX GPU, not the robot computer')}. The robot computer was not touched; its speed is unknown until measured there. The 30 fps budget assumes a 30 fps camera.`, { read: `Each row is one way of running the model. The bar spans the typical time (p50) to the slow-frame time (${gl('p95')}); left of the dashed line keeps up with a 30 fps camera.`, means: bestEdge ? `The fastest build finishes 95% of frames in ${sNum(bestEdge.v.p95_ms, 1)} ms, about ${Math.max(1, Math.floor(33.3 / bestEdge.v.p95_ms))}x inside a 30 fps budget on this GPU.` : '' }) : fig('Time per frame', tagsOf('DGX'), wait(state[3] === 'now' ? 'Exporting and timing now.' : 'Appears after the model is exported.'));
    const par = edge?.parity?.backends || {}, pk = ['trt_fp16', 'onnx'].find(k => par[k]?.delta_map50_vs_pytorch != null);
    const nums = (bestEdge ? kn(sNum(bestEdge.v.fps, 0) + '<small> fps</small>', `${ENGINES[bestEdge.k] || bestEdge.k} at ${bestEdge.res} px`, tagsOf('DGX'), 'DGX GPU only; the robot computer will be slower and is unmeasured') : '')
      + (pk ? kn((par[pk].delta_map50_vs_pytorch >= 0 ? '+' : '') + sNum(par[pk].delta_map50_vs_pytorch, 3), `${ENGINES[pk]} mAP50 minus PyTorch`, tagsOf('DGX'), `${esc(par[pk].verdict || '')} · same ${esc(edge.parity.images || '')} test frames`) : '');
    body.push({ hero: L, nums, learned: bestEdge ? `${ENGINES[bestEdge.k] || bestEdge.k} at ${bestEdge.res} px takes ${sNum(bestEdge.v.p95_ms, 1)} ms at p95 on the DGX GPU. The number for the robot computer does not exist yet.` : '',
      details: edge ? [sdet('c4-more', 'All sizes and engines', 'p50 and p95 latency, fps, which engines ran', (ring && ls ? fig('Time per frame by engine, batch of one', tagsOf('DGX'), ls) : '') + `<div class="grid g12">${edgePanel(edge)}</div>`)] : [] }); }
  // 4b hearing
  { const N = aud?.config?.epochs, doneA = af1.length ? af1.at(-1)[0] + 1 : 0, LS = P.listening, fams = LS?.families, sen = LS?.benefits?.find(b => b.key === 'sentinel')?.headline;
    const [lo, hi] = af1.length > 1 ? fitDomain(af1.map(p => p[1]), { clamp: [0, 1], minSpan: 0.06 }) : [0, 1];
    const curve = aud ? vzLine({ series: [{ name: 'sound F1', pts: af1, color: VA }], xfmt: ep, yfmt: v => v.toFixed(2), clamp: [0, 1], minSpan: 0.06, best: true, smooth: true, label: 'Hearing model F1 per epoch on validation scenes', delta: af1.length > 1 ? `${sgn(af1.at(-1)[1] - af1[0][1], x => x.toFixed(2))} since epoch 1` : null }) + (af1.length > 1 ? contextStrip(lo, hi, af1.at(-1)[1], { fmt: v => v.toFixed(2) }) : '') : wait(stages.audio?.status === 'running' ? 'The hearing model is warming up. Its curve appears after the first epoch.' : 'The hearing model links here when its stage starts.');
    const L = fig('Hearing model: sound score per epoch', tagsOf('SIM'), curve, aud ? 'Simulated outdoor scenes heard by a 4-microphone ring; microphone positions, rover noise and wind are assumed.' : '', af1.length > 1 ? { read: `Left to right: each ${gl('epoch')}. Up: ${gl('F1')}, how well it names sounds without crying wolf (1.0 is perfect).`, means: `${af1.at(-1)[1] >= af1[0][1] ? 'Climbing' : 'Dipping'}: ${af1[0][1].toFixed(2)} after epoch 1, ${af1.at(-1)[1].toFixed(2)} now.` } : {});
    const fa = AU?.false_alarms;
    const nums = [aud && N ? kn(`${doneA}<small> / ${N}</small>`, 'epochs', '') : '', AU?.pooled?.macro_f1 != null ? kn(sNum(AU.pooled.macro_f1, 2), 'sound F1, test scenes', tagsOf('SIM')) : af1.length ? kn(sNum(af1.at(-1)[1], 2), 'sound F1, validation', tagsOf('SIM')) : '', doa?.median_deg != null ? kn(Math.round(doa.median_deg) + '°', 'median direction error', tagsOf('SIM'), doaB?.median_deg != null ? `simple baseline ${Math.round(doaB.median_deg)}°` : '') : '', fa?.per_hour != null ? kn(sNum(fa.per_hour, 1) + '<small> /h</small>', 'false alarms on background-only audio', tagsOf('SIM'), fa.per_hour_ci95 ? `95% range ${sNum(fa.per_hour_ci95[0], 1)} to ${sNum(fa.per_hour_ci95[1], 1)}` : '') : ''].join('');
    const R = LS?.range_curves, camMax = R?.camera?.day ? Math.max(0, ...R.distance_m.filter((x, j) => R.camera.day[j] > 0)) : null, earMax = R?.hearing?.loud_clear ? Math.max(0, ...R.distance_m.filter((x, j) => R.hearing.loud_clear[j] > 0)) : null;
    const pb = pairedBars(LS, fams), pbRows = Object.entries(LS?.learned || {}).filter(([, v]) => v.on?.detect_rate != null && v.off?.detect_rate != null).map(([f, v]) => [fams?.[f]?.title || f.replace(/_/g, ' '), v.on.detect_rate - v.off.detect_rate]).sort((a, b) => b[1] - a[1]);
    const figs = [
      AU?.doa ? fig('Which way did the sound come from?', tagsOf('SIM'), doaFan(AU.doa, doaB, { w: 560, h: 300 }) + doaFans(AU.doa.by_range_m), '', { read: 'The black line points at the real sound. The blue wedge holds half of the guesses, the pale wedge 9 in 10. Dashed orange: a simple method with no learning. Small fans: the same by distance.', means: `A rover turning to the guessed bearing would usually face within ${Math.round(AU.doa.median_deg)}° of the sound${doaB?.median_deg != null ? `, against ${Math.round(doaB.median_deg)}° for the simple method` : ''}.` }) : '',
      R || AU?.recall_by_range_m ? fig('Hearing against distance: camera, ears and both', tagsOf('SIM', 'ASSUMED'), hearRange(R, AU?.recall_by_range_m), 'Curves are the patrol sim\'s per-look models with assumed parameters; rings are the hearing model measured on simulated scenes.', { read: 'Left to right: distance. Up: the chance of noticing something in one look or listen. Blue: camera. Orange: ears. Green: both together at night.', means: camMax != null && earMax != null ? `In the sim, ears reach about ${earMax} m for a loud sound while the camera sees about ${camMax} m, and at night the two together beat either alone.` : 'The rings show how often the hearing model caught a sound at each distance.' }) : '',
      pb ? fig('What the ears add on patrol', tagsOf('SIM', 'ASSUMED'), pb, `${LS.episodes_per_family || ''} episodes per test and arm; audio parameters assumed unless fed from the SIM hearing model.`, { read: `Each row is a test. Blue: microphones on. Orange: off. Same policy, same rovers, same intruders, same seeds (an ${gl('ablation')}). Whiskers: ${gl('Wilson interval')}.`, means: pbRows.length ? `Biggest gain: ${esc(pbRows[0][0])}, ${pbRows[0][1] >= 0 ? '+' : ''}${(pbRows[0][1] * 100).toFixed(0)} points. ${pbRows.filter(x => x[1] > 0).length} of ${pbRows.length} tests improve with ears.` : '' }) : '',
      sen ? fig('Sentinel: a parked rover keeps listening', tagsOf('SIM', 'ASSUMED'), sentinelChart(sen), 'Power draw is assumed; detections are counted in the low-battery test.', { read: 'Left: power drawn while parked and listening against driving. Right: intruders found in the low-battery test, ears on against off.', means: `With ears, the parked rovers caught ${pct(sen.detect_on, 0)} vs ${pct(sen.detect_off, 0)} without${sen.parked_w != null && sen.moving_w != null ? `, while parked rovers draw ${(+sen.parked_w).toFixed(0)} W instead of ${(+sen.moving_w).toFixed(0)} W driving` : ''}.` }) : ''];
    const hasDoa = !!AU?.doa, ab = [figs[2], figs[3]].filter(Boolean), after = ab.length ? `<div class="vfg duo">${ab.join('')}</div>` : '';
    const dets = [];
    if (hasDoa) dets.push(sdet('c45-curve', 'Training curve and hearing range', 'sound score per epoch, detection against distance', `<div class="vfg">${L}${figs[1] || ''}</div>`));
    if (LS && typeof vListening === 'function') dets.push(sdet('c45-unlock', 'Every listening test in detail', 'sentinel, behind walls, beyond camera range, noisy night, fleet size', vListening(LS)));
    if (aud) dets.push(sdet('c45-run', 'The hearing model run', 'per-class scores, false alarms by trap, size and speed', `<p><a href="#/run/${esc(aud.id)}">Open ${esc(aud.name)} &rarr;</a> ${esc(aud.status)}</p>`));
    body.push({ hero: hasDoa ? figs[0] : L, nums, after, learned: doa?.median_deg != null ? `Half of the bearings land within ${Math.round(doa.median_deg)}° of the true direction${doaB?.median_deg != null ? ` (simple baseline ${Math.round(doaB.median_deg)}°)` : ''}${AU?.pooled?.macro_f1 != null ? `, sound F1 ${sNum(AU.pooled.macro_f1, 2)} on test scenes` : ''} (SIM, assumed acoustics).${pbRows.length ? ` On patrol, ${pbRows.filter(x => x[1] > 0).length} of ${pbRows.length} tests improve with ears.` : ''}` : '', details: dets }); }
  // 5 patrol
  { const N = pat?.config?.iters, done5 = stages.patrol?.status === 'done' && N ? N : pd.length ? pd.at(-1)[0] + 1 : 0, fams = scn?.families || (pat ? FAMILY_FALLBACK : null), pass = scn?.pass ? Object.values(scn.pass).filter(Boolean).length : null;
    const [lo, hi] = pd.length > 1 ? fitDomain(pd.map(p => p[1]), { clamp: [0, 1], minSpan: 0.1 }) : [0, 1];
    const refs = patr?.before != null ? [{ y: patr.before, label: 'ground-station rule' }] : [];
    const L = fig('Intruders found, per training iteration', tagsOf('SIM', 'ASSUMED'), pat ? vzLine({ series: [{ name: 'learned policy', pts: pd, color: VA }], refs, xfmt: it, yfmt: v => pct(v, 0), clamp: [0, 1], minSpan: 0.1, smooth: true, best: true, label: 'Share of intruders detected per training iteration', delta: pd.length > 1 ? `${sgn((pd.at(-1)[1] - pd[0][1]) * 100, x => x.toFixed(0))} pts since iteration 1` : null }) + (pd.length > 1 ? contextStrip(lo, hi, pd.at(-1)[1], { fmt: v => pct(v, 0) }) : '') : wait('The patrol policy links here when its stage starts.'), pat ? 'Sensor ranges, hit rates and false alarms are assumed values in the simulator, so watch the trend more than the level.' : '', pd.length > 1 ? { read: 'Left to right: training iterations. Up: the share of intruders the rovers found.' + (refs.length ? ' Dashed: a fixed ground-station rule on the same seeds.' : ''), means: `${pd.at(-1)[1] >= pd[0][1] ? 'Improving' : 'Slipping'}: ${pct(pd[0][1], 0)} at the start, ${pct(pd.at(-1)[1], 0)} now${patr?.before != null ? `, against ${pct(patr.before, 0)} for the rule` : ''}.` } : {});
    const nums = [pat && N ? kn(`${done5}<small> / ${N}</small>`, 'iterations', '') : '', patr?.value != null ? kn(pct(patr.value, 0), 'intruders found, unseen sites', tagsOf('SIM', 'ASSUMED'), patr.ci95 ? `95% interval ${pct(patr.ci95[0], 0)} to ${pct(patr.ci95[1], 0)}` : '') : '', pass != null ? kn(`${pass}<small> / ${Object.keys(scn.pass).length}</small>`, 'scenario targets met', tagsOf('SIM', 'ASSUMED'), 'targets are goals, not claims') : ''].join('');
    const matrix = pat ? `<div class="after"><h3 class="ah">The ${Object.keys(fams || {}).length || 'six'} tests ${tagsOf('SIM', 'ASSUMED')} <abbr class="gl info" tabindex="0" data-tip="${tipOf('Each tile is one test on layouts never trained on. Big number: the result. Bar and dot: the learned policy with its Wilson interval (a 95% range). Orange diamond: the fixed ground-station rule.')}">how to read</abbr></h3>${scenarioMatrix(scn, ps, fams)}</div>` : '';
    const failK = Object.keys(ps).filter(k => k.startsWith('fail/'));
    const cur = failK.length ? vzLine({ series: failK.map((k, i) => ({ name: fams?.[k.slice(5)]?.title || k.slice(5).replace('_', ' '), pts: ps[k], color: VC[i % VC.length] })), xfmt: it, yfmt: v => pct(v, 0), clamp: [0, 1], minSpan: 0.1, label: 'Failure share per scenario family', endLabel: false }) : '';
    const figs = [fig('Efficiency against detection', tagsOf('SIM', 'ASSUMED'), frontier(P.scaling), 'One point per rover count, 1 to 5, development sites. Up and left is better.'), fig('More rovers, diminishing returns', tagsOf('SIM', 'ASSUMED'), scalingCurve(P.scaling)),
      fig('Detection against distance, per sensor', tagsOf('SIM', 'ASSUMED'), rangeLayers(P.range_curves), 'Steps are the patrol sim\'s assumed sensor models; dots are the camera detector measured on synthetic frames.'), fig('Time to detect', tagsOf('SIM', 'ASSUMED'), ttdCdf(scn), 'Share of intruders found within a given time, per scenario family, learned policy, unseen layouts.'),
      fig('Shift clock', tagsOf('SIM', 'ASSUMED'), tel ? shiftClock(tel) : '', 'Hits per sensor in each half hour of the simulated shift, pooled over the telemetry sites. The sim shift has no day and night split.'), fig('Energy per rover', tagsOf('SIM', 'ASSUMED'), tel ? energyStack(tel) : ''),
      tel?.map ? fig('Site coverage at the end of the shift', tagsOf('SIM'), siteMap(tel.map, tel.stale_min?.at(-1)?.[1], tel.tracks, { w: 460 }) + staleStrip(tel.stale_min, { w: 460 }), 'Fence segments coloured by minutes since a rover last saw them, key spots, docks and each rover track. Below: every segment over the shift.') : '', fig('Learning from failures', tagsOf('SIM'), cur, 'Share of training episodes per family that failed. Failed seeds come back changed at 3 times the weight, so falling lines mean it learns from its misses.')].filter(Boolean);
    const dets = [];
    if (figs.length) dets.push(sdet('c5-more', 'Advanced charts', 'efficiency, scaling, distance, time to detect, shift clock, energy, coverage, curriculum', `<div class="vfg">${figs.join('')}</div>`));
    if (pat) dets.push(sdet('c5-tests', 'The tests, in words', 'what each one does, its metric and its target', familyCards(scn, ps)));
    if (S.telemetry || tel) dets.push(sdet('c5-tel', 'Simulated sensor telemetry', 'detections per sensor, direction of arrival, battery, slips', telemetryView(S.telemetry?.hits_per_bin ? S.telemetry : tel)));
    const night = tel?.map && typeof nightReplay === 'function' ? nightReplay(tel) : '';
    if (night) dets.unshift(sdet('c5-curve', 'How it learned', 'intruders found per training iteration', L));
    body.push({ hero: night ? fig('One simulated night, replayed', tagsOf('SIM', 'ASSUMED'), night, '', { read: 'A held-out site seen from above. Coloured dots: rovers and their recent trail. Fence points glow teal when a rover has just watched them and turn amber, then red, the longer nobody does. Diamonds: key spots. Squares: docks. Press play or drag the slider through the 6 h shift.' }) : L, nums, after: matrix, learned: patr?.value != null ? `Found ${pct(patr.value, 0)} of intruders${patr.before != null ? ` against ${pct(patr.before, 0)} for the ground-station rule on the same seeds` : ''} (SIM, assumed sensors)${pass != null ? `, and met ${pass} of ${Object.keys(scn.pass).length} scenario targets` : ''}.` : '', details: dets }); }
  // 5b trust: proof of patrol, strategy zoo, attacker, scale, the policy's doubt, sim-to-real gap (web/hub/trust.js)
  body.push(typeof trustChapter === 'function' ? trustChapter(patT, S, patT?.summary?._study ? (study.summary?.attestation ? await signBadge(study.summary.attestation, 'strategy study') : '') : pat?.summary?.attestation ? await signBadge(pat.summary.attestation, 'patrol policy') : '') : { hero: '', nums: '', learned: '', details: [] });
  // 6 proof
  { const sc = S.scorecard, ledger = [];
    const add = (name, row, note = '') => { if (row?.value != null) ledger.push({ name, label: row.label || 'SIM', value: row.value, before: row.before, before_name: row.before_name, ci95: row.ci95, n: row.n, note: [row.note, note].filter(Boolean).join(' · ') }); };
    add('Detector mAP50, held-out test', scRow(S, 'perception', /^mAP50 \(all/));
    add('Weakest class recall at 5 false positives per 1,000 frames', (sc?.layers?.find(l => l.layer === 'perception')?.rows || []).filter(x => /<= 5 FP/.test(x.name) && x.value != null).sort((a, b) => a.value - b.value)[0]);
    { const e = (sc?.layers?.find(l => l.layer === 'edge')?.rows || []).filter(x => x.value != null && /trt_fp16|onnx/.test(x.name)).at(-1); if (e) ledger.push({ name: `Speed, ${e.name.split(':')[0].replace(/^(\w+) @/, (m, k) => (ENGINES[k] || k) + ' @')}`, label: 'DGX', value: e.value, p95: e.p95, fps: e.fps, note: 'p50 ms per frame, batch 1' }); }
    add('Intruders found by the learned patrol policy', patr, 'assumed sensor values');
    add('Fence coverage', scRow(S, 'patrol', /^fence coverage/), 'assumed sensor values');
    add('Attack windows a watching attacker finds', scRow(S, 'trust', /^attack window/), 'assumed sensor values');
    add('Route unpredictability, bits per decision', scRow(S, 'trust', /^route unpredictability/));
    add('Energy per km driven', scRow(S, 'trust', /^energy per km/), 'assumed energy draw');
    { const e = (sc?.layers?.find(l => l.layer === 'edge')?.rows || []).find(x => /accuracy vs PyTorch/.test(x.name) && x.value != null); if (e) ledger.push({ name: 'Exported engine against PyTorch, mAP50 difference', label: 'DGX', value: e.value, note: e.note }); }
    const ff = sc?.layers?.find(l => l.layer === 'field false alarms');
    if (!ff?.rows?.length) ledger.push({ name: 'Anything measured on real robots or footage', label: 'FIELD', value: null, note: 'none yet' });
    const L = hero('The night in one tally', '', ledger.length ? (typeof scoreRowsVisual === 'function' ? scoreRowsVisual(ledger) : '') : wait(state[CHI('c6')] === 'now' ? 'Posting. The tally is written when the run posts (last stage).' : 'Written when the run posts (last stage).'));
    twoHtml = `<div class="two2"><div><h3>Shown tonight</h3><ul class="pills ok">${SHOWS.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div><div><h3>Not shown yet</h3><ul class="pills no">${NOT_SHOWS.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div></div>`;
    const learn = (S.learnings || []).length ? `<ul class="learn">${S.learnings.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '<p class="dim">Written when the run posts: what changed against the previous best on the same test set.</p>';
    const dets = [sdet('c6-learn', 'What changed since the last run', 'plain sentences written by the gym', learn, (S.learnings || []).length > 0 && posted), sdet('c6-card', 'Full scorecard', 'every indicator with its label, interval and the previous best', scorecardTable(sc), false)];
    if (parts.spider) dets.push(sdet('c6-spider', 'Scorecard at a glance', 'six axes on one chart', `<div class="grid g12">${parts.spider}</div>`));
    body.push({ hero: L, nums: '', learned: '', details: dets }); }

  // ---- assemble
  const when = (i, c) => { const k = c.stages.find(x => stages[x]?.status === 'running') || c.stages[0], s = stages[k] || {}, st = state[i];
    return st === 'done' ? `<span class="pill done">Done${c.id !== 'c6' && took(k) ? ' · ' + took(k) : ''}</span>`
      : st === 'now' ? `<span class="pill now"><i class="pulse"></i>Now${s.started ? ' · ' + dur(s.started) : ''}</span>`
      : st === 'failed' ? `<span class="pill bad">Stopped · paste the same line again to resume</span>`
      : st === 'skipped' ? '<span class="pill">Skipped in this run</span>' : '<span class="pill">Coming next</span>'; };
  const chap = CHAPTERS.map((c, i) => { const st = state[i], b = body[i], isNext = false; if (st === 'next' || st === 'skipped') return '';
    const ch = `<div class="ch-h"><span class="ch-n" aria-hidden="true">${String(i + 1).padStart(2, '0')}</span><div><h2><span class="vh">Chapter ${i + 1}: </span>${esc(c.title)}</h2><span data-u="pill-${c.id}">${when(i, c)}</span></div></div><p class="ch-p">${c.line}</p>`;
    const stage = c.stages.find(k => stages[k]?.status === 'running');
    const eta = st === 'now' ? (c.id === 'c2' ? etaTrain(S, det, v50) : c.id === 'c45' ? etaAudio(S, aud) : c.id === 'c5' ? etaPatrol(S, pat) : null) : null;
    const fin6 = r.status === 'done' || posted, lastDone = state.lastIndexOf('done', nowI >= 0 ? nowI : 99), full = st !== 'done' || fin6 || i === lastDone;   // older finished chapters fold their chart away while the run is live, so the current chapter stays near the top
    const gridHtml = isNext ? '' : `${b.top || ''}<div class="ch-g${b.nums ? '' : ' solo'}">${b.hero}${b.nums ? `<div class="ch-n2">${b.nums}</div>` : ''}</div>${b.after || ''}`;
    const inner = isNext ? '' : `${st === 'now' && (eta || (stage && stages[stage]?.note)) ? `<p class="eta" data-u="eta-${c.id}">${eta ? esc(eta) : ''}${eta && stages[stage]?.note ? ' · ' : ''}${stage && stages[stage]?.note ? esc(stages[stage].note) : ''}</p>` : ''}${full ? gridHtml : ''}${st === 'done' && b.learned ? `<p class="learned"><b>What it learned.</b> ${b.learned}</p>` : st === 'now' && b.learned ? `<p class="learned"><b>So far.</b> ${b.learned}</p>` : ''}${full ? '' : sdet(c.id + '-view', 'Show the chart and numbers', 'folded while the run moves on', gridHtml)}${(b.details || []).join('')}`;
    const art = typeof ILL !== 'undefined' && ILL[c.ill] ? `<div class="ch-art" aria-hidden="true">${ILL[c.ill]()}</div>` : '';
    return `<section class="chap ${st}${!isNext && !full ? ' cmp' : ''}" id="story-${c.id}" data-k="${c.id}" aria-label="Chapter ${i + 1}: ${esc(c.title)}"${st === 'now' ? ' aria-current="step"' : ''}>${art}<div class="ch-main">${ch}${inner}</div></section>`; }).join('');
  const night = (h => h >= 17 || h < 8)(new Date().getHours()), soonW = night ? 'Coming tonight' : 'Still to come';
  const chip = ([c, i]) => `<li><span class="cn">${String(i + 1).padStart(2, '0')}</span>${esc(c.title)}</li>`;
  const soonC = CHAPTERS.map((c, i) => [c, i]).filter(([, i]) => state[i] === 'next'), skipC = CHAPTERS.map((c, i) => [c, i]).filter(([, i]) => state[i] === 'skipped');
  const coming = soonC.length || skipC.length ? `<section class="coming" id="story-coming" data-k="coming" aria-label="${soonW}">${soonC.length ? `<span class="eb">${soonW}</span><ol>${soonC.map(chip).join('')}</ol>` : ''}${skipC.length ? `<span class="eb">Skipped in this run</span><ol class="sk">${skipC.map(chip).join('')}</ol>` : ''}</section>` : '';
  const fracNow = nowI >= 0 ? (() => { const k = CHAPTERS[nowI].stages.find(x => stages[x]?.status === 'running'); return k ? fracOf(k, S, det, pat, v50, aud) : null; })() : null;
  const p = r.status === 'done' || posted ? 1 : Math.min(1, (doneN + (nowI >= 0 ? (fracNow ?? 0.5) : 0)) / (CHAPTERS.length - 1));
  const imC = det?.config?.images, corW = (() => { const c = fin?.corruptions; if (!c?.by || c.clean?.map50 == null) return null; const w = Object.entries(c.by).sort((a, b) => (a[1].map50 ?? 0) - (b[1].map50 ?? 0))[0]; return `${w[0]} ${(((w[1].map50 ?? 0) - c.clean.map50) * 100).toFixed(1)} pts`; })();
  const micro = [imC ? fmtN((imC.train || 0) + (imC.valid ?? imC.val ?? 0) + (imC.test || 0)) + ' frames' : '', v50.length ? `ep ${v50.at(-1)[0] + 1}${det?.config?.epochs ? '/' + det.config.epochs : ''} · ${sNum(v50.at(-1)[1])}` : '', corW || '', bestEdge ? `${sNum(bestEdge.v.p95_ms, 1)} ms p95` : '', doa?.median_deg != null ? `${Math.round(doa.median_deg)}° direction` : af1.length ? `ep ${af1.at(-1)[0] + 1}${aud?.config?.epochs ? '/' + aud.config.epochs : ''} · F1 ${sNum(af1.at(-1)[1], 2)}` : '', pd.length ? `it ${stages.patrol?.status === 'done' && pat?.config?.iters ? pat.config.iters : pd.at(-1)[0] + 1}${pat?.config?.iters ? '/' + pat.config.iters : ''} · ${pct(pd.at(-1)[1], 0)}` : '', patT?.summary?.zoo?.attacker?.learned ? `${pct(patT.summary.zoo.attacker.learned.exploitability, 0)} windows` : '', posted ? 'posted' : ''].map((m, i) => m || ({ now: 'running', next: 'waiting', skipped: 'skipped', failed: 'stopped', done: 'done' }[state[i]]));
  const spine = `<ol class="spine" aria-label="Chapters of this run" data-u="spine" style="--p:${p.toFixed(3)};--n:${CHAPTERS.length}">${CHAPTERS.map((c, i) => `<li class="${state[i]}"><button type="button" onclick="storyGo('${c.id}')" ${state[i] === 'now' ? 'aria-current="step"' : ''}><span class="dot">${state[i] === 'done' ? '✓' : i + 1}</span><span class="sl2">${c.short}</span><span class="ms">${esc(micro[i])}</span></button></li>`).join('')}</ol>`;
  const ls = r.live_status || (r.status === 'running' ? 'running' : r.status === 'done' ? 'finished' : r.status);
  const disp = typeof runDisplayStatus === 'function' ? runDisplayStatus(r) : { key: ls, label: ls };
  const where = S.superseded_by || r.status === 'cancelled' ? 'Cancelled, replaced by a newer run' : r.status === 'done' || posted ? 'Finished' : nowI >= 0 ? `Chapter ${nowI + 1} of ${CHAPTERS.length}: ${CHAPTERS[nowI].title}` : state.includes('failed') ? 'Paused: a stage stopped' : 'Starting';
  const stat = `${statusEl(disp.key)} · on <span class="mono">${esc(r.node || '–')}</span> · started ${ago(r.started)} · ${r.ended ? 'took' : 'running for'} ${dur(r.started, r.ended)}${LIVE ? ' · <span class="dim">refreshes every 20 s</span>' : ''}`;
  const HN = [['hl-see', 'Sees', hSee, 'seeing'], ['hl-hear', 'Hears', hHear, 'hearing'], ['hl-speed', 'Speed', hSpeed, 'speed'], ['hl-pat', 'Patrols', hPat, 'patrol']];
  const have = HN.filter(x => x[2]), miss = HN.filter(x => !x[2]).map(x => x[3]);
  const missTxt = miss.length ? (r.status === 'running' ? (night ? 'Coming tonight: ' : 'Still to come: ') : 'Not in this run: ') + miss.join(', ') : '';
  // ---- the page: one dark night, one full-height scene per chapter. Each scene says what happens, why it matters and what
  // it found, with its one picture; "Look closer" holds the rest. The 20 s refresh swaps only the scenes that changed.
  const WHY = {
    c1: 'A rover cannot practise on a real airbase every night. A simulated twin lets it practise thousands of nights safely; every number on this page comes from that world, never from a real site.',
    c2: 'Everything starts with the camera. If the rover cannot tell a person from a shadow or a fence post, nothing it does later matters.',
    c3: 'Fog, rain on the lens and low sun are exactly when an intruder chooses to come. A camera model that only works in clear weather is not enough.',
    c4: 'The rover carries a small computer on a battery. The model has to answer fast and cheaply enough to react while driving.',
    c45: 'Sound goes round walls and through the dark. Four microphones tell the rover where to look before the camera can see anything.',
    c5: 'Seeing is not enough: three rovers have to be in the right place at the right time, share the site and still get back to charge.',
    c55: 'A patrol anyone can learn is easy to beat. So it faces an attacker who watches first, sites four times bigger, rough ground and blocked routes.',
    c6: 'Every number is labelled as simulated, assumed or measured. This is what tonight can claim, and what still needs the real field.' };
  const firstKn = h => (h || '').match(/<div class="kn">[\s\S]*?<\/div>/)?.[0] || '';
  const restKn = h => { const f = firstKn(h); return f ? h.replace(f, '') : ''; };
  const ring = (() => { const R = 46, C = 2 * Math.PI * R; return `<svg viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="${R}" fill="none" stroke="rgba(255,255,255,.14)" stroke-width="7"/><circle cx="60" cy="60" r="${R}" fill="none" stroke="var(--im-acc)" stroke-width="7" stroke-linecap="round" stroke-dasharray="${(C * p).toFixed(1)} ${C.toFixed(1)}" transform="rotate(-90 60 60)"/><text x="60" y="67" text-anchor="middle" style="font-size:18.5px;fill:var(--ink);font-weight:300">${Math.round(p * 100)}%</text></svg>`; })();
  const clean = h => { if (!h) return ''; const t = document.createElement('template'); t.innerHTML = h;   // placeholders out: a scene shows data or nothing
    t.content.querySelectorAll('figure').forEach(f => { if (f.querySelector('.hero-wait') && !f.querySelector('svg, img, canvas, table')) f.remove(); });
    t.content.querySelectorAll('.hero-wait').forEach(x => x.remove()); return t.innerHTML.trim(); };
  const hasData = h => /<(svg|img|canvas|table)\b/.test(h || '');
  const scenesA = CHAPTERS.map((c, i) => { const st = state[i], b0 = body[i] || {}, b = { ...b0, hero: clean(b0.hero), top: clean(b0.top), after: clean(b0.after) }, nx = st === 'next' || (st !== 'done' && !hasData(b.hero) && !hasData(b.top));
    if (nx && st !== 'now') return '';
    const stage = c.stages.find(k => stages[k]?.status === 'running');
    const eta = st === 'now' ? (c.id === 'c2' ? etaTrain(S, det, v50) : c.id === 'c45' ? etaAudio(S, aud) : c.id === 'c5' ? etaPatrol(S, pat) : null) : null;
    const note = stage && stages[stage]?.note ? stages[stage].note : '';
    const status = st === 'now' ? `<p class="im-now"><i class="pulse"></i>Happening now${eta && !/NaN/.test(eta) ? ' · ' + esc(eta) : ''}${note ? ' · ' + esc(note) : ''}</p>` : st === 'next' ? `<p class="im-now dim">Starts later${night ? ' tonight' : ''}</p>` : st === 'skipped' ? '<p class="im-now dim">Skipped in this run</p>' : st === 'failed' ? '<p class="im-now bad">This stage stopped</p>' : `<p class="im-now ok">Done${c.id !== 'c6' && took(c.stages[0]) ? ' in ' + took(c.stages[0]) : ''}</p>`;
    const art = typeof ILL !== 'undefined' && ILL[c.ill] ? ILL[c.ill]() : '';
    const RC = PR0 => { const PRx = PR0 || {};
      if (c.id === 'c2' && v50.length) { const L = pdRun?.series; const lv = L ? (L['val/map50'] || L['val/ema_mAP_50'] || []) : []; return raceChart({ tonight: v50, last: lv, lastWhen: pdLabel ? 'last run: ' + pdLabel : 'last run', fmt: v => v.toFixed(3), N: det?.config?.epochs }); }
      if (c.id === 'c45' && af1.length) { const lv = PRx.audio_run?.run?.series?.['val/macro_f1'] || []; const OP = AU?.operating_points?.all_classes || {};   // the way it is used: events caught at a fixed number of false alarms per hour
        const ops = ['1.0', '2.0', '5.0'].map(b => [b, OP[b]]).filter(([, o]) => o), op1 = ops.map(([b, o]) => o?.recall != null ? `<b>${pct(o.recall, 0)}</b> caught at ${(+b).toFixed(0)} false alarm${+b === 1 ? '' : 's'} per hour` : `no setting reaches ${(+b).toFixed(0)} false alarm${+b === 1 ? '' : 's'} per hour`).join(' · ');
        return (op1 ? `<p class="race-n" style="color:var(--body)">As an alarm, on test audio: ${op1}.</p>` : '') + raceChart({ tonight: af1, last: lv, lastWhen: 'last run', fmt: v => v.toFixed(2), N: aud?.config?.epochs }); }
      if (c.id === 'c5' && (ps['val/learned'] || []).length) { const R = ps['val/rule'] || [], lt = (ps['val/learned_ttd_s'] || []).at(-1)?.[1], rt = (ps['val/rule_ttd_s'] || []).at(-1)?.[1]; return (lt != null && rt != null ? `<p class="race-n" style="color:var(--body)">Median time to detection on the same sites: learned <b>${Math.round(lt)} s</b>, rule <b>${Math.round(rt)} s</b>.</p>` : '') + raceChart({ tonight: ps['val/learned'], last: R, lastWhen: 'rule, same sites', vsName: 'the rule', nowName: 'learned', fmt: v => pct(v, 0), dfmt: v => (v * 100).toFixed(0) + ' pts', xname: 'iteration', N: pat?.config?.iters }); }
      if (c.id === 'c5' && pd.length) { const lp = PRx.patrol_run?.run; return raceChart({ tonight: pd, last: lp?.series?.detect_rate || [], lastWhen: 'last run', fmt: v => pct(v, 0), dfmt: v => (v * 100).toFixed(0) + ' pts', xname: 'iteration', N: pat?.config?.iters, smooth: true }); }
      return ''; };
    const race = st === 'done' || st === 'now' ? RC(prevRef) : '';
    if (race) { const dup = { c2: 'Validation mAP50 per epoch', c45: 'Hearing model: sound score per epoch', c5: 'Intruders found, per training iteration' }[c.id];   // the race already draws tonight's curve
      if (dup) { const t = document.createElement('template'); t.innerHTML = b.hero || ''; t.content.querySelectorAll('figure').forEach(f => { if ((f.querySelector('figcaption')?.textContent || '').startsWith(dup)) f.remove(); }); b.hero = t.innerHTML; } }
    const raceFig = race ? `<figure class="vf im-race"><figcaption>${c.id === 'c5' && (ps['val/learned'] || []).length ? 'Learned policy against the rule' : 'Tonight against the last run'} ${tagsOf('SIM')}<span class="dim">${c.id === 'c5' && (ps['val/learned'] || []).length ? ' solid: the learned policy · dashed: the rule · the same development sites and intruders, scored every 25 iterations' : ' solid: tonight · dashed: last run (named on the chart) · same scorer, ' + (c.id === 'c5' ? 'practice shifts (the rule is compared on development sites at the end)' : 'validation frames')}</span></figcaption>${race}</figure>` : '';
    const vis = nx ? `<div class="im-wait">${art}<p>The first numbers are on their way: this picture fills in as soon as the stage posts them.</p></div>` : `${raceFig}${b.top || ''}${b.hero}`;
    const more = nx ? '' : [restKn(b.nums) ? `<div class="im-kns">${restKn(b.nums)}</div>` : '', b.after || '', (b.details || []).join('')].join('');
    return `<section class="im-s im-ch ${st}" id="story-${c.id}" data-k="${c.id}" aria-label="Chapter ${i + 1}: ${esc(c.title)}"${st === 'now' ? ' aria-current="step"' : ''}>
      <div class="im-art" aria-hidden="true">${art}</div>
      <div class="im-grid"><div class="im-text"><p class="im-idx">${String(i + 1).padStart(2, '0')}<span> / ${String(CHAPTERS.length).padStart(2, '0')} · ${esc(c.short)}</span></p>
        <h2>${esc(c.title)}</h2><p class="im-line">${c.line}</p>${status}
        ${nx ? '' : firstKn(b.nums) ? `<div class="im-num">${firstKn(b.nums)}</div>` : ''}
        ${st === 'done' && b.learned ? `<p class="im-learn"><b>What it learned.</b> ${b.learned}</p>` : ''}
        <p class="im-why"><b>Why it matters.</b> ${esc(WHY[c.id] || '')}</p></div>
        <div class="im-vis">${vis}</div></div>
      ${more ? `<details class="im-more" data-d="more-${c.id}"><summary>Look closer <span>every chart and number behind this chapter</span></summary><div class="im-more-b">${more}</div></details>` : ''}</section>`; });
  const scenes = scenesA;
  const spark = (pts, { lo = null, hi = null, ref = null } = {}) => { if (!pts || pts.length < 2) return '';
    const W = 260, H = 56, xs = pts.map(q => q[0]), ys = pts.map(q => q[1]).concat(ref != null ? [ref] : []); const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = lo ?? Math.min(...ys), y1 = hi ?? Math.max(...ys);
    const X = v => 4 + (W - 8) * (v - x0) / Math.max(1e-9, x1 - x0), Y = v => H - 6 - (H - 12) * (v - y0) / Math.max(1e-9, y1 - y0);
    const d = pts.map((q, k) => (k ? 'L' : 'M') + X(q[0]).toFixed(1) + ' ' + Y(q[1]).toFixed(1)).join(''), e = pts.at(-1);
    return `<svg class="im-spark" viewBox="0 0 ${W} ${H}" aria-hidden="true">${ref != null ? `<line x1="4" x2="${W - 4}" y1="${Y(ref)}" y2="${Y(ref)}" stroke="#f47230" stroke-width="1.2" stroke-dasharray="4 3"/>` : ''}<path d="${d} L${X(e[0])} ${H - 4} L${X(pts[0][0])} ${H - 4}Z" fill="rgba(134,182,255,.12)"/><path d="${d}" fill="none" stroke="#9fd8b8" stroke-width="1.8"/><circle cx="${X(e[0])}" cy="${Y(e[1])}" r="3.5" fill="#9fd8b8"/></svg>`; };
  const dayOf = x => { try { return new Date(x.started).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }); } catch { return ''; } };
  const PR = prevRef || {}, pA = PR.audio_run, pP = PR.patrol_run;
  // Detector cards use the same one "last run" detector as the race above, so a
  // waiting chapter and the race never name different runs. Its `when` carries
  // the run's name and date; audio/patrol cards keep the plain date, prefixed
  // by "Last run, " in the template below.
  const pD = pdRun ? { run: pdRun, from: pdRun } : null;
  const prevCard = id => {
    if ((id === 'c2' || id === 'c3' || id === 'c4') && pD?.run) { const R = pD.run, Sx = R.summary || {}, se = R.series || {}, v = se['val/map50'] || se['val/ema_mAP_50'] || [];
      if (id === 'c2') return { pic: spark(v), num: sNum(Sx.best_val_map50), cap: 'validation mAP50, best', when: pdLabel ? 'last run: ' + pdLabel : 'last run' };
      if (id === 'c4') { const e = Sx.edge?.by_input; let b = null; if (e) for (const rs of Object.keys(e).sort((a, b2) => b2 - a)) for (const k of ['trt_fp16', 'onnx', 'pytorch']) if (!b && e[rs][k]?.p95_ms != null) b = e[rs][k].p95_ms;
        return b != null ? { pic: '', num: sNum(b, 1) + '<small> ms</small>', cap: 'per frame, p95, DGX GPU', when: pdLabel ? 'last run: ' + pdLabel : 'last run' } : null; }
      return null; }
    if (id === 'c45' && pA?.run) { const R = pA.run, ear = R.summary?.audio?.patrol_hearing, f = (R.series || {})['val/intrusion_recall_at_budget'] || (R.series || {})['val/macro_f1'] || [];
      if (ear?.pooled_recall != null) return { pic: spark(f), num: sNum(ear.pooled_recall, 2), cap: 'intrusion cues at 1 false alarm per hour', when: 'last run, ' + dayOf(pA.from) };
      return { pic: spark(f), num: sNum(R.summary?.audio?.pooled?.macro_f1, 2), cap: 'classification macro F1, not the patrol ear', when: 'last run, ' + dayOf(pA.from) }; }
    if (id === 'c5' && pP?.run) { const R = pP.run, d = (R.series || {}).detect_rate || [], Sx = R.summary || {};
      return { pic: spark(smoothPts(d), { lo: 0 }), num: pct(Sx.detect_rate, 0), cap: `intruders found on development sites${Sx.baseline_detect_rate != null ? `, against ${pct(Sx.baseline_detect_rate, 0)} for the rule on the same sites` : ''} (curve: its training)`, when: 'last run, ' + dayOf(pP.from) }; }
    if (id === 'c55' && pP?.run?.summary?.zoo?.attacker?.learned) { const A = pP.run.summary.zoo.attacker; return { pic: '', num: pct(A.learned.exploitability, 0), cap: `attack windows found (rule ${pct(A.rule?.exploitability, 0)})`, when: 'last run, ' + dayOf(pP.from) }; }
    return null; };
  const soon = CHAPTERS.map((c, i) => [c, i]).filter(([c, i]) => !scenes[i] && state[i] === 'next');
  const comingHtml = soon.length ? `<section class="im-s im-soon" data-k="soon" aria-label="Still to come"><div class="im-soon-in"><p class="im-kick">${night ? 'Later tonight' : 'Still to come'}</p><h2>${soon.length} more chapter${soon.length > 1 ? 's' : ''} fill in as the night goes on</h2>${Object.keys(PR).length ? '<p class="im-soon-p">Until then, each card shows what the last finished run reached, so tonight has something to beat.</p>' : ''}
    <ol>${soon.map(([c, i]) => `<li id="story-${c.id}"><span class="im-sn">${String(i + 1).padStart(2, '0')}</span><div><b>${esc(c.title)}</b><p>${c.line}</p><p class="im-sw">${esc(WHY[c.id] || '')}</p>${(q => q ? `<div class="im-prev"><span class="im-pl">${esc(q.when)}</span>${q.pic}<b>${q.num}</b><span class="im-pc">${esc(q.cap)}</span></div>` : '')(prevCard(c.id))}</div><span class="im-sa" aria-hidden="true">${typeof ILL !== 'undefined' && ILL[c.ill] ? ILL[c.ill]() : ''}</span></li>`).join('')}</ol></div></section>` : '';
  const rail = `<nav class="im-rail" data-k="rail" aria-label="Chapters"><ol>${CHAPTERS.map((c, i) => `<li class="${state[i]}"><button type="button" onclick="storyGo('${c.id}')"${state[i] === 'now' ? ' aria-current="step"' : ''}><i></i><span>${esc(c.short)}</span><em>${esc(micro[i] || '')}</em></button></li>`).join('')}</ol></nav>`;
  const four = HN.map(([id, name, h, w]) => hl(id, name, h, r.status === 'running' ? (night ? 'later tonight' : 'still to come') : 'not in this run')).join('');
  return `<div class="story imm">
  <section class="im-s im-title" id="story-top" data-k="hero"><div class="im-photo" aria-hidden="true">${TWIN_STILL}</div>
    <div class="im-tin"><nav class="im-tnav"><a class="im-back" href="#/runs">&larr; All runs</a><button type="button" class="tw-btn im-tw" onclick="twinLive(this)">Explore the 3D twin</button></nav>
      <div class="im-tgrid"><div class="im-tl">
        <p class="im-kick">One night of training · ${esc(r.id)} ${tagsOf('SIM')} ${sig}</p>
        <h1>Teaching patrol rovers to see, hear and share a site</h1>
        <p class="im-lead">Tonight a DGX trains every skill a patrol rover needs, in a simulated airbase, then tests it the way an attacker would. Each chapter below fills in as it happens.</p>
        ${S.superseded_by ? `<p class="supersede" role="note">Cancelled and replaced by a newer run. <a href="#/run/${esc(S.superseded_by)}">Follow the new run &rarr;</a></p>` : ''}
        <div class="im-where"><div class="im-ring">${ring}</div><div><b data-u="where">${esc(where)}</b><span class="sl" data-u="status">${stat}</span>${nowI >= 0 ? `<button type="button" class="im-go" onclick="storyGo('${CHAPTERS[nowI].id}')">Go to what is happening now</button>` : ''}${specs ? `<a class="im-spec" href="#/run/${esc(specs.id)}">Hardware what-ifs are ready: what to improve on the rover</a>` : ''}</div></div></div>
        <div class="im-tr">${(() => { const tl = nightTimeline(stages, prevRef?._durs || {}, Date.parse(r.started)); return r.status === 'running' || r.status === 'done' ? `<div class="im-night" data-u="night"><p class="im-nh">${r.status === 'running' ? `The night, expected to finish about <b>${nightHM(tl.end)}</b>` : 'The night'} <span>stage times from earlier runs · hover a bar</span></p>${tl.svg}${nightPulse(pulseS)}</div>` : ''; })()}</div></div>
      <div class="hls im-four">${four}</div></div></section>
  ${rail}
  <div class="im-chs">${scenes.join('')}${comingHtml}
  ${specs?.summary?.specs && typeof specTornado === 'function' ? (() => { const X = specs.summary.specs, v = (X.stacks || []).find(q => q.stack === 'value');
    return `<section class="im-s im-ch done" id="story-specs" data-k="specs" aria-label="What to improve on the rover"><div class="im-grid"><div class="im-text"><p class="im-idx">What if<span> · hardware and software</span></p>
      <h2>What to improve on the rover</h2><p class="im-line">Every spec changed one at a time against the rover as it is now, on ${(X.rows || [])[0]?.vs_base?.sites || 40} sites with the same intruders, then the best changes tried together.</p>
      ${v?.base?.vs_now ? `<div class="im-num"><div class="kn"><b>${ptsOf(v.base.vs_now.mean)}</b><span class="kc">intruders found with the best-value changes together</span><span class="ks">${Object.values(v.choice || {}).map(c => esc(c.label)).join(' + ')} · ${Math.round((v.base.cost_units / X.base.cost_units - 1) * 100)}% more cost</span></div></div>` : ''}
      <p class="im-why"><b>Why it matters.</b> It ranks where money and measurement pay off before anything is bought. Camera image quality is measured on tonight's detector; every other effect and every cost is assumed.</p>
      <a class="im-go" style="display:inline-block;text-decoration:none" href="#/run/${esc(specs.id)}">Open the full what-if sweep</a></div>
      <div class="im-vis"><figure class="vf"><figcaption>Which change moves detection most ${tagsOf('SIM', 'ASSUMED')}<span class="dim"> each row: a spec's worst and best option, in points against the rover as now</span></figcaption>${specTornado(X, 680)}</figure>${specAnswers(X)}</div></div></section>`; })() : ''}
  <section class="im-s im-end" id="story-coming" data-k="two" aria-label="What this proves and what it does not"><div class="im-end-in"><p class="im-kick">After tonight</p><h2>What this run shows, and what it does not</h2>${twoHtml || `<div class="two2"><div><h3>Shown tonight</h3><ul class="pills ok">${SHOWS.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div><div><h3>Not shown yet</h3><ul class="pills no">${NOT_SHOWS.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div></div>`}</div></section></div></div>`;
}

// ---- the page keeps its place on the 20 s refresh: only changed chapters are swapped, numbers glide, open sections stay open
function storyGo(id) { const el = document.getElementById('story-' + id) || document.getElementById('story-coming'); if (el) el.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' }); }
const NOANIM = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
function glide(el, to, dec, unit) {
  const from = parseFloat(el.dataset.num); el.dataset.num = to; if (!isFinite(from) || from === to || NOANIM()) { el.textContent = (+to).toFixed(dec) + unit; return; }
  const t0 = performance.now(), D = 900; cancelAnimationFrame(el._raf);
  const step = t => { const k = Math.min(1, (t - t0) / D), e = 1 - Math.pow(1 - k, 3); el.textContent = (from + (to - from) * e).toFixed(dec) + unit; if (k < 1) el._raf = requestAnimationFrame(step); };
  el._raf = requestAnimationFrame(step);
}
const sameish = (o, n) => { const strip = x => { const c = x.cloneNode(true); c.querySelectorAll('details[open]').forEach(d => d.removeAttribute('open')); c.querySelectorAll('[data-u]').forEach(d => { d.innerHTML = ''; d.removeAttribute('data-num'); }); c.classList.remove('settled'); if (c.classList.contains('tw-media')) c.innerHTML = ''; return c.outerHTML; }; return o.outerHTML === n.outerHTML || strip(o) === strip(n); };   // open folds the viewer toggled are not a data change
function storyMorph(app, html) {
  const old = app.querySelector('.story'); if (!old || !html.includes('class="story"')) return false;
  const t = document.createElement('template'); t.innerHTML = html; const nu = t.content.querySelector('.story');
  const keys = [...nu.querySelectorAll('[data-k]')].map(x => x.dataset.k), oks = [...old.querySelectorAll('[data-k]')].map(x => x.dataset.k);
  if (keys.join() !== oks.join()) return false;
  for (const n of nu.querySelectorAll('[data-k]')) {
    const o = old.querySelector(`[data-k="${n.dataset.k}"]`); if (sameish(o, n)) continue;
    const openState = {}; o.querySelectorAll('details[data-d]').forEach(d => { openState[d.dataset.d] = d.open; });
    n.querySelectorAll('details[data-d]').forEach(d => { if (d.dataset.d in openState) d.open = openState[d.dataset.d]; });
    n.classList.add('settled'); o.replaceWith(n);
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

// The in-hub story page (#/story): the current full run told as six chapters
// (vFullRun). It was dead code — no route called it, the nav Story link left the
// hub for the main site, and #/story rendered "Not found". The nav now points
// here, so the story lives inside the hub.
async function nxStory() {
  const d = await api('/summary'); setMode(d);
  const pipes = (d.runs || []).filter(r => r.kind === 'pipeline');
  const cur = pipes.find(r => r.status === 'running') || pipes[0];
  if (!cur) return `<section class="v4-hero"><h1>No full run yet</h1><a class="v4-btn" href="#/start">Start a run</a></section>`;
  const r = (await api('/runs/' + cur.id)).run;
  const ls = r.live_status || (r.status === 'running' ? 'running' : r.status === 'done' ? 'finished' : r.status);
  if (typeof setRunBadge === 'function') setRunBadge(ls, r.heartbeat_age_s);
  return vFullRun(r);
}
