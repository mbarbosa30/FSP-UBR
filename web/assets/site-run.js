'use strict';
/* One public snapshot for the landing page and the older run board. */
globalThis.FSPSite = (() => {
  const metrics = {
    val_eyes30: 'Eyes within 30s', val_quiet: 'Quiet nights',
    val_review: 'Eyes 30s + delivery 60s', val_false_per_h: 'False alerts / h · empty',
    val_mixed_false_per_h: 'False alerts / h · active', val_both: 'Both targets within 30s',
    val_lte: 'Eyes · LTE', val_fence: 'Eyes · fence', val_down: 'Eyes · radios down',
    val_subghz: 'Eyes · Sub-GHz', val_two: 'Eyes · two at once', val_agree: 'Rule agreement',
  };
  const v19Metrics = { ...metrics, val_wh_per_h: 'Energy · Wh/h',
    val_stale_share: 'Stale coverage', val_attempted_bytes: 'Attempted bytes' };
  const number = v => Number.isFinite(v) ? v : null;
  const integer = v => Number.isSafeInteger(v) && v >= 0 ? v : null;
  const nonnegative = v => Number.isFinite(v) && v >= 0;
  const share = v => nonnegative(v) && v <= 1;
  const shown = v => number(v) == null ? '—' : v.toFixed(3);
  const publicRun = r => r?.visibility === 'public' && typeof r.id === 'string' && !!r.id.trim();
  const siteRun = r => publicRun(r) && (r.model_id === 'hj/fsp-site-response'
    || r.config?.recipe === 'site-response' || r.recipe === 'site-response');

  function versionOf(run) {
    const config = run.config || {};
    const benchmark = config.benchmark || run.summary?.benchmark;
    if (benchmark === 'site-v19') return 'v19';
    if (benchmark === 'site-v18') return 'v18';
    if (benchmark === 'site-v17' || (!benchmark && config.recipe === 'site-response'
      && config.score === 'eyes_within_30s' && Array.isArray(config.families) && config.families.includes('two_at_once'))) return 'v17';
    return '';
  }

  function reading(key, value) {
    if (key === 'val_qualified') {
      if (value === true || value === 1) return 1;
      if (value === false || value === 0) return 0;
      return null;
    }
    if (key === 'val_attempted_bytes') return integer(value);
    return (key.endsWith('_per_h') ? nonnegative(value) : share(value)) ? value : null;
  }

  function status(run) {
    const terminal = { done: 'Finished', finished: 'Finished', completed: 'Finished',
      failed: 'Failed', cancelled: 'Cancelled', canceled: 'Cancelled', partial: 'Partial' };
    for (const key of [run.status, run.live_status]) {
      if (Object.hasOwn(terminal, key)) return terminal[key];
    }
    if (run.live_status === 'stalled' || run.status === 'stalled') return 'Stalled';
    if (run.status !== 'running' && run.live_status !== 'running') return 'Unreported';
    const last = Date.parse(run.last_heartbeat_at || run.started);
    const age = number(run.heartbeat_age_s) ?? (Date.now() - last) / 1000;
    if (!Number.isFinite(age)) return 'Unreported';
    return age > 300 ? 'Stalled' : 'Running';
  }

  function resolve(runs) {
    // Prefer an active run; otherwise show the latest attempt, including failures.
    return runs.filter(siteRun).sort((a, b) =>
      Number(status(b) === 'Running') - Number(status(a) === 'Running')
      || (Date.parse(b.started) || 0) - (Date.parse(a.started) || 0))[0] || null;
  }

  function inspect(run) {
    const config = run.config || {};
    const version = versionOf(run);
    const v17 = version === 'v17';
    const development = version === 'v19' || run.summary?.verdict === 'development-only';
    const onset = version === 'v18' || version === 'v19';
    const clock = onset ? '30s from event onset for visual evidence. Delivery also requires a linked page by 60s, not human review.' : v17
      ? '30s from the first cue, or from spawn if there is no cue. Team delivery was not measured.'
      : 'The 30s clock origin is not posted.';
    const iters = integer(config.iters) || null;
    const every = integer(config.validation_every) || (v17 ? 40 : null);
    const seeds = Array.isArray(config.seeds) ? config.seeds : typeof config.seeds === 'string'
      ? config.seeds.split(',').filter(s => s.trim()).map(Number) : [];
    const count = seeds.length || integer(config.seeds);
    const step = integer(run.live_iter);
    const total = iters && count ? iters * count : integer(run.live_iters_total);
    // Legacy offsets used the seed ID. v18 and v19 use its position in config.seeds.
    const seedAt = at => {
      const index = Math.floor(at / iters);
      return onset ? integer(seeds[index]) ?? index : index;
    };
    const state = status(run);
    const active = state === 'Running' || state === 'Stalled';
    const stage = { selection: 'Selection', baselines: 'Baselines', development: 'Development evaluation',
      'independent-test': development ? 'Development evaluation' : 'Independent test' }[run.live_stage];
    const afterTraining = ['baselines', 'independent-test', 'development'].includes(run.live_stage);
    const progress = [];
    if (development) progress.push('Development only · not a release');
    if (active && typeof stage === 'string') progress.push(stage);
    if (step != null) progress.push((active && !afterTraining ? 'Step ' : 'Last step ') + step);
    if (step != null && iters && !afterTraining) progress.push('Seed ' + seedAt(step) + ' · iteration ' + (step % iters + 1) + '/' + iters);
    if (total) progress.push(total + ' planned steps');
    const completed = integer(run.summary?.completed_seeds);
    if (completed != null) progress.push(completed + (count ? '/' + count : '') + ' seeds completed');
    if (state === 'Finished' && !development) {
      if (run.summary?.verdict === 'no-qualified-checkpoint') progress.push('No checkpoint qualified');
      else if (run.summary?.verdict === 'test-gate-failed') progress.push('Independent SIM test failed qualification');
      else if (run.summary?.verdict === 'partial-qualification') progress.push('Only some seeds passed the independent SIM test');
      else if (run.summary?.verdict === 'evaluated') progress.push('Independent SIM test reported');
    }
    if (active) {
      const age = number(run.heartbeat_age_s);
      progress.push(age == null ? 'Heartbeat age unavailable' : 'Heartbeat ' + Math.round(age) + 's ago');
    }

    // Logging repeats the last validation every ten steps. Only count scheduled
    // checks and each seed's final iteration, not changes in the metric value.
    const labels = version === 'v19' ? v19Metrics : metrics;
    const keys = Object.keys(labels);
    if (onset) keys.push('val_qualified');
    const rows = new Map();
    for (const key of keys) {
      const points = run.series?.[key];
      if (!Array.isArray(points)) continue;
      for (const point of points) {
        if (!Array.isArray(point) || integer(point[0]) == null) continue;
        const [at, value] = point;
        if (!rows.has(at)) rows.set(at, { step: at, seed: iters ? seedAt(at) : null });
        rows.get(at)[key] = reading(key, value);
      }
    }
    const ordered = [...rows.values()].sort((a, b) => a.step - b.step);
    const checks = iters && every ? ordered.filter(row => {
      const local = row.step % iters;
      return local % every === 0 || local === iters - 1;
    }) : [];
    const latest = checks.at(-1);
    // A heartbeat can carry an older check. It is never a new chart point.
    const snapshot = latest || ordered.at(-1)
      || Object.fromEntries(keys.map(k => [k, reading(k, run.live_metrics?.[k])]));
    const hasData = keys.some(k => snapshot[k] != null);
    let source = !hasData ? 'No selection metrics available.' : latest
      ? 'Selection check at step ' + latest.step + ' · seed ' + latest.seed + '.'
      : 'Reported snapshot only. No validation step confirmed.';
    if (onset) {
      const gate = snapshot.val_qualified;
      source += ' SIM selection gate: ' + (gate == null ? 'not reported' : gate ? 'met' : 'not met') + '.';
    }
    return { run, state, version, clock, labels, progress: progress.join(' · '), checks, snapshot, source, iters, every };
  }

  // This file is an optional public aggregate, never a fallback run or a source of links.
  function validateReport(data) {
    const fields = (obj, allowed) => obj && typeof obj === 'object' && !Array.isArray(obj)
      && Object.keys(obj).every(k => allowed.includes(k) || (k === 'visibility' && obj[k] === 'public'));
    const safeText = s => typeof s === 'string' && /^[\p{L}\p{N}][\p{L}\p{N} ._()+-]{0,63}$/u.test(s)
      && !/(^|[^a-z])(private|live|field|release)([^a-z]|$)/i.test(s);
    if (!fields(data, ['label', 'benchmark', 'scope', 'release', 'perception', 'arms', 'training'])
      || data.label !== 'SIM' || data.benchmark !== 'site-v19' || data.scope !== 'development'
      || data.release !== false || data.perception !== 'assumed probabilities'
      || !Array.isArray(data.arms) || !data.arms.length) return null;
    const names = new Set();
    for (const arm of data.arms) {
      if (!fields(arm, ['name', 'sites', 'events', 'eyes30', 'review', 'quiet', 'false_per_h',
        'mixed_false_per_h', 'qualified', 'wh_per_h', 'stale_share', 'attempted_bytes'])
        || !safeText(arm.name) || names.has(arm.name) || !integer(arm.sites) || !integer(arm.events)
        || !share(arm.eyes30) || !share(arm.review) || arm.review > arm.eyes30 || !share(arm.quiet)
        || !nonnegative(arm.false_per_h) || !nonnegative(arm.mixed_false_per_h) || typeof arm.qualified !== 'boolean'
        || !nonnegative(arm.wh_per_h) || !share(arm.stale_share) || integer(arm.attempted_bytes) == null) return null;
      names.add(arm.name);
    }
    const training = data.training;
    if (Object.hasOwn(data, 'training') && (!fields(training, ['status', 'completed_seeds'])
      || !safeText(training.status) || integer(training.completed_seeds) == null)) return null;
    return data;
  }

  async function get(path) {
    try {
      const res = await fetch(path, { cache: 'no-store', credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout?.(7000) });
      return res.ok ? await res.json() : null;
    } catch { return null; }
  }
  async function detail(id) {
    const row = (await get('/api/runs/' + encodeURIComponent(id)))?.run;
    return publicRun(row) && row.id === id ? row : null;
  }
  async function list() {
    const data = await get('/api/runs');
    return Array.isArray(data?.runs) ? data.runs.filter(publicRun) : null;
  }
  async function read(runs) {
    const row = resolve(runs || []);
    if (!row) return { state: runs ? 'No public site run' : 'Registry unavailable' };
    const full = await detail(row.id);
    const run = full ? { ...row, ...full, config: { ...row.config, ...full.config } } : row;
    if (!siteRun(run)) return { state: 'Site record unavailable' };
    const versions = runs.filter(siteRun).map(r => versionOf(r.id === run.id ? run : r));
    const v17Only = versions.every(v => v === 'v17');
    return { ...inspect(run), partial: !full, v17Only };
  }

  const observers = new Set();
  let current;
  function watch(fn) {
    observers.add(fn);
    if (current) fn(current);
  }
  function start() {
    const registry = list();
    const observatory = get('/api/observatory');
    const development = get('/sim/site-v19-report.json').then(validateReport);
    let busy = false;
    async function refresh(records, machine) {
      if (busy || document.hidden) return;
      busy = true;
      try {
        const [site, obs] = await Promise.all([(records || list()).then(read), machine || get('/api/observatory')]);
        current = { site, obs };
        for (const fn of observers) fn(current);
      } finally { busy = false; }
    }
    const timer = setInterval(() => pump(), 8000);
    function settle() {
      const live = current?.site?.state === 'Running' || current?.site?.state === 'Stalled';
      if (current && !live && typeof clearInterval === 'function') clearInterval(timer);
    }
    async function pump(records, machine) {
      await refresh(records, machine);
      settle();
    }
    pump(registry, observatory);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) pump(); });
    return { registry, observatory, development };
  }
  return { metrics, number, shown, resolve, inspect, validateReport, get, detail, watch,
    ...(typeof document === 'undefined' ? {} : start()) };
})();
