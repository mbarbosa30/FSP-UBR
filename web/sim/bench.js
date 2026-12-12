/* Field-style patrol. Robots move along the trained policy's track. Weights stay on the runner. */
(() => {
  const $ = id => document.getElementById(id);
  const text = (id, value) => { const n = $(id); if (n) n.textContent = value; };
  let playback = null;
  let frame = 0;

  function cellOf(p, cell) {
    return [(p[0] + 0.5) * cell, (p[1] + 0.5) * cell];
  }

  function wedge(ctx, x, y, heading, length, spread, color) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(heading - spread) * length, y + Math.sin(heading - spread) * length);
    ctx.lineTo(x + Math.cos(heading + spread) * length, y + Math.sin(heading + spread) * length);
    ctx.closePath();
    ctx.fill();
  }

  function draw(map, tracks, ruleTracks, t) {
    const canvas = $('bench-map');
    if (!canvas || !map) return;
    const grid = map.grid || (map.obst || []).length || 48;
    const size = canvas.width;
    const cell = size / grid;
    const metres = map.cell_m || 5;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, size, size);
    ctx.fillStyle = '#1a211c';
    ctx.fillRect(0, 0, size, size);
    (map.obst || []).forEach((row, y) => {
      for (let x = 0; x < row.length; x++) {
        if (row[x] === '#') {
          ctx.fillStyle = '#3a433c';
          ctx.fillRect(x * cell, y * cell, cell + 0.5, cell + 0.5);
          ctx.fillStyle = '#2a312c';
          ctx.fillRect(x * cell + 1, y * cell + 1, Math.max(0, cell - 2), Math.max(0, cell - 2));
        }
      }
    });
    if (Array.isArray(map.segs) && map.segs.length > 1) {
      ctx.strokeStyle = '#8d96a0';
      ctx.lineWidth = 2;
      ctx.beginPath();
      map.segs.forEach((p, i) => {
        const [x, y] = cellOf(p, cell);
        if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
      });
      ctx.closePath();
      ctx.stroke();
    }
    const mark = (points, color, radius) => {
      (points || []).forEach(p => {
        const [x, y] = cellOf(p, cell);
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(x, y, radius, 0, Math.PI * 2);
        ctx.fill();
      });
    };
    mark(map.docks, '#17A398', Math.max(3, cell * 0.35));
    mark(map.keys, '#E39B1B', Math.max(3, cell * 0.28));
    const paint = (byRover, alpha, drawBody) => {
      Object.entries(byRover || {}).forEach(([id, pts], index) => {
        if (!pts.length) return;
        const i = Math.min(pts.length - 1, Math.floor(t * (pts.length - 1)));
        const color = index === 1 ? '#3B7DDD' : index === 2 ? '#E39B1B' : '#f4f0e6';
        ctx.globalAlpha = alpha;
        ctx.strokeStyle = color;
        ctx.lineWidth = drawBody ? 2 : 1;
        ctx.beginPath();
        pts.slice(0, i + 1).forEach((p, k) => {
          const [x, y] = cellOf(p, cell);
          if (k) ctx.lineTo(x, y); else ctx.moveTo(x, y);
        });
        ctx.stroke();
        const [x, y] = cellOf(pts[i], cell);
        const prev = pts[Math.max(0, i - 1)];
        const [px, py] = cellOf(prev, cell);
        const heading = Math.atan2(y - py, x - px);
        if (drawBody) {
          const simReach = (30 / metres) * cell;
          const fieldReach = (6 / metres) * cell;
          ctx.globalAlpha = 0.16;
          wedge(ctx, x, y, heading, simReach, 0.95, '#f4f0e6');
          ctx.globalAlpha = 0.45;
          wedge(ctx, x, y, heading, fieldReach, 0.95, '#E0533D');
          ctx.globalAlpha = 1;
          ctx.save();
          ctx.translate(x, y);
          ctx.rotate(heading);
          ctx.fillStyle = color;
          ctx.fillRect(-cell * 0.55, -cell * 0.28, cell * 1.1, cell * 0.56);
          ctx.fillStyle = '#E39B1B';
          ctx.fillRect(cell * 0.35, -cell * 0.12, cell * 0.22, cell * 0.24);
          ctx.restore();
        }
        ctx.globalAlpha = 1;
        ctx.fillStyle = '#E7E2D6';
        ctx.font = '12px sans-serif';
        ctx.fillText(id, x + 8, y - 8);
      });
    };
    paint(ruleTracks, 0.35, false);
    paint(tracks, 1, true);
  }

  function tick() {
    if (!playback) return;
    frame = (frame + 1) % 700;
    const t = frame / 699;
    draw(playback.map, playback.tracks, playback.rule, t);
    requestAnimationFrame(tick);
  }

  function showRecorded(data, seed, site) {
    const row = (data.seeds || []).find(s => s.seed === seed) || data.seeds[0];
    if (!row) return;
    const learned = (row.learned || []).find(s => s.site === site);
    const rule = (row.rule || []).find(s => s.site === site);
    const summary = row.summary || {};
    const moving = site === (summary.sites || [])[0];
    playback = { map: summary.map, tracks: moving ? summary.tracks : {}, rule: null };
    frame = 0;
    text('bench-status', moving
      ? 'SIM. These robots are the trained policy from the recorded v23 patrol. The campaign still shipped the rule.'
      : 'SIM. Site ' + site + ' has episode totals in this recording. The moving path is site ' + (summary.sites || [100])[0] + ', the first site in the file.');
    const p = row.decision_p || [];
    text('bench-confidence', p.length ? 'Decision probability quantiles ' + p.join(', ') : 'No decision probability in this recording.');
    text('bench-totals', [
      learned ? 'Learned on this site: ' + learned.detected + ' of ' + learned.intruders + ' intruders, ' + learned.wh + ' Wh' : '',
      rule ? 'Rule beside it: ' + rule.detected + ' of ' + rule.intruders : '',
    ].filter(Boolean).join('. ') + '.');
    const hits = summary.hits_per_bin || {};
    const sum = k => (hits[k] || []).reduce((a, b) => a + b, 0);
    text('bench-senses', 'Camera hits ' + sum('camera') + '. Ear hits ' + sum('mics') + '. Radar ' + sum('radar') + '. Lidar ' + sum('lidar') + '.');
  }

  function showLive(result) {
    playback = { map: result.learned.map, tracks: result.learned.tracks, rule: result.rule && result.rule.tracks };
    frame = 0;
    const last = (result.learned.decisions || []).filter(d => d.p != null).slice(-1)[0];
    text('bench-status', 'SIM. ' + result.ships_note + ' ' + result.leaks);
    text('bench-confidence', last ? 'Latest decision probability ' + last.p + ', entropy ' + last.H_bits + ' bits.' : 'The sampler did not record a probability on this slice.');
    const s = result.learned.summary || {};
    const r = (result.rule || {}).summary || {};
    text('bench-totals', 'Learned ' + (s.detected == null ? '' : s.detected + ' of ' + s.intruders) + '. Rule beside it ' + (r.detected == null ? '' : r.detected + ' of ' + r.intruders) + '. ' + (result.kit_note || ''));
    const hits = result.learned.hits || {};
    text('bench-senses', 'Camera hits ' + (hits.camera || 0) + '. Ear cues ' + (result.learned.ear_cues || 0) + '. False alerts ' + (result.learned.false_alerts || 0) + '.');
  }

  async function load() {
    const response = await fetch('/sim/v23-telemetry.json', { credentials: 'omit' });
    if (!response.ok) throw new Error('missing');
    return response.json();
  }

  function options(select, values, label) {
    select.replaceChildren();
    values.forEach(value => {
      const node = document.createElement('option');
      node.value = String(value);
      node.textContent = label ? label(value) : String(value);
      select.append(node);
    });
  }

  async function boot() {
    let data = null;
    try { data = await load(); } catch { text('bench-status', 'The recorded patrol could not be read.'); return; }
    options($('bench-seed'), data.seeds.map(s => s.seed), v => 'v23 seed ' + v);
    options($('bench-site'), [100, 101, 102, 103], v => 'site ' + v);
    const refresh = () => showRecorded(data, Number($('bench-seed').value), Number($('bench-site').value));
    $('bench-seed').addEventListener('change', refresh);
    $('bench-site').addEventListener('change', refresh);
    refresh();
    requestAnimationFrame(tick);
    $('bench-go').addEventListener('click', async () => {
      const body = {
        run: 'v23-seed-' + $('bench-seed').value,
        site: Number($('bench-site').value),
        light: $('bench-light').value,
        scenario: $('bench-scenario').value,
        fleet: $('bench-fleet').value,
        kit: $('bench-kit').value,
        hearing: $('bench-hearing').value,
        camera: 'now',
        battery: 'now',
        speed: 'now',
        platform: $('bench-platform').value,
      };
      text('bench-status', 'Asking the runner to step that checkpoint.');
      let queued;
      try {
        const response = await fetch('/api/patrol-experiment', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
        queued = await response.json();
        if (!response.ok) throw new Error(queued.error || 'offline');
      } catch {
        text('bench-status', 'Runner offline. The recorded learned patrol stays on the map.');
        return;
      }
      for (let i = 0; i < 40; i++) {
        await new Promise(r => setTimeout(r, 3000));
        const response = await fetch('/api/patrol-experiment/' + queued.id, { credentials: 'omit' });
        if (!response.ok) continue;
        const job = await response.json();
        if (job.result) { showLive(job.result); return; }
        if (job.status === 'failed') break;
      }
      text('bench-status', 'The runner did not return a patrol. The recorded learned patrol stays on the map.');
    });
  }

  $('bench-illustration').addEventListener('click', () => {
    $('bench').hidden = true;
    if (window.armTwinWatch) window.armTwinWatch();
    if (window.startTwin) window.startTwin();
  });
  boot();
})();
