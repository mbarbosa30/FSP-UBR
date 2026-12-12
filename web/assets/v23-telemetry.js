/* Public summary of the finished v23 patrol streams. Numbers come only from v23-telemetry.json. */
(() => {
  const NS = 'http://www.w3.org/2000/svg';
  const COLORS = ['#17A398', '#E39B1B', '#3B7DDD'];
  const el = (name, attrs) => {
    const node = document.createElementNS(NS, name);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    return node;
  };
  const text = (id, value) => { const n = document.getElementById(id); if (n) n.textContent = value; };
  const found = row => row ? `${row.detected}/${row.intruders}` : '—';
  const num = (v, d = 0) => Number.isFinite(v) ? v.toFixed(d) : '—';

  function table(doc) {
    const host = document.getElementById('tel-table');
    const rows = ['<table class="tel-table"><thead><tr><th>Seed</th><th>Site</th><th>Learned</th><th>Rule</th><th>Learned time</th><th>Rule time</th><th>Learned km</th><th>Rule km</th></tr></thead><tbody>'];
    for (const seed of doc.seeds) {
      const sites = seed.sites || [];
      for (const site of sites) {
        const learned = (seed.learned || []).find(row => row.site === site);
        const rule = (seed.rule || []).find(row => row.site === site);
        rows.push(`<tr><td>${seed.seed}</td><td>${site}</td><td>${found(learned)}</td><td>${found(rule)}</td><td>${num(learned && learned.ttd_median_s)} s</td><td>${num(rule && rule.ttd_median_s)} s</td><td>${num(learned && learned.km, 1)}</td><td>${num(rule && rule.km, 1)}</td></tr>`);
      }
    }
    rows.push('</tbody></table>');
    host.innerHTML = rows.join('');
  }

  function map(seed) {
    const svg = document.getElementById('tel-map');
    const summary = seed.summary || {};
    const chart = summary.map;
    svg.replaceChildren();
    if (!chart || !Array.isArray(chart.obst)) {
      text('tel-map-cap', 'No site map in this summary.');
      return;
    }
    const g = chart.grid || chart.obst.length;
    svg.setAttribute('viewBox', `0 0 ${g} ${g}`);
    chart.obst.forEach((row, y) => {
      for (let x = 0; x < row.length; x += 1) {
        if (row[x] !== '#') continue;
        svg.append(el('rect', { x, y, width: 1, height: 1, fill: '#98A0AB', 'fill-opacity': '0.35' }));
      }
    });
    for (const spot of chart.segs || []) svg.append(el('circle', { cx: spot[0] + 0.5, cy: spot[1] + 0.5, r: 0.35, fill: '#E0533D' }));
    const tracks = summary.tracks || {};
    Object.keys(tracks).sort().forEach((rover, i) => {
      const pts = tracks[rover].map(p => `${p[0]},${p[1]}`).join(' ');
      if (!pts) return;
      svg.append(el('polyline', { points: pts, fill: 'none', stroke: COLORS[i % COLORS.length], 'stroke-width': 0.35, 'stroke-linejoin': 'round' }));
    });
    text('tel-map-cap', `Site ${seed.sites && seed.sites[0]} · rover tracks from the learned stream. Grey blocks are obstacles. Coral dots are fence segments. Teal, amber and blue are rovers 0, 1 and 2.`);
  }

  function hits(seed) {
    const host = document.getElementById('tel-hits');
    const bins = (seed.summary || {}).hits_per_bin || {};
    const names = Object.keys(bins);
    host.replaceChildren();
    if (!names.length) return;
    const peak = Math.max(1, ...names.flatMap(name => bins[name]));
    for (const name of names) {
      const row = document.createElement('div');
      const label = document.createElement('b');
      const bar = document.createElement('i');
      label.textContent = `${name} ${bins[name].reduce((a, b) => a + b, 0)}`;
      for (const n of bins[name]) {
        const cell = document.createElement('span');
        const fill = document.createElement('b');
        fill.style.height = `${Math.round(100 * n / peak)}%`;
        cell.append(fill);
        bar.append(cell);
      }
      row.append(label, bar);
      host.append(row);
    }
  }

  function battery(seed) {
    const svg = document.getElementById('tel-bat');
    const series = ((seed.summary || {}).battery) || {};
    svg.replaceChildren();
    const rows = Object.keys(series).sort().map(rover => series[rover]).filter(v => v.length > 1);
    if (!rows.length) return;
    const xs = rows.flat().map(p => p[0]);
    const ys = rows.flat().map(p => p[1]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const X = t => 8 + (t - x0) / Math.max(0.001, x1 - x0) * 304;
    const Y = w => 124 - (w - y0) / Math.max(0.001, y1 - y0) * 108;
    rows.forEach((pts, i) => {
      svg.append(el('polyline', {
        points: pts.map(p => `${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`).join(' '),
        fill: 'none', stroke: COLORS[i % COLORS.length], 'stroke-width': 2
      }));
    });
    svg.append(el('text', { x: 8, y: 14, fill: '#98A0AB', 'font-size': 11 }));
    svg.lastChild.textContent = `Battery on the first site, ${y0.toFixed(0)}–${y1.toFixed(0)} Wh`;
  }

  function note(seed) {
    const sha = (seed.sha256 || '').slice(0, 12);
    const why = String(seed.ships_why || '').replace(/held-out sites/gi, 'the development panel');
    text('tel-note', `Seed ${seed.seed} ships ${seed.ships || '—'}. ${seed.events} learned events. Stream sha256 ${sha}. Offline scorer ${seed.offline_agrees ? 'agrees' : 'does not agree'} with the episode ends. ${why} Sites 100 to 139 are a development panel, not a sealed result.`);
  }

  function show(doc, index) {
    const seed = doc.seeds[index];
    document.querySelectorAll('#tel-seeds button').forEach((button, i) => button.setAttribute('aria-pressed', String(i === index)));
    map(seed);
    hits(seed);
    battery(seed);
    note(seed);
  }

  fetch('/sim/v23-telemetry.json', { credentials: 'omit' }).then(r => r.ok ? r.json() : null).then(doc => {
    if (!doc || doc.recipe !== 'fsp-wide-v23' || !Array.isArray(doc.seeds) || !doc.seeds.length) {
      text('tel-status', 'The telemetry summary did not load.');
      return;
    }
    text('tel-status', `${doc.seeds.length} seeds · ${doc.status} · ${doc.as_of.replace('T', ' ').slice(0, 16)} UTC`);
    table(doc);
    const bar = document.getElementById('tel-seeds');
    doc.seeds.forEach((seed, i) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = `Seed ${seed.seed}`;
      button.addEventListener('click', () => show(doc, i));
      bar.append(button);
    });
    show(doc, 0);
  }).catch(() => text('tel-status', 'The telemetry summary did not load.'));
})();
