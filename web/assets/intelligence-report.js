'use strict';
/* The route is a drawing. The instruments below it only render stored results. */
(() => {
  const el = id => document.getElementById(id);
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const stamp = s => typeof s === 'string' && Number.isFinite(Date.parse(s)) ? new Date(s).toISOString() : 'unavailable';
  const count = v => Number.isSafeInteger(v) && v >= 0;
  const runUrl = id => '/hub/#/run/' + encodeURIComponent(id);
  const pct = v => Number.isFinite(v) && v >= 0 && v <= 1 ? `${(v * 100).toFixed(1)}%` : 'unavailable';

  function mountMap() {
    const host = el('hero-tactical-map');
    const nodes = [
      [120,286,'Entry',''],
      [230,196,'Courtyard',''],
      [352,246,'Boundary',''],
      [448,154,'Overlook','']
    ];
    const path = nodes.map(([x,y],i) => `${i ? 'L' : 'M'}${x} ${y}`).join(' ');
    host.innerHTML = `<div class="map-drawing">
      <svg viewBox="0 0 560 420" aria-hidden="true">
        <defs>
          <radialGradient id="field-glow" cx="58%" cy="42%" r="62%"><stop offset="0%" stop-color="#1a2420"/><stop offset="70%" stop-color="#0b0e0d"/><stop offset="100%" stop-color="#070808"/></radialGradient>
          <filter id="route-blur" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="7"/></filter>
        </defs>
        <rect width="560" height="420" fill="url(#field-glow)"/>
        <g fill="none" stroke="#24302b" stroke-width="1" opacity=".7"><path d="M40 340C140 300 180 250 280 246"/><path d="M80 360C190 310 240 270 360 268"/><path d="M30 300C90 220 160 180 240 170"/></g>
        <path d="M70 330L150 150L390 120L500 168L470 320L210 348Z" stroke="#3d5248" fill="none"/>
        <path d="${path}" fill="none" stroke="#ff753e" stroke-width="14" opacity=".28" filter="url(#route-blur)"/>
        <path d="${path}" fill="none" stroke="#ff8a4a" stroke-width="1.6"/>
        <circle id="route-cursor" r="5.5" fill="#fff" stroke="#ff753e" stroke-width="2"/>
      </svg>${nodes.map(([x,y,name],i)=>`<button type="button" class="map-pin" data-node="${i}" style="left:${100*x/560}%;top:${100*y/420}%" aria-label="Inspect ${name}" aria-pressed="false"><span>${i+1}</span></button>`).join('')}</div>
      <div class="map-controls">
        <p id="node-inspection" aria-live="polite"></p>
        <label for="tac-scrub-range">Route position <output for="tac-scrub-range" id="route-value"></output></label>
        <input id="tac-scrub-range" type="range" min="0" max="100" step="1" value="38">
      </div>`;
    const range = el('tac-scrub-range');
    function move() {
      const t = range.valueAsNumber * (nodes.length-1) / 100;
      const i = Math.min(nodes.length-2, Math.floor(t)), f = t-i;
      const [x,y] = nodes[i], [nx,ny] = nodes[i+1];
      el('route-cursor').setAttribute('cx',x+(nx-x)*f);
      el('route-cursor').setAttribute('cy',y+(ny-y)*f);
      el('route-value').textContent = range.value + '%';
    }
    const buttons = [...host.querySelectorAll('[data-node]')];
    function inspect(index) {
      buttons.forEach((b,i)=>b.setAttribute('aria-pressed',String(i===index)));
      const [, , name, note] = nodes[index];
      el('node-inspection').innerHTML = `<b>${name}</b>`;
    }
    buttons.forEach((b,i)=>b.addEventListener('click',()=>inspect(i)));
    range.addEventListener('input',move);
    inspect(1); move();
    const layers = {rgb:'Visible light',thermal:'Thermal',lidar:'LiDAR'};
    const channels = [...el('hero-visual').querySelectorAll('[data-channel]')];
    channels.forEach(button => button.addEventListener('click',()=>{
      const key = button.dataset.channel, map = key === 'tactical';
      channels.forEach(b=>b.setAttribute('aria-pressed',String(button===b)));
      host.hidden = !map;
      const img = el('world-image');
      img.hidden = map;
      if (!map) { img.src = '/img/sub-'+key+'.jpg'; img.alt = layers[key]+' render of the simulated substation'; }
      el('hero-plate-title').textContent = map ? 'Route' : layers[key];
      el('hero-plate-kicker').textContent = 'SIM';
    }));
  }

  function showPipeline(sum) {
    const run = sum?.demo ? null : sum?.pipeline;
    const link = el('hero-live-cta');
    link.href = run?.id ? runUrl(run.id) : '/hub/#/runs';
    link.textContent = run?.id ? 'Open the run →' : 'Browse runs →';
    const det = (sum?.children || []).find(c => c && c.kind === 'train' && (c.live_status === 'running' || c.status === 'running'));
    const map = Number(det?.live_metrics?.['val/map50']);
    const epoch = Number.isFinite(Number(run?.live_epoch)) ? Number(run.live_epoch) + 1 : Number.isFinite(Number(det?.live_epoch)) ? Number(det.live_epoch) + 1 : null;
    const training = run && (run.live_status === 'running' || run.status === 'running') && (run.live_stage === 'train' || det);
    const host = el('intel-thesis');
    if (!run) { host.innerHTML = ''; return; }
    host.innerHTML = training
      ? `<article class="or-live"><span>Training</span><strong>${Number.isFinite(map) ? map.toFixed(3) : '—'}</strong><small>${epoch ? 'epoch ' + epoch + ' · ' : ''}validation mAP50</small><a href="${esc(link.getAttribute('href'))}">Run →</a></article>`
      : `<article class="or-live"><span>${esc(run.live_status || run.status || 'Run')}</span><a href="${esc(link.getAttribute('href'))}">Run →</a></article>`;
  }

  function mountSlices() {
    const host = el('intel-field-autopsy');
    host.innerHTML = `<div class="ir-sec-head"><div><span class="eyebrow">SIM</span><h2>Misses</h2></div></div>
      <article class="env-explorer"><div class="env-top"><div><span class="vis-tag vis-tag-sim">SIM</span></div>
      <label>Group by <select id="regime-group"><option value="by_condition">Light and weather</option><option value="by_class">Object class</option><option value="range_check">Reported ranges</option></select></label></div>
      <div id="regime-readout"></div><p class="vis-foot" id="regime-source"></p></article>`;
    let record;
    function paint() {
      const e = record?.eval, kind = el('regime-group').value;
      const rows = Object.entries(e?.[kind] || {}).filter(([,v])=>count(v?.trials) && v.trials>0 && count(v.passes) && v.passes<=v.trials)
        .sort(([a],[b])=>a.localeCompare(b,undefined,{numeric:true}));
      el('regime-readout').innerHTML = rows.length ? rows.map(([name,{passes,trials}])=>`<div class="result-row"><span>${esc(name)}</span>
        <div class="result-meter"><i style="width:${passes/trials*100}%"></i></div><b>${pct(passes/trials)}</b><small>${passes} / ${trials} objects</small></div>`).join('') :
        '<p>No scored observations available for this grouping. No curve has been estimated.</p>';
      el('regime-source').innerHTML = record ? `<a href="${esc(runUrl(record.run_id))}">Source: ${esc(record.run_id)} ↗</a> · ${esc(e.split || 'split unavailable')} · confidence ${esc(e.conf ?? 'unavailable')} · IoU ${esc(e.iou ?? 'unavailable')} · posted ${stamp(record.posted)}. Bar = found / labelled objects.` :
        '<a href="#analysis">Open benchmark inventory ↗</a> · No linked scored evaluation; sample count and timestamp unavailable.';
    }
    el('regime-group').addEventListener('change',paint);
    document.addEventListener('fsp:scored-eval',e=>{record=e.detail;paint();});
    paint();
  }

  function mountWorkbench(report) {
    const host = el('intel-workbench');
    const src = '<a href="/assets/patrol-crossed-v2.json">Source: crossed SIM report v2 ↗</a>';
    host.innerHTML = `<div class="ir-sec-head"><div><h2>This cell</h2></div></div>`;
    if (!Array.isArray(report?.cells) || !report.cells.length) {
      host.insertAdjacentHTML('beforeend',`<p>Simulation results unavailable. ${src}</p>`); return;
    }
    const dims = [['platform','Platform'],['kit','Sensor kit'],['terrain','Terrain'],['grid','Site grid'],['strategy','Policy']];
    const fleets = [...new Set(report.cells.map(c=>c.rovers).filter(v=>count(v) && v>0))].sort((a,b)=>a-b);
    if (!fleets.length) { host.insertAdjacentHTML('beforeend',`<p>Fleet conditions unavailable. ${src}</p>`); return; }
    const controls = dims.map(([k,label])=>{
      const values = [...new Set(report.cells.map(c=>c[k]).filter(v=>v!=null))];
      return `<label>${label}<select data-dimension="${k}">${values.map(v=>`<option value="${esc(v)}">${esc(k==='grid' ? v+' cells / side' : report.axes?.[k]?.[v] ?? v)}</option>`).join('')}</select></label>`;
    }).join('');
    host.insertAdjacentHTML('beforeend',`<div class="wb-grid"><div class="wb-deck"><div class="dimensions">${controls}</div>
      <div class="wb-slider-bar"><label for="wb-fleet-n">Fleet size</label><input id="wb-fleet-n" type="range" min="0" max="${fleets.length-1}" step="1" value="0">
      <output for="wb-fleet-n"></output></div></div>
      <div class="wb-out"><span class="or-mint-eyebrow">Caught</span><div id="workbench-result" aria-live="polite"></div>
      <p>${src}</p></div></div>`);
    const selects = [...host.querySelectorAll('[data-dimension]')], slider=el('wb-fleet-n');
    // Default to a combination actually in the report. Absent combinations remain absent.
    const first = report.cells.find(c=>c.feasibility?.infeasible===false) || report.cells[0];
    selects.forEach(s=>s.value=String(first[s.dataset.dimension]));
    slider.value = Math.max(0,fleets.indexOf(first.rovers));
    function paint() {
      const fleet=fleets[slider.valueAsNumber];
      const name = `${fleet} ${fleet===1?'rover':'rovers'}`;
      host.querySelector('output').textContent = name; slider.setAttribute('aria-valuetext',name);
      const c=report.cells.find(c=>c.rovers===fleet && selects.every(s=>String(c[s.dataset.dimension])===s.value));
      const m=c?.metrics;
      el('workbench-result').innerHTML = c ? `<h3>${pct(m?.detect_rate)}</h3>
        <p>${count(c.detection_events)?c.detection_events:'—'} / ${count(c.events)?c.events:'—'} · ${Number.isFinite(c.feasibility?.lap_s_median)?c.feasibility.lap_s_median+' s':'—'}</p>` :
        '<p>No cell for this selection.</p>';
    }
    selects.forEach(s=>s.addEventListener('change',paint)); slider.addEventListener('input',paint); paint();
  }

  mountMap(); showPipeline(null); mountSlices(); mountWorkbench(null);
  document.addEventListener('fsp:evidence',e=>showPipeline(e.detail));
  document.addEventListener('fsp:patrol-report',e=>mountWorkbench(e.detail));
})();
