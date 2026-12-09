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
    fleet_false_alerts_per_h: { label: 'False alerts per fleet-hour', format: v => v.toFixed(2) },
    stuck_per_6h: { label: 'Stuck events per shift', format: v => v.toFixed(2) },
    stranded_per_6h: { label: 'Stranded robots per shift', format: v => v.toFixed(2) },
    delta: { label: 'Paired detection difference vs rule', format: signedPoints },
  };
  let report;

  function optionList(options) {
    return Object.entries(options).map(([v, name]) => `<option value="${escape(v)}">${escape(name)}</option>`).join('');
  }

  function render() {
    if (!report) return;
    const metric = filters.metric.value;
    const { grid, terrain, rovers } = Object.fromEntries(['grid','terrain','rovers'].map(k => [k, Number(filters[k].value)]));
    const slice = report.cells.filter(c => c.grid === grid && c.terrain === terrain && c.rovers === rovers);
    const value = cell => metric === 'delta' ? cell.vs_rule?.mean : cell.metrics[metric];
    const values = slice.map(value).filter(Number.isFinite);
    const lo = Math.min(0, ...values), hi = Math.max(0, ...values);
    const color = v => metric === 'delta' ? (Math.abs(v) / (Math.max(hi,-lo) || 1)) : (v - lo) / (hi - lo || 1);
    const axes = report.axes;
    root.querySelector('thead tr').innerHTML = '<th scope="col">Platform / sensors</th>' +
      Object.values(axes.strategy).map(name => `<th scope="col">${escape(name)}</th>`).join('');
    rows.innerHTML = Object.entries(axes.platform).flatMap(([platform, name]) => Object.entries(axes.kit).map(([kit, kitName]) => {
      const sensorNames = kit === 'camera' ? 'camera' : report.configured_kits[platform].join(', ');
      const cells = Object.keys(axes.strategy).map(strategy => {
        const cell = slice.find(row => row.platform === platform && row.kit === kit && row.strategy === strategy);
        const v = cell && value(cell);
        if (!Number.isFinite(v)) return '<td>—</td>';
        const paired = cell.vs_rule;
        const detail = metric === 'delta'
          ? (paired.ci95?.map(signedPoints).join(' to ') || 'Interval unavailable') + ` · ${paired.sites} paired sites`
          : `${cell.detection_events}/${cell.events} detections`;
        return `<td class="an-crossed-cell" data-negative="${v < 0}" style="--level:${Math.round(color(v) * 55)}%"><b>${metrics[metric].format(v)}</b><small>${escape(detail)}</small></td>`;
      });
      return `<tr><th scope="row">${escape(name)}<small>${escape(kitName)} · ${escape(sensorNames)}</small></th>${cells.join('')}</tr>`;
    })).join('');
    root.querySelector('caption').textContent = metrics[metric].label;
    root.querySelector('#an-crossed-note').textContent = metric === 'delta'
      ? 'Percentage-point difference against the ground-station rule on the same sites. Intervals bootstrap the paired sites. The rule column is zero by construction.'
      : 'Numbers are simulated. Shading encodes the displayed metric within this slice. Camera-only and configured sensor suites use the same site seeds.';
  }

  async function load() {
    try {
      const response = await fetch('/assets/patrol-crossed-v1.json');
      if (!response.ok) throw new Error('Benchmark unavailable');
      report = await response.json();
      if (report.schema !== 'fsp.patrol-crossed/1' || report.completed_episodes !== report.planned_episodes ||
          report.cells.length !== report.planned_cells) throw new Error('Benchmark incomplete');
      filters.grid.innerHTML = optionList(Object.fromEntries(report.axes.grid.map(g => [g,`${g * report.cell_m} m square`])));
      filters.terrain.innerHTML = optionList(report.axes.terrain);
      filters.rovers.innerHTML = optionList(Object.fromEntries(report.axes.rovers.map(r => [r,String(r)])));
      filters.metric.innerHTML = optionList(Object.fromEntries(Object.entries(metrics).map(([k,v]) => [k,v.label])));
      for (const select of Object.values(filters)) select.disabled = false;
      status.textContent = `${report.cells.length} configurations · ${report.completed_episodes} simulated shifts · ${report.site_seeds.length} paired site seeds per cell`;
      render();
    } catch (error) {
      status.textContent = error.message;
    }
  }

  root.addEventListener('change', render);
  load();
})();
