'use strict';
/* The landing record. Every number is read from a posted run. A missing figure stays blank. */
(() => {
  const ns = 'http://www.w3.org/2000/svg';
  const css = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const el = (name, attrs) => {
    const node = document.createElementNS(ns, name);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    return node;
  };
  const ink = () => css('--ink') || '#eceee9';
  const sig = () => css('--sig') || '#ff6a2b';
  const mut = () => css('--mut') || '#949c97';
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const day = s => s ? new Date(s).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
  const pct = (v, d = 1) => (v * 100).toFixed(d) + '%';
  const signed = (v, d = 1) => (v < 0 ? '−' : '+') + Math.abs(v * 100).toFixed(d) + '%';
  const last = rows => { const row = (rows || []).filter(p => Number.isFinite(+p[1])); return row.length ? +row[row.length - 1][1] : null; };
  const set = (id, value) => { const node = document.getElementById(id); if (node) node.textContent = value; };
  let raf = 0;
  let cache = null;

  function frame(svg, W, H) {
    svg.replaceChildren();
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    return { W, H, left: 46, right: 16, top: 16, bottom: 32, plotW: W - 62, plotH: H - 48 };
  }
  function yAt(box, v, lo, hi) {
    return box.top + box.plotH - ((v - lo) / (hi - lo || 1)) * box.plotH;
  }
  function xAt(box, v, lo, hi) {
    return box.left + ((v - lo) / (hi - lo || 1)) * box.plotW;
  }
  function axis(svg, box, ticks) {
    ticks.forEach(t => {
      const y = yAt(box, t.value, t.lo, t.hi);
      svg.append(el('line', { x1: box.left, y1: y, x2: box.W - box.right, y2: y, class: 'ax' }));
      const label = el('text', { x: 2, y: y + 4 });
      label.textContent = t.text;
      svg.append(label);
    });
  }
  function line(points) {
    return points.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ');
  }

  function drawMap(pic) {
    const svg = document.getElementById('ob-map');
    if (!svg || !pic) return null;
    svg.replaceChildren();
    const G = pic.G || 48;
    const s = 480 / G;
    const cost = pic.cost_learned || [];
    const vals = [];
    cost.forEach(row => (row || []).forEach(v => { if (typeof v === 'number') vals.push(v); }));
    const lo = vals.length ? Math.min(...vals) : 0;
    const hi = vals.length ? Math.max(...vals) : 1;
    cost.forEach((row, y) => (row || []).forEach((v, x) => {
      if (typeof v !== 'number') return;
      const t = (v - lo) / (hi - lo || 1);
      svg.append(el('rect', {
        x: (x * s).toFixed(2), y: (y * s).toFixed(2), width: (s + 0.2).toFixed(2), height: (s + 0.2).toFixed(2),
        fill: sig(), opacity: (0.08 + t * 0.78).toFixed(3),
      }));
    }));
    let blocks = 0;
    (pic.obst || []).forEach((row, y) => (row || []).forEach((v, x) => {
      if (!v) return;
      blocks += 1;
      svg.append(el('rect', {
        x: (x * s).toFixed(2), y: (y * s).toFixed(2), width: (s - 0.2).toFixed(2), height: (s - 0.2).toFixed(2),
        fill: ink(), opacity: '0.55',
      }));
    }));
    const routes = pic.routes || {};
    const toXY = pts => (pts || []).map(p => [(p[0] + 0.5) * s, (p[1] + 0.5) * s]);
    const table = toXY(routes['map table']);
    const learned = toXY(routes.learned);
    if (table.length > 1) svg.append(el('path', { d: line(table), fill: 'none', stroke: mut(), 'stroke-width': '2', 'stroke-dasharray': '5 4', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
    let learnedPath = null;
    if (learned.length > 1) {
      learnedPath = el('path', { id: 'ob-route', d: line(learned), fill: 'none', stroke: sig(), 'stroke-width': '2.6', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
      svg.append(learnedPath);
      const end = learned[learned.length - 1];
      svg.append(el('circle', { id: 'ob-rover', cx: learned[0][0].toFixed(1), cy: learned[0][1].toFixed(1), r: '5.5', fill: sig(), stroke: css('--bg') || '#0d1110', 'stroke-width': '2' }));
      svg.append(el('circle', { cx: end[0].toFixed(1), cy: end[1].toFixed(1), r: '3.5', fill: 'none', stroke: ink(), 'stroke-width': '1.5' }));
    }
    const shortest = JSON.stringify(routes.learned || []) === JSON.stringify(routes.shortest || []);
    return { blocks, shortest, learnedPath };
  }

  function playRoute() {
    const path = document.getElementById('ob-route');
    const dot = document.getElementById('ob-rover');
    if (!path || !dot) return;
    cancelAnimationFrame(raf);
    const len = path.getTotalLength();
    const place = u => {
      const p = path.getPointAtLength(Math.max(0, Math.min(len, u * len)));
      dot.setAttribute('cx', p.x.toFixed(1));
      dot.setAttribute('cy', p.y.toFixed(1));
      path.style.strokeDasharray = String(len);
      path.style.strokeDashoffset = String(len * (1 - u));
    };
    if (reduced || !len) { place(1); return; }
    const t0 = performance.now();
    const step = now => {
      const u = Math.min(1, (now - t0) / 3200);
      const eased = 1 - Math.pow(1 - u, 3);
      place(eased);
      if (u < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
  }

  function drawNav(curve, table) {
    const svg = document.getElementById('ob-nav');
    if (!svg) return;
    const box = frame(svg, 640, 240);
    const rows = (curve || []).filter(c => Number.isFinite(c.regret) && Number.isFinite(c.km));
    if (rows.length < 2) return;
    const hiX = Math.max(...rows.map(c => c.km));
    const hiY = 0.25;
    axis(svg, box, [0, 0.1, 0.2].map(v => ({ value: v, lo: 0, hi: hiY, text: pct(v, 0) })));
    const band = rows.filter(c => c.regret_ci95).map(c => [xAt(box, c.km, 0, hiX), yAt(box, c.regret_ci95[1], 0, hiY)]);
    const back = rows.filter(c => c.regret_ci95).slice().reverse().map(c => [xAt(box, c.km, 0, hiX), yAt(box, c.regret_ci95[0], 0, hiY)]);
    if (band.length > 1) svg.append(el('path', { d: line(band.concat(back)) + 'Z', fill: sig(), opacity: '0.16' }));
    if (Number.isFinite(table)) {
      const y = yAt(box, table, 0, hiY);
      svg.append(el('line', { x1: box.left, y1: y, x2: box.W - box.right, y2: y, stroke: mut(), 'stroke-width': '1.5', 'stroke-dasharray': '5 4' }));
    }
    const pts = rows.map(c => [xAt(box, c.km, 0, hiX), yAt(box, c.regret, 0, hiY)]);
    svg.append(el('path', { d: line(pts), fill: 'none', stroke: sig(), 'stroke-width': '2.2', 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
    const km = el('text', { x: box.W - box.right, y: box.H - 8, 'text-anchor': 'end' });
    km.textContent = Math.round(hiX) + ' km';
    svg.append(km);
  }

  function drawHear(points) {
    const svg = document.getElementById('ob-hear');
    if (!svg) return;
    const box = frame(svg, 640, 240);
    const rows = points.filter(p => p.recall != null);
    if (!rows.length) return;
    const hiY = 0.6;
    axis(svg, box, [0, 0.3, 0.6].map(v => ({ value: v, lo: 0, hi: hiY, text: pct(v, 0) })));
    const n = points.length;
    points.forEach((p, i) => {
      const x = box.left + ((i + 0.5) / n) * box.plotW;
      const name = el('text', { x, y: box.H - 8, 'text-anchor': 'middle' });
      name.textContent = p.budget;
      svg.append(name);
      if (p.recall == null) {
        name.textContent = p.budget + ' · none';
        return;
      }
      const y = yAt(box, p.recall, 0, hiY);
      if (p.ci) {
        svg.append(el('line', { x1: x, x2: x, y1: yAt(box, p.ci[1], 0, hiY), y2: yAt(box, p.ci[0], 0, hiY), stroke: ink(), 'stroke-width': '1.5' }));
      }
      svg.append(el('circle', { cx: x, cy: y, r: '5', fill: sig() }));
    });
  }

  function drawStrat(rows) {
    const svg = document.getElementById('ob-strat');
    if (!svg) return;
    svg.replaceChildren();
    svg.setAttribute('viewBox', '0 0 640 220');
    if (!rows.length) return;
    rows.forEach((row, i) => {
      const y = 28 + i * 62;
      const label = el('text', { x: 4, y: y - 8 });
      label.textContent = row.name;
      svg.append(label);
      svg.append(el('line', { x1: 4, y1: y + 14, x2: 560, y2: y + 14, class: 'ax' }));
      const w = Math.max(0, Math.min(1, row.rate)) * 556;
      const clear = row.vs && row.vs.ci95 && row.vs.ci95[0] > 0;
      const attrs = { x: 4, y: y, width: w.toFixed(1), height: 14, fill: row.key === 'rule' ? mut() : sig(), opacity: row.key === 'rule' ? '0.45' : '1' };
      svg.append(el('rect', attrs));
      if (!clear && row.key !== 'rule') svg.lastChild.setAttribute('opacity', '0.45');
      const num = el('text', { x: 568, y: y + 12 });
      num.textContent = pct(row.rate, 0);
      svg.append(num);
    });
  }

  function drawKits(rows) {
    const svg = document.getElementById('ob-kit');
    if (!svg) return;
    svg.replaceChildren();
    const usable = rows.filter(r => r.vs_base && Number.isFinite(r.vs_base.mean));
    if (!usable.length) return;
    const H = 28 + usable.length * 58;
    svg.setAttribute('viewBox', '0 0 640 ' + H);
    const lim = Math.max(0.12, ...usable.flatMap(r => (r.vs_base.ci95 || [r.vs_base.mean]).map(v => Math.abs(v))));
    const left = 168, right = 620, mid = (left + right) / 2;
    const xOf = v => mid + (v / lim) * ((right - left) / 2);
    svg.append(el('line', { x1: mid, y1: 8, x2: mid, y2: H - 22, stroke: mut(), 'stroke-width': '1' }));
    usable.forEach((row, i) => {
      const y = 16 + i * 58;
      const label = el('text', { x: 4, y: y + 12 });
      const raw = row.label || row.option || 'option';
      label.textContent = /720p/.test(raw) ? '720p' : /480p/.test(raw) ? '480p' : /Generic 1080p/.test(raw) ? '1080p stream' : /Low res/.test(raw) ? 'Low while moving' : /1080p/.test(raw) ? '1080p' : raw.split(',')[0].slice(0, 18);
      svg.append(label);
      const ci = row.vs_base.ci95;
      const crosses = ci && ci[0] < 0 && ci[1] > 0;
      if (ci) svg.append(el('line', { x1: xOf(ci[0]), x2: xOf(ci[1]), y1: y + 8, y2: y + 8, stroke: ink(), 'stroke-width': '1.5' }));
      const x0 = xOf(Math.min(0, row.vs_base.mean)), x1 = xOf(Math.max(0, row.vs_base.mean));
      svg.append(el('rect', {
        x: x0.toFixed(1), y, width: Math.max(2, x1 - x0).toFixed(1), height: 16,
        fill: crosses ? 'none' : (row.vs_base.mean < 0 ? ink() : sig()),
        stroke: crosses ? ink() : 'none', 'stroke-width': '1.5', 'stroke-dasharray': crosses ? '3 3' : '0',
      }));
      const word = el('text', { x: 4, y: y + 34 });
      word.textContent = crosses ? 'overlaps zero' : (row.vs_base.mean < 0 ? 'worse' : 'clears the base');
      svg.append(word);
    });
    const zero = el('text', { x: mid, y: H - 6, 'text-anchor': 'middle' });
    zero.textContent = 'base kit';
    svg.append(zero);
  }

  function drawMemory(rows) {
    const svg = document.getElementById('ob-mem');
    if (!svg) return;
    const box = frame(svg, 760, 200);
    const pts = (rows || []).filter(r => Number.isFinite(r.regret) && Number.isFinite(r.missions));
    if (pts.length < 2) return;
    const hiX = Math.max(...pts.map(r => r.missions));
    const hiY = 0.16;
    axis(svg, box, [0, 0.08, 0.16].map(v => ({ value: v, lo: 0, hi: hiY, text: pct(v, 0) })));
    const upper = pts.filter(r => r.regret_ci95).map(r => [xAt(box, r.missions, 0, hiX), yAt(box, r.regret_ci95[1], 0, hiY)]);
    const lower = pts.filter(r => r.regret_ci95).slice().reverse().map(r => [xAt(box, r.missions, 0, hiX), yAt(box, r.regret_ci95[0], 0, hiY)]);
    if (upper.length > 1) svg.append(el('path', { d: line(upper.concat(lower)) + 'Z', fill: ink(), opacity: '0.08' }));
    svg.append(el('path', {
      d: line(pts.map(r => [xAt(box, r.missions, 0, hiX), yAt(box, r.regret, 0, hiY)])),
      fill: 'none', stroke: ink(), 'stroke-width': '2', 'stroke-linejoin': 'round',
    }));
    const cap = el('text', { x: box.W - box.right, y: box.H - 6, 'text-anchor': 'end' });
    cap.textContent = Math.round(hiX) + ' extra missions';
    svg.append(cap);
  }

  function board(cards) {
    const host = document.getElementById('ob-board');
    if (!host) return;
    host.replaceChildren();
    cards.forEach(card => {
      const article = document.createElement('article');
      const k = document.createElement('span');
      k.textContent = card.kicker;
      const b = document.createElement('b');
      b.textContent = card.value;
      const s = document.createElement('small');
      s.textContent = card.note;
      article.append(k, b, s);
      host.append(article);
    });
  }

  function gaps(stages) {
    const host = document.getElementById('ob-gaps');
    if (!host) return;
    const names = [['redteam', 'Red team'], ['heldout', 'Held-out site'], ['competence', 'Clock'], ['worlds', 'Other ground']];
    const open = names.filter(([key]) => !stages[key] || !['done', 'running'].includes(stages[key].status)).map(([, title]) => title);
    host.textContent = (open.length ? open.join(', ') + ' not posted. ' : '') + 'Engram retrieval is not on the record.';
  }

  function strategies(doc) {
    const names = { rule: 'Ground-station rule', reactive: 'Loop + alerts', sectors: 'Sectors' };
    const found = (doc.cells || []).filter(c => c.platform === 'now' && c.kit === 'configured' && c.rovers === 3 && c.terrain === 0 && c.grid === 48 && names[c.strategy])
      .map(c => ({ key: c.strategy, name: names[c.strategy], rate: c.metrics && c.metrics.detect_rate, vs: c.vs_rule }))
      .filter(c => Number.isFinite(c.rate));
    return ['rule', 'reactive', 'sectors'].map(key => found.find(row => row.key === key)).filter(Boolean);
  }

  function paint(data) {
    const nav = data.nav && data.nav.summary && data.nav.summary.navigation;
    const audio = data.audio && data.audio.summary && data.audio.summary.audio;
    const eyes = data.eyes && data.eyes.summary;
    const specs = data.specs && data.specs.summary && data.specs.summary.specs;
    const series = (data.pipe && data.pipe.series) || {};
    const learned = last(series['val/learned']);
    const rule = last(series['val/rule']);
    const paired = nav && nav.paired && nav.paired['map table'];
    set('ob-hero-k', 'The score');
    set('ob-hero-v', '30s');
    set('ob-hero-s', 'Share of drones and people the site gets eyes on within 30 seconds of the first sound, beside false alerts an hour. The site brain calls the camera, the radar, the nearest robot, or the team. Each robot moves, senses, and can refuse.');
    const drawn = nav && drawMap(nav.picture);
    const cap = document.getElementById('ob-map-cap');
    if (cap && drawn) {
      cap.replaceChildren();
      cap.append(document.createTextNode('Grey blocked. Orange cost. Solid learned' + (drawn.shortest ? ', same as shortest here' : '') + '. Dashed map table. SIM. '));
      const link = document.createElement('a');
      link.href = '/hub/#/run/' + data.nav.id;
      link.textContent = 'Open the run';
      cap.append(link);
    }
    if (drawn && drawn.learnedPath) playRoute();
    if (nav) {
      drawNav(nav.curve, nav.planners && nav.planners['map table'] && nav.planners['map table'].regret_mean);
      set('ob-nav-note', 'Orange, learned cost. Band, 95% interval. Dashed, map table. SIM.');
      drawMemory(nav.memory);
      const mem = nav.memory || [];
      const first = mem[0] && mem[0].regret_ci95;
      const overlap = first && mem.every(m => m.regret_ci95 && m.regret_ci95[0] <= first[1] && first[0] <= m.regret_ci95[1]);
      set('ob-mem-note', (mem[0] ? (mem[0].n || '') + ' sites. ' : '') + (overlap ? 'Intervals overlap. No gain from staying longer. ' : '') + 'SIM.');
    }
    const intrusion = audio && audio.operating_points && audio.operating_points.intrusion_cues;
    if (intrusion) {
      const order = [['0.5', '0.5 /h'], ['1.0', '1 /h'], ['2.0', '2 /h'], ['5.0', '5 /h']];
      drawHear(order.map(([key, budget]) => {
        const p = intrusion[key] || {};
        return { budget, recall: Number.isFinite(p.recall) ? p.recall : null, ci: p.recall_ci95 };
      }));
      const one = intrusion['1.0'] || {};
      const fa = audio.false_alarms || {};
      const ci = one.test_false_alarms_per_h_ci95;
      const unresolved = ci && ci[0] < 1 && ci[1] > 1;
      set('ob-hear-note', (Number.isFinite(one.test_false_alarms_per_h) ? one.test_false_alarms_per_h.toFixed(2) + '/h on the test' + (ci ? ' [' + ci[0].toFixed(2) + ', ' + ci[1].toFixed(2) + ']' : '') + (unresolved ? '. Budget unresolved. ' : '. ') : '')
        + (Number.isFinite(fa.per_hour) ? fa.per_hour.toFixed(1) + '/h at the classification threshold. ' : '') + 'SIM.');
    }
    const slice = strategies(data.crossed || {});
    drawStrat(slice);
    if (slice.length) {
      const pale = slice.some(row => row.key !== 'rule' && !(row.vs && row.vs.ci95 && row.vs.ci95[0] > 0));
      set('ob-strat-note', 'One matched slice. 3 rovers, configured kit. ' + (pale ? 'Pale did not clear the rule. ' : 'Both clear the rule. ') + 'Assumed sensors. SIM.');
    }
    const cams = ((specs && specs.rows) || []).filter(r => r.spec === 'camera');
    drawKits(cams);
    if (cams.length) set('ob-kit-note', 'Against the base kit. Dashed still overlaps zero. SIM.');
    const beats = cams.filter(r => r.vs_base && r.vs_base.ci95 && r.vs_base.ci95[0] > 0);
    const cards = [];
    if (eyes && Number.isFinite(eyes.test_map50)) cards.push({ kicker: 'Eyes', value: eyes.test_map50.toFixed(3), note: 'mAP50, own images' + (Number.isFinite(eyes.delta_vs_parent_map50) ? ', ' + signed(eyes.delta_vs_parent_map50, 1) + ' vs parent' : '') + '. SIM.' });
    if (intrusion && intrusion['1.0'] && Number.isFinite(intrusion['1.0'].recall)) cards.push({ kicker: 'Ears', value: pct(intrusion['1.0'].recall, 0), note: 'Intrusion cues at 1/h. SIM.' });
    if (learned != null) cards.push({ kicker: 'Patrol', value: learned.toFixed(3), note: 'Validation' + (rule != null ? '. Loop ' + rule.toFixed(3) : '') + '. SIM.' });
    if (cams.length) cards.push({ kicker: 'Cameras', value: beats.length + ' of ' + cams.length, note: 'Beat the base kit. SIM.' });
    board(cards);
    gaps((data.pipe && data.pipe.summary && data.pipe.summary.stages) || {});
  }

  function bindSense() {
    const shots = {
      thermal: ['/img/sub-thermal.jpg', 'A simulated substation seen by a thermal camera'],
      rgb: ['/img/sub-rgb.jpg', 'A simulated substation seen in visible light'],
      lidar: ['/img/sub-lidar.jpg', 'A simulated substation seen by lidar'],
    };
    document.querySelectorAll('.ob-tog button').forEach(button => {
      button.addEventListener('click', () => {
        const shot = shots[button.dataset.sense];
        const img = document.getElementById('ob-sense');
        if (!shot || !img) return;
        img.src = shot[0];
        img.alt = shot[1];
        document.querySelectorAll('.ob-tog button').forEach(other => other.setAttribute('aria-pressed', other === button ? 'true' : 'false'));
      });
    });
    const replay = document.getElementById('ob-replay');
    if (replay) replay.addEventListener('click', playRoute);
  }

  async function load() {
    const get = async path => {
      const response = await fetch(path, { cache: 'no-store' });
      if (!response.ok) throw new Error(path);
      return response.json();
    };
    try {
      const [obs, runs, crossed] = await Promise.all([
        get('/api/observatory'),
        get('/api/runs'),
        get('/assets/patrol-crossed-v2.json'),
      ]);
      const list = runs.runs || [];
      const byDate = (a, b) => Date.parse(b.started) - Date.parse(a.started);
      const navs = list.filter(r => r.summary && r.summary.navigation).sort(byDate);
      const eyes = list.filter(r => r.summary && Number.isFinite(+r.summary.test_map50)).sort(byDate)[0] || null;
      const specs = list.filter(r => r.summary && r.summary.specs).sort(byDate)[0] || null;
      const pipeId = obs.pipeline && obs.pipeline.id;
      const pipe = pipeId ? (await get('/api/runs/' + encodeURIComponent(pipeId))).run : null;
      const audioId = pipe && pipe.summary && pipe.summary.links && pipe.summary.links.audio_run;
      const audio = audioId ? list.find(r => r.id === audioId) : list.filter(r => r.summary && r.summary.audio).sort(byDate)[0];
      cache = { nav: navs.find(r => r.summary.navigation.picture) || navs[0] || null, eyes, specs, pipe, audio, crossed };
      paint(cache);
    } catch (e) {
      /* the moment stays on the page; the night section says the registry missed */
    }
  }

  bindSense();
  addEventListener('fsp-theme', () => { if (cache) paint(cache); });
  load();
})();
