'use strict';
/* The public night. Every sentence is fixed. Every number comes from /api/observatory. */
(() => {
  const CHAPTERS = [
    ['real_photo', 'Public photographs', 'The eyes are checked on photographs that were not drawn for this night. Inside a patrol episode the policy still sees detection probabilities, not these frames.'],
    ['render', 'The pictures', 'Synthetic frames for the eyes. Skipped once a finished detector is already on the machine.'],
    ['train', 'Teaching the eyes', 'The detector. Reused when that record is already scored, so the night is spent on the policy.'],
    ['eval', 'What the eyes caught', 'Held-out frames. This is the detector’s score, not the patrol’s.'],
    ['export', 'The same weights, checked', 'The package is compared with the checkpoint on the GPU before anything is called ready.'],
    ['deploy', 'Set beside the brain', 'The eyes are packaged. The policy is a different set of weights.'],
    ['audio', 'Hearing', 'A sound enters the site picture on its own. The camera is one way to put eyes on it.'],
    ['musan', 'Ordinary noise', 'The ear against background, not a quiet room.'],
    ['native_motion', 'Motion from a real log', 'A private drive, scored without sending the log out. Skipped when that log is not part of this night.'],
    ['nav', 'The cost of a path', 'How expensive a route is, before the policy chooses where to go.'],
    ['patrol', 'The site response', 'The head learns when to listen, look, or tell the team. Movement stays the loop. Three seeds, one after another. The walker stays out.'],
    ['baselines', 'A route that is harder to read', 'The fixed loop, and a mixed strategy over it: a random start and direction for each rover. Not a solved equilibrium.'],
    ['heldout', 'A site that stayed out', 'The held-out site. What is fine-tuned there is a copy. The training weights stay as they are.'],
    ['worlds', 'Other ground', 'Sand, mud, snow, and a fence set in from the edge. The same policy.'],
    ['redteam', 'Someone who studied the route', 'Scripted arrivals, paired with the loop on the same seeds. An interval that overlaps is a hold, not a win.'],
    ['competence', 'The next site', 'What one site learns is the start for the next. Copies get 0, 10, 50, then 200 episodes on a site that did not choose the checkpoint.'],
    ['designs', 'What to carry', 'A search over kits. Cost, finds, distance, area, false alerts, and energy per find.'],
    ['field_fa', 'False alerts, as measured', 'Only a rate that was actually counted. A missing rate stays blank.'],
    ['posted', 'Written down', 'The scorecard. A number is SIM, DGX, ASSUMED, or PROPOSED, and it says which.'],
  ];
  const METRICS = {
    train: [['train/loss', 'Loss'], ['val/map50', 'mAP50'], ['best_map50', 'Best mAP50']],
    eval: [['val/map50', 'mAP50'], ['best_map50', 'Best mAP50']],
    patrol: [['val/learned', 'Validation finds'], ['val/rule', 'Loop, same check']],
  };
  const STATE = { done: 'Done', running: 'Now', pending: 'Ahead', skipped: 'Aside', failed: 'Stopped', cancelled: 'Cancelled', unreported: 'Unreported' };
  const stageStatus = (stages, keys, key, index) => {
    const posted = stages[key] && stages[key].status;
    if (posted) return posted;
    const later = keys.slice(index + 1).some(name => {
      const status = stages[name] && stages[name].status;
      return status && status !== 'pending';
    });
    return later ? 'unreported' : 'pending';
  };
  const text = (id, value) => { const el = document.getElementById(id); if (el) el.textContent = value; };
  const num = v => Number.isFinite(+v) ? +v : null;
  const pct = v => { const n = num(v); return n == null ? null : Math.round(Math.max(0, Math.min(1, n)) * 100); };
  const ago = s => {
    const n = num(s);
    if (n == null) return 'no heartbeat yet';
    if (n < 90) return 'spoke ' + Math.round(n) + 's ago';
    if (n < 3600) return 'spoke ' + Math.round(n / 60) + ' min ago';
    return 'spoke ' + (n / 3600).toFixed(1) + ' h ago';
  };
  const known = Object.fromEntries(CHAPTERS.map(([key, title, why]) => [key, { title, why }]));

  function paint(obs) {
    const pipe = obs && obs.pipeline;
    const stages = (pipe && pipe.summary && pipe.summary.stages) || {};
    const keys = CHAPTERS.map(c => c[0]).concat(Object.keys(stages).filter(k => !known[k]));
    const rail = document.getElementById('ob-rail');
    const spine = document.getElementById('ob-spine');
    const meters = document.getElementById('ob-meters');
    if (rail) rail.replaceChildren();
    if (spine) spine.replaceChildren();
    if (!pipe || !pipe.id) {
      text('ob-kicker', 'Tonight');
      text('ob-chapter', 'No public night is on the record.');
      text('ob-why', 'When a run is public, this page follows it: the chapter, why that chapter exists, and the numbers the machine is actually posting.');
      text('ob-now', '');
      return;
    }
    const running = keys.find(k => stages[k] && stages[k].status === 'running') || (stages[pipe.live_stage] ? pipe.live_stage : null);
    const failed = keys.find(k => stages[k] && (stages[k].status === 'failed' || stages[k].status === 'cancelled'));
    const current = running || failed || [...keys].reverse().find(k => stages[k] && stages[k].status === 'done') || keys[0];
    const why = known[current] ? known[current].title : 'This chapter is on the record.';
    const because = known[current] ? known[current].why : '';
    const state = (stages[current] && stages[current].status) || pipe.live_status || pipe.status || '';
    const quiet = pipe.live_status === 'stalled' || (num(pipe.heartbeat_age_s) != null && pipe.heartbeat_age_s > 300 && pipe.status === 'running');
    text('ob-kicker', quiet ? 'Quiet' : (STATE[state] || 'Tonight'));
    text('ob-chapter', why);
    text('ob-why', because);
    const done = keys.filter(k => stages[k] && stages[k].status === 'done').length;
    const progress = pct(pipe.live_progress);
    const bits = [];
    bits.push(pipe.name || pipe.id);
    if (current) bits.push('Chapter: ' + (known[current] ? known[current].title : current) + '.');
    if (progress != null) bits.push(progress + '% of the night.');
    bits.push(done + ' of ' + keys.length + ' chapters closed.');
    bits.push(quiet ? 'The heartbeat is late.' : ago(pipe.heartbeat_age_s) + '.');
    if (num(pipe.live_iter) != null && current === 'patrol') bits.push('Iteration ' + pipe.live_iter + '.');
    text('ob-now', bits.join(' '));
    const run = document.getElementById('ob-run');
    if (run) run.href = '/hub/#/run/' + encodeURIComponent(pipe.id);
    const label = keys.map((k, i) => (known[k] ? known[k].title : k) + ' ' + stageStatus(stages, keys, k, i)).join(', ');
    if (rail) {
      rail.setAttribute('aria-label', label);
      for (const k of keys) {
        const seg = document.createElement('i');
        seg.dataset.state = stageStatus(stages, keys, k, keys.indexOf(k));
        seg.title = (known[k] ? known[k].title : k);
        rail.append(seg);
      }
    }
    if (spine) {
      keys.forEach((k, i) => {
        const li = document.createElement('li');
        const st = stageStatus(stages, keys, k, i);
        li.dataset.state = st;
        const dot = document.createElement('i');
        dot.className = 'mark';
        const name = document.createElement('span');
        name.textContent = (i + 1).toString().padStart(2, '0') + '  ' + (known[k] ? known[k].title : k);
        const em = document.createElement('em');
        em.textContent = STATE[st] || st;
        li.append(dot, name, em);
        spine.append(li);
      });
    }
    if (meters) {
      meters.replaceChildren();
      const add = (value, labelText) => {
        const box = document.createElement('div');
        const b = document.createElement('b');
        b.textContent = value;
        const s = document.createElement('span');
        s.textContent = labelText;
        box.append(b, s);
        meters.append(box);
      };
      if (progress != null) add(progress + '%', 'of the night');
      add(String(done), 'chapters closed');
      add(ago(pipe.heartbeat_age_s).replace('spoke ', ''), 'heartbeat');
      const rows = METRICS[current] || [];
      const live = pipe.live_metrics || {};
      for (const [key, labelText] of rows) {
        const v = num(live[key]);
        if (v == null) continue;
        const shown = Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(3);
        add(shown, labelText);
      }
    }
  }

  const lastSeries = (run, key) => lastOf(run && run.series && run.series[key]);
  function paintSite(run) {
    const rail = document.getElementById('ob-rail');
    const spine = document.getElementById('ob-spine');
    const meters = document.getElementById('ob-meters');
    if (rail) rail.replaceChildren();
    if (spine) spine.replaceChildren();
    if (meters) meters.replaceChildren();
    const quietBeat = run.live_status === 'stalled' || (num(run.heartbeat_age_s) != null && run.heartbeat_age_s > 300 && run.status === 'running');
    const eyes = lastSeries(run, 'val_eyes30');
    const quietNights = lastSeries(run, 'val_quiet');
    const down = lastSeries(run, 'val_down');
    const agree = lastSeries(run, 'val_agree');
    const shown = v => v == null ? '—' : v.toFixed(3);
    text('ob-kicker', quietBeat ? 'Quiet' : 'Now');
    text('ob-chapter', 'The site response');
    text('ob-why', 'The head is learning when to listen, look, or tell the team. Movement stays the loop. A checkpoint is kept only when quiet nights stay at least 0.90. These checks pick the checkpoint. They are not the final test against the hand rule.');
    const bits = [run.name || run.id];
    if (num(run.live_iter) != null) bits.push('Step ' + run.live_iter + '.');
    bits.push(quietBeat ? 'The heartbeat is late.' : ago(run.heartbeat_age_s) + '.');
    if (eyes != null) bits.push('Eyes within 30s ' + shown(eyes) + '.');
    if (quietNights != null) bits.push('Quiet ' + shown(quietNights) + '.');
    text('ob-now', bits.join(' '));
    const link = document.getElementById('ob-run');
    if (link) {
      link.href = '/hub/#/run/' + encodeURIComponent(run.id);
      link.textContent = 'Open the run';
    }
    const rows = [
      ['Eyes within 30s', shown(eyes)],
      ['Quiet nights', shown(quietNights)],
      ['Radios down', shown(down)],
      ['Agrees with the hand rule', shown(agree)],
    ];
    if (rail) {
      rail.setAttribute('aria-label', rows.map(row => row[0] + ' ' + row[1]).join(', '));
      for (const row of rows) {
        const seg = document.createElement('i');
        seg.dataset.state = row[1] === '—' ? 'pending' : 'running';
        seg.title = row[0] + ' ' + row[1];
        rail.append(seg);
      }
    }
    if (spine) {
      rows.forEach((row, i) => {
        const li = document.createElement('li');
        li.dataset.state = row[1] === '—' ? 'pending' : 'running';
        const dot = document.createElement('i');
        dot.className = 'mark';
        const name = document.createElement('span');
        name.textContent = (i + 1).toString().padStart(2, '0') + '  ' + row[0];
        const em = document.createElement('em');
        em.textContent = row[1];
        li.append(dot, name, em);
        spine.append(li);
      });
    }
    if (meters) {
      const add = (value, labelText) => {
        const box = document.createElement('div');
        const b = document.createElement('b');
        b.textContent = value;
        const s = document.createElement('span');
        s.textContent = labelText;
        box.append(b, s);
        meters.append(box);
      };
      for (const row of rows) add(row[1], row[0]);
      add(quietBeat ? 'late' : ago(run.heartbeat_age_s).replace('spoke ', ''), 'heartbeat');
    }
  }

  const ns = 'http://www.w3.org/2000/svg';
  const css = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const el = (name, attrs) => { const node = document.createElementNS(ns, name); for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v); return node; };
  const lastOf = rows => { const row = (rows || []).filter(p => Number.isFinite(+p[1])); return row.length ? +row[row.length - 1][1] : null; };
  const fmt = v => Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(3);
  function kpi(host, rows) {
    if (!host) return;
    host.replaceChildren();
    for (const [value, label] of rows) {
      const box = document.createElement('div');
      const strong = document.createElement('b');
      strong.textContent = value;
      const span = document.createElement('span');
      span.textContent = label;
      box.append(strong, span);
      host.append(box);
    }
  }
  function seriesPath(values, x, y, w, h) {
    if (!values.length) return '';
    const lo = Math.min(...values), hi = Math.max(...values), span = (hi - lo) || 1;
    return values.map((v, i) => {
      const px = x + (values.length === 1 ? w / 2 : (i / (values.length - 1)) * w);
      const py = y + h - ((v - lo) / span) * h;
      return (i ? 'L' : 'M') + px.toFixed(1) + ',' + py.toFixed(1);
    }).join(' ');
  }
  function drawLanes(svg, lanes) {
    svg.replaceChildren();
    const W = 760, laneH = 64, gap = 10, left = 132;
    lanes.forEach((lane, i) => {
      const y = 16 + i * (laneH + gap);
      svg.append(el('line', { x1: left, y1: y + laneH - 8, x2: W - 16, y2: y + laneH - 8, class: 'ax' }));
      const name = el('text', { x: 8, y: y + 28 });
      name.textContent = lane.label;
      svg.append(name);
      const values = lane.values.filter(v => Number.isFinite(v));
      if (!values.length) {
        const missing = el('text', { x: left, y: y + 28 });
        missing.textContent = 'not posted';
        svg.append(missing);
        return;
      }
      const d = seriesPath(values, left, y, W - left - 28, laneH - 20);
      svg.append(el('path', { d, fill: 'none', stroke: css('--ink') || '#eceee9', 'stroke-width': '1.6' }));
      const lo = Math.min(...values), hi = Math.max(...values), span = (hi - lo) || 1;
      const px = left + (values.length === 1 ? (W - left - 28) / 2 : W - left - 28);
      const py = y + (laneH - 20) - ((values[values.length - 1] - lo) / span) * (laneH - 20);
      svg.append(el('circle', { cx: px.toFixed(1), cy: py.toFixed(1), r: '4.5', fill: css('--sig') || '#ff6a2b' }));
      const reading = el('text', { x: W - 8, y: y + 16, 'text-anchor': 'end' });
      reading.textContent = fmt(values[values.length - 1]);
      svg.append(reading);
    });
    svg.setAttribute('viewBox', '0 0 760 ' + (24 + lanes.length * (laneH + gap)));
    svg.setAttribute('aria-label', lanes.map(lane => lane.label + ' ' + (lane.values.length ? fmt(lane.values[lane.values.length - 1]) : 'not posted')).join(', '));
  }
  function drawLine(svg, values, color) {
    svg.replaceChildren();
    if (!values.length) return;
    const W = +svg.viewBox.baseVal.width || 760, H = +svg.viewBox.baseVal.height || 180;
    svg.append(el('line', { x1: 8, y1: H - 22, x2: W - 8, y2: H - 22, class: 'ax' }));
    svg.append(el('path', { d: seriesPath(values, 8, 12, W - 24, H - 40), fill: 'none', stroke: color, 'stroke-width': '1.6' }));
    const lo = Math.min(...values), hi = Math.max(...values), span = (hi - lo) || 1;
    const px = values.length === 1 ? W / 2 : W - 16;
    const py = 12 + (H - 40) - ((values[values.length - 1] - lo) / span) * (H - 40);
    svg.append(el('circle', { cx: px.toFixed(1), cy: py.toFixed(1), r: '4.5', fill: css('--sig') || '#ff6a2b' }));
  }
  function drawScale(svg, values, lo, hi, ticks) {
    svg.replaceChildren();
    const W = 760, H = 220, left = 44, right = 16, top = 18, bottom = 28;
    const plotW = W - left - right, plotH = H - top - bottom, span = hi - lo || 1;
    ticks.forEach(tick => {
      const y = top + plotH - ((tick - lo) / span) * plotH;
      svg.append(el('line', { x1: left, y1: y, x2: W - right, y2: y, class: 'ax' }));
      const label = el('text', { x: 4, y: y + 4 });
      label.textContent = String(tick);
      svg.append(label);
    });
    const finite = values.filter(v => Number.isFinite(v));
    if (finite.length) {
      const d = finite.map((v, i) => {
        const x = left + (finite.length === 1 ? plotW / 2 : (i / (finite.length - 1)) * plotW);
        const y = top + plotH - ((Math.max(lo, Math.min(hi, v)) - lo) / span) * plotH;
        return (i ? 'L' : 'M') + x.toFixed(1) + ' ' + y.toFixed(1);
      }).join(' ');
      svg.append(el('path', { d, fill: 'none', stroke: css('--ink') || '#eceee9', 'stroke-width': '1.6' }));
    }
    svg.setAttribute('viewBox', '0 0 760 220');
    svg.setAttribute('aria-label', 'GPU utilisation, percent, from 0 to 100');
  }
  function drawCompare(svg, learned, rule) {
    svg.replaceChildren();
    const W = 760, H = 220, left = 44, right = 16, top = 18, bottom = 28;
    const plotW = W - left - right, plotH = H - top - bottom;
    [0, 0.5, 1].forEach(tick => {
      const y = top + plotH - tick * plotH;
      svg.append(el('line', { x1: left, y1: y, x2: W - right, y2: y, class: 'ax' }));
      const label = el('text', { x: 4, y: y + 4 });
      label.textContent = tick.toFixed(1);
      svg.append(label);
    });
    const stroke = (values, color, dash) => {
      const finite = values.filter(v => Number.isFinite(v));
      if (!finite.length) return;
      const d = finite.map((v, i) => {
        const x = left + (finite.length === 1 ? plotW / 2 : (i / (finite.length - 1)) * plotW);
        const y = top + plotH - Math.max(0, Math.min(1, v)) * plotH;
        return (i ? 'L' : 'M') + x.toFixed(1) + ' ' + y.toFixed(1);
      }).join(' ');
      const attrs = { d, fill: 'none', stroke: color, 'stroke-width': '2.2' };
      if (dash) attrs['stroke-dasharray'] = dash;
      svg.append(el('path', attrs));
    };
    stroke(rule, css('--mut') || '#949c97', '5 4');
    stroke(learned, css('--sig') || '#ff6a2b');
    svg.setAttribute('viewBox', '0 0 760 220');
    svg.setAttribute('aria-label', 'Validation finds and the loop, on a scale from 0 to 1');
  }
  function drawInstruments(obs, run) {
    const series = (run && run.series) || {};
    const trace = document.getElementById('ob-trace');
    if (trace) drawCompare(trace, (series['val/learned'] || []).map(p => +p[1]), (series['val/rule'] || []).map(p => +p[1]));
    const live = (obs && obs.pipeline && obs.pipeline.live_metrics) || {};
    const learned = lastOf(series['val/learned']), rule = lastOf(series['val/rule']);
    kpi(document.getElementById('ob-kpi'), [
      [learned == null ? '—' : learned.toFixed(3), 'Validation finds'],
      [rule == null ? '—' : rule.toFixed(3), 'Loop, same check'],
    ]);
    text('ob-rule', learned == null || rule == null
      ? 'No validation check is posted yet. A training iteration mixes scenarios, so its finds are not a result.'
      : 'Validation check, SIM: finds ' + learned.toFixed(3) + ', the loop ' + rule.toFixed(3) + '. Training iterations are a different mix and are not on this chart.');
    const samples = (obs && obs.telemetry) || [];
    const util = samples.map(s => num(s.gpu_util)).filter(v => v != null);
    const machine = document.getElementById('ob-machine');
    if (machine) drawScale(machine, util, 0, 100, [0, 50, 100]);
    const stats = (obs && obs.telemetry_stats) || {};
    const latest = samples.length ? samples[samples.length - 1] : null;
    const gpu = latest ? num(latest.gpu_util) : null;
    const temp = latest ? num(latest.temp_c) : null;
    const peak = num(stats.peak_gpu), peakT = num(stats.peak_temp);
    text('ob-machine-note', gpu == null
      ? 'No public telemetry in this window.'
      : 'GPU ' + Math.round(gpu) + '%' + (temp == null ? '' : ', ' + Math.round(temp) + '°C') + ' just now.'
        + (peak == null ? '' : ' Peak in the window ' + Math.round(peak) + '%' + (peakT == null ? '' : ' and ' + Math.round(peakT) + '°C') + '.')
        + (gpu === 0 ? ' Patrol runs on the CPU, so an idle GPU is expected.' : ''));
  }
  function drawSite(run) {
    const series = (run && run.series) || {};
    const eyes = (series.val_eyes30 || []).map(p => +p[1]);
    const quietNights = (series.val_quiet || []).map(p => +p[1]);
    const trace = document.getElementById('ob-trace');
    if (trace) {
      drawCompare(trace, eyes, quietNights);
      trace.setAttribute('aria-label', 'Eyes within 30 seconds and quiet nights, from 0 to 1');
    }
    const e = lastOf(series.val_eyes30), q = lastOf(series.val_quiet), d = lastOf(series.val_down);
    kpi(document.getElementById('ob-kpi'), [
      [e == null ? '—' : e.toFixed(3), 'Eyes within 30s'],
      [q == null ? '—' : q.toFixed(3), 'Quiet nights'],
      [d == null ? '—' : d.toFixed(3), 'Radios down'],
    ]);
    text('ob-rule', e == null
      ? 'No selection check is posted yet. The training return is not this score.'
      : 'Selection check, SIM, 100 sites. Eyes within 30s ' + e.toFixed(3) + ', quiet ' + (q == null ? '—' : q.toFixed(3)) + ', radios down ' + (d == null ? '—' : d.toFixed(3)) + '. A checkpoint is kept only when quiet is at least 0.90. The hand-rule comparison uses a different 100 sites and is posted when the seed finishes.');
    text('ob-machine-note', 'This head is a small network. The episodes run on the CPU, so an idle GPU during this run is expected.');
  }
  let drawn = null;
  async function load() {
    try {
      const [obsRes, runsRes] = await Promise.all([
        fetch('/api/observatory', { cache: 'no-store' }),
        fetch('/api/runs', { cache: 'no-store' }),
      ]);
      if (!obsRes.ok) throw new Error('registry');
      const obs = await obsRes.json();
      const listed = runsRes.ok ? ((await runsRes.json()).runs || []) : [];
      const siteRow = listed.find(r => r.status === 'running' && /site response/i.test(r.name || ''))
        || listed.find(r => /site response/i.test(r.name || ''));
      if (siteRow) {
        const body = await fetch('/api/runs/' + encodeURIComponent(siteRow.id), { cache: 'no-store' });
        if (!body.ok) throw new Error('run');
        const run = (await body.json()).run;
        paintSite(run);
        drawn = [obs, run, 'site'];
        drawSite(run);
        return;
      }
      paint(obs);
      let run = null;
      if (obs.pipeline && obs.pipeline.id) {
        const body = await fetch('/api/runs/' + encodeURIComponent(obs.pipeline.id), { cache: 'no-store' });
        if (body.ok) run = (await body.json()).run || null;
      }
      drawn = [obs, run, 'pipe'];
      drawInstruments(obs, run);
    } catch (e) {
      text('ob-chapter', 'The registry did not answer.');
      text('ob-why', 'The night is still on the machine. This page will try again.');
    }
  }
  addEventListener('fsp-theme', () => {
    if (!drawn) return;
    if (drawn[2] === 'site') drawSite(drawn[1]);
    else drawInstruments(drawn[0], drawn[1]);
  });
  load();
  setInterval(load, 8000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') load(); });
})();
