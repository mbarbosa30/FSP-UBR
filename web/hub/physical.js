// Physical Intelligence Observatory: a data-first view of what the system can actually prove.
// Every metric is labelled by evidence source. Missing field evidence is shown as missing, never inferred.
const PX_COLORS = { signal: 'var(--sig)', mint: 'var(--mint)', amber: '#f2b04d', red: '#ff8a7a', muted: 'var(--mut)' };
const pxEsc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const pxNum = (v, d = 1) => v == null || !Number.isFinite(Number(v)) ? '—' : Number(v).toFixed(d);
const pxAge = t => { const s = Math.max(0, Math.round((Date.now() - Date.parse(t)) / 1000)); return s < 90 ? s + 's ago' : s < 3600 ? Math.round(s / 60) + 'm ago' : Math.round(s / 3600) + 'h ago'; };
const pxStatus = s => ({done:['done','ok'],running:['running','live'],failed:['failed','bad'],skipped:['skipped','muted'],blocked:['blocked','bad'],cancelled:['cancelled','bad'],queued:['queued','muted'],reported:['reported','ok']})[s] || [s || 'not reported','muted'];
function pxGateBanner(r) {
  const st=r?.summary?.stages||{}, exp=st.export||{}, deploy=st.deploy||{};
  if(exp.status!=='failed' && deploy.status!=='skipped' && deploy.status!=='failed') return '';
  return `<a class="px-run-alert" href="#/physical"><span>RELEASE BLOCKED</span><b>ONNX parity failed · edge deployment skipped</b><i>Open Physical AI ↗</i></a>`;
}
function pxSpark(samples, key, title, unit, color, digits = 0) {
  const pts = (samples || []).map(x => [Date.parse(x.t), x[key] == null ? NaN : Number(x[key])]).filter(x => Number.isFinite(x[0]) && Number.isFinite(x[1])).slice(-180);
  if (!pts.length) return `<article class="px-spark"><div class="px-spark-head"><span>${pxEsc(title)}</span><b>—</b></div><p class="px-muted">No samples published</p></article>`;
  const W=360,H=92,L=5,R=5,T=8,B=8,lo=Math.min(...pts.map(p=>p[1])),hi=Math.max(...pts.map(p=>p[1])),span=hi-lo||1;
  const X=i=>L+(W-L-R)*i/Math.max(1,pts.length-1),Y=v=>H-B-(H-T-B)*(v-lo)/span;
  const path=pts.map((p,i)=>(i?'L':'M')+X(i).toFixed(1)+' '+Y(p[1]).toFixed(1)).join('');
  const area=path+`L${X(pts.length-1)} ${H-B}L${X(0)} ${H-B}Z`;
  const last=pts.at(-1)[1];
  return `<article class="px-spark"><div class="px-spark-head"><span>${pxEsc(title)}</span><b>${pxNum(last,digits)}${pxEsc(unit)}</b></div><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${pxEsc(title)} over time"><path d="${area}" fill="${color}" opacity=".10"/><path d="${path}" fill="none" stroke="${color}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/><circle cx="${X(pts.length-1)}" cy="${Y(last)}" r="3.5" fill="${color}"/></svg><div class="px-spark-foot"><span>min ${pxNum(lo,digits)}${pxEsc(unit)}</span><span>max ${pxNum(hi,digits)}${pxEsc(unit)}</span><span>${pts.length} points</span></div></article>`;
}
function pxPanel(kicker,title,body,extra='') {
  return `<section class="px-panel"><header class="px-panel-head"><div><span class="px-kicker">${pxEsc(kicker)}</span><h2>${pxEsc(title)}</h2></div>${extra}</header>${body}</section>`;
}
function pxStepStatus(status, detail) {
  const [label, tone] = pxStatus(status);
  return `<span class="px-state ${tone}">${pxEsc(label)}</span><small>${pxEsc(detail || '')}</small>`;
}
async function nxPhysical() {
  const d = await api('/summary'); setMode(d);
  const runs = (d.runs || []).slice().sort((a,b)=>Date.parse(b.started)-Date.parse(a.started));
  const pipes = runs.filter(x=>x.kind==='pipeline');
  const pipe = pipes[0] || null;
  const links = pipe?.summary?.links || {};
  const get = async id => { if (!id) return null; try { return (await api('/runs/'+encodeURIComponent(id))).run || null; } catch { return null; } };
  const [fullPipe,det,audio,nav,patrol] = await Promise.all([
    get(pipe?.id),get(links.detector_run),get(links.audio_run),get(links.nav_run),get(links.patrol_run)
  ]);
  const P = fullPipe || pipe || {};
  const S = P.summary || pipe?.summary || {};
  const stages = S.stages || {};
  const label = String(S.label || P.config?.label || pipe?.config?.label || 'unknown').toUpperCase();
  const telemetry = (d.telemetry || []).filter(x=>x && x.t).sort((a,b)=>Date.parse(a.t)-Date.parse(b.t));
  const latest = telemetry.at(-1);
  const nodes = [...new Set(telemetry.map(x=>x.node).filter(Boolean))];
  const datasets = (d.items || []).filter(x=>x.type==='dataset');
  const fieldDatasets = datasets.filter(x=>String(x.card?.label || x.card?.source || '').toUpperCase()==='FIELD');
  const fieldRuns = runs.filter(x=>String(x.summary?.label || x.config?.label || '').toUpperCase()==='FIELD');
  const exp = stages.export || {}, deploy = stages.deploy || {};
  const releaseBlocked = exp.status==='failed' || deploy.status==='skipped' || deploy.status==='failed';
  const live = P.live_status || (P.status==='running'?'running':P.status==='done'?'finished':P.status);
  const stageOrder = ['render','train','eval','export','deploy','audio','nav','patrol','field_fa','posted'];
  const stageNames = {render:'Worlds',train:'Vision',eval:'Exam',export:'Edge parity',deploy:'Release',audio:'Audio',nav:'Navigation',patrol:'Patrol policy',field_fa:'Field QA',posted:'Publish'};
  const stageHtml = stageOrder.map(k=>{
    const s=stages[k]||{}, [state,tone]=pxStatus(s.status);
    const note=s.note || (s.status==='done'?'Completed':s.status==='running'?'In progress':s.status==='skipped'?'Held by an earlier gate':s.status==='failed'?'Gate failed':'Not reached');
    return `<div class="px-stage"><div class="px-stage-top"><b>${pxEsc(stageNames[k]||k)}</b><span class="px-state ${tone}">${pxEsc(state)}</span></div><p>${pxEsc(note)}</p></div>`;
  }).join('');
  const gate = releaseBlocked
    ? `<section class="px-gate blocked"><div class="px-gate-mark">!</div><div><span class="px-kicker">Release control · ${pxEsc(label)} run</span><h2>Model release is blocked</h2><p>${pxEsc(exp.note || 'The ONNX parity gate did not pass.')} ${pxEsc(deploy.note || 'Deployment was skipped; no edge release should be inferred.')}</p><a href="${P.id ? '#/run/'+encodeURIComponent(P.id) : '#/runs'}">Inspect the run and its evidence →</a></div><span class="px-gate-state">NOT QUALIFIED</span></section>`
    : `<section class="px-gate neutral"><div class="px-gate-mark">↗</div><div><span class="px-kicker">Release control · ${pxEsc(label)} run</span><h2>${exp.status==='done' && deploy.status==='done'?'Release stages completed':'No release qualification claim'}</h2><p>Only a passed export parity check, target-device qualification and operator approval can establish a deployable robot package.</p></div><span class="px-gate-state">EVIDENCE GATED</span></section>`;
  const detectorScore = det?.summary?.test_map50 ?? det?.summary?.best_val_map50 ?? null;
  const detectorKind = det?.summary?.test_map50 != null ? 'held-out test mAP50' : detectorScore != null ? 'validation mAP50 · not final test' : 'no score posted';
  const audioRecall = audio?.summary?.audio?.pooled?.recall ?? null;
  const navSummary = nav?.summary?.navigation || nav?.summary?.nav || null;
  const patrolSeries = patrol?.series || {};
  const patrolPoints = patrolSeries['val/learned'] || patrolSeries['reward'] || [];
  const domains = [
    {name:'Perception',value:detectorScore!=null?pxNum(detectorScore,3):'—',unit:detectorKind,source:'SIM',tone:'sim'},
    {name:'Audio events',value:audioRecall!=null?Math.round(audioRecall*100)+'%':'—',unit:'pooled recall',source:'SIM',tone:'sim'},
    {name:'Navigation',value:navSummary?'reported':'—',unit:navSummary?'simulator result':'no field ground truth',source:navSummary?'SIM':'NOT MEASURED',tone:navSummary?'sim':'missing'},
    {name:'Locomotion & traction',value:'—',unit:'no calibrated field slip / traction evidence',source:'NOT MEASURED',tone:'missing'},
    {name:'Robot energy',value:'—',unit:'DGX power is not rover power',source:'NOT MEASURED',tone:'missing'},
    {name:'Communications',value:'—',unit:'no rover link telemetry published',source:'NOT MEASURED',tone:'missing'}
  ];
  const domainHtml=domains.map(x=>`<div class="px-domain"><div class="px-domain-head"><b>${pxEsc(x.name)}</b><span class="px-source ${x.tone}">${pxEsc(x.source)}</span></div><strong>${pxEsc(x.value)}</strong><small>${pxEsc(x.unit)}</small></div>`).join('');
  const loop = [
    {n:'01',name:'Capture on rover',status:fieldDatasets.length||fieldRuns.length?'present':'awaiting',detail:fieldDatasets.length||fieldRuns.length?'FIELD-labelled records exist in the visible registry':'No FIELD dataset or FIELD run is published in the visible registry'},
    {n:'02',name:'Verify & synchronize',status:'awaiting',detail:'Manifest integrity is implemented; capture-time alignment across ROS, UBR, audio and video still needs field calibration'},
    {n:'03',name:'DGX ingest & train',status:live==='running'?'running':'reported',detail:latest?'DGX host telemetry is available; latest sample '+pxAge(latest.t):'No recent host telemetry sample'},
    {n:'04',name:'Evaluate & seal',status:exp.status==='failed'?'blocked':stages.eval?.status||'awaiting',detail:exp.status==='failed'?'ONNX parity failed; release blocked':'Requires frozen test fingerprints and parity evidence'},
    {n:'05',name:'Qualify on robot',status:'awaiting',detail:'No verified Jetson / rover qualification evidence is published'}
  ];
  const loopHtml=loop.map(x=>{const [state,tone]=pxStatus(x.status);return `<div class="px-loop-step"><span class="px-loop-n">${x.n}</span><div><b>${pxEsc(x.name)}</b><small>${pxEsc(x.detail)}</small></div><span class="px-state ${tone}">${pxEsc(state)}</span></div>`;}).join('');
  const telemetryHtml=telemetry.length?[
    pxSpark(telemetry,'gpu_util','GPU utilization','%',PX_COLORS.mint,0),
    pxSpark(telemetry,'power_w','GPU board power',' W',PX_COLORS.signal,0),
    pxSpark(telemetry,'temp_c','GPU temperature','°C',PX_COLORS.amber,0),
    pxSpark(telemetry,'mem_gb','GPU memory',' GB',PX_COLORS.muted,1),
    pxSpark(telemetry,'disk_used_pct','Disk used','%',PX_COLORS.red,0)
  ].join(''):'<p class="px-empty">No machine telemetry has been published yet.</p>';
  const lastSeen=latest?pxAge(latest.t):'no sample';
  const telemetryFresh=!!latest && Date.now()-Date.parse(latest.t)<5*60e3;
  const heartbeatAge=P.heartbeat_age_s ?? pipe?.heartbeat_age_s ?? null;
  const runnerFresh=live==='running' && heartbeatAge!=null && heartbeatAge<=300;
  const runLink=P.id?`<a class="px-inline-link" href="#/run/${encodeURIComponent(P.id)}">Open current run →</a>`:'<a class="px-inline-link" href="#/runs">Open run archive →</a>';
  const activeStage=stageOrder.find(k=>stages[k]?.status==='running');
  return `<div class="px-page">
    <section class="px-hero"><div><span class="px-kicker">FSP · Physical intelligence observatory</span><h1>Understand what the robots can <em>actually</em> perceive, decide and prove.</h1><p>One evidence surface for the rover, simulator, DGX, model pipeline and release gates. Measurements stay separate from simulation and assumptions.</p><div class="px-hero-meta"><span class="px-pill">${pxEsc(label)} DATA</span><span class="px-pill">${pxEsc(live||'no run')}</span><span class="px-pill">${runs.length} visible runs</span><span class="px-pill">${telemetry.length.toLocaleString('en-GB')} host samples</span><span class="px-pill">RUNNER ${runnerFresh?'HEARTBEAT OK':'NOT VERIFIED'}</span><span class="px-pill">HOST TELEMETRY ${telemetryFresh?'FRESH':'STALE'}</span></div></div><div class="px-orbit" aria-hidden="true"><div class="px-orbit-ring r1"></div><div class="px-orbit-ring r2"></div><div class="px-orbit-core">FSP<span>WORLD MODEL</span></div><i class="px-node n1"></i><i class="px-node n2"></i><i class="px-node n3"></i><i class="px-node n4"></i></div></section>
    ${gate}
    <section class="px-section"><div class="px-section-head"><div><span class="px-kicker">01 · Physical capability</span><h2>Six domains. No composite readiness score.</h2><p>Each cell says what evidence exists and where it came from. A simulator score is not a field qualification.</p></div><a class="px-inline-link" href="#/evidence">All evaluation evidence →</a></div><div class="px-domains">${domainHtml}</div></section>
    <section class="px-section"><div class="px-section-head"><div><span class="px-kicker">02 · The physical intelligence stack</span><h2>From raw sensors to safe action</h2><p>The chain that turns noisy, asynchronous observations into a world model, a decision and a checkable outcome.</p></div></div><div class="px-stack">
      <div class="px-stack-node"><span>01 · OBSERVE</span><b>RGB · thermal · LiDAR · radar · audio · IMU · GNSS · wheel odometry</b><small>Sensor streams and robot state</small></div>
      <div class="px-stack-arrow">↓</div>
      <div class="px-stack-node"><span>02 · SYNCHRONIZE</span><b>Clock alignment · extrinsics · calibration · manifest integrity</b><small>Capture-time truth, not upload-arrival time</small></div>
      <div class="px-stack-arrow">↓</div>
      <div class="px-stack-node"><span>03 · UNDERSTAND</span><b>Detection · tracking · change · localization · audio events</b><small>Fused, uncertainty-aware scene state</small></div>
      <div class="px-stack-arrow">↓</div>
      <div class="px-stack-node"><span>04 · DECIDE</span><b>Coverage · route policy · energy budget · safety constraints</b><small>Actions with deterministic safety boundaries</small></div>
      <div class="px-stack-arrow">↓</div>
      <div class="px-stack-node"><span>05 · PROVE</span><b>Held-out sites · closed-loop scenarios · field regression · release attestation</b><small>Only evidence that survives the gate can ship</small></div>
    </div><p class="px-footnote">Current boundary: the simulator models many of these signals, but field capture-time synchronization, calibrated mobility and robot-side qualification remain open. The stack is an architecture map, not a claim that every layer is field-validated.</p></section>
    <section class="px-section"><div class="px-section-head"><div><span class="px-kicker">03 · Closed-loop data system</span><h2>Rover → DGX → model → rover</h2><p>Where the loop is live, where it is waiting, and where evidence currently blocks promotion.</p></div>${runLink}</div><div class="px-loop">${loopHtml}</div></section>
    <section class="px-section"><div class="px-section-head"><div><span class="px-kicker">04 · Compute observability</span><h2>The DGX is the training instrument, not the robot.</h2><p>${nodes.length} visible compute node(s) · ${telemetry.length.toLocaleString('en-GB')} samples · latest sample ${pxEsc(lastSeen)} · runner heartbeat ${runnerFresh?'current':heartbeatAge==null?'unverified':'stale'}. These are host measurements, not Jetson or rover telemetry.</p></div><a class="px-inline-link" href="#/runs">Training runs →</a></div><div class="px-telemetry">${telemetryHtml}</div></section>
    <section class="px-section"><div class="px-section-head"><div><span class="px-kicker">05 · Pipeline trace</span><h2>${pxEsc(P.name||'No pipeline run')}</h2><p>${activeStage?'Currently in '+pxEsc(stageNames[activeStage]||activeStage):'No active stage'} · source label ${pxEsc(label)} · ${pxEsc(P.id||'')}</p></div>${runLink}</div><div class="px-stages">${stageHtml||'<p class="px-empty">No stage records yet.</p>'}</div></section>
    <section class="px-footer-note"><b>Interpretation rule</b><p>Do not merge SIM, DGX and FIELD into one score. Keep test-set fingerprints, scorer versions, runtime identity, capture clocks and robot hardware identity attached to every comparison. The next meaningful milestone is a verified, labelled rover session that can become a private FIELD regression set.</p></section>
  </div>`;
}
