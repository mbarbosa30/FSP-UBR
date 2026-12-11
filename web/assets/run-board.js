'use strict';
(() => {
  const rail = document.getElementById('run-stages');
  if (!rail) return;
  const text = (id, value) => {
    const el = document.getElementById(id);
    if (el) el.textContent = value;
  };
  const num = (value, digits = 3) => Number.isFinite(value) ? value.toFixed(digits) : null;
  const interval = row => Array.isArray(row) && row.length === 2 && row.every(Number.isFinite) ? row : null;
  const clear = id => { const el = document.getElementById(id); if (el) el.replaceChildren(); };

  const place = (value, lo, hi) => Math.max(0, Math.min(100, ((value - lo) / ((hi - lo) || 1)) * 100));

  function drawAxis(host, { lo, hi, ref, ticks, rows, label }) {
    if (!host) return;
    host.replaceChildren();
    host.setAttribute('role', 'img');
    host.setAttribute('aria-label', label);
    for (const row of rows) {
      const line = document.createElement('div');
      line.className = 'brief-axis-row';
      const name = document.createElement('span');
      name.textContent = row.name;
      const scale = document.createElement('div');
      scale.className = 'brief-scale';
      const base = document.createElement('i');
      base.className = 'brief-baseline';
      base.setAttribute('aria-hidden', 'true');
      scale.append(base);
      if (Number.isFinite(ref)) {
        const mark = document.createElement('i');
        mark.className = 'brief-ref';
        mark.style.left = place(ref, lo, hi).toFixed(2) + '%';
        mark.setAttribute('aria-hidden', 'true');
        scale.append(mark);
      }
      if (row.ci) {
        const interval = document.createElement('i');
        interval.className = row.active ? 'brief-interval is-active' : 'brief-interval';
        const a = place(row.ci[0], lo, hi);
        const b = place(row.ci[1], lo, hi);
        interval.style.left = a.toFixed(2) + '%';
        interval.style.width = Math.max(0, b - a).toFixed(2) + '%';
        interval.setAttribute('aria-hidden', 'true');
        scale.append(interval);
      }
      const dot = document.createElement('i');
      dot.className = row.active ? 'brief-dot is-active' : 'brief-dot';
      dot.style.left = place(row.value, lo, hi).toFixed(2) + '%';
      dot.setAttribute('aria-hidden', 'true');
      scale.append(dot);
      line.append(name, scale);
      host.append(line);
    }
    if (ticks && ticks.length) {
      const foot = document.createElement('div');
      foot.className = 'brief-axis-ticks';
      foot.setAttribute('aria-hidden', 'true');
      foot.append(document.createElement('span'));
      const track = document.createElement('div');
      track.className = 'brief-tick-track';
      for (const tick of ticks) {
        const mark = document.createElement('span');
        mark.style.left = place(tick.at, lo, hi).toFixed(2) + '%';
        mark.textContent = tick.label;
        track.append(mark);
      }
      foot.append(track);
      host.append(foot);
    }
  }

  async function splitEval(runId, sha) {
    if (!runId || !sha) return null;
    const data = await FSPSite.get('/api/evals?run=' + encodeURIComponent(runId));
    for (const row of data?.evals || []) {
      const ev = row.eval || row;
      if (ev && ev.test_set_sha256 === sha && Number.isFinite(ev.map50)) return ev;
    }
    return null;
  }

  function anchor(parent, href, label) {
    const a = document.createElement('a');
    a.href = href;
    a.textContent = label;
    parent.append(a);
  }

  FSPSite.watch(({ site }) => {
    const { run, state, source, snapshot, clock } = site;
    const status = document.getElementById('run-board-status');
    const patrolLink = document.getElementById('patrol-link');
    patrolLink.href = run ? '/hub/#/run/' + encodeURIComponent(run.id) : '/hub/#/runs';
    patrolLink.textContent = run ? 'Open training run' : 'Browse runs';
    status.replaceChildren();
    if (run) anchor(status, patrolLink.href, run.id);
    status.append((run ? ' · ' : '') + state + (site.partial ? ' · Details unavailable' : ''));
    text('run-gaps', run ? source : '');
    text('patrol-live', run ? clock + ' Selection checks do not prove held-out transfer.' : state + '.');
    rail.replaceChildren();
    if (!run) return;
    for (const [key, name] of Object.entries(FSPSite.metrics)) {
      const item = document.createElement('li');
      const value = document.createElement('b');
      value.textContent = FSPSite.shown(snapshot[key]);
      item.append(name + ' ', value);
      rail.append(item);
    }
  });

  // Only the historical detector and hearing cases belong to the pipeline.
  async function load() {
    const obs = await FSPSite.observatory;
    const pipe = obs?.pipeline;
    if (!pipe?.id) return;
    const detId = pipe.summary?.links?.detector_run;
    const audioId = pipe.summary?.links?.audio_run;
    if (!detId) {
      text('detection-copy', 'No detector run is linked from this pipeline.');
      text('detection-decision', 'Nothing on this record to advance.');
      text('detection-note', '');
      clear('detection-axis');
      clear('detection-links');
    }
    if (!audioId) {
      text('brief-hearing-title', 'No hearing run is linked.');
      text('hearing-story', 'The chart appears when this pipeline has a public hearing run.');
      text('hearing-note', '');
      clear('hearing-axis');
      clear('hearing-this-links');
    }

    if (detId) {
      const det = await FSPSite.detail(detId);
      const summary = det?.summary || {};
      const now = num(summary.test_map50);
      const before = num(summary.baseline_map50);
      if (now && before) {
        const peak = num(summary.best_val_map50);
        const sha = summary.test_set_sha256;
        const [nowEv, thenEv] = await Promise.all([
          splitEval(detId, sha),
          splitEval(summary.baseline_run, sha),
        ]);
        const nowCi = interval(nowEv?.map50_ci95);
        const thenCi = interval(thenEv?.map50_ci95);
        const rows = [
          { name: 'Start', value: +summary.baseline_map50, ci: thenCi, active: false },
          { name: 'This run', value: +summary.test_map50, ci: nowCi, active: true },
        ];
        const bounds = rows.flatMap(row => row.ci || [row.value]);
        const span = Math.max(0.02, Math.max(...bounds) - Math.min(...bounds));
        const lo = Math.max(0, Math.min(...bounds) - span * 0.22);
        const hi = Math.min(1, Math.max(...bounds) + span * 0.22);
        const shown = value => (+value).toFixed(3);
        drawAxis(document.getElementById('detection-axis'), {
          lo, hi,
          ticks: [{ at: lo, label: lo.toFixed(2) }, { at: hi, label: hi.toFixed(2) }],
          rows,
          label: rows.map(row => row.name + ' ' + shown(row.value) + (row.ci ? ', interval ' + shown(row.ci[0]) + ' to ' + shown(row.ci[1]) : ', no interval on the public eval')).join('. '),
        });
        const meet = thenCi && nowCi && +thenCi[1].toFixed(3) >= +nowCi[0].toFixed(3) && +nowCi[1].toFixed(3) >= +thenCi[0].toFixed(3);
        text('detection-copy', 'Pinned-split mAP50 moved from ' + before + ' to ' + now + '.' + (peak ? ' Validation during training peaked at ' + peak + ' and is a different score.' : ''));
        text('detection-note', thenCi && nowCi
          ? (meet ? 'The intervals meet. Not a separated win.' : 'The intervals are separate on this split.')
          : 'The public eval has no interval for both runs.');
        const card = (obs.items || []).find(item => item.id === 'hj/patrol-det-b-full')?.card?.eval;
        const different = card?.test_set_sha256 && sha && card.test_set_sha256 !== sha;
        text('detection-decision', different && num(card.map50)
          ? 'Keep the published card at ' + num(card.map50) + '. It was scored on a different split and was not replaced.'
          : 'Use this pinned split for the comparison. Do not mix it with a score from another split.');
        const links = document.getElementById('detection-links');
        if (links) {
          links.replaceChildren();
          anchor(links, '/hub/#/run/' + encodeURIComponent(detId), 'This detector run');
          if (typeof summary.baseline_run === 'string') anchor(links, '/hub/#/run/' + encodeURIComponent(summary.baseline_run), 'Starting model');
        }
      } else {
        text('detection-copy', 'The linked detector run has no pinned-split mAP50 on its public summary.');
        text('detection-decision', 'Do not invent a comparison from another split.');
        clear('detection-axis');
      }
    }

    if (audioId) {
      const audio = await FSPSite.detail(audioId);
      const hearing = audio?.summary?.audio;
      const raw = hearing?.false_alarms?.per_hour;
      const point = hearing?.operating_points?.intrusion_cues?.['1.0'];
      const rate = point?.test_false_alarms_per_h;
      const ci = interval(point?.test_false_alarms_per_h_ci95);
      if (point && Number.isFinite(point.recall) && Number.isFinite(rate)) {
        const limit = 2;
        const top = Math.max(limit, rate, ci ? ci[1] : rate);
        const axisHi = Math.max(4, Math.ceil(top));
        const crosses = ci && ci[0] < limit && ci[1] > limit;
        const above = ci ? ci[0] > limit : rate > limit;
        text('brief-hearing-title', !ci ? 'Held-out rate at the 1 per hour budget.' : crosses ? 'The interval crosses two per hour.' : above ? 'The interval is above two per hour.' : 'The interval is under two per hour.');
        text('hearing-story', 'At the 1 per hour budget, this run\'s held-out rate is ' + num(rate, 2) + ' false alarms per hour.' + (ci ? ' The 95% interval is ' + num(ci[0], 2) + '–' + num(ci[1], 2) + '.' : ' The public record has no interval.') + ' Intrusion-cue recall is ' + (point.recall * 100).toFixed(1) + '%.');
        text('hearing-note', ci ? (crosses ? 'The dashed line is 2 per hour. The interval crosses it.' : 'The dashed line is 2 per hour.') : 'The dashed line is 2 per hour. No interval is on the public record.');
        text('hearing-decision', !ci ? 'The public record has no interval around this rate.' : (crosses || above) ? 'Keep the current configuration. The interval still reaches above 2 per hour.' : 'The held-out interval is under 2 per hour.');
        drawAxis(document.getElementById('hearing-axis'), {
          lo: 0, hi: axisHi, ref: limit,
          ticks: [{ at: 0, label: '0' }, { at: limit, label: String(limit) }, { at: axisHi, label: String(axisHi) }],
          rows: [{ name: 'This run', value: rate, ci, active: true }],
          label: 'This run, ' + num(rate, 2) + ' false alarms per hour' + (ci ? ', 95% interval ' + num(ci[0], 2) + ' to ' + num(ci[1], 2) : '') + '. The limit is 2.',
        });
        const links = document.getElementById('hearing-this-links');
        if (links) {
          links.replaceChildren();
          anchor(links, '/hub/#/run/' + encodeURIComponent(audioId), 'This hearing run');
        }
        if (Number.isFinite(raw)) {
          const rawDigits = Number.isInteger(raw) ? 0 : 2;
          text('hearing-this-copy', 'At the posted threshold this run is ' + num(raw, rawDigits) + ' false alarms per hour' + (hearing.false_alarms.hours ? ', over ' + hearing.false_alarms.hours + ' h' : '') + '. That is a different operating point from the chart.');
        }
      } else {
        text('brief-hearing-title', 'No operating point is public.');
        text('hearing-story', 'The linked hearing run has no held-out rate at the 1 per hour budget.');
        text('hearing-note', '');
        clear('hearing-axis');
      }
    }
  }

  load().catch(() => text('detection-note', 'Historical comparison unavailable.'));
})();
