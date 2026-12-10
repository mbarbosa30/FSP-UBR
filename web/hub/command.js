'use strict';
const piE = s => String(s == null ? '' : s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const piN = (v,d=1) => v == null || !Number.isFinite(+v) ? '—' : (+v).toFixed(d);
const piP = (v,d=1) => v == null || !Number.isFinite(+v) ? '—' : (+v*100).toFixed(d)+'%';
const piAgo = t => {const s=Math.max(0,(Date.now()-Date.parse(t))/1000);return s<90?'just now':s<3600?Math.round(s/60)+' min ago':s<86400?(s/3600).toFixed(1)+' h ago':Math.round(s/86400)+' d ago';};
const piTone = s => s==='done'||s==='finished'?'good':s==='running'?'live':s==='failed'?'bad':s==='skipped'?'quiet':'wait';
function piK(label,value,note,tone){return '<div class="pi-kpi"><span>'+label+'</span><b>'+value+'</b><small class="'+(tone||'')+'">'+note+'</small></div>';}
function piSpark(rows,key,color,unit){
 const p=(rows||[]).filter(x=>x&&x[key]!=null&&Number.isFinite(+x[key])).map(x=>+x[key]);
 if(p.length<2)return '<div class="pi-empty">Awaiting samples</div>';
 const w=500,h=90,lo=Math.min(...p),hi=Math.max(...p),span=Math.max(.001,hi-lo),X=i=>4+i*(w-8)/(p.length-1),Y=v=>h-14-(v-lo)/span*(h-26);
 const path=p.map((v,i)=>(i?'L':'M')+X(i).toFixed(1)+' '+Y(v).toFixed(1)).join(' ');
 return '<svg viewBox="0 0 '+w+' '+h+'" class="pi-spark" role="img" aria-label="'+piE(key)+' time series"><path d="'+path+'" fill="none" stroke="'+color+'" stroke-width="2.4" stroke-linecap="round"/><circle cx="'+X(p.length-1)+'" cy="'+Y(p[p.length-1])+'" r="3.5" fill="'+color+'"/><text x="4" y="'+(h-1)+'">'+piN(lo,0)+unit+'</text><text x="'+(w-4)+'" y="'+(h-1)+'" text-anchor="end">'+piN(hi,0)+unit+'</text></svg>';
}
function piStages(stages){
 const order=[['render','World synthesis'],['train','Perception training'],['eval','Sealed evaluation'],['export','Runtime parity'],['patrol','Embodied policy'],['field_fa','Field verification'],['posted','Evidence publish']];
 return '<div class="pi-stages">'+order.map(([k,n])=>{const s=stages[k]||{},st=s.status||'pending';return '<div class="pi-stage '+piTone(st)+'"><i></i><div><b>'+n+'</b><small>'+piE(st)+'</small></div>'+(s.note?'<em title="'+piE(s.note)+'">'+piE(s.note)+'</em>':'')+'</div>';}).join('')+'</div>';
}
function piRecall(recall){
 const rows=Object.entries(recall||{}).sort((a,b)=>a[1]-b[1]);
 return '<div class="pi-bars">'+rows.map(([k,v])=>'<div><span>'+piE(k.replace(/_/g,' '))+'</span><i><b style="width:'+Math.max(0,Math.min(100,v*100))+'%"></b></i><strong>'+piP(v,0)+'</strong></div>').join('')+'</div>';
}
async function commandRoom(){
 const d=await api('/summary'),runs=d.runs||[];
 setMode(d);
 const pipes=runs.filter(r=>r.kind==='pipeline').sort((a,b)=>Date.parse(b.started)-Date.parse(a.started));
 const current=pipes.find(r=>(r.live_status||r.status)==='running')||pipes[0]||null;
 let run=current;if(current&&(current.live_status||current.status)==='running'){const q=await api('/runs/'+encodeURIComponent(current.id)).catch(()=>null);if(q&&q.run)run=q.run;}
 const links=run&&run.summary&&run.summary.links||{};
 const [detRunResponse,patrolRunResponse]=await Promise.all([links.detector_run?api('/runs/'+encodeURIComponent(links.detector_run)).catch(()=>null):null,links.patrol_run?api('/runs/'+encodeURIComponent(links.patrol_run)).catch(()=>null):null]);
 const detRun=detRunResponse&&detRunResponse.run||{},patrolRun=patrolRunResponse&&patrolRunResponse.run||{};
 const stages=run&&run.summary&&run.summary.stages||{},live=run&&(run.live_status||(run.status==='running'?'running':run.status==='done'?'finished':run.status));
 const items=d.items||[],tel=(d.telemetry||[]).slice().sort((a,b)=>Date.parse(a.t)-Date.parse(b.t)),last=tel[tel.length-1];
 const age=last?(Date.now()-Date.parse(last.t))/60000:Infinity,fresh=age>=0&&age<5;
 const det=items.find(x=>x.id==='hj/patrol-det-b-full'),pol=items.find(x=>x.id==='hj/patrol-policy-r3-camera-radar-lidar-mics-listen'),rule=items.find(x=>x.id==='fsp/patrol-ground-station'),aud=items.find(x=>x.id==='hj/audio-seld-crnn');
 const de=det&&det.card&&det.card.eval||{},pe=pol&&pol.card&&pol.card.eval||{},be=rule&&rule.card&&rule.card.eval||{},ae=aud&&aud.card&&aud.card.eval||{},lm=run&&run.live_metrics||{};
 const arch=detRun.config&&detRun.config.architecture||{},images=detRun.config&&detRun.config.images||{},fingerprints=detRun.config&&detRun.config.dataset_fingerprints||{},testFingerprint=fingerprints.test&&fingerprints.test.sha256||detRun.summary&&detRun.summary.test_set_sha256||'';
 const paramSources=patrolRun.config&&patrolRun.config.param_sources||{},sourceRows=Object.entries(paramSources).filter(([k])=>!k.startsWith('_'));
 const sensorNames=patrolRun.config&&patrolRun.config.kit||['camera','radar','lidar','mics'];
 const sensorEvidence=sensorNames.map(sensor=>{const rows=sourceRows.filter(([k])=>k.toLowerCase().includes(sensor.toLowerCase()));const vals=rows.map(([,v])=>String(v).toLowerCase());const state=vals.some(v=>v.includes('assumed'))?'ASSUMED':vals.some(v=>v.startsWith('sim'))?'SIM':'NOT DECLARED';return {sensor,state,count:rows.length};});
 const assumedCount=sourceRows.filter(([,v])=>String(v).toLowerCase().includes('assumed')).length,simCount=sourceRows.filter(([,v])=>String(v).toUpperCase().startsWith('SIM')).length;
 const ex=stages.export||{}, pkg=stages.deploy||{}, field=stages.field_fa||{};
 const checkState = check => ({done:'Complete',failed:'Failed',skipped:'Skipped',running:'Running',pending:'Pending',cancelled:'Cancelled'}[check.status] || 'Unreported');
 const fieldScope = d.role === 'public' && !field.status ? 'Private or unpublished' : checkState(field);
 const {detect_rate:detect,ttd_median_s:ttd,stale_share:stale,false_alerts_per_h:fa}=lm;
 const fence=de.range_check&&de.range_check['fence damage within 15 m'];
 const stageRows=Object.entries(stages),terminal=stageRows.filter(([,v])=>['done','skipped'].includes(v.status)).length;
 const progress=run&&run.live_progress!=null?Math.max(0,Math.min(1,+run.live_progress)):stageRows.length?terminal/stageRows.length:0;
 const failedStage=stageRows.find(([,v])=>v.status==='failed')?.[0],lastDone=stageRows.filter(([,v])=>v.status==='done').at(-1)?.[0];
 const stage=run&&(run.live_stage||failedStage||lastDone||'between stages')||'no active pipeline';
 const node=last&&last.node?'Compute node · '+last.node:'No compute node';
 const runsHtml=pipes.slice(0,5).map(r=>'<a class="pi-run" href="#/run/'+piE(r.id)+'"><i class="'+piTone(r.status)+'"></i><span><b>'+piE(r.name)+'</b><small>'+piE(r.id)+' · '+piE(new Date(r.started).toLocaleString())+'</small></span><em>'+piE(r.status)+'</em></a>').join('');
 const runHref = run ? '#/run/' + encodeURIComponent(run.id) : '#/runs';
 const heartbeat = run?.last_heartbeat_at;
 const hero = `<section class="pi-hero"><div><div class="pi-eyebrow">Runs</div>
   <h1>Pipeline status</h1><p>Follow the current experiment and open the evidence behind each stage.</p>
   <div class="pi-hero-state"><b class="${live === 'running' ? 'live' : ''}">${piE(live || 'No visible run')}</b>
   ${run ? `<a href="${runHref}">${piE(run.name || run.id)}</a><code>${piE(run.id)}</code>` : ''}</div>
   ${run ? `<div class="pi-progress"><div><span>Pipeline progress</span><b>${(progress * 100).toFixed(1)}%</b></div>
   <i><b style="width:${progress * 100}%"></b></i>
   <small>Stage · ${piE(stage)} · ${heartbeat ? `Heartbeat <time datetime="${piE(heartbeat)}">${piE(piAgo(heartbeat))}</time>` : 'Heartbeat unreported'}</small></div>` : ''}
   </div><aside class="pi-readiness" aria-label="Visible pipeline checks">
   <h2>Visible checks</h2><dl>
   <div><dt>Runtime parity</dt><dd>${checkState(ex)}</dd></div>
   <div><dt>Shadow package</dt><dd>${checkState(pkg)}</dd></div>
   <div><dt>Field verification</dt><dd>${fieldScope}</dd></div>
   </dl><a href="/#evidence">Open readiness evidence</a></aside></section>`;
 const kpis='<section class="pi-kpis">'+piK('COMPUTE NODES',(d.nodes||[]).length,fresh?'telemetry fresh':'last sample '+(last?piAgo(last.t):'never'),fresh?'good':'warn')+piK('TELEMETRY',tel.length.toLocaleString(),'samples · last 72 hours')+piK('EVALUATION CELLS',(d.results||[]).length.toLocaleString(),'published scenario results')+piK('REGISTRY',items.length.toLocaleString(),(d.counts&&d.counts.model||0)+' models · '+(d.counts&&d.counts.dataset||0)+' datasets')+piK('PUBLISHED DETECTOR',piP(de.map50,1),'held-out simulation · '+(de.run_id?piE(de.run_id):'run unreported'))+'</section>';
 const telemetry='<section class="pi-panel pi-telemetry"><header><div><div class="pi-eyebrow">01 / MACHINE REALITY</div><h2>Compute pulse</h2><p>'+piE(node)+' · last sample '+(last?piAgo(last.t):'never')+'</p></div><b class="pi-status '+(fresh?'good':'warn')+'">'+(fresh?'LIVE TELEMETRY':last?'STALE FEED':'NO TELEMETRY')+'</b></header><div class="pi-charts">'+[['gpu_util','GPU utilisation','%','#ff6a2b'],['mem_gb','GPU memory',' GB','#9fd8b8'],['temp_c','GPU temperature','°C','#f2b04d'],['power_w','GPU power',' W','#ff8a7a']].map(([k,n,u,c])=>'<article><div><span>'+n+'</span><b>'+(last&&last[k]!=null?piN(last[k],1)+u:'—')+'</b></div>'+piSpark(tel.slice(-120),k,c,u)+'</article>').join('')+'</div><small class="pi-note">DGX host telemetry is not rover telemetry. Run heartbeats and machine sensor samples are monitored separately.</small></section>';
 const pipeline='<section class="pi-panel"><header><div><div class="pi-eyebrow">02 / EXPERIMENT CONTROL</div><h2>Pipeline stages</h2><p>'+(live||'No visible pipeline')+' · '+piE(run?run.id:'no run')+'</p></div><a href="#/runs">RUN ARCHIVE ↗</a></header>'+piStages(stages)+'<div class="pi-run-kpis">'+piK('DETECTION',piP(detect,1),'intruders found · SIM')+piK('TIME TO DETECT',ttd==null?'—':piN(ttd,0)+' s','median · SIM')+piK('STALE PATROL',piP(stale,1),'stale coverage · SIM',stale>.5?'warn':'')+piK('FALSE ALERTS',fa==null?'—':piN(fa,2)+'/h','current patrol metric · SIM')+'</div><a class="pi-button" href="'+(run?'#/run/'+piE(run.id):'#/runs')+'">OPEN RUN EVIDENCE →</a></section>';
 const provenance='<div class="pi-provenance"><div class="pi-provenance-head"><div><h3>Architecture & data contract</h3><p>What was trained, on which frozen split, and how the embodied policy obtained its inputs.</p></div><b>'+piE(arch.family||'Detector')+' · '+piE(arch.variant||arch.size||'—')+'</b></div><div class="pi-provenance-grid"><div><span>PARAMETERS</span><b>'+(arch.params_m==null?'—':piN(arch.params_m,1)+'M')+'</b></div><div><span>INPUT</span><b>'+(arch.input_px==null?'—':arch.input_px+' px')+'</b></div><div><span>TRAIN / VAL / TEST</span><b>'+[images.train,images.valid,images.test].map(x=>x==null?'—':Number(x).toLocaleString()).join(' / ')+'</b></div><div><span>TEST SET SHA-256</span><b class="pi-hash">'+(testFingerprint?piE(testFingerprint.slice(0,20)+'…'):'not recorded')+'</b></div></div><div class="pi-sensor-evidence">'+sensorEvidence.map(x=>'<span class="pi-sensor '+(x.state==='ASSUMED'?'assumed':x.state==='SIM'?'sim':'unknown')+'"><b>'+piE(x.sensor)+'</b><small>'+x.state+' · '+x.count+' source fields</small></span>').join('')+'</div><p class="pi-note">Policy input provenance: '+simCount+' SIM-derived parameter groups and '+assumedCount+' assumed groups. A sensor appearing in the policy configuration is not proof of calibrated physical measurements. Live training metrics above belong to the current run; the comparison below uses the last published policy scorecard.</p></div>';
 const physical='<section class="pi-panel pi-physical"><header><div><div class="pi-eyebrow">03 / EMBODIED PERFORMANCE</div><h2>Published detector and patrol results</h2><p>Detector and patrol-policy evidence are separate tasks, with separate test contracts.</p></div><b class="pi-sim">SIMULATION ONLY</b></header><div class="pi-physical-grid"><div><div class="pi-map"><span>DETECTOR mAP50</span><b>'+piP(de.map50,1)+'</b><small>95% CI '+(de.map50_ci95?piP(de.map50_ci95[0],1)+'–'+piP(de.map50_ci95[1],1):'not reported')+' · '+(de.images||'—')+' held-out images</small></div><h3>Recall by object class</h3>'+piRecall(de.recall||{})+'<div class="pi-warning"><b>Weakest operating slice:</b> fence damage within 15 m — '+(fence?piP(fence.recall,1)+' recall ('+fence.passes+'/'+fence.trials+')':'not reported')+'. Prioritise targeted data and regression coverage.</div></div><div class="pi-trade"><h3>Learned patrol vs ground-station rule</h3><p>Same synthetic suite · no single composite score.</p>'+[['Detection',pe.detect_rate,be.detect_rate,true],['Median TTD',pe.ttd_median_s,be.ttd_median_s,false],['Stale coverage',pe.stale_share,be.stale_share,true],['Stuck / 6 h',pe.stuck_per_6h,be.stuck_per_6h,false],['False alerts / h',pe.false_alerts_per_h,be.false_alerts_per_h,false]].map(([n,a,b,pct])=>'<div class="pi-compare"><span>'+n+'</span><b>'+(a==null?'—':pct?piP(a,0):piN(a,2))+'</b><small>rule '+(b==null?'—':pct?piP(b,0):piN(b,2))+'</small></div>').join('')+'<p class="pi-note">Point estimates only. Detection confidence intervals overlap; do not treat this difference as proven improvement.</p></div></div>'+provenance+'</section>';
 const audio='<section class="pi-panel"><div class="pi-eyebrow">04 / ACOUSTIC INTELLIGENCE</div><h2>Hearing needs its own operating budget</h2><p>Four-microphone SELD model on synthetic soundscapes.</p><div class="pi-audio-kpis">'+piK('EVENT RECALL',piP(ae.pooled&&ae.pooled.recall,1),'n='+(ae.pooled&&ae.pooled.n||'—')+' events')+piK('DIRECTION ERROR',ae.doa?piN(ae.doa.median_deg,1)+'°':'—','median DoA error')+piK('FALSE ALARMS',ae.false_alarms?piN(ae.false_alarms.per_hour,1)+'/h':'—','background-only audio · SIM',ae.false_alarms&&ae.false_alarms.per_hour>5?'warn':'')+'</div><small class="pi-note">Synthetic background-only test; not a field false-alarm rate.</small></section>';
 const evidence='<section class="pi-evidence"><div><div class="pi-eyebrow">05 / EVIDENCE BOUNDARY</div><h2>How each result was measured</h2><p>Simulation, DGX host measurements and robot measurements are different evidence lanes. A strong DGX result is not field qualification.</p></div><div class="pi-lanes"><article><b class="sim">SIM</b><div><strong>Simulation & benchmark</strong><p>Held-out synthetic images, simulated patrol behaviour, audio scenes and scenario results.</p><a href="#/evidence">Inspect tests ↗</a></div></article><article><b class="dgx">DGX</b><div><strong>Training infrastructure</strong><p>GPU utilisation, memory, power, temperature, training curves and host-side timing.</p><a href="#/runs">Inspect compute ↗</a></div></article><article><b class="field">FIELD</b><div><strong>Rover qualification</strong><p>Receiver status is private. Device measurements and verified field results have their own evidence records.</p><a href="#/field">Field readiness ↗</a></div></article></div></section>';
 const history='<section class="pi-panel"><header><div><div class="pi-eyebrow">06 / EXPERIMENT MEMORY</div><h2>Recent full-system runs</h2><p>Failed and superseded attempts stay visible as part of the evidence trail.</p></div><a href="#/runs">ALL RUNS ↗</a></header><div class="pi-run-list">'+(runsHtml||'<div class="pi-empty">No full-system runs yet.</div>')+'</div></section>';
 return '<div class="pi-shell">'+hero+kpis+'<div class="pi-layout">'+telemetry+pipeline+physical+audio+evidence+history+'</div><footer><span>FSP · PHYSICAL INTELLIGENCE</span><span>Read-only control room · no robot actuation</span><a href="/system/">How it works ↗</a></footer></div>';
}
