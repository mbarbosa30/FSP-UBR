'use strict';

(() => {
  const root = document.querySelector('#an-crossed');
  if (!root) return;
  const status = root.querySelector('[role=status]');
  const rows = root.querySelector('tbody');
  const filters = Object.fromEntries([...root.querySelectorAll('select')].map(select => [select.name, select]));
  const escape = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const percent = value => `${(100 * value).toFixed(1)}%`;
  const signedPoints = value => `${value > 0 ? '+' : ''}${(100 * value).toFixed(1)} pp`;
  const metrics = {
    detect_rate: { label: 'Detection', format: percent },
    coverage: { label: 'Fresh coverage', format: percent },
    wh_per_detection: { label: 'Wh per detection', format: v => v.toFixed(1) },
    fresh_m_per_wh: { label: 'Fresh fence metres per Wh', format: v => v.toFixed(1) },
    detections_per_rover_h: { label: 'Detections per rover-hour', format: v => v.toFixed(3) },
    fleet_false_alerts_per_h: { label: 'Raw sensor false alarms per fleet-hour (before confirmation)', format: v => v.toFixed(2) },
    confirmed_rate: { label: 'Confirmed share of intruders', format: percent },
    false_confirmed_per_h: { label: 'Confirmed false alerts per fleet-hour', format: v => v.toFixed(3) },
    stuck_per_6h: { label: 'Stuck events per shift', format: v => v.toFixed(2) },
    stranded_per_6h: { label: 'Stranded robots per shift', format: v => v.toFixed(2) },
    delta: { label: 'Paired detection difference vs rule', format: signedPoints },
  };
  let report;

  function assumedTag(platform) {
    const list = report.assumed_specs?.[platform] || [];
    return list.length ? '<small class="an-assumed" title="' + escape(list.join('; ')) + '">ASSUMED specs: ' + list.length + '</small>' : '';
  }

  function renderAssumed() {
    const specs = report.assumed_specs;
    if (!specs) return;
    let box = root.querySelector('#an-crossed-assumed');
    if (!box) { box = document.createElement('details'); box.id = 'an-crossed-assumed'; root.querySelector('#an-crossed-note').after(box); }
    box.innerHTML = '<summary>ASSUMED specs behind these results</summary>' + Object.entries(report.axes.platform).map(([k, name]) =>
      '<p><b>' + escape(name) + '</b></p><ul>' + (specs[k] || []).map(x => '<li>' + escape(x) + '</li>').join('') + '</ul>').join('') +
      '<p class="note">None of these has a datasheet or field measurement behind it yet. Cells marked cannot hold the fence use the best-case lap rule: ' + escape(report.feasibility_rule || '') + '.</p>';
  }

  function optionList(options) {
    return Object.entries(options).map(([v, name]) => `<option value="${escape(v)}">${escape(name)}</option>`).join('');
  }

  function render() {
    if (!report) return;
    const metric = filters.metric.value;
    const { grid, terrain, rovers } = Object.fromEntries(['grid','terrain','rovers'].map(k => [k, Number(filters[k].value)]));
    const slice = report.cells.filter(c => c.grid === grid && c.terrain === terrain && c.rovers === rovers);
    const value = cell => metric === 'delta' ? cell.vs_rule?.mean : cell.metrics[metric];
    const holds = cell => !cell.feasibility?.infeasible;
    renderSliceSummary({ grid, terrain, rovers, holdCount: slice.filter(holds).length, infeasibleCount: slice.filter(c => !holds(c)).length, total: slice.length });
    const values = slice.filter(holds).map(value).filter(Number.isFinite);
    const lo = Math.min(0, ...values), hi = Math.max(0, ...values);
    const color = v => metric === 'delta' ? (Math.abs(v) / (Math.max(hi,-lo) || 1)) : (v - lo) / (hi - lo || 1);
    const axes = report.axes;
    root.querySelector('thead tr').innerHTML = '<th scope="col">Platform / sensors</th>' +
      Object.values(axes.strategy).map(name => `<th scope="col">${escape(name)}</th>`).join('');
    rows.innerHTML = Object.entries(axes.platform).flatMap(([platform, name]) => Object.entries(axes.kit).map(([kit, kitName]) => {
      const sensorNames = kit === 'camera' ? 'camera' : report.configured_kits[platform].join(', ');
      const cells = Object.keys(axes.strategy).map(strategy => {
        const cell = slice.find(row => row.platform === platform && row.kit === kit && row.strategy === strategy);
        if (cell && !holds(cell)) {
          const f = cell.feasibility;
          return '<td class="an-crossed-cell an-crossed-infeasible"><b>Cannot hold the fence at this site</b><small>' +
            escape('best-case lap ' + f.lap_s_median.toLocaleString('en') + ' s, limit ' + f.max_stale_s + ' s · not a detection rate') + '</small></td>';
        }
        const v = cell && value(cell);
        if (!Number.isFinite(v)) return '<td>—</td>';
        const paired = cell.vs_rule;
        const detail = metric === 'delta'
          ? (paired.ci95?.map(signedPoints).join(' to ') || 'Interval unavailable') + ` · ${paired.sites} paired sites`
          : `${cell.detection_events}/${cell.events} detections`;
        return `<td class="an-crossed-cell" data-negative="${v < 0}" style="--level:${Math.round(color(v) * 55)}%"><b>${metrics[metric].format(v)}</b><small>${escape(detail)}</small></td>`;
      });
      return `<tr><th scope="row">${escape(name)}<small>${escape(kitName)} · ${escape(sensorNames)}</small>${assumedTag(platform)}</th>${cells.join('')}</tr>`;
    })).join('');
    root.querySelector('caption').textContent = metrics[metric].label;
    root.querySelector('#an-crossed-note').textContent = metric === 'delta'
      ? 'Percentage-point difference against the ground-station rule on the same sites. Intervals bootstrap the paired sites. The rule column is zero by construction.'
      : 'Numbers are simulated. Shading encodes the displayed metric within this slice. Camera-only and configured sensor suites use the same site seeds.';
  }

  function sliceHasHold(grid, terrain, rovers) {
    return report.cells.some(c => c.grid === grid && c.terrain === terrain && c.rovers === rovers && !c.feasibility?.infeasible);
  }

  function applyParams() {
    // A shared link restores the exact slice when it names valid values.
    const params = new URLSearchParams(location.search);
    const applied = {};
    for (const [key, select] of Object.entries(filters)) {
      const value = params.get(key);
      applied[key] = value != null && [...select.options].some(o => o.value === value);
      if (applied[key]) select.value = value;
    }
    return applied;
  }

  function defaultFeasibleRovers() {
    // The first grid/terrain/rovers values open on a slice where nothing holds
    // the fence. Default to the smallest rover count whose slice holds at all.
    const grid = Number(filters.grid.value), terrain = Number(filters.terrain.value);
    const feasible = report.axes.rovers.find(r => sliceHasHold(grid, terrain, r));
    if (feasible != null) filters.rovers.value = String(feasible);
  }

  function writeParams() {
    const params = new URLSearchParams();
    for (const [key, select] of Object.entries(filters)) params.set(key, select.value);
    history.replaceState(null, '', `${location.pathname}?${params}${location.hash}`);
  }

  function renderSliceSummary({ grid, terrain, rovers, holdCount, infeasibleCount, total }) {
    let line = root.querySelector('#an-crossed-slice');
    if (!line) { line = document.createElement('p'); line.id = 'an-crossed-slice'; line.className = 'note'; root.querySelector('#an-crossed-note').after(line); }
    const terrainName = report.axes.terrain[terrain] ?? terrain;
    line.textContent = total
      ? `${rovers} ${rovers === 1 ? 'rover' : 'rovers'} · ${grid * report.cell_m} m square · terrain ${terrainName}: ${holdCount} of ${total} configurations hold the fence${infeasibleCount ? `, ${infeasibleCount} cannot` : ''}.`
      : 'No configurations in this slice.';
  }

  async function load() {
    try {
      let response = await fetch('/assets/patrol-crossed-v2.json');
      if (!response.ok) response = await fetch('/assets/patrol-crossed-v1.json');
      if (!response.ok) throw new Error('Benchmark unavailable');
      report = await response.json();
      if (!['fsp.patrol-crossed/1', 'fsp.patrol-crossed/2'].includes(report.schema)) throw new Error('Benchmark schema unknown');
      if (!report.cells.some(c => c.metrics.confirmed_rate !== undefined)) { delete metrics.confirmed_rate; delete metrics.false_confirmed_per_h; }
      if ( report.completed_episodes !== report.planned_episodes ||
          report.cells.length !== report.planned_cells) throw new Error('Benchmark incomplete');
      filters.grid.innerHTML = optionList(Object.fromEntries(report.axes.grid.map(g => [g,`${g * report.cell_m} m square`])));
      filters.terrain.innerHTML = optionList(report.axes.terrain);
      filters.rovers.innerHTML = optionList(Object.fromEntries(report.axes.rovers.map(r => [r,String(r)])));
      filters.metric.innerHTML = optionList(Object.fromEntries(Object.entries(metrics).map(([k,v]) => [k,v.label])));
      const applied = applyParams();
      if (!applied.rovers) defaultFeasibleRovers();
      for (const select of Object.values(filters)) select.disabled = false;
      status.textContent = `${report.cells.length} configurations · ${report.completed_episodes} simulated shifts · ${report.site_seeds.length} paired site seeds per cell · SIM`;
      renderAssumed();
      render();
    } catch (error) {
      status.textContent = error.message;
    }
  }

  root.addEventListener('change', () => { writeParams(); render(); });
  load();
})();
