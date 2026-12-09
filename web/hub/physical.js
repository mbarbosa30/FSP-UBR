'use strict';
// Evidence-led FSP Physical Intelligence Observatory.
// SIM, DGX, FIELD, ASSUMED and MISSING are never conflated.

const PH_STAGE_ORDER = [['render','Worlds'],['train','Perception'],['eval','Evaluation'],['export','Edge export'],['deploy','Release'],['audio','Audio'],['nav','Navigation'],['patrol','Patrol'],['field_fa','Field QA'],['posted','Publish']];
const phEsc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const phNum = (v,d=1) => typeof v === 'number' && Number.isFinite(v) ? v.toFixed(d) : '—';
const phAge = t => { const ms=Date.now()-Date.parse(t); if(!Number.isFinite(ms)||ms<0)return 'time unknown'; const m=Math.floor(ms/60000); return m<1?'just now':m<60?m+'m ago':Math.floor(m/60)+'h '+(m%60)+'m ago'; };
const phWhen = t => t ? new Date(t).toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit',timeZone:'UTC'})+' UTC' : '—';
const phStatus = s => s==='done'?'done':s==='running'?'live':s==='failed'?'failed':s==='skipped'?'blocked':s||'pending';
function phStageRail(stages) {
  return PH_STAGE_ORDER.filter(([k])=>stages[k]).map(([k,label])=>{
    const s=stages[k]||{},status=phStatus(s.status);
    return '<div class="ph-stage '+status+'" title="'+phEsc(label)+' · '+phEsc(status)+'"><i></i><b>'+phEsc(label)+'</b><small>'+phEsc(status)+'</small>'+(s.note?'<span class="ph-stage-note">'+phEsc(s.note)+'</span>':'')+'</div>';
  }).join('');
}
function phLine(samples,key,color,label,unit) {
  const pts=samples.map(x=>[Date.parse(x.t),Number(x[key])]).filter(x=>Number.isFinite(x[0])&&Number.isFinite(x[1]));
  if(pts.length<2)return '<div class="ph-chart-empty">Waiting for more '+phEsc(label.toLowerCase())+' samples</div>';
  const w=620,h=178,m={l:38,r:16,t:14,b:28},lo=Math.min(...pts.map(p=>p[1])),hi=Math.max(...pts.map(p=>p[1])),pad=Math.max((hi-lo)*.15,1);
  const y0=lo-pad,y1=hi+pad,x0=pts[0][0],x1=pts.at(-1)[0]||x0+1;
  const X=x=>m.l+(x-x0)/(x1-x0)*(w-m.l-m.r),Y=y=>h-m.b-(y-y0)/(y1-y0)*(h-m.t-m.b);
  let g='';
  for(let i=0;i<4;i++){const y=m.t+i*(h-m.t-m.b)/3,v=y1-i*(y1-y0)/3;g+='<line x1="'+m.l+'" x2="'+(w-m.r)+'" y1="'+y+'" y2="'+y+'" class="ph-gridline"/><text x="'+(m.l-7)+'" y="'+(y+4)+'" text-anchor="end" class="ph-axis">'+v.toFixed(0)+(unit||'')+'</text>';}
  g+='<path d="'+pts.map((p,i)=>(i?'L':'M')+X(p[0]).toFixed(1)+' '+Y(p[1]).toFixed(1)).join('')+'" fill="none" stroke="'+color+'" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>';
  const last=pts.at(-1);
  g+='<circle cx="'+X(last[0])+'" cy="'+Y(last[1])+'" r="4.5" fill="'+color+'"/><text x="'+m.l+'" y="'+(h-7)+'" class="ph-axis">'+phWhen(new Date(x0).toISOString())+'</text><text x="'+(w-m.r)+'" y="'+(h-7)+'" text-anchor="end" class="ph-axis">'+phWhen(new Date(x1).toISOString())+'</text>';
  return '<svg class="ph-chart" viewBox="0 0 '+w+' '+h+'" role="img" aria-label="'+phEsc(label)+' over time">'+g+'</svg>';
}
function phRobotDiagram() {
  return '<svg class="ph-rover" viewBox="0 0 620 300" role="img" aria-label="Patrol rover sensor and compute topology">'+
  '<defs><linearGradient id="ph-beam" x1="0" x2="1"><stop stop-color="#ff5b4d" stop-opacity=".2"/><stop offset="1" stop-color="#ff5b4d" stop-opacity="0"/></linearGradient></defs>'+
  '<path d="M310 68 L78 18 L78 245 Z" fill="url(#ph-beam)" opacity=".55"/><path d="M310 68 L542 18 L542 245 Z" fill="url(#ph-beam)" opacity=".55"/>'+
  '<path d="M310 68 L310 8" stroke="#ff6a5e" stroke-width="3" stroke-linecap="round"/>'+
  '<path d="M245 114 Q310 77 375 114 L398 208 Q310 252 222 208 Z" fill="#19221f" stroke="#89958d" stroke-width="1.5"/>'+
  '<path d="M260 128 L360 128 L375 198 L245 198 Z" fill="#27342e" stroke="#56665d"/><rect x="283" y="98" width="54" height="25" rx="6" fill="#34443b" stroke="#9fd8b8"/>'+
  '<circle cx="310" cy="107" r="7" fill="#ff6a5e"/><circle cx="310" cy="107" r="17" fill="none" stroke="#ff6a5e" stroke-opacity=".6"/>'+
  '<rect x="213" y="133" width="18" height="60" rx="7" fill="#202c26" stroke="#89958d"/><rect x="389" y="133" width="18" height="60" rx="7" fill="#202c26" stroke="#89958d"/>'+
  '<circle cx="233" cy="154" r="7" fill="#9fd8b8"/><circle cx="387" cy="154" r="7" fill="#9fd8b8"/>'+
  '<circle cx="252" cy="218" r="22" fill="#111715" stroke="#7b8980" stroke-width="3"/><circle cx="368" cy="218" r="22" fill="#111715" stroke="#7b8980" stroke-width="3"/><circle cx="252" cy="218" r="7" fill="#5b6860"/><circle cx="368" cy="218" r="7" fill="#5b6860"/>'+
  '<path d="M310 98 L310 43 L400 43" fill="none" stroke="#ff6a5e" stroke-width="1.5"/><text x="408" y="39" class="ph-svg-label">RGB / thermal</text><text x="408" y="54" class="ph-svg-sub">SIM · detector input</text>'+
  '<path d="M310 107 L190 73 L94 73" fill="none" stroke="#9fd8b8" stroke-width="1.5"/><text x="18" y="68" class="ph-svg-label">LiDAR / radar</text><text x="18" y="83" class="ph-svg-sub">ASSUMED in patrol twin</text>'+
  '<path d="M388 154 L470 154 L560 154" fill="none" stroke="#9fd8b8" stroke-width="1.5"/><text x="475" y="143" class="ph-svg-label">Audio array</text><text x="475" y="168" class="ph-svg-sub">SIM · SELD model</text>'+
  '<path d="M310 225 L310 274 L430 274" fill="none" stroke="#f2b04d" stroke-width="1.5"/><text x="438" y="270" class="ph-svg-label">Motion / power</text><text x="438" y="285" class="ph-svg-sub">not field-calibrated</text>'+
  '<text x="310" y="294" text-anchor="middle" class="ph-svg-sub">CONCEPTUAL SENSOR TOPOLOGY · NOT A MEASURED UBR CONFIGURATION</text></svg>';
}
function phEvidenceRow(name,detail,state,tag) {
  return '<div class="ph-evidence-row"><div><b>'+phEsc(name)+'</b><small>'+phEsc(detail)+'</small></div><span class="ph-tag '+state+'">'+phEsc(tag)+'</span></div>';
}
async function nxPhysical() {
  const d=await api('/summary'); setMode(d);
  const runs=(await api('/runs').catch(()=>({runs:d.runs||[]}))).runs||d.runs||[];
  const pipes=runs.filter(x=>x.kind==='pipeline').sort((a,b)=>Date.parse(b.started)-Date.parse(a.started));
  const cur=pipes.find(x=>x.status==='running')||pipes[0]||null;
  const detail=cur?await api('/runs/'+encodeURIComponent(cur.id)).catch(()=>null):null;
  const r=detail?.run||cur||{},S=r.summary||{},stages=S.stages||{};
  const active=PH_STAGE_ORDER.find(([k])=>stages[k]?.status==='running');
  const failed=PH_STAGE_ORDER.find(([k])=>stages[k]?.status==='failed');
  const deploy=stages.deploy||{},blocked=!!failed||deploy.status==='skipped';
  const telemetry=(d.telemetry||[]).filter(x=>x&&x.t).sort((a,b)=>Date.parse(a.t)-Date.parse(b.t));
  const latest=telemetry.at(-1)||null,nodeIds=[...new Set(telemetry.map(x=>x.node))];
  const fieldRuns=runs.filter(x=>String(x.summary?.label||x.config?.label||'').toUpperCase()==='FIELD'||String(x.summary?.source||x.config?.source||'').toLowerCase()==='field');
  const live=r.live_metrics||{},dataCard=S.data_card||{},detector=dataCard.detector||{},dataset=detector.dataset||{},splits=dataset.images||{};
  const samples=telemetry.filter(x=>!latest||x.node===latest.node).slice(-180);
  const gpu=latest?.gpu_util,mem=latest?.mem_gb,temp=latest?.temp_c,power=latest?.power_w,disk=latest?.disk_used_pct;
  const metrics=[['Detection rate',live.detect_rate!=null?(live.detect_rate*100).toFixed(1)+'%':'—','SIM · patrol policy'],['Stale share',live.stale_share!=null?(live.stale_share*100).toFixed(1)+'%':'—','SIM · patrol policy'],['Time to detect',live.ttd_median_s!=null?Math.round(live.ttd_median_s)+' s':'—','SIM · median'],['False alerts',live.false_alerts_per_h!=null?live.false_alerts_per_h.toFixed(2)+'/h':'—','SIM · policy estimate']];
  const metricHtml=metrics.map(x=>'<div class="ph-metric"><small>'+phEsc(x[0])+'</small><b>'+phEsc(x[1])+'</b><span>'+phEsc(x[2])+'</span></div>').join('');
  const runLine=r.id?r.id+' · '+(r.node||'compute node')+' · started '+phWhen(r.started):'No run is currently registered';
  const nodeLabel=nodeIds.length?nodeIds.length+' reporting node'+(nodeIds.length===1?'':'s'):'No machine telemetry';
  const lastSeen=latest?phAge(latest.t):'no samples',fieldTag=fieldRuns.length?'FIELD':'MISSING';
  const gateTitle=failed?.[1]||'Release qualification';
  const gateNote=failed?.[0]==='export'?(stages.export?.note||'ONNX parity has not passed; deployment remains blocked.'):(failed?stages[failed[0]]?.note||'A required stage failed.':'The run has not produced a complete release certificate.');
  const runStatus=r.live_status||r.status||'unknown';
  const stageHtml=phStageRail(stages);
  const splitTotal=Number(splits.train||0)+Number(splits.valid||0)+Number(splits.test||0);
  const trainWidth=splitTotal?100*Number(splits.train||0)/splitTotal:0;
  const validWidth=splitTotal?100*Number(splits.valid||0)/splitTotal:0;
  const testWidth=splitTotal?100*Number(splits.test||0)/splitTotal:0;
  const testHash=detector.test_set_sha256||dataset.test_set_sha256||'not recorded';
  const dataLabel=dataCard.label||'SIM';
  const fieldText=fieldRuns.length?fieldRuns.length+' FIELD run(s) in this view':'No FIELD runs published';
  const gateClass=blocked?'blocked':'waiting';
  return '<div class="ph-page">'+
    '<header class="ph-head"><div><p class="ph-eyebrow">FSP / PHYSICAL INTELLIGENCE</p><h1>Observatory<span class="ph-red-dot"></span></h1><p class="ph-deck">The robot’s evidence chain — from sensor physics to model behaviour, release qualification and field feedback.</p></div>'+
    '<div class="ph-head-status"><span class="ph-tag sim">SIM LAB</span><span class="ph-tag '+(fieldRuns.length?'field':'missing')+'">'+fieldTag+'</span><small>'+phEsc(nodeLabel)+' · telemetry '+phEsc(lastSeen)+'</small></div></header>'+
    '<section class="ph-command"><div class="ph-command-main"><div class="ph-eyebrow">ACTIVE EXPERIMENT · '+phEsc(runStatus.toUpperCase())+'</div>'+
    '<h2>'+phEsc(r.name||'No pipeline recorded')+'</h2><p class="ph-run-meta mono">'+phEsc(runLine)+'</p>'+
    '<div class="ph-stage-head"><span>EXPERIMENT TRACE</span><span>'+phEsc(active?.[1]||'No active stage')+(active?' · running':'')+'</span></div>'+
    '<div class="ph-stage-rail">'+(stageHtml||'<div class="ph-empty">No stage trace has been posted.</div>')+'</div>'+
    '<p class="ph-pipeline-note">'+phEsc(blocked?'Simulation continues, but the release path is blocked.':'No failed release stage is recorded.')+'</p>'+
    (r.id?'<a class="ph-link" href="#/run/'+encodeURIComponent(r.id)+'">Open full experiment trace <span>↗</span></a>':'')+'</div>'+
    '<aside class="ph-gate '+gateClass+'"><span class="ph-eyebrow">RELEASE GATE</span><b>'+(blocked?'BLOCKED':'NOT QUALIFIED')+'</b><h3>'+phEsc(gateTitle)+'</h3><p>'+phEsc(gateNote)+'</p><small>'+(deploy.status==='skipped'?'Deployment stage skipped · no package promoted':'A running simulation is not a deployable robot release.')+'</small></aside></section>'+
    '<section class="ph-metrics" aria-label="Live simulated patrol metrics">'+metricHtml+'</section>'+
    '<div class="ph-section-head"><div><p class="ph-eyebrow">01 / PHYSICAL STACK</p><h2>What the system can actually sense</h2></div><p>Evidence state, not a feature checklist. The illustration is a reference topology; measured hardware geometry is not yet attached.</p></div>'+
    '<section class="ph-grid"><article class="ph-panel ph-robot-panel"><div class="ph-panel-head"><div><span class="ph-index">A</span><h3>Sensor geometry & signal paths</h3></div><span class="ph-tag assumed">REFERENCE</span></div>'+phRobotDiagram()+'</article>'+
    '<article class="ph-panel ph-evidence-panel"><div class="ph-panel-head"><div><span class="ph-index">B</span><h3>Modality evidence ledger</h3></div><span class="ph-caption">current run</span></div>'+
    phEvidenceRow('RGB perception','Synthetic rendered frames; detector input is camera RGB only.','sim','SIM')+
    phEvidenceRow('Acoustic scene','Synthetic soundscape / SELD model; no live mic stream.','sim','SIM')+
    phEvidenceRow('Radar & LiDAR','Patrol-simulator behaviour inputs; no measured field stream.','assumed','ASSUMED')+
    phEvidenceRow('IMU & odometry','No synchronized rover motion stream in the public registry.','missing','MISSING')+
    phEvidenceRow('Battery & energy','No measured rover power / Wh-per-distance record.','missing','MISSING')+
    phEvidenceRow('Radio & networking','No live packet-loss, RSSI or link-quality feed.','missing','MISSING')+
    phEvidenceRow('Field sessions','Verified rover arrivals and labelled sessions.','missing',fieldTag)+
    '<p class="ph-footnote">The patrol policy combines several simulated sensor behaviours. That is not equivalent to a calibrated, synchronized multi-sensor robot.</p></article></section>'+
    '<div class="ph-section-head"><div><p class="ph-eyebrow">02 / COMPUTE & TELEMETRY</p><h2>Where the intelligence is running</h2></div><p>DGX measurements are kept separate from on-robot performance. Never infer Jetson latency or rover power from the training host.</p></div>'+
    '<section class="ph-grid ph-compute-grid"><article class="ph-panel ph-compute"><div class="ph-panel-head"><div><span class="ph-index">C</span><h3>DGX machine state</h3></div><span class="ph-tag dgx">DGX</span></div>'+
    '<div class="ph-host">'+phEsc(latest?.node||'No reporting host')+'<small>'+phEsc(lastSeen)+' · '+telemetry.length.toLocaleString('en-GB')+' samples in 72 h window</small></div>'+
    '<div class="ph-host-metrics"><div><small>GPU busy</small><b>'+(gpu==null?'—':phNum(gpu,0)+'%')+'</b></div><div><small>GPU memory</small><b>'+(mem==null?'—':phNum(mem,1)+' GB')+'</b></div><div><small>GPU temperature</small><b>'+(temp==null?'—':phNum(temp,0)+'°C')+'</b></div><div><small>Board power</small><b>'+(power==null?'—':phNum(power,1)+' W')+'</b></div><div><small>Disk used</small><b>'+(disk==null?'—':phNum(disk,1)+'%')+'</b></div><div><small>Reporting nodes</small><b>'+nodeIds.length+'</b></div></div>'+
    '<div class="ph-telemetry-charts"><div><label>GPU utilization</label>'+phLine(samples,'gpu_util','#ff6a5e','GPU utilization','%')+'</div><div><label>GPU temperature</label>'+phLine(samples,'temp_c','#f2b04d','GPU temperature','°C')+'</div><div><label>Board power</label>'+phLine(samples,'power_w','#9fd8b8','Board power',' W')+'</div></div></article>'+
    '<article class="ph-panel ph-data"><div class="ph-panel-head"><div><span class="ph-index">D</span><h3>Data → model provenance</h3></div><span class="ph-tag sim">'+phEsc(dataLabel)+'</span></div>'+
    '<div class="ph-data-number"><b>'+Number(splits.train||0).toLocaleString('en-GB')+'</b><span>train frames</span></div><div class="ph-split"><i class="train" style="width:'+trainWidth+'%"></i><i class="valid" style="width:'+validWidth+'%"></i><i class="test" style="width:'+testWidth+'%"></i></div>'+
    '<div class="ph-split-labels"><span>Train '+Number(splits.train||0).toLocaleString('en-GB')+'</span><span>Valid '+Number(splits.valid||0).toLocaleString('en-GB')+'</span><span>Test '+Number(splits.test||0).toLocaleString('en-GB')+'</span></div>'+
    '<p class="ph-hash">TEST SET SHA-256 <code>'+phEsc(String(testHash).slice(0,20))+(testHash!=='not recorded'?'…':'')+'</code></p>'+
    '<p class="ph-footnote">Synthetic split metadata. The test fingerprint must remain frozen across model comparisons; this score does not establish field readiness.</p></article></section>'+
    '<div class="ph-section-head"><div><p class="ph-eyebrow">03 / CLOSED LOOP</p><h2>What must become measurable next</h2></div><p>Turn each missing physical signal into a capture contract, quality gate and model-feedback path.</p></div>'+
    '<section class="ph-next-grid"><a class="ph-next" href="#/run/'+encodeURIComponent(r.id||'')+'"><span>01 · RELEASE INTEGRITY</span><b>Resolve ONNX parity</b><p>Re-run export parity against the frozen detector test set. Keep deploy blocked until full coverage and tolerance pass.</p><i>Inspect failing run ↗</i></a>'+
    '<a class="ph-next" href="#/field"><span>02 · FIELD INGESTION</span><b>Connect rover evidence</b><p>Closed session → complete manifest → DGX arrival verification → private aggregates → clip QA. No raw media should leak into the public hub.</p><i>Field readiness ↗</i></a>'+
    '<a class="ph-next" href="#/lab"><span>03 · PHYSICAL CALIBRATION</span><b>Align clocks & sensors</b><p>Measure capture-time offsets across ROS, UBR, camera and audio before calculating cross-modal latency, slip, energy or causal response.</p><i>Model & evidence lab ↗</i></a></section>'+
    '<footer class="ph-footer"><span>FSP OBSERVATORY · EVIDENCE BEFORE CLAIMS</span><span>'+phEsc(fieldText)+' · SIM ≠ DGX ≠ FIELD · no OTA authority exposed here</span></footer></div>';
}
