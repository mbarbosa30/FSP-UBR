const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
const state={world:[],fleet:[],memory:[],assurance:[],runs:[],samples:[],nodes:[],results:[],evals:[],models:[],observatory:{},fieldStatus:null,runDetail:null,selectedRunId:null,metricKey:null,selectedSuite:null,demo:false};
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const stamp=s=>s?new Date(s).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'}):'—';
const tag=e=>'<span class="tag '+(['FIELD','QUALIFIED'].includes(e)?'field':'')+'">'+esc(e||'SIM')+'</span>';
function switchView(name){$$('[data-view]').forEach(b=>b.classList.toggle('active',b.dataset.view===name));$$('.view').forEach(v=>v.classList.toggle('active',v.id==='view-'+name));location.hash=name;}
function dateMs(x){const t=x?.t;return typeof t==='number'?(t<1e12?t*1000:t):Date.parse(t||'')||0;}
function chart(el,rows,key,unit,maxValue){
 const valid=rows.filter(x=>x[key]!=null&&x[key]!==''&&Number.isFinite(Number(x[key]))&&dateMs(x)>0).sort((a,b)=>dateMs(a)-dateMs(b));
 if(!valid.length){el.innerHTML='<div class="chart-empty">No telemetry in this window</div>';return}
 const stride=Math.max(1,Math.ceil(valid.length/220)),sampled=valid.filter((_,i)=>i%stride===0);
 if(sampled.at(-1)!==valid.at(-1))sampled.push(valid.at(-1));
 const W=720,H=190,L=8,R=8,T=10,B=25,innerW=W-L-R,innerH=H-T-B,vals=sampled.map(x=>Number(x[key]));
 const max=maxValue||Math.max(1,...vals)*1.12,min=0;
 const pts=vals.map((v,i)=>[L+(sampled.length===1?innerW/2:i*innerW/(sampled.length-1)),T+innerH-(v-min)/(max-min)*innerH]);
 const d=pts.map((p,i)=>(i?'L':'M')+p[0].toFixed(1)+' '+p[1].toFixed(1)).join(' ');
 const grid=[0,.25,.5,.75,1].map(q=>'<line x1="'+L+'" x2="'+(W-R)+'" y1="'+(T+innerH*q)+'" y2="'+(T+innerH*q)+'" class="gridline"/>').join('');
 const labels='<text x="'+L+'" y="'+(H-5)+'" class="axis">'+esc(new Date(dateMs(sampled[0])).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'}))+'</text><text x="'+(W-R)+'" y="'+(H-5)+'" text-anchor="end" class="axis">'+esc(new Date(dateMs(sampled.at(-1))).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'}))+'</text>';
 el.innerHTML='<svg viewBox="0 0 '+W+' '+H+'" role="img" aria-label="'+esc(key)+' over time">'+grid+'<path d="'+d+'" class="trace"/><circle cx="'+pts.at(-1)[0]+'" cy="'+pts.at(-1)[1]+'" r="3.5" class="trace-dot"/>'+labels+'</svg>';
}
function seriesChart(el,points,key){
 const valid=(points||[]).filter(p=>Array.isArray(p)&&Number.isFinite(Number(p[1]))).sort((a,b)=>Number(a[0])-Number(b[0]));
 if(!valid.length){el.innerHTML='<div class="chart-empty">No recorded series for this run</div>';return}
 const W=900,H=250,L=48,R=14,T=16,B=30,iw=W-L-R,ih=H-T-B;
 const vals=valid.map(p=>Number(p[1])),lo=Math.min(...vals),hi=Math.max(...vals),pad=(hi-lo)*.12||Math.max(Math.abs(hi)*.08,.01),min=lo-pad,max=hi+pad;
 const pts=vals.map((v,i)=>[L+(valid.length===1?iw/2:i*iw/(valid.length-1)),T+ih-(v-min)/(max-min)*ih]);
 const d=pts.map((p,i)=>(i?'L':'M')+p[0].toFixed(1)+' '+p[1].toFixed(1)).join(' ');
 const grid=[0,.25,.5,.75,1].map(q=>'<line x1="'+L+'" x2="'+(W-R)+'" y1="'+(T+ih*q)+'" y2="'+(T+ih*q)+'" class="gridline"/><text x="'+(L-8)+'" y="'+(T+ih*q+3)+'" text-anchor="end" class="axis">'+(max-(max-min)*q).toFixed(2)+'</text>').join('');
 const labels='<text x="'+L+'" y="'+(H-7)+'" class="axis">STEP '+esc(valid[0][0])+'</text><text x="'+(W-R)+'" y="'+(H-7)+'" text-anchor="end" class="axis">STEP '+esc(valid.at(-1)[0])+'</text>';
 el.innerHTML='<svg viewBox="0 0 '+W+' '+H+'" role="img" aria-label="'+esc(key)+' training curve">'+grid+'<path d="'+d+'" class="trace"/><circle cx="'+pts.at(-1)[0]+'" cy="'+pts.at(-1)[1]+'" r="4" class="trace-dot"/>'+labels+'</svg>';
}
function setMetric(id,value,suffix,dp=0){const el=$(id);if(el)el.textContent=value==null?'—':Number(value).toFixed(dp)+(suffix||'');}
function empty(text){return '<div class="empty">'+esc(text)+'</div>'}
function renderPortfolio(){
 const o=state.observatory;
 setMetric('#portfolio-runs',o.run_count??state.runs.length);
 setMetric('#portfolio-metrics',o.metric_count??0);
 setMetric('#portfolio-results',state.results.length);
 setMetric('#portfolio-models',state.models.length);
}
function renderPipeline(){
 const p=state.observatory.pipeline,el=$('#pipeline-stages');
 if(!p){$('#pipeline-name').textContent='No published pipeline';$('#pipeline-meta').textContent='—';$('#pipeline-state').textContent='NO RUN';$('#pipeline-progress').style.width='0%';el.innerHTML='';return}
 $('#pipeline-name').textContent=p.name||p.id;
 const pct=Math.max(0,Math.min(100,Number(p.live_progress||0)*100));
 const age=p.heartbeat_age_s==null?'NO HEARTBEAT':Math.floor(p.heartbeat_age_s/60)+'M SINCE HEARTBEAT';
 const hidden=Number(state.observatory.members_only||0);
 $('#pipeline-meta').textContent=p.id+' · '+String(p.live_stage||'—').toUpperCase()+' · '+age+(hidden?' · '+hidden+' PRIVATE RUN HIDDEN':'');
 $('#pipeline-state').textContent=String(p.live_status||p.status||'unknown').toUpperCase();
 $('#pipeline-state').className='pipeline-state '+(p.live_status==='stalled'?'stalled':p.live_status==='failed'?'failed':'');
 $('#pipeline-progress').style.width=pct+'%';
 const stages=p.summary?.stages||{};
 el.innerHTML=Object.entries(stages).map(([name,v])=>'<div class="pipeline-stage '+esc(v.status||'')+'"><b>'+esc(name.toUpperCase())+'</b><br>'+esc(v.status||'—')+'</div>').join('');
}
function renderLearningLoop(){
 const p=state.observatory.pipeline||{},st=p.summary?.stages||{},f=state.fieldStatus||{};
 const stage=(...keys)=>{for(const k of keys)if(st[k])return st[k].status||'waiting';return 'waiting'};
 const nodes=[['01','SIMULATOR','Scene rendering',stage('render')],['02','DATASET','Scene-disjoint splits',stage('render')==='done'?'done':'waiting'],['03','TRAIN','Detector + policy',stage('train','patrol')],['04','EVALUATE','Held-out scenarios',stage('eval')],['05','EXPORT GATE','ONNX parity',stage('export')],['06','PATROL POLICY','BC + PPO',stage('patrol')],['07','SHADOW','Edge package',stage('deploy')],['08','FIELD','Rover observations',Number(f.rovers_reporting)>0?'live':Number(f.rovers_seen)>0?'stale':'waiting'],['09','LABEL + LEARN','Verified sessions',Number(f.sessions_checked)>0?'done':'waiting'],['10','NEXT RUN','Calibrate & retrain','waiting']];
 $('#learning-loop').innerHTML='<div class="loop-flow">'+nodes.map((n,i)=>'<div class="loop-node '+esc(n[3])+'"><span class="loop-index">'+n[0]+'</span><span class="loop-status">'+esc(n[3].toUpperCase())+'</span><b>'+n[1]+'</b><small>'+n[2]+'</small></div>'+(i<nodes.length-1?'<span class="loop-arrow" aria-hidden="true">→</span>':'')).join('')+'</div><div class="loop-foot"><span>SIMULATION → MODEL → EDGE → REAL OBSERVATIONS → LABELS → NEXT TRAINING</span><span>'+Number(f.sessions_checked||0)+' FIELD SESSIONS VERIFIED</span></div>';
}
function renderFieldPulse(){
 const f=state.fieldStatus||{},el=$('#field-pulse');if(!el)return;
 const cards=[['ROVERS ONLINE',(f.rovers_reporting||0)+' / '+(f.rovers_seen||0),'30 min heartbeat'],['SHADOW PACKAGES',f.shadow_ready||0,'package fingerprint reported'],['RECORDING NOW',f.recording_now||0,'open rover sessions'],['SESSIONS CHECKED',f.sessions_checked||0,'DGX manifest verification'],['DISTANCE',Number(f.km||0).toFixed(1)+' km','recorded movement'],['UPLOAD QUEUE',f.pending_uploads||0,(Number(f.pending_bytes||0)/1e9).toFixed(2)+' GB waiting']];
 const online=Number(f.rovers_reporting||0),seen=Number(f.rovers_seen||0),stale=Number(f.stale_rovers||0);
 el.innerHTML='<div class="field-pulse-head"><div class="field-orbit '+(online?'live':'idle')+'"><i></i><i></i><i></i><b>'+online+'</b></div><div><span class="eyebrow">FIELD UPLINK / ALL SITES</span><h3>'+(seen?'Field receiver connected':'Waiting for first rover heartbeat')+'</h3><p>'+(seen?stale+' stale · '+(f.verified_sessions||0)+' sessions hash-verified':'DGX receiver endpoint is ready; first rover appears after its upload heartbeat.')+'</p><small class="field-gate '+esc(f.shadow_release_status||'pending')+'" title="'+esc(f.shadow_release_note||'Awaiting parity')+'">SHADOW GATE · '+esc(String(f.shadow_release_status||'pending').toUpperCase())+'</small></div><a href="/field/">FIELD PROTOCOL ↗</a></div><div class="field-pulse-grid">'+cards.map(x=>'<div><span>'+x[0]+'</span><b>'+x[1]+'</b><small>'+x[2]+'</small></div>').join('')+'</div>';
}
function renderModelLens(){
 const el=$('#model-lens');if(!el)return;
 const m=state.models.find(x=>x.id==='hj/patrol-det-b-full'&&x.card?.eval?.recall)||state.models.find(x=>x.card?.eval?.recall);
 if(!m){el.innerHTML=empty('No class-level recall profile is published yet.');return}
 const ev=m.card.eval,items=Object.entries(ev.recall||{}).filter(([,v])=>Number.isFinite(Number(v)));
 if(!items.length){el.innerHTML=empty('This model has no class-level recall measurements.');return}
 const W=440,H=300,cx=210,cy=145,r=96,n=items.length,pt=(i,v)=>{const a=-Math.PI/2+i*2*Math.PI/n,rr=r*v;return [cx+Math.cos(a)*rr,cy+Math.sin(a)*rr]};
 let svg='';for(const q of [.25,.5,.75,1])svg+='<polygon points="'+items.map((_,i)=>pt(i,q).join(',')).join(' ')+'" class="radar-ring"/>';
 items.forEach(([,],i)=>{const p=pt(i,1);svg+='<line x1="'+cx+'" y1="'+cy+'" x2="'+p[0]+'" y2="'+p[1]+'" class="radar-axis"/>'});
 svg+='<polygon points="'+items.map(([k,v],i)=>pt(i,Math.max(0,Math.min(1,Number(v)||0))).join(',')).join(' ')+'" class="radar-shape"/>';
 items.forEach(([k],i)=>{const p=pt(i,1.22);svg+='<text x="'+p[0]+'" y="'+(p[1]+4)+'" text-anchor="middle" class="radar-label">'+esc(k.replaceAll('_',' '))+'</text>'});
 const rows=items.map(([k,v])=>'<div class="recall-row"><span>'+esc(k.replaceAll('_',' '))+'</span><i><b style="width:'+(Math.max(0,Math.min(1,Number(v)||0))*100).toFixed(1)+'%"></b></i><strong>'+(Number(v)*100).toFixed(1)+'%</strong></div>').join('');
 el.innerHTML='<div class="radar-wrap"><svg viewBox="0 0 '+W+' '+H+'" role="img" aria-label="Per-class recall radar chart">'+svg+'</svg></div><div class="recall-side"><div class="recall-title"><span>'+esc(m.name)+'</span><b>'+(ev.map50==null?'—':(100*ev.map50).toFixed(1)+'%')+'</b><small>mAP50 · SIM test set</small></div>'+rows+'</div>';
}
function renderTelemetry(){
 const rows=state.samples,latest=rows.slice().sort((a,b)=>dateMs(a)-dateMs(b)).at(-1)||{};
 setMetric('#gpu-value',latest.gpu_util,'%');setMetric('#memory-value',latest.mem_gb,' GB',1);setMetric('#power-value',latest.power_w,' W');setMetric('#temp-value',latest.temp_c,'°C');
 $('#power-latest').textContent=latest.power_w==null?'—':Number(latest.power_w).toFixed(1)+' W';
 $('#gpu-latest').textContent=latest.gpu_util==null?'—':Number(latest.gpu_util).toFixed(0)+'%';
 $('#mem-latest').textContent=latest.mem_gb==null?'—':Number(latest.mem_gb).toFixed(1)+' GB';
 $('#temp-latest').textContent=latest.temp_c==null?'—':Number(latest.temp_c).toFixed(0)+'°';
 chart($('#gpu-chart'),rows,'gpu_util','%',100);chart($('#mem-chart'),rows,'mem_gb','GB');chart($('#power-chart'),rows,'power_w','W');chart($('#temp-chart'),rows,'temp_c','°C');
 const meta=$('#telemetry-meta');
 if(!rows.length){meta.textContent='NO TELEMETRY';meta.classList.remove('stale');return}
 const age=Math.max(0,Math.floor((Date.now()-dateMs(latest))/60000)),ageLabel=age>=60?Math.floor(age/60)+'H '+(age%60)+'M':age+'M';
 meta.textContent=rows.length+' SAMPLES · '+(age>30?'STALE ':'FRESH ')+ageLabel+' · '+new Date(dateMs(latest)).toISOString().slice(11,16)+'Z';
 meta.classList.toggle('stale',age>30);
 const stats=state.observatory.telemetry_stats||{};
 $('#telemetry-meta').title='Raw samples: '+(stats.raw_count??rows.length)+' · peak GPU '+(stats.peak_gpu??'—')+'% · peak temperature '+(stats.peak_temp??'—')+'°C';
}
function renderWorld(){
 $('#world-status').textContent=state.world.length?state.world.length+' SNAPSHOTS':'NO SNAPSHOTS';
 const el=$('#world-list');
 if(!state.world.length){el.innerHTML=empty('Awaiting first provenance-linked world snapshot.');return}
 el.innerHTML=state.world.slice(0,8).map(x=>'<article class="record"><div class="record-top"><span>'+esc(x.frame_id)+'</span>'+tag(x.evidence_class)+'</div><h3>'+esc(x.id)+'</h3><p>'+stamp(x.observed_at)+' · '+esc(x.time_status)+'</p><div class="record-foot"><span>CONFIDENCE '+(x.confidence==null?'—':Math.round(x.confidence*100)+'%')+'</span><span>'+esc(x.clock_domain)+'</span></div></article>').join('');
}
function renderFleet(){
 $('#count-fleet').textContent=state.fleet.length+' PROFILES';
 $('#fleet-list').innerHTML=state.fleet.length?state.fleet.map(x=>'<article class="record"><div class="record-top"><span>'+esc(x.robot_id)+' / '+esc(x.profile_version)+'</span>'+tag(x.evidence_class)+'</div><h3>'+esc((x.hardware_fingerprint||'').slice(0,18))+'…</h3><p>Measured '+stamp(x.measured_at)+'</p></article>').join(''):empty('No measured capability profiles yet.');
}
function renderMemory(){
 $('#count-memory').textContent=state.memory.length+' ENGRAMS';
 $('#memory-list').innerHTML=state.memory.length?state.memory.map(x=>'<article class="record"><div class="record-top"><span>'+esc((x.memory_type||'').toUpperCase())+'</span>'+tag(x.evidence_class)+'</div><h3>'+esc(x.id)+'</h3><p>'+esc(x.status)+' · '+stamp(x.event_at||x.created_at)+'</p><div class="record-foot"><span>'+((x.provenance?.source_refs||[]).length)+' SOURCES</span><span>'+Math.round(Number(x.confidence||0)*100)+'%</span></div></article>').join(''):empty('No consolidated memories yet.');
}
function renderRuns(){
 const runs=state.runs.slice().sort((a,b)=>Date.parse(b.started)-Date.parse(a.started)),el=$('#run-list');
 $('#count-runs').textContent=runs.length+' RUNS';
 const running=runs.filter(x=>x.status==='running').length,done=runs.filter(x=>x.status==='done').length,failed=runs.filter(x=>['failed','cancelled'].includes(x.status)).length;
 $('#run-summary').innerHTML='<div><b>'+runs.length+'</b><span>VISIBLE RUNS</span></div><div><b>'+running+'</b><span>RUNNING</span></div><div><b>'+done+'</b><span>COMPLETED</span></div><div><b>'+failed+'</b><span>FAILED / STOPPED</span></div>';
 const hidden=Number(state.observatory.members_only||0),hint=$('#private-hint');hint.hidden=!(hidden&&state.observatory.role==='public');hint.textContent=hidden+' linked run'+(hidden===1?' is':'s are')+' private and intentionally excluded from this public view.';
 const preferred=state.observatory.pipeline?.summary?.links||{};
 const preferredId=preferred.patrol_run||preferred.detector_run||preferred.audio_run;
 if(!state.selectedRunId||!runs.some(x=>x.id===state.selectedRunId))state.selectedRunId=runs.some(x=>x.id===preferredId)?preferredId:(runs.find(x=>x.kind!=='pipeline')||runs[0])?.id||null;
 $('#run-select').innerHTML=runs.map(x=>'<option value="'+esc(x.id)+'" '+(x.id===state.selectedRunId?'selected':'')+'>'+esc(x.name)+' · '+esc(x.status)+'</option>').join('')||'<option value="">No runs</option>';
 el.innerHTML=runs.length?runs.slice(0,24).map(x=>{
  const label=x.config?.label||x.summary?.label||x.config?.source||x.summary?.source||'SIM';
  return '<button class="run-select-card '+(x.id===state.selectedRunId?'selected':'')+'" data-run-id="'+esc(x.id)+'"><div class="record-top"><span>'+esc((x.kind||'run').toUpperCase())+' / '+esc((x.status||'').toUpperCase())+'</span>'+tag(label)+'</div><h3>'+esc(x.name)+'</h3><p>'+esc(x.id)+' · '+stamp(x.started)+'</p><div class="record-foot"><span>'+esc(x.model_id||'MODEL —')+'</span><span>'+esc(x.live_status||'—')+'</span></div></button>';
 }).join(''):empty('No visible runs.');
}
function renderRunDetail(){
 const run=state.runDetail;if(!run){$('#run-detail-name').textContent='Select a run';$('#run-detail-meta').textContent='—';$('#run-detail-status').textContent='—';$('#run-detail-metrics').innerHTML='';$('#training-chart').innerHTML=empty('No run detail available.');$('#training-atlas').innerHTML=empty('Select a run to map its learning dynamics.');return}
 $('#run-detail-name').textContent=run.name||run.id;
 const stage=run.live_stage?String(run.live_stage).toUpperCase():'—',iter=run.live_iter!=null?(run.live_iter+'/'+(run.live_iters_total||'?')):run.live_epoch!=null?'EPOCH '+run.live_epoch:'—';
 $('#run-detail-meta').textContent=run.id+' · '+stage+' · '+iter+' · '+(run.model_id||'no model id');
 $('#run-detail-status').textContent=String(run.live_status||run.status||'—').toUpperCase();
 $('#run-detail-status').className='pipeline-state '+(run.live_status==='stalled'?'stalled':run.live_status==='failed'?'failed':'');
 const metrics=run.live_metrics||{};
 $('#run-detail-metrics').innerHTML=Object.entries(metrics).slice(0,8).map(([k,v])=>'<div class="metric-pill"><span>'+esc(k.replaceAll('_',' ').toUpperCase())+'</span><b>'+esc(Number(v).toFixed(3))+'</b></div>').join('')||'<span class="meta">NO LIVE METRICS</span>';
 const series=run.series||{},keys=Object.keys(series).filter(k=>Array.isArray(series[k])&&series[k].length);
 const preferred=['val/map50','val/recall','val/macro_f1','reward','detect_rate','train/loss'];
 const defaultKey=preferred.find(k=>keys.includes(k))||keys[0]||'';
 if(!keys.includes(state.metricKey))state.metricKey=defaultKey;
 $('#metric-select').innerHTML=keys.map(k=>'<option value="'+esc(k)+'" '+(k===state.metricKey?'selected':'')+'>'+esc(k)+'</option>').join('')||'<option value="">No series</option>';
 if(state.metricKey)seriesChart($('#training-chart'),series[state.metricKey],state.metricKey);
 else $('#training-chart').innerHTML=empty('This run has no stored step series. Live heartbeat metrics are shown above.');
  const atlasKeys=['train/loss','val/map50','val/recall','val/macro_f1','reward','detect_rate','stale_share'].filter(k=>keys.includes(k)).slice(0,4);
  const picked=atlasKeys.length?atlasKeys:keys.slice(0,4);
  $('#training-atlas').innerHTML=picked.length?picked.map(k=>{const pts=series[k]||[],last=pts.at(-1);return '<article class="atlas-card"><div><span>'+esc(k.toUpperCase())+'</span><b>'+(last?Number(last[1]).toFixed(3):'—')+'</b></div><div class="atlas-plot"></div></article>'}).join(''):empty('No metric series were recorded for this run.');
  [...$('#training-atlas').querySelectorAll('.atlas-card')].forEach((el,i)=>seriesChart(el.querySelector('.atlas-plot'),series[picked[i]],picked[i]));
}
async function loadRunDetail(id){
 if(!id){state.runDetail=null;renderRunDetail();return}
 state.selectedRunId=id;
 try{const x=await get('/api/runs/'+encodeURIComponent(id));state.runDetail=x.run||null;renderRunDetail();renderRuns();}
 catch(e){state.runDetail=null;renderRunDetail();$('#run-detail-meta').textContent=e.message;}
}
function renderSimulation(){
 const results=state.results;
 $('#simulation-meta').textContent=results.length+' RESULT CELLS';
 const suites=[...new Set(results.map(x=>x.suite_id))].sort();
 if(!state.selectedSuite||!suites.includes(state.selectedSuite))state.selectedSuite=suites.sort((a,b)=>results.filter(x=>x.suite_id===b).length-results.filter(x=>x.suite_id===a).length)[0]||'';
 $('#suite-select').innerHTML=suites.map(x=>'<option value="'+esc(x)+'" '+(x===state.selectedSuite?'selected':'')+'>'+esc(x)+'</option>').join('')||'<option value="">No suites</option>';
 const subset=results.filter(x=>x.suite_id===state.selectedSuite),models=[...new Set(subset.map(x=>x.model_id))].sort((a,b)=>subset.filter(x=>x.model_id===b).length-subset.filter(x=>x.model_id===a).length).slice(0,8);
 const scenarios=[...new Set(subset.map(x=>x.scenario_id))].sort();
 if(!subset.length){$('#simulation-matrix').innerHTML=empty('No scenario results in this suite.');}
 else{
  $('#simulation-matrix').innerHTML='<div class="heatmap-board" style="--models:'+models.length+'"><div class="heatmap-head"><span>SCENARIO</span>'+models.map(m=>'<span>'+esc(m)+'</span>').join('')+'</div>'+scenarios.map(sc=>'<div class="heatmap-row"><b>'+esc(sc)+'</b>'+models.map(model=>{
    const x=subset.find(z=>z.scenario_id===sc&&z.model_id===model);
    if(!x||!x.trials)return '<span class="heatmap-cell missing" title="No scored trials">—</span>';
    const pct=Math.max(0,Math.min(100,100*Number(x.passes)/Number(x.trials)));
    return '<span class="heatmap-cell" style="--heat:'+(.12+.68*pct/100).toFixed(3)+'" title="'+esc(x.passes)+' / '+esc(x.trials)+' trials">'+pct.toFixed(0)+'%</span>';
   }).join('')+'</div>').join('')+'</div><div class="heatmap-legend"><span>LOWER PASS RATE</span><i></i><span>HIGHER PASS RATE</span><small>Latest result per scenario and model</small></div>';
 }
 const evals=state.evals.slice().sort((a,b)=>Date.parse(b.posted)-Date.parse(a.posted));
 $('#evaluation-meta').textContent=evals.length+' EVALUATIONS';
 $('#evaluation-list').innerHTML=evals.length?evals.slice(0,9).map(x=>{
  const e=x.eval||{},parts=[];
  if(e.map50!=null)parts.push('mAP50 '+(100*e.map50).toFixed(1)+'%');
  if(e.pooled?.macro_f1!=null)parts.push('Macro F1 '+Number(e.pooled.macro_f1).toFixed(3));
  if(e.pooled?.recall!=null)parts.push('Recall '+(100*e.pooled.recall).toFixed(1)+'%');
  if(e.doa?.median_deg!=null)parts.push('DoA '+Number(e.doa.median_deg).toFixed(1)+'°');
  if(e.false_alarms?.per_hour!=null)parts.push('False alarms '+Number(e.false_alarms.per_hour).toFixed(1)+'/h');
  return '<article class="record evaluation-card"><div class="record-top"><span>'+esc(x.run?.model_id||x.run_id)+'</span>'+tag(e.label||e.source||'SIM')+'</div><h3>'+esc(x.run?.name||x.run_id)+'</h3><p>'+esc(parts.join(' · ')||'Evaluation artefact')+'</p><div class="record-foot"><span>'+esc((e.test_set_sha256||'').slice(0,12))+'</span><span>'+stamp(x.posted)+'</span></div></article>';
 }).join(''):empty('No evaluation artefacts are visible in this view.');
}
function renderAssurance(){
 $('#assurance-list').innerHTML=state.assurance.length?state.assurance.map(x=>'<article class="record"><div class="record-top"><span>'+esc(x.suite_id)+' / '+esc(x.scenario_id)+'</span>'+tag(x.evidence_class)+'</div><h3>'+esc(x.policy_id)+' vs '+esc(x.baseline_id)+'</h3><p>'+esc(x.gate_verdict)+' · '+esc(x.evaluator_version)+'</p><div class="record-foot"><span>RELEASE ELIGIBLE</span><b>NO</b></div></article>').join(''):empty('No mission-level evaluations published.');
}
async function get(path){const r=await fetch(path,{headers:{accept:'application/json'},cache:'no-store',credentials:'same-origin'});if(!r.ok)throw new Error(path+' returned '+r.status);return r.json();}
async function load(){
 const b=$('#refresh');b.disabled=true;$('#connection').innerHTML='<i></i> SYNCING';
 try{
  const [o,w,f,m,a,r,t,res,ev,mod,field]=await Promise.all([
   get('/api/observatory'),get('/api/world?limit=100'),get('/api/fleet/capabilities'),get('/api/memory?limit=100'),get('/api/assurance?limit=100'),
   get('/api/runs'),get('/api/telemetry?hours=72'),get('/api/results'),get('/api/evals'),get('/api/items?type=model'),get('/api/field/status')
  ]);
  state.observatory=o;state.world=w.snapshots||[];state.fleet=f.profiles||[];state.memory=m.memories||[];state.assurance=a.evaluations||[];
  state.runs=r.runs||[];state.samples=t.samples||[];state.nodes=t.nodes||[];state.results=res.results||[];state.evals=ev.evals||[];state.models=mod.items||[];state.fieldStatus=field;
  state.demo=[o,w,f,m,a,r,t,res,ev,mod,field].some(x=>x.demo);
  renderPortfolio();renderPipeline();renderLearningLoop();renderFieldPulse();renderModelLens();renderTelemetry();renderWorld();renderFleet();renderMemory();renderRuns();renderSimulation();renderAssurance();
  $('#boundary').textContent='RAW FIELD SEALED';
  $('#source-note').textContent=(o.role||'public').toUpperCase()+' VIEW · PUBLIC SIM + AGGREGATE FIELD COUNTS · RAW FIELD PRIVATE';
  $('#connection').innerHTML='<i></i> API ONLINE';
  $('#updated').textContent='API SYNCED '+new Date().toLocaleTimeString(undefined,{hour:'2-digit',minute:'2-digit'});
  await loadRunDetail(state.selectedRunId);
 }catch(e){$('#connection').innerHTML='<i class="error"></i> API ERROR';$('#source-note').textContent=e.message;}
 finally{b.disabled=false;}
}
async function refreshLive(){
 try{
  const [o,t,field]=await Promise.all([get('/api/observatory'),get('/api/telemetry?hours=72'),get('/api/field/status')]);
  state.observatory=o;state.samples=t.samples||[];state.fieldStatus=field;renderPortfolio();renderPipeline();renderLearningLoop();renderFieldPulse();renderModelLens();renderTelemetry();
  if(state.selectedRunId){
   const live=await get('/api/runs/'+encodeURIComponent(state.selectedRunId)+'/live');
   if(state.runDetail){Object.assign(state.runDetail,live);renderRunDetail();}
  }
  $('#updated').textContent='API SYNCED '+new Date().toLocaleTimeString(undefined,{hour:'2-digit',minute:'2-digit'});
 }catch(e){$('#connection').innerHTML='<i class="error"></i> API ERROR';}
}
$('[data-view]').forEach(b=>b.addEventListener('click',()=>switchView(b.dataset.view)));
 const copyRun=$('#copy-dgx-command');
 if(copyRun)copyRun.addEventListener('click',async()=>{const cmd=$('#dgx-recovery-command').textContent;try{await navigator.clipboard.writeText(cmd);copyRun.textContent='COPIED';}catch{copyRun.textContent='SELECT COMMAND ABOVE';}});

$('#refresh').addEventListener('click',load);
$('#run-select').addEventListener('change',e=>loadRunDetail(e.target.value));
$('#run-list').addEventListener('click',e=>{const b=e.target.closest('[data-run-id]');if(b)loadRunDetail(b.dataset.runId)});
$('#metric-select').addEventListener('change',e=>{state.metricKey=e.target.value;if(state.runDetail)seriesChart($('#training-chart'),state.runDetail.series?.[state.metricKey],state.metricKey)});
$('#suite-select').addEventListener('change',e=>{state.selectedSuite=e.target.value;renderSimulation()});
const start=location.hash.slice(1);if(['world','fleet','memory','experiments','simulation','assurance'].includes(start))switchView(start);
load();setInterval(()=>{if(!document.hidden)refreshLive()},60000);
