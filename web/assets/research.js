'use strict';

(() => {
  const byId = id => document.getElementById(id);
  let items = [];
  let registryAvailable = false;
  let evaluation;
  const unit = n => Number.isFinite(n) && n >= 0 && n <= 1;
  const percent = n => unit(n) ? (100*n).toFixed(2) + '%' : '—';
  const nImages = n => Number.isSafeInteger(n) && n >= 0 ? n : 'unavailable';
  const stamp = s => typeof s === 'string' && Number.isFinite(Date.parse(s)) ? new Date(s).toISOString() : 'unavailable';
  function showSlices() {
    const group = byId('slice').value;
    byId('slice-title').textContent = 'Recall by camera ' + (group === 'hbin' ? 'height' : 'profile');
    const plot = byId('slice-plot');
    plot.replaceChildren();
    const slices = Object.entries(evaluation?.by_camera?.[group] || {}).filter(([,v]) => unit(v?.recall));
    slices.sort(([a],[b]) => a.localeCompare(b, undefined, {numeric:true}));
    for (const [name, data] of slices) {
      const row = document.createElement('div');
      row.className = 'slice-row';
      const label = document.createElement('span'), track = document.createElement('div');
      label.textContent = name;
      track.className = 'interval-track';
      const dot = document.createElement('i');
      dot.style.left = data.recall * 100 + '%';
      const bounds = data.ci95;
      if (Array.isArray(bounds) && bounds.length === 2 && bounds.every(unit) && bounds[0] <= bounds[1]) {
        const interval = document.createElement('b');
        interval.style.left = bounds[0] * 100 + '%';
        interval.style.width = (bounds[1]-bounds[0])*100 + '%';
        track.append(interval);
        track.setAttribute('aria-label','95% interval ' + bounds.map(percent).join(' to '));
        track.title = track.getAttribute('aria-label');
      }
      track.append(dot);
      const value = document.createElement('strong'), count = document.createElement('small');
      value.textContent = percent(data.recall);
      count.textContent = 'n=' + nImages(data.images);
      row.append(label,track,value,count);
      plot.append(row);
    }
    if (!slices.length) plot.textContent = 'No published measurements for this grouping.';
    else {
      const axis = document.createElement('div');
      axis.className = 'slice-row axis';
      const ticks = document.createElement('span');
      ticks.innerHTML = '<span>0%</span><span>50%</span><span>100%</span>';
      axis.append(document.createElement('span'),ticks);
      plot.append(axis);
    }
  }
  byId('slice').addEventListener('change',showSlices);

  function showResources() {
    if (!registryAvailable) {
      byId('resource-count').textContent = 'Registry unavailable';
      byId('resource-list').replaceChildren(); return;
    }
    const query = byId('resource-query').value.trim().toLowerCase(), type = byId('resource-type').value;
    const matches = items.filter(item => (!type || item.type === type) &&
      [item.name,item.id,item.summary].join(' ').toLowerCase().includes(query));
    byId('resource-count').textContent = matches.length + ' of ' + items.length + ' resources';
    const list = byId('resource-list');
    list.replaceChildren();
    for (const item of matches) {
      const link = document.createElement('a'), badge = document.createElement('small');
      const name = document.createElement('strong'), id = document.createElement('span');
      link.href = '/hub/#/item/' + encodeURIComponent(item.type) + '/' + encodeURIComponent(item.id);
      badge.textContent = item.type;
      name.textContent = item.name;
      id.textContent = item.id;
      link.append(badge,name,id);
      list.append(link);
    }
    if (!matches.length) list.textContent = 'No matching resources.';
  }
  byId('resource-query').addEventListener('input',showResources);
  byId('resource-type').addEventListener('change',showResources);

  const picker = byId('dataset-picker');
  function showDataset() {
    const item = items.find(i=>i.type==='dataset' && i.id===picker.value);
    const host=byId('dataset-splits'), source=byId('dataset-source');
    host.replaceChildren(); source.replaceChildren();
    if (!item) { host.textContent = registryAvailable ? 'No public dataset cards in this response.' : 'Dataset inventory unavailable.'; return; }
    const card=item.card || {}, splits=card.splits || {};
    const rows=Object.entries(splits.images || {}).filter(([,n])=>Number.isSafeInteger(n) && n>=0);
    const max=Math.max(1,...rows.map(([,n])=>n));
    for (const [split,n] of rows) {
      const row=document.createElement('div'), label=document.createElement('span'), track=document.createElement('div'),
        bar=document.createElement('i'), value=document.createElement('strong');
      row.className='result-row'; label.textContent=split; track.className='result-meter';
      bar.style.width=100*n/max+'%'; track.append(bar); value.textContent=n.toLocaleString()+' images';
      row.append(label,track,value);host.append(row);
    }
    if (!rows.length) host.textContent='Split image counts unavailable; no proportions inferred.';
    const link=document.createElement('a'); link.href='/hub/#/item/dataset/'+encodeURIComponent(item.id);link.textContent='Source: '+item.id+' ↗';
    source.append(link,` · Corpus source: ${splits.source || card.source || 'unavailable'} · Card updated: ${stamp(item.updated)}. Bars compare image counts within this card.`);
  }
  function showDatasets() {
    const selected=picker.value;
    const datasets=items.filter(i=>i.type==='dataset' && i.visibility==='public');
    picker.replaceChildren(...datasets.map(i=>new Option(i.name || i.id,i.id)));
    if (datasets.some(i=>i.id===selected)) picker.value=selected;
    picker.disabled=!datasets.length;
    showDataset();
  }
  picker.addEventListener('change',showDataset);

  function plotReliability() {
    const indicators = evaluation?.indicators || {}, choice = byId('calibration-class').value;
    const values = choice ? indicators.calibration_by_class?.[choice] : {bins: indicators.calibration_bins, ece: indicators.calibration_error};
    const bins = (values?.bins || []).filter(b => Array.isArray(b) && unit(b[1]) && unit(b[2]) && Number.isFinite(b[3]) && b[3] > 0);
    const host = byId('calibration-plot');
    if (!bins.length) {
      host.textContent = 'Calibration bins unavailable.';
      byId('calibration-detail').textContent = '';
      return;
    }
    const x = n => 64 + n * 350, y = n => 204 - n * 175;
    const grid = [0,.5,1].map(n =>
      `<path d="M64 ${y(n)}H414 M${x(n)} 29V204" stroke="currentColor" opacity=".14"/><text x="54" text-anchor="end" y="${y(n)+4}">${100*n}%</text><text x="${x(n)}" y="225" text-anchor="middle">${100*n}%</text>`).join('');
    const dots = bins.map(([,confidence,correct,count]) =>
      `<circle cx="${x(confidence)}" cy="${y(correct)}" r="${2.5+Math.sqrt(count/Math.max(...bins.map(b=>b[3])))*4}" fill="var(--accent)"><title>${count} predictions · mean confidence ${percent(confidence)} · observed ${percent(correct)}</title></circle>`).join('');
    host.innerHTML = `<svg viewBox="0 0 450 250" role="img" aria-label="Observed correct predictions against mean confidence"><text x="64" y="17">Observed correct</text>${grid}<path d="M64 204L414 29" stroke="var(--muted)" stroke-dasharray="4 5"/><polyline points="${bins.map(b=>x(b[1])+','+y(b[2])).join(' ')}" fill="none" stroke="var(--accent)"/>${dots}<text x="240" y="245" text-anchor="middle">Mean confidence</text></svg>`;
    byId('calibration-detail').textContent = 'Calibration error ' + percent(values.ece) + ' · ' + bins.reduce((total,b)=>total+b[3],0).toLocaleString() + ' predictions. Point size reflects bin count.';
  }
  byId('calibration-class').addEventListener('change',plotReliability);
  function showCalibration() {
    const select = byId('calibration-class'), previous = select.value;
    select.replaceChildren(new Option('All classes',''));
    for (const key of Object.keys(evaluation?.indicators?.calibration_by_class || {}).sort()) select.add(new Option(key.replaceAll('_',' '),key));
    if ([...select.options].some(o=>o.value===previous)) select.value = previous;
    plotReliability();
  }

  function compareConditions(base, current) {
    const rows = Object.entries(current.false_alarms_per_image || {}).flatMap(([condition,rate]) => {
      const prior = base.false_alarms_per_image?.[condition];
      return Number.isFinite(rate) && Number.isFinite(prior) ? [{condition,rate,prior,delta:rate-prior}] : [];
    }).sort((a,b) => b.delta-a.delta);
    const host = byId('condition-deltas');
    host.replaceChildren();
    byId('condition-study').hidden = !rows.length;
    const extent = Math.max(.001,...rows.map(row=>Math.abs(row.delta)));
    for (const {condition,rate,prior,delta} of rows) {
      const row = document.createElement('div'), label = document.createElement('span');
      const track = document.createElement('div'), bar = document.createElement('i'), value = document.createElement('strong');
      row.className = 'condition-row';
      label.textContent = condition.replaceAll('-',' ');
      track.className = 'delta-track';
      const size = Math.abs(delta)/extent*50;
      bar.style.left = (delta<0 ? 50-size : 50)+'%';
      bar.style.width = size+'%';
      bar.style.background = delta>0 ? 'var(--accent)' : 'var(--plot)';
      track.append(bar);
      value.textContent = (delta>0?'+':'')+delta.toFixed(3);
      row.title = 'Baseline '+prior.toFixed(3)+' → candidate '+rate.toFixed(3);
      row.append(label,track,value);
      host.append(row);
    }
  }

  async function compare(e) {
    byId('compare-measures').replaceChildren();
    byId('condition-study').hidden = true;
    byId('condition-deltas').replaceChildren();
    byId('compare-foot').textContent = '';
    const publish = row => document.dispatchEvent(new CustomEvent('fsp:scored-eval',{detail:row}));
    publish(null);
    if (!e?.run_id || !/^[0-9a-f]{64}$/.test(e.test_set_sha256 || '')) {
      byId('compare-context').textContent = 'Awaiting a fingerprinted evaluation.';
      return;
    }
    try {
      const response = await fetch('/api/evals?sha=' + e.test_set_sha256,{cache:'no-store'});
      if (!response.ok) throw Error(response.status);
      const {evals,demo} = await response.json();
      if (demo || !Array.isArray(evals)) throw Error('No recorded evaluations');
      const currentRow = evals.find(r => r.run_id === e.run_id && r.eval?.role === 'final' && r.eval?.test_set_sha256===e.test_set_sha256 &&
        (r.eval.label==='SIM' || (!r.eval.label && r.eval.source==='synthetic')) && (!r.eval.source || r.eval.source==='synthetic'));
      const current = currentRow?.eval;
      if (currentRow) publish(currentRow);
      const baseRow = evals.find(r => r.eval?.role === 'baseline' && r.eval.for_run === e.run_id);
      const base = baseRow?.eval;
      const equivalent = current && base && current.scorer?.version && current.scorer.version === base.scorer?.version &&
        current.scorer.module && current.scorer.module === base.scorer.module && current.test_set_sha256 === base.test_set_sha256 &&
        current.test_set_sha256 === e.test_set_sha256 && current.test_set_fingerprint === 'labels+pixels' &&
        ['resolution','conf','iou','min_px','split','images','test_set_fingerprint','label'].every(k => current[k] != null && current[k] === base[k]) &&
        Object.keys(current.ap50 || {}).length>0 && Object.keys(current.ap50).sort().join('|') === Object.keys(base.ap50 || {}).sort().join('|');
      if (!equivalent) {
        byId('compare-context').textContent = 'Awaiting a matched baseline on the same test images and scoring protocol.';
        return;
      }
      const sameHost = ['hardware_id','backend','precision','batch_size'].every(k =>
        current.inference?.[k] != null && current.inference[k] === base.inference?.[k]);
      const rows = [['Test mAP50 (pp)',base.map50,current.map50,100]];
      if (sameHost) rows.push(['Host p95 (ms)',base.latency_p95_ms,current.latency_p95_ms,1],
        ['Host energy (J/image)',base.indicators?.joules_per_image,current.indicators?.joules_per_image,1]);
      for (const [label,from,to,factor] of rows) {
        if (![from,to].every(Number.isFinite)) continue;
        const cell = document.createElement('article'), delta = (to-from)*factor;
        const title = document.createElement('span'), value = document.createElement('strong'), detail = document.createElement('small');
        title.textContent = label;
        value.textContent = (delta>0?'+':'') + delta.toFixed(2);
        detail.textContent = (from*factor).toFixed(2) + ' → ' + (to*factor).toFixed(2);
        cell.append(title,value,detail);byId('compare-measures').append(cell);
      }
      byId('compare-context').textContent = current.images + ' SIM images · ' + current.resolution + ' px · scorer v' + current.scorer.version + ' · ' + current.test_set_sha256.slice(0,12);
      const source = document.createElement('a');
      source.href = '/api/evals?sha='+e.test_set_sha256;
      source.textContent = 'Matched evaluation records';
      byId('compare-foot').append(source,` · Baseline posted ${stamp(baseRow.posted)} → candidate posted ${stamp(currentRow.posted)}. Observed differences; paired uncertainty unavailable.`);
      compareConditions(base,current);
    } catch { publish(null); byId('compare-context').textContent = 'Comparison unavailable. Retrying on refresh.'; }
  }

  function showModel(model) {
    evaluation = model?.card?.eval;
    byId('study-score').textContent = percent(evaluation?.map50);
    const ci = evaluation?.map50_ci95;
    byId('study-ci').textContent = [
      Array.isArray(ci) && ci.length===2 && ci.every(unit) ? '95% interval '+ci.map(percent).join(' – ') : 'Interval unavailable',
      'N images: '+nImages(evaluation?.images), 'Split: '+(evaluation?.split || 'unavailable'),
      'Scorer: '+(evaluation?.scorer_version ?? 'unavailable'), 'Card updated: '+stamp(model?.updated)
    ].join(' · ');
    for (const [id,path] of [['study-source',model?.id && '/hub/#/item/model/'+encodeURIComponent(model.id)],
                             ['study-run',evaluation?.run_id && '/hub/#/run/'+encodeURIComponent(evaluation.run_id)]]) {
      const a = byId(id); a.hidden = !path;
      if (path) a.href = path; else a.removeAttribute('href');
    }
    showResources(); showDatasets(); showSlices(); showCalibration();
  }
  async function load() {
    try {
      const response = await fetch('/api/items', {cache:'no-store'});
      if (!response.ok) throw Error(response.status);
      const body = await response.json();
      if (body.demo || !Array.isArray(body.items)) throw Error('Recorded registry unavailable');
      registryAvailable = true;
      items = body.items.filter(x=>x && x.type && x.id);
      const model = items.find(item => item.id === 'hj/patrol-det-b-full' && item.type === 'model');
      showModel(model);
      await compare(evaluation);
    } catch {
      items = []; registryAvailable = false; showModel(null); await compare(null);
    }
    setTimeout(load,60000);
  }
  load();
})();
