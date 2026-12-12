'use strict';
(() => {
  const { number, shown } = FSPSite;
  const byId = id => document.getElementById(id);
  const text = (id, value) => { byId(id).textContent = value; };
  const el = (name, attrs) => {
    const node = document.createElementNS('http://www.w3.org/2000/svg', name);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    return node;
  };
  const label = (svg, x, y, value, anchor = 'start') => {
    const node = el('text', { x, y, 'text-anchor': anchor });
    node.textContent = value;
    svg.append(node);
  };

  function kpi(id, keys, { labels, snapshot }) {
    const host = byId(id);
    host.replaceChildren();
    for (const key of keys) {
      const box = document.createElement('div');
      const strong = document.createElement('b');
      strong.textContent = shown(snapshot[key]);
      const span = document.createElement('span');
      span.textContent = labels[key];
      box.append(strong, span);
      host.append(box);
    }
  }

  // This is a deliberate, dated export from a local-only campaign. Never
  // feed it to the public run resolver, heartbeat indicator or live chart.
  const wideStages = [
    'Navigation', 'Dataset audit', 'Reward sanity', 'Ear layout', 'Matched controls', 'RF-DETR training',
    'Vision evaluation', 'ONNX export', 'Export parity', 'Hearing training',
    'Paired fixture', 'Vision and sound replay', 'Site and movement training', 'Shift verification',
    'Patrol seed 0', 'Patrol seed 1', 'Patrol seed 2', 'Patrol comparison',
    ...Array(27).fill('Hardware and patrol comparisons'), 'Transfer', 'Physical handoff'
  ];
  let sharedWide = false;
  let registryActive = false;
  let wideSnapshot = null;

  function updateHeader() {
    byId('registry-strip').hidden = sharedWide && !registryActive;
    if (sharedWide && !registryActive && wideSnapshot) {
      const d = wideSnapshot;
      byId('site-pill').href = '#campaign';
      text('site-pill', `v23 · stage ${d.stage} of ${d.total} · ${d.as_of.slice(0, 16).replace('T', ' ')} UTC`);
    }
  }

  function paintWide(d) {
    const fields = ['label','recipe','scope','release','as_of','status','stage','total','completed',
      'images','control_shifts','epoch','epochs','step','note'];
    const count = n => Number.isSafeInteger(n) && n >= 0;
    const states = {running:'In progress at capture', completed:'Completed', failed:'Failed', cancelled:'Cancelled'};
    if (!d || d.label !== 'SIM' || d.recipe !== 'fsp-wide-v23' || d.scope !== 'development'
      || d.release !== false || Object.keys(d).some(k => !fields.includes(k))
      || !Object.hasOwn(states, d.status) || d.total !== wideStages.length
      || !count(d.stage) || !d.stage || d.stage > d.total || !count(d.completed)
      || (d.status === 'completed' ? d.stage !== d.total || d.completed !== d.total : d.completed !== d.stage - 1)
      || typeof d.as_of !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(d.as_of)
      || !Number.isFinite(Date.parse(d.as_of)) || !count(d.images) || !count(d.control_shifts)
      || (d.note != null && typeof d.note !== 'string')) return;
    const parts = [`${d.completed} of ${d.total} stages complete`];
    if (d.stage === 6 && d.epoch != null) {
      if (!count(d.epoch) || !d.epoch || !count(d.epochs) || d.epoch > d.epochs || !count(d.step)) return;
      parts.push(`Epoch ${d.epoch} of ${d.epochs} planned`, `Logged step ${d.step}`);
    }
    text('wide-stage', d.status === 'failed' && d.note
      ? `DGX · v23 · ${d.note}`
      : `DGX · v23 · Stage ${d.stage}/${d.total} · ${wideStages[d.stage-1]}`);
    text('wide-progress', parts.join(' · '));
    text('wide-asof', `Snapshot · ${d.as_of.slice(0,16).replace('T',' ')} UTC · ${states[d.status]} · No live feed`);
    text('wide-evidence', `${d.completed}/${d.total} · ${d.images.toLocaleString('en-US')} images`);
    byId('wide-status').hidden = false;
    sharedWide = true;
    wideSnapshot = d;
    updateHeader();
  }

  function paintSite(site) {
    const { run, state, version, progress, clock, source, snapshot, labels } = site;
    const v19 = version === 'v19';
    const title = ['SIM', 'Public site training', version, state, site.partial && 'Details unavailable'].filter(Boolean).join(' · ');
    if (byId('site-status').textContent !== title) text('site-status', title);
    byId('site-status').dataset.state = state;
    text('site-registry', site.v17Only ? 'Public site registry: v17 only. No v18 or v19 site run is listed.' : '');
    const traceKeys = v19 ? ['val_eyes30', 'val_review', 'val_quiet'] : ['val_eyes30', 'val_quiet'];
    const scores = run && traceKeys.some(k => number(snapshot[k]) != null)
      ? (site.checks.length ? 'Check ' + snapshot.step : 'Snapshot') + ': eyes ' + shown(snapshot.val_eyes30)
        + (v19 ? ' · delivery ' + shown(snapshot.val_review) : '') + ' · quiet ' + shown(snapshot.val_quiet) : '';
    const detail = run ? [progress, scores || source].filter(Boolean).join(' · ') : 'Check the public registry for other runs.';
    text('site-progress', version === 'v17' && state === 'Finished'
      ? 'Earlier response experiment · final selection check below. The transfer study is a separate record.' : detail);
    text('ob-kicker', title);
    text('ob-hero-s', (clock || 'The clock depends on the benchmark.') + ' Selection checks do not prove transfer to a held-out site.');
    text('ob-why', run ? (v19
      ? 'False pages per hour estimate interruptions, not minutes spent reviewing alerts. Qualification applies only to this SIM check.'
      : 'These scores are for checkpoint selection, not a final comparison with the hand rule.')
      : 'Site metrics are unavailable. The other posted experiments are separate records.');
    const eps = number(run?.config?.eps);
    text('ob-now', run ? [run.id, progress, eps && eps + ' episodes per iteration', source].filter(Boolean).join(' · ') : '');
    text('ob-rule', run ? source + ' Held-out site transfer remains unproven.' : state + '.');
    for (const id of ['site-link', 'ob-run']) {
      const link = byId(id);
      link.href = run ? '/hub/#/run/' + encodeURIComponent(run.id) : '/hub/#/runs';
      link.textContent = run ? 'Open training run →' : 'Browse runs';
    }
    registryActive = state === 'Running' || state === 'Stalled';
    const pill = byId('site-pill');
    if (registryActive && run) {
      pill.dataset.runPill = '1';
      pill.href = '/hub/#/run/' + encodeURIComponent(run.id);
      pill.textContent = state;
    } else delete pill.dataset.runPill;
    updateHeader();
    const rail = byId('ob-rail');
    const spine = byId('ob-spine');
    rail.replaceChildren();
    spine.replaceChildren();
    const keys = run ? Object.keys(labels) : [];
    const value = key => key === 'val_attempted_bytes' && snapshot[key] != null
      ? snapshot[key].toLocaleString('en-US') : shown(snapshot[key]);
    rail.setAttribute('aria-label', run ? keys.map(key => labels[key] + ' ' + value(key)).join(', ') : state);
    for (const key of keys) {
      const seg = document.createElement('i');
      seg.dataset.state = number(snapshot[key]) == null ? 'unreported' : 'done';
      seg.title = labels[key] + ' ' + value(key);
      rail.append(seg);
      const li = document.createElement('li');
      li.dataset.state = seg.dataset.state;
      const dot = document.createElement('i');
      dot.className = 'mark';
      const name = document.createElement('span');
      name.textContent = labels[key];
      const reading = document.createElement('em');
      reading.textContent = value(key);
      li.append(dot, name, reading);
      spine.append(li);
    }
    kpi('ob-meters', keys.slice(0, v19 ? 5 : 4), site);
    kpi('ob-kpi', run ? traceKeys : [], site);
  }

  function paintDevelopment(report) {
    const table = byId('site-report-table');
    const panel = byId('site-report-data');
    const filter = byId('site-report-filter');
    filter.hidden = true;
    table.replaceChildren();
    panel.hidden = !report;
    if (!report) {
      text('site-report-status', 'No valid local v19 report available.');
      return;
    }
    const { arms, training } = report;
    text('site-report-status', training
      ? 'Training at export: ' + training.status + ' · ' + training.completed_seeds + ' seeds completed.'
      : 'No training status in this export.');
    const joint = arms.filter(a => /^joint seed \d+$/.test(a.name));
    if (!joint.length) return comparisonTable(table, arms);
    const choices = byId('site-report-view');
    const rates = joint.map(a => a.review * 100);
    const low = Math.min(...rates), high = Math.max(...rates);
    const summary = !high ? 'No joint policy delivered a notification within both deadlines.'
      : low === high ? 'Timely delivery: ' + high.toFixed(1) + '%.'
      : 'Timely delivery ranged from ' + low.toFixed(1) + '% to ' + high.toFixed(1) + '%.';
    text('site-report-range', joint.filter(a => a.qualified).length + '/' + joint.length
      + ' joint policies met the SIM gate. ' + summary);
    const add = (value, label) => {
      const item = document.createElement('option');
      item.value = value;
      item.textContent = label;
      choices.append(item);
    };
    choices.replaceChildren();
    add('joint', 'All joint seeds and controls');
    for (const arm of joint) {
      const seed = arm.name.split(' ').at(-1);
      add(seed, 'Seed ' + seed + ' · compare each layer');
    }
    add('all', 'All policies');
    const redraw = () => {
      const selected = choices.value || 'joint';
      const visible = arms.filter(a => selected === 'all' || !/ seed \d+$/.test(a.name)
        || (selected === 'joint' ? joint.includes(a) : a.name.endsWith(' seed ' + selected)));
      comparisonTable(table, visible);
      panel.scrollLeft = 0;
    };
    choices.onchange = redraw;
    filter.hidden = false;
    redraw();
  }

  function comparisonTable(table, arms) {
    table.replaceChildren();
    const head = document.createElement('thead');
    const body = document.createElement('tbody');
    function row(name, read, header = false) {
      const tr = document.createElement('tr');
      const label = document.createElement('th');
      label.scope = header ? 'col' : 'row';
      label.textContent = name;
      tr.append(label);
      for (const arm of arms) {
        const cell = document.createElement(header ? 'th' : 'td');
        if (header) cell.scope = 'col';
        cell.textContent = read(arm);
        tr.append(cell);
      }
      (header ? head : body).append(tr);
    }
    const percent = value => (100 * value).toFixed(1) + '%';
    row('Policy', a => a.name, true);
    row('Sites', a => a.sites);
    row('Events', a => a.events);
    row('Eyes by 30s', a => percent(a.eyes30));
    row('Eyes + delivery by 60s', a => percent(a.review));
    row('Quiet empty shifts', a => percent(a.quiet));
    row('False pages / h · empty', a => shown(a.false_per_h));
    row('False pages / h · active', a => shown(a.mixed_false_per_h));
    row('SIM qualification', a => a.qualified ? 'Met' : 'Not met');
    row('Energy · Wh/h', a => shown(a.wh_per_h));
    row('Stale coverage', a => percent(a.stale_share));
    row('Attempted bytes', a => a.attempted_bytes.toLocaleString('en-US'));
    table.append(head, body);
  }

  function axis(svg, max, description) {
    svg.replaceChildren();
    svg.setAttribute('viewBox', '0 0 760 226');
    svg.setAttribute('aria-label', description);
    svg.toggleAttribute('hidden', !description);
    if (!description) return;
    for (const value of [0, max / 2, max]) {
      const y = 186 - 154 * value / max;
      svg.append(el('line', { x1: 48, y1: y, x2: 730, y2: y, class: 'ax' }));
      label(svg, 4, y + 4, value);
    }
  }

  function plot(svg, rows, x, y, color, dash, restart) {
    let d = '', previous = null;
    for (const row of rows) {
      const cy = y(row);
      if (cy == null) { previous = null; continue; }
      const cx = x(row);
      d += (previous && !restart(previous, row) ? 'L' : 'M') + cx + ' ' + cy;
      svg.append(el('circle', { cx, cy, r: dash ? 4 : 3, fill: color }));
      previous = row;
    }
    if (d) svg.append(el('path', { d, fill: 'none', stroke: color, 'stroke-width': 2, 'stroke-dasharray': dash || 'none' }));
  }

  function drawSite({ checks = [], every, iters, version }) {
    const svg = byId('ob-trace');
    const delivery = version === 'v19' && checks.some(row => row.val_review != null);
    const rows = checks.filter(row => row.val_eyes30 != null || row.val_quiet != null || (delivery && row.val_review != null));
    const title = delivery ? 'Eyes, page delivery and quiet nights' : 'Eyes within 30 seconds, beside quiet nights';
    text('trace-title', title + '.');
    text('trace-delivery', delivery ? 'The dotted line shows timely delivery, not human review. ' : '');
    axis(svg, 1, rows.length ? 'SIM · ' + title + ' by step, ' + rows.length + ' selection checks' : '');
    if (!rows.length) return;
    const first = rows[0], last = rows.at(-1);
    const x = row => first === last ? 389 : 48 + (row.step - first.step) * 682 / (last.step - first.step);
    const restart = (a, b) => a.seed !== b.seed || b.step - a.step > every;
    let edge = -Infinity;
    rows.forEach((row, i) => {
      if (rows[i - 1]?.seed === row.seed) return;
      const left = x(row);
      if (i) svg.append(el('line', { x1: left, x2: left, y1: 26, y2: 192, class: 'ax', 'stroke-dasharray': '3 4' }));
      if (left - edge > 78) {
        label(svg, left, 16, 'Seed ' + row.seed, left > 680 ? 'end' : 'start');
        edge = left;
      }
    });
    if (first !== last) label(svg, 48, 215, 'Step ' + first.step);
    label(svg, x(last), 215, 'Step ' + last.step, first === last ? 'middle' : 'end');
    const line = (key, color, dash) => plot(svg, checks, x,
      row => row[key] == null ? null : 186 - 154 * row[key], color, dash, restart);
    line('val_quiet', 'var(--mut)', '5 4');
    line('val_eyes30', 'var(--sig)');
    if (delivery) line('val_review', 'var(--ink)', '2 5');
    if (first.seed !== last.seed) {
      text('ob-rule', byId('ob-rule').textContent + ' ' + iters + ' iterations per seed.');
    }
  }

  function drawMachine(obs) {
    const svg = byId('ob-machine');
    const samples = Array.isArray(obs?.telemetry) ? obs.telemetry : [];
    const rows = samples.map((s, i) => ({ i, t: Date.parse(s?.t), gpu: number(s?.gpu_util), temp: number(s?.temp_c) }));
    const latest = rows.filter(row => row.gpu != null).at(-1);
    axis(svg, 100, latest ? 'Public GPU utilisation, 0 to 100 percent, latest sample ' + latest.gpu + '%' : '');
    if (!latest) {
      text('ob-machine-note', obs ? 'No public GPU readings in this window.' : 'Machine telemetry unavailable.');
      return;
    }
    const first = rows[0], last = rows.at(-1);
    const timed = rows.every(row => Number.isFinite(row.t)) && first.t < last.t;
    const x = row => first === last ? 389 : 48 + 682 * (timed ? (row.t - first.t) / (last.t - first.t) : row.i / last.i);
    plot(svg, rows, x, row => row.gpu == null ? null : 186 - 1.54 * row.gpu, 'var(--ink)', false,
      (a, b) => timed && b.t - a.t > 3600000);
    const peak = number(obs.telemetry_stats?.peak_gpu);
    const time = Number.isFinite(latest.t) ? ' at ' + new Date(latest.t).toLocaleString() : '';
    text('ob-machine-note', 'Latest GPU sample' + time + ': ' + latest.gpu + '%'
      + (latest.temp == null ? '' : ', ' + latest.temp + '°C') + '.'
      + (peak == null ? '' : ' Window peak: ' + peak + '%.') + ' Machine-wide, not attributed to this run.');
  }

  FSPSite.watch(({ site, obs }) => {
    paintSite(site);
    drawSite(site);
    drawMachine(obs);
  });
  FSPSite.development.then(paintDevelopment);
  function paintBoard(d) {
    const host = byId('wide-board');
    if (!host || !d || d.recipe !== 'fsp-wide-v23' || !Array.isArray(d.stats) || !Array.isArray(d.charts)) return;
    host.replaceChildren();
    const stats = document.createElement('div');
    stats.className = 'wide-stats';
    for (const item of d.stats) {
      if (typeof item.label !== 'string' || typeof item.value !== 'string') return;
      const cell = document.createElement('div');
      const value = document.createElement('b');
      const label = document.createElement('span');
      value.textContent = item.value;
      label.textContent = item.label;
      cell.append(value, label);
      stats.append(cell);
    }
    host.append(stats);
    if (typeof d.note === 'string' && d.note) {
      const note = document.createElement('p');
      note.className = 'small';
      note.textContent = d.note;
      host.append(note);
    }
    const charts = document.createElement('div');
    charts.className = 'wide-charts';
    for (const chart of d.charts) {
      if (typeof chart.title !== 'string' || !Number.isFinite(chart.max) || chart.max <= 0 || !Array.isArray(chart.rows)) return;
      const block = document.createElement('section');
      const title = document.createElement('h3');
      title.textContent = chart.title;
      block.append(title);
      for (const row of chart.rows) {
        if (typeof row.name !== 'string' || !Number.isFinite(row.value)) return;
        const line = document.createElement('div');
        line.className = 'wide-bar';
        const name = document.createElement('span');
        const track = document.createElement('i');
        const fill = document.createElement('b');
        const num = document.createElement('em');
        name.textContent = row.name;
        const parsed = Number(String(row.text || '').replace('−', '-').replace(/[^0-9.-]/g, ''));
        const magnitude = Number.isFinite(parsed) ? parsed : row.value;
        const width = Math.max(0, Math.min(100, (Math.abs(magnitude) / chart.max) * 100));
        if (magnitude < 0) fill.setAttribute('data-sign', 'neg');
        fill.setAttribute('style', 'width:' + width.toFixed(1) + '%');
        track.append(fill);
        num.textContent = row.text || String(row.value);
        line.append(name, track, num);
        block.append(line);
      }
      charts.append(block);
    }
    host.append(charts);
  }

  FSPSite.get('/sim/site-v23-progress.json').then(paintWide);
  FSPSite.get('/sim/site-v23-board.json').then(paintBoard);

  const replay = byId('site-replay');
  const head = path => fetch(path, { method: 'HEAD', credentials: 'omit' });
  Promise.all([head(replay.href), head('/sim/site-replay.json')]).then(([page, data]) => {
    if (page.ok && data.ok && page.headers.get('content-type')?.includes('text/html')
      && data.headers.get('content-type')?.includes('application/json')
      && /^\/sim\/site-replay(?:\.html)?\/?$/.test(new URL(page.url).pathname)) replay.hidden = false;
  }).catch(() => {});
})();
