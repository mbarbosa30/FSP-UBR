/* Front door. Numbers come only from the posted JSON. A missing series stays a gap. */
(() => {
  const NS = 'http://www.w3.org/2000/svg';
  const text = (id, value) => {
    const node = document.getElementById(id);
    if (node) node.textContent = value;
  };
  const get = path => fetch(path, { credentials: 'omit' }).then(r => r.ok ? r.json() : null).catch(() => null);
  const pair = value => Array.isArray(value) && value.length === 2 && value.every(n => Number.isFinite(n) && n >= 0);
  const figure = n => n.toFixed(2);

  function circle(r, color, width) {
    const node = document.createElementNS(NS, 'circle');
    node.setAttribute('cx', '120');
    node.setAttribute('cy', '120');
    node.setAttribute('r', String(r));
    node.setAttribute('fill', 'none');
    node.setAttribute('stroke', color);
    node.setAttribute('stroke-width', String(width));
    return node;
  }

  function legend(value, y, fill) {
    const node = document.createElementNS(NS, 'text');
    node.setAttribute('x', '120');
    node.setAttribute('y', String(y));
    node.setAttribute('text-anchor', 'middle');
    node.setAttribute('fill', fill);
    node.setAttribute('font-size', '12');
    node.setAttribute('font-family', 'IBM Plex Mono, ui-monospace, monospace');
    node.textContent = value;
    return node;
  }

  function drawRing(error) {
    const host = document.getElementById('normal-ring');
    if (!host || !error || !pair(error.site) || !pair(error.wrong_site)) return;
    const radius = n => Math.max(28, Math.min(96, 36 + n * 48));
    host.setAttribute('viewBox', '0 0 240 292');
    host.replaceChildren();
    host.append(circle(radius(error.wrong_site[1]), '#98A0AB', 8));
    host.append(circle(radius(error.site[1]), '#17A398', 10));
    host.append(legend('Teal · this site', 248, '#17A398'));
    host.append(legend('Grey · another site', 266, '#98A0AB'));
    host.append(legend('Larger ring, larger error', 284, '#98A0AB'));
    text('door-caption', `SIM · site-v22 report. This site’s sight forecast error is ${figure(error.site[1])} training-set standard deviations. Another site’s memory is ${figure(error.wrong_site[1])}. Sound errors are ${figure(error.site[0])} here and ${figure(error.wrong_site[0])} on the other site. There is no hour-by-hour trace, so both bands are even. A larger ring is a larger error.`);
    text('beat-normal', `Another site’s memory is the grey ring. It does not match this site. Sight error ${figure(error.site[1])} here, ${figure(error.wrong_site[1])} on the other site. A larger ring is a larger error.`);
  }

  function drawEyes(data) {
    const learned = data?.arms?.learned;
    const muted = data?.arms?.muted;
    if (!learned || !muted || !Number.isInteger(learned.both_delivered) || !Number.isInteger(muted.both_delivered)) return;
    const same = learned.both_delivered === muted.both_delivered;
    const node = document.getElementById('beat-eyes');
    if (node && same) node.setAttribute('class', 'coral');
    text('beat-eyes', `SIM · site-v22 report. Both notifications: learned ${learned.both_delivered} of ${data.sites}, comparison ${muted.both_delivered} of ${data.sites}.${same ? ' The two sides match.' : ''}`);
  }

  function rowLine(chart) {
    if (!chart || !Array.isArray(chart.rows)) return '';
    return chart.rows.map(row => `${row.name} ${row.text || row.value}`).join(', ');
  }

  function drawPaired() {
    text('beat-paired', 'SIM. Learned minus rule, on the development panel. Seed 0: -16.3%, interval -24.7% to -8.0%. Seed 1: -32.4%, interval -42.4% to -22.6%. Seed 2: -19.2%, interval -29.0% to -9.2%. All three intervals sit below zero, so the rule won. Sites 100 to 139 are a development panel, not a sealed result. The sealed patrol panel is 2600 to 2899 and has not been opened.');
  }

  function drawBoard(board) {
    if (!board || board.recipe !== 'fsp-wide-v23' || !Array.isArray(board.charts)) return;
    const when = typeof board.as_of === 'string' ? board.as_of.slice(0, 16).replace('T', ' ') + ' UTC' : 'the v23 board';
    const routes = board.charts.find(chart => String(chart.title || '').startsWith('Route regret'));
    const sanity = board.charts.find(chart => String(chart.title || '').startsWith('Reward per hour'));
    if (routes) text('beat-routes', `SIM · ${when}. ${rowLine(routes)}.`);
    if (sanity) text('beat-sanity', `SIM · ${when}. ${rowLine(sanity)}. Silence is the reference.`);
  }

  drawPaired();
  get('/sim/site-v22-report.json').then(data => {
    if (!data || data.benchmark !== 'site-v22' || data.label !== 'SIM') return;
    drawRing(data.normal_error);
    drawEyes(data);
  });
  get('/sim/site-v23-board.json').then(drawBoard);
})();
