'use strict';
(() => {
  const $ = id => document.getElementById(id);
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const nfmt = (v, d=1) => v == null || !Number.isFinite(Number(v)) ? '—' : Number(v).toFixed(d);
  const pct = v => v == null || !Number.isFinite(Number(v)) ? '—' : (Number(v)*100).toFixed(1)+'%';
  const when = t => t ? new Date(t).toLocaleString('en-GB',{timeZone:'UTC',hour12:false,day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'})+' UTC' : 'time unavailable';
  const age = t => { const s=(Date.now()-Date.parse(t))/1000; if(!Number.isFinite(s)) return 'unknown age'; if(s<90) return 'just now'; if(s<3600) return Math.round(s/60)+' min old'; if(s<86400) return (s/3600).toFixed(1)+' h old'; return (s/86400).toFixed(1)+' d old'; };
  const get = async path => { const r=await fetch(path,{cache:'no-store',headers:{accept:'application/json'}}); if(!r.ok) throw new Error(path+' · HTTP '+r.status); return r.json(); };
  const value = (obj, keys) => { for(const k of keys){ if(obj?.[k] != null && Number.isFinite(Number(obj[k]))) return Number(obj[k]); } return null; };
  const keyMatch = (obj, re) => { const k=Object.keys(obj||{}).find(x=>re.test(x)); return k ? obj[k] : null; };
  const fmtStep = v => Number(v).toLocaleString('en-GB');
  const statusText = s => ({done:'Complete',finished:'Complete',running:'Running',failed:'Failed',skipped:'Blocked',queued:'Queued',claimed:'Claimed',stalled:'Stalled'})[s] || (s || 'Not reported');
  const statusClass = s => ({done:'done',finished:'done',running:'running',failed:'failed',skipped:'blocked'})[s] || '';
  const simTag = el => { el.textContent='SIM'; el.className='source-tag sim'; el.title='Synthetic or simulated evidence; not field-qualified.'; };
  const fieldTag = el => { el.textContent='FIELD'; el.className='source-tag field'; el.title='Measured field evidence.'; };
  const noData = msg => '<div class="empty-state">'+esc(msg)+'</div>';

  function lineSvg(series, {min=0,max=1,percent=true,label='metric history'}={}) {
    const usable=series.filter(s=>Array.isArray(s.points)&&s.points.length>1);
    if(!usable.length) return noData('No comparable time series has been recorded yet.');
    const W=640,H=164,L=42,R=12,T=12,B=26,all=usable.flatMap(s=>s.points);
    const x0=Math.min(...all.map(p=>p[0])),x1=Math.max(...all.map(p=>p[0]));
    const lo=min,hi=max,X=x=>L+(W-L-R)*(x-x0)/Math.max(1,x1-x0),Y=y=>H-B-(H-B-T)*(y-lo)/(hi-lo);
    let g='';
    for(let i=0;i<=4;i++){const v=lo+(hi-lo)*i/4,y=Y(v);g+='<line class="gridline" x1="'+L+'" x2="'+(W-R)+'" y1="'+y+'" y2="'+y+'"/><text x="'+(L-8)+'" y="'+(y+3)+'" text-anchor="end">'+(percent?Math.round(v*100)+'%':nfmt(v,0))+'</text>';}
    for(const s of usable){const d=s.points.map((p,i)=>(i?'L':'M')+X(p[0]).toFixed(1)+' '+Y(p[1]).toFixed(1)).join('');g+='<path d="'+d+'" fill="none" stroke="'+s.color+'" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/>';const p=s.points.at(-1);g+='<circle cx="'+X(p[0])+'" cy="'+Y(p[1])+'" r="3.5" fill="'+s.color+'"/>';}
    g+='<line class="axis" x1="'+L+'" x2="'+(W-R)+'" y1="'+(H-B)+'" y2="'+(H-B)+'"/><text x="'+L+'" y="'+(H-7)+'">'+esc(fmtStep(x0))+'</text><text x="'+(W-R)+'" y="'+(H-7)+'" text-anchor="end">'+esc(fmtStep(x1))+' steps</text>';
    return '<svg viewBox="0 0 '+W+' '+H+'" role="img" aria-label="'+esc(label)+'">'+g+'</svg>';
  }
  function spark(points,color) {
    if(!points||points.length<2) return '';
    const W=90,H=28,ys=points.map(p=>p[1]),lo=Math.min(...ys),hi=Math.max(...ys),X=x=>2+(W-4)*(x-points[0][0])/Math.max(1,points.at(-1)[0]-points[0][0]),Y=y=>H-3-(H-6)*(y-lo)/Math.max(1e-8,hi-lo);
    const d=points.map((p,i)=>(i?'L':'M')+X(p[0]).toFixed(1)+' '+Y(p[1]).toFixed(1)).join('');
    return '<svg viewBox="0 0 '+W+' '+H+'" aria-hidden="true"><path d="'+d+'" fill="none" stroke="'+color+'" stroke-width="1.7" stroke-linecap="round"/></svg>';
  }
  function setMetric(id, v, formatter, points, color, tagId) {
    $(id).textContent=formatter(v);
    if(tagId) simTag($(tagId));
    $(id.replace(/-rate$|-share$|^ttd$|-alerts$/,'-spark')).innerHTML=spark(points,color);
  }
  function renderStages(pipeline) {
    const stages=pipeline?.summary?.stages||{};
    const names=[['render','Render'],['train','Train'],['eval','Evaluate'],['export','Parity gate'],['deploy','Deploy'],['audio','Audio'],['nav','Navigation'],['patrol','Patrol']];
    $('stage-track').innerHTML=names.map(([key,label])=>{const x=stages[key]||{};const state=x.status||'not reported';return '<div class="stage '+statusClass(state)+'"><i></i><b>'+label+'</b><small>'+esc(statusText(state))+'</small></div>';}).join('');
    const failed=names.find(([k])=>stages[k]?.status==='failed');
    const blocked=names.find(([k])=>stages[k]?.status==='skipped');
    const active=names.find(([k])=>stages[k]?.status==='running');
    const verdict=$('pipeline-verdict');
    if(failed){verdict.className='pulse-verdict bad';verdict.innerHTML='<i></i><span>Release blocked</span>';}
    else if(blocked){verdict.className='pulse-verdict';verdict.innerHTML='<i></i><span>Gate incomplete</span>';}
    else if(active){verdict.className='pulse-verdict';verdict.innerHTML='<i></i><span>Pipeline active</span>';}
    else{verdict.className='pulse-verdict good';verdict.innerHTML='<i></i><span>Stages complete</span>';}
    const reason=failed&&stages[failed[0]]?.note;
    $('pipeline-explainer').textContent=reason || (blocked ? 'A downstream stage was skipped because a required upstream gate did not pass.' : active ? 'The run is still active; completion and release are separate states.' : 'Stage states are read from the recorded run, not inferred from elapsed time.');
    $('pipeline-name').textContent=pipeline ? pipeline.name+' · '+pipeline.id+' · '+(pipeline.config?.source||pipeline.summary?.label||'source not declared').toUpperCase() : 'No public pipeline run found';
    $('pipeline-verdict').title=reason||'Status derived from the run stage record.';
  }
  function renderFailures(run) {
    const series=run?.series||{}, rows=Object.entries(series).filter(([k,v])=>k.startsWith('suite/')&&Array.isArray(v)&&v.length).map(([k,v])=>({name:k.slice(6).replace(/_/g,' '),value:v.at(-1)[1],n:v.length})).sort((a,b)=>a.value-b.value);
    $('reliability-label').textContent='SIM · '+(rows.length||0)+' scenarios';
    if(!rows.length){$('failure-bars').innerHTML=noData('No scenario-level suite series were recorded for this policy run.');return;}
    $('failure-bars').innerHTML=rows.map(r=>'<div class="failure-row"><label title="'+esc(r.name)+'">'+esc(r.name)+'</label><div class="failure-track"><i style="width:'+Math.max(0,Math.min(100,r.value*100))+'%"></i></div><b>'+pct(r.value)+'</b></div>').join('');
    const low=rows[0];$('failure-insight').textContent='Weakest recorded scenario: '+low.name+' at '+pct(low.value)+'. These are synthetic suite pass fractions, not observed field reliability.';
  }
  function renderCompute(samples) {
    const sorted=(samples||[]).filter(s=>s.t).sort((a,b)=>Date.parse(a.t)-Date.parse(b.t));
    const last=sorted.at(-1),fresh=last&&age(last.t),ageSec=last?(Date.now()-Date.parse(last.t))/1000:Infinity;
    $('dgx-freshness').textContent=last ? fresh+' · '+(last.node||'node') : 'No telemetry';
    $('dgx-freshness').className='freshness-tag '+(ageSec<600?'fresh':'stale');
    $('gpu-util').textContent=last&&last.gpu_util!=null?nfmt(last.gpu_util<=1?last.gpu_util*100:last.gpu_util,0)+'%':'—';
    $('gpu-memory').textContent=last&&last.mem_gb!=null?nfmt(last.mem_gb,1)+' GB':'—';
    $('gpu-temp').textContent=last&&last.temp_c!=null?nfmt(last.temp_c,0)+'°':'—';
    $('gpu-power').textContent=last&&last.power_w!=null?nfmt(last.power_w,0)+' W':'—';
    if(!sorted.length){$('compute-chart').innerHTML=noData('No public DGX telemetry samples in the selected window.');$('compute-insight').textContent='Telemetry absence is not zero utilisation.';return;}
    const pts=sorted.slice(-90).filter(s=>s.gpu_util!=null).map((s,i)=>[i,s.gpu_util<=1?s.gpu_util:s.gpu_util/100]);
    $('compute-chart').innerHTML=lineSvg([{points:pts,color:'#9fd8b8'}],{min:0,max:1,label:'DGX GPU utilisation history'});
    $('compute-insight').textContent='Latest sample '+when(last.t)+'. '+(ageSec>600?'Telemetry is stale; do not treat it as current run utilisation.':'Telemetry is fresh.')+' DGX host measurements are not rover-side inference measurements.';
  }
  function renderEval(results) {
    const all=(results||[]).filter(x=>Number(x.trials)>0);
    const latest=all.sort((a,b)=>Date.parse(b.t)-Date.parse(a.t)).slice(0,100);
    const grouped=new Map();
    for(const x of latest){const key=x.scenario_id||'unknown';const a=grouped.get(key)||{trials:0,passes:0,t:0};a.trials+=Number(x.trials)||0;a.passes+=Number(x.passes)||0;a.t=Math.max(a.t,Date.parse(x.t)||0);grouped.set(key,a);}
    const rows=[...grouped.entries()].map(([name,v])=>({name:name.split('/').pop().replace(/[-_]/g,' '),...v,rate:v.trials?v.passes/v.trials:0})).sort((a,b)=>a.rate-b.rate).slice(0,7);
    $('eval-label').textContent=all.length?'PUBLIC · '+all.length+' recent rows':'NO SCORES';
    if(!rows.length){$('eval-heatmap').innerHTML=noData('No public held-out scenario results are available.');return;}
    $('eval-heatmap').innerHTML='<div class="failure-bars">'+rows.map(r=>'<div class="failure-row"><label title="'+esc(r.name)+'">'+esc(r.name)+'</label><div class="failure-track"><i style="width:'+Math.max(0,Math.min(100,r.rate*100))+'%;background:'+(r.rate<.5?'#ff7b72':'#9fd8b8')+'"></i></div><b>'+pct(r.rate)+'</b></div>').join('')+'</div>';
    const weak=rows[0];$('eval-insight').textContent='Lowest pass fraction in this recent slice: '+weak.name+' ('+pct(weak.rate)+', n='+weak.trials+'). Scenario rows are not interchangeable with object-detection mAP.';
  }
  function renderSensors(run) {
    const c=run?.config||{},kit=Array.isArray(c.kit)?c.kit:[],sources=c.param_sources||{};
    const sensorNames={camera:'RGB camera',thermal:'Thermal',radar:'Radar',lidar:'LiDAR',mics:'Microphone array',imu:'IMU',gnss:'GNSS',wheel_odometry:'Wheel odometry'};
    const rows=kit.map(k=>{const relevant=Object.entries(sources).filter(([key])=>key.toLowerCase().startsWith(k.toLowerCase()+'.'));const evidence=relevant.map(([,v])=>String(v).toLowerCase());const assumed=evidence.some(v=>v.includes('assumed'));const sim=evidence.some(v=>v.includes('sim'));const state=assumed&&sim?'MIXED':assumed?'ASSUMED':sim?'SIM':'NOT REPORTED';const cls=assumed&&sim?'assumed':assumed?'assumed':sim?'sim':'assumed';return '<div class="sensor-item"><b>'+esc(sensorNames[k]||k)+'</b><span class="'+cls+'">'+state+'</span></div>';});
    $('sensor-list').innerHTML=rows.length?rows.join(''):noData('No sensor kit is declared in the selected run.');
    const assumed=Object.values(sources).filter(v=>typeof v==='string'&&v.toLowerCase().includes('assumed')).length;
    $('sensor-source').textContent=(c.source||'source unknown').toUpperCase();
    $('assumption-note').textContent=assumed+' parameter entries are explicitly marked assumed. '+(c.assumed_parameters?'The run declares assumed parameters.':'The run does not declare a global assumed-parameter flag.')+' Camera and microphone evidence is synthetic; radar, LiDAR, motion and energy behaviour must not be treated as calibrated until measured.';
  }
  function renderEvidence(pipeline, run) {
    const s=pipeline?.summary?.stages||{}, source=(pipeline?.config?.source||pipeline?.summary?.label||'unknown').toLowerCase();
    const rows=[
      ['Synthetic dataset / source',source==='synthetic'?'done':'','Declared: '+source],
      ['Held-out evaluation',s.eval?.status==='done'?'done':'','Evaluation stage: '+statusText(s.eval?.status)],
      ['Export parity gate',s.export?.status==='failed'?'failed':s.export?.status==='done'?'done':'','ONNX parity evidence'],
      ['Deployment qualification',s.deploy?.status==='done'?'done':s.deploy?.status==='skipped'?'blocked':'','Deployment stage: '+statusText(s.deploy?.status)],
      ['Field validation','','No public field qualification attached']
    ];
    $('evidence-ladder').innerHTML=rows.map(([name,cls,note])=>'<div class="evidence-step '+cls+'"><i></i><div><b>'+esc(name)+'</b><small>'+esc(note)+'</small></div><span>'+ (cls==='done'?'Recorded':cls==='failed'?'Failed':cls==='blocked'?'Blocked':'Not proven')+'</span></div>').join('');
    $('field-foot').textContent='This run is '+source.toUpperCase()+'. A synthetic result cannot satisfy edge qualification or field validation. Private FIELD records are not exposed by the public API.';
  }
  function renderPolicy(run, live) {
    const m=live?.live_metrics||run?.live_metrics||{}, series=run?.series||{};
    const detect=value(m,['detect_rate','detection_rate','recall']), stale=value(m,['stale_share']), ttd=value(m,['ttd_median_s','time_to_detect_s']), falseA=value(m,['false_alerts_per_h','false_alarms_per_h']);
    const tag=run?.config?.source==='synthetic'?'SIM':String(run?.summary?.label||'SIM').toUpperCase();
    const ids=[['detect-rate',detect,pct,'#ff6a2b','detect-source'],['stale-share',stale,pct,'#f2b04d','stale-source'],['ttd',ttd,v=>v==null?'—':nfmt(v,0)+' s','#9fd8b8','ttd-source'],['false-alerts',falseA,v=>v==null?'—':nfmt(v,2), '#f2b04d','false-source']];
    for(const [id,v,fmt,col,tagId] of ids){$(id).textContent=fmt(v);$(tagId).textContent=tag;$(tagId).className='source-tag '+(tag==='FIELD'?'field':'sim');}
    const pts=(key)=>Array.isArray(series[key])?series[key].filter(p=>Array.isArray(p)&&Number.isFinite(+p[0])&&Number.isFinite(+p[1])).map(p=>[+p[0],+p[1]]):[];
    const d=pts('detect_rate').length?pts('detect_rate'):pts('detection_rate');
    const st=pts('stale_share').map(([x,y])=>[x,1-y]);
    $('detect-spark').innerHTML=spark(d,'#ff6a2b');$('stale-spark').innerHTML=spark(st,'#f2b04d');$('ttd-spark').innerHTML=spark(pts('ttd_median_s'),'#9fd8b8');$('false-spark').innerHTML=spark(pts('false_alerts_per_h'),'#f2b04d');
    $('policy-chart').innerHTML=lineSvg([{points:d,color:'#ff6a2b'},{points:st,color:'#9fd8b8'}],{min:0,max:1,label:'Detection rate and observation freshness over training steps'});
    const lastD=d.at(-1),lastS=pts('stale_share').at(-1);
    $('policy-label').textContent=tag+' · '+(d.length||0)+' detection points';
    $('policy-insight').textContent='Heartbeat KPIs and step-series are separate streams. Latest heartbeat: detection '+pct(detect)+', stale '+pct(stale)+', median TTD '+(ttd==null?'—':nfmt(ttd,0)+' s')+'. Latest recorded step '+(lastD?lastD[0]:'—')+' reports detection '+(lastD?pct(lastD[1]):'—')+' and stale '+(lastS?pct(lastS[1]):'—')+'.';
    $('detect-note').textContent='Latest heartbeat · '+(live?.last_heartbeat_at?age(live.last_heartbeat_at):'heartbeat time unavailable');
    $('stale-note')?.textContent;
    $('ttd-note')?.textContent;
    $('false-note')?.textContent;
    $('reliability-label').title='Scenario pass fractions are drawn from the run metrics series.';
  }
  function renderFallback(err) {
    $('connection').textContent='API unavailable';$('connection').parentElement.className='top-state bad';
    $('pipeline-name').textContent=String(err?.message||err);
    $('pipeline-explainer').textContent='The page could not retrieve the public API. Retry the page; no demo values are substituted.';
    $('stage-track').innerHTML=noData('Live data unavailable.');
  }

  let snapshot=null, patrolSnapshot=null, patrolRunId=null, lastSnapshotAt=0, refreshBusy=false;
  async function loadSnapshot() {
    const summary=await get('/api/summary');
      const runs=summary.runs||[];
      const pipelineMeta=runs.filter(r=>r.kind==='pipeline'||r.summary?.kind==='pipeline').sort((a,b)=>Date.parse(b.started)-Date.parse(a.started))[0]||null;
      const patrolMeta=runs.filter(r=>r.config?.recipe==='policy'||/patrol policy/i.test(r.name||'')).sort((a,b)=>Date.parse(b.started)-Date.parse(a.started))[0]||null;
      const pipeline=pipelineMeta?(await get('/api/runs/'+encodeURIComponent(pipelineMeta.id))).run:null;
      const links=pipeline?.summary?.links||{};
      const patrolId=links.patrol_run||patrolMeta?.id;
      const patrol=patrolId?(await get('/api/runs/'+encodeURIComponent(patrolId))).run:null;
      snapshot=summary;patrolSnapshot=patrol;patrolRunId=patrolId;lastSnapshotAt=Date.now();
      const live=patrolId?await get('/api/runs/'+encodeURIComponent(patrolId)+'/live').catch(()=>null):null;
      renderStages(pipeline||pipelineMeta);
      $('connection').textContent='D1 connected';$('connection').parentElement.className='top-state ok';
      $('updated').textContent='REFRESH 30S';$('footer-time').textContent='UPDATED '+when(new Date().toISOString());
      renderPolicy(patrol,live);
      renderFailures(patrol);
      renderCompute(summary.telemetry||[]);
      renderEval(summary.results||[]);
      renderSensors(patrol);
      renderEvidence(pipeline,patrol);
      const note=patrol?.config?.source||pipeline?.config?.source||'unknown';
      $('policy-insight').title='Run '+(patrol?.id||'not found')+' · source '+note+' · live heartbeat '+(live?.last_heartbeat_at||'none');
      $('pipeline-name').title=pipeline?.summary?.bundle_sha256?'Bundle SHA-256 '+pipeline.summary.bundle_sha256:'Pipeline hash not reported';
  }
  async function refresh() {
    if(refreshBusy)return;refreshBusy=true;
    try {
      if(!snapshot||Date.now()-lastSnapshotAt>300000){await loadSnapshot();}
      else if(patrolRunId){const live=await get('/api/runs/'+encodeURIComponent(patrolRunId)+'/live').catch(()=>null);renderPolicy(patrolSnapshot,live);}
      $('updated').textContent='LIVE · '+new Date().toLocaleTimeString('en-GB',{timeZone:'UTC',hour12:false})+' UTC';
      $('footer-time').textContent='UPDATED '+when(new Date().toISOString());
    } catch(err) { renderFallback(err); }
    finally {refreshBusy=false;}
  }
  refresh();
  setInterval(refresh,30000);
})();