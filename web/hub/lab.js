'use strict';
// Model Lab: compact architecture inventory and evidence-first comparisons.
// All numeric marks are sourced from the hub cards. No fabricated training curves or robot latencies.
async function nxLab() {
  const [registryRes, modelRes, dataRes, runsRes] = await Promise.all([
    fetch('/hub/architectures.json').then(r => r.ok ? r.json() : null).catch(() => null),
    api('/items?type=model').catch(() => ({ items: [] })),
    api('/items?type=dataset').catch(() => ({ items: [] })),
    api('/runs?limit=12').catch(() => ({ runs: [] }))
  ]);
  const registry = registryRes || {families:[],comparison_contract:{}};
  const items = modelRes.items || [];
  const datasets = dataRes.items || [];
  const runs = runsRes.runs || [];
  const family = status => registry.families.filter(x => x.status === status);
  const number = v => typeof v === 'number' && Number.isFinite(v) ? v : null;
  const cardOf = x => x && typeof x.card === 'object' && x.card ? x.card : {};
  const models = items.map(x => {
    const card = cardOf(x), ev = card.eval || {}, arch = card.architecture || {};
    const classes = (arch.classes || ev.classes || []).slice().sort();
    return {id:x.id, name:x.name || x.id, card, ev, arch, classes,
      map50:number(ev.map50), latency:number(ev.ms_per_image),
      sha:ev.test_set_sha256, scorer:ev.scorer_version,
      fingerprint:ev.test_set_fingerprint || (ev.inference || {}).test_set_fingerprint,
      label:ev.label || card.label || 'unknown'};
  });
  const comparableGroups = new Map();
  for (const m of models) {
    if (m.map50 == null || m.latency == null || !m.sha || m.scorer == null || !m.classes.length) continue;
    const k = [m.sha,m.scorer,m.classes.join('|')].join('::');
    if (!comparableGroups.has(k)) comparableGroups.set(k,[]);
    comparableGroups.get(k).push(m);
  }
  const pareto = [...comparableGroups.values()].sort((a,b)=>b.length-a.length)[0] || [];
  const sim = datasets.filter(d => {
    const s = String(cardOf(d).label || cardOf(d).source || '').toUpperCase();
    return s.startsWith('SIM') || s === 'SYNTHETIC';
  });
  const field = datasets.filter(d => {
    const s = String(cardOf(d).label || cardOf(d).source || '').toUpperCase();
    return s.startsWith('FIELD');
  });
  const countImages = list => list.reduce((n,x) => {
    const v = cardOf(x).images;
    if (typeof v === 'number') return n+v;
    if (v && typeof v === 'object') return n+Object.values(v).reduce((a,b)=>a+(number(b)||0),0);
    return n;
  },0);
  const simImages = countImages(sim), fieldImages = countImages(field);
  const totalImages = simImages + fieldImages;
  const pctBar = totalImages ? Math.round(simImages/totalImages*100) : 0;
  const esc0 = s => esc(s == null ? '' : String(s));
  const statusLabel = s => ({trainable:'Trainable',comparison_only:'Compare only',inference_runtime:'Inference runtime',target_specific:'Target-specific',planned:'Planned'})[s] || s;
  const statusClass = s => s === 'trainable' ? 'on' : s === 'planned' ? 'planned' : 'adapter';
  const familyCards = registry.families.map(x => `
    <article class="ml-family ${statusClass(x.status)}">
      <div class="ml-family-top"><span class="ml-layer">${esc0(x.layer)}</span><span class="ml-status">${esc0(statusLabel(x.status))}</span></div>
      <h3>${esc0(x.name)}</h3>
      <p>${esc0(x.selection)}</p>
      <div class="ml-tags">${(x.variants||[]).map(v=>'<span>'+esc0(v)+'</span>').join('')}</div>
      <div class="ml-meta">${x.entrypoint ? '<code>'+esc0(x.entrypoint)+'</code>' : '<span>no training entrypoint</span>'}</div>
    </article>`).join('');
  let scatter = '<div class="ml-chart-empty">No directly comparable model pair yet. Score at least two models against the same frozen test-set fingerprint, scorer version and class set.</div>';
  if (pareto.length >= 2) {
    const W=720,H=340,L=62,R=22,T=26,B=54;
    const xs=pareto.map(x=>x.latency), ys=pareto.map(x=>x.map50*100);
    const xmin=Math.max(0,Math.min(...xs)*0.85), xmax=Math.max(...xs)*1.12 || 1;
    const ymin=Math.max(0,Math.min(...ys)-6), ymax=Math.min(100,Math.max(...ys)+6);
    const X=v=>L+(v-xmin)/(xmax-xmin||1)*(W-L-R);
    const Y=v=>H-B-(v-ymin)/(ymax-ymin||1)*(H-T-B);
    let g='';
    for(let i=0;i<=4;i++){const y=ymin+(ymax-ymin)*i/4;g+=`<line x1="${L}" x2="${W-R}" y1="${Y(y)}" y2="${Y(y)}" class="ml-gridline"/><text x="${L-12}" y="${Y(y)+4}" text-anchor="end" class="ml-axis-text">${y.toFixed(0)}%</text>`;}
    for(let i=0;i<=4;i++){const x=xmin+(xmax-xmin)*i/4;g+=`<text x="${X(x)}" y="${H-B+22}" text-anchor="middle" class="ml-axis-text">${x.toFixed(0)}</text>`;}
    const points=pareto.map((m,i)=>{
      const x=X(m.latency),y=Y(m.map50*100), colour=['#ef6a3a','#376ee6','#168a80','#8860c8','#a77b2a'][i%5];
      return `<g><circle cx="${x}" cy="${y}" r="8" fill="${colour}" stroke="white" stroke-width="2"><title>${esc0(m.name)} · mAP50 ${(m.map50*100).toFixed(1)}% · HOST latency ${m.latency.toFixed(1)} ms · test ${esc0(String(m.sha || '').slice(0, 8))} · scorer v${esc0(m.scorer)}</title></circle><text x="${x+12}" y="${y-10}" class="ml-point-label">${esc0(m.name).slice(0,22)}</text></g>`;
    }).join('');
    scatter=`<svg class="ml-scatter" viewBox="0 0 ${W} ${H}" role="img" aria-label="Comparable model accuracy versus host latency">${g}<line x1="${L}" x2="${W-R}" y1="${H-B}" y2="${H-B}" class="ml-axis"/><line x1="${L}" x2="${L}" y1="${T}" y2="${H-B}" class="ml-axis"/>${points}<text x="${(L+W-R)/2}" y="${H-10}" text-anchor="middle" class="ml-axis-title">HOST inference latency · ms / image</text><text x="16" y="${(T+H-B)/2}" transform="rotate(-90 16 ${(T+H-B)/2})" text-anchor="middle" class="ml-axis-title">mAP50 · shared class set</text></svg>`;
  }
  const familyCounts = {
    trainable:family('trainable').length,
    adapters:family('comparison_only').length + family('inference_runtime').length + family('target_specific').length,
    planned:family('planned').length
  };
  const latest = runs.slice(0,5).map(x=>`<a class="ml-run" href="#/run/${encodeURIComponent(x.id)}"><span class="ml-run-dot ${esc0(x.status)}"></span><span><b>${esc0(x.name || x.id)}</b><small>${esc0(x.status || 'unknown')} · ${esc0(x.kind || 'run')}</small></span><i>${esc0(x.id)}</i></a>`).join('') || '<div class="ml-chart-empty">No runs are registered yet.</div>';
  const datasetBar = totalImages ? `
    <div class="ml-stack"><span style="width:${pctBar}%"></span><i style="width:${100-pctBar}%"></i></div>
    <div class="ml-legend"><span><b></b> SIM ${fmtN(simImages)} images</span><span><b></b> FIELD ${fmtN(fieldImages)} images</span></div>
    <p class="ml-footnote">Counts come from registered dataset cards. FIELD remains private; this view shows only aggregate card counts.</p>
  ` : '<div class="ml-chart-empty">No aggregate image counts are published in dataset cards yet.</div>';
  const activeModels = models.filter(m=>m.map50!=null);
  const modelRows = activeModels.slice(0,5).map(m=>`<a class="ml-model-row" href="#/item/model/${encodeURIComponent(m.id)}"><span><b>${esc0(m.name)}</b><small>${esc0(m.arch.id || m.arch.family || 'architecture not declared')}</small><small>${m.sha ? 'test ' + esc0(String(m.sha).slice(0, 8)) + (m.scorer != null ? ' · scorer v' + esc0(m.scorer) : '') : 'test set unknown — not comparable'}</small></span><strong>${(m.map50*100).toFixed(1)}%</strong><em>${m.latency == null ? 'latency n/a' : m.latency.toFixed(1)+' ms HOST'}</em></a>`).join('') || '<div class="ml-chart-empty">Model cards will appear after scored model runs are published.</div>';
  return `
    <section class="ml-hero">
      <div class="ml-hero-copy"><div class="ml-eyebrow">FSP · MODEL LAB / 01</div><h1>Choose models by evidence,<br>not by architecture hype.</h1><p>Separate what can be trained today, what can be compared, what can run on a target device, and what is still a research hypothesis.</p><div class="ml-hero-stats"><span><b>${familyCounts.trainable}</b><small>trainable pathways</small></span><span><b>${familyCounts.adapters}</b><small>comparison / runtime</small></span><span><b>${familyCounts.planned}</b><small>planned research</small></span></div></div>
      <div class="ml-hero-art"><svg viewBox="0 0 430 280" role="img" aria-label="FSP model and robot evidence architecture">
        <defs><linearGradient id="mlg" x1="0" x2="1"><stop offset="0" stop-color="#f06b3d"/><stop offset="1" stop-color="#d94a2f"/></linearGradient></defs>
        <path d="M25 218H400" stroke="#66717b" stroke-opacity=".35" stroke-width="1"/><path d="M50 205L118 154L190 185L255 107L326 139L386 56" fill="none" stroke="url(#mlg)" stroke-width="2.4" stroke-linecap="round"/>
        <g fill="#f06b3d"><circle cx="50" cy="205" r="5"/><circle cx="118" cy="154" r="5"/><circle cx="190" cy="185" r="5"/><circle cx="255" cy="107" r="5"/><circle cx="326" cy="139" r="5"/><circle cx="386" cy="56" r="5"/></g>
        <g fill="#f5f7fb" stroke="#aab5c4" stroke-width="1"><rect x="22" y="24" width="100" height="46" rx="8"/><rect x="164" y="24" width="100" height="46" rx="8"/><rect x="306" y="24" width="100" height="46" rx="8"/></g>
        <g fill="#29313b" font-size="11" font-family="IBM Plex Mono,monospace" text-anchor="middle"><text x="72" y="43">DATA</text><text x="72" y="57">contracts</text><text x="214" y="43">MODEL</text><text x="214" y="57">families</text><text x="356" y="43">EVIDENCE</text><text x="356" y="57">gates</text></g>
        <g stroke="#c5ccd6" stroke-width="1.5" fill="none"><path d="M122 47H163M264 47H305"/><path d="M214 71V100L255 107"/></g>
        <g transform="translate(325 177)" stroke="#f06b3d" stroke-width="2" fill="none"><rect x="0" y="0" width="54" height="30" rx="7"/><circle cx="13" cy="34" r="6"/><circle cx="43" cy="34" r="6"/><path d="M10 0V-10H44V0M27 -10V-19M44 -10L56 -17"/></g>
        <text x="350" y="260" text-anchor="middle" fill="#9aa5b4" font-size="10" font-family="IBM Plex Mono,monospace">ROBOT · SHADOW ONLY</text>
      </svg></div>
    </section>
    <section class="ml-section-head"><div><span class="ml-eyebrow">01 / ARCHITECTURE MAP</span><h2>What actually exists in the stack</h2></div><p>Capability labels are explicit. An inference adapter is not a training recipe; a TensorRT engine is not a portable model family.</p></section>
    <section class="ml-families">${familyCards}</section>
    <section class="ml-grid-two">
      <article class="ml-panel">
        <div class="ml-panel-head"><div><span class="ml-eyebrow">02 / DATA MIX</span><h2>What the hub can currently see</h2></div><span class="ml-metric">${datasets.length} dataset cards</span></div>
        ${datasetBar}
      </article>
      <article class="ml-panel">
        <div class="ml-panel-head"><div><span class="ml-eyebrow">03 / RUN ACTIVITY</span><h2>Recent experiment flow</h2></div><a href="#/runs">All runs ↗</a></div>
        <div class="ml-run-list">${latest}</div>
      </article>
    </section>
    <section class="ml-grid-two ml-evidence">
      <article class="ml-panel ml-wide-chart">
        <div class="ml-panel-head"><div><span class="ml-eyebrow">04 / MODEL FRONTIER</span><h2>Accuracy versus compute cost</h2></div><span class="ml-metric">${pareto.length} comparable models</span></div>
        ${scatter}
        <p class="ml-footnote">Only models with the same test-set SHA-256, scorer version and exact class set are plotted. Latency is labelled HOST; it is not robot latency. Lower-right is better only when both axes are considered with the operating point.</p>
      </article>
      <article class="ml-panel">
        <div class="ml-panel-head"><div><span class="ml-eyebrow">05 / REGISTERED MODELS</span><h2>Scored candidates</h2></div><a href="#/evidence">Evidence ↗</a></div>
        <div class="ml-model-list">${modelRows}</div>
      </article>
    </section>
    <section class="ml-method">
      <span class="ml-eyebrow">06 / MODEL SELECTION CONTRACT</span>
      <h2>One comparable experiment, one defensible decision.</h2>
      <div class="ml-method-flow">
        <div><i>01</i><b>Freeze data</b><small>pixel + label fingerprint, scene/session split, permission and coverage</small></div>
        <div><i>02</i><b>Declare architecture</b><small>family, variant, parameter count, input, decoder and class map</small></div>
        <div><i>03</i><b>Train and validate</b><small>seed, effective batch, epochs, learning rate, checkpoint lineage and early stopping</small></div>
        <div><i>04</i><b>Compare fairly</b><small>same images, same scorer, common classes, recall at false-alarm budgets and confidence intervals</small></div>
        <div><i>05</i><b>Prove target runtime</b><small>ONNX parity, then target-specific TensorRT, latency, memory, power and thermal tests</small></div>
      </div>
      <p>Current release policy: no model package is created unless the required ONNX parity check passes on the frozen labels+pixels test set. Real-robot readiness still needs measured on-device validation and robot-owner approval.</p>
    </section>`;
}
