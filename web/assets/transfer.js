'use strict';
(() => {
  const budgets = [0, .5, 1, 2, 4];
  const labels = {
    physical: 'Time and energy per metre', map_error: 'A’s map errors',
    different_route: 'A drove another route', fleet: 'Fleet knowledge only',
    wrong_site: 'History from the wrong site', site: 'Fleet + A’s map errors',
    cold: 'Map and hardware only', direct_copy: 'Untranslated map errors',
  };
  const arms = {
    followup: ['physical', 'map_error', 'different_route', 'fleet', 'wrong_site'],
    original: ['site', 'direct_copy', 'fleet', 'cold', 'wrong_site'],
  };
  const finite = x => Number.isFinite(x) && x >= 0;
  const fraction = x => finite(x) && x <= 1;
  const estimate = x => Number.isFinite(x?.mean) && Array.isArray(x.ci95)
    && x.ci95.length === 2 && x.ci95.every(Number.isFinite) && x.ci95[0] <= x.ci95[1];
  const series = (panel, key) => key === 'direct_copy' ? panel.exploratory?.direct_copy : panel.arms?.[key];

  function validPanel(panel, keys) {
    if (panel?.sites !== 100 || !fraction(panel.shared_fraction) || !finite(panel.mean_source_hours)
      || !estimate(panel.savings?.fleet) || !estimate(panel.savings_if_new_survey)) return false;
    return keys.every(key => {
      const a = series(panel, key);
      if (!Array.isArray(a?.points) || a.points.length !== budgets.length || !finite(a.capped_hours)
        || a.capped_hours > 4 || !Number.isInteger(a.censored)) return false;
      let reached = 0;
      let capped = 0;
      for (const [i, point] of a.points.entries()) {
        if (point?.hours !== budgets[i] || !finite(point.time) || !finite(point.energy)
          || !Number.isInteger(point.reached) || point.reached < reached || point.reached > panel.sites) return false;
        capped += (point.reached - reached) * point.hours;
        reached = point.reached;
      }
      return reached + a.censored === panel.sites &&
        Math.abs((capped + 4*a.censored)/panel.sites - a.capped_hours) < 1e-8;
    });
  }

  function valid(data) {
    if (data?.benchmark !== 'site-v20-transfer' || data.label !== 'SIM' || data.scope !== 'development'
      || data.release !== false || data.target !== .15 || data.source !== 'ubr_proxy' || data.destination !== 'beast'
      || !fraction(data.followup?.other_fraction) || !estimate(data.followup?.different_route_vs_fleet)) return false;
    return Object.keys(arms).every(name => {
      const panel = name === 'original' ? data : data.followup;
      if (!validPanel(panel, arms[name])) return false;
      const hours = panel.arms.fleet.capped_hours - panel.arms[arms[name][0]].capped_hours;
      return Math.abs(hours - panel.savings.fleet.mean) < 1e-8 &&
        Math.abs(hours - panel.mean_source_hours - panel.savings_if_new_survey.mean) < 1e-8;
    });
  }

  const percent = x => (100 * x).toFixed(1) + '%';
  const hours = x => (Math.round(Math.abs(x)*100)/100).toFixed(2) + ' h';

  function drawCurve(panel, doc) {
    const plot = doc.getElementById('transfer-curve');
    const legend = doc.getElementById('transfer-legend');
    plot.replaceChildren();
    legend.replaceChildren();
    const add = (type, attrs, label) => {
      const node = doc.createElementNS('http://www.w3.org/2000/svg', type);
      for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
      if (label != null) node.textContent = label;
      plot.append(node);
    };
    const x = h => 39 + h * 89, y = count => 203 - count * 1.84;
    for (const count of [0,25,50,75,100]) {
      add('line', {x1:x(0), x2:x(4), y1:y(count), y2:y(count), stroke:'var(--line)'});
      add('text', {x:30, y:y(count)+4, 'text-anchor':'end'}, count);
    }
    for (const h of budgets) add('text', {x:x(h), y:225, 'text-anchor':'middle'}, h);
    add('text', {x:217, y:253, 'text-anchor':'middle'}, 'Robot B driving time (hours)');
    const descriptions = [];
    for (const [key, stroke, dash] of [['physical','var(--sig)','none'], ['map_error','var(--mint)','7 4'], ['fleet','var(--body)','2 4']]) {
      const points = panel.arms[key].points;
      const path = points.map((p,i) => i ? `H${x(p.hours)}V${y(p.reached)}` : `M${x(0)},${y(p.reached)}`).join('');
      add('path', {d:path, fill:'none', stroke, 'stroke-width':2, 'stroke-dasharray':dash});
      for (const p of points) add('circle', {cx:x(p.hours),cy:y(p.reached),r:3.5,fill:stroke});
      const legendItem = doc.createElement('span');
      legendItem.setAttribute('data-series', key);
      legendItem.textContent = `${labels[key]} · ${points[0].reached} at 0 h`;
      legend.append(legendItem);
      descriptions.push(`${labels[key]}: ${points.map(p => p.reached).join(', ')}`);
    }
    plot.setAttribute('aria-label', `Sites meeting both targets out of 100 at ${budgets.join(', ')} hours. ${descriptions.join('. ')}`);
    doc.getElementById('transfer-figure').hidden = false;
  }

  function show(data, doc) {
    const byId = id => doc.getElementById(id);
    const text = (id, s) => { byId(id).textContent = s; };
    if (!valid(data)) {
      text('ob-hero-v', '—');
      text('transfer-status', 'Verified SIM results unavailable.');
      byId('transfer-figure').hidden = true;
      byId('transfer-results').hidden = true;
      return;
    }
    const trial = byId('transfer-panel'), budget = byId('transfer-budget');
    const d = data.followup;
    drawCurve(d, doc);
    text('ob-hero-v', (d.savings.fleet.mean < 0 ? '−' : '') + hours(d.savings.fleet.mean));
    const netCost = d.savings_if_new_survey.mean;
    text('transfer-limit', `${percent(d.shared_fraction)} route overlap · 4 h cap. With existing history, `
      + `${d.arms.physical.points[0].reached} sites met both targets immediately, versus ${d.arms.fleet.points[0].reached} with fleet data alone. `
      + `A dedicated survey would mean ${hours(netCost)} ${netCost < 0 ? 'more' : 'less'} total driving.`);
    text('transfer-status', 'Robot A: UBR simulation proxy. Robot B: Beast simulation profile. Both are known robot types.');
    function draw() {
      const name = trial.value, fresh = name === 'followup';
      const panel = fresh ? data.followup : data;
      const keys = arms[name], i = Number(budget.value);
      const best = series(panel, keys[0]);
      const gain = panel.savings.fleet, net = panel.savings_if_new_survey;
      text('transfer-method', fresh
        ? 'A and B have different map estimates. A shares the time and energy it measured per metre. B combines those readings with its own forecast.'
        : 'Both robots have the same imperfect map. B learns how much of A’s forecasting error to carry over. A direct copy skips this translation.');
      text('transfer-gain', `With existing history, B needed ${hours(gain.mean)} ${gain.mean < 0 ? 'more' : 'less'} driving than with fleet knowledge alone. `
        + `Paired 95% interval for hours saved: ${gain.ci95.map(v => v.toFixed(2)).join(' to ')}.`);
      text('transfer-cost', `A drove ${hours(panel.mean_source_hours)} on average. If those were extra trips, `
        + `the two robots together needed ${hours(net.mean)} ${net.mean < 0 ? 'more' : 'less'} driving than the fleet baseline.`);
      text('transfer-overlap', fresh
        ? `On a different route, overlap fell from ${percent(d.shared_fraction)} to ${percent(d.other_fraction)}. B’s advantage fell to ${hours(d.different_route_vs_fleet.mean)}.`
        : `A covered ${percent(panel.shared_fraction)} of B’s route. A stretch with no matching history keeps the fleet estimate.`);
      const list = byId('transfer-bars');
      list.replaceChildren();
      for (const key of keys) {
        const point = series(panel,key).points[i];
        const li = doc.createElement('li');
        const label = doc.createElement('span');
        label.textContent = labels[key];
        const value = doc.createElement('b');
        value.textContent = `${point.reached}/${panel.sites}`;
        const bar = doc.createElement('meter');
        bar.max = panel.sites;
        bar.value = point.reached;
        bar.setAttribute('aria-hidden', 'true');
        li.append(label, value, bar);
        list.append(li);
      }
      const point = best.points[i];
      text('transfer-error', `${labels[keys[0]]} · mean forecast error after ${budgets[i]} h: `
        + `${percent(point.time)} for time and ${percent(point.energy)} for energy.`);
    }
    trial.onchange = budget.onchange = draw;
    draw();
    byId('transfer-results').hidden = false;
  }
  if (typeof document === 'undefined') {
    globalThis.FSPTransfer = {valid, show};
    return;
  }
  fetch('/sim/site-v20-report.json', {credentials:'omit', redirect:'error', cache:'no-store'})
    .then(r => r.ok ? r.json() : null).then(data => show(data, document)).catch(() => show(null, document));
})();
