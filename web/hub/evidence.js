// Evidence: every number the system has, drawn one way. Each row is a claim against a baseline on the same data: the value,
// its 95 % interval and sample size where they exist, the baseline's mark, where the number comes from (FIELD measured on a
// real robot, SIM simulated, DGX measured on the GPU machine, ASSUMED a value we chose), and what the comparison shows.
// No row is coloured as good unless its interval clears the baseline.

const EV_LAYERS = {   // the order of the story: see, hear, move, patrol, run on the robot, field
  perception: ['Eyes', 'Finding people and vehicles in held-out rendered frames.'],
  hearing: ['Ears', 'Sound events and their direction in simulated 4-microphone scenes.'],
  navigation: ['Ground', 'Routes planned on ground costs learned from driving, on sites never driven.'],
  patrol: ['Patrol', 'The learned patrol against the ground-station rule, on sites never trained on.'],
  scenarios: ['Hard cases', 'One family of trouble at a time: weather, faults, comms loss, distraction.'],
  listening: ['Listening', 'The same patrol with its microphones on and off, same seeds.'],
  edge: ['Compute', 'How fast the models run. On the GPU machine, not yet on the robot.'],
  'field false alarms': ['Field', 'Real footage from the robot.'],
};
const EV_SRC = { FIELD: 'measured on the robot', SIM: 'simulated', DGX: 'measured on the GPU machine', ASSUMED: 'a value we chose' };
const evLower = n => /lower is better|time to detect|stuck|stranded|false al|error|latency|\bms\b|gap|over the best|difference/i.test(n);
const evShare = r => typeof r.value === 'number' && r.value >= 0 && r.value <= 1 && (!r.ci95 || r.ci95[1] <= 1) && (r.before == null || (r.before >= 0 && r.before <= 1)) && !/difference|per km|per h|per 6 h|per rover|median s|deg|ms/i.test(r.name);

// what a row shows: better / worse only when the interval clears the baseline; otherwise unclear, or only a measurement
function evVerdict(r) {
  if (typeof r.value !== 'number') return { k: 'none', t: 'not measured' };
  const lo = r.ci95?.[0], hi = r.ci95?.[1], low = evLower(r.name);
  if (/difference/i.test(r.name) && r.ci95) return hi < 0 ? { k: 'up', t: 'better, interval clear of zero' } : lo > 0 ? { k: 'down', t: 'worse, interval clear of zero' } : { k: 'flat', t: 'no clear difference' };
  if (r.before == null) return { k: 'only', t: r.ci95 ? 'measured, no baseline' : 'measured once, no interval' };
  if (!r.ci95) return { k: 'flat', t: (low ? r.value < r.before : r.value > r.before) ? 'ahead, no interval to test it' : 'behind, no interval to test it' };
  const above = lo > r.before, below = hi < r.before;
  if (!above && !below) return { k: 'flat', t: 'no clear difference' };
  return (low ? below : above) ? { k: 'up', t: 'better, interval clears the baseline' } : { k: 'down', t: 'worse, interval clears the baseline' };
}

function evFmt(v, share, pts) {
  if (typeof v !== 'number') return v == null ? '–' : String(v);
  if (pts) return (v >= 0 ? '+' : '−') + Math.abs(v * 100).toFixed(1) + ' pts';
  if (share) return Math.round(v * 1000) / 10 + '%';
  const a = Math.abs(v); return a >= 1000 ? Math.round(v).toLocaleString('en-GB') : a >= 100 ? v.toFixed(0) : a >= 10 ? v.toFixed(1) : a >= 1 ? v.toFixed(2) : v.toFixed(3);
}

// one row: the scale, the interval, the value, the baseline's tick
function evRow(r) {
  const share = evShare(r), pts = /difference/i.test(r.name), V = evVerdict(r), H = 28, pad = 6;
  // a stack/import error is never a data value: show "not measured" and keep the detail behind a fold
  const errNote = r.value == null && r.note && /error|traceback|exception|fail/i.test(r.note);
  // a lone dot with no interval and no baseline needs no 260 px track — narrow it, no wide empty space
  const bare = typeof r.value === 'number' && !r.ci95 && r.before == null;
  const W = bare ? 110 : 260;
  const nums = [r.value, r.before, ...(r.ci95 || [])].filter(x => typeof x === 'number');
  let lo = share ? 0 : Math.min(0, ...nums), hi = share ? 1 : Math.max(...nums, 0) * 1.12 || 1; if (hi === lo) hi = lo + 1;
  const X = v => pad + (v - lo) / (hi - lo) * (W - 2 * pad);
  let g = `<line x1="${pad}" x2="${W - pad}" y1="${H / 2}" y2="${H / 2}" class="ev-axis"/>`;
  if (/difference/i.test(r.name) && lo < 0) g += `<line x1="${X(0)}" x2="${X(0)}" y1="4" y2="${H - 4}" class="ev-zero"/>`;
  if (r.ci95) g += `<line x1="${X(r.ci95[0])}" x2="${X(r.ci95[1])}" y1="${H / 2}" y2="${H / 2}" class="ev-ci ${V.k}"/><line x1="${X(r.ci95[0])}" x2="${X(r.ci95[0])}" y1="${H / 2 - 5}" y2="${H / 2 + 5}" class="ev-ci ${V.k}"/><line x1="${X(r.ci95[1])}" x2="${X(r.ci95[1])}" y1="${H / 2 - 5}" y2="${H / 2 + 5}" class="ev-ci ${V.k}"/>`;
  if (typeof r.before === 'number') g += `<line x1="${X(r.before)}" x2="${X(r.before)}" y1="3" y2="${H - 3}" class="ev-base"/>`;
  if (typeof r.value === 'number') g += `<circle cx="${X(r.value)}" cy="${H / 2}" r="5" class="ev-dot ${V.k}"/>`;
  const svg = errNote ? `<span class="ev-gap">not measured</span>` : typeof r.value === 'number' ? `<svg viewBox="0 0 ${W} ${H}" class="ev-svg"${bare ? ' style="width:110px"' : ''} role="img" aria-label="${v4Esc(r.name)}: ${evFmt(r.value, share)}${r.ci95 ? `, 95% interval ${evFmt(r.ci95[0], share)} to ${evFmt(r.ci95[1], share)}` : ''}${r.before != null ? `, baseline ${evFmt(r.before, share)}` : ''}">${g}</svg>` : `<span class="ev-gap">${v4Esc((r.note || 'no number yet').slice(0, 90))}</span>`;
  const src = r.label || 'SIM';
  const tipNote = errNote ? 'not measured on this run' : (r.note || '');
  return `<div class="ev-row" data-tip="${v4Esc([V.t, r.before_name ? 'baseline: ' + r.before_name : '', tipNote].filter(Boolean).join(' · '))}">
    <span class="ev-name">${v4Esc(r.name)}</span>${svg}
    <span class="ev-val">${evFmt(r.value, share, pts)}${r.ci95 ? `<small>${evFmt(r.ci95[0], share, pts)} to ${evFmt(r.ci95[1], share, pts)}</small>` : ''}</span>
    <span class="ev-base-t">${r.before != null ? `${evFmt(r.before, share)}<small>${v4Esc(r.before_name || 'previous best')}</small>` : ''}</span>
    <span class="ev-n">${r.n != null ? 'n ' + Number(r.n).toLocaleString('en-GB') : ''}</span>
    <span class="ev-src s-${src.toLowerCase()}" title="${v4Esc(EV_SRC[src] || '')}">${v4Esc(src)}</span>
    <span class="ev-v ${V.k}">${v4Esc(V.t)}${errNote ? `<details style="font-size:12px;margin-top:4px"><summary style="cursor:pointer">why</summary><span style="color:var(--mut)">${v4Esc(r.note)}</span></details>` : ''}</span></div>`;
}

// the ledger's head: how much of what we know is measured, and how much of it holds
function evTally(rows, assumed) {
  const by = k => rows.filter(r => typeof r.value === 'number' && (r.label || 'SIM') === k).length, V = rows.map(evVerdict);
  const c = k => V.filter(v => v.k === k).length, tot = rows.filter(r => typeof r.value === 'number').length;
  const seg = [['FIELD', by('FIELD')], ['DGX', by('DGX')], ['SIM', by('SIM')], ['ASSUMED', by('ASSUMED')]];
  let x = 0; const bar = seg.map(([k, n]) => { const w = tot ? n / tot * 100 : 0, s = `<i class="s-${k.toLowerCase()}" style="left:${x}%;width:${w}%"></i>`; x += w; return s; }).join('');
  return `<div class="ev-tally">
    <div><p class="ev-big">${by('FIELD')}<small> of ${tot}</small></p><p>numbers measured on a real robot. ${by('SIM')} are simulated, ${by('DGX')} measured on the GPU machine, ${by('ASSUMED')} are values we chose.</p>
      <div class="ev-mix" role="img" aria-label="Where the numbers come from">${bar}</div><p class="v4-key">${seg.map(([k, n]) => `<span><i class="s-${k.toLowerCase()}"></i>${k.toLowerCase()} ${n}</span>`).join('')}</p></div>
    <div><p class="ev-big">${c('up')}<small> better</small></p><p>${c('down')} worse and ${c('flat')} unclear against their baseline on the same data; ${c('only')} have no baseline yet. Better or worse only when the 95% interval clears the baseline.</p></div>
    <div><p class="ev-big">${assumed}<small> assumed</small></p><p>simulator parameters nobody has measured yet. Every simulated number rests on them; the list is at the bottom of this page.</p></div></div>`;
}

async function nxEvidence() {
  const d = await api('/summary'); setMode(d);
  const runs = (await api('/runs').catch(() => ({ runs: [] }))).runs || [];
  const pipes = runs.filter(r => r.kind === 'pipeline' && r.summary?.scorecard).sort((a, b) => Date.parse(b.started) - Date.parse(a.started));
  const P = pipes[0], sc = P?.summary?.scorecard, prev = pipes[1]?.summary?.scorecard;
  // the latest full run may not have posted a scorecard yet (v6 is still running): then this page
  // still shows the last scored run, and says so instead of silently looking current.
  const latestPipe = runs.filter(r => r.kind === 'pipeline').sort((a, b) => Date.parse(b.started) - Date.parse(a.started))[0];
  const stalePipe = P && latestPipe && latestPipe.id !== P.id;
  const nav = runs.filter(r => r.summary?.kind === 'navigation' && r.status === 'done').sort((a, b) => Date.parse(b.started) - Date.parse(a.started))[0];
  const layers = (sc?.layers || []).filter(l => l.layer !== 'provenance');
  if (nav && !layers.some(l => l.layer === 'navigation')) layers.splice(2, 0, evNavLayer(nav.summary.navigation));   // a navigation run newer than the last scorecard
  const pat = layers.find(l => l.layer === 'patrol'), src = pat?.param_sources || {};
  const assumed = Object.entries(src).filter(([k, v]) => k !== '_values' && /assumed/i.test(String(v)));
  const all = layers.flatMap(l => l.rows || []);
  const order = Object.keys(EV_LAYERS); layers.sort((a, b) => (order.indexOf(a.layer) + 99) % 99 - (order.indexOf(b.layer) + 99) % 99);
  const prevRow = (layer, name) => prev?.layers?.find(l => l.layer === layer)?.rows?.find(r => r.name === name);
  const sec = layers.map(l => {
    const [t, sub] = EV_LAYERS[l.layer] || [l.layer, '']; const rows = l.rows || [];
    const fig = '';
    const claim = l.claim ? `<p class="ev-claim"><b>${l.held ? 'Held' : 'Not shown'}</b> ${v4Esc(l.claim)}</p>` : '';
    return `<section class="v4-sec ev-layer" id="ev-${v4Esc(l.layer.replace(/\W+/g, '-'))}"><div class="v4-sh"><h2>${v4Esc(t)}</h2><p>${v4Esc(sub)}${l.note ? ' ' + v4Esc(l.note[0].toUpperCase() + l.note.slice(1)) + '.' : ''}</p></div>
      ${claim}${fig}${rows.length ? `<div class="ev-head"><span>claim</span><span>value, 95% interval, baseline</span><span>value</span><span>baseline</span><span>sample</span><span>source</span><span>what it shows</span></div>${rows.map(r => { const p = prevRow(l.layer, r.name); return evRow(p && typeof p.value === 'number' && typeof r.value === 'number' ? { ...r, _prev: p.value } : r); }).join('')}` : `<div class="v4-empty">${v4Esc(l.note || 'Nothing measured yet.')}</div>`}</section>`;
  }).join('');
  const asl = assumed.length ? `<section class="v4-sec"><div class="v4-sh"><h2>What the simulations assume</h2><p>Each of these is a value we chose. A field recording or a calibrated test replaces it, and the numbers above that depend on it change.</p></div>
    <div class="ev-assume">${assumed.map(([k, v]) => `<div><b>${v4Esc(k)}</b><span>${v4Esc(String(v))}</span></div>`).join('')}</div></section>` : '';
  const fed = Object.entries(src).filter(([k, v]) => k !== '_values' && !/assumed/i.test(String(v)));
  const fedl = fed.length ? `<section class="v4-sec"><div class="v4-sh"><h2>What is fed from a measurement</h2><p>Simulator values taken from a scored run instead of chosen.</p></div><div class="ev-assume fed">${fed.map(([k, v]) => `<div><b>${v4Esc(k)}</b><span>${v4Esc(String(v))}</span></div>`).join('')}</div></section>` : '';
  if (!sc && !nav) return `<section class="v4-hero nx-hero"><h1>No evidence yet</h1><p class="v4-lede">A full run posts its scorecard when it finishes.</p></section>`;
  const named = nav || P;
  const when = named ? `${v4Esc(named.name)}, ${new Date(named.started).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}` : 'the latest runs';
  const fig = nav ? evNavFigure(nav.summary.navigation) : '';
  const gap = nav?.summary?.navigation?.paired?.['map table'];
  const headline = '30s';
  return `<section class="v4-hero nx-hero"><p class="v4-runline">Site brain</p>
      <h1>${headline}</h1>
      <p class="v4-lede">Eyes on a drone or a person within 30 seconds of the first sound, beside false alerts an hour. The site brain decides, the robot carries it out, and a cue rides whichever radio is up. The posted route is below. A hand-written rule, SIM, 100 sites: 93 of 100. Seeing alone: 2 drones and 4 people. The learned head is not that figure.</p>
      ${stalePipe ? `<p class="v4-lede">Last scored run. <a href="#/run/${v4Esc(latestPipe.id)}">${v4Esc(latestPipe.name)}</a> has no scorecard yet.</p>` : ''}
      ${fig}</section>
    ${typeof resultsSubNav === 'function' ? resultsSubNav('evidence') : ''}
    <nav class="ev-toc" aria-label="Layers">${layers.map(l => `<a href="#/evidence" onclick="document.getElementById('ev-${l.layer.replace(/\W+/g, '-')}').scrollIntoView({behavior:'smooth'});return false">${v4Esc((EV_LAYERS[l.layer] || [l.layer])[0])}</a>`).join('')}</nav>
    ${sec}${fedl}${asl}`;
}

function evNavLayer(N) {
  const pl = N.planners || {}, pr = N.paired || {}, L = pl.learned || {};
  return { layer: 'navigation', claim: N.claim, held: N.verdict?.held, note: `${N.sites?.test} synthetic sites never driven, ${N.km_driven} km of training drives; cost weights and sensor noise assumed`, rows: [
    { name: 'route cost over the best possible route (learned costs)', value: L.regret_mean, ci95: L.regret_ci95, n: L.n, label: 'SIM', before: pl['map table']?.regret_mean, before_name: 'map surface table' },
    { name: 'paired difference against the map table', value: pr['map table']?.diff_mean, ci95: pr['map table']?.diff_ci95, n: L.n, label: 'SIM' },
    { name: 'paired difference against the shortest route', value: pr.shortest?.diff_mean, ci95: pr.shortest?.diff_ci95, n: L.n, label: 'SIM' },
    { name: 'expected stucks per km (learned)', value: L.stucks_per_km, label: 'SIM', before: pl.shortest?.stucks_per_km, before_name: 'shortest route' }] };
}

// one unseen site from above: mapped ground, learned cost, and the routes four planners take for the same mission; beside it the
// learning curve (route cost over the best route against kilometres driven)
function evNavFigure(N) {
  const p = N.picture; if (!p) return '';
  const G = p.G, S = 6, W = G * S, rough = { rubble: 1, bank: .75, tall_grass: .55, kerb: .9 };
  let cells = '';
  const cl = p.cost_learned, ct = p.cost_true, mx = Math.max(...ct.flat().filter(x => x != null)) || 1;
  for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) {
    if (p.obst[y][x]) { cells += `<rect x="${x * S}" y="${y * S}" width="${S}" height="${S}" class="nv-ob"/>`; continue; }
    const r = rough[p.surfaces[p.surf_true[y][x]]] || 0; if (r) cells += `<rect x="${x * S}" y="${y * S}" width="${S}" height="${S}" class="nv-rough" style="opacity:${(.18 + .5 * r).toFixed(2)}"/>`;
  }
  const dots = p.nodes.map(([y, x]) => { const v = cl[y]?.[x]; return v == null ? '' : `<circle cx="${x * S + S / 2}" cy="${y * S + S / 2}" r="${(1 + 3.2 * Math.min(1, v / mx)).toFixed(1)}" class="nv-cost"/>`; }).join('');
  const col = { shortest: 'nv-r-short', 'map table': 'nv-r-map', learned: 'nv-r-learn', 'best possible': 'nv-r-best' };
  const routes = Object.entries(p.routes).map(([k, pts]) => `<polyline points="${pts.map(([y, x]) => `${x * S + S / 2},${y * S + S / 2}`).join(' ')}" class="nv-route ${col[k]}"/>`).join('');
  const a = p.routes.learned[0], b = p.routes.learned.at(-1);
  const map = `<svg viewBox="0 0 ${W} ${W}" class="nv-map" role="img" aria-label="An unseen site: rough ground shaded, learned cost as dot size, four routes for one mission">${cells}${dots}${routes}<circle cx="${a[1] * S + S / 2}" cy="${a[0] * S + S / 2}" r="5" class="nv-end"/><circle cx="${b[1] * S + S / 2}" cy="${b[0] * S + S / 2}" r="5" class="nv-end"/></svg>`;
  const pl = N.planners || {}, cost = k => pl[k] ? `${(pl[k].regret_mean * 100).toFixed(1)}%` : '';
  const curve = (N.curve || []).map(c => [c.km, c.regret * 100]), band = (N.curve || []).map(c => [c.km, (c.regret_ci95 || [c.regret, c.regret]).map(v => v * 100)]);
  const lines = v4Lines([{ name: 'learned', pts: curve, color: 'var(--sig)', w: 2.2, band }, { name: 'map table', pts: curve.length ? [[curve[0][0], pl['map table']?.regret_mean * 100], [curve.at(-1)[0], pl['map table']?.regret_mean * 100]] : [], color: 'var(--ink)', w: 1, dash: '4 4' }, { name: 'shortest', pts: curve.length ? [[curve[0][0], pl.shortest?.regret_mean * 100], [curve.at(-1)[0], pl.shortest?.regret_mean * 100]] : [], color: 'var(--ink)', w: 1, dash: '1 4' }],
    { w: 460, h: 240, r: 90, xname: 'km driven in training', yfmt: v => Math.round(v) + '%', y0: 0, aria: 'Route cost over the best route against kilometres driven' });
  return `<div class="nv-fig"><div>${map}<p class="v4-key"><span><i class="nv-k-best"></i>best possible ${cost('best possible')}</span><span><i class="nv-k-learn"></i>learned ${cost('learned')}</span><span><i class="nv-k-map"></i>map table ${cost('map table')}</span><span><i class="nv-k-short"></i>shortest ${cost('shortest')}</span></p>
      <p class="v4-foot">One site it never drove. Shaded cells are rough ground as it really is (the map shows much of it as grass); dot size is the cost the model learned. Percentages are route cost over the best route, mean of ${pl.learned?.n || ''} missions.</p></div>
    <div><h3>It learns the ground by driving it</h3>${lines}<p class="v4-foot">Validation, the same missions each round. Regret is 18% before any driving and 8.5% at 20 km. By about 55 to 90 km it is near 6%, and from there to 160 km the intervals overlap, so the later kilometres do not show a further gain. The test claim is a different number: learned minus the map table, paired by site.${N.verdict && N.verdict.why ? ' ' + esc(N.verdict.why) + '.' : ''}</p></div></div>`;
}

// ------------------------------------------------------------------ Runs: every run, one table, one way of reading it
function rnPart(r) {   // which part of the robot a run trained or tested
  const S = r.summary || {}, n = r.name || '';
  if (r.kind === 'pipeline') return ['Full run', 'full'];
  if (S.kind === 'navigation' || /^navigation/.test(n)) return ['Ground', 'ground'];
  if (/^patrol/.test(n)) return ['Patrol', 'patrol'];
  if (/audio|SELD|hearing/i.test(n)) return ['Ears', 'ears'];
  if (/det-|detector/i.test(n)) return ['Eyes', 'eyes'];
  if (/spec sweep|hardware/i.test(n)) return ['Robot specs', 'specs'];
  return ['Other', 'other'];
}
function rnResult(r) {   // the headline number with its interval and baseline, never a bare figure when an interval exists
  const S = r.summary || {}, f = v => v == null ? '' : (v * 100).toFixed(1) + '%';
  if (S.navigation?.planners?.learned) { const L = S.navigation.planners.learned, M = S.navigation.planners['map table']; return `${f(L.regret_mean)} over the best route <small>${f(L.regret_ci95?.[0])} to ${f(L.regret_ci95?.[1])}; map table ${f(M?.regret_mean)}</small>`; }
  if (S.detect_rate != null) return `${f(S.detect_rate)} of intruders found${S.detect_ci95 ? ` <small>${f(S.detect_ci95[0])} to ${f(S.detect_ci95[1])}` : '<small>'}${S.baseline_detect_rate != null ? `; rule ${f(S.baseline_detect_rate)}` : ''}</small>`;
  if (S.test_map50 != null) return `test mAP50 ${S.test_map50.toFixed(3)}${S.delta_vs_parent_map50 != null ? ` <small>${S.delta_vs_parent_map50 >= 0 ? '+' : '−'}${Math.abs(S.delta_vs_parent_map50).toFixed(3)} against the previous best, same images</small>` : ''}`;
  if (S.audio?.patrol_hearing?.pooled_recall != null) return `intrusion cues ${(S.audio.patrol_hearing.pooled_recall * 100).toFixed(0)}% at 1/h <small>simulated scenes, patrol threshold</small>`;
  if (S.audio?.pooled?.macro_f1 != null) return `macro F1 ${S.audio.pooled.macro_f1.toFixed(2)} <small>classification threshold, not the patrol ear</small>`;
  if (r.kind === 'pipeline') { const st = Object.values(S.stages || {}), dn = st.filter(x => ['done', 'skipped'].includes(x.status)).length; return `${dn} of ${st.length} stages${S.scorecard ? ' <small>scorecard posted</small>' : ''}`; }
  return typeof runResult === 'function' ? runResult(r) : '–';
}
const RUNS_F = { status: '', part: '', q: '', page: 0, a: '', b: '', cmp: '' };   // Runs filters, page and the last compare result, kept across the 20 s refresh
const RUNS_PAGE = 10;   // when one part is open, ten runs a page
async function nxRuns() {
  const d = await api('/summary'); setMode(d);
  const allRuns = ((await api('/runs').catch(() => ({ runs: [] }))).runs || []).sort((a, b) => Date.parse(b.started) - Date.parse(a.started));
  const hiddenCancelled = allRuns.filter(r => r.status === 'cancelled' && r.kind !== 'pipeline').length;
  const runs = allRuns.filter(r => r.status !== 'cancelled' || r.kind === 'pipeline');
  const effStatus = r => r.status === 'cancelled' ? 'cancelled' : (r.live_status === 'stalled' ? 'stalled' : r.live_status === 'finished' ? 'done' : (r.live_status || r.status || 'unknown'));
  const parts = ['full', 'eyes', 'ears', 'ground', 'patrol', 'specs'];
  const dur = r => { const ms = (r.ended ? Date.parse(r.ended) : Date.now()) - Date.parse(r.started); return ms < 60e3 ? '–' : ms < 3600e3 ? Math.round(ms / 60e3) + ' min' : (ms / 3600e3).toFixed(1) + ' h'; };
  const row = r => { const st = effStatus(r); return `<a class="rn-row" href="#/run/${v4Esc(r.id)}"><span class="rn-name">${v4Esc(r.name)}<small>${v4Esc(r.id)}</small></span><span class="rn-st ${v4Esc(st)}">${v4Esc(st)}</span><span class="rn-res">${rnResult(r)}</span><span class="rn-when">${new Date(r.started).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span><span class="rn-dur">${dur(r)}</span></a>`; };
  const opt = (v, cur) => `<option value="${v4Esc(v)}"${v === cur ? ' selected' : ''}>${v4Esc(v)}</option>`;
  const statuses = [...new Set(runs.map(effStatus))].sort();
  const q = (RUNS_F.q || '').trim().toLowerCase();
  const fr = runs.filter(r => (!RUNS_F.status || effStatus(r) === RUNS_F.status) && (!RUNS_F.part || rnPart(r)[1] === RUNS_F.part) && (!q || (r.name || '').toLowerCase().includes(q) || (r.id || '').toLowerCase().includes(q)));
  const scored = runs.filter(r => r.summary?.test_map50 != null);
  // Group scored detector runs by frozen test_set_sha256 fingerprint so lines ONLY join
  // comparable runs on identical test frames (never drawing a misleading line across test sets).
  const scoredAsc = scored.slice().sort((a, b) => Date.parse(a.started) - Date.parse(b.started));
  const setGroups = new Map();
  scoredAsc.forEach(r => {
    const key = String(r.summary?.test_set_sha256 || 'unhashed').slice(0, 8);
    if (!setGroups.has(key)) setGroups.set(key, []);
    setGroups.get(key).push(r);
  });
  const setPalette = ['#9fd8b8', '#ff6a2b', '#70b0d8', '#f2b04d', '#b89fd8', '#e77b70'];
  const setSeries = [...setGroups.entries()].map(([sha, list], idx) => ({
    name: `Set ${String.fromCharCode(65 + idx)} (${sha})`,
    color: setPalette[idx % setPalette.length],
    pts: list.map(r => [Date.parse(r.started), r.summary.test_map50])
  }));
  const statusCounts = {};
  runs.forEach(r => { const st = effStatus(r); statusCounts[st] = (statusCounts[st] || 0) + 1; });
  const statusBars = typeof barsH === 'function' ? barsH(Object.entries(statusCounts).sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, v, k === 'done' ? '#9fd8b8' : k === 'failed' ? '#ff8a7a' : k === 'stalled' ? '#f2b04d' : k === 'running' ? '#ff6a2b' : '#949c97']), { fmt: v => String(v) }) : '';
  const buckets = [['under 1 h', 0], ['1–4 h', 0], ['4–12 h', 0], ['over 12 h', 0], ['active now', 0], ['stalled', 0]];
  runs.forEach(r => {
    const st = effStatus(r);
    if (st === 'running') { buckets[4][1]++; return; }
    if (st === 'stalled') { buckets[5][1]++; return; }
    if (!r.ended) return;
    const h = (Date.parse(r.ended) - Date.parse(r.started)) / 3600e3;
    if (h < 1) buckets[0][1]++; else if (h < 4) buckets[1][1]++; else if (h < 12) buckets[2][1]++; else buckets[3][1]++;
  });
  const durBars = typeof barsH === 'function' ? barsH(buckets.filter(([, v]) => v).map(([k, v]) => [k, v, k === 'stalled' ? '#f2b04d' : k === 'active now' ? '#9fd8b8' : '#ff6a2b']), { fmt: v => String(v) }) : '';
  const runsAnalytics = `<section class="v4-sec"><div class="v4-sh"><h2>The archive, at a glance</h2><p>${runs.length} runs shown (${allRuns.length} total in registry${hiddenCancelled ? `, ${hiddenCancelled} cancelled sub-runs folded` : ''}), using live heartbeat status so stalled jobs never masquerade as active.</p></div><div class="grid g12">${panel('s6', 'Runs by status', 'Uses live heartbeat status — stalled means no heartbeat for >5 min while still open.', statusBars || '<div class="empty">No runs yet</div>')}${panel('s6', 'Runs by duration', 'Wall-clock time from start to end; active and stalled runs are separated.', durBars || '<div class="empty">No finished runs yet</div>')}</div></section>`;
  const mapChart = scoredAsc.length >= 2 && typeof lineChart === 'function' ? `<section class="v4-sec" style="padding-top:20px;padding-bottom:20px"><div class="v4-sh"><h2>Detector scores by frozen test set</h2><p>Test mAP50 grouped by test-set SHA-256 fingerprint (${setSeries.length} test sets). Lines join runs ONLY when scored on identical images—never compare across sets.</p></div>${lineChart({ series: setSeries, h: 220, w: 1160, ylo: 0.65, yhi: 1, yfmt: v => Math.round(v * 100) + '%', xfmt: v => new Date(v).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) })}</section>` : '';
  // Each run sits in one part of the night. Four latest rows per part; the rest open on that part.
  const roles = [
    ['full', 'The night', 'The pipeline', 'The chapters on the front page are this run, in order.'],
    ['eyes', 'Eyes', 'The camera', 'Scored on photographs that were not drawn for the night.'],
    ['ears', 'Ears', 'Hearing', 'Each intrusion at one false alarm an hour. The classification score is a different question.'],
    ['ground', 'Ground', 'The route', 'The cost of a path on sites the model has not driven.'],
    ['patrol', 'Patrol', 'Where to look', 'The check is finds against the loop, on the same sites.'],
    ['specs', 'Hardware', 'What it carries', 'A sweep of kits, not a policy.'],
    ['other', 'Other', 'Outside those parts', 'A run that does not sit in the night, the eyes, the ears, the route, or the patrol.'],
  ];
  const openList = RUNS_F.part ? fr.filter(r => rnPart(r)[1] === RUNS_F.part) : [];
  const pages = Math.max(1, Math.ceil((openList.length || 1) / RUNS_PAGE));
  const page = Math.min(RUNS_F.page || 0, pages - 1);
  const groups = roles.map(([key, title, heading, why]) => {
    const list = fr.filter(r => rnPart(r)[1] === key);
    if (!list.length) return '';
    const open = RUNS_F.part === key;
    const shown = open ? list.slice(page * RUNS_PAGE, page * RUNS_PAGE + RUNS_PAGE) : list.slice(0, 4);
    const more = !open && list.length > 4 ? `<button class="btn rn-more" type="button" data-part="${v4Esc(key)}">All ${list.length}</button>` : '';
    return `<section class="rn-part"><header class="rn-part-h"><p class="lab">${v4Esc(title)}</p><h2>${v4Esc(heading)}</h2><p class="rn-latest">${rnResult(list[0])}</p></header><div class="rn-list"><div class="rn-head"><span>run</span><span>status</span><span>result</span><span>started</span><span>took</span></div>${shown.map(row).join('')}</div>${more}</section>`;
  }).join('');
  const pager = RUNS_F.part && openList.length > RUNS_PAGE ? `<div class="rn-pager"><button class="btn" id="rf-prev" type="button"${page === 0 ? ' disabled' : ''}>← Newer</button><span class="dim">Page ${page + 1} of ${pages}</span><button class="btn" id="rf-next" type="button"${page >= pages - 1 ? ' disabled' : ''}>Older →</button></div>` : '';
  const machine = d.telemetry?.length && typeof computeTimeline === 'function' ? `<section class="v4-sec"><div class="v4-sh"><h2>The GPU machine</h2><p>Load over the last three days; shaded bands are runs.</p></div>${computeTimeline(d.telemetry, d.nodes, d.runs, 'gpu_util', 120, 1160)}</section>` : '';
  const filters = `<section class="v4-sec"><input class="q" id="rf-q" type="search" placeholder="Search runs by name or id…" value="${v4Esc(RUNS_F.q)}" aria-label="Search runs by name or id">
    <div class="flt" role="search" aria-label="Filter runs">
    <label>Status <select id="rf-status" aria-label="Filter by status"><option value="">all statuses</option>${statuses.map(s => opt(s, RUNS_F.status)).join('')}</select></label>
    <label>Part <select id="rf-part" aria-label="Filter by part of the robot"><option value="">all parts</option>${roles.filter(([k]) => k !== 'other').map(([k, name]) => `<option value="${v4Esc(k)}"${k === RUNS_F.part ? ' selected' : ''}>${v4Esc(name)}</option>`).join('')}</select></label>
    <button class="btn" id="rf-clear" type="button">Clear filters</button>
    <span class="dim">${fr.length} of ${runs.length} runs</span></div></section>`;
  const compare = `<section class="v4-sec"><div class="cmp"><h2>Compare two detector runs</h2><p class="how">Only runs with a posted test score can be compared, and only on the same test set, scorer version and class map. Anything else is a warning, not a comparison.</p>
    <label>First <select id="cmp-a" aria-label="First run to compare"><option value="">pick a run</option>${scored.map(r => opt(r.id, RUNS_F.a)).join('')}</select></label>
    <label>Second <select id="cmp-b" aria-label="Second run to compare"><option value="">pick a run</option>${scored.map(r => opt(r.id, RUNS_F.b)).join('')}</select></label>
    <button class="btn" id="cmp-go" type="button">Compare</button>
    <div id="cmp-out" aria-live="polite"></div></div></section>`;
  return `<section class="v4-hero nx-hero"><p class="v4-runline">Runs</p><h1>${fr.length}</h1>
    <p class="v4-lede">Registered runs grouped by the question they answer. Local development studies appear separately.</p>
    <div class="acts"><a class="btn" href="#/">Open current pipeline</a><a class="btn" href="#/start">Start a run</a><a class="btn" href="/evidence/">Wide training plan</a></div>
    </section>${groups || '<p class="v4-empty">No runs match these filters.</p>'}${pager}${filters}${mapChart}${compare}${machine}`;
}
function runsBind() {
  const q = s => document.querySelector(s);
  const bind = (id, key) => { const el = q(id); if (el) el.onchange = e => { RUNS_F[key] = e.target.value; RUNS_F.page = 0; render(false); }; };
  bind('#rf-status', 'status'); bind('#rf-part', 'part');
  const sq = q('#rf-q'); if (sq) sq.onchange = e => { RUNS_F.q = e.target.value; RUNS_F.page = 0; render(false); };   // onchange, not oninput: render replaces the input and would steal focus mid-typing
  const prev = q('#rf-prev'); if (prev) prev.onclick = () => { RUNS_F.page = Math.max(0, (RUNS_F.page || 0) - 1); render(false); };
  const next = q('#rf-next'); if (next) next.onclick = () => { RUNS_F.page = (RUNS_F.page || 0) + 1; render(false); };
  const clr = q('#rf-clear'); if (clr) clr.onclick = () => { RUNS_F.status = RUNS_F.part = ''; RUNS_F.q = ''; RUNS_F.page = 0; render(false); };
  document.querySelectorAll('.rn-more').forEach(b => { b.onclick = () => { RUNS_F.part = b.dataset.part; RUNS_F.page = 0; render(false); }; });
  const ca = q('#cmp-a'), cb = q('#cmp-b');
  if (ca) ca.onchange = e => { RUNS_F.a = e.target.value; if (RUNS_F.a && RUNS_F.b) runsCompare(); };   // picking both runs draws the compare charts at once; the button still works
  if (cb) cb.onchange = e => { RUNS_F.b = e.target.value; if (RUNS_F.a && RUNS_F.b) runsCompare(); };
  const go = q('#cmp-go'); if (go) go.onclick = () => runsCompare();
  const out = q('#cmp-out'); if (out && RUNS_F.cmp) out.innerHTML = RUNS_F.cmp;
}
async function runsCompare() {   // compare only on identical test fingerprint + scorer version + class map, with a warning otherwise
  const out = document.querySelector('#cmp-out'); if (!out) return;
  const a = document.querySelector('#cmp-a')?.value, b = document.querySelector('#cmp-b')?.value;
  if (!a || !b) { out.innerHTML = '<p class="hub-note">Pick two runs to compare.</p>'; return; }
  if (a === b) { const h = '<p class="hub-note"><b>Pick two different runs.</b> Comparing a run with itself proves nothing.</p>'; out.innerHTML = h; RUNS_F.cmp = h; return; }
  out.innerHTML = '<p class="dim">Loading both scores…</p>';
  try {
    const [ea, eb] = await Promise.all([api('/evals?run=' + encodeURIComponent(a) + '&full=1'), api('/evals?run=' + encodeURIComponent(b) + '&full=1')]);
    // /api/evals returns {evals:[...]}, not a bare array — every other caller unwraps .evals; this
    // one did .at(-1) on the object and always landed in the catch, so Compare never drew a chart.
    const la = (Array.isArray(ea) ? ea : ea.evals || []), lb = (Array.isArray(eb) ? eb : eb.evals || []);
    const ra = la.at(-1), rb = lb.at(-1), A = ra?.eval, B = rb?.eval;
    if (!A || !B) { const h = `<p class="hub-note"><b>No score found for the ${!A ? 'first' : 'second'} run.</b> Only runs with a posted detector score can be compared.</p>`; out.innerHTML = h; RUNS_F.cmp = h; return; }
    const shaA = A.test_set_sha256 || '', shaB = B.test_set_sha256 || '';
    const scA = scorerV(A), scB = scorerV(B);
    const clsA = Object.keys(A.ap50 || A.by_class || {}).sort(), clsB = Object.keys(B.ap50 || B.by_class || {}).sort();
    const bad = [];
    if (shaA !== shaB) bad.push(`test set ${shaA.slice(0, 10) || '–'} vs ${shaB.slice(0, 10) || '–'}`);
    if (scA !== scB) bad.push(`scorer v${scA} vs v${scB}`);
    if (JSON.stringify(clsA) !== JSON.stringify(clsB)) bad.push(`classes ${clsA.join(', ') || '–'} vs ${clsB.join(', ') || '–'}`);
    if (bad.length) { const h = `<p class="hub-note"><b>Not comparable.</b> These two runs were scored differently, so any difference could be the test, not the model: ${esc(bad.join(' · '))}. Compare only runs on the same test set, scorer version and class map.</p>`; out.innerHTML = h; RUNS_F.cmp = h; return; }
    const nm = [ra.run.name, rb.run.name];
    const cr = classRecall(A), rcr = classRecall(B);
    const classes = [...new Set([...Object.keys(A.ap50 || {}), ...Object.keys(B.ap50 || {})])];
    const recRows = classes.filter(c => cr[c]?.[1]).map(c => { const [p, t] = cr[c], rr = rcr[c]; const dd = rr?.[1] ? newcombe(p, t, rr[0], rr[1]) : null; return { label: c.replace('_', ' '), a: ciRow(p, t), b: rr?.[1] ? ciRow(rr[0], rr[1]) : null, note: dd ? `${pts(dd[2])} [${pts(dd[0])}, ${pts(dd[1])}]` : `${p}/${t}`, noteCol: dd ? sigCol(dd) : null }; });
    const IA = A.indicators || {}, IB = B.indicators || {};
    const tile = (n, x, y, f) => `<div class="ind"><b>${f(x)} <span class="dim">vs ${f(y)}</span></b><span class="n">${n}</span></div>`;
    const h = `<p class="how mono">Same test set <span class="mono">${esc(shaA.slice(0, 10))}</span> · scorer v${scA} · classes ${esc(clsA.join(', '))}</p>
      <div class="inds">${tile('mAP50', A.map50, B.map50, v => v == null ? '–' : v.toFixed(3))}${tile('calibration error', IA.calibration_error, IB.calibration_error, v => v == null ? '–' : v.toFixed(3))}${tile('robustness', IA.robustness, IB.robustness, v => v == null ? '–' : pct(v, 0))}${tile('ms per image', A.ms_per_image, B.ms_per_image, v => v == null ? '–' : v + ' ms')}</div>
      <p class="how">${A.map50_ci95 || B.map50_ci95 ? `mAP50 95% bootstrap intervals: ${esc(nm[0])} ${A.map50_ci95 ? (+A.map50_ci95[0]).toFixed(3) + ' to ' + (+A.map50_ci95[1]).toFixed(3) : 'not stored'} · ${esc(nm[1])} ${B.map50_ci95 ? (+B.map50_ci95[0]).toFixed(3) + ' to ' + (+B.map50_ci95[1]).toFixed(3) : 'not stored'}.` : 'Neither score stored an mAP50 interval (posted before per-image scores were kept); the mAP50 difference above has none.'}</p>
      <div class="grid g12" style="margin-top:12px">${panel('s6', 'Found per class, with 95% intervals', 'Share of objects found; the right column is the change with its Newcombe interval, green or red only when the interval excludes zero.', alt(forest(recRows, { names: nm }), 'Recall per class, two runs compared'))}
      ${panel('s6', 'Score per class (AP50)', 'Average precision at IoU 0.5. Pale ghost bar: the second run on the same images.', ghostBars(classes.map(c => ({ label: c.replace('_', ' '), a: A.ap50?.[c], b: B.ap50?.[c] })), { names: nm, label: 'AP50 per class' }))}</div>`;
    out.innerHTML = h; RUNS_F.cmp = h;
  } catch (e) { out.innerHTML = `<p class="hub-note">Could not load the scores: ${esc(e.message)}</p>`; }
}

// the pictures behind the eyes' and the patrol's numbers (what the old Data and Robots pages showed), in the same blocks
async function evPictures() {
  const demote = (h, title) => h ? `<section class="v4-sec ev-pics"><div class="v4-sh"><h2>${title}</h2></div></section>` + h.replace(/<section class="v4-hero nx-hero">/, '<section class="v4-sec">').replace(/<p class="v4-runline">[\s\S]*?<\/p>/, '').replace(/<h1>/, '<h3 class="ev-pich">').replace(/<\/h1>/, '</h3>') : '';
  const eyes = await nxData().catch(() => ''), patrol = await nxRobots().catch(() => '');
  return demote(eyes, 'The eyes, in pictures') + demote(patrol, 'The patrol, in pictures');
}

// ------------------------------------------------------------------ Field status: each rover, each kind of data, each session
const FS_F = { robot: '', limit: 6 };   // Field session filter and how many sessions are shown; kept while on the field view
function fieldRobot(v) { FS_F.robot = v || ''; FS_F.limit = 6; render(false); }   // no fieldBind hook in the router: inline handlers call these globals
function fieldMore() { FS_F.limit += 6; render(false); }
async function nxFieldStatus() {
  const d = await api('/summary'); setMode(d);
  const fieldIntro = (title, message) => `<section class="v4-hero nx-hero"><p class="v4-runline">Field</p><h1>${title}</h1>
    <p class="v4-lede">${message}</p><a class="btn" href="/field/">Field recording guide</a></section>`;
  if (!d.role || d.role === 'public') {
    return fieldIntro('Field status is private', 'Rover reports and session counts are available to authorized team members.');
  }
  if (d.demo) return fieldIntro('Field status unavailable', 'This registry is showing demonstration data.');
  const result = await api('/runs').catch(() => null);
  if (!Array.isArray(result?.runs)) return fieldIntro('Field status unavailable', 'The registry did not return a run list.');
  const runs = result.runs;
  const rovers = runs.filter(r => r.summary?.kind === 'rover_status').map(r => r.summary).sort((a, b) => (a.robot || '').localeCompare(b.robot || ''));
  const ses = runs.filter(r => r.summary?.kind === 'field_session').map(r => ({ id: r.id, ...r.summary })).sort((a, b) => String(b.started).localeCompare(String(a.started)));
  const faRuns = runs.filter(r => r.summary?.false_alarms_per_hour);   // private field-fa runs: {model: {class: {alerts_per_hour, ci95, false_alarm}}}
  const ago = t => { if (!t) return 'never'; const s = Date.now() / 1e3 - t; return s < 120 ? 'just now' : s < 7200 ? Math.round(s / 60) + ' min ago' : s < 172800 ? Math.round(s / 3600) + ' h ago' : Math.round(s / 86400) + ' days ago'; };
  const mb = b => b == null ? '–' : b >= 1e9 ? (b / 1e9).toFixed(2) + ' GB' : (b / 1e6).toFixed(b >= 1e7 ? 0 : 1) + ' MB';
  const dot = (ok, t) => `<span class="fs-dot ${ok ? 'ok' : 'no'}">${t}</span>`;
  const head = `<section class="v4-hero nx-hero"><p class="v4-runline">Field pilot · counts only; the data stays on the operator's machines · <a href="/field/">how to run it</a></p>
    <h1>${rovers.length ? `${rovers.length} rover${rovers.length > 1 ? 's' : ''}, ${ses.length} session${ses.length === 1 ? '' : 's'} on the DGX.` : 'No rover reports in this view.'}</h1>
    <p class="v4-lede">${rovers.length || ses.length ? 'Each rover reports when it reaches the DGX; each session appears once the DGX has checked it. Updated every 10 minutes.' : 'No rover status records appeared in the visible run list. Check the receiver for older sessions and the latest upload state.'}</p></section>`;
  const cards = rovers.map(r => { const g = r.gate || {}, u = r.ubr_sources || {}, stale = Date.now() / 1e3 - (r.t || 0) > 1800;
    return `<div class="fs-card${stale ? ' stale' : ''}"><div class="fs-top"><b>${v4Esc(r.robot || '?')}</b><span>${r.recording ? '<i class="pulse"></i>recording' : 'idle'} · seen ${ago(r.t)}</span></div>
      <div class="fs-kv"><span>upload</span><b>${v4Esc(g.verdict === 'full' ? 'sending' : g.verdict === 'meta' ? 'metadata only' : 'waiting')}</b><small>${v4Esc([g.power, g.net, g.why].filter(Boolean).join(' · '))}</small></div>
      <div class="fs-kv"><span>waiting to send</span><b>${r.pending ?? 0} session${r.pending === 1 ? '' : 's'}</b><small>${mb(r.pending_bytes)}</small></div>
      <div class="fs-kv"><span>disk / memory free</span><b>${r.disk_free_gb ?? '–'} GB</b><small>${r.mem_avail_mb ?? '–'} MB memory</small></div>
      <div class="fs-kv"><span>robot's recorders</span><b>${dot(u.blackbox, 'camera')} ${dot(u.ring, 'ring')} ${dot(u.logs, 'logs')}</b></div>
      <div class="fs-kv"><span>shadow model</span><b>${v4Esc(r.shadow_package || 'none on the rover')}</b><small>${v4Esc((r.recorder || '').replace('fsp.field-session/2 ', ''))}</small></div></div>`; }).join('');
  const tot = {}; ses.forEach(s => Object.entries(s.streams_bytes || {}).forEach(([k, v]) => tot[k] = (tot[k] || 0) + v));
  const names = { ring: "robot's ring (motion, energy, sensors, status)", spine: 'FSP bag (robots without a ring)', video: 'camera minutes in clips', heavy: 'point clouds and images', audio: 'microphones', logs: 'alerts, orders, status, tags', shadow: 'our detector log' };
  const mx = Math.max(1, ...Object.values(tot));
  const kinds = Object.keys(names).filter(k => tot[k]).map(k => `<div class="fs-bar"><span>${names[k]}</span><i style="width:${(tot[k] / mx * 100).toFixed(1)}%"></i><b>${mb(tot[k])}</b></div>`).join('');
  const reasons = {}; ses.forEach(s => Object.entries(s.clips?.by_reason || {}).forEach(([k, v]) => reasons[k] = (reasons[k] || 0) + v));
  const rmx = Math.max(1, ...Object.values(reasons));
  const clipbars = Object.entries(reasons).sort((a, b) => b[1] - a[1]).map(([k, v]) => `<div class="fs-bar"><span>${v4Esc(k.replace('_', ' '))}</span><i style="width:${(v / rmx * 100).toFixed(1)}%"></i><b>${v}</b></div>`).join('');
  const hrs = ses.reduce((a, s) => a + (s.hours || 0), 0), km = ses.reduce((a, s) => a + (s.km || 0), 0), walks = ses.reduce((a, s) => a + (s.walk_ins || 0), 0);
  const dv = ses.reduce((a, s) => { const x = s.divergence || {}; ['both', 'ours_only', 'theirs_only', 'neither'].forEach(k => a[k] = (a[k] || 0) + (x[k] || 0)); return a; }, {});
  // false alarms per hour, from the posted field-fa runs: only classes a person confirmed absent from the footage
  // count as false alarms; the rest are detections per hour, not false alarms.
  const faRows = [];
  faRuns.forEach(fr => { const S = fr.summary, heads = S.false_alarms_per_hour || {};
    Object.entries(heads).forEach(([model, classes]) => Object.entries(classes || {}).forEach(([cls, v]) => {
      if (v == null || v.alerts_per_hour == null) return;
      faRows.push({ model, cls, perH: v.alerts_per_hour, ci: v.ci95, fa: !!v.false_alarm });
    }));
  });
  const faMax = Math.max(1, ...faRows.map(x => x.perH));
  const faHours = faRuns.reduce((a, r) => a + (r.summary?.hours || 0), 0);
  const faSec = `<section class="v4-sec"><div class="v4-sh"><h2>False alarms per hour</h2><p>Measured on real footage, per model and class. Only classes a person confirmed absent from the footage are false alarms; the rest are detections per hour.</p></div>${faRows.length ? faRows.map(x => `<div class="fs-bar"><span>${v4Esc(x.model)} · ${v4Esc(x.cls)}${x.fa ? '' : ' — detections, not all false alarms'}</span><i style="width:${(x.perH / faMax * 100).toFixed(1)}%"></i><b>${x.perH.toFixed(2)}/h${x.ci ? ` <small>${x.ci[0].toFixed(2)}–${x.ci[1].toFixed(2)}</small>` : ''}</b></div>`).join('') + (faHours ? `<p class="v4-foot">Measured over ${faHours.toFixed(1)} h of footage, ${faRuns.length} measurement${faRuns.length === 1 ? '' : 's'}.</p>` : '') : '<div class="v4-empty">No field false-alarm measurement yet. It needs labelled footage from a pilot. The frames stay on the operator's machines.</div>'}</section>`;
  // sessions: filter by rover, paged — the list grows one card per session
  const sesRobots = [...new Set(ses.map(s => s.robot).filter(Boolean))].sort();
  const sesShown = ses.filter(s => !FS_F.robot || s.robot === FS_F.robot);
  const sesPage = sesShown.slice(0, FS_F.limit), sesLeft = sesShown.length - sesPage.length;
  const staleRovers = rovers.filter(r => Date.now() / 1e3 - (r.t || 0) > 1800);
  const staleBanner = staleRovers.length ? `<div class="rp-stale" role="alert"><b>Not heard from in 30+ minutes:</b> ${staleRovers.map(r => `${v4Esc(r.robot || '?')} (last seen ${ago(r.t)})`).join(', ')}. Check the rover can reach the DGX.</div>` : '';
  const cards2 = sesPage.map(s => { const x = s.divergence || {}, tot2 = (x.both || 0) + (x.ours_only || 0) + (x.theirs_only || 0) + (x.neither || 0);
    const seg = (v, cls) => tot2 ? `<i class="fs-seg ${cls}" style="width:${(v / tot2 * 100).toFixed(1)}%" title="${cls.replace('_', ' ')}: ${v}"></i>` : '';
    return `<div class="fs-scard${s.manifest_ok ? '' : ' bad'}"><div class="fs-top"><b>${v4Esc(String(s.started || '').slice(0, 16).replace('T', ' '))}</b><span>${v4Esc(s.robot || '')} · ${s.hours ?? '–'} h · ${s.km ?? '–'} km</span></div>
      <div class="fs-kv"><span>walk-ins tagged</span><b>${s.walk_ins ?? 0}</b><small>${s.clips?.kept ?? 0} clips kept · ${mb(Object.values(s.streams_bytes || {}).reduce((a, b) => a + b, 0))}</small></div>
      <div class="fs-kv"><span>hashes</span><b>${s.manifest_ok ? 'verified' : 'hash mismatch'}</b></div>
      ${x.walk_ins ? `<div class="fs-kv"><span>walk-ins found</span><b>${x.both}/${x.ours_only}/${x.theirs_only}/${x.neither}</b><small>both / ours only / theirs only / neither</small></div><div class="fs-div" role="img" aria-label="Walk-ins found by both ${x.both}, ours only ${x.ours_only}, theirs only ${x.theirs_only}, neither ${x.neither}">${seg(x.both, 'both')}${seg(x.ours_only, 'ours')}${seg(x.theirs_only, 'theirs')}${seg(x.neither, 'neither')}</div>` : ''}
      ${(s.missing || []).length ? `<div class="fs-kv"><span>missing</span><b class="bad">${v4Esc(s.missing.join(', '))}</b></div>` : ''}</div>`; }).join('');
  // round 14: one Field page. This view is the live one: the S01 diagram always
  // renders (route glowing, markers where rovers reported) and the "Tonight at
  // S01" strip below it carries the same live counts as the pilot page's strip —
  // the pilot page (/field/) stays the three-step explainer and links here.
  const fieldSiteMap = rs => {
    const W = 620, H = 260;
    const contours = [50, 100, 150, 200].map(y => `<path d="M0 ${y} C 120 ${y - 18}, 260 ${y + 16}, 420 ${y - 6} S 560 ${y + 10}, 620 ${y}" class="contour"/>`).join('');
    const route = `<path d="M60 215 C 180 185, 300 225, 420 175 S 540 125, 580 95" class="route-glow"/><path d="M60 215 C 180 185, 300 225, 420 175 S 540 125, 580 95" class="route"/>`;
    const markers = rs.map((r, i) => { const x = 90 + (i * 137) % 440, y = 70 + ((i * 89) % 130), stale = Date.now() / 1e3 - (r.t || 0) > 1800;
      return `<g><circle cx="${x}" cy="${y}" r="11" class="${stale ? 'mk-stale-ring' : 'mk-ring'}"/><circle cx="${x}" cy="${y}" r="4.5" class="${stale ? 'mk-stale' : 'mk'}"/><text x="${x + 16}" y="${y + 4}">${v4Esc(r.robot || '?')}</text></g>`; }).join('');
    return `<svg class="ds-site" viewBox="0 0 ${W} ${H}" role="img" aria-label="Field site from above: patrol route and rovers that reported">${contours}${route}${markers}</svg><p class="v4-foot">Orange: reporting now. Amber: not heard from in 30+ minutes. Positions are illustrative. The site is not named on this page.</p>` +
      (rs.length ? '' : `<div class="ds-empty"><span class="ds-no">0</span><p><b>No rover reports in this view.</b> The diagram uses status records from the visible run list. Pilot starts 9 Dec 2026.</p></div>`);
  };
  const siteSec = `<section class="v4-sec"><div class="v4-sh"><h2>The field site from above</h2><p>One marker per rover that has reported.</p></div>${fieldSiteMap(rovers)}</section>`;
  // "Tonight at S01": the live strip, same counts as the pilot page's strip —
  // rovers reporting, sessions checked, hours, km, tagged walk-ins.
  const staleN = rovers.filter(r => Date.now() / 1e3 - (r.t || 0) > 1800).length;
  const tonightSec = `<section class="v4-sec"><div class="v4-sh"><span class="sec-eyebrow">Tonight in the field · live from the DGX</span><h2>Tonight in the field</h2><p>Counts only — the data stays on the operator's machines. Pilot starts 9 Dec 2026.</p></div>
    <div class="ds-kpi"><div><b>${rovers.length}</b><span>rovers reporting${staleN ? ` · ${staleN} not heard from in 30+ min` : ''}</span></div><div><b>${ses.length}</b><span>sessions checked on the DGX</span></div><div><b>${hrs.toFixed(1)}</b><span>hours recorded</span></div><div><b>${km.toFixed(1)} <span class="u">km</span></b><span>driven</span></div><div><b>${walks}</b><span>tagged walk-ins</span></div></div></section>`;
  return head + tonightSec + siteSec + (rovers.length ? `<section class="v4-sec"><div class="v4-sh"><h2>Rovers</h2><p>From each rover's last report. Faded: not heard from in 30 minutes.</p></div>${staleBanner}<div class="fs-cards">${cards}</div></section>` : '') + faSec +
    (ses.length ? `<section class="v4-sec"><div class="fs-tot"><div><b>${hrs.toFixed(1)}</b><span>hours recorded</span></div><div><b>${km.toFixed(2)}</b><span>km driven</span></div><div><b>${walks}</b><span>tagged walk-ins</span></div><div><b>${dv.both || 0} / ${dv.ours_only || 0} / ${dv.theirs_only || 0} / ${dv.neither || 0}</b><span>walk-ins found by both / ours only / theirs only / neither</span></div></div></section>
    <section class="v4-sec v4-split"><div><div class="v4-sh"><h2>By kind of data</h2><p>Bytes on the DGX, all sessions.</p></div>${kinds || '<div class="v4-empty">Nothing yet.</div>'}</div>
      <div><div class="v4-sh"><h2>Clips, by why they were kept</h2><p>Random clips are the unbiased base rate.</p></div>${clipbars || '<div class="v4-empty">No clips yet.</div>'}</div></section>
    <section class="v4-sec"><div class="v4-sh"><h2>Sessions</h2><p>Found by both / ours only / theirs only / neither, per tagged walk-in.</p></div>
    <div class="flt" role="search" aria-label="Filter sessions"><label>Rover <select onchange="fieldRobot(this.value)" aria-label="Filter sessions by rover"><option value="">all rovers</option>${sesRobots.map(n => `<option value="${v4Esc(n)}"${n === FS_F.robot ? ' selected' : ''}>${v4Esc(n)}</option>`).join('')}</select></label><span class="dim">${sesShown.length} of ${ses.length} sessions</span></div>
    <div class="fs-cards">${cards2}</div>${sesLeft ? `<button class="btn" type="button" onclick="fieldMore()">Show more sessions (${sesLeft} remaining)</button>` : ''}</section>` : '');
}
