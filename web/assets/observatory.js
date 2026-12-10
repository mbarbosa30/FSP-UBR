'use strict';
const $=s=>document.querySelector(s),esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),fmt=(n,d=1)=>n==null||!Number.isFinite(+n)?'—':(+n).toFixed(d),pct=(n,d=1)=>n==null||!Number.isFinite(+n)?'—':(+n*100).toFixed(d)+'%',age=t=>{const ms=Date.parse(t);if(!Number.isFinite(ms))return 'unknown';const s=Math.max(0,(Date.now()-ms)/1000);return s<90?'just now':s<3600?Math.round(s/60)+'m ago':s<86400?Math.round(s/3600)+'h ago':Math.round(s/86400)+'d ago'};
async function get(path){const r=await fetch('/api'+path,{cache:'no-store'});if(!r.ok)throw Object.assign(new Error('API '+r.status),{status:r.status});return r.json()}function setText(id,v){const n=$(id);if(n)n.textContent=v}
function drawTelemetry(samples) {
  const svg = $('#gpu-chart');
  const end = Date.now(), bin = 30 * 60 * 1000, start = end - 144 * bin;
  const rows = samples.map(sample => ({ ...sample, time: Date.parse(sample.t) }))
    .filter(sample => sample.time >= start && sample.time <= end).sort((a,b) => a.time - b.time);
  const x = t => 37 + (t - start) * 584 / (end - start);
  const y = v => 142 - v * 1.18;
  const grid = [0,25,50,75,100].map(v =>
    `<path d="M37 ${y(v)}H621" stroke="currentColor" opacity=".14"/><text x="0" y="${y(v)+4}">${v}</text>`).join('');
  function trace(key, color) {
    let path = '', dots = '', prevBin = null;
    for (const row of rows) {
      if (!Number.isFinite(row[key])) continue;
      const bucket = Math.floor(row.time / bin);
      path += (prevBin !== null && bucket - prevBin <= 1 ? 'L' : 'M') + x(row.time) + ',' + y(row[key]);
      dots += `<circle cx="${x(row.time)}" cy="${y(row[key])}" r="2" fill="${color}"><title>${new Date(row.time).toISOString()} · ${row[key]}${key === 'temp_c' ? ' °C' : '%'}</title></circle>`;
      prevBin = bucket;
    }
    return `<path d="${path}" fill="none" stroke="${color}" stroke-width="1.8"/>${dots}`;
  }
  const ticks = [0,24,48,72].map(h =>
    `<text x="${x(start+h*3600e3)}" y="170" text-anchor="${h===0?'start':h===72?'end':'middle'}">${h===72?'Now':(72-h)+'h ago'}</text>`).join('');
  svg.innerHTML = grid + ticks + trace('gpu_util','var(--plot)') + trace('temp_c','var(--accent)') +
    (rows.length ? '' : '<text x="320" y="88" text-anchor="middle">No samples in this window</text>');
}
function renderPipeline(run, children){
 if(!run){setText('#pipeline-name','No public pipeline run');setText('#pipeline-stage','NO PIPELINE');setText('#pipeline-status','No run');$('#pipeline-status').className='pill';$('#release-gate').className='gate';setText('#progress-value','—');setText('#progress-stage','');setText('#pipeline-stages','');$('#progress-bar').style.width='0';for(const id of ['#run-id','#run-started','#run-heartbeat','#run-ended'])setText(id,'');setText('#release-gate b','Release');setText('#release-gate p','After training finishes.');setText('#release-gate .gate-mark','·');return false}
 const labels={real_photo:'Photos',musan:'Noise',native_motion:'Motion',render:'World',train:'Training',eval:'Test',export:'Export',audio:'Hearing',deploy:'Package',nav:'Routes',patrol:'Patrol',field_fa:'Field',posted:'Published'};
 const stages=run.summary?.stages||{},entries=Object.entries(stages).filter(([,v])=>v?.status),terminal=entries.filter(([,v])=>['done','skipped'].includes(v.status)).length,p=Number.isFinite(run.live_progress)?Math.max(0,Math.min(1,run.live_progress)):entries.length?terminal/entries.length:null,failedStage=entries.find(([,v])=>v.status==='failed')?.[0],lastDone=entries.filter(([,v])=>v.status==='done').at(-1)?.[0];
 const ageMs=Date.now()-Date.parse(run.last_heartbeat_at), reported=run.live_status || run.status;
 const status=run.status==='done'?'finished':['failed','cancelled'].includes(run.status)?run.status:reported==='running'&&!(ageMs>=0&&ageMs<300e3)?'last reported running':reported||'unknown';
 const stage=status==='failed'?(failedStage?labels[failedStage]||failedStage:'Stopped'):labels[run.live_stage]||labels[lastDone]||'Training';
 const det=(children||[]).find(c=>c&&c.kind==='train'&&(c.live_status==='running'||c.status==='running'));
 const detMap=Number(det?.live_metrics?.['val/map50']);
 const detP=Number(det?.live_progress);
 const epochN=Number.isFinite(Number(run.live_epoch))?Number(run.live_epoch)+1:Number.isFinite(Number(det?.live_epoch))?Number(det.live_epoch)+1:null;
 const training=status==='running'&&(run.live_stage==='train'||!!det);
 const short=String(run.name||run.id||'').replace(/\s*\([^)]*\)\s*$/,'').trim()||run.id;
 const nameEl=$('#pipeline-name');if(nameEl)nameEl.innerHTML='<a href="'+esc('/hub/#/run/'+encodeURIComponent(run.id))+'">'+esc(short)+'</a>';
 setText('#pipeline-stage',stage);setText('#progress-stage',training?(epochN?'Epoch '+epochN+' · val mAP50':'Training'):stage);
 setText('#progress-value',training&&Number.isFinite(detMap)?detMap.toFixed(3):p==null?'—':status==='running'?fmt((Number.isFinite(detP)?detP:p)*100,0)+'%':entries.filter(([,v])=>v.status==='done').length+' done');
 const bar=training&&Number.isFinite(detP)?detP:p;
 $('#progress-bar').style.width=Math.max(0,Math.min(100,(bar||0)*100))+'%';setText('#pipeline-status',status.toUpperCase());
 const tone=status==='running'?'live':(['stalled','failed','cancelled'].includes(status)?'warn':'');$('#pipeline-status').className='pill '+tone;
 const visible=entries.filter(([,v])=>['running','done','failed'].includes(v.status));
 $('#pipeline-stages').innerHTML=(visible.length?visible:entries.filter(([,v])=>v.status==='running')).map(([n,v])=>'<div class="stage '+esc(v.status)+'"><b>'+esc(labels[n]||n)+'</b><small>'+(v.status==='running'?'now':esc(v.status))+'</small></div>').join('');
 const gate = $('#release-gate'), exportState = stages.export?.status, deployState = stages.deploy?.status;
 const blocked = exportState === 'failed' || deployState === 'failed';
 const waiting = !exportState && !deployState;
 gate.className = blocked ? 'gate fail' : 'gate';
 gate.querySelector('.gate-mark').textContent = blocked ? '×' : '·';
 gate.querySelector('b').textContent = blocked ? 'Package stopped' : deployState === 'done' ? 'Package ready' : 'Release';
 gate.querySelector('p').textContent = blocked ? (stages.deploy?.note || stages.export?.note || 'The package step stopped.') : waiting ? 'Comes after training finishes.' : (stages.deploy?.note || stages.export?.note || 'Waiting on the frozen-test comparison.');
 setText('#run-id','RUN '+(run.id||'—'));setText('#run-started','STARTED '+(run.started?age(run.started):'—'));setText('#run-heartbeat','HEARTBEAT '+age(run.last_heartbeat_at));let endedEl=$('#run-ended');if(!endedEl){endedEl=document.createElement('span');endedEl.id='run-ended';const meta=document.querySelector('.run-meta');if(meta)meta.append(endedEl);}endedEl.textContent=run.ended?'ENDED '+age(run.ended):'';return blocked;
}
function renderBars(hbin){const el=$('#height-bars'),keys=Object.keys(hbin||{}).filter(k=>Number.isFinite(hbin[k]?.recall)).sort((a,b)=>parseFloat(a)-parseFloat(b));el.innerHTML=keys.map(k=>{const r=hbin[k].recall;return '<div class="bar-row '+(r<.9?'low':'')+'"><span>'+esc(k)+'</span><div class="bar-track"><i style="width:'+Math.max(0,Math.min(100,r*100))+'%"></i></div><strong>'+fmt(r*100,0)+'%</strong></div>'}).join('') || '<span class="loading">No camera-height breakdown available.</span>'}
function renderClassRecall(recall){const el=$('#class-bars');if(!recall){el.innerHTML='<span class="loading">No class recall breakdown available.</span>';return}const entries=Object.entries(recall).sort((a,b)=>a[1]-b[1]);el.innerHTML=entries.map(([k,v])=>'<div class="bar-row '+(v<.8?'low':'')+'"><span>'+esc(k.replaceAll('_',' '))+'</span><div class="bar-track"><i style="width:'+Math.max(0,Math.min(100,v*100))+'%"></i></div><strong>'+fmt(v*100,0)+'%</strong></div>').join('')}
function renderAudioClasses(e){const el=$('#audio-classes'),by=e?.false_alarms?.by_class||{},entries=Object.entries(by).sort((a,b)=>(b[1].per_hour||0)-(a[1].per_hour||0)).slice(0,6);el.innerHTML=entries.map(([k,v])=>'<div class="signal-bar"><b>'+fmt(v.per_hour,1)+'</b><span>'+esc(k.replaceAll('_',' '))+' false/h</span></div>').join('')}
function renderFleet(robots){const el=$('#fleet'),glyph={wheeled:'⬡',legged:'⌁',multirotor:'✣',fixed:'⊙',humanoid:'◉'};el.innerHTML=(robots||[]).map(x=>{const c=x.card||{},sensors=(c.sensors||[]).map(s=>s.type).filter(Boolean);return '<article class="fleet-card"><div class="fleet-symbol">'+(glyph[c.form]||'◇')+'</div><h3>'+esc(x.name)+'</h3><p>'+esc(x.summary)+'</p><div class="fleet-meta">'+esc((c.form||'PLATFORM').toUpperCase())+' · '+esc([...new Set(sensors)].join(' / ').toUpperCase()||'SENSORS')+'</div></article>'}).join('')||'<div class="loading">No robot cards registered.</div>'}
function renderCapabilities(items){const model=id=>(items||[]).find(x=>x.type==='model'&&x.id===id),vision=model('hj/patrol-det-b-full')?.card?.eval||{},va=vision.indicators||{};setText('#vision-map',fmt(vision.map50,3));setText('#vision-ci',vision.map50_ci95?.map(x=>fmt(x,3)).join(' – ')||'—');setText('#vision-fence',pct((vision.recall||{}).fence_damage));setText('#vision-ece',fmt(va.calibration_error,3));setText('#vision-latency',vision.ms_per_image==null?'—':fmt(vision.ms_per_image,1));setText('#vision-energy',va.joules_per_image==null?'—':fmt(va.joules_per_image,2));setText('#vision-weak',va.worst_condition||'No condition breakdown');renderBars(vision.by_camera?.hbin);renderClassRecall(vision.recall);renderRecallMatrix(vision);const audio=model('hj/audio-seld-crnn')?.card?.eval||{};setText('#audio-f1',fmt(audio.pooled?.macro_f1,3));setText('#audio-recall',pct(audio.pooled?.recall));setText('#audio-doa',audio.doa?.median_deg==null?'—':fmt(audio.doa.median_deg,1)+'°');setText('#audio-false',fmt(audio.false_alarms?.per_hour,1));setText('#audio-weak',audio.false_alarms?.per_hour==null?'False-alarm rate not available':'SIM. '+fmt(audio.false_alarms.per_hour,1)+' false alerts/hour on simulated background at the posted threshold. The hearing gate is 2 per hour, so this is not within budget.');renderAudioClasses(audio);const patrol=model('hj/patrol-policy-r3-camera-radar-lidar-mics-listen')?.card?.eval||{},rule=model('fsp/patrol-ground-station')?.card?.eval||{};setText('#patrol-detect',pct(patrol.detect_rate));setText('#patrol-ci',patrol.detect_ci95?.map(x=>pct(x,1)).join(' – ')||'—');setText('#patrol-ttd',patrol.ttd_median_s==null?'—':fmt(patrol.ttd_median_s,0)+'s');setText('#patrol-stale',pct(patrol.stale_share));setText('#patrol-stuck',fmt(patrol.stuck_per_6h,2));setText('#patrol-false',fmt(patrol.false_alerts_per_h,2));setText('#patrol-weak',patrol.detect_rate==null?'Patrol benchmark not available':'SIM. Learned policy detects '+pct(patrol.detect_rate)+' of intruders'+(rule.detect_rate==null?'':' versus '+pct(rule.detect_rate)+' for the policy already in use')+(patrol.ttd_median_s==null||rule.ttd_median_s==null?'':', median '+fmt(patrol.ttd_median_s,0)+' s versus '+fmt(rule.ttd_median_s,0)+' s')+(patrol.stuck_per_6h==null||rule.stuck_per_6h==null?'':', stuck '+fmt(patrol.stuck_per_6h,2)+' versus '+fmt(rule.stuck_per_6h,2)+' times per 6 h')+'. Detection is not ahead of the policy already in use.');setText('#board-map',fmt(vision.map50,3));setText('#board-alarms',audio.false_alarms?.per_hour==null?'—':fmt(audio.false_alarms.per_hour,1));setText('#board-detect',pct(patrol.detect_rate));setText('#board-detect-note',rule.detect_rate==null?'of the intruders':'the policy catches '+pct(rule.detect_rate));setText('#board-ttd',patrol.ttd_median_s==null?'—':fmt(patrol.ttd_median_s,0)+'s');setText('#board-ttd-note',rule.ttd_median_s==null?'median seconds':'the policy takes '+fmt(rule.ttd_median_s,0)+' s');const gate=$('#board-gate');if(gate){gate.replaceChildren();if(audio.false_alarms?.per_hour>0){const mark=document.createElement('b');mark.style.left=Math.max(0,Math.min(100,200/audio.false_alarms.per_hour))+'%';gate.appendChild(mark)}}const mapBar=$('#board-map-bar');if(mapBar){mapBar.replaceChildren();if(Number.isFinite(vision.map50)){const fill=document.createElement('b');fill.style.width=Math.max(0,Math.min(100,vision.map50*100))+'%';mapBar.appendChild(fill)}}const ring=$('#board-ring');if(ring){const c=94.2;ring.style.strokeDasharray=String(c);ring.style.strokeDashoffset=String(Number.isFinite(patrol.detect_rate)?c*(1-Math.max(0,Math.min(1,patrol.detect_rate))):c)}}
function renderTelemetry(samples, stats) {
  drawTelemetry(samples);
  const peak = key => {
    const values = samples.map(row => row[key]).filter(Number.isFinite);
    return values.length ? Math.max(...values) : null;
  };
  const ageStats = Date.now()-Date.parse(stats?.latest);
  const inWindow = ageStats >= 0 && ageStats <= 72*3600e3;
  const gpu = inWindow && Number.isFinite(stats.peak_gpu) ? stats.peak_gpu : peak('gpu_util');
  const temp = inWindow && Number.isFinite(stats.peak_temp) ? stats.peak_temp : peak('temp_c');
  setText('#gpu-peak', gpu == null ? '—' : fmt(gpu,0)+'%');
  setText('#gpu-temp', temp == null ? '—' : fmt(temp,0)+'°C');
  const latest = stats?.latest ?? samples.at(-1)?.t;
  const seconds = (Date.now() - Date.parse(latest)) / 1000;
  setText('#telemetry-fresh', Number.isFinite(seconds) && seconds >= 0 ? (seconds < 180 ? 'Recent' : 'Stale') + ' · ' + age(latest) : 'No dated signal');
  const source = document.createElement('a');source.href='/api/observatory';source.textContent='Observatory source ↗';
  $('#telemetry-note').replaceChildren(source,` · 72-hour host window · N raw samples: ${stats?.raw_count ?? 'unavailable'} · latest sample: ${Number.isFinite(seconds) ? latest : 'unavailable'}. Gaps indicate missing observations.`);
}

function drawLearningChart(id,values,color,min,max){
 const el=$(id);if(!el)return;
 const a=(values||[]).map(v=>v==null?NaN:Number(v)).filter(Number.isFinite);
 if(a.length<2){el.innerHTML='<div class="learning-empty">Not enough checkpoint samples yet</div>';return}
 let lo=min==null?Math.min(...a):min,hi=max==null?Math.max(...a):max;if(hi-lo<.00001){hi+=1;lo-=1}
 const w=600,h=124,l=30,r=10,t=10,b=22,x=i=>l+i*(w-l-r)/(a.length-1),y=v=>t+(hi-v)*(h-t-b)/(hi-lo);
 const pts=a.map((v,i)=>x(i).toFixed(1)+','+y(v).toFixed(1)).join(' ');
 let grid='';for(let i=0;i<3;i++){const v=lo+(hi-lo)*i/2,yy=y(v);grid+='<line x1="'+l+'" y1="'+yy+'" x2="'+(w-r)+'" y2="'+yy+'" stroke="currentColor" opacity=".12"/><text x="1" y="'+(yy+3)+'">'+fmt(v,2)+'</text>'}
 el.innerHTML='<svg viewBox="0 0 '+w+' '+h+'" role="img" aria-label="Training checkpoint metric history">'+grid+'<polyline points="'+pts+'" fill="none" stroke="'+color+'" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/><circle cx="'+x(a.length-1)+'" cy="'+y(a[a.length-1])+'" r="4" fill="'+color+'"/><text x="'+l+'" y="'+(h-3)+'">EARLIER</text><text x="'+(w-r)+'" y="'+(h-3)+'" text-anchor="end">LATEST</text></svg>';
}
function renderLearning(sum){
 const pipeline=sum.pipeline||{},links=pipeline.summary?.links||{},children=sum.children||[];
 const findRun=id=>children.find(x=>x.id===id),patrol=findRun(links.patrol_run),navRun=findRun(links.nav_run);
 const live={...(patrol?.live_metrics||{}),...(pipeline.live_metrics||{})},id=links.patrol_run||patrol?.id,series=sum.metrics?.[id]||{};
 const values=k=>(series[k]||[]).map(x=>Array.isArray(x)?x[1]:x.value);
 setText('#learn-detect-value',pct(live.detect_rate));setText('#learn-stale-value',pct(live.stale_share));setText('#learn-ttd-value',live.ttd_median_s==null?'—':fmt(live.ttd_median_s,0)+' s');setText('#learn-false-value',live.false_alerts_per_h==null?'—':fmt(live.false_alerts_per_h,2)+'/h');setText('#learn-reward-value',fmt(live.reward,2));
 drawLearningChart('#learn-detect',values('detect_rate'),'#9ed6b7',0,1);
 drawLearningChart('#learn-stale',values('stale_share'),'#e6b66e',0,1);
 drawLearningChart('#learn-ttd',values('ttd_median_s'),'#8fb7d2',0,600);
 drawLearningChart('#learn-false',values('false_alerts_per_h'),'#e77b70',0,5);
 drawLearningChart('#learn-reward',values('reward'),'#f36a3d',null,null);
 const nav=navRun?.summary?.navigation?.planners,curve=navRun?.summary?.navigation?.curve||[],learned=nav?.learned,shortest=nav?.shortest;
 setText('#learn-nav-value',learned?pct(learned.regret_mean,1):'—');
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

async function refreshFieldPulse() {
  const panel = $('#field-pulse');
  try {
    const field = await get('/field/status');
    if (!field || field.demo) throw Error('No recorded field status');
    document.dispatchEvent(new CustomEvent('fsp:field-status',{detail:field}));
    panel.replaceChildren();
    const indicators = [['Reported in receiver window', field.rovers_reporting], ['Queued in last reports', field.pending_uploads],
      ['Checked sessions',field.sessions_checked], ['Hash-verified sessions',field.verified_sessions]];
    for (const [label, value] of indicators) {
      const item = document.createElement('div'), title = document.createElement('span'), count = document.createElement('strong');
      item.className = 'measure';
      title.textContent = label;
      count.textContent = Number.isFinite(value) ? value.toLocaleString() : '—';
      item.append(title,count);
      panel.append(item);
    }
    const note = document.createElement('p');
    note.className = 'note';
    const source=document.createElement('a');source.href='/api/field/status';source.textContent='Receiver snapshot ↗';
    note.append(source,' · '+(field.latest_report_at ? 'Last recorded report '+field.latest_report_at+' · ' + age(field.latest_report_at) : 'Report timestamp unavailable') +
      ' · Last package status: ' + (field.shadow_release_status || 'unavailable') + '. Not a current device connection.');
    panel.append(note);
  } catch (error) {
    document.dispatchEvent(new CustomEvent('fsp:field-status',{detail:null}));
    panel.textContent = error.status === 404 ? 'Field status is private.' : 'Field receiver status unavailable.';
  }
  setTimeout(refreshFieldPulse, 30000);
}
refreshFieldPulse();

function connectionLabel(sum) {
  // API reachability alone says nothing about the data behind it: the
  // observatory can answer while its telemetry is a day old.
  if (sum.demo) return 'Demo data';
  const latest = sum.telemetry_stats?.latest ?? sum.telemetry?.at(-1)?.t;
  const ms = latest ? Date.parse(latest) : NaN;
  if (!Number.isFinite(ms)) return 'API online · telemetry unknown';
  if (ms > Date.now()) return 'API online · telemetry clock ahead';
  return Date.now() - ms < 180000 ? 'API online · telemetry live' : 'API online · telemetry stale ' + age(latest);
}
function renderSnapshot(sum) {
    const items = Array.isArray(sum.items) ? sum.items : [];
    setText('#run-count', sum.run_count?.toLocaleString() ?? '—');
    setText('#metric-count', sum.metric_count?.toLocaleString() ?? '—');
    setText('#k-robots', sum.counts?.robot ?? '—');
    setText('#k-models', sum.counts?.model ?? '—');
    const blocked = renderPipeline(sum.pipeline, sum.children);
    const samples = (Array.isArray(sum.telemetry) ? sum.telemetry : []).filter(v => {
      const age = Date.now()-Date.parse(v?.t);
      return age >= 0 && age <= 72*3600e3;
    }).sort((a,b)=>Date.parse(a.t)-Date.parse(b.t));
    renderTelemetry(samples, sum.telemetry_stats);
    renderCapabilities(items);
    for (const [anchor,id,context] of [
      ['vision-map','hj/patrol-det-b-full',e=>`N images: ${e.images ?? 'unavailable'} · resolution: ${e.resolution ?? 'unavailable'} px · scorer: ${e.scorer_version ?? 'unavailable'}`],
      ['audio-f1','hj/audio-seld-crnn',e=>`N direction estimates: ${e.doa?.n ?? 'unavailable'} · background audio: ${e.false_alarms?.hours ?? 'unavailable'} h · pooled N unavailable`],
      ['patrol-detect','hj/patrol-policy-r3-camera-radar-lidar-mics-listen',e=>`N simulated intruders: ${e.intruders ?? 'unavailable'}`]
    ]) {
      const m = items.find(i=>i.type==='model' && i.id===id);
      let note = document.getElementById(anchor+'-source');
      if (!note) {
        note=document.createElement('p'); note.id=anchor+'-source';note.className='note';
        document.getElementById(anchor).closest('.grid').after(note);
      }
      if (!m) { note.textContent='Model source, sample count and timestamp unavailable.';continue; }
      const a=document.createElement('a');a.href='/hub/#/item/model/'+encodeURIComponent(id);a.textContent='Source model card ↗';
      note.replaceChildren(a,` · ${m.card?.label || m.card?.source || 'conditions unavailable'} · ${context(m.card?.eval || {})} · card updated: ${m.updated || 'unavailable'}.`);
    }
    renderLearning(sum);
    renderFleet(items.filter(x => x.type === 'robot'));
    setText('#loop-rover', sum.field_claims == null ? 'Field inventory unavailable' : sum.field_claims ? 'FIELD claims published' : 'Awaiting public FIELD evidence');
    setText('#loop-dgx', (sum.run_count ?? '—') + ' runs in registry');
    setText('#loop-gate', blocked ? 'Qualification pending' : 'Hardware evidence required');
    document.dispatchEvent(new CustomEvent('fsp:evidence',{detail:sum}));
}
async function boot() {
  try {
    const sum = await get('/observatory');
    if (!sum || typeof sum!=='object' || Array.isArray(sum)) throw Error('Invalid observatory response');
    renderSnapshot(sum.demo ? {demo:true} : sum);
    setText('#connection', connectionLabel(sum));
    setText('#updated', 'Response received ' + new Date().toLocaleTimeString());
  } catch (error) {
    renderSnapshot({});
    setText('#connection','API unavailable');
    setText('#updated','No current response');
    setText('#detector-chart','Training measurements unavailable.');
    setText('#pipeline-name','Pipeline unavailable');
    setText('#pipeline-status','Unavailable');
    setText('#telemetry-fresh','Unavailable');
    console.error(error);
  }
  setTimeout(boot, 30000);
}
boot();

function renderRecallMatrix(v){
 const el=document.querySelector('#class-bars');if(!el)return;
 const rows=Object.entries(v.recall||{}).filter(([,n])=>n!=null&&Number.isFinite(+n)).sort((a,b)=>a[1]-b[1]);if(!rows.length)return;
 el.innerHTML='<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(100px,1fr));gap:4px">'+rows.map(([k,n])=>{const p=Math.max(0,Math.min(1,+n));return '<div style="padding:12px 8px;min-height:75px;background:rgba('+(p<.8?'239,120,62':'158,214,183')+','+(.08+p*.23)+');border-bottom:2px solid '+(p<.8?'#ef783e':'#9ed6b7')+'"><strong style="font-size:23px">'+pct(p,0)+'</strong><div style="font-size:10px;overflow-wrap:anywhere">'+esc(k.replaceAll('_',' '))+'</div></div>'}).join('')+'</div>';
}
