'use strict';
/* Lean, interactive scientific visual instruments for FSP Observatory:
   1. Evidence Readiness Horizon (#evidence-horizon) — 4-lane SIM -> REPLAY -> EDGE -> FIELD maturity rail.
   2. Fence Physics Envelope (#physics-envelope) — bivariate log-lap-time vs detection frontier from patrol-crossed-v2.json.
   3. Pipeline Stage Survival Funnel (#pipeline-funnel) — dynamic stage-by-stage pass/fail funnel across full pipelines.
   Zero external libraries; uses FSP's shared moss/orange/mint/hatch visual language. */
(() => {
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pct = (v, d = 1) => Number.isFinite(v) ? (v * 100).toFixed(d) + '%' : '—';
  const num = (v, d = 0) => Number.isFinite(v) ? (+v).toLocaleString(undefined, { maximumFractionDigits: d, minimumFractionDigits: d }) : '—';

  function wilson(k, n, z = 1.96) {
    if (!n) return [0, 1];
    const p = k / n, d = 1 + z * z / n, c = p + z * z / (2 * n);
    const m = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n));
    return [Math.max(0, (c - m) / d), Math.min(1, (c + m) / d)];
  }

  /* ==================== 1. EVIDENCE READINESS HORIZON ==================== */
  let latestObs = null, latestField = null;

  function renderHorizon() {
    const host = document.getElementById('evidence-horizon');
    if (!host) return;
    const obs = latestObs || {};
    const model = obs.items?.find(i=>i.type==='model' && i.id==='hj/patrol-det-b-full');
    const field = latestField || {};
    const n = v => Number.isSafeInteger(v) && v>=0 ? v : 'unavailable';
    const lanes = [
      ['SIM','Detector card', model?.card?.eval?.map50 != null ? 'Inspect the published detector evaluation and its camera slices.' : 'No detector score available.',
        model ? '/hub/#/item/model/'+encodeURIComponent(model.id) : '#perception'],
      ['REPLAY','Local-only comparison','Open a paired recording locally. The public page has no field replay measurements.', '/paired-replay/'],
      ['EDGE','Historical hardware','A photographed platform or registry declaration does not report a device online. Current device state unavailable.', '#fleet'],
      ['FIELD','Receiver inventory',`Hash-verified sessions: ${n(field.verified_sessions)}. Checked: ${n(field.sessions_checked)}. Last report: ${field.latest_report_at || 'unavailable'}. Integrity is not a performance evaluation.`, '/api/field/status']
    ];

    host.innerHTML = `<div class="eh-head">
        <div>
          <span class="eyebrow"><i></i> Evidence boundary</span>
          <h2>Four different kinds of evidence</h2>
        </div>
        <p class="eh-lede">Simulation tests the model inside its world. Field performance needs independent labels and matched observations.</p>
      </div>
      <div class="eh-grid">${lanes.map(([tag,title,why,url],i) => `
        <article class="eh-card">
          <span class="eh-step">0${i+1} / ${tag}</span>
          <h3><a href="${esc(url)}">${title} ↗</a></h3>
          <p>${esc(why)}</p>
        </article>`).join('')}
      </div>`;
  }

  document.addEventListener('fsp:evidence', e => { latestObs = e.detail; renderHorizon(); });
  document.addEventListener('fsp:field-status', e => { latestField = e.detail; renderHorizon(); });
  renderHorizon();

  /* ==================== 2. FENCE PHYSICS ENVELOPE ==================== */
  function mountPhysicsEnvelope(hostId,payload) {
    const host = document.getElementById(hostId);
    if (!host) return;
    if (!Array.isArray(payload?.cells) || !payload.cells.length) {
      host.textContent = 'Simulation envelope unavailable.';
      return;
    }
    let platFilter = 'all', stratFilter = 'all';
    let pinnedIdx = null;
    const PLAT_LABELS=payload.axes?.platform || {}, STRAT_LABELS=payload.axes?.strategy || {}, TERRAIN_LABELS=payload.axes?.terrain || {};

    function selectBestDefault(cells) {
      // Default inspector highlights a compelling feasible point (or the top-detected point in the active slice)
      const feasible = cells.filter(c => !c.feasibility?.infeasible);
      const pool = feasible.length ? feasible : cells;
      return pool.reduce((best, cur) => (!best || (cur.metrics?.detect_rate || 0) > (best.metrics?.detect_rate || 0)) ? cur : best, null);
    }

    function diagnose(cell) {
      if (!cell) return '<p class="note">No complete observations in this slice.</p>';
      const m = cell.metrics || {}, f = cell.feasibility || {};
      const det = m.detect_rate;
      const ci = Number.isSafeInteger(cell.detection_events) && cell.events>0 && cell.detection_events>=0 && cell.detection_events<=cell.events ? wilson(cell.detection_events, cell.events) : null;
      const lap = f.lap_s_median, limit = f.max_stale_s;
      const plat = PLAT_LABELS[cell.platform] || cell.platform;
      const strat = STRAT_LABELS[cell.strategy] || cell.strategy;
      const siteM = Number.isFinite(payload.cell_m) ? `${cell.grid * payload.cell_m} m square` : `${cell.grid} cells per side`;
      const terr = TERRAIN_LABELS[cell.terrain] || `Terrain ${cell.terrain}`;
      const kit = payload.axes?.kit?.[cell.kit] || cell.kit || 'Sensor kit unavailable';
      const verdict = `This is a simulation under the report’s platform and terrain assumptions; it is not a physical device test.`;

      return `<div class="pe-ins-head">
          <span class="pe-badge" data-infeasible="${f.infeasible}">${f.infeasible ? 'Outside SIM budget' : 'Within SIM budget'}</span>
          <span class="mono">${esc(plat)} · ${esc(cell.rovers)} ${cell.rovers === 1 ? 'rover' : 'rovers'}</span>
        </div>
        <h4>${esc(strat)} · ${esc(kit)}</h4>
        <p class="pe-sub">${esc(siteM)} · ${esc(terr)} · ${num(f.sites)} sites · N=${num(cell.events)} simulated events</p>
        <div class="pe-kpis">
          <div><span>Intruders found</span><strong>${pct(det, 1)}</strong><small>${ci ? `Event-level Wilson 95%: ${pct(ci[0], 0)}–${pct(ci[1], 0)}` : 'Interval unavailable'}</small></div>
          <div><span>Median lap</span><strong>${num(lap)} s</strong><small>limit ${num(limit)} s</small></div>
          <div><span>Energy / find</span><strong>${Number.isFinite(m.wh_per_detection) ? num(m.wh_per_detection) + ' Wh' : '—'}</strong><small>${Number.isFinite(m.stuck_per_6h) ? num(m.stuck_per_6h, 2) + ' stuck/6h' : ''}</small></div>
        </div>
        <p class="pe-verdict">${esc(verdict)}</p>`;
    }

    function glyph(strategy, cx, cy, r, fill, stroke, sw) {
      if (strategy === 'sectors') {
        const d = r * 1.25;
        return `<polygon points="${cx},${cy - d} ${cx + d},${cy} ${cx},${cy + d} ${cx - d},${cy}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`;
      }
      if (strategy === 'rule') {
        const d = r * 1.25;
        return `<polygon points="${cx},${cy - d} ${cx + d},${cy + d * 0.85} ${cx - d},${cy + d * 0.85}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`;
      }
      return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`;
    }

    function render() {
      if (!payload) return;
      const all = payload.cells.filter(c=>Number.isFinite(c?.metrics?.detect_rate) && c.metrics.detect_rate>=0 && c.metrics.detect_rate<=1 && Number.isFinite(c.feasibility?.lap_s_median) && c.feasibility.lap_s_median>0 && typeof c.feasibility.infeasible==='boolean');
      if (!all.length) { host.textContent='Simulation measurements unavailable.'; return; }
      const shown = all.filter(c => (platFilter === 'all' || c.platform === platFilter) && (stratFilter === 'all' || c.strategy === stratFilter));
      const feasible = shown.filter(c => !c.feasibility?.infeasible);
      const infeasible = shown.filter(c => c.feasibility?.infeasible);
      const mean = xs => xs.length ? xs.reduce((s, c) => s + (c.metrics?.detect_rate || 0), 0) / xs.length : null;

      const W = 680, H = 336, L = 56, R = 22, T = 28, B = 48;
      const budgets=[...new Set(all.map(c=>c.feasibility.max_stale_s))];
      const budget=budgets.length===1 && Number.isFinite(budgets[0]) && budgets[0]>0 ? budgets[0] : null;
      const minLog = Math.log10(Math.min(150,...all.map(c=>c.feasibility.lap_s_median),budget ?? 150)), maxLog = Math.log10(Math.max(12000,...all.map(c=>c.feasibility.lap_s_median),budget ?? 12000)), maxY = 1;
      const xOf = lap => {
        return L + (Math.log10(lap) - minLog) / (maxLog - minLog) * (W - L - R);
      };
      const yOf = rate => T + (1 - Math.min(maxY, Math.max(0, rate || 0)) / maxY) * (H - T - B);
      const wallX = budget ? xOf(budget) : null;
      const xTicks = [...new Set([200,450,2000,5000,10000,...(budget?[budget]:[])])].sort((a,b)=>a-b);
      const yTicks = [0,.25,.5,.75,1];
      const patId = `pe-hatch-${hostId}`;

      let svg = `<defs><pattern id="${patId}" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <line x1="0" y1="0" x2="0" y2="8" stroke="var(--muted)" stroke-opacity=".16" stroke-width="2"/>
        </pattern></defs>`;
      // Left feasible tint + right hatched infeasible physics wall
      if (budget) svg += `<rect x="${L}" y="${T}" width="${(wallX - L).toFixed(1)}" height="${H - T - B}" fill="var(--plot)" fill-opacity=".06"/>
        <rect x="${wallX.toFixed(1)}" y="${T}" width="${(W - R - wallX).toFixed(1)}" height="${H - T - B}" fill="url(#${patId})"/>`;
      // Grid lines
      for (const yv of yTicks) {
        const yy = yOf(yv);
        svg += `<path d="M${L} ${yy.toFixed(1)}H${W - R}" stroke="var(--line)"/>
          <text x="${L - 8}" y="${(yy + 4).toFixed(1)}" text-anchor="end">${Math.round(yv * 100)}%</text>`;
      }
      for (const xv of xTicks) {
        const xx = xOf(xv);
        const isWall = xv === budget;
        svg += `<path d="M${xx.toFixed(1)} ${T}V${H - B}" stroke="${isWall ? 'var(--accent)' : 'var(--line)'}" stroke-width="${isWall ? 2 : 1}" ${isWall ? 'stroke-dasharray="5 4"' : ''}/>
          <text x="${xx.toFixed(1)}" y="${H - B + 18}" text-anchor="middle" ${isWall ? 'fill="var(--accent)" font-weight="600"' : ''}>${xv >= 1000 ? (xv / 1000) + 'k s' : xv + ' s'}</text>`;
      }
      // Zone headers
      if (budget) svg += `<text x="${wallX+6}" y="${T+15}">SIM budget: ${budget} s</text>`;
      svg += `<text x="${L}" y="14">Intruders detected (%)</text>`;
      svg += `<text x="${W - R}" y="${H - 6}" text-anchor="end">Median perimeter lap time (seconds, log scale) →</text>`;

      // Keep coordinates exact; coincident observations are still individually focusable.
      const activeCell = (pinnedIdx != null && shown[pinnedIdx]) ? shown[pinnedIdx] : selectBestDefault(shown);
      shown.forEach((c, idx) => {
        const cx = xOf(c.feasibility.lap_s_median);
        const cy = yOf(c.metrics?.detect_rate);
        const infeas = !!c.feasibility?.infeasible;
        const isSel = c === activeCell;
        const fill = infeas ? 'var(--accent)' : 'var(--plot)';
        const stroke = isSel ? 'var(--ink)' : 'var(--paper)';
        svg += `<g class="pe-pt" data-idx="${idx}" tabindex="0" role="button" aria-label="${esc(PLAT_LABELS[c.platform] || c.platform)} ${esc(STRAT_LABELS[c.strategy] || c.strategy)} ${pct(c.metrics?.detect_rate, 1)} detected">
          ${isSel ? `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="10.5" fill="none" stroke="var(--ink)" stroke-width="1.4" stroke-opacity=".7"/>` : ''}
          ${glyph(c.strategy, +cx.toFixed(1), +cy.toFixed(1), isSel ? 6 : 4.5, fill, stroke, isSel ? 2 : 1.2)}
        </g>`;
      });

      const mkBtn = (group, val, txt, active) =>
        `<button type="button" data-pe-group="${group}" data-pe-val="${esc(val)}" aria-pressed="${String(active)}">${esc(txt)}</button>`;

      host.innerHTML = `<div class="pe-head">
          <div>
            <span class="eyebrow"><i></i> SIM / ${num(payload.completed_episodes)} recorded episodes</span>
            <h2>How does lap time relate to detection?</h2>
            <p class="pe-lede">Each point is a recorded simulator configuration. Inspect a point for the site, sensor kit, terrain and sample count. <a href="/assets/patrol-crossed-v2.json">Source: crossed SIM report v2 ↗</a> · Report timestamp: ${esc(payload.generated_at || 'unavailable')}.</p>
          </div>
          <div class="pe-summary">
            <div><span>Feasible setups</span><strong>${feasible.length} / ${shown.length}</strong></div>
            <div><span>Mean detect (holds)</span><strong class="pe-good">${feasible.length ? pct(mean(feasible), 1) : '—'}</strong></div>
            <div><span>Mean detect (infeasible)</span><strong class="pe-bad">${infeasible.length ? pct(mean(infeasible), 1) : '—'}</strong></div>
          </div>
        </div>
        <div class="pe-controls">
          <div class="pe-filter" role="group" aria-label="Filter by robot platform">
            <span>Platform</span>
            ${mkBtn('plat', 'all', 'All', platFilter === 'all')}
            ${[...new Set(all.map(c=>c.platform))].map(k=>mkBtn('plat',k,PLAT_LABELS[k] || k,k===platFilter)).join('')}
          </div>
          <div class="pe-filter" role="group" aria-label="Filter by patrol strategy">
            <span>Strategy</span>
            ${mkBtn('strat', 'all', 'All', stratFilter === 'all')}
            ${[...new Set(all.map(c=>c.strategy))].map(k=>mkBtn('strat',k,STRAT_LABELS[k] || k,k===stratFilter)).join('')}
          </div>
        </div>
        <div class="pe-stage">
          <div class="pe-svg-wrap"><svg viewBox="0 0 ${W} ${H}" role="group" aria-label="Detection rate versus median lap time across simulated configurations">${svg}</svg></div>
          <aside class="pe-inspector" aria-live="polite">${diagnose(activeCell)}</aside>
        </div>`;

      const insEl = host.querySelector('.pe-inspector');
      host.querySelectorAll('.pe-pt').forEach(node => {
        const idx = Number(node.dataset.idx);
        const show = () => { if (insEl && shown[idx]) insEl.innerHTML = diagnose(shown[idx]); };
        node.addEventListener('mouseenter', show);
        node.addEventListener('focus', show);
        const pin = () => { pinnedIdx = idx; render(); host.querySelector(`[data-idx="${idx}"]`)?.focus({preventScroll:true}); };
        node.addEventListener('click', pin);
        node.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pin(); } });
      });
    }

    host.addEventListener('click', e => {
      const btn = e.target.closest('[data-pe-group]');
      if (!btn) return;
      if (btn.dataset.peGroup === 'plat') platFilter = btn.dataset.peVal;
      else stratFilter = btn.dataset.peVal;
      pinnedIdx = null;
      render();
      host.querySelector(`[data-pe-group="${btn.dataset.peGroup}"][data-pe-val="${CSS.escape(btn.dataset.peVal)}"]`)?.focus({preventScroll:true});
    });

    render();
  }

  fetch('/assets/patrol-crossed-v2.json').then(r=>r.ok?r.json():null).catch(()=>null).then(d=>{
    document.dispatchEvent(new CustomEvent('fsp:patrol-report',{detail:d}));
    mountPhysicsEnvelope('physics-envelope',d); mountPhysicsEnvelope('an-physics-envelope',d);
  });

  /* ==================== 3. PIPELINE STAGE SURVIVAL FUNNEL ==================== */
  function renderPipelineFunnel(runs) {
    const host = document.getElementById('pipeline-funnel');
    if (!host) return;
    const pipes = (runs || []).filter(r => r.kind === 'pipeline' || r.summary?.kind === 'pipeline');
    if (!pipes.length) { host.textContent = Array.isArray(runs) ? 'No pipelines in this registry response.' : 'Pipeline inventory unavailable.'; return; }

    const stages = [
      ['render', 'Dataset'],
      ['train', 'Vision train'],
      ['eval', 'Sealed eval'],
      ['export', 'ONNX parity'],
      ['audio', 'Audio SELD'],
      ['deploy', 'Shadow pkg'],
      ['nav', 'Navigation'],
      ['patrol', 'Patrol RL']
    ];

    const stats = stages.map(([key, label]) => {
      let done = 0, failed = 0, skipped = 0, other = 0;
      for (const p of pipes) {
        const st = p.summary?.stages?.[key]?.status;
        if (st === 'done') done++;
        else if (st === 'failed') failed++;
        else if (st === 'skipped') skipped++;
        else other++;
      }
      return { key, label, done, failed, skipped, other, attempted: done + failed };
    });

    const worst = stats.reduce((a, b) => (b.failed > (a?.failed || -1) ? b : a), null);
    const completedPipes = pipes.filter(p => p.status === 'done').length;
    const total = pipes.length;

    host.innerHTML = `<div class="pf-head">
        <div>
          <span class="eyebrow"><i></i> Operational reliability · ${total} full-system pipelines</span>
          <h3>Where pipelines succeed—and where they break</h3>
        </div>
        <div class="pf-stat"><strong>${completedPipes} / ${total}</strong><span>full pipelines finished (${Math.round(100 * completedPipes / total)}%)</span></div>
      </div>
      <div class="pf-bars">${stats.map(s => {
        const doneW = (100 * s.done / total).toFixed(1);
        const failW = (100 * s.failed / total).toFixed(1);
        const isBottle = worst && worst.key === s.key && s.failed > 0;
        return `<div class="pf-row${isBottle ? ' is-bottleneck' : ''}">
          <span class="pf-label">${esc(s.label)}${isBottle ? ' <em>bottleneck</em>' : ''}</span>
          <div class="pf-track" title="${esc(s.label)}: ${s.done} passed, ${s.failed} failed, ${s.skipped} skipped, ${s.other} not reached">
            <i class="pf-done" style="width:${doneW}%"></i>
            <i class="pf-fail" style="left:${doneW}%;width:${failW}%"></i>
          </div>
          <span class="pf-nums"><b>${s.done}</b> pass · <strong class="${s.failed ? 'bad' : ''}">${s.failed}</strong> fail</span>
        </div>`;
      }).join('')}</div>
      <p class="note">${worst && worst.failed > 0
        ? `Most recorded failures: ${worst.label} (${worst.failed} across ${total} pipelines).`
        : 'No explicit stage failures in this response; unreported stages are not passes.'}
        <a href="/api/runs?limit=100">Source: run registry ↗</a> · Latest pipeline start: ${esc(pipes.map(p=>p.started).filter(s=>Number.isFinite(Date.parse(s))).sort().at(-1) || 'unavailable')}.</p>`;
  }

  document.addEventListener('fsp:registry', e => renderPipelineFunnel(e.detail));
})();
