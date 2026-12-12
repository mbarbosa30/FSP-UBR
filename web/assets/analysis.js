'use strict';
/* Intelligence workspace: cross-run analysis from /api/analysis. Every number is a recorded measurement;
   runs are only compared when they were scored on the same frozen test set. */
(() => {
const root = document.querySelector('[data-workspace="analysis"]');
if (!root) return;
const q = s => root.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pc = (v, d = 0) => v == null || !Number.isFinite(+v) ? '—' : (v * 100).toFixed(d) + '%';
const label = s => String(s).replaceAll('_', ' ');
const short = id => String(id).replace(/^run-/, '').slice(0, 8);
const day = iso => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
function wilson(k, n, z = 1.96) {
  if (!n) return [0, 1];
  const p = k / n, d = 1 + z * z / n, c = p + z * z / (2 * n), m = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n));
  return [Math.max(0, (c - m) / d), Math.min(1, (c + m) / d)];
}
const POLICY = { 'fsp/patrol-random': 'Random walk', 'fsp/patrol-ground-station': 'Rule baseline' };
const policyName = id => POLICY[id] || (id.startsWith('hj/patrol-policy') ? 'Learned policy' : id);
const COND = ['day-clear', 'day-fog', 'day-rain', 'dusk-clear', 'dusk-fog', 'dusk-rain', 'night-clear', 'night-fog', 'night-rain'];
const RANGE = ['0-10m·day', '10-20m·day', '20-35m·day', '35m+·day', '0-10m·night', '10-20m·night', '20-35m·night', '35m+·night'];
let data, view = 'conditions', runId;
let registry;
const benchmark = q('#an-benchmark'), benchmarkRun = q('#an-benchmark-run');
const requestedBenchmark = new URLSearchParams(location.search).get('benchmark');
if (['hardware', 'navigation', 'patrol', 'field', 'hearing'].includes(requestedBenchmark)) benchmark.value = requestedBenchmark;
const number = (v, d = 1) => Number.isFinite(v) ? v.toFixed(d) : '—';
const interval = ci => ci?.length === 2 ? ci.map(v => pc(v, 1)).join(' to ') : '—';
const runUrl = id => '/hub/#/run/' + encodeURIComponent(id);

function chartCard(title, note, graph, legend = '') {
  return `<figure class="an-chart"><figcaption><h4>${esc(title)}</h4><p class="note">${esc(note)}</p></figcaption>${graph}${legend}</figure>`;
}

function barChart(title, note, rows, { percentages = false } = {}) {
  const valid = rows.filter(row => Number.isFinite(row.value) && row.value >= 0);
  if (!valid.length) return '';
  const max = Math.max(percentages ? 1 : .05, ...valid.flatMap(row => [row.value, row.ci?.[1] || 0]));
  const position = v => Math.min(100, Math.max(0, v / max * 100));
  const bars = valid.map(row => {
    const ci = row.ci?.length === 2 ? `<i class="an-ci" style="--left:${position(row.ci[0])}%;--span:${position(row.ci[1]) - position(row.ci[0])}%"></i>` : '';
    return `<li><span>${esc(row.name)}</span><div class="an-bar-track" aria-hidden="true"><div class="an-fill${row.highlight ? ' an-highlight' : ''}" style="width:${position(row.value)}%"></div>${ci}</div><b>${pc(row.value, 1)}</b>${row.ci?.length === 2 ? `<span class="an-sr">, 95% interval ${interval(row.ci)}</span>` : ''}</li>`;
  }).join('');
  return chartCard(title, note, `<ul class="an-chart-bars">${bars}</ul>`);
}

function hardwareChart({ specs: s }) {
  const options = (s.points || []).map(x => ({name:x.label || x.name, energy:x.wh_per_detection, detection:x.detect_rate}));
  const stacks = (s.stacks || []).map(x => ({name:x.title, energy:x.base?.wh_per_detection, detection:x.base?.detect_rate, stack:true}));
  const valid = [...options, ...stacks].filter(x => Number.isFinite(x.energy) && x.energy >= 0 && Number.isFinite(x.detection));
  if (!valid.length) return '';
  const maxEnergy = Math.max(100, ...valid.map(x => x.energy));
  const top = 26, bottom = 244, left = 57, right = 615;
  const x = e => left + (right-left)*e/maxEnergy, y = rate => bottom - rate*(bottom-top);
  const grid = [0,.25,.5,.75,1].map(f => `<path d="M${left} ${y(f)}H${right} M${x(f*maxEnergy)} ${top}V${bottom}" stroke="var(--line)" fill="none"/><text x="${left-8}" y="${y(f)+4}" text-anchor="end">${pc(f)}</text><text x="${x(f*maxEnergy)}" y="${bottom+19}" text-anchor="middle">${number(f*maxEnergy, 0)}</text>`).join('');
  const points = valid.map(p => `<circle tabindex="0" cx="${x(p.energy)}" cy="${y(p.detection)}" r="${p.stack ? 6 : 3.5}" fill="${p.stack ? 'var(--accent)' : 'var(--plot)'}" stroke="var(--surface)"><title>${esc(p.name)} · ${pc(p.detection,1)} detected · ${number(p.energy,0)} Wh per detection</title></circle>`).join('');
  const graph = `<svg viewBox="0 0 640 290" role="img" aria-label="Detection rate versus watt-hours per detection on the same simulated reference sites">${grid}${points}<text x="${left}" y="14">Events detected</text><text x="${right}" y="285" text-anchor="end">Wh per detection</text></svg>`;
  const stackReadout = stacks.filter(p => valid.includes(p)).map(p => `<li><span>${esc(p.name)}</span><b>${pc(p.detection,1)}</b><span>${number(p.energy,0)} Wh / detection</span></li>`).join('');
  return chartCard('Detection versus energy', 'On the same simulated reference sites. Upper left gives more detections at lower energy per detection.', graph,
    `<div class="an-legend"><span>● Hardware option</span><span class="an-legend-accent">● Combined stack</span></div><ul class="an-stack-readout">${stackReadout}</ul>`);
}

function fleetChart({ scaling }) {
  const learned = scaling?.learned || [], rule = scaling?.ground_station || [];
  const counts = [...new Set([...learned, ...rule].map(r => r.rovers).filter(Number.isFinite))].sort((a,b) => a-b);
  if (!counts.length) return '';
  const left = 54, right = 610, top = 26, bottom = 240;
  const x = n => left + (right-left)*(counts.indexOf(n)+.5)/counts.length, y = r => bottom - (bottom-top)*r;
  const grid = [0,.25,.5,.75,1].map(f => `<path d="M${left} ${y(f)}H${right}" stroke="var(--line)"/><text x="${left-8}" y="${y(f)+4}" text-anchor="end">${pc(f)}</text>`).join('');
  const ticks = counts.map(c => `<text x="${x(c)}" y="${bottom+20}" text-anchor="middle">${c}</text>`).join('');
  const series = [[rule,'Ground-station rule','var(--plot)',-4],[learned,'Learned policy','var(--accent)',4]].map(([values, name, color, shift]) => {
    const rows = [...values].filter(r => counts.includes(r.rovers) && Number.isFinite(r.detect_rate)).sort((a,b) => a.rovers-b.rovers);
    const segments = rows.slice(1).map((r,i) => {
      const prev = rows[i];
      return counts.indexOf(r.rovers) === counts.indexOf(prev.rovers)+1 ? `<path d="M${x(prev.rovers)+shift} ${y(prev.detect_rate)}L${x(r.rovers)+shift} ${y(r.detect_rate)}" stroke="${color}" stroke-width="2"/>` : '';
    }).join('');
    return segments + rows.map(row => {
      const px = x(row.rovers)+shift, ci = row.detect_ci95;
      const mark = ci?.length === 2 ? `<path d="M${px} ${y(ci[0])}V${y(ci[1])}" stroke="${color}" opacity=".6"/>` : '';
      return mark + `<circle tabindex="0" cx="${px}" cy="${y(row.detect_rate)}" r="5" fill="${color}"><title>${name} · ${row.rovers} rovers · ${pc(row.detect_rate,1)} detected · 95% interval ${interval(ci)}</title></circle>`;
    }).join('');
  }).join('');
  const graph = `<svg viewBox="0 0 640 286" role="img" aria-label="Simulated detection rate by fleet size for the learned policy and ground-station rule">${grid}${ticks}${series}<text x="${left}" y="14">Events detected</text><text x="${right}" y="280" text-anchor="end">Rovers</text></svg>`;
  return chartCard('Detection by fleet size', 'Held-out simulation. Vertical marks show 95% intervals where available.', graph, '<div class="an-legend"><span>● Ground-station rule</span><span class="an-legend-accent">● Learned policy</span></div>');
}

function navigationSiteChart(n) {
  const learned = n.paired?.['map table'];
  const blend = n.map_blend?.paired_vs_map;
  const siteRows = paired => paired?.sites || (paired?.site_mean_differences || [])
    .map((delta, i) => ({site:i+1, delta}));
  const series = [
    {name:'Learned', color:'var(--plot)', points:siteRows(learned), summary:learned},
    {name:'Map blend', color:'var(--accent)', points:siteRows(blend), summary:blend},
  ].filter(s => s.points.some(p => Number.isFinite(p.delta)));
  const sites = [...new Set(series.flatMap(s => s.points.map(p => p.site)))].sort((a,b) => a-b);
  if (!sites.length) return '';
  const allValues = series.flatMap(s => [
    ...s.points.map(p => p.delta), ...(s.summary.site_equal_weight_diff_ci95 || []),
  ]).filter(Number.isFinite);
  const max = Math.max(.01, ...allValues.map(Math.abs));
  const x = delta => 318 + 224 * delta / max;
  const signed = v => (v > 0 ? '+' : '') + (100*v).toFixed(1) + ' pp';
  const axis = 50 + sites.length * 22;
  const ticks = [-max, -max/2, 0, max/2, max].map(v =>
    `<path d="M${x(v)} 24V${axis}" stroke="var(--line)" stroke-width="${v === 0 ? 2 : 1}"/><text x="${x(v)}" y="${axis+19}" text-anchor="middle">${signed(v)}</text>`).join('');
  const marks = sites.map((site, i) => {
    const y = 33 + i * 22;
    const points = series.map(({name,color,points}, j) => {
      const row = points.find(p => p.site === site);
      if (!Number.isFinite(row?.delta)) return '';
      return `<circle tabindex="0" cx="${x(row.delta)}" cy="${y + (series.length === 2 ? (j ? 4 : -4) : 0)}" r="4" fill="${color}"><title>Site ${esc(site)} · ${name} · ${signed(row.delta)}${Number.isInteger(row.missions) ? ` · ${row.missions} missions` : ''}</title></circle>`;
    }).join('');
    return `<text x="74" y="${y+4}" text-anchor="end">Site ${esc(site)}</text>${points}`;
  }).join('');
  const graph = `<svg viewBox="0 0 640 ${axis+32}" role="img" aria-label="Paired differences against the map table by simulated site">${ticks}${marks}</svg>`;
  const legend = series.map(({name, summary}) => {
    const bounds = summary.site_equal_weight_diff_ci95?.filter(Number.isFinite);
    const mean = summary.site_equal_weight_diff_mean ?? (summary.site_mean_differences?.reduce((a,b) => a+b, 0) / summary.site_mean_differences?.length);
    const result = Number.isFinite(mean) ? ` · ${signed(mean)} site mean` : '';
    const ci = bounds?.length === 2 ? ` · 95% interval ${bounds.map(signed).join(' to ')}` : '';
    return `<li><b>${name}</b><span>${result}${ci}</span></li>`;
  }).join('');
  const weight = n.map_blend?.learned_weight;
  const note = 'Each dot compares planners on the same simulated missions. Values below zero favor the candidate. ' +
    (Number.isFinite(weight) ? `The map blend uses ${pc(weight)} learned cost, selected on validation sites.` : '');
  return chartCard('Route advantage by site', note.trim(), graph, `<ul class="an-stack-readout">${legend}</ul>`);
}

function benchmarkChart(type, s) {
  if (type === 'hardware') return hardwareChart(s);
  if (type === 'patrol') return fleetChart(s);
  if (type === 'hearing') return hearingChart(s.audio);
  if (type === 'navigation') {
    const rows = Object.entries(s.navigation.planners || {}).map(([name,x]) => ({name:label(name), value:x.regret_mean, ci:x.regret_ci95, highlight:name === 'learned'}));
    return barChart('Route cost above the simulated optimum', 'Smaller is better. Whiskers show 95% intervals across the benchmark missions.', rows) + navigationSiteChart(s.navigation);
  }
  const names = { assumed:'Default simulator', fielded:'Calibrated rover', hd720:'Calibrated + HD720', hd1080_small:'HD1080 + small-object model', software:'Software changes', best:'Combined upgrades' };
  const rows = (s.field_check.rows || []).filter(r => Object.hasOwn(names,r.key)).map(r => ({name:names[r.key], value:r.found, highlight:r.key === 'fielded'}));
  return barChart('What changes after rover calibration', 'Simulated share of events detected, for the defaults, the calibrated rover and selected upgrades.', rows, { percentages:true });
}

function hearingChart(audio) {
  const points = hearingPoints(audio).filter(([, p]) => Number.isFinite(p.recall) && Number.isFinite(p.test_false_alarms_per_h));
  const base = audio.false_alarms?.per_hour, recall = audio.pooled?.recall;
  const hasDefault = Number.isFinite(base) && Number.isFinite(recall);
  if (!points.length && !hasDefault) return '';
  const values = points.map(([, p]) => p.test_false_alarms_per_h).concat(hasDefault ? [base] : []);
  const limit = Math.max(5, Math.ceil(Math.max(...values) / 5) * 5);
  const left = 54, right = 610, top = 27, bottom = 236;
  const x = v => left + v / limit * (right - left), y = v => bottom - v * (bottom - top);
  const grid = [0,.25,.5,.75,1].map(f => `<path d="M${left} ${y(f)}H${right} M${x(f*limit)} ${top}V${bottom}" stroke="var(--line)" fill="none"/><text x="${left-7}" y="${y(f)+4}" text-anchor="end">${pc(f)}</text><text x="${x(f*limit)}" y="${bottom+19}" text-anchor="middle">${number(f*limit,1)}</text>`).join('');
  const marks = points.map(([budget,p]) => {
    const px = x(p.test_false_alarms_per_h), py = y(p.recall), ci = p.recall_ci95;
    const whisker = ci?.length === 2 ? `<path d="M${px} ${y(ci[0])}V${y(ci[1])}" stroke="var(--accent)"/>` : '';
    return whisker + `<circle tabindex="0" cx="${px}" cy="${py}" r="5" fill="var(--accent)"><title>Validation budget ${esc(budget)} per hour · test ${number(p.test_false_alarms_per_h,2)} per hour · ${pc(p.recall,1)} recall</title></circle>`;
  }).join('');
  const defaultMark = hasDefault ? `<circle tabindex="0" cx="${x(base)}" cy="${y(recall)}" r="6" fill="var(--plot)"><title>Default threshold · ${number(base,2)} false alarms/hour · ${pc(recall,1)} recall</title></circle>` : '';
  const plot = `<svg viewBox="0 0 640 282" role="img" aria-label="Simulated hearing recall against observed held-out test false alarms per hour">${grid}${marks}${defaultMark}<text x="${left}" y="15">Recall</text><text x="${right}" y="278" text-anchor="end">Observed test false alarms per hour</text></svg>`;
  const legend = '<div class="an-legend"><span>● Default threshold</span><span class="an-legend-accent">● Tuned on validation</span></div>';
  return chartCard('Hearing recall versus false alarms', 'Each threshold was assessed on simulated test audio. The horizontal axis uses observed test rates, even when they exceeded the validation budget.', plot, legend);
}

function hearingPoints(audio) {
  return Object.entries(audio.operating_points?.all_classes || {}).sort(([a],[b]) => Number(a) - Number(b));
}

function hearingTables({ audio }) {
  return evidenceTable('Threshold operating points', ['Validation budget / h', 'Threshold', 'Test recall', '95% recall interval', 'Observed test false alarms / h'],
    hearingPoints(audio).map(([v,p]) => [v,number(p.threshold,3),pc(p.recall,1),interval(p.recall_ci95),number(p.test_false_alarms_per_h,2)])) +
    evidenceTable('Detection and localization by sound', ['Class', 'Test events', 'Recall', 'Precision', 'Median direction error'],
      Object.entries(audio.per_class || {}).map(([key,v]) => [label(key),v.n,pc(v.recall,1),pc(v.precision,1),audio.doa?.by_class?.[key]?.median_deg == null ? '—' : number(audio.doa.by_class[key].median_deg) + '°']));
}

function evidenceTable(title, columns, rows) {
  if (!rows.length) return '';
  return `<table class="patrol-table an-evidence"><caption>${esc(title)}</caption><thead><tr>${columns.map(c => `<th scope="col">${esc(c)}</th>`).join('')}</tr></thead><tbody>${rows.map(([name, ...values]) =>
    `<tr><th scope="row">${esc(name)}</th>${values.map(v => `<td>${esc(v)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
}

function hardwareTables({ specs }) {
  const stacks = (specs.stacks || []).map(x => [x.title, pc(x.base?.detect_rate, 1), number(x.base?.wh_per_detection), pc(x.hard?.detect_rate, 1), number(x.hard?.wh_per_detection)]);
  const options = (specs.rows || []).map(x => [x.label, specs.spec_titles?.[x.spec] || x.spec, pc(x.detect_rate, 1), interval(x.detect_ci95), pc(x.coverage, 1), number(x.wh_per_detection), number(x.hours_per_charge), number(x.stuck_per_6h)]);
  return evidenceTable('Combined stacks', ['Stack', 'Reference detection', 'Reference Wh / detection', 'Larger rough-site detection', 'Larger rough-site Wh / detection'], stacks) +
    evidenceTable('Individual changes on the reference sites', ['Option', 'Dimension', 'Detection', '95% interval', 'Coverage', 'Wh / detection', 'Hours / charge', 'Stuck / 6 h'], options);
}

function navigationTables({ navigation: n }) {
  return evidenceTable(`Route planners · ${n.missions_scored ?? '—'} simulated missions`, ['Planner', 'Cost above optimum', '95% interval', 'Total minutes', 'Total Wh', 'Expected stuck / km'],
    Object.entries(n.planners || {}).map(([name, x]) => [name, pc(x.regret_mean, 1), interval(x.regret_ci95), number(x.minutes), number(x.wh), number(x.stucks_per_km, 2)])) +
    evidenceTable('Site memory from repeated simulated drives', ['Missions driven', 'Cost above optimum', '95% interval', 'Evaluation missions'],
      (n.memory || []).map(x => [x.missions, pc(x.regret, 1), interval(x.regret_ci95), x.n]));
}

function patrolTables(s) {
  const p = s.scenarios || {}, scaling = s.scaling || {};
  const bySize = new Map((scaling.ground_station || []).map(x => [x.rovers, x]));
  return evidenceTable('Held-out strategies', ['Policy', 'Detection', '95% interval', 'Stale coverage', 'Stuck / 6 h', 'False alerts / h'],
    Object.entries(s.patrol || {}).filter(([, x]) => Number.isFinite(x?.detect_rate)).map(([key, x]) =>
      [key === 'ground_station_baseline' ? 'Ground-station rule' : label(key), pc(x.detect_rate, 1), interval(x.detect_ci95), pc(x.stale_share, 1), number(x.stuck_per_6h), number(x.false_alerts_per_h, 2)])) +
    evidenceTable('Scenario outcomes', ['Scenario', 'Metric', 'Learned', 'Rule'],
      Object.entries(p.learned || {}).map(([key, x]) => {
        const rule = p.ground_station?.[key], battery = key === 'low_battery';
        const value = y => battery && y?.value > 1 ? number(y.value, 0) + ' s' : pc(y?.value, 1);
        const metric = battery ? (x.value > 1 || rule?.value > 1 ? 'Maximum unwatched gap' : 'Battery and coverage pass share') : p.families?.[key]?.metric;
        return [p.families?.[key]?.title || label(key), metric || 'Scenario score', value(x), value(rule)];
      })) +
    evidenceTable('Fleet scaling on held-out simulated sites', ['Rovers', 'Learned detection', 'Rule detection', 'Learned coverage', 'Rule coverage', 'Learned Wh/km²/h', 'Rule Wh/km²/h'],
      (scaling.learned || []).map(x => {
        const rule = bySize.get(x.rovers);
        return [x.rovers, pc(x.detect_rate, 1), pc(rule?.detect_rate, 1), pc(x.coverage, 1), pc(rule?.coverage, 1), number(x.wh_per_km2_h), number(rule?.wh_per_km2_h)];
      }));
}

function fieldTable({ field_check: f }) {
  return evidenceTable('Simulation variants under rover calibration', ['Variant', 'Events found', 'Median time to detect (s)', 'km / shift', 'Fence unwatched', 'Refusals / shift'],
    (f.rows || []).map(x => [x.label, pc(x.found, 1), number(x.ttd_median_s, 0), number(x.km_per_shift), pc(x.fence_unwatched, 1), number(x.refusals_per_shift, 2)]));
}

function renderBenchmarks() {
  if (!registry) return;
  const type = benchmark.value, selected = benchmarkRun.value;
  const matches = { hardware: s => s.specs, navigation: s => s.navigation, patrol: s => s.scenarios || s.scaling || s.patrol?.learned, field: s => s.field_check, hearing: s => s.audio };
  const rows = registry.filter(r => r.status === 'done' && matches[type](r.summary || {}));
  benchmarkRun.innerHTML = rows.map(r => `<option value="${esc(r.id)}">${esc(day(r.started))} · ${esc(r.name || r.id)} · ${esc(short(r.id))}</option>`).join('');
  benchmarkRun.disabled = !rows.length;
  const r = rows.find(row => row.id === selected) || rows[0], s = r?.summary || {};
  if (r) benchmarkRun.value = r.id;
  const scope = s.specs ? `Reference: ${s.specs.sites}. Larger rough sites: ${s.specs.hard_sites}.` :
    s.navigation ? `Terrain levels: ${(s.navigation.sites?.terrain_levels || []).join(', ') || 'unreported'}.` :
    s.field_check ? `Sites: ${s.field_check.sites}. Rover calibration and simulated upgrade assumptions.` :
    s.audio ? 'Four-microphone simulation.' :
    s.scaling?.note || '';
  q('#an-benchmark-status').innerHTML = r ? `${rows.length} completed public ${rows.length === 1 ? 'run' : 'runs'} · ${esc(s.label || 'SIM')} · ${esc(scope)} <a href="${esc(runUrl(r.id))}">Open source run</a>` : 'No completed public runs in this category.';
  q('#an-benchmark-chart').innerHTML = r ? benchmarkChart(type, s) : '';
  q('#an-benchmark-tables').hidden = !r;
  q('#an-benchmark-results').innerHTML = r ? { hardware: hardwareTables, navigation: navigationTables, patrol: patrolTables, field: fieldTable, hearing: hearingTables }[type](s) : '';
}

const pipelineSelect = q('#an-pipeline');
const pipelineStages = [
  ['native_motion','Native motion replay'], ['render','Dataset'], ['train','Vision training','detector_run'], ['eval','Vision evaluation','detector_run'],
  ['export','Export'], ['deploy','Shadow package'], ['audio','Hearing','audio_run'], ['nav','Navigation','nav_run'],
  ['patrol','Patrol','patrol_run'], ['field_fa','Field replay'], ['posted','Scorecard'],
];
const stageLabel = { done:'Done', running:'Running', failed:'Failed', skipped:'Skipped', cancelled:'Cancelled', unknown:'Unreported' };

function stageState(run, key) {
  const state = run.summary?.stages?.[key]?.status;
  return Object.hasOwn(stageLabel, state) ? state : 'unknown';
}

function executionState(run) {
  return ['done', 'cancelled', 'failed'].includes(run.status)
    ? run.status : run.live_status || run.status || 'unknown';
}

function renderPipelineEvidence() {
  const pipelines = registry.filter(r => r.kind === 'pipeline' || r.summary?.kind === 'pipeline');
  const chosen = pipelineSelect.value;
  const current = pipelines.find(r => r.id === chosen) || pipelines[0];
  const states = ['done', 'running', 'stalled', 'failed', 'cancelled'];
  const stateNames = { done:'finished', running:'reported running', stalled:'stalled', failed:'failed', cancelled:'cancelled' };
  const countLine = runs => states.map(state => [runs.filter(r => executionState(r) === state).length, stateNames[state]])
    .filter(([count]) => count).map(([count, name]) => `${count} ${name}`).join(' · ');
  q('#an-registry-status').textContent = `${registry.length} visible records: ${countLine(registry) || 'none'}.
    ${pipelines.length} pipelines: ${countLine(pipelines) || 'none'}.`;
  pipelineSelect.innerHTML = pipelines.map(r => `<option value="${esc(r.id)}">${esc(day(r.started))} · ${esc(r.name || r.id)} · ${esc(short(r.id))}</option>`).join('');
  pipelineSelect.disabled = !current;
  q('#an-pipeline-history').hidden = !current;
  if (!current) {
    q('#an-pipeline-map').textContent = 'No visible pipeline records.';
    q('#an-pipeline-matrix').textContent = '';
    return;
  }
  pipelineSelect.value = current.id;
  const visible = new Set(registry.map(r => r.id));
  const items = pipelineStages.map(([key,name,link]) => {
    const state = stageState(current,key);
    const target = current.summary?.links?.[link];
    const content = `<span>${esc(name)}</span><strong>${stageLabel[state]}</strong>`;
    return `<li data-state="${state}">${visible.has(target) ? `<a href="${esc(runUrl(target))}">${content}</a>` : content}</li>`;
  }).join('');
  const failed = pipelineStages.filter(([key]) => stageState(current,key) === 'failed').map(([,name]) => name);
  const skipped = pipelineStages.filter(([key]) => stageState(current,key) === 'skipped').map(([,name]) => name);
  const complete = pipelineStages.filter(([key]) => stageState(current,key) === 'done').length;
  const state = executionState(current);
  const outcome = [
    [stateNames[state] || 'unreported', 'Execution', state],
    [String(complete), 'Completed stages', 'done'],
    ...(failed.length ? [[failed.join(', '), 'Failed stages', 'failed']] : []),
    ...(skipped.length ? [[skipped.join(', '), 'Skipped stages', 'skipped']] : []),
  ].map(([value, name, tone]) => `<li data-state="${esc(tone)}">${esc(name)} <strong>${esc(value)}</strong></li>`).join('');
  q('#an-pipeline-map').innerHTML = `<ul class="an-outcome" aria-label="Pipeline outcome">${outcome}</ul><ol class="an-pipeline-flow" aria-label="Published stages for selected pipeline">${items}</ol><p class="note"><a href="${esc(runUrl(current.id))}">Open selected pipeline</a>${state === 'running' && current.live_stage ? ' · ' + esc(label(current.live_stage)) : ''}</p>`;
  const columns = pipelineStages.map(([,name]) => `<th scope="col">${esc(name)}</th>`).join('');
  const rows = pipelines.map(r => `<tr><th scope="row"><a href="${esc(runUrl(r.id))}">${esc(r.name || r.id)}</a><small>${esc(day(r.started))} · ${esc(short(r.id))}</small></th>${pipelineStages.map(([key]) => {
    const state = stageState(r,key);
    return `<td><span class="an-stage" data-state="${state}">${stageLabel[state]}</span></td>`;
  }).join('')}</tr>`).join('');
  q('#an-pipeline-matrix').innerHTML = `<table class="patrol-table an-evidence"><thead><tr><th scope="col">Pipeline</th>${columns}</tr></thead><tbody>${rows}</tbody></table>`;
}

let registryRequest=0;
async function loadBenchmarks() {
  const request=++registryRequest;
  try {
    const response = await fetch('/api/runs?limit=100', { cache: 'no-store' });
    if (!response.ok) throw new Error('API ' + response.status);
    const body=await response.json();
    if (request!==registryRequest) return;
    if (body.demo || !Array.isArray(body.runs)) throw Error('Recorded registry unavailable');
    registry = body.runs;
    document.dispatchEvent(new CustomEvent('fsp:registry', { detail: registry }));
    renderBenchmarks();
    renderPipelineEvidence();
    const jobs = registry.filter(r => r.kind === 'pipeline' || r.summary?.kind === 'pipeline').slice(0, 3);
    q('#an-job-list').innerHTML = jobs.map(r => {
      const state = executionState(r);
      const stage = state === 'running' && r.live_stage ? ' · ' + label(r.live_stage) : '';
      return `<a href="${esc(runUrl(r.id))}">${esc(r.name || r.id)}</a> · ${esc(state + stage)}`;
    }).join('<br>') || 'No public pipeline runs.';
  } catch (error) {
    if (request!==registryRequest) return;
    registry=[]; renderBenchmarks(); renderPipelineEvidence();
    document.dispatchEvent(new CustomEvent('fsp:registry',{detail:null}));
    q('#an-benchmark-status').textContent = 'The run registry is unavailable. Use the source run links below.';
    q('#an-job-list').textContent = 'Pipeline status unavailable.';
    q('#an-registry-status').textContent = 'Run inventory unavailable.';
    console.error(error);
  } finally {
    const live = Array.isArray(registry) && registry.some(r => (r.kind === 'pipeline' || r.summary?.kind === 'pipeline') && ((r.live_status || r.status) === 'running'));
    if (live && !followRuns) followRuns = setInterval(() => { load(); loadBenchmarks(); }, 60000);
    if (!live && followRuns) { clearInterval(followRuns); followRuns = null; }
  }
}

function groups(dets) {   // test-set fingerprint → letter, in order of first use
  const m = new Map();
  for (const d of dets) if (d.test_set && !m.has(d.test_set)) m.set(d.test_set, String.fromCharCode(65 + m.size));
  return m;
}

function trajectory(dets) {
  const g = groups(dets), W = 640, H = 280, L = 52, R = 20, T = 20, B = 44;
  const vals = dets.map(d => d.test_map50), lo = Math.max(0, Math.floor((Math.min(...vals) - .05) * 10) / 10), hi = 1;
  const x = i => L + i * (W - L - R) / Math.max(1, dets.length - 1), y = v => T + (hi - v) * (H - T - B) / (hi - lo);
  let svg = '';
  for (let v = lo; v <= hi + 1e-9; v += .1) svg += `<path d="M${L} ${y(v)}H${W - R}" stroke="var(--line)"/><text x="${L - 8}" y="${y(v) + 4}" text-anchor="end">${Math.round(v * 100)}</text>`;
  for (const [sha, letter] of g) {
    const pts = dets.map((d, i) => [d, i]).filter(([d]) => d.test_set === sha);
    if (pts.length > 1) svg += `<polyline points="${pts.map(([d, i]) => x(i) + ',' + y(d.test_map50)).join(' ')}" fill="none" stroke="var(--plot)" stroke-width="2"/>`;
    const [d0, i0] = pts[0];
    svg += `<text x="${x(i0)}" y="${H - B + 34}" text-anchor="middle" class="set">${letter}</text>`;
    if (pts.length > 1) svg += `<path d="M${x(i0)} ${H - B + 22}H${x(pts.at(-1)[1])}" stroke="var(--muted)"/>`;
  }
  dets.forEach((d, i) => {
    const last = i === dets.length - 1;
    svg += `<circle tabindex="0" cx="${x(i)}" cy="${y(d.test_map50)}" r="${last ? 6 : 4}" fill="${last ? 'var(--accent)' : 'var(--plot)'}" stroke="var(--paper)" stroke-width="2"><title>${esc(d.name || d.id)} · ${day(d.started)} · test mAP50 ${pc(d.test_map50, 1)} · test set ${esc(d.test_set || 'unknown')}${d.scorer ? ' · scorer ' + esc(d.scorer) : ''}</title></circle>`;
    svg += `<text x="${x(i)}" y="${H - B + 14}" text-anchor="middle" class="tick">${day(d.started)}</text>`;
  });
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Held-out test mAP50 for each detector run, joined only within the same test set">${svg}</svg>`;
}

function compute(dets) {
  const pts = dets.filter(d => d.gpu_hours > 0), W = 640, H = 280, L = 52, R = 20, T = 20, B = 40;
  if (!pts.length) return '<p class="note">No GPU-hour records.</p>';
  const xm = Math.ceil(Math.max(...pts.map(d => d.gpu_hours)) * 2) / 2, vals = pts.map(d => d.test_map50);
  const lo = Math.max(0, Math.floor((Math.min(...vals) - .05) * 10) / 10);
  const x = v => L + v * (W - L - R) / xm, y = v => T + (1 - v) * (H - T - B) / (1 - lo);
  let svg = '';
  for (let v = lo; v <= 1 + 1e-9; v += .1) svg += `<path d="M${L} ${y(v)}H${W - R}" stroke="var(--line)"/><text x="${L - 8}" y="${y(v) + 4}" text-anchor="end">${Math.round(v * 100)}%</text>`;
  for (let h = 0; h <= xm + 1e-9; h += .5) svg += `<text x="${x(h)}" y="${H - B + 18}" text-anchor="middle" class="tick">${h}h</text>`;
  svg += `<text x="${W - R}" y="${H - 4}" text-anchor="end" class="tick">DGX GPU hours per run · ◆ 768 px · ● 640 px</text>`;
  // Pareto efficiency frontier: runs not beaten on both lower GPU hours and higher mAP50
  const byCost = pts.slice().sort((a, b) => a.gpu_hours - b.gpu_hours || b.test_map50 - a.test_map50);
  const pareto = [];
  for (const d of byCost) if (!pareto.length || d.test_map50 > pareto.at(-1).test_map50) pareto.push(d);
  if (pareto.length >= 2) {
    svg += `<polyline points="${pareto.map(d => x(d.gpu_hours).toFixed(1) + ',' + y(d.test_map50).toFixed(1)).join(' ')}" fill="none" stroke="var(--plot)" stroke-width="1.6" stroke-dasharray="5 4" opacity=".75"/>`;
  }
  const latest = dets.at(-1)?.id;
  for (const d of pts) {
    const cx = x(d.gpu_hours), cy = y(d.test_map50), isLast = d.id === latest, fill = isLast ? 'var(--accent)' : 'var(--plot)';
    const tip = `${esc(d.name || d.id)} · ${d.gpu_hours} GPU h · test mAP50 ${pc(d.test_map50, 1)} · ${d.resolution || '?'} px`;
    if (Number(d.resolution) >= 700) {
      const r = isLast ? 7 : 5.5;
      svg += `<polygon tabindex="0" points="${cx},${cy - r} ${cx + r},${cy} ${cx},${cy + r} ${cx - r},${cy}" fill="${fill}" stroke="var(--paper)" stroke-width="1.8"><title>${tip}</title></polygon>`;
    } else {
      svg += `<circle tabindex="0" cx="${cx}" cy="${cy}" r="${isLast ? 6 : 4.5}" fill="${fill}" stroke="var(--paper)" stroke-width="1.8"><title>${tip}</title></circle>`;
    }
  }
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Held-out test mAP50 against GPU hours per run with Pareto efficiency frontier">${svg}</svg>`;
}

function heatmap(cells, mode) {
  const cols = mode === 'conditions' ? COND : RANGE, rows = cells?.[mode] || [];
  if (!rows.length) return '<p class="note">No breakdown recorded for this run.</p>';
  const by = new Map(rows.map(([s, n, k, fa]) => [s, { n, k, fa }]));
  const classes = [...new Set(rows.map(r => r[0].split('@')[0]))].sort();
  const head = '<tr><th scope="col"></th>' + cols.map(c => `<th scope="col">${esc(c.replace('·', ' '))}</th>`).join('') + '</tr>';
  const body = classes.map(cl => `<tr><th scope="row">${esc(label(cl))}</th>` + cols.map(c => {
    const v = by.get(cl + '@' + c);
    if (!v || !v.n) return '<td class="none" aria-label="No samples">·</td>';
    const r = v.k / v.n, [a, b] = wilson(v.k, v.n), thin = v.n < 5;
    const miss = 1 - r, tone = thin ? 0 : Math.min(1, miss * 3);
    return `<td class="${thin ? 'thin' : ''}" style="--m:${tone.toFixed(2)}" tabindex="0" title="${esc(label(cl))} · ${esc(c)}: ${v.k}/${v.n} found (${pc(r)}; 95% CI ${pc(a)}–${pc(b)})${v.fa != null ? ' · ' + v.fa + ' false alarms per image in this condition' : ''}${thin ? ' · fewer than 5 samples' : ''}"><b>${Math.round(r * 100)}</b><small>${v.k}/${v.n}</small></td>`;
  }).join('') + '</tr>').join('');
  return `<div class="heat-wrap"><table class="heat"><thead>${head}</thead><tbody>${body}</tbody></table></div>`;
}

function patrol(p) {
  if (!p) return '<p class="note">No patrol benchmark recorded.</p>';
  const rows = p.policies.map(x => ({ ...x, r: x.passes / x.trials, ci: wilson(x.passes, x.trials) })).sort((a, b) => b.r - a.r);
  const W = 640, L = 150, R = 60, rowH = 46, H = rows.length * rowH + 30, x = v => L + v * (W - L - R);
  let svg = [0, .25, .5, .75, 1].map(v => `<path d="M${x(v)} 6V${H - 24}" stroke="var(--line)"/><text x="${x(v)}" y="${H - 8}" text-anchor="middle" class="tick">${v * 100}%</text>`).join('');
  rows.forEach((d, i) => {
    const yy = 14 + i * rowH, learned = d.model_id.startsWith('hj/');
    svg += `<text x="${L - 12}" y="${yy + 16}" text-anchor="end">${esc(policyName(d.model_id))}</text>`;
    svg += `<rect x="${L}" y="${yy + 4}" width="${x(d.r) - L}" height="18" rx="4" fill="${learned ? 'var(--accent)' : 'var(--plot)'}"><title>${esc(policyName(d.model_id))}: ${d.passes}/${d.trials} intruders detected (${pc(d.r, 1)}; 95% CI ${pc(d.ci[0])}–${pc(d.ci[1])})</title></rect>`;
    svg += `<path d="M${x(d.ci[0])} ${yy + 13}H${x(d.ci[1])}M${x(d.ci[0])} ${yy + 7}V${yy + 19}M${x(d.ci[1])} ${yy + 7}V${yy + 19}" stroke="var(--ink)" stroke-width="1.5"/>`;
    svg += `<text x="${x(d.ci[1]) + 8}" y="${yy + 17}">${pc(d.r)}</text>`;
  });
  const table = '<table class="patrol-table"><thead><tr><th scope="col">Policy</th><th scope="col">Detected</th><th scope="col">Fence left stale</th><th scope="col">Key areas watched</th><th scope="col">Stuck / 6 h</th><th scope="col">Stranded / 6 h</th></tr></thead><tbody>' +
    rows.map(d => `<tr><th scope="row">${esc(policyName(d.model_id))}</th><td>${d.passes}/${d.trials}</td><td>${pc(d.stale_share)}</td><td>${pc(d.key_watched_share)}</td><td>${d.stuck_per_6h ?? '—'}</td><td>${d.stranded_per_6h ?? '—'}</td></tr>`).join('') + '</tbody></table>';
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Share of simulated intruders detected by each patrol policy, with 95% intervals">${svg}</svg>${table}`;
}

function sameEvalContract(a, b) {
  // Two runs are comparable only on the same frozen test set under the same
  // scorer, resolution and architecture. A field absent from either record
  // cannot prove a mismatch, so it is not held against the comparison.
  // The payload carries no per-class identity, so no class-map check is possible.
  if (!a || !b || a.test_set !== b.test_set) return false;
  const same = (x, y) => x == null || y == null || String(x) === String(y);
  const sameArch = (x, y) => x == null || y == null || JSON.stringify(x) === JSON.stringify(y);
  return same(a.scorer, b.scorer) && same(a.resolution, b.resolution) && sameArch(a.architecture, b.architecture);
}

function findings(d) {
  const out = [], dets = d.detectors, last = dets.at(-1);
  if (last) {
    const prev = [...dets].reverse().find(x => x.id !== last.id && sameEvalContract(x, last));
    const base = last.baseline_run ? dets.find(x => x.id === last.baseline_run) : null;
    const baseOk = base && base.id !== last.id && sameEvalContract(base, last) && Number.isFinite(base.test_map50) && Number.isFinite(last.test_map50);
    if (baseOk) {
      const gap = (last.test_map50 - base.test_map50) * 100;
      out.push(`Declared baseline for test set ${groups(dets).get(last.test_set)}: <b>${pc(base.test_map50, 1)}</b> mAP50 (${esc(short(base.id))}). Latest detector scores <b>${pc(last.test_map50, 1)}</b> — ${Math.abs(gap).toFixed(1)} points ${gap >= 0 ? 'above' : 'below'} the baseline it must beat.`);
    }
    if (prev && (!baseOk || prev.id !== base.id)) {
      const delta = (last.test_map50 - prev.test_map50) * 100;
      out.push(`Latest detector scores <b>${pc(last.test_map50, 1)}</b> mAP50 on held-out test set ${groups(dets).get(last.test_set)}, ${delta >= 0 ? '+' : ''}${delta.toFixed(1)} points over the previous run on the same set (${pc(prev.test_map50, 1)}). No paired interval is published for this difference yet.`);
    } else if (!baseOk) out.push(`Latest detector scores <b>${pc(last.test_map50, 1)}</b> mAP50, but no earlier run shared its evaluation contract (same test set, scorer, resolution and architecture), so there is nothing to compare it with.`);
    const sets = groups(dets).size;
    if (sets > 1) out.push(`${dets.length} scored runs span <b>${sets} different test sets</b>. Scores from different sets are not comparable, so the chart joins runs only within a set.`);
  }
  const cells = d.cells?.[last?.id];
  if (cells) {
    const all = [...(cells.conditions || [])].filter(([, n]) => n >= 5).map(([s, n, k]) => ({ s, n, k, ub: wilson(k, n)[1] })).sort((a, b) => a.ub - b.ub).slice(0, 2);
    all.forEach((c, idx) => { const [cl, cond] = c.s.split('@'); const [a, b] = wilson(c.k, c.n); const prefix = idx === 0 ? 'Weakest condition' : 'Second weakest'; out.push(`${prefix}: <b>${esc(label(cl))} in ${esc(cond)}</b>, ${c.k} of ${c.n} found (${pc(c.k / c.n)}, 95% CI ${pc(a)}–${pc(b)}).`); });
    const thin = [...(cells.conditions || [])].filter(([, n]) => n < 5).length, tot = (cells.conditions || []).length;
    if (thin) out.push(`${thin} of ${tot} class-and-condition cells have fewer than 5 test images. Those cells are shown but not judged; the test set needs more of them.`);
  }
  const p = d.patrol;
  if (p) {
    const L = p.policies.find(x => x.model_id.startsWith('hj/')), B = p.policies.find(x => x.model_id === 'fsp/patrol-ground-station');
    if (L && B) {
      const [la, lb] = wilson(L.passes, L.trials), [ba, bb] = wilson(B.passes, B.trials), sep = lb < ba || bb < la;
      const ttd = Number.isFinite(L.ttd_median_s) && Number.isFinite(B.ttd_median_s) ? `, median time to detect ${Math.round(L.ttd_median_s)} s versus ${Math.round(B.ttd_median_s)} s` : '';
      out.push(`SIM patrol: the learned policy detects ${pc(L.passes / L.trials)} of intruders against ${pc(B.passes / B.trials)} for the policy already in use${sep ? '' : ' (intervals overlap)'}${ttd}, and gets stuck ${L.stuck_per_6h} versus ${B.stuck_per_6h} times per 6 h. ${L.passes / L.trials < B.passes / B.trials ? 'It is faster and gets stuck less, and it detects fewer intruders. That is a trade-off, not a win.' : ''}`);
    }
  }
  return out.map(s => `<li>${s}</li>`).join('');
}

function runOptions() {
  const withCells = data.detectors.filter(d => data.cells[d.id]);
  if (!withCells.find(d => d.id === runId)) runId = withCells.at(-1)?.id;
  return withCells.reverse().map(d => `<option value="${esc(d.id)}"${d.id === runId ? ' selected' : ''}>${esc(day(d.started))} · ${esc(short(d.id))} · ${pc(d.test_map50, 1)}</option>`).join('');
}

function render() {
  if (!data) return;
  const dets = data.detectors;
  if (!dets.length) {
    for (const id of ['an-trajectory','an-sets','an-compute','an-run','an-heat']) q('#'+id).replaceChildren();
    q('#an-patrol').innerHTML=patrol(data.patrol);
    q('#an-patrol-note').textContent='';
    q('#an-findings').innerHTML = '<li>No scored detector runs available.</li>'; return;
  }
  q('#an-findings').innerHTML = findings(data);
  q('#an-trajectory').innerHTML = trajectory(dets);
  q('#an-sets').textContent = [...groups(dets)].map(([sha, l]) => l + ' = test set ' + sha).join(' · ');
  q('#an-compute').innerHTML = compute(dets);
  q('#an-run').innerHTML = runOptions();
  for (const b of root.querySelectorAll('[data-an-view]')) b.setAttribute('aria-pressed', String(b.dataset.anView === view));
  q('#an-heat').innerHTML = heatmap(data.cells[runId], view);
  q('#an-patrol').innerHTML = patrol(data.patrol);
  q('#an-patrol-note').textContent = data.patrol ? `SIM only · ${day(data.patrol.started)} · bar = share of intruders detected · line = 95% Wilson interval. Read detection, time to detect and stuck rate together.` : '';
}

let analysisRequest=0;
async function load() {
  const request=++analysisRequest;
  try {
    const r = await fetch('/api/analysis', { cache: 'no-store' });
    if (!r.ok) throw new Error('API ' + r.status);
    const result = await r.json();
    if (request!==analysisRequest) return;
    if (result.demo || !Array.isArray(result.detectors) || !result.cells) throw Error('Recorded analysis unavailable');
    data=result;
    render();
  } catch (e) {
    if (request!==analysisRequest) return;
    data={detectors:[],cells:{},patrol:null}; render();
    q('#an-findings').innerHTML = '<li>Analysis unavailable: the evidence API did not answer.</li>';
    console.error(e);
  }
}
root.addEventListener('click', e => {
  const b = e.target.closest('[data-an-view]');
  if (b) { view = b.dataset.anView; render(); }
});
root.addEventListener('change', e => { if (e.target.id === 'an-run') { runId = e.target.value; render(); } });
benchmark.addEventListener('change', renderBenchmarks);
benchmarkRun.addEventListener('change', renderBenchmarks);
pipelineSelect.addEventListener('change', renderPipelineEvidence);
let followRuns = null;
load();
loadBenchmarks();
})();
