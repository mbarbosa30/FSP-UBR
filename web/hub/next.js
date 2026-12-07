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
function nxFrame(f, cap, { big = false } = {}) {   // one frame with its boxes; the caption says what it got right and wrong
  const n = f.gt.length, k = nxFound(f), fa = f.false_alarms || 0;
  return `<figure class="nx-fr${big ? ' big' : ''}"><div class="nx-img"><img src="/api/blob/${v4Esc(f.key)}" alt="Simulated robot camera frame: ${k} of ${n} objects found, ${fa} false alarms" loading="lazy">${overlay(f)}</div>
    <figcaption><b class="${k === n && !fa ? 'ok' : 'bad'}">${k} of ${n}</b> ${cap ? v4Esc(cap) : ''}${fa ? ` <span class="fa">${fa} false alarm${fa > 1 ? 's' : ''}</span>` : ''}</figcaption></figure>`;
}

// ------------------------------------------------------------------ Run
async function nxRun() {
  const d = await api('/summary'); setMode(d);
  const pipes = d.runs.filter(r => r.kind === 'pipeline'), cur = pipes.find(r => r.status === 'running') || pipes[0];
  if (!cur) return `<section class="v4-hero"><h1>No full run yet</h1><a class="v4-btn" href="#/start">Start a run</a></section>`;
  const r = (await api('/runs/' + cur.id)).run, D = await rpData(r), track = v4NightTrack(D);
  const st = r.summary?.stages || {}, running = V4_LANES.find(([k]) => st[k]?.status === 'running'), live = r.status === 'running';
  const det = D.det, ep = rpSer(det, 'val/map50', 'val/ema_mAP_50').length, eps = det?.config?.epochs, it = rpSer(D.pat, 'reward').length;
  const doing = !live ? (r.status === 'done' ? 'Finished' : 'Stopped') : running?.[0] === 'train' ? (ep ? `Training the eyes, epoch ${ep}${eps ? ' of ' + eps : ''}` : `Training the eyes, first of ${eps || 'its'} epochs`) : running?.[0] === 'patrol' ? `Training the patrol, iteration ${it || 1}` : running ? running[1] : 'Between stages';
  // the lead: one validation frame re-scored as tonight's detector learns; last run's frames until tonight posts one
  let smp = await epochSamples(det?.config?.samples_key), whose = 'tonight';
  if (!smp && D.pd?.config?.samples_key) { smp = await epochSamples(D.pd.config.samples_key); whose = 'last run'; }
  const fr = (smp?.frames || []).slice(-4);
  const film = fr.length ? `<div class="nx-film">${fr.map(f => nxFrame(f, `epoch ${f.epoch + 1}`)).join('')}</div>
      <p class="v4-key">${whose === 'tonight' ? 'The same held-out frame, scored again every few epochs of tonight\'s training.' : 'Last run\'s detector on one held-out frame across its training; tonight\'s appears after its first epochs.'} <span><i class="k-ok"></i>found</span><span><i class="k-miss"></i>missed</span><span><i class="k-fa"></i>false alarm</span></p>` : '';
  // history: every full run as one row of stage dots, newest first
  const hist = pipes.slice(0, 8).map(p => { const s = p.summary?.stages || {}, [a, b] = rpSpan(p);
    const dots = V4_LANES.slice(0, 6).map(([k, n]) => `<i class="nx-dot ${s[k]?.status || 'none'}" title="${v4Esc(n)}: ${v4Esc(s[k]?.status || 'not run')}"></i>`).join('');
    return `<a class="nx-hrow${p.id === r.id ? ' on' : ''}" href="#/run/${p.id}"><span class="nx-hn">${v4Esc(p.name)}</span><span class="nx-dots">${dots}</span><span class="nx-hs">${v4Esc(p.status)}</span><span class="nx-ht">${rpDur(b - a)}</span></a>`; }).join('');
  const machine = d.telemetry?.length ? `<div class="nx-mach">${computeTimeline(d.telemetry, d.nodes, d.runs, 'gpu_util', 120, 1160)}</div>` : '';
  return `<section class="v4-hero nx-hero">
    <p class="v4-runline"><span class="v4-state ${live ? 'live' : r.status}">${live ? 'Live' : v4Esc(r.status)}</span> ${v4Esc(r.name)}, started ${v4Day(rpSpan(r)[0])} ${v4Clock(rpSpan(r)[0])}</p>
    <h1>${v4Esc(doing)}.${D.eta ? ` <span>Done around ${v4Clock(D.eta)}.</span>` : ''}</h1>
    ${film}</section>
    <section class="v4-sec"><div class="v4-sh"><h2>Tonight on the clock</h2><p>Lisbon time. Dashed: what each stage took last run.</p></div>${track}</section>
    ${v4Races(D)}${v4Slope(D)}
    <section class="v4-sec nx-two"><div><div class="v4-sh"><h2>Every full run</h2><p>Stages from render to patrol; open one for its full record.</p></div><div class="nx-hist">${hist}</div><p class="nx-more"><a href="#/gym">Every run, including single trainings</a></p></div>
      ${v4Recipe(r) ? `<div>${v4Recipe(r).replace('v4-sec v4-two', 'nx-inner')}</div>` : ''}</section>
    ${machine ? `<section class="v4-sec"><div class="v4-sh"><h2>The GPU machine</h2><p>Load over the last three days; shaded bands are runs.</p></div>${machine}</section>` : ''}`;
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
      const p = f.gt.filter(g => g[0] === 'person' && g[5] >= bands[j][0] && g[5] < bands[j][1]), pk = p.filter(g => g[6]).length;
      return nxFrame(f, `${pk} of ${p.length} people ${bands[j][2].replace('under', 'within')}`); }).join('')}`).join('')}</div>`;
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
      <p class="v4-lede">${v4Esc(rp.name)} on frames it never trained on. Each cell is the middle frame of its kind, not the best one. Green found, red missed, amber a false alarm.</p>${mosaic}`
    : `<h1>The detector trains on ${img?.card?.frames ? Number(img.card.frames).toLocaleString('en-GB') : 'rendered'} images from cameras at knee height or lower.</h1>`;
  return `<section class="v4-hero nx-hero"><p class="v4-runline">Data and scores, all simulated unless marked field</p>${lead}</section>
    <section class="v4-sec v4-split"><div><div class="v4-sh"><h2>How far it sees a person</h2><p>${E.images ? `${E.images} held-out images; ` : ''}share found by distance and light. Darker is better.</p></div>${v4RangeHeat(E.by_range)}</div>
      <div><div class="v4-sh"><h2>How tall a person must be</h2><p>In pixels at the detector's input; camera reach on any robot follows from this and the lens.</p></div>${v4PxCurve(E.person_px)}</div></section>
    <section class="v4-sec"><div class="v4-sh"><h2>The cameras it trains on</h2><p>Each box is a camera family the renderer draws from, by height above ground and width of view. Dashed ones join in the next runs.</p></div>${v4CamSpace()}</section>
    <section class="v4-sec v4-split"><div><div class="v4-sh"><h2>What it hears, and how often it is wrong</h2><p>${A.pooled?.recall != null ? `Finds ${pct(A.pooled.recall, 0)} of sound events overall. ` : ''}A wide gap means many false alarms for that sound.</p></div>${v4Dumbbell(A.per_class)}</div>
      <div><div class="v4-sh"><h2>More data, better scores?</h2><p>Each dot is a scored model: test score against training images. Where dots flatten, new kinds of data matter more than more of the same.</p></div>${typeof scaling === 'function' ? scaling(models) : ''}</div></section>
    ${detail ? `<section class="v4-sec nx-detail"><div class="v4-sh"><h2>The latest detector in detail</h2><p>Per class, per camera, by condition, and whether its confidence can be trusted. <a href="#/compare">Compare models</a> · <a href="#/evaluate/watch">Watch every frame</a></p></div>${detail}</section>` : ''}`;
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
  const shift = T?.map ? `<div class="nx-shift"><div>${siteMap(T.map, T.stale_end || T.stale_min?.at(-1)?.[1], T.tracks, { w: 620 })}</div><div><h3>One six-hour shift, from above</h3>
      <p>${v4Esc(String(pat.summary?.kit || pat.config?.kit || ['camera', 'radar', 'lidar']).replace(/,/g, ', '))} rovers on a site they never trained on${T.sites?.[0] != null ? ` (site ${v4Esc(T.sites[0])})` : ''}. The fence is coloured by how long since a rover last saw it at the end of the shift; lines are each rover's route.</p>${staleStrip(T.stale_min, { w: 460 })}<p class="v4-foot">Every row of the strip is one fence segment through the shift: green just watched, red unwatched for 15 minutes or more.</p></div></div>` : '';
  const sim = ['scaling', 'frontier', 'distance', 'ttd'].map(k => parts[k]).filter(Boolean).join('');
  return `<section class="v4-hero nx-hero"><p class="v4-runline">Robots and patrols, simulated on sites they never trained on</p>
    <h1>${shift ? 'Most of the fence goes unwatched for long stretches. Where the rovers drive decides which parts.' : 'The lower the camera, the farther grass reaches into its view.'}</h1>${shift || v4SideView()}</section>
    ${shift ? `<section class="v4-sec"><div class="v4-sh"><h2>The lower the camera, the farther grass reaches into its view</h2><p>Each strip follows one robot's line of sight to the head of a person 20 m away. Red is where 50 cm grass, standing anywhere in it, hides that person.</p></div>${v4SideView()}</section>` : ''}
    <section class="v4-sec"><div class="v4-sh"><h2>Whole fleets, side by side</h2><p>Three robots of one kind on the same sites. Body figures are the makers' where published; walking power, camera reach and stuck chances are assumed.</p></div>${X && typeof platformFig === 'function' && platformFig(X) || '<div class="v4-empty">Appears when tonight\'s spec sweep posts; it runs beside the patrol stage.</div>'}</section>
    <section class="v4-sec"><div class="v4-sh"><h2>Upgrades to one rover</h2><p>Each row is one change: its worst and best option, in points of intruders found.</p></div>${X && typeof specTornado === 'function' ? specTornado(X, 1040) : '<div class="v4-empty">Appears when a spec sweep has run.</div>'}</section>
    ${sim ? `<section class="v4-sec nx-detail"><div class="v4-sh"><h2>How the patrol behaves</h2><p>More rovers, energy against coverage, detection against distance per sensor, and time to detect.</p></div><div class="grid g12">${sim}</div></section>` : ''}`;
}
