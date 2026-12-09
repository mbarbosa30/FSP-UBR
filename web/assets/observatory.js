'use strict';
const $=s=>document.querySelector(s),esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),fmt=(n,d=1)=>n==null||!Number.isFinite(+n)?'—':(+n).toFixed(d),pct=(n,d=1)=>n==null||!Number.isFinite(+n)?'—':(+n*100).toFixed(d)+'%',age=t=>{const ms=Date.parse(t);if(!Number.isFinite(ms))return 'unknown';const s=Math.max(0,(Date.now()-ms)/1000);return s<90?'just now':s<3600?Math.round(s/60)+'m ago':s<86400?Math.round(s/3600)+'h ago':Math.round(s/86400)+'d ago'};
async function get(path){const r=await fetch('/api'+path,{cache:'no-store'});if(!r.ok)throw new Error('API '+r.status);return r.json()}function setText(id,v){const n=$(id);if(n)n.textContent=v}
function drawTelemetry(samples){
 const svg=$('#gpu-chart');if(!svg)return;
 if(!samples||samples.length<2){svg.innerHTML='<text x="18" y="90" fill="currentColor" opacity=".5" font-size="12">No telemetry samples in this window.</text>';return}
 const a=samples.slice(-140),w=600,h=190,p=34,iw=w-p*2,ih=h-p*2;
 const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,Number.isFinite(+v)?+v:lo));
 const X=i=>p+i*iw/(a.length-1),YG=v=>h-p-clamp(v,0,100)/100*ih,YT=v=>h-p-(clamp(v,20,100)-20)/80*ih;
 const path=(key,Y)=>a.map((x,i)=>(i?'L':'M')+X(i).toFixed(1)+' '+Y(x[key]).toFixed(1)).join(' ');
 let grid='';
 for(let i=0;i<5;i++){const y=p+i*ih/4,left=100-i*25,right=100-i*20;grid+='<line x1="'+p+'" y1="'+y+'" x2="'+(w-p)+'" y2="'+y+'" stroke="currentColor" opacity=".12"/><text x="2" y="'+(y+4)+'" fill="currentColor" opacity=".5" font-size="9">'+left+'%</text><text x="'+(w-1)+'" y="'+(y+4)+'" text-anchor="end" fill="currentColor" opacity=".5" font-size="9">'+right+'°</text>';}
 svg.innerHTML=grid+'<path d="'+path('gpu_util',YG)+'" fill="none" stroke="#9ed6b7" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/><path d="'+path('temp_c',YT)+'" fill="none" stroke="#f36a3d" stroke-width="1.7" stroke-dasharray="4 4" stroke-linecap="round"/><text x="'+p+'" y="185" fill="currentColor" opacity=".4" font-size="9">72H WINDOW</text><text x="'+(w-p-36)+'" y="185" fill="currentColor" opacity=".4" font-size="9">LATEST</text>';
}
function renderPipeline(run){
 if(!run){setText('#pipeline-name','No public pipeline run');return}
 const s=run.summary||{},stages=s.stages||{},names=['render','train','eval','export','audio','deploy','nav','patrol'],p=Number(run.live_progress||0),status=run.live_status||run.status||'UNKNOWN';
 setText('#pipeline-name',run.name||run.id);setText('#pipeline-stage',(run.live_stage||'unknown').toUpperCase());setText('#progress-stage',(run.live_stage||'current stage').toUpperCase());setText('#progress-value',fmt(p*100,1)+'%');$('#progress-bar').style.width=Math.max(0,Math.min(100,p*100))+'%';setText('#pipeline-status',status.toUpperCase());
 const tone=status==='running'?'live':(['stalled','failed','cancelled'].includes(status)?'warn':'');$('#pipeline-status').className='pill '+tone;
 $('#pipeline-stages').innerHTML=names.map(n=>{const x=stages[n]||{};let state=['done','running','failed','pending','stalled','skipped'].includes(x.status)?x.status:'pending';if(n===run.live_stage&&state==='pending')state='running';return '<div class="stage '+state+'"><div class="stage-dot"></div><b>'+n.toUpperCase()+'</b><small>'+esc(state)+'</small></div>'}).join('');
 const ex=stages.export||{},dp=stages.deploy||{},blocked=ex.status==='failed'||dp.status==='skipped',gate=$('#release-gate');gate.className='gate'+(blocked?' fail':'');gate.querySelector('.gate-mark').textContent=blocked?'×':'!';gate.querySelector('b').textContent=blocked?'Release blocked':'Release gate';gate.querySelector('p').textContent=blocked?(ex.note||dp.note||'A required release gate did not pass; promotion must remain blocked.'):'Pipeline progress is not a deployment approval. Hardware-bound release evidence is still required.';
 setText('#run-id','RUN '+(run.id||'—'));setText('#run-started','STARTED '+(run.started?age(run.started):'—'));setText('#run-heartbeat','HEARTBEAT '+age(run.last_heartbeat_at));
}
function renderBars(hbin){const el=$('#height-bars');if(!hbin){el.innerHTML='<span class="loading">No camera-height breakdown available.</span>';return}const keys=Object.keys(hbin).sort((a,b)=>parseFloat(a)-parseFloat(b));el.innerHTML=keys.map(k=>{const v=hbin[k]||{},r=Number(v.recall);return '<div class="bar-row '+(r<.9?'low':'')+'"><span>'+esc(k)+'</span><div class="bar-track"><i style="width:'+Math.max(0,Math.min(100,r*100))+'%"></i></div><strong>'+fmt(r*100,0)+'%</strong></div>'}).join('')}
function renderClassRecall(recall){const el=$('#class-bars');if(!recall){el.innerHTML='<span class="loading">No class recall breakdown available.</span>';return}const entries=Object.entries(recall).sort((a,b)=>a[1]-b[1]);el.innerHTML=entries.map(([k,v])=>'<div class="bar-row '+(v<.8?'low':'')+'"><span>'+esc(k.replaceAll('_',' '))+'</span><div class="bar-track"><i style="width:'+Math.max(0,Math.min(100,v*100))+'%"></i></div><strong>'+fmt(v*100,0)+'%</strong></div>').join('')}
function renderAudioClasses(e){const el=$('#audio-classes'),by=e?.false_alarms?.by_class||{},entries=Object.entries(by).sort((a,b)=>(b[1].per_hour||0)-(a[1].per_hour||0)).slice(0,6);el.innerHTML=entries.map(([k,v])=>'<div class="signal-bar"><b>'+fmt(v.per_hour,1)+'</b><span>'+esc(k.replaceAll('_',' '))+' false/h</span></div>').join('')}
function renderFleet(robots){const el=$('#fleet'),glyph={wheeled:'⬡',legged:'⌁',multirotor:'✣',fixed:'⊙',humanoid:'◉'};el.innerHTML=(robots||[]).map(x=>{const c=x.card||{},sensors=(c.sensors||[]).map(s=>s.type).filter(Boolean);return '<article class="fleet-card"><div class="fleet-symbol">'+(glyph[c.form]||'◇')+'</div><h3>'+esc(x.name)+'</h3><p>'+esc(x.summary)+'</p><div class="fleet-meta">'+esc((c.form||'PLATFORM').toUpperCase())+' · '+esc([...new Set(sensors)].join(' / ').toUpperCase()||'SENSORS')+'</div></article>'}).join('')||'<div class="loading">No robot cards registered.</div>'}
function renderCapabilities(items){const model=id=>(items||[]).find(x=>x.type==='model'&&x.id===id),vision=model('hj/patrol-det-b-full')?.card?.eval||{},va=vision.indicators||{};setText('#vision-map',fmt(vision.map50,3));setText('#vision-ci',vision.map50_ci95?.map(x=>fmt(x,3)).join(' – ')||'—');setText('#vision-fence',pct((vision.recall||{}).fence_damage));setText('#vision-ece',fmt(va.calibration_error,3));setText('#vision-latency',vision.ms_per_image==null?'—':fmt(vision.ms_per_image,1));setText('#vision-energy',va.joules_per_image==null?'—':fmt(va.joules_per_image,2));setText('#vision-weak',va.worst_condition||'No condition breakdown');renderBars(vision.by_camera?.hbin);renderClassRecall(vision.recall);const audio=model('hj/audio-seld-crnn')?.card?.eval||{};setText('#audio-f1',fmt(audio.pooled?.macro_f1,3));setText('#audio-recall',pct(audio.pooled?.recall));setText('#audio-doa',audio.doa?.median_deg==null?'—':fmt(audio.doa.median_deg,1)+'°');setText('#audio-false',fmt(audio.false_alarms?.per_hour,1));setText('#audio-weak',audio.false_alarms?.per_hour==null?'False-alarm rate not available':fmt(audio.false_alarms.per_hour,1)+' false alerts/hour across simulated background audio. Thresholding and source discrimination need work.');renderAudioClasses(audio);const patrol=model('hj/patrol-policy-r3-camera-radar-lidar-mics-listen')?.card?.eval||{};setText('#patrol-detect',pct(patrol.detect_rate));setText('#patrol-ci',patrol.detect_ci95?.map(x=>pct(x,1)).join(' – ')||'—');setText('#patrol-ttd',patrol.ttd_median_s==null?'—':fmt(patrol.ttd_median_s,0)+'s');setText('#patrol-stale',pct(patrol.stale_share));setText('#patrol-stuck',fmt(patrol.stuck_per_6h,2));setText('#patrol-false',fmt(patrol.false_alerts_per_h,2));setText('#patrol-weak',patrol.detect_rate==null?'Patrol benchmark not available':'Only '+pct(patrol.detect_rate)+' of simulated intruders detected; '+pct(patrol.stale_share)+' of the fence remained stale. Improve active coverage before increasing autonomy.')}
function renderTelemetry(samples){const a=samples||[];drawTelemetry(a);const gpu=a.map(x=>+x.gpu_util).filter(Number.isFinite),temp=a.map(x=>+x.temp_c).filter(Number.isFinite);setText('#gpu-peak',gpu.length?fmt(Math.max(...gpu),0)+'%':'—');setText('#gpu-temp',temp.length?fmt(Math.max(...temp),0)+'°':'—');const latest=a[a.length-1],ageS=latest?(Date.now()-Date.parse(latest.t))/1000:Infinity,el=$('#telemetry-fresh');if(ageS<180){el.textContent='LIVE · '+age(latest.t);el.className='pill live';setText('#telemetry-note','72h window · '+a.length+' samples. Latest sample '+age(latest.t)+'. This is host telemetry, not rover-side performance.')}else if(Number.isFinite(ageS)){el.textContent='STALE · '+age(latest.t);el.className='pill warn';setText('#telemetry-note','72h window · '+a.length+' samples. Latest sample '+age(latest.t)+'. Do not interpret the last point as current GPU load.')}else{el.textContent='NO SIGNAL';el.className='pill warn';setText('#telemetry-note','No telemetry samples were returned for this window.')}}

function drawLearningChart(id,values,color,min,max){
 const el=$(id);if(!el)return;
 const a=(values||[]).map(Number).filter(Number.isFinite);
 if(a.length<2){el.innerHTML='<div class="learning-empty">Not enough checkpoint samples yet</div>';return}
 let lo=min==null?Math.min(...a):min,hi=max==null?Math.max(...a):max;if(hi-lo<.00001){hi+=1;lo-=1}
 const w=600,h=124,l=30,r=10,t=10,b=22,x=i=>l+i*(w-l-r)/(a.length-1),y=v=>t+(hi-v)*(h-t-b)/(hi-lo);
 const pts=a.map((v,i)=>x(i).toFixed(1)+','+y(v).toFixed(1)).join(' ');
 let grid='';for(let i=0;i<3;i++){const v=lo+(hi-lo)*i/2,yy=y(v);grid+='<line x1="'+l+'" y1="'+yy+'" x2="'+(w-r)+'" y2="'+yy+'" stroke="currentColor" opacity=".12"/><text x="1" y="'+(yy+3)+'">'+fmt(v,2)+'</text>'}
 el.innerHTML='<svg viewBox="0 0 '+w+' '+h+'" role="img" aria-label="Training checkpoint metric history">'+grid+'<polyline points="'+pts+'" fill="none" stroke="'+color+'" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/><circle cx="'+x(a.length-1)+'" cy="'+y(a[a.length-1])+'" r="4" fill="'+color+'"/><text x="'+l+'" y="'+(h-3)+'">EARLIER</text><text x="'+(w-r)+'" y="'+(h-3)+'" text-anchor="end">LATEST</text></svg>';
}
function renderLearning(sum){
 const p=sum.pipeline||obsPipeline||{},links=p.summary?.links||{},children=sum.children||[];
 const findRun=id=>children.find(x=>x.id===id)||(sum.runs||[]).find(x=>x.id===id);
 const patrol=findRun(links.patrol_run),navRun=findRun(links.nav_run),live={...(patrol?.live_metrics||{}),...(p.live_metrics||{})},id=links.patrol_run||patrol?.id,series=sum.metrics?.[id]||{};
 const values=k=>(series[k]||[]).map(x=>Array.isArray(x)?x[1]:x.value);
 setText('#learn-detect-value',pct(live.detect_rate));setText('#learn-stale-value',pct(live.stale_share));setText('#learn-ttd-value',live.ttd_median_s==null?'—':fmt(live.ttd_median_s,0)+' s');setText('#learn-false-value',live.false_alerts_per_h==null?'—':fmt(live.false_alerts_per_h,2)+'/h');setText('#learn-reward-value',fmt(live.reward,2));
 drawLearningChart('#learn-detect',values('detect_rate'),'#9ed6b7',0,1);
 drawLearningChart('#learn-stale',values('stale_share'),'#e6b66e',0,1);
 drawLearningChart('#learn-ttd',values('ttd_median_s'),'#8fb7d2',0,600);
 drawLearningChart('#learn-false',values('false_alerts_per_h'),'#e77b70',0,5);
 drawLearningChart('#learn-reward',values('reward'),'#f36a3d',null,null);
 const nav=navRun?.summary?.navigation?.planners,curve=navRun?.summary?.navigation?.curve||[],learned=nav?.learned,shortest=nav?.shortest;
 setText('#learn-nav-value',learned?p(1-learned.regret_mean,1):'—');
 drawLearningChart('#learn-nav',curve.map(x=>x.regret),'#9ed6b7',0,.25);
 setText('#learn-nav-detail',learned&&shortest?'Learned '+pct(learned.regret_mean,1)+' regret vs shortest '+pct(shortest.regret_mean,1)+' · '+(learned.n||0)+' held-out missions · '+fmt(learned.stucks_per_km,2)+' stuck/km':'No linked navigation comparison available.');
 const policy=(sum.items||[]).find(x=>x.type==='model'&&x.id==='hj/patrol-policy-r3-camera-radar-lidar-mics-listen')?.card?.eval||{};
 let message='Checkpoint history is not available yet. Keep SIM training diagnostics separate from the published held-out model card.';
 if(live.detect_rate!=null&&policy.detect_rate!=null){
   const behind=live.detect_rate<policy.detect_rate||((live.stale_share!=null&&policy.stale_share!=null)&&live.stale_share>policy.stale_share);
   message=behind?'The active checkpoint is behind the last published policy on detection and/or stale coverage. This run is not an improvement until a matched held-out evaluation proves otherwise.':'The active checkpoint is at or above the published snapshot on these live metrics. Treat this as a training signal only; the release gate still requires matched held-out evaluation, parity and hardware qualification.';
 }
 const box=$('#learning-insight');if(box){const span=box.querySelector('span');if(span)span.textContent=message;}
}

let obsSnapshot=null,obsPipeline=null,obsLoadedAt=0,obsBusy=false;
async function loadSnapshot(){
 const sum=await get('/observatory'),items=sum.items||[],runs=sum.runs||[],pipelines=runs.filter(x=>x.kind==='pipeline').sort((a,b)=>Date.parse(b.started)-Date.parse(a.started)),latest=sum.pipeline||pipelines.find(x=>x.status==='running')||pipelines[0]||null;
 obsSnapshot=sum;obsPipeline=latest;obsLoadedAt=Date.now();
 setText('#connection','CONNECTED');$('#connection').className='signal ok';setText('#updated','UPDATED '+new Date().toLocaleTimeString());
 const sim=!!sum.demo||items.some(x=>x.type==='dataset'&&(x.card?.source==='synthetic'||x.card?.label==='SIM'));setText('#data-mode',sim?'SIMULATION DATA':'PUBLIC REGISTRY DATA');setText('#mode-label',sim?'SIMULATION / PUBLIC DATA':'PUBLIC REGISTRY / AGGREGATES');
 setText('#k-robots',sum.counts?.robot??items.filter(x=>x.type==='robot').length);setText('#k-models',sum.counts?.model??items.filter(x=>x.type==='model').length);setText('#k-data',sum.counts?.dataset??items.filter(x=>x.type==='dataset').length);setText('#k-suites',sum.counts?.suite??items.filter(x=>x.type==='suite').length);
 renderPipeline(latest);renderLearning(sum);renderTelemetry(sum.telemetry||[]);renderCapabilities(items);renderFleet(items.filter(x=>x.type==='robot'));
 const field=items.filter(x=>x.type==='model'&&(x.card?.label==='FIELD'||x.card?.source==='field')).length,stages=latest?.summary?.stages||{},blocked=stages.export?.status==='failed'||stages.deploy?.status==='skipped';
 setText('#field-count',field);setText('#field-boundary',field?'FIELD CLAIMS IN REGISTRY':'FIELD NOT VERIFIED');
 setText('#loop-rover','CLOSED + MANIFEST VERIFIED');setText('#loop-transfer','ARRIVED MARKER REQUIRED');setText('#loop-integrity','SHA-256 / PATH / PROVENANCE');
 setText('#loop-sync','CAPTURE-TIME NOT QUALIFIED');setText('#loop-annotation','BOX QA + DATASET FREEZE OPEN');
 setText('#loop-dgx',(sum.nodes||[]).length+' NODE(S) REPORTING · '+(sum.telemetry||[]).length+' SAMPLES');
 setText('#loop-cloud','GITHUB MAIN → WORKERS BUILDS · D1 · R2 OFF');
 setText('#loop-gate',blocked?'ONNX PARITY FAILED · DEPLOY BLOCKED':'RELEASE EVIDENCE REQUIRED');
 if(blocked)setText('#field-boundary','SIM ONLY · RELEASE BLOCKED');
}
async function refreshLive(){
 if(!obsPipeline)return;
 try{const live=await get('/runs/'+encodeURIComponent(obsPipeline.id)+'/live');obsPipeline={...obsPipeline,...live};renderPipeline(obsPipeline);if(obsSnapshot)renderLearning({...obsSnapshot,pipeline:obsPipeline});}
 catch(e){/* keep the last complete snapshot; the next heartbeat poll retries */}
}
async function boot(){
 if(obsBusy)return;obsBusy=true;
 try{if(!obsSnapshot||Date.now()-obsLoadedAt>300000)await loadSnapshot();else await refreshLive();}
 catch(e){$('#connection').className='signal bad';setText('#connection','API UNAVAILABLE');setText('#updated','DATA UNAVAILABLE');console.error(e);}
 finally{obsBusy=false;}
}
$('#theme').addEventListener('click',()=>{const r=document.documentElement;r.dataset.theme=r.dataset.theme==='light'?'dark':'light'});boot();setInterval(boot,30000);
