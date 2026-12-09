// Fast first-paint physical intelligence overview, backed by the compact registry API.
function piEsc(x) { return v4Esc(x == null ? '' : String(x)); }
function piNum(x, digits = 1) { return Number.isFinite(Number(x)) ? Number(x).toFixed(digits) : '—'; }
function piPct(x) { return x == null ? '—' : (Number(x) * 100).toFixed(1) + '%'; }
function piAge(s) { if (s == null) return 'No samples'; if (s < 90) return 'just now'; if (s < 3600) return Math.round(s / 60) + ' min ago'; if (s < 86400) return (s / 3600).toFixed(1) + ' h ago'; return (s / 86400).toFixed(1) + ' d ago'; }
function piClock(t) { return t ? new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }) + ' UTC' : '—'; }
function piLine(samples, key, title, color, lo, hi) {
  const rows = (samples || []).map(x => ({ t: Date.parse(x.t), v: Number(x[key]) })).filter(x => Number.isFinite(x.t) && Number.isFinite(x.v));
  const W = 620, H = 178, m = { l: 42, r: 12, t: 12, b: 28 };
  if (rows.length < 2) return '<div class="pi-chart-empty">No telemetry samples for this window</div>';
  const minT = rows[0].t, maxT = Math.max(rows[rows.length - 1].t, minT + 1);
  let minV = lo == null ? Math.min(...rows.map(x => x.v)) : lo, maxV = hi == null ? Math.max(...rows.map(x => x.v)) : hi;
  if (maxV - minV < .001) { minV -= 1; maxV += 1; }
  const X = t => m.l + (W - m.l - m.r) * (t - minT) / (maxT - minT), Y = v => H - m.b - (H - m.t - m.b) * (v - minV) / (maxV - minV);
  const path = rows.map((p, i) => (i ? 'L' : 'M') + X(p.t).toFixed(1) + ',' + Y(p.v).toFixed(1)).join(' ');
  const area = path + ' L' + X(maxT).toFixed(1) + ',' + (H - m.b) + ' L' + X(minT).toFixed(1) + ',' + (H - m.b) + ' Z';
  let g = '';
  [0, .5, 1].forEach(f => { const v = minV + (maxV - minV) * f; g += '<line class="pi-gridline" x1="' + m.l + '" x2="' + (W - m.r) + '" y1="' + Y(v) + '" y2="' + Y(v) + '"/><text class="pi-axis" x="' + (m.l - 8) + '" y="' + (Y(v) + 4) + '" text-anchor="end">' + piEsc(Math.round(v)) + '</text>'; });
  const last = rows[rows.length - 1];
  g += '<path d="' + area + '" fill="' + color + '" opacity=".10"/><path d="' + path + '" fill="none" stroke="' + color + '" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/><circle cx="' + X(last.t) + '" cy="' + Y(last.v) + '" r="4" fill="' + color + '"/>';
  g += '<text class="pi-axis" x="' + m.l + '" y="' + (H - 8) + '">' + piClock(new Date(minT).toISOString()) + '</text><text class="pi-axis" x="' + (W - m.r) + '" y="' + (H - 8) + '" text-anchor="end">' + piClock(new Date(maxT).toISOString()) + '</text>';
  return '<svg class="pi-chart" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + piEsc(title) + '">' + g + '</svg>';
}
function piBars(values) {
  const rows = Object.entries(values || {}).filter(x => Number.isFinite(Number(x[1]))).sort((a,b) => Number(b[1])-Number(a[1]));
  if (!rows.length) return '<p class="pi-muted">No class-count evidence attached to this run.</p>';
  const max = Math.max(1, ...rows.map(x => Number(x[1])));
  return rows.map(([name,value]) => '<div class="pi-bar-row"><span>' + piEsc(name.replaceAll('_',' ')) + '</span><i><b style="width:' + (Number(value)/max*100).toFixed(1) + '%"></b></i><strong>' + piEsc(Number(value).toLocaleString('en-US')) + '</strong></div>').join('');
}
function piStageName(k) { return ({ render:'Worlds',train:'Perception',eval:'Exam',export:'Export',deploy:'Deploy',audio:'Audio',nav:'Navigation',patrol:'Patrol',field_fa:'Field QA',posted:'Publish' })[k] || k; }
function piStageState(s) { const x = s?.status || 'pending'; return ['done','running','failed','skipped'].includes(x) ? x : 'pending'; }
async function nxOverview() {
  const d = await api('/overview'); setMode(d);
  const run = d.current_pipeline || null, live = run?.live_metrics || {}, tel = d.telemetry || {}, samples = tel.samples || [], last = samples.at(-1) || {};
  const physical = run?.physical || {}, images = physical.images || {}, boxes = physical.boxes || {}, stages = run?.stages || {}, order = ['render','train','eval','export','deploy','audio','nav','patrol','field_fa','posted'];
  const stageHtml = order.filter(k => stages[k]).map(k => {
    const s = stages[k], state = piStageState(s);
    return '<div class="pi-stage ' + state + '"><i></i><span>' + piEsc(piStageName(k)) + '</span><b>' + state + '</b>' + (s.note ? '<small>' + piEsc(s.note) + '</small>' : '') + '</div>';
  }).join('');
  const exportStage = stages.export || {}, blocked = exportStage.status === 'failed' || stages.deploy?.status === 'skipped';
  const progress = run?.live_progress == null ? null : Math.max(0, Math.min(1, Number(run.live_progress)));
  const currentLabel = run?.label || 'UNCLASSIFIED', runStatus = run?.live_status || run?.status || 'unknown';
  const statusClass = runStatus === 'running' ? 'running' : runStatus === 'stalled' ? 'stalled' : runStatus === 'failed' ? 'failed' : 'finished';
  const field = d.field || {}, evidence = d.evidence || {}, counts = d.counts || {}, rc = d.run_counts || {};
  const fresh = tel.age_s != null && tel.age_s < 180;
  const metric = (label,value,note,cls) => '<article class="pi-metric ' + (cls || '') + '"><span>' + label + '</span><strong>' + value + '</strong><small>' + note + '</small></article>';
  const attention = [];
  if (blocked) attention.push('<div class="pi-alert danger"><b>Release gate blocked</b><span>' + piEsc(exportStage.note || 'Export did not pass; deployment is not eligible.') + '</span></div>');
  if (!fresh) attention.push('<div class="pi-alert warn"><b>DGX telemetry is stale</b><span>Last sample ' + piEsc(piAge(tel.age_s)) + (tel.latest_at ? ' · ' + piEsc(piClock(tel.latest_at)) : '') + '</span></div>');
  if (!(field.rover_streams > 0)) attention.push('<div class="pi-alert"><b>Rover loop not connected</b><span>No rover telemetry stream is registered in this feed. Simulated patrol metrics are not field evidence.</span></div>');
  const runLine = run ? piEsc(run.id) + ' · ' + piEsc(run.node || 'compute node') + ' · ' + piEsc(currentLabel) : 'Waiting for first pipeline run';
  const activeStage = run?.live_stage ? piStageName(run.live_stage) : 'No active stage';
  const iteration = run?.live_iter != null ? piNum(run.live_iter,0) + ' / ' + piNum(run.live_iters_total,0) : '—';
  const telemetryNodes = (tel.nodes || []).map(n => '<span class="pi-node"><i></i>' + piEsc(n.name || n.id) + '</span>').join('');
  const progressText = progress == null ? '—' : (progress * 100).toFixed(1) + '%';
  const pipelineTitle = run ? piEsc(run.name) : 'No pipeline run registered';
  const detect = live.detect_rate == null ? '—' : piPct(live.detect_rate), stale = live.stale_share == null ? '—' : piPct(live.stale_share);
  const falseAlarms = live.false_alerts_per_h == null ? '—' : piNum(live.false_alerts_per_h,2);
  const ttd = live.ttd_median_s == null ? '—' : (live.ttd_median_s / 60).toFixed(1) + ' min';
  return [
    '<div class="pi-overview">',
    '<section class="pi-mast"><div class="pi-mast-copy"><p class="pi-kicker"><span class="pi-filament"></span> FSP / PHYSICAL INTELLIGENCE</p><h1>From raw sensing<br><em>to reliable action.</em></h1><p class="pi-intro">One operational picture across perception, motion, energy, communications, evidence and model readiness. Every signal carries its provenance.</p><div class="pi-mast-links"><a href="#/evidence">Explore evidence ↗</a><a href="#/runs">Training ledger ↗</a><a href="#/field">Field pipeline ↗</a><a href="#/command">Command room ↗</a></div></div>',
    '<div class="pi-run-card"><div class="pi-card-top"><span>ACTIVE SYSTEM RUN</span><span class="pi-pill ' + statusClass + '">' + piEsc(String(runStatus).toUpperCase()) + '</span></div><h2>' + pipelineTitle + '</h2><p class="pi-run-meta mono">' + runLine + '</p><div class="pi-progress-head"><span>' + piEsc(activeStage) + ' · iteration ' + piEsc(iteration) + '</span><b>' + piEsc(progressText) + '</b></div><div class="pi-progress"><i style="width:' + (progress == null ? 0 : progress * 100) + '%"></i></div><div class="pi-run-foot"><span>Evidence class</span><b class="' + (currentLabel === 'SIM' ? 'sim' : '') + '">' + piEsc(currentLabel) + '</b><span>Heartbeat</span><b>' + (run?.heartbeat_age_s == null ? '—' : piEsc(piAge(run.heartbeat_age_s))) + '</b></div></div></section>',
    '<section class="pi-kpis">' + metric('DETECTION RATE',detect,'SIM patrol training signal','accent') + metric('UNSEEN PERIMETER',stale,'Share of perimeter still stale','') + metric('FALSE ALERTS',falseAlarms,'Per simulated hour','') + metric('TIME TO DETECT',ttd,'Median · simulated','') + '</section>',
    '<section class="pi-section"><div class="pi-section-head"><div><p class="pi-index">01 / EXECUTION GRAPH</p><h2>The model-to-robot release path</h2></div><p>One failed gate must stop a release. The patrol learner can continue in simulation without pretending a model has shipped.</p></div><div class="pi-stage-flow">' + (stageHtml || '<p class="pi-muted">No stage telemetry available for the latest pipeline.</p>') + '</div></section>',
    '<section class="pi-section"><div class="pi-section-head"><div><p class="pi-index">02 / PHYSICAL MODEL</p><h2>What the robot model actually knows</h2></div><p>Separate trained perception from behavioural assumptions. A sensor being represented in simulation does not mean it has been calibrated on a rover.</p></div>',
    '<div class="pi-physics"><article class="pi-panel"><div class="pi-panel-head"><div><p class="pi-index">SENSOR EVIDENCE</p><h2>Perception and behaviour</h2></div><span class="pi-pill">SIM / ASSUMED</span></div>',
    '<div class="pi-sensor-row"><div><b>RGB camera</b><span>Detector input · synthetic rendered frames</span></div><strong class="trained">TRAINED</strong></div>',
    '<div class="pi-sensor-row"><div><b>Microphone array</b><span>Direction-of-arrival behaviour in patrol simulation</span></div><strong>SIM ONLY</strong></div>',
    '<div class="pi-sensor-row"><div><b>Radar · LiDAR · IMU</b><span>Behavioural channels; no field-calibrated measurements in this feed</span></div><strong class="assumed">ASSUMED</strong></div>',
    '<div class="pi-sensor-row"><div><b>Battery · comms · mobility</b><span>Energy, link and motion parameters remain assumptions pending rover logs</span></div><strong class="assumed">ASSUMED</strong></div>',
    '<p class="pi-physical-note">' + piEsc(physical.note || 'The current run has no attached physical data card. Do not infer field readiness from simulated behaviour.') + '</p></article>',
    '<article class="pi-panel"><p class="pi-index">DATA CARD / SYNTHETIC PERCEPTION SET</p><h2>Training evidence</h2><div class="pi-split"><div><span>TRAIN</span><b>' + piEsc(images.train ?? '—') + '</b></div><div><span>VALIDATION</span><b>' + piEsc(images.valid ?? '—') + '</b></div><div><span>TEST</span><b>' + piEsc(images.test ?? '—') + '</b></div></div><p class="pi-bar-caption">Annotated instances by class · not unique images</p><div class="pi-bars">' + piBars(boxes) + '</div></article></div></section>',
    '<section class="pi-grid"><article class="pi-panel pi-panel-wide"><div class="pi-panel-head"><div><p class="pi-index">03 / COMPUTE TELEMETRY</p><h2>DGX operating envelope</h2></div><span class="pi-fresh ' + (fresh ? 'fresh' : 'stale') + '"><i></i>' + (fresh ? 'FRESH' : 'STALE') + ' · ' + piEsc(piAge(tel.age_s)) + '</span></div>',
    '<div class="pi-chart-grid"><div><div class="pi-chart-title"><b>GPU utilisation</b><strong>' + (last.gpu_util == null ? '—' : piNum(last.gpu_util,0) + '%') + '</strong></div>' + piLine(samples,'gpu_util','GPU utilisation over time','#ff6a2b',0,100) + '</div>',
    '<div><div class="pi-chart-title"><b>Board power</b><strong>' + (last.power_w == null ? '—' : piNum(last.power_w,1) + ' W') + '</strong></div>' + piLine(samples,'power_w','GPU board power over time','#9fd8b8') + '</div>',
    '<div><div class="pi-chart-title"><b>GPU temperature</b><strong>' + (last.temp_c == null ? '—' : piNum(last.temp_c,0) + '°C') + '</strong></div>' + piLine(samples,'temp_c','GPU temperature over time','#f2b04d') + '</div></div>',
    '<div class="pi-panel-foot"><span>' + piEsc(tel.sample_count ?? samples.length) + ' telemetry samples in window</span><span>' + piEsc(piClock(tel.latest_at)) + '</span>' + telemetryNodes + '</div></article>',
    '<article class="pi-panel pi-attention"><p class="pi-index">04 / SYSTEM ATTENTION</p><h2>What needs to be true next</h2>' + (attention.join('') || '<div class="pi-alert"><b>No active warnings</b><span>Continue validating the evidence chain before field promotion.</span></div>') + '</article></section>',
    '<section class="pi-section"><div class="pi-section-head"><div><p class="pi-index">05 / EVIDENCE & PROVENANCE</p><h2>How much evidence is actually here?</h2></div><p>Counts describe the registry, not unique physical-world observations. Synthetic and field evidence remain separate.</p></div>',
    '<div class="pi-ledger"><div><span>RUNS</span><b>' + piEsc(rc.total ?? '—') + '</b><small>' + piEsc(rc.active ?? 0) + ' currently active</small></div><div><span>METRIC POINTS</span><b>' + piEsc(evidence.metrics_rows ?? '—') + '</b><small>' + piEsc(evidence.metric_keys ?? '—') + ' metric channels</small></div><div><span>EVALUATION ROWS</span><b>' + piEsc(evidence.result_rows ?? '—') + '</b><small>' + piEsc(evidence.result_scenarios ?? '—') + ' scenario slices</small></div><div><span>MODEL CARDS</span><b>' + piEsc(counts.model ?? '—') + '</b><small>' + piEsc(counts.dataset ?? '—') + ' dataset cards</small></div></div>',
    '<div class="pi-provenance"><div><i class="sim-dot"></i><b>SIMULATION</b><span>Training and patrol outcomes reported by the active pipeline</span></div><div><i class="measured-dot"></i><b>MEASURED COMPUTE</b><span>DGX telemetry is measured on the compute node, not on the rover</span></div><div><i class="field-dot"></i><b>FIELD</b><span>' + piEsc(field.field_runs ?? 0) + ' visible field runs · ' + piEsc(field.rover_streams ?? 0) + ' rover streams</span></div></div></section>',
    '<footer class="pi-footer"><span>FSP / A physical intelligence system, not a model leaderboard.</span><span>Refreshes with the registry · API /api/overview</span></footer></div>'
  ].join('');
}
