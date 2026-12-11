'use strict';
(() => {
  const rail = document.getElementById('run-stages');
  if (!rail) return;
  const text = (id, value) => {
    const el = document.getElementById(id);
    if (el) el.textContent = value;
  };
  const num = (value, digits = 3) => Number.isFinite(+value) ? (+value).toFixed(digits) : null;
  const states = { done: 'Complete', failed: 'Failed', skipped: 'Skipped', running: 'Running', pending: 'Pending', cancelled: 'Cancelled' };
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
    const data = await fetch('/api/evals?run=' + encodeURIComponent(runId)).then(r => r.ok ? r.json() : null);
    for (const row of data?.evals || []) {
      const ev = row.eval || row;
      if (ev && ev.test_set_sha256 === sha && Number.isFinite(+ev.map50)) return ev;
    }
    return null;
  }

  function anchor(parent, href, label) {
    const a = document.createElement('a');
    a.href = href;
    a.textContent = label;
    parent.append(a);
  }

  async function load() {
    const response = await fetch('/api/observatory');
    if (!response.ok) throw new Error('registry');
    const obs = await response.json();
    const pipe = obs.pipeline;
    if (!pipe?.id) {
      text('run-board-status', 'No public pipeline is visible.');
      return;
    }
    const listed = await fetch('/api/runs', { cache: 'no-store' }).then(r => r.ok ? r.json() : { runs: [] }).catch(() => ({ runs: [] }));
    const site = (listed.runs || []).find(r => r.status === 'running' && /site response/i.test(r.name || ''));
    const status = document.getElementById('run-board-status');
    if (status) {
      const shown = site || pipe;
      status.replaceChildren();
      anchor(status, '/hub/#/run/' + encodeURIComponent(shown.id), shown.name || shown.id);
      status.append(' · ' + (shown.live_status || shown.status || 'unreported'));
      if (!site && pipe.live_stage) status.append(' · ' + pipe.live_stage);
      if (Number.isFinite(shown.live_iter)) status.append(' · step ' + shown.live_iter);
    }
    const patrolLink = document.getElementById('patrol-link');
    if (patrolLink) {
      patrolLink.href = '/hub/#/run/' + encodeURIComponent((site || pipe).id);
      if (site) patrolLink.textContent = 'Site response';
    }
    if (site) {
      text('patrol-live', 'The site response head is training. A selection check is not the final test against the hand rule.');
      const full = await fetch('/api/runs/' + encodeURIComponent(site.id), { cache: 'no-store' }).then(r => r.ok ? r.json() : null).catch(() => null);
      const series = (full && full.run && full.run.series) || {};
      const last = key => {
        const pts = series[key] || [];
        const row = pts.filter(p => Number.isFinite(+p[1]));
        return row.length ? (+row[row.length - 1][1]).toFixed(3) : '—';
      };
      const labels = [
        ['train', 'Eyes within 30s', last('val_eyes30')],
        ['eval', 'Quiet nights', last('val_quiet')],
        ['audio', 'Radios down', last('val_down')],
        ['musan', 'Agrees with the rule', last('val_agree')],
        ['nav', 'Two at once', last('val_two')],
        ['patrol', 'Hand-rule test', 'at seed end'],
      ];
      for (const [stage, name, value] of labels) {
        const item = rail.querySelector('[data-stage="' + stage + '"]');
        if (!item) continue;
        item.replaceChildren(document.createTextNode(name + ' '), Object.assign(document.createElement('b'), { textContent: value }));
      }
    }
    const stages = pipe.summary?.stages || {};
    for (const item of rail.querySelectorAll('[data-stage]')) {
      const stage = stages[item.dataset.stage];
      const label = item.querySelector('b');
      if (label) label.textContent = states[stage?.status] || 'Unreported';
      if (stage?.status) item.dataset.state = stage.status;
      else item.removeAttribute('data-state');
    }
    const gaps = [];
    if (stages.musan?.status === 'failed') gaps.push('The background-noise gate failed. Its rate was not attached to this record.');
    const navPosted = (obs.children || []).some(child => child.summary?.navigation?.planners);
    if (stages.nav?.status === 'done' && !navPosted) gaps.push('Navigation finished without a public route score.');
    if (stages.real_photo?.status === 'done' && !pipe.checks?.photos) gaps.push('The public-photo stage finished without a matched score.');
    text('run-gaps', gaps.join(' '));

    if (!site) {
      const patrol = stages.patrol?.status;
      const iter = pipe.live_stage === 'patrol' && Number.isFinite(pipe.live_iter) ? 'Iteration ' + pipe.live_iter + ' on the training trace. ' : '';
      text('patrol-live', patrol === 'running'
        ? iter + 'Patrol is still training. A training trace is not a result.'
        : patrol === 'done'
          ? 'The patrol stage is marked complete. Open the run before treating any rate as a release score.'
          : (states[patrol] || 'Unreported') + '. No held-out patrol score is attached.');
    }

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
      const det = await fetch('/api/runs/' + encodeURIComponent(detId)).then(r => r.ok ? r.json() : null);
      const summary = det?.run?.summary || {};
      const now = num(summary.test_map50);
      const before = num(summary.baseline_map50);
      if (now && before) {
        const peak = num(summary.best_val_map50);
        const sha = summary.test_set_sha256;
        const [nowEv, thenEv] = await Promise.all([
          splitEval(detId, sha),
          splitEval(summary.baseline_run, sha),
        ]);
        const ciOf = ev => Array.isArray(ev?.map50_ci95) && ev.map50_ci95.length === 2 && ev.map50_ci95.every(v => Number.isFinite(+v)) ? ev.map50_ci95.map(Number) : null;
        const nowCi = ciOf(nowEv);
        const thenCi = ciOf(thenEv);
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
      const audio = await fetch('/api/runs/' + encodeURIComponent(audioId)).then(r => r.ok ? r.json() : null);
      const hearing = audio?.run?.summary?.audio;
      const raw = hearing?.false_alarms?.per_hour;
      const point = hearing?.operating_points?.intrusion_cues?.['1.0'];
      const rate = +point?.test_false_alarms_per_h;
      const ci = Array.isArray(point?.test_false_alarms_per_h_ci95) && point.test_false_alarms_per_h_ci95.length === 2 ? point.test_false_alarms_per_h_ci95.map(Number) : null;
      if (point && Number.isFinite(+point.recall) && Number.isFinite(rate)) {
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
        if (Number.isFinite(+raw)) {
          const rawDigits = Number.isInteger(+raw) ? 0 : 2;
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

  load().catch(() => text('run-board-status', 'The registry did not answer.'));
})();
