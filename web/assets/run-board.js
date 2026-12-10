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

  function bars(before, now) {
    const host = document.getElementById('detection-bars');
    if (!host) return;
    host.replaceChildren();
    for (const [label, value, active] of [['Start', before, false], ['This run', now, true]]) {
      const row = document.createElement('div');
      row.className = 'brief-bar-row';
      const name = document.createElement('span');
      name.textContent = label;
      const track = document.createElement('span');
      track.className = active ? 'brief-track brief-track-active' : 'brief-track';
      track.setAttribute('aria-hidden', 'true');
      const mark = document.createElement('i');
      mark.style.setProperty('--value', Math.max(0, Math.min(100, value * 100)).toFixed(1) + '%');
      track.append(mark);
      const strong = document.createElement('strong');
      strong.textContent = num(value);
      row.append(name, track, strong);
      host.append(row);
    }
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
    const status = document.getElementById('run-board-status');
    if (status) {
      status.replaceChildren();
      anchor(status, '/hub/#/run/' + encodeURIComponent(pipe.id), pipe.name || pipe.id);
      status.append(' · ' + (pipe.live_status || pipe.status || 'unreported'));
      if (pipe.live_stage) status.append(' · ' + pipe.live_stage);
      if (Number.isFinite(pipe.live_iter)) status.append(' · iteration ' + pipe.live_iter);
    }
    const patrolLink = document.getElementById('patrol-link');
    if (patrolLink) patrolLink.href = '/hub/#/run/' + encodeURIComponent(pipe.id);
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

    const patrol = stages.patrol?.status;
    const iter = pipe.live_stage === 'patrol' && Number.isFinite(pipe.live_iter) ? 'Iteration ' + pipe.live_iter + ' on the training trace. ' : '';
    text('patrol-live', patrol === 'running'
      ? iter + 'Patrol is still training. A training trace is not a result.'
      : patrol === 'done'
        ? 'The patrol stage is marked complete. Open the run before treating any rate as a release score.'
        : (states[patrol] || 'Unreported') + '. No held-out patrol score is attached.');

    const detId = pipe.summary?.links?.detector_run;
    const audioId = pipe.summary?.links?.audio_run;
    if (!detId) {
      text('detection-copy', 'No detector run is linked from this pipeline.');
      text('detection-decision', 'Nothing on this record to advance.');
      text('detection-note', '');
      clear('detection-bars');
      clear('detection-links');
    }
    if (!audioId) {
      text('hearing-this-copy', 'No hearing run is linked from this pipeline. The chart above is a separate, closed comparison.');
      clear('hearing-this-links');
    }

    if (detId) {
      const det = await fetch('/api/runs/' + encodeURIComponent(detId)).then(r => r.ok ? r.json() : null);
      const summary = det?.run?.summary || {};
      const now = num(summary.test_map50);
      const before = num(summary.baseline_map50);
      if (now && before) {
        const peak = num(summary.best_val_map50);
        text('detection-copy', 'Pinned-split mAP50 moved from ' + before + ' to ' + now + '.' + (peak ? ' Validation during training peaked at ' + peak + ' and is a different score.' : ''));
        bars(+summary.baseline_map50, +summary.test_map50);
        const card = (obs.items || []).find(item => item.id === 'hj/patrol-det-b-full')?.card?.eval;
        const different = card?.test_set_sha256 && summary.test_set_sha256 && card.test_set_sha256 !== summary.test_set_sha256;
        text('detection-note', 'Point estimates on one split. Not a separated win.');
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
        clear('detection-bars');
      }
    }

    if (audioId) {
      const audio = await fetch('/api/runs/' + encodeURIComponent(audioId)).then(r => r.ok ? r.json() : null);
      const hearing = audio?.run?.summary?.audio;
      const raw = hearing?.false_alarms?.per_hour;
      const point = hearing?.operating_points?.intrusion_cues?.['1.0'];
      if (Number.isFinite(+raw) && point && Number.isFinite(+point.recall) && Number.isFinite(+point.test_false_alarms_per_h)) {
        const rawDigits = Number.isInteger(+raw) ? 0 : 2;
        text('hearing-this-copy', num(raw, rawDigits) + ' false alarms/h at the posted threshold, over ' + hearing.false_alarms.hours + ' h. At the 1/h budget, intrusion-cue recall is ' + (point.recall * 100).toFixed(1) + '% and the held-out rate is ' + num(point.test_false_alarms_per_h, 2) + '/h, over that budget. This is not the chart above.');
        const links = document.getElementById('hearing-this-links');
        if (links) {
          links.replaceChildren();
          anchor(links, '/hub/#/run/' + encodeURIComponent(audioId), 'This hearing run');
        }
      } else {
        text('hearing-this-copy', 'The linked hearing run has no public operating point. The chart above is a separate comparison.');
      }
    }
  }

  load().catch(() => text('run-board-status', 'The registry did not answer.'));
})();
