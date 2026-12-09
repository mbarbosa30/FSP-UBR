/* Physical Intelligence Observatory. Loaded after hub.js; replaces the generic run landing with an evidence-first live instrument. */
(function(){
'use strict';
const escPI = s => esc(String(s ?? ''));
const nPI = (v,d=1) => v == null || !Number.isFinite(+v) ? '—' : (+v).toFixed(d);
const pctPI = v => v == null || !Number.isFinite(+v) ? '—' : (100*Number(v)).toFixed(1)+'%';
const timePI = t => {const x=Date.parse(t);return Number.isFinite(x)?new Date(x).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'}):'—'};
const durationPI = s => s==null?'—':s<60?Math.round(s)+'s':s<3600?Math.round(s/60)+'m':(s/3600).toFixed(1)+'h';
const safePI = x => x == null ? '—' : String(x);
function chartPI(series, opts={}){
 const W=720,H=190,L=44,R=12,T=12,B=28, vals=(series||[]).filter(p=>Number.isFinite(+p[1]));
 if(vals.length<2)return '<div class="pi-empty">Waiting for enough samples to draw a trend.</div>';
 let min=opts.min??Math.min(...vals.map(p=>+p[1])),max=opts.max??Math.max(...vals.map(p=>+p[1]));if(max===min){max+=1;min-=1}
 const x=i=>L+(W-L-R)*i/(vals.length-1),y=v=>T+(H-T-B)*(1-(+v-min)/(max-min));
 let grid='';for(let i=0;i<4;i++){const v=min+(max-min)*i/3,yy=y(v);grid+=`<line class="grid" x1="${L}" x2="${W-R}" y1="${yy}" y2="${yy}"/><text x="0" y="${yy+3}">${opts.format?opts.format(v):nPI(v,0)}</text>`}
 const path=vals.map((p,i)=>(i?'L':'M')+x(i).toFixed(1)+' '+y(p[1]).toFixed(1)).join(' ');
 const first=vals[0][0],last=vals[vals.length-1][0];
 return `<svg class="pi-chart" viewBox="0 0 720 190" role="img" aria-label="${escPI(opts.label||'Time series')}"><line class="axis" x1="${L}" x2="${L}" y1="${T}" y2="${H-B}"/>${grid}<path class="line ${opts.tone||''}" d="${path}"/><circle cx="${x(vals.length-1)}" cy="${y(vals.at(-1)[1])}" r="3.5" fill="${opts.tone==='mint'?'#a7dfbd':'#ff6333'}"/><text x="${L}" y="${H-5}">${escPI(opts.x0||first)}</text><text x="${W-R}" y="${H-5}" text-anchor="end">${escPI(opts.x1||last)}</text></svg>`;
}
function stagePI(k,v){
 const s=v?.status||'pending', label=s==='done'?'complete':s==='running'?'active':s==='failed'?'blocked':s==='skipped'?'skipped':'pending';
 return `<div class="pi-stage ${escPI(s)}"><b>${escPI(k.replace('_',' '))}</b><small>${label}</small></div>`;
}
function tagPI(text,cls=''){return `<span class="pi-tag ${cls}">${escPI(text)}</span>`}
function panelPI(span,title,subtitle,body,tag=''){return `<section class="pi-panel pi-span-${span}"><div class="pi-head"><div><h2>${title}</h2><p>${subtitle||''}</p></div>${tag}</div>${body}</section>`}
async function renderPI(){
 const d=await api('/summary');setMode(d);
 const pipes=(d.runs||[]).filter(x=>x.kind==='pipeline');
 const cur=pipes.find(x=>x.status==='running')||pipes[0];
 if(!cur)return '<div class="pi"><div class="pi-empty">No pipeline run has been published yet. Start a run from the Runs workspace.</div><a class="pi-link" href="#/runs">Open run workspace →</a></div>';
 const [full,telemetry,runs]=await Promise.all([
  api('/runs/'+cur.id),
  api('/telemetry?hours=72'),
  api('/runs')
 ]);
 const run=full.run||{},S=run.summary||{},stages=S.stages||{},links=S.links||{};
 const childIds=[links.patrol_run,links.detector_run,links.audio_run].filter(Boolean);
 const children=await Promise.all(childIds.map(id=>api('/runs/'+id).catch(()=>null)));
 const byId=Object.fromEntries(children.filter(Boolean).map(x=>[x.run?.id,x.run]));
 const patrol=byId[links.patrol_run]||{},det=byId[links.detector_run]||{},audio=byId[links.audio_run]||{};
 const pm=patrol.live_metrics||{},dm=det.summary||{},am=audio.summary?.audio||{};
 const tel=(telemetry.samples||[]).slice().sort((a,b)=>Date.parse(a.t)-Date.parse(b.t));
 const latest=tel.at(-1),telAge=latest?(Date.now()-Date.parse(latest.t))/1000:null;
 const stale=telAge==null||telAge>300;
 const gpu=tel.map(x=>[timePI(x.t),x.gpu_util]).filter(x=>x[1]!=null);
 const gpuMem=latest?.mem_gb, gpuTemp=latest?.temp_c, gpuPower=latest?.power_w, disk=latest?.disk_used_pct;
 const dataCard=S.data_card?.detector||S.data_card?.dataset||{};
 const ds=dataCard.dataset||{};
 const images=ds.images||{};
 const model=det.config?.architecture||{};
 const blocked=stages.export?.status==='failed'||stages.deploy?.status==='skipped';
 const stageNames=['render','train','eval','export','deploy','audio','nav','patrol','field_fa','posted'];
 const stageMarkup=stageNames.map(k=>stagePI(k,stages[k])).join('');
 const totalRuns=(runs.runs||[]).filter(x=>x.kind==='pipeline').length;
 const itemCounts=d.counts||{};
 const simLabel=String(run.config?.label||S.label||'SIM').toUpperCase();
 const detectorScore=dm.test_map50??dm.best_map50;
 const baseScore=dm.baseline_map50;
 const testSha=det.config?.dataset_fingerprints?.test?.sha256||dm.test_set_sha256||'';
 const sources=patrol.config?.param_sources||{};
 const sourceEntries=Object.entries(sources).filter(([k])=>!k.startsWith('_'));
 const assumed=sourceEntries.filter(([,v])=>String(v).toLowerCase().includes('assumed')).map(([k])=>k);
 const sim=sourceEntries.filter(([,v])=>String(v).toUpperCase().startsWith('SIM')).map(([k])=>k);
 const sensorNames=patrol.config?.kit||['camera','radar','lidar'];
 const sensorBody=sensorNames.map(k=>{
  const vals=sourceEntries.filter(([key])=>key.toLowerCase().startsWith(k.toLowerCase()+'.'));
  const isAssumed=vals.some(([,v])=>String(v).toLowerCase().includes('assumed'));
  const isSim=vals.some(([,v])=>String(v).toUpperCase().startsWith('SIM'));
  const label=isAssumed?'ASSUMED':isSim?'SIM evidence':'not evidenced';
  return `<div class="pi-sensor"><b>${escPI(k)}</b><small>${label}${vals.length?' · '+vals.length+' parameters':''}</small></div>`;
 }).join('');
 const patSeries=patrol.series||{};
 const chartSeries=(key)=>Array.isArray(patSeries[key])?patSeries[key].map(x=>[x[0],x[1]]):[];
 const trend=chartSeries('detect_rate');
 const staleTrend=chartSeries('stale_share');
 const rewardTrend=chartSeries('reward');
 const falseTrend=chartSeries('false_alerts_per_h');
 const detDelta=(detectorScore!=null&&baseScore!=null)?(detectorScore-baseScore)*100:null;
 const status=run.status==='running'?'RUNNING':run.status.toUpperCase();
 const lastBeat=run.last_heartbeat_at||cur.last_heartbeat_at;
 const runAge=lastBeat?(Date.now()-Date.parse(lastBeat))/1000:null;
 const heroState=blocked?'RELEASE GATE BLOCKED':status;
 const fields=itemCounts.robot??0;
 const telemetrySubtitle=latest?(`Last sample ${durationPI(telAge)} ago · ${latest.node||'compute node'}`):'No compute telemetry samples';
 const evidenceRows=[
  ['DATA MODE',simLabel,'SIM'===simLabel?'SIMULATED':'FIELD'],
  ['MODEL',model.family?model.family+' '+(model.variant||''):'—',model.params_m?model.params_m+'M parameters':''],
  ['INPUT',model.input_px?model.input_px+' px':'—',model.runtime||''],
  ['TRAIN / VAL / TEST',`${fmtN(images.train)} / ${fmtN(images.valid)} / ${fmtN(images.test)}`,'scene-separated splits'],
  ['TEST FINGERPRINT',testSha?testSha.slice(0,20)+'…':'not recorded',testSha?'SHA-256':''],
  ['DEPLOYMENT',blocked?'blocked':'not certified',stages.export?.note||'']
 ];
 const ledger=evidenceRows.map(([a,b,c])=>`<div class="pi-ledger-row"><label>${escPI(a)}</label><span>${escPI(b)}</span><b>${escPI(c)}</b></div>`).join('');
 const alerts=[];
 if(blocked)alerts.push(`<div class="pi-blocker"><i></i><div><b>Release blocked at export — ONNX parity gate failed</b><p>${escPI(stages.export?.note||'The exported runtime has not passed parity checks. Deployment remains skipped until parity is complete and within tolerance.')}</p></div></div>`);
 if(stale)alerts.push(`<div class="pi-blocker"><i></i><div><b>DGX telemetry is stale</b><p>${latest?'Latest recorded sample is '+durationPI(telAge)+' old.':'No compute telemetry is currently available.'} Run heartbeats are arriving independently, so the training heartbeat must not be mistaken for fresh hardware telemetry.</p></div></div>`);
 const dataFlow=`<div class="pi-flow"><div><b>Rover sensors</b><small>camera · audio · radar · lidar · IMU · power</small></div><div><b>Field capture</b><small>clock sync · manifest · signed session</small></div><div><b>DGX ingestion</b><small>verify · align · label · freeze</small></div><div><b>Model laboratory</b><small>train · ablate · evaluate · compare</small></div><div><b>Release gate</b><small>parity · latency · safety · promotion</small></div></div>`;
 const fieldStatus=d.role==='public'?'Private field evidence is not exposed to this public API role.':'No FIELD-labelled run or dataset is currently present in the registry.';
 const simData=`<div class="pi-evidence"><span class="sim">SIM · synthetic dataset</span><span class="assumed">ASSUMED · uncalibrated physics</span><span class="field">FIELD · signed robot evidence required</span></div>`;
 const h=`<div class="pi">
  <div class="pi-kicker">FSP / physical intelligence observatory · 01</div>
  <div class="pi-hero"><div><h1>Understand the robot.<br>Not just the model.</h1><p class="pi-lede">A live evidence system for perception, sensing, navigation and autonomous patrol. Every metric carries its provenance; every release is gated by what has actually been measured.</p></div><div class="pi-runbox"><div class="state">${escPI(heroState)}</div><strong>${escPI(run.name||cur.name)}</strong><small>${escPI(run.id||cur.id)} · ${runAge==null?'heartbeat unknown':'heartbeat '+durationPI(runAge)+' ago'} · ${escPI(run.live_stage||cur.live_stage||'—')}</small></div></div>
  <div class="pi-strip">
   <div class="pi-stat"><label>Pipeline progress</label><b>${pctPI(run.live_progress??cur.live_progress)}</b><small>${run.live_iter??'—'} / ${run.live_iters_total??'—'} patrol iterations</small></div>
   <div class="pi-stat"><label>Perception · test mAP50</label><b>${pctPI(detectorScore)}</b><small>${detDelta==null?'Test score':(detDelta>=0?'+':'')+nPI(detDelta,2)+' pp vs prior baseline'}</small></div>
   <div class="pi-stat"><label>Patrol detection</label><b>${pctPI(pm.detect_rate)}</b><small>SIM behaviour · current policy</small></div>
   <div class="pi-stat"><label>Stale perimeter</label><b>${pctPI(pm.stale_share)}</b><small>Lower is better · simulated coverage</small></div>
   <div class="pi-stat"><label>Robot registry</label><b>${fields}</b><small>Robot profiles · not live rover connections</small></div>
  </div>
  <div class="pi-grid">
   ${panelPI('12','Mission sequence','Every stage is visible. A running pipeline can still contain a failed release gate.',`<div class="pi-stages">${stageMarkup}</div>${alerts.join('')}` ,tagPI(heroState,blocked?'bad':'live'))}
   ${panelPI('7','Patrol behaviour','Live simulation policy metrics. These are not field measurements.',`<div class="pi-subgrid"><div class="pi-mini"><label>Median time to detect</label><b>${durationPI(pm.ttd_median_s)}</b><small>Target: lower, with uncertainty bounds</small></div><div class="pi-mini"><label>False alerts / hour</label><b>${nPI(pm.false_alerts_per_h,2)}</b><small>Alert burden at current operating point</small></div><div class="pi-mini"><label>Policy reward</label><b>${nPI(pm.reward,1)}</b><small>Composite simulation objective</small></div><div class="pi-mini"><label>Replay buffer</label><b>${safePI(pm.replay_buffer)}</b><small>Stored policy experiences</small></div></div><div style="margin-top:14px"><div class="pi-head"><div><h2>Detection rate over iterations</h2></div></div>${chartPI(trend,{label:'Patrol detection rate',min:0,max:1,format:v=>Math.round(v*100)+'%'})}</div>${chartSeries('stale_share').length>1?'<div style="margin-top:14px"><div class="pi-head"><div><h2>Perimeter freshness debt</h2></div></div>'+chartPI(staleTrend,{label:'Stale perimeter share',min:0,max:1,format:v=>Math.round(v*100)+'%',tone:'amber'})+'</div>':''}` ,tagPI('SIM ONLY','warn'))}
   ${panelPI('5','DGX compute telemetry',telemetrySubtitle,`<div class="pi-metric"><b>${latest?.gpu_util==null?'—':nPI(latest.gpu_util,0)+'%'}</b><small>GPU utilisation · latest sample</small></div>${chartPI(gpu,{label:'GPU utilisation over time',min:0,max:100,format:v=>Math.round(v)+'%'})}<div class="pi-subgrid"><div class="pi-mini"><label>GPU memory</label><b>${gpuMem==null?'—':nPI(gpuMem,1)+' GB'}</b></div><div class="pi-mini"><label>GPU temperature</label><b>${gpuTemp==null?'—':nPI(gpuTemp,0)+' °C'}</b></div><div class="pi-mini"><label>Board power</label><b>${gpuPower==null?'—':nPI(gpuPower,1)+' W'}</b></div><div class="pi-mini"><label>Disk used</label><b>${disk==null?'—':nPI(disk,1)+'%'}</b></div></div>` ,tagPI(stale?'STALE':'RECENT',stale?'warn':'good'))}
   ${panelPI('7','Multimodal sensing model','The patrol policy fuses sensor-derived signals. The evidence class is shown per source.',`<div class="pi-sensors">${sensorBody||'<div class="pi-empty">Sensor inventory not declared in this run.</div>'}</div>${simData}<p class="pi-empty">Current run sources: ${sim.length} SIM-derived parameter groups and ${assumed.length} assumed parameter groups. Radar/lidar dynamics, wheel/energy behaviour and several acoustic propagation parameters remain assumptions until calibrated against signed rover captures.</p>` ,tagPI('PROVENANCE',''))}
   ${panelPI('6','Model evidence ledger','The detector is evaluated on a frozen held-out synthetic set; validation and test scores are not interchangeable.',`<div class="pi-ledger">${ledger}</div><div class="pi-evidence"><span class="sim">SIM · synthetic labels</span><span class="assumed">No field qualification</span></div><a class="pi-link" href="#/evidence">Explore model evidence →</a>` ,tagPI('CHECKSUMMED','good'))}
   ${panelPI('6','Audio intelligence','Sound-event localisation from a simulated four-microphone array.',`<div class="pi-subgrid"><div class="pi-mini"><label>Macro F1</label><b>${pctPI(am.macro_f1)}</b></div><div class="pi-mini"><label>Event recall</label><b>${pctPI(am.pooled?.recall)}</b></div><div class="pi-mini"><label>False alerts / h</label><b>${nPI(am.false_alarms?.per_hour,1)}</b></div><div class="pi-mini"><label>DOA median error</label><b>${am.doa?.median_deg==null?'—':nPI(am.doa.median_deg,1)+'°'}</b></div></div><p class="pi-empty">The current audio benchmark is SIM. Its background-only false-alarm rate must be evaluated at the operational alert budget before it can be used as a patrol prior.</p><a class="pi-link" href="#/evidence">Inspect audio results →</a>` ,tagPI('SIM · 4 MIC','warn'))}
   ${panelPI('12','The closed-loop intelligence architecture','A reliable robot is a chain of evidence, not a single model score.',dataFlow+ `<p class="pi-empty">${escPI(fieldStatus)} The current D1 registry has no FIELD-labelled run or dataset; robot cards describe inventory, not live field connectivity. The next milestone is a verified rover session arriving with complete manifest, capture-time clock alignment and signed provenance.</p>`)}
  </div>
  <div class="pi-foot"><span>FSP / UBR · LIVE REGISTRY · ${escPI(new Date().toISOString())}</span><span>${escPI(totalRuns)} pipeline records · ${escPI(itemCounts.model||0)} models · ${escPI(itemCounts.dataset||0)} datasets · source: Cloudflare D1</span></div>
 </div>`;
 return h;
}
nxRun = renderPI;
if (typeof render === 'function') render(true);
})();