const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
const state={world:[],fleet:[],memory:[],assurance:[],runs:[],samples:[],nodes:[],demo:false};
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const stamp=s=>s?new Date(s).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'}):'—';
const tag=e=>'<span class="tag '+(['FIELD','QUALIFIED'].includes(e)?'field':'')+'">'+esc(e||'SIM')+'</span>';
function switchView(name){$$('[data-view]').forEach(b=>b.classList.toggle('active',b.dataset.view===name));$$('.view').forEach(v=>v.classList.toggle('active',v.id==='view-'+name));location.hash=name;}
function dateMs(x){const t=x?.t;return typeof t==='number'?(t<1e12?t*1000:t):Date.parse(t||'')||0;}
function chart(el,rows,key,unit,maxValue){
 const valid=rows.filter(x=>x[key]!=null&&x[key]!==''&&Number.isFinite(Number(x[key]))&&dateMs(x)>0).sort((a,b)=>dateMs(a)-dateMs(b));
 if(!valid.length){el.innerHTML='<div class="chart-empty">No telemetry in this window</div>';return}
 const W=720,H=190,L=8,R=8,T=10,B=25,innerW=W-L-R,innerH=H-T-B;
 const vals=valid.map(x=>Number(x[key])),max=maxValue||Math.max(1,...vals)*1.12,min=0;
 const pts=vals.map((v,i)=>[L+(valid.length===1?innerW/2:i*innerW/(valid.length-1)),T+innerH-(v-min)/(max-min)*innerH]);
 const d=pts.map((p,i)=>(i?'L':'M')+p[0].toFixed(1)+' '+p[1].toFixed(1)).join(' ');
 const grid=[0,.25,.5,.75,1].map(q=>'<line x1="'+L+'" x2="'+(W-R)+'" y1="'+(T+innerH*q)+'" y2="'+(T+innerH*q)+'" class="gridline"/>').join('');
 const last=valid[valid.length-1],first=valid[0];
 const labels='<text x="'+L+'" y="'+(H-5)+'" class="axis">'+esc(new Date(dateMs(first)).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'}))+'</text><text x="'+(W-R)+'" y="'+(H-5)+'" text-anchor="end" class="axis">'+esc(new Date(dateMs(last)).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'}))+'</text>';
 el.innerHTML='<svg viewBox="0 0 '+W+' '+H+'" role="img" aria-label="'+esc(key)+' over time">'+grid+'<path d="'+d+'" class="trace"/><circle cx="'+pts[pts.length-1][0]+'" cy="'+pts[pts.length-1][1]+'" r="3.5" class="trace-dot"/>'+labels+'</svg>';
}
function setMetric(id,value,suffix,dp=0){$(id).textContent=value==null?'—':Number(value).toFixed(dp)+(suffix||'');}
function renderTelemetry(){
 const rows=state.samples,latest=rows.slice().sort((a,b)=>dateMs(a)-dateMs(b)).at(-1)||{};
 setMetric('#gpu-value',latest.gpu_util,'%');setMetric('#memory-value',latest.mem_gb,'',1);setMetric('#power-value',latest.power_w,'');setMetric('#temp-value',latest.temp_c,'');
 $('#gpu-latest').textContent=latest.gpu_util==null?'—':Number(latest.gpu_util).toFixed(0)+'%';
 $('#mem-latest').textContent=latest.mem_gb==null?'—':Number(latest.mem_gb).toFixed(1)+' GB';
 $('#temp-latest').textContent=latest.temp_c==null?'—':Number(latest.temp_c).toFixed(0)+'°';
 chart($('#gpu-chart'),rows,'gpu_util','%',100);
 chart($('#mem-chart'),rows,'mem_gb','GB');
 chart($('#temp-chart'),rows,'temp_c','°C');
 const meta=$('#telemetry-meta');
 if(!rows.length){meta.textContent='NO TELEMETRY';meta.classList.remove('stale');return;}
 const ageMinutes=Math.max(0,Math.floor((Date.now()-dateMs(latest))/60000));
 const ageLabel=ageMinutes>=60?Math.floor(ageMinutes/60)+'H '+(ageMinutes%60)+'M':ageMinutes+'M';
 const lastUtc=new Date(dateMs(latest)).toISOString().slice(11,16)+'Z';
 const stale=ageMinutes>30;
 meta.textContent=rows.length+' SAMPLES · '+(stale?'STALE ':'FRESH ')+ageLabel+' · '+lastUtc;
 meta.classList.toggle('stale',stale);
}
function empty(text){return '<div class="empty">'+esc(text)+'</div>'}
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
 const el=$('#run-list'),runs=state.runs;
 $('#count-runs').textContent=runs.length+' RUNS';
 const running=runs.filter(x=>x.status==='running').length,done=runs.filter(x=>x.status==='done').length;
 $('#run-summary').innerHTML='<div><b>'+runs.length+'</b><span>PUBLIC RUNS</span></div><div><b>'+running+'</b><span>RUNNING</span></div><div><b>'+done+'</b><span>COMPLETED</span></div>';
 el.innerHTML=runs.length?runs.slice(0,16).map(x=>{
  const label=x.config?.label||x.summary?.label||x.config?.source||x.summary?.source||'SIM';
  return '<article class="record"><div class="record-top"><span>'+esc((x.kind||'run').toUpperCase())+' / '+esc((x.status||'').toUpperCase())+'</span>'+tag(label)+'</div><h3>'+esc(x.name)+'</h3><p>'+esc(x.id)+' · '+stamp(x.started)+'</p><div class="record-foot"><span>'+esc(x.model_id||'MODEL —')+'</span><span>'+esc(x.node||'—')+'</span></div></article>';
 }).join(''):empty('No public runs.');
}
function renderAssurance(){
 $('#assurance-list').innerHTML=state.assurance.length?state.assurance.map(x=>'<article class="record"><div class="record-top"><span>'+esc(x.suite_id)+' / '+esc(x.scenario_id)+'</span>'+tag(x.evidence_class)+'</div><h3>'+esc(x.policy_id)+' vs '+esc(x.baseline_id)+'</h3><p>'+esc(x.gate_verdict)+' · '+esc(x.evaluator_version)+'</p><div class="record-foot"><span>RELEASE ELIGIBLE</span><b>NO</b></div></article>').join(''):empty('No mission-level evaluations published.');
}
async function get(path){const r=await fetch(path,{headers:{accept:'application/json'},cache:'no-store'});if(!r.ok)throw new Error(path+' returned '+r.status);return r.json();}
async function load(){
 const b=$('#refresh');b.disabled=true;$('#connection').innerHTML='<i></i> SYNCING';
 try{
  const [w,f,m,a,r,t]=await Promise.all([get('/api/world?limit=100'),get('/api/fleet/capabilities'),get('/api/memory?limit=100'),get('/api/assurance?limit=100'),get('/api/runs'),get('/api/telemetry?hours=24')]);
  state.world=w.snapshots||[];state.fleet=f.profiles||[];state.memory=m.memories||[];state.assurance=a.evaluations||[];state.runs=r.runs||[];state.samples=t.samples||[];state.nodes=t.nodes||[];
  state.demo=[w,f,m,a,r,t].some(x=>x.demo);
  renderTelemetry();renderWorld();renderFleet();renderMemory();renderRuns();renderAssurance();
  $('#boundary').textContent='FIELD SEALED';
  $('#source-note').textContent='PUBLIC PROJECTION · FIELD RECORDS PRIVATE';
  $('#connection').innerHTML='<i></i> API ONLINE';
  $('#updated').textContent='API SYNCED '+new Date().toLocaleTimeString(undefined,{hour:'2-digit',minute:'2-digit'});
 }catch(e){$('#connection').innerHTML='<i class="error"></i> API ERROR';$('#source-note').textContent=e.message;}
 finally{b.disabled=false;}
}
$$('[data-view]').forEach(b=>b.addEventListener('click',()=>switchView(b.dataset.view)));
$('#refresh').addEventListener('click',load);
const start=location.hash.slice(1);if(['world','fleet','memory','experiments','assurance'].includes(start))switchView(start);
load();setInterval(()=>{if(!document.hidden)load()},60000);
