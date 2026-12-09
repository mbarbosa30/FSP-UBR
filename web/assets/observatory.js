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
 if(!run){setText('#pipeline-name','No public pipeline run');setText('#pipeline-stage','NO PIPELINE');setText('#pipeline-status','NO RUN');return false}
 const stages=run.summary?.stages||{},names=[['render','WORLD'],['train','PERCEPTION'],['eval','SEALED EVAL'],['export','RUNTIME PARITY'],['patrol','EMBODIED POLICY'],['field_fa','FIELD VERIFY'],['posted','PUBLISH']],entries=Object.entries(stages),terminal=entries.filter(([,v])=>['done','skipped'].includes(v.status)).length,p=run.live_progress!=null?Math.max(0,Math.min(1,+run.live_progress)):entries.length?terminal/entries.length:0,failedStage=entries.find(([,v])=>v.status==='failed')?.[0],lastDone=entries.filter(([,v])=>v.status==='done').at(-1)?.[0],stage=run.live_stage||failedStage||lastDone||'awaiting stage',status=run.live_status||(run.status==='done'?'finished':run.status||'UNKNOWN');
 setText('#pipeline-name',run.name||run.id);setText('#pipeline-stage',stage.toUpperCase());setText('#progress-stage',stage.toUpperCase());setText('#progress-value',fmt(p*100,1)+'%');$('#progress-bar').style.width=Math.max(0,Math.min(100,p*100))+'%';setText('#pipeline-status',status.toUpperCase());
 const tone=status==='running'?'live':(['stalled','failed','cancelled'].includes(status)?'warn':'');$('#pipeline-status').className='pill '+tone;
 $('#pipeline-stages').innerHTML=names.map(([n,label])=>{const x=stages[n]||{};let state=['done','running','failed','pending','stalled','skipped'].includes(x.status)?x.status:'pending';if(n===run.live_stage&&state==='pending')state='running';return '<div class="stage '+state+'"><div class="stage-dot"></div><b>'+label+'</b><small>'+esc(state)+'</small></div>'}).join('');
 const ex=stages.export||{},pat=stages.patrol||{},field=stages.field_fa||{},blocked=ex.status!=='done'||pat.status!=='done'||field.status!=='done',gate=$('#release-gate'),reason=field.note||(field.status!=='done'?'FIELD verification has not passed; the model is not field-qualified.':pat.note||ex.note||'One or more qualification stages did not pass.');
 gate.className='gate'+(blocked?' fail':'');gate.querySelector('.gate-mark').textContent=blocked?'×':'!';gate.querySelector('b').textContent=blocked?'Release blocked':'Release gate';gate.querySelector('p').textContent=blocked?reason:'Pipeline progress is not a deployment approval. Hardware-bound release evidence is still required.';
 setText('#run-id','RUN '+(run.id||'—'));setText('#run-started','STARTED '+(run.started?age(run.started):'—'));setText('#run-heartbeat','HEARTBEAT '+age(run.last_heartbeat_at));return blocked;
}
function renderBars(hbin){const el=$('#height-bars');if(!hbin){el.innerHTML='<span class="loading">No camera-height breakdown available.</span>';return}const keys=Object.keys(hbin).sort((a,b)=>parseFloat(a)-parseFloat(b));el.innerHTML=keys.map(k=>{const v=hbin[k]||{},r=Number(v.recall);return '<div class="bar-row '+(r<.9?'low':'')+'"><span>'+esc(k)+'</span><div class="bar-track"><i style="width:'+Math.max(0,Math.min(100,r*100))+'%"></i></div><strong>'+fmt(r*100,0)+'%</strong></div>'}).join('')}
function renderClassRecall(recall){const el=$('#class-bars');if(!recall){el.innerHTML='<span class="loading">No class recall breakdown available.</span>';return}const entries=Object.entries(recall).sort((a,b)=>a[1]-b[1]);el.innerHTML=entries.map(([k,v])=>'<div class="bar-row '+(v<.8?'low':'')+'"><span>'+esc(k.replaceAll('_',' '))+'</span><div class="bar-track"><i style="width:'+Math.max(0,Math.min(100,v*100))+'%"></i></div><strong>'+fmt(v*100,0)+'%</strong></div>').join('')}
function renderAudioClasses(e){const el=$('#audio-classes'),by=e?.false_alarms?.by_class||{},entries=Object.entries(by).sort((a,b)=>(b[1].per_hour||0)-(a[1].per_hour||0)).slice(0,6);el.innerHTML=entries.map(([k,v])=>'<div class="signal-bar"><b>'+fmt(v.per_hour,1)+'</b><span>'+esc(k.replaceAll('_',' '))+' false/h</span></div>').join('')}
function renderFleet(robots){const el=$('#fleet'),glyph={wheeled:'⬡',legged:'⌁',multirotor:'✣',fixed:'⊙',humanoid:'◉'};el.innerHTML=(robots||[]).map(x=>{const c=x.card||{},sensors=(c.sensors||[]).map(s=>s.type).filter(Boolean);return '<article class="fleet-card"><div class="fleet-symbol">'+(glyph[c.form]||'◇')+'</div><h3>'+esc(x.name)+'</h3><p>'+esc(x.summary)+'</p><div class="fleet-meta">'+esc((c.form||'PLATFORM').toUpperCase())+' · '+esc([...new Set(sensors)].join(' / ').toUpperCase()||'SENSORS')+'</div></article>'}).join('')||'<div class="loading">No robot cards registered.</div>'}
function renderCapabilities(items){const model=id=>(items||[]).find(x=>x.type==='model'&&x.id===id),vision=model('hj/patrol-det-b-full')?.card?.eval||{},va=vision.indicators||{};setText('#vision-map',fmt(vision.map50,3));setText('#vision-ci',vision.map50_ci95?.map(x=>fmt(x,3)).join(' – ')||'—');setText('#vision-fence',pct((vision.recall||{}).fence_damage));setText('#vision-ece',fmt(va.calibration_error,3));setText('#vision-latency',vision.ms_per_image==null?'—':fmt(vision.ms_per_image,1));setText('#vision-energy',va.joules_per_image==null?'—':fmt(va.joules_per_image,2));setText('#vision-weak',va.worst_condition||'No condition breakdown');renderBars(vision.by_camera?.hbin);renderClassRecall(vision.recall);const audio=model('hj/audio-seld-crnn')?.card?.eval||{};setText('#audio-f1',fmt(audio.pooled?.macro_f1,3));setText('#audio-recall',pct(audio.pooled?.recall));setText('#audio-doa',audio.doa?.median_deg==null?'—':fmt(audio.doa.median_deg,1)+'°');setText('#audio-false',fmt(audio.false_alarms?.per_hour,1));setText('#audio-weak',audio.false_alarms?.per_hour==null?'False-alarm rate not available':fmt(audio.false_alarms.per_hour,1)+' false alerts/hour across simulated background audio. Thresholding and source discrimination need work.');renderAudioClasses(audio);const patrol=model('hj/patrol-policy-r3-camera-radar-lidar-mics-listen')?.card?.eval||{};setText('#patrol-detect',pct(patrol.detect_rate));setText('#patrol-ci',patrol.detect_ci95?.map(x=>pct(x,1)).join(' – ')||'—');setText('#patrol-ttd',patrol.ttd_median_s==null?'—':fmt(patrol.ttd_median_s,0)+'s');setText('#patrol-stale',pct(patrol.stale_share));setText('#patrol-stuck',fmt(patrol.stuck_per_6h,2));setText('#patrol-false',fmt(patrol.false_alerts_per_h,2));setText('#patrol-weak',patrol.detect_rate==null?'Patrol benchmark not available':'Only '+pct(patrol.detect_rate)+' of simulated intruders detected; '+pct(patrol.stale_share)+' of the fence remained stale. Improve active coverage before increasing autonomy.')}
function renderTelemetry(samples,totalCount,peak){
 const a=samples||[];drawTelemetry(a);
 const gpu=a.map(x=>+x.gpu_util).filter(Number.isFinite),temp=a.map(x=>+x.temp_c).filter(Number.isFinite),gpuMax=peak?.gpu_util_max??(gpu.length?Math.max(...gpu):null),tempMax=peak?.temp_c_max??(temp.length?Math.max(...temp):null),latest=peak?.latest_t?{t:peak.latest_t}:a[a.length-1],count=totalCount??a.length;
 setText('#gpu-peak',gpuMax==null?'—':fmt(gpuMax,0)+'%');setText('#gpu-temp',tempMax==null?'—':fmt(tempMax,0)+'°');
 const ageS=latest?(Date.now()-Date.parse(latest.t))/1000:Infinity,el=$('#telemetry-fresh'),note='72h window · '+count.toLocaleString()+' raw samples, '+a.length+' chart points. Latest sample '+(latest?age(latest.t):'unknown')+'. ';
 if(ageS<180){el.textContent='LIVE · '+age(latest.t);el.className='pill live';setText('#telemetry-note',note+'This is host telemetry, not rover-side performance.')}
 else if(Number.isFinite(ageS)){el.textContent='STALE · '+age(latest.t);el.className='pill warn';setText('#telemetry-note',note+'Do not interpret the last point as current GPU load.')}
 else{el.textContent='NO SIGNAL';el.className='pill warn';setText('#telemetry-note','No telemetry samples were returned for this window.')}
}
let obsSnapshot=null,obsPipeline=null,obsLoadedAt=0,obsBusy=false;
async function loadSnapshot(){
 const sum=await get('/home'),items=sum.items||[],latest=sum.latestPipeline||null;
 obsSnapshot=sum;obsPipeline=latest;obsLoadedAt=Date.now();
 setText('#connection','API ONLINE');$('#connection').className='signal ok';setText('#updated','UPDATED '+new Date().toLocaleTimeString());
 const sim=!!sum.demo||items.some(x=>x.type==='dataset'&&(x.card?.source==='synthetic'||x.card?.label==='SIM'));setText('#data-mode',sim?'SIMULATION DATA':'PUBLIC REGISTRY DATA');setText('#mode-label',sim?'SIMULATION / PUBLIC DATA':'PUBLIC REGISTRY / AGGREGATES');
 setText('#k-robots',sum.counts?.robot??items.filter(x=>x.type==='robot').length);setText('#k-models',sum.counts?.model??0);setText('#k-data',sum.counts?.dataset??items.filter(x=>x.type==='dataset').length);setText('#k-suites',sum.counts?.suite??0);
 const blocked=renderPipeline(latest);renderTelemetry(sum.telemetry||[],sum.telemetryCount,sum.telemetryPeak);renderCapabilities(items);renderFleet(items.filter(x=>x.type==='robot'));
 const field=Number(sum.fieldCount||0);setText('#field-count',field);setText('#field-boundary',field?(blocked?'FIELD CLAIMS · RELEASE BLOCKED':'FIELD CLAIMS IN REGISTRY'):'FIELD NOT VERIFIED');
 setText('#loop-rover',field?'FIELD CLAIMS PRESENT':'NO FIELD SESSION FEED');setText('#loop-transfer','ARRIVED MARKER REQUIRED');setText('#loop-integrity','SHA-256 / PATH / PROVENANCE');
 setText('#loop-sync','CAPTURE-TIME NOT QUALIFIED');setText('#loop-annotation','BOX QA + DATASET FREEZE OPEN');
 setText('#loop-dgx',(sum.nodesCount||0)+' NODE(S) REPORTING · '+(sum.telemetryCount||0)+' RAW SAMPLES');
 setText('#loop-cloud','GITHUB MAIN → WORKERS BUILDS · D1 · R2 OFF');
 setText('#loop-gate',blocked?'FIELD / RUNTIME GATE BLOCKED':'RELEASE EVIDENCE REQUIRED');
 if(blocked)setText('#field-boundary',field?'FIELD CLAIMS · RELEASE BLOCKED':'FIELD NOT VERIFIED · RELEASE BLOCKED');
}
async function refreshLive(){
 if(!obsPipeline)return;
 try{const live=await get('/runs/'+encodeURIComponent(obsPipeline.id)+'/live');renderPipeline({...obsPipeline,...live});}
 catch(e){/* keep the last complete snapshot; the next heartbeat poll retries */}
}
async function boot(){
 if(obsBusy)return;obsBusy=true;
 try{if(!obsSnapshot||Date.now()-obsLoadedAt>300000)await loadSnapshot();else await refreshLive();}
 catch(e){$('#connection').className='signal bad';setText('#connection','API UNAVAILABLE');setText('#updated','DATA UNAVAILABLE');console.error(e);}
 finally{obsBusy=false;}
}
$('#theme').addEventListener('click',()=>{const r=document.documentElement;r.dataset.theme=r.dataset.theme==='light'?'dark':'light'});boot();setInterval(boot,30000);
