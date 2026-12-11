'use strict';
/* The public night. Every sentence is fixed. Every number comes from /api/observatory. */
(() => {
  const CHAPTERS = [
    ['real_photo', 'Public photographs', 'The eyes are checked on photographs that were not drawn for this night. Inside a patrol episode the policy still sees detection probabilities, not these frames.'],
    ['render', 'The pictures', 'Synthetic frames for the eyes. Skipped once a finished detector is already on the machine.'],
    ['train', 'Teaching the eyes', 'The detector. Reused when that record is already scored, so the night is spent on the policy.'],
    ['eval', 'What the eyes caught', 'Held-out frames. This is the detector’s score, not the patrol’s.'],
    ['export', 'The same weights, checked', 'The package is compared with the checkpoint on the GPU before anything is called ready.'],
    ['deploy', 'Set beside the brain', 'The eyes are packaged. The policy is a different set of weights.'],
    ['audio', 'Hearing', 'A sound can turn the camera. An alert still needs the camera.'],
    ['musan', 'Ordinary noise', 'The ear against background, not a quiet room.'],
    ['native_motion', 'Motion from a real log', 'A private drive, scored without sending the log out. Skipped when that log is not part of this night.'],
    ['nav', 'The cost of a path', 'How expensive a route is, before the policy chooses where to go.'],
    ['patrol', 'One brain, many bodies', 'Three seeds. Each episode draws a body, and some of those bodies are a humanoid. The walker stays out. The seed that continues is the median, not the best.'],
    ['baselines', 'A route that is harder to read', 'The fixed loop, and a mixed strategy over it: a random start and direction for each rover. Not a solved equilibrium.'],
    ['heldout', 'A site that stayed out', 'The held-out site. What is fine-tuned there is a copy. The training weights stay as they are.'],
    ['worlds', 'Other ground', 'Sand, mud, snow, and a fence set in from the edge. The same policy.'],
    ['redteam', 'Someone who studied the route', 'Scripted arrivals, paired with the loop on the same seeds. An interval that overlaps is a hold, not a win.'],
    ['competence', 'The clock', 'Copies get 0, 10, 50, then 200 episodes on the held-out site. The hours are how long until the interval clears the loop.'],
    ['designs', 'What to carry', 'A search over kits. Cost, finds, distance, area, false alerts, and energy per find.'],
    ['field_fa', 'False alerts, as measured', 'Only a rate that was actually counted. A missing rate stays blank.'],
    ['posted', 'Written down', 'The scorecard. A number is SIM, DGX, ASSUMED, or PROPOSED, and it says which.'],
  ];
  const METRICS = {
    train: [['train/loss', 'Loss'], ['val/map50', 'mAP50'], ['best_map50', 'Best mAP50']],
    eval: [['val/map50', 'mAP50'], ['best_map50', 'Best mAP50']],
    patrol: [['detect_rate', 'Finds'], ['stale_share', 'Unwatched'], ['false_alerts_per_h', 'False alerts / h'], ['ttd_median_s', 'Notice, s'], ['reward', 'Reward'], ['stranded', 'Stranded']],
  };
  const STATE = { done: 'Done', running: 'Now', pending: 'Ahead', skipped: 'Aside', failed: 'Stopped', cancelled: 'Cancelled', unreported: 'Unreported' };
  const stageStatus = (stages, keys, key, index) => {
    const posted = stages[key] && stages[key].status;
    if (posted) return posted;
    const later = keys.slice(index + 1).some(name => {
      const status = stages[name] && stages[name].status;
      return status && status !== 'pending';
    });
    return later ? 'unreported' : 'pending';
  };
  const views = new Set(['overview', 'learning', 'analysis', 'perception', 'fleet', 'registry', 'evidence']);
  const root = document.documentElement;
  const syncRecords = () => { if (views.has(location.hash.slice(1))) root.classList.add('ob-records'); };
  syncRecords();
  addEventListener('hashchange', syncRecords);

  const text = (id, value) => { const el = document.getElementById(id); if (el) el.textContent = value; };
  const num = v => Number.isFinite(+v) ? +v : null;
  const pct = v => { const n = num(v); return n == null ? null : Math.round(Math.max(0, Math.min(1, n)) * 100); };
  const ago = s => {
    const n = num(s);
    if (n == null) return 'no heartbeat yet';
    if (n < 90) return 'spoke ' + Math.round(n) + 's ago';
    if (n < 3600) return 'spoke ' + Math.round(n / 60) + ' min ago';
    return 'spoke ' + (n / 3600).toFixed(1) + ' h ago';
  };
  const known = Object.fromEntries(CHAPTERS.map(([key, title, why]) => [key, { title, why }]));

  function paint(obs) {
    const pipe = obs && obs.pipeline;
    const stages = (pipe && pipe.summary && pipe.summary.stages) || {};
    const keys = CHAPTERS.map(c => c[0]).concat(Object.keys(stages).filter(k => !known[k]));
    const rail = document.getElementById('ob-rail');
    const spine = document.getElementById('ob-spine');
    const meters = document.getElementById('ob-meters');
    if (rail) rail.replaceChildren();
    if (spine) spine.replaceChildren();
    if (!pipe || !pipe.id) {
      text('ob-kicker', 'Tonight');
      text('ob-chapter', 'No public night is on the record.');
      text('ob-why', 'When a run is public, this page follows it: the chapter, why that chapter exists, and the numbers the machine is actually posting.');
      text('ob-now', '');
      return;
    }
    const running = keys.find(k => stages[k] && stages[k].status === 'running') || (stages[pipe.live_stage] ? pipe.live_stage : null);
    const failed = keys.find(k => stages[k] && (stages[k].status === 'failed' || stages[k].status === 'cancelled'));
    const current = running || failed || [...keys].reverse().find(k => stages[k] && stages[k].status === 'done') || keys[0];
    const why = known[current] ? known[current].title : 'This chapter is on the record.';
    const because = known[current] ? known[current].why : '';
    const state = (stages[current] && stages[current].status) || pipe.live_status || pipe.status || '';
    const quiet = pipe.live_status === 'stalled' || (num(pipe.heartbeat_age_s) != null && pipe.heartbeat_age_s > 300 && pipe.status === 'running');
    text('ob-kicker', quiet ? 'Quiet' : (STATE[state] || 'Tonight'));
    text('ob-chapter', why);
    text('ob-why', because);
    const done = keys.filter(k => stages[k] && stages[k].status === 'done').length;
    const progress = pct(pipe.live_progress);
    const bits = [];
    bits.push(pipe.name || pipe.id);
    if (current) bits.push('Chapter: ' + (known[current] ? known[current].title : current) + '.');
    if (progress != null) bits.push(progress + '% of the night.');
    bits.push(done + ' of ' + keys.length + ' chapters closed.');
    bits.push(quiet ? 'The heartbeat is late.' : ago(pipe.heartbeat_age_s) + '.');
    if (num(pipe.live_iter) != null && current === 'patrol') bits.push('Iteration ' + pipe.live_iter + '.');
    text('ob-now', bits.join(' '));
    const run = document.getElementById('ob-run');
    if (run) run.href = '/hub/#/run/' + encodeURIComponent(pipe.id);
    const label = keys.map((k, i) => (known[k] ? known[k].title : k) + ' ' + stageStatus(stages, keys, k, i)).join(', ');
    if (rail) {
      rail.setAttribute('aria-label', label);
      for (const k of keys) {
        const seg = document.createElement('i');
        seg.dataset.state = stageStatus(stages, keys, k, keys.indexOf(k));
        seg.title = (known[k] ? known[k].title : k);
        rail.append(seg);
      }
    }
    if (spine) {
      keys.forEach((k, i) => {
        const li = document.createElement('li');
        const st = stageStatus(stages, keys, k, i);
        li.dataset.state = st;
        const dot = document.createElement('i');
        dot.className = 'mark';
        const name = document.createElement('span');
        name.textContent = (i + 1).toString().padStart(2, '0') + '  ' + (known[k] ? known[k].title : k);
        const em = document.createElement('em');
        em.textContent = STATE[st] || st;
        li.append(dot, name, em);
        spine.append(li);
      });
    }
    if (meters) {
      meters.replaceChildren();
      const add = (value, labelText) => {
        const box = document.createElement('div');
        const b = document.createElement('b');
        b.textContent = value;
        const s = document.createElement('span');
        s.textContent = labelText;
        box.append(b, s);
        meters.append(box);
      };
      if (progress != null) add(progress + '%', 'of the night');
      add(String(done), 'chapters closed');
      add(ago(pipe.heartbeat_age_s).replace('spoke ', ''), 'heartbeat');
      const rows = METRICS[current] || [];
      const live = pipe.live_metrics || {};
      for (const [key, labelText] of rows) {
        const v = num(live[key]);
        if (v == null) continue;
        const shown = Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(3);
        add(shown, labelText);
      }
    }
  }

  async function load() {
    try {
      const response = await fetch('/api/observatory', { cache: 'no-store' });
      if (!response.ok) throw new Error('registry');
      paint(await response.json());
    } catch (e) {
      text('ob-chapter', 'The registry did not answer.');
      text('ob-why', 'The night is still on the machine. This page will try again.');
    }
  }
  load();
  setInterval(load, 8000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') load(); });
})();
