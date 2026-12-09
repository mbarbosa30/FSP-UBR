'use strict';

function showWorkspace() {
  const links = [...document.querySelectorAll('[data-view]')];
  const view = links.find(link => link.hash === location.hash)?.dataset.view || 'overview';
  for (const link of links) {
    if (link.dataset.view === view) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  for (const panel of document.querySelectorAll('[data-workspace]')) {
    panel.hidden = panel.dataset.workspace !== view;
  }
}
showWorkspace();
window.addEventListener('hashchange', () => {
  showWorkspace();
  if (location.hash !== '#main') window.scrollTo(0, 0);
});

const hardwarePhotos = {
  exterior: ['Black four-wheeled UBR rover on rocky ground', 'Exterior', 'Four-wheel platform · exterior view'],
  chassis: ['Open UBR rover with four wheels and exposed circuit boards and wiring', 'Open chassis', 'Electronics bay · overhead view']
};
for (const button of document.querySelectorAll('[data-photo]')) {
  button.addEventListener('click', () => {
    const key = button.dataset.photo;
    const [alt, title, caption] = hardwarePhotos[key];
    const image = document.querySelector('#rover-photo');
    image.src = '/img/ubr-' + key + '.webp';
    image.alt = alt;
    image.parentElement.classList.toggle('chassis', key === 'chassis');
    document.querySelector('#photo-tag').textContent = 'UBR / ' + title;
    document.querySelector('#photo-caption').textContent = caption;
    for (const option of document.querySelectorAll('[data-photo]')) {
      option.setAttribute('aria-pressed', String(option === button));
    }
  });
}

(() => {
const el=document.querySelector('#resolution-plot');if(!el)return;const data=[{res:'640 ONNX CPU',map:91.87,recall:95.43,ms:198.5},{res:'640 PyTorch GPU',map:91.82,recall:95.43,ms:9.7}];el.innerHTML='<p class="mono">Historical DGX backend comparison · 304 synthetic test images · same checkpoint</p><div style="display:flex;gap:12px"><button type="button" data-metric="map">mAP50</button><button type="button" data-metric="recall">Recall</button></div><svg viewBox="0 0 640 260" role="img" aria-label="Resolution accuracy versus host latency"></svg><p class="mono">Host latency is not rover latency. No field qualification implied.</p>';function draw(key){const svg=el.querySelector('svg'),x=v=>60+v*2.35,y=v=>210-(v-60)*4;svg.innerHTML=[60,70,80,90,100].map(v=>'<path d="M60 '+y(v)+'H600" stroke="currentColor" opacity=".15"/><text x="8" y="'+(y(v)+4)+'" fill="currentColor" font-size="12">'+v+'%</text>').join('')+[0,50,100,150,200].map(v=>'<text x="'+x(v)+'" y="235" fill="currentColor" font-size="12">'+v+' ms</text>').join('')+data.map(d=>'<circle cx="'+x(d.ms)+'" cy="'+y(d[key])+'" r="7" fill="#ff642b"/><text x="'+(Math.min(390,x(d.ms)+12))+'" y="'+(y(d[key])-10)+'" fill="currentColor" font-size="14">'+d.res+' · '+d[key].toFixed(2)+'%</text>').join('');el.querySelectorAll('[data-metric]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.metric===key)))}el.querySelectorAll('[data-metric]').forEach(b=>b.addEventListener('click',()=>draw(b.dataset.metric)));draw('map');})();

/* Checkpoint phase space: pair only observations with identical recorded steps. */
document.addEventListener('fsp:evidence',({detail:sum})=>{
 const host=document.querySelector('[data-workspace="learning"] .learning-section');if(!host)return;
 let el=document.querySelector('#policy-phase');if(!el){el=document.createElement('section');el.id='policy-phase';el.style.cssText='margin:32px 0;padding:24px 0;border-top:1px solid #7775';host.prepend(el)}
 const id=sum.pipeline?.summary?.links?.patrol_run,series=sum.metrics?.[id]||{};
 const keyed=k=>new Map((series[k]||[]).flatMap(p=>{const step=Array.isArray(p)?p[0]:p.step,value=Array.isArray(p)?p[1]:p.value;return step!=null&&value!=null&&Number.isFinite(+step)&&Number.isFinite(+value)?[[+step,+value]]:[]}));
 const detect=keyed('detect_rate'),stale=keyed('stale_share'),points=[...detect].filter(([k,v])=>stale.has(k)&&v>=0&&v<=1&&stale.get(k)>=0&&stale.get(k)<=1).sort((a,b)=>a[0]-b[0]);
 el.innerHTML='<div class="eyebrow">SIM / CHECKPOINT PHASE SPACE</div><h2>Detection vs. coverage.</h2><p class="mono">Upper left is better · paired recorded steps only</p>';
 if(!points.length){el.insertAdjacentHTML('beforeend','<p>No matched checkpoint observations available.</p>');return}
 const x=k=>70+stale.get(k)*500,y=v=>280-v*240;
 const grid=[0,.25,.5,.75,1].map(v=>'<path d="M70 '+y(v)+'H570 M'+(70+v*500)+' 40V280" stroke="currentColor" opacity=".12"/><text x="12" y="'+(y(v)+4)+'" fill="currentColor" font-size="11">'+v*100+'%</text><text x="'+(70+v*500)+'" y="302" text-anchor="middle" fill="currentColor" font-size="11">'+v*100+'%</text>').join('');
 const dots=points.map(([k,v],i)=>'<circle tabindex="0" cx="'+x(k)+'" cy="'+y(v)+'" r="'+(i===points.length-1?6:3)+'" fill="'+(i===points.length-1?'#ff642b':'#9ed6b7')+'" opacity="'+(.25+.75*(i+1)/points.length)+'"><title>Step '+k+' · detection '+(v*100).toFixed(1)+'% · stale '+(stale.get(k)*100).toFixed(1)+'%</title></circle>').join('');
 el.insertAdjacentHTML('beforeend','<svg style="width:100%;max-height:430px" viewBox="0 0 640 330" role="img" aria-label="Detection rate versus stale perimeter share by checkpoint">'+grid+'<polyline points="'+points.map(([k,v])=>x(k)+','+y(v)).join(' ')+'" fill="none" stroke="#9ed6b7" opacity=".4"/>'+dots+'<text x="320" y="325" text-anchor="middle" fill="currentColor" font-size="12">STALE PERIMETER SHARE →</text></svg><p class="mono">'+points.length+' paired checkpoints · orange = latest · training diagnostics, not held-out evaluation</p>');
});

document.addEventListener('fsp:evidence',({detail:sum})=>{
 const host=document.querySelector('[data-workspace="evidence"]');if(!host)return;
 let el=document.querySelector('#registry-flow');if(!el){el=document.createElement('section');el.id='registry-flow';el.className='section';host.prepend(el)}
 const types=['robot','twin','scenario','dataset','model','suite'],labels=['Robot archetypes','Digital twins','Scenarios','Datasets','Models','Evaluation suites'],counts=types.map(t=>sum.counts?.[t]??(sum.items||[]).filter(i=>i.type===t).length),max=Math.max(1,...counts);
 el.innerHTML='<svg viewBox="0 0 640 340" style="width:100%;max-height:350px" role="img" aria-label="Public registry counts by evidence type">'+counts.map((n,i)=>'<text x="12" y="'+(35+i*55)+'" fill="currentColor" font-size="13">'+labels[i]+'</text><rect x="160" y="'+(16+i*55)+'" width="420" height="28" fill="currentColor" opacity=".06"/><rect x="160" y="'+(16+i*55)+'" width="'+(420*n/max)+'" height="28" fill="'+(i===4?'var(--accent)':'var(--plot)')+'" opacity=".8"/><text x="620" y="'+(35+i*55)+'" text-anchor="end" fill="currentColor" font-size="16">'+n+'</text>').join('')+'</svg><p class="mono">Inventory counts, not verified lineage links. Public FIELD claims: '+Number(sum.field_claims??0)+'</p>';
});

document.addEventListener('fsp:evidence',({detail:sum})=>{
 const host=document.querySelector('[data-workspace="fleet"]');if(!host)return;
 let el=document.querySelector('#sensor-matrix');if(!el){el=document.createElement('section');el.id='sensor-matrix';el.className='section';host.prepend(el)}
 const robots=(sum.items||[]).filter(i=>i.type==='robot'),sensors=r=>new Set((Array.isArray(r.card?.sensors)?r.card.sensors:[]).map(s=>s?.type).filter(t=>typeof t==='string')),types=[...new Set(robots.flatMap(r=>[...sensors(r)]))].sort();
 const safe=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 el.innerHTML='<div class="eyebrow">REGISTRY / DECLARED HARDWARE</div><h2>Sensor topology.</h2><p class="mono">Declared sensor types · not installation or operational verification</p>';
 if(!robots.length||!types.length){el.insertAdjacentHTML('beforeend','<p>No sensor declarations available.</p>');return}
 el.insertAdjacentHTML('beforeend','<div style="overflow:auto"><table style="width:100%;border-collapse:collapse;font-size:12px"><thead><tr><th scope="col" style="text-align:left;padding:12px">Platform</th>'+types.map(t=>'<th scope="col" style="padding:12px;font-weight:400">'+safe(t)+'</th>').join('')+'</tr></thead><tbody>'+robots.map(r=>'<tr style="border-top:1px solid #7775"><th scope="row" style="text-align:left;padding:12px;font-weight:500">'+safe(r.name||r.id)+'</th>'+types.map(t=>'<td style="text-align:center;padding:12px" aria-label="'+(sensors(r).has(t)?'Declared':'Not declared')+'"><span aria-hidden="true" style="display:inline-block;width:12px;height:12px;border:1px solid #7778;background:'+(sensors(r).has(t)?'#9ed6b7':'transparent')+'"></span></td>').join('')+'</tr>').join('')+'</tbody></table></div><p class="mono">Filled = declared · outline = not declared (not necessarily absent)</p>');
});

const detectorMetrics = [
  { key: 'val/map50', label: 'Validation mAP50', fraction: true },
  { key: 'val/map', label: 'Validation mAP', fraction: true },
  { key: 'train/loss', label: 'Training loss', fraction: false }
];
let detectorKey = detectorMetrics[0].key;
let latestEvidence;

function renderDetector(sum) {
  const host = document.querySelector('#detector-chart');
  const id = sum.pipeline?.summary?.links?.detector_run;
  const run = sum.children?.find(child => child.id === id);
  const link = document.querySelector('#detector-link');
  link.hidden = !run;
  if (!run) {
    host.textContent = 'This pipeline has no linked detector run.';
    return;
  }
  link.href = '/hub/#/run/' + encodeURIComponent(id);
  const metric = detectorMetrics.find(item => item.key === detectorKey);
  const format = value => value == null ? '—' : metric.fraction ? pct(value, 2) : fmt(value, 3);
  const series = (sum.metrics?.[id]?.[metric.key] || []).filter(([x,y]) => Number.isFinite(x) && Number.isFinite(y));
  const last = series.at(-1);
  host.innerHTML = '<div class="measure"><span></span><strong></strong></div>' +
    '<div class="metric-selector" role="group" aria-label="Detector measurement"></div><div class="curve"></div><p class="note"></p>';
  host.querySelector('.measure span').textContent = metric.label;
  host.querySelector('.measure strong').textContent = format(last?.[1] ?? run.live_metrics?.[metric.key]);
  for (const item of detectorMetrics) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.detector = item.key;
    button.textContent = item.label;
    button.setAttribute('aria-pressed', String(item.key === detectorKey));
    host.querySelector('.metric-selector').append(button);
  }
  host.querySelector('.note').textContent = run.name + ' · ' + (last ? 'Latest recorded step ' + last[0] : 'Awaiting recorded steps');
  if (!series.length) return;
  const firstStep = series[0][0], lastStep = last[0];
  const values = series.map(point => point[1]);
  const low = metric.fraction ? 0 : Math.min(0,...values), high = metric.fraction ? 1 : Math.max(1,...values);
  const x = step => 68 + (step - firstStep) * 794 / Math.max(1,lastStep-firstStep);
  const y = value => 160 - (value-low) * 138 / (high-low);
  const grid = [low,(low+high)/2,high].map(v =>
    `<path d="M68 ${y(v)}H862" stroke="currentColor" opacity=".16"/><text x="0" y="${y(v)+4}">${format(v)}</text>`).join('');
  const points = series.map(([step,v]) => x(step)+','+y(v)).join(' ');
  const dots = series.map(([step,v]) =>
    `<circle cx="${x(step)}" cy="${y(v)}" r="3" fill="var(--accent)"><title>Step ${step} · ${format(v)}</title></circle>`).join('');
  host.querySelector('.curve').innerHTML = `<svg viewBox="0 0 880 192" role="img" aria-label="${metric.label} by recorded step">${grid}
    <polyline points="${points}" fill="none" stroke="var(--accent)" stroke-width="2"/>${dots}
    <text x="68" y="185">Step ${firstStep}</text>${lastStep !== firstStep ? '<text x="862" y="185" text-anchor="end">Step '+lastStep+'</text>' : ''}</svg>`;
}
document.addEventListener('fsp:evidence', event => {
  latestEvidence = event.detail;
  const focusKey = document.activeElement?.dataset.detector;
  renderDetector(latestEvidence);
  if (focusKey) document.querySelector('[data-detector="' + focusKey + '"]')?.focus({preventScroll:true});
});
document.querySelector('#detector-chart').addEventListener('click', event => {
  const button = event.target.closest('[data-detector]');
  if (!button || !latestEvidence) return;
  detectorKey = button.dataset.detector;
  renderDetector(latestEvidence);
  document.querySelector('[data-detector="' + detectorKey + '"]').focus({preventScroll:true});
});

const sceneNotes = {
  rgb: 'Visible-light render of the substation twin.',
  thermal: 'Simulated thermal intensity across the substation.',
  lidar: 'Simulated laser returns at the substation.'
};
for (const button of document.querySelectorAll('[data-sensor]')) {
  button.addEventListener('click', () => {
    const key = button.dataset.sensor;
    const image = document.querySelector('#scene-image');
    image.src = '/img/sub-' + key + '.jpg';
    image.alt = sceneNotes[key];
    document.querySelector('#scene-note').textContent = sceneNotes[key];
    for (const option of document.querySelectorAll('[data-sensor]')) {
      option.setAttribute('aria-pressed', String(option === button));
    }
  });
}

document.addEventListener('fsp:evidence', ({ detail: sum }) => {
  const panel = document.querySelector('#validation-preview');
  const id = sum.pipeline?.summary?.links?.detector_run;
  const series = (sum.metrics?.[id]?.['val/map50'] || []).filter(([step,v]) => Number.isFinite(step) && Number.isFinite(v));
  panel.hidden = !series.length;
  if (!series.length) return;
  const [lastStep, latest] = series.at(-1);
  panel.querySelector('strong').textContent = pct(latest, 1);
  const values = series.map(point => point[1]);
  const low = Math.min(...values), high = Math.max(...values);
  const x = step => 2 + 76 * (step - series[0][0]) / Math.max(1,lastStep - series[0][0]);
  const y = value => high === low ? 14 : 24 - 20 * (value - low) / (high - low);
  const points = series.map(([step,v]) => x(step)+','+y(v)).join(' ');
  panel.querySelector('svg').innerHTML = `<polyline points="${points}" fill="none" stroke="var(--plot)" stroke-width="2"/><circle cx="${x(lastStep)}" cy="${y(latest)}" r="2" fill="var(--plot)"/>`;
});
