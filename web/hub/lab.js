'use strict';
// Model Lab: compact architecture inventory and evidence-first comparisons.
// All numeric marks are sourced from the hub cards. No fabricated training curves or robot latencies.
const LAB_F = { sha: '', scorer: '', label: '', family: '', recipe: '', maxLat: '', sort: 'map', limit: 10 };   // Lab filters, kept across the 20 s refresh
function labBind() {
  const q = s => document.querySelector(s);
  const bind = (id, key) => { const el = q(id); if (el) el.onchange = e => { LAB_F[key] = e.target.value; LAB_F.limit = 10; render(false); }; };
  bind('#lf-sha', 'sha'); bind('#lf-scorer', 'scorer'); bind('#lf-label', 'label'); bind('#lf-family', 'family'); bind('#lf-recipe', 'recipe'); bind('#lf-sort', 'sort');
  const lat = q('#lf-lat'); if (lat) lat.onchange = e => { LAB_F.maxLat = e.target.value; LAB_F.limit = 10; render(false); };
  const more = q('#lab-more'); if (more) more.onclick = () => { LAB_F.limit += 10; render(false); };
}
function labModelBars(list) {
  // One horizontal bar per scored model: mAP50 as the bar, 95% bootstrap interval
  // as the whisker where the score stored one, HOST latency at the end, test set and
  // scorer under the name. Bars follow the page's sort and filters; each bar links
  // to the model. No number is invented: a model with no interval gets no whisker.
  if (!list.length) return '<div class="ml-chart-empty">No scored models match these filters.</div>';
  const W = 760, rh = 40, m = { l: 210, r: 150, t: 6 }, H = m.t + list.length * rh + 22;
  const X = v => m.l + (v / 100) * (W - m.l - m.r);
  const escB = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  let g = '';
  for (const t of [0, 25, 50, 75, 100]) g += `<line x1="${X(t)}" x2="${X(t)}" y1="${m.t - 2}" y2="${H - 20}" class="ml-gridline"/><text x="${X(t)}" y="${H - 6}" text-anchor="middle" class="ml-axis-text">${t}%</text>`;
  list.forEach((mm, i) => {
    const y = m.t + i * rh + rh / 2, v = mm.map50 * 100;
    const name = mm.name.length > 28 ? mm.name.slice(0, 27) + '…' : mm.name;
    const sub = mm.sha ? `test ${escB(String(mm.sha).slice(0, 8))}${mm.scorer != null ? ` · scorer v${escB(mm.scorer)}` : ' · scorer not recorded'}` : 'test set unknown — not comparable';
    const tip = `${mm.name} · mAP50 ${v.toFixed(1)}%${mm.ci ? ` (95% CI ${(mm.ci[0] * 100).toFixed(1)}–${(mm.ci[1] * 100).toFixed(1)}%)` : ' (no interval stored — scored before intervals were recorded)'} · ${mm.latency == null ? 'latency n/a' : mm.latency.toFixed(1) + ' ms HOST ' + mm.latencyMetric}`;
    const ci = mm.ci ? `<line x1="${X(mm.ci[0] * 100)}" x2="${X(mm.ci[1] * 100)}" y1="${y - 2}" y2="${y - 2}" class="ml-bar-ci"/><line x1="${X(mm.ci[0] * 100)}" x2="${X(mm.ci[0] * 100)}" y1="${y - 8}" y2="${y + 4}" class="ml-bar-ci-cap"/><line x1="${X(mm.ci[1] * 100)}" x2="${X(mm.ci[1] * 100)}" y1="${y - 8}" y2="${y + 4}" class="ml-bar-ci-cap"/>` : '';
    g += `<a href="#/item/model/${encodeURIComponent(mm.id)}"><text x="${m.l - 10}" y="${y - 4}" text-anchor="end" class="ml-bar-name">${escB(name)}</text><text x="${m.l - 10}" y="${y + 12}" text-anchor="end" class="ml-bar-sub">${sub}</text><rect class="ml-bar" x="${X(0)}" y="${y - 10}" width="${Math.max(2, X(v) - X(0))}" height="16" rx="3"><title>${escB(tip)}</title></rect>${ci}<text x="${X(v) + 8}" y="${y + 2}" class="ml-bar-val">${v.toFixed(1)}%</text><text x="${W - 8}" y="${y + 2}" text-anchor="end" class="ml-bar-lat">${mm.latency == null ? 'latency n/a' : mm.latency.toFixed(1) + ' ms HOST ' + mm.latencyMetric}</text></a>`;
  });
  return `<svg class="ml-bars" viewBox="0 0 ${W} ${H}" role="img" aria-label="Scored models: mAP50 as bars with 95% intervals">${g}</svg>`;
}
async function nxLab() {
  const [registryRes, modelRes, dataRes, runsRes, summaryRes] = await Promise.all([
    fetch('/hub/architectures.json').then(r => r.ok ? r.json() : null).catch(() => null),
    api('/items?type=model').catch(() => ({ items: [] })),
    api('/items?type=dataset').catch(() => ({ items: [] })),
    api('/runs?limit=12').catch(() => ({ runs: [] })),
    api('/summary').catch(() => null)
  ]);
  // The header pill used to sit on "…" forever on this page: nxLab never called
  // setMode()/setRunBadge(), unlike every other hub view. Resolve it from the latest
  // pipeline run in the summary — the same live_status the run pages use — so the pill
  // reads Live / Stalled / Failed / Finished here too, not "Connected" and not "…".
  const latestPipe = (summaryRes?.runs || []).filter(x => x.kind === 'pipeline').sort((a, b) => Date.parse(b.started) - Date.parse(a.started))[0];
  if (typeof setMode === 'function') setMode(summaryRes || {});
  if (latestPipe && typeof setRunBadge === 'function') setRunBadge(latestPipe.live_status || (latestPipe.status === 'running' ? 'running' : latestPipe.status === 'done' ? 'finished' : latestPipe.status), latestPipe.heartbeat_age_s);
  const registry = registryRes || {families:[],comparison_contract:{}};
  const items = modelRes.items || [];
  const datasets = dataRes.items || [];
  const runs = runsRes.runs || [];
  const family = status => registry.families.filter(x => x.status === status);
  const number = v => typeof v === 'number' && Number.isFinite(v) ? v : null;
  const cardOf = x => x && typeof x.card === 'object' && x.card ? x.card : {};
  const models = items.map(x => {
    const card = cardOf(x), ev = card.eval || {}, arch = card.architecture || {};
    const classes = (arch.classes || ev.classes || []).slice().sort();
    return {id:x.id, name:x.name || x.id, card, ev, arch, classes,
      map50:number(ev.map50), ci:Array.isArray(ev.map50_ci95) ? ev.map50_ci95 : null, latency:number(ev.latency_p95_ms ?? ev.ms_per_image), latencyMetric:ev.latency_p95_ms != null ? 'p95' : 'mean',
      sha:ev.test_set_sha256, scorer:ev.scorer_version,
      fingerprint:ev.test_set_fingerprint || (ev.inference || {}).test_set_fingerprint,
      inputPx:number(ev.resolution ?? (ev.inference || {}).resolution ?? arch.input_px ?? arch.input_size ?? card.input_px),
      recipe:card.recipe || '',
      label:ev.label || card.label || 'unknown'};
  });
  const fams = [...new Set(models.map(m => m.arch.family || m.arch.id).filter(Boolean))].sort();
  const shas = [...new Set(models.map(m => m.sha).filter(Boolean))].sort();
  const scorers = [...new Set(models.map(m => m.scorer).filter(v => v != null))].sort((a, b) => a - b);
  const labels = [...new Set(models.map(m => m.label).filter(Boolean))].sort();
  const recipes = [...new Set(models.map(m => m.recipe).filter(Boolean))].sort();
  const hasParams = models.some(m => number(m.arch.params_m ?? m.arch.params) != null);
  const filtered = models.filter(m => (!LAB_F.sha || m.sha === LAB_F.sha) && (LAB_F.scorer === '' || String(m.scorer) === LAB_F.scorer) && (!LAB_F.label || m.label === LAB_F.label) && (!LAB_F.family || (m.arch.family || m.arch.id) === LAB_F.family) && (!LAB_F.recipe || m.recipe === LAB_F.recipe) && (LAB_F.maxLat === '' || (m.latency != null && m.latency <= +LAB_F.maxLat)));
  const LM = window.FSP_LAB_METRICS;
  const comparableGroups = new Map();
  for (const m of filtered) {
    if (m.map50 == null || m.latency == null || !LM) continue;
    const k = LM.runtimeKey(m);
    if (!k) continue; // missing hardware/backend/precision/batch identity is not evidence of comparable latency
    if (!comparableGroups.has(k)) comparableGroups.set(k, []);
    comparableGroups.get(k).push(m);
  }
  const plotModels = [...comparableGroups.values()].sort((a, b) => b.length - a.length)[0] || [];
  const frontier = LM ? LM.paretoFrontier(plotModels) : [];
  const frontierIds = new Set(frontier.map(m => m.id));
  const plottedIds = new Set(plotModels.map(m => m.id));
  const notPlotted = filtered.filter(m => m.map50 != null && m.latency != null && !plottedIds.has(m.id));
  const groupNote = plotModels.length ? `Comparable runtime group: test ${String(plotModels[0].sha).slice(0, 10)} · scorer v${plotModels[0].scorer} · ${plotModels[0].classes.length} classes · ${plotModels[0].inputPx}px · ${LM.identity(plotModels[0]).hardware_label || LM.identity(plotModels[0]).hardware} / ${LM.identity(plotModels[0]).backend_label || LM.identity(plotModels[0]).backend} · parameter dtype ${LM.identity(plotModels[0]).precision} · batch ${LM.identity(plotModels[0]).batch_size}. ${frontier.length} of ${plotModels.length} models are non-dominated.` : 'No latency frontier is shown: the published evals do not yet identify the exact hardware, backend, parameter dtype and batch size alongside the shared test/scorer/input contract.';
  const notPlottedNote = notPlotted.length ? `Not plotted because comparability is unproven: ${notPlotted.map(m => {
    const missing = LM ? LM.mismatchFields(plotModels[0] || null, m) : [];
    const id = LM ? LM.identity(m) : {};
    const why = !plotModels.length
      ? ['hardware', 'backend', 'precision', 'batch_size'].filter(k => id[k] == null || id[k] === '').join(', ')
      : missing.join(', ');
    return `${m.name} (${why || 'different comparison identity'})`;
  }).join('; ')}.` : '';
  const sim = datasets.filter(d => {
    const s = String(cardOf(d).label || cardOf(d).source || '').toUpperCase();
    return s.startsWith('SIM') || s === 'SYNTHETIC';
  });
  const field = datasets.filter(d => {
    const s = String(cardOf(d).label || cardOf(d).source || '').toUpperCase();
    return s.startsWith('FIELD');
  });
  const countImages = list => list.reduce((n, x) => {
    const c = cardOf(x), v = c.images ?? c.splits?.images ?? c.splits ?? c.frames;
    if (typeof v === 'number') return n + v;
    if (v && typeof v === 'object') {
      if (number(v.total) != null) return n + number(v.total);
      const keys = ['train', 'valid', 'validation', 'test'].filter(k => v[k] != null);
      const values = keys.length ? keys.map(k => v[k]) : Object.values(v);
      return n + values.reduce((a, b) => a + (number(typeof b === 'object' && b ? (b.images ?? b.count ?? b.frames) : b) || 0), 0);
    }
    return n;
  }, 0);
  const simImages = countImages(sim), fieldImages = countImages(field);
  const totalImages = simImages + fieldImages;
  const pctBar = totalImages ? Math.round(simImages/totalImages*100) : 0;
  const esc0 = s => esc(s == null ? '' : String(s));
  const statusLabel = s => ({trainable:'Trainable',comparison_only:'Compare only',inference_runtime:'Inference runtime',target_specific:'Target-specific',planned:'Planned'})[s] || s;
  const statusClass = s => s === 'trainable' ? 'on' : s === 'planned' ? 'planned' : 'adapter';
  const familyCards = registry.families.map(x => `
    <article class="ml-family ${statusClass(x.status)}">
      <div class="ml-family-top"><span class="ml-layer">${esc0(x.layer)}</span><span class="ml-status">${esc0(statusLabel(x.status))}</span></div>
      <h3>${esc0(x.name)}</h3>
      <p>${esc0(x.selection)}</p>
      <div class="ml-tags">${(x.variants||[]).map(v=>'<span>'+esc0(v)+'</span>').join('')}</div>
      <div class="ml-meta">${x.entrypoint ? '<code>'+esc0(x.entrypoint)+'</code>' : '<span>no training entrypoint</span>'}</div>
    </article>`).join('');
  let scatter = '<div class="ml-chart-empty">No defensible latency comparison yet. Each eval must record the same frozen test fingerprint, scorer, classes and input size, plus exact hardware, backend, precision and batch size.</div>';
  if (plotModels.length >= 2) {
    const W=720,H=340,L=62,R=22,T=26,B=54;
    const xs=plotModels.map(x=>x.latency), ys=plotModels.map(x=>x.map50*100);
    const xmin=Math.max(0,Math.min(...xs)*0.85), xmax=Math.max(...xs)*1.12 || 1;
    const ymin=Math.max(0,Math.min(...ys)-6), ymax=Math.min(100,Math.max(...ys)+6);
    const X=v=>L+(v-xmin)/(xmax-xmin||1)*(W-L-R);
    const Y=v=>H-B-(v-ymin)/(ymax-ymin||1)*(H-T-B);
    let g='';
    for(let i=0;i<=4;i++){const y=ymin+(ymax-ymin)*i/4;g+=`<line x1="${L}" x2="${W-R}" y1="${Y(y)}" y2="${Y(y)}" class="ml-gridline"/><text x="${L-12}" y="${Y(y)+4}" text-anchor="end" class="ml-axis-text">${y.toFixed(0)}%</text>`;}
    for(let i=0;i<=4;i++){const x=xmin+(xmax-xmin)*i/4;g+=`<text x="${X(x)}" y="${H-B+22}" text-anchor="middle" class="ml-axis-text">${x.toFixed(0)}</text>`;}
    const points=plotModels.map(m=>{
      const x=X(m.latency),y=Y(m.map50*100), on=frontierIds.has(m.id), colour=on?'#ff6a2b':'#75817a';
      const whisker=m.ci ? `<line x1="${x}" x2="${x}" y1="${Y(m.ci[1]*100)}" y2="${Y(m.ci[0]*100)}" stroke="${colour}" stroke-width="2.5" opacity=".7"/><line x1="${x-6}" x2="${x+6}" y1="${Y(m.ci[1]*100)}" y2="${Y(m.ci[1]*100)}" stroke="${colour}" stroke-width="2.5" opacity=".7"/><line x1="${x-6}" x2="${x+6}" y1="${Y(m.ci[0]*100)}" y2="${Y(m.ci[0]*100)}" stroke="${colour}" stroke-width="2.5" opacity=".7"/>` : '';
      return `<g>${whisker}<circle cx="${x}" cy="${y}" r="${on?8:6}" fill="${colour}" fill-opacity="${on?1:.45}" stroke="white" stroke-width="2"><title>${esc0(m.name)} · mAP50 ${(m.map50*100).toFixed(1)}% · HOST latency ${m.latency.toFixed(1)} ms · ${on?'non-dominated frontier':'dominated candidate'} · test ${esc0(String(m.sha||'').slice(0,8))}</title></circle><text x="${x+12}" y="${y-10}" class="ml-point-label">${esc0(m.name).slice(0,22)}</text></g>`;
    }).join('');
    scatter=`<svg class="ml-scatter" viewBox="0 0 ${W} ${H}" role="img" aria-label="Comparable models: accuracy versus latency, non-dominated Pareto frontier highlighted">${g}<line x1="${L}" x2="${W-R}" y1="${H-B}" y2="${H-B}" class="ml-axis"/><line x1="${L}" x2="${L}" y1="${T}" y2="${H-B}" class="ml-axis"/>${points}<text x="${(L+W-R)/2}" y="${H-10}" text-anchor="middle" class="ml-axis-title">HOST ${plotModels[0].latencyMetric} inference latency · ms / image · lower is better</text><text x="16" y="${(T+H-B)/2}" transform="rotate(-90 16 ${(T+H-B)/2})" text-anchor="middle" class="ml-axis-title">mAP50 · higher is better</text></svg><p class="ml-footnote">Orange: non-dominated frontier. Grey: dominated in both accuracy and latency.</p>`;
  }
  const familyCounts = {
    trainable:family('trainable').length,
    adapters:family('comparison_only').length + family('inference_runtime').length + family('target_specific').length,
    planned:family('planned').length
  };
  const latest = runs.slice(0, 5).map(x => `<a class="ml-run" href="#/run/${encodeURIComponent(x.id)}"><span class="ml-run-dot ${esc0(x.status)}"></span><span><b>${esc0(x.name || x.id)}</b><small>${esc0(x.status || 'unknown')} · ${esc0(x.kind || 'run')}</small></span><i>${esc0(x.id)}</i></a>`).join('') || '<div class="ml-chart-empty">No runs are registered yet.</div>';
  // Data Mix used to be a 15px bar, a two-word legend and a footnote in a panel stretched
  // to the height of the Run Activity list beside it — ~480px of empty black inside the
  // panel. The row no longer stretches (see .ml-grid-two align-items:start), and the
  // panel now lists every registered dataset card with its real frame count, so the
  // panel earns its height instead of borrowing the neighbour's.
  const splitCounts = c => {
    const raw = c.splits?.images ?? c.images ?? c.split_images ?? c.splits ?? {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {train:0, valid:0, test:0};
    const n = v => number(typeof v === 'object' && v ? (v.images ?? v.count ?? v.frames) : v) || 0;
    return {train:n(raw.train ?? c.train_images), valid:n(raw.valid ?? raw.validation ?? c.valid_images), test:n(raw.test ?? c.test_images)};
  };
  const datasetRows = datasets.map(d => {
    const c = cardOf(d), stats = c.splits || c, n = countImages([d]), lab = String(c.label || c.source || 'unknown');
    const col = /^(SIM|SYNTHETIC)/i.test(lab) ? '#9fd8b8' : /^FIELD/i.test(lab) ? '#ff6a2b' : 'var(--dim)';
    const sp = splitCounts(c), st = sp.train + sp.valid + sp.test;
    const classes = stats.classes || c.classes || [], profiles = Object.keys(stats.by_profile || c.by_profile || {});
    const splitBar = st ? `<div class="ml-splitbar" role="img" aria-label="Train ${sp.train}, validation ${sp.valid}, test ${sp.test}"><i style="width:${sp.train/st*100}%;background:#ff6a2b"></i><i style="width:${sp.valid/st*100}%;background:#d9a85d"></i><i style="width:${sp.test/st*100}%;background:#9fd8b8"></i></div><small>train ${fmtN(sp.train)} · valid ${fmtN(sp.valid)} · test ${fmtN(sp.test)}</small>` : '';
    const coverage = [classes.length ? classes.length + ' classes' : null, profiles.length ? profiles.length + ' camera profiles' : null].filter(Boolean).join(' · ');
    return `<div class="ml-run ml-dataset-row"><span style="width:8px;height:8px;border-radius:50%;flex:0 0 8px;background:${col}"></span><span class="ml-dataset-info"><b>${esc0(d.name || d.id)}</b><small>${esc0(lab)}${c.version ? ' · v' + esc0(c.version) : ''}${coverage ? ' · ' + esc0(coverage) : ''}</small>${splitBar}</span><i>${n ? fmtN(n) + ' frames' : 'no frame count'}</i></div>`;
  }).join('');
  const datasetBar = totalImages ? `
    <div class="ml-stack"><span style="width:${pctBar}%"></span><i style="width:${100-pctBar}%"></i></div>
    <div class="ml-legend"><span><b></b> SIM ${fmtN(simImages)} frames</span><span><b></b> FIELD ${fmtN(fieldImages)} frames</span></div>
    ${datasetRows ? `<div class="ml-run-list" style="margin-top:12px">${datasetRows}</div>` : ''}
    <p class="ml-footnote">Counts are per registered dataset-card snapshot, not deduplicated unique images; compare versions before summing. Split bars show train / validation / test only where the card publishes counts. FIELD cards and raw samples remain private.</p>
  ` : '<div class="ml-chart-empty">No aggregate image counts are published in dataset cards yet.</div>';
  const activeModels = filtered.filter(m => m.map50 != null).sort((a, b) => LAB_F.sort === 'lat' ? (a.latency ?? 1e9) - (b.latency ?? 1e9) : LAB_F.sort === 'name' ? a.name.localeCompare(b.name) : LAB_F.sort === 'params' ? (number(a.arch.params_m ?? a.arch.params) ?? 1e18) - (number(b.arch.params_m ?? b.arch.params) ?? 1e18) : (b.map50 ?? 0) - (a.map50 ?? 0));
  const shown = activeModels.slice(0, LAB_F.limit);
  // Scored candidates used to be a text list (name, score, latency per row) — the
  // same list Marco called an infinite table. It is now one horizontal bar chart:
  // mAP50 as the bar, its 95% bootstrap interval as the whisker where stored, HOST
  // latency at the end, test set and scorer under the name. Same sort, same filters.
  const modelBars = labModelBars(shown);
  const sel = (id, label, cur, opts) => `<label>${label} <select id="${id}" aria-label="${label}"><option value="">all</option>${opts.map(o => `<option value="${esc0(o.v)}"${String(o.v) === String(cur) ? ' selected' : ''}>${esc0(o.t)}</option>`).join('')}</select></label>`;
  const labFilters = `<div class="flt" role="search" aria-label="Filter scored models">
    ${sel('lf-sha', 'Test set', LAB_F.sha, shas.map(s => ({ v: s, t: s.slice(0, 10) })))}
    ${sel('lf-scorer', 'Scorer', LAB_F.scorer, scorers.map(s => ({ v: s, t: 'v' + s })))}
    ${sel('lf-label', 'Source', LAB_F.label, labels.map(s => ({ v: s, t: s })))}
    ${sel('lf-family', 'Family', LAB_F.family, fams.map(s => ({ v: s, t: s })))}
    ${sel('lf-recipe', 'Recipe', LAB_F.recipe, recipes.map(s => ({ v: s, t: s })))}
    <label>Max latency (ms) <input id="lf-lat" type="number" min="0" step="1" inputmode="decimal" value="${esc0(LAB_F.maxLat)}" placeholder="any" aria-label="Maximum HOST latency in milliseconds"></label>
    ${sel('lf-sort', 'Sort by', LAB_F.sort, [{ v: 'map', t: 'mAP50, high first' }, { v: 'lat', t: 'latency, low first' }, { v: 'name', t: 'name A–Z' }, ...(hasParams ? [{ v: 'params', t: 'parameters, low first' }] : [])])}
  </div>`;
  const modelCount = `<p class="ml-footnote">Showing ${shown.length} of ${activeModels.length} scored models matching the filters.</p>${activeModels.length > LAB_F.limit ? `<button class="btn" id="lab-more" type="button">Show more (${activeModels.length - LAB_F.limit} remaining)</button>` : ''}`;
  // calibration: no score stores per-class bins — what the scorer stores is one overall
  // reliability curve (indicators.calibration_bins) with the model card. Show that, for the
  // best-scoring filtered model, via the shared reliability() chart; never invent per-class bins.
  const calBest = [...filtered].filter(m => m.map50 != null).sort((a, b) => b.map50 - a.map50)[0];
  const calBins = calBest?.ev?.indicators?.calibration_bins || null;
  const calEce = calBest?.ev?.indicators?.calibration_error;
  const calPanel = calBins?.length ? `
    <section class="ml-panel" style="margin-top:12px">
      <div class="ml-panel-head"><div><span class="ml-eyebrow">06 / CALIBRATION</span><h2>Can you trust its confidence?</h2></div><span class="ml-metric">${esc0(calBest.name)}</span></div>
      <p class="ml-footnote" style="margin:0 0 12px">Best-scoring model among the filtered models, mAP50 ${(calBest.map50 * 100).toFixed(1)}%${calEce != null ? ` · overall calibration error ${(calEce * 100).toFixed(1)} pts` : ''}. One reliability chart for all classes, not per class — per-class bins are not stored with this score. On the diagonal, 80% confidence means right 80% of the time; above it the model is under-confident, below it over-confident. Dot size is prediction count.</p>
      ${typeof reliability === 'function' ? reliability(calBins) : ''}
    </section>` : `
    <section class="ml-panel" style="margin-top:12px">
      <div class="ml-panel-head"><div><span class="ml-eyebrow">06 / CALIBRATION</span><h2>Can you trust its confidence?</h2></div></div>
      <p class="ml-footnote" style="margin:0">No calibration bins stored with the filtered models yet.</p>
    </section>`;
  // round 13: Jetson latency where measured — the on-robot build, not HOST.
  // Models with no Jetson build say so honestly instead of borrowing HOST numbers.
  const jet = models.filter(m => m.card && m.card.jetson && number(m.card.jetson.latency_ms));
  const jetPanel = jet.length ? `
    <section class="ml-panel" style="margin-top:12px">
      <div class="ml-panel-head"><div><span class="ml-eyebrow">08 / ON THE ROBOT</span><h2>Jetson latency, measured on the robot</h2></div><span class="ml-metric">${jet.length} model${jet.length === 1 ? '' : 's'} with a Jetson build</span></div>
      <p class="ml-footnote" style="margin:0 0 12px">Latency of the on-robot build, per model. HOST latency elsewhere on this page is not robot latency.</p>
      ${typeof barsH === 'function' ? barsH(jet.map(m => [m.name, m.card.jetson.latency_ms, '#ff6a2b']), { fmt: v => v.toFixed(0) + ' ms' }) : ''}
      <p class="ml-footnote">${jet.map(m => `${m.name}: ${m.card.jetson.board || 'Jetson'} · ${m.card.jetson.precision || ''}${m.card.jetson.power_w != null ? ' · ' + m.card.jetson.power_w + ' W' : ''}`).join('<br>')}</p>
      <p class="ml-footnote">${models.length - jet.length} scored model${models.length - jet.length === 1 ? '' : 's'} on this page ${models.length - jet.length === 1 ? 'has' : 'have'} no Jetson build measured yet.</p>
    </section>` : `
    <section class="ml-panel" style="margin-top:12px">
      <div class="ml-panel-head"><div><span class="ml-eyebrow">08 / ON THE ROBOT</span><h2>Jetson latency, measured on the robot</h2></div></div>
      <p class="ml-footnote" style="margin:0">Not measured on the robot yet — no scored model carries a Jetson build. HOST latency elsewhere on this page is not robot latency.</p>
    </section>`;
  return `
    ${typeof resultsSubNav === 'function' ? resultsSubNav('lab') : ''}
    <section class="ml-hero">
      <div class="ml-hero-copy"><div class="ml-eyebrow">FSP · MODEL LAB / 01</div><h1>Compare model candidates.</h1><p>Separate what can be trained today, what can be compared, what can run on a target device, and what is still a research hypothesis.</p><div class="ml-hero-stats"><span><b>${familyCounts.trainable}</b><small>trainable pathways</small></span><span><b>${familyCounts.adapters}</b><small>comparison / runtime</small></span><span><b>${familyCounts.planned}</b><small>planned research</small></span></div></div>
      <div class="ml-hero-art"><svg viewBox="0 0 430 280" role="img" aria-label="FSP model and robot evidence architecture">
        <defs><linearGradient id="mlg" x1="0" x2="1"><stop offset="0" stop-color="#ff6a2b"/><stop offset="1" stop-color="#d9430b"/></linearGradient></defs>
        <path d="M25 218H400" stroke="#949c97" stroke-opacity=".35" stroke-width="1"/><path d="M50 205L118 154L190 185L255 107L326 139L386 56" fill="none" stroke="url(#mlg)" stroke-width="2.4" stroke-linecap="round"/>
        <g fill="#ff6a2b"><circle cx="50" cy="205" r="5"/><circle cx="118" cy="154" r="5"/><circle cx="190" cy="185" r="5"/><circle cx="255" cy="107" r="5"/><circle cx="326" cy="139" r="5"/><circle cx="386" cy="56" r="5"/></g>
        <g fill="#141a18" stroke="#5e6762" stroke-width="1"><rect x="22" y="24" width="100" height="46" rx="8"/><rect x="164" y="24" width="100" height="46" rx="8"/><rect x="306" y="24" width="100" height="46" rx="8"/></g>
        <g fill="#eceee9" font-size="11" font-family="IBM Plex Mono,monospace" text-anchor="middle"><text x="72" y="43">DATA</text><text x="72" y="57">contracts</text><text x="214" y="43">MODEL</text><text x="214" y="57">families</text><text x="356" y="43">EVIDENCE</text><text x="356" y="57">gates</text></g>
        <g stroke="#5e6762" stroke-width="1.5" fill="none"><path d="M122 47H163M264 47H305"/><path d="M214 71V100L255 107"/></g>
        <g transform="translate(325 177)" stroke="#ff6a2b" stroke-width="2" fill="none"><rect x="0" y="0" width="54" height="30" rx="7"/><circle cx="13" cy="34" r="6"/><circle cx="43" cy="34" r="6"/><path d="M10 0V-10H44V0M27 -10V-19M44 -10L56 -17"/></g>
        <text x="350" y="260" text-anchor="middle" fill="#949c97" font-size="10" font-family="IBM Plex Mono,monospace">ROBOT · SHADOW ONLY</text>
      </svg></div>
    </section>
    <section class="ml-section-head"><div><span class="ml-eyebrow">01 / ARCHITECTURE MAP</span><h2>What actually exists in the stack</h2></div><p>Capability labels are explicit. An inference adapter is not a training recipe; a TensorRT engine is not a portable model family.</p></section>
    <section class="ml-families">${familyCards}</section>
    <section class="ml-grid-two">
      <article class="ml-panel">
        <div class="ml-panel-head"><div><span class="ml-eyebrow">02 / DATA MIX</span><h2>What the hub can currently see</h2></div><span class="ml-metric">${datasets.length} dataset cards</span></div>
        ${datasetBar}
      </article>
      <article class="ml-panel">
        <div class="ml-panel-head"><div><span class="ml-eyebrow">03 / RUN ACTIVITY</span><h2>Recent experiment flow</h2></div><a href="#/runs">All runs ↗</a></div>
        <div class="ml-run-list">${latest}</div>
      </article>
    </section>
    <section class="ml-grid-two ml-evidence">
      <article class="ml-panel ml-wide-chart">
        <div class="ml-panel-head"><div><span class="ml-eyebrow">04 / MODEL FRONTIER</span><h2>Accuracy versus compute cost</h2></div><span class="ml-metric">${frontier.length} frontier / ${plotModels.length} comparable</span></div>
        ${scatter ? `<div class="lab-plot" tabindex="0" role="region" aria-label="Model accuracy and latency chart">${scatter}</div>` : ''}
        <p class="ml-footnote">Only models with matching test SHA, label+pixel fingerprint, scorer, class set, input size, hardware, backend, precision and batch size are plotted. ${groupNote} ${notPlottedNote} Latency is HOST ${plotModels[0]?.latencyMetric || 'n/a'} latency, not robot latency. The upper left shows higher accuracy at lower latency.</p>
      </article>
      <article class="ml-panel">
        <div class="ml-panel-head"><div><span class="ml-eyebrow">05 / REGISTERED MODELS</span><h2>Scored candidates</h2></div><a href="#/evidence">Evidence ↗</a></div>
        ${labFilters}
        ${modelBars}
        <p class="ml-footnote">A whisker appears only when the scored eval stored a 95% interval. Older scores carry none — no interval is invented here. Post the eval (the gym's eval publish step) and the whisker appears with it.</p>
        ${modelCount}
      </article>
    </section>
    ${calPanel}
    ${jetPanel}
    <section class="ml-method">
      <span class="ml-eyebrow">07 / MODEL SELECTION CONTRACT</span>
      <h2>One comparable experiment, one defensible decision.</h2>
      <div class="ml-method-flow">
        <div><i>01</i><b>Freeze data</b><small>pixel + label fingerprint, scene/session split, permission and coverage</small></div>
        <div><i>02</i><b>Declare architecture</b><small>family, variant, parameter count, input, decoder and class map</small></div>
        <div><i>03</i><b>Train and validate</b><small>seed, effective batch, epochs, learning rate, checkpoint lineage and early stopping</small></div>
        <div><i>04</i><b>Compare fairly</b><small>same images, same scorer, common classes, recall at false-alarm budgets and confidence intervals</small></div>
        <div><i>05</i><b>Prove target runtime</b><small>ONNX parity, then target-specific TensorRT, latency, memory, power and thermal tests</small></div>
      </div>
      <p>Current release policy: no model package is created unless the required ONNX parity check passes on the frozen labels+pixels test set. Real-robot readiness still needs measured on-device validation and robot-owner approval.</p>
      <figure class="ml-flow" role="img" aria-label="How a score is made: held-out test frames are matched at IoU 0.5 or better, per-class average precision is computed, and the mean over classes is mAP50. Recall is read at confidence 0.35. Intervals are Clopper-Pearson for one rate, Newcombe for a change, and a per-image bootstrap for mAP50 when the score stored per-image rows; older scores carry no mAP50 interval. Two scores may be compared only when they share the same test-set fingerprint, scorer version and class map. All scores shown here are SIM; FIELD scores are not published.">
        <svg viewBox="0 0 720 214" class="ml-flow-svg">
          <g font-size="12" text-anchor="middle">
            <rect x="8" y="14" width="150" height="52" rx="8" fill="var(--p1)" stroke="var(--line2)"/><text x="83" y="36" font-weight="600">Held-out test frames</text><text x="83" y="54" fill="var(--mut)">frozen set, never trained on</text>
            <rect x="192" y="14" width="150" height="52" rx="8" fill="var(--p1)" stroke="var(--line2)"/><text x="267" y="36" font-weight="600">Match at IoU ≥ 0.5</text><text x="267" y="54" fill="var(--mut)">a hit is half-overlapping truth</text>
            <rect x="376" y="14" width="150" height="52" rx="8" fill="var(--p1)" stroke="var(--line2)"/><text x="451" y="36" font-weight="600">Per-class AP</text><text x="451" y="54" fill="var(--mut)">one score per class</text>
            <rect x="560" y="14" width="152" height="52" rx="8" fill="#141a18" stroke="#9fd8b8"/><text x="636" y="36" font-weight="600">mAP50</text><text x="636" y="54" fill="var(--mut)">mean over classes</text>
          </g>
          <g stroke="#949c97" stroke-width="1.6" fill="none"><path d="M158 40h34M342 40h34M526 40h34"/></g>
          <g font-size="12" fill="var(--mut)"><text x="8" y="96">Recall is read at confidence 0.35. Intervals: Clopper-Pearson for one rate,</text>
          <text x="8" y="114">Newcombe for a change between two, per-image bootstrap for mAP50.</text>
          <text x="8" y="132">Comparable only when all three match: same test-set fingerprint · same scorer version · same class map.</text></g>
          <rect x="8" y="152" width="704" height="46" rx="8" fill="#1f2825" stroke="#f2b04d"/>
          <g font-size="12"><text x="24" y="172" font-weight="600">SIM only.</text><text x="24" y="190" fill="var(--mut)">Every score on this page was measured on rendered frames. FIELD scores from real robots are not published here.</text></g>
        </svg>
        <figcaption>How a score is made, and when two scores may be compared.</figcaption>
      </figure>
    </section>`;
}
