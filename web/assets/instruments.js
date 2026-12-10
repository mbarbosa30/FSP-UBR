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
    const field = latestField || {};
    const models = (obs.items || []).filter(i => i.type === 'model');
    const det = models.find(m => m.id === 'hj/patrol-det-b-full')?.card?.eval || {};
    const map50 = Number.isFinite(det.map50) ? pct(det.map50, 1) : '—';
    const verified = Number.isFinite(field.verified_sessions) ? field.verified_sessions : 0;
    const rovers = Number.isFinite(field.rovers_reporting) ? field.rovers_reporting : 0;
    const fieldClaims = Number.isFinite(obs.field_claims) ? obs.field_claims : 0;

    const lanes = [
      {
        step: '01',
        tag: 'SIM · Twin',
        state: det.map50 != null ? 'ready' : 'pending',
        score: map50,
        meter: det.map50 != null ? Math.min(1, det.map50) : 0,
        title: 'Synthetic perception & physics',
        why: det.map50 != null
          ? 'Strong held-out simulator scores with exact labels and 95% intervals. Useful for design, never sufficient for field release.'
          : 'Awaiting scored held-out synthetic models.'
      },
      {
        step: '02',
        tag: 'REPLAY · UBR Logs',
        state: 'partial',
        score: '77 min + 0027',
        meter: 0.45,
        title: 'Offline native rover replay',
        why: 'UGV-001-3 3-lap patrol (6,803 frames) + ugv-a incident 0027 (1,962 rows @ 3 Hz) analysed offline. Exposed 66.8% own-tyre FPs & 17% seated recall; audio tap & independent labels still missing.'
      },
      {
        step: '03',
        tag: 'EDGE · Jetson',
        state: 'partial',
        score: '19.5 ms (v5)',
        meter: 0.55,
        title: 'On-robot TensorRT FP16',
        why: 'Measured on ubr-robot-1 (Orin SM87, 25W, TRT 10.16): RF-DETR v5 640px runs 19.5 ms median (62.8 MB). v6/v8 @ 768px & Orin Nano 8 GB thermals remain unmeasured.'
      },
      {
        step: '04',
        tag: 'FIELD · S01',
        state: verified > 0 && fieldClaims > 0 ? 'ready' : 'blocked',
        score: `${verified} verified`,
        meter: verified > 0 ? Math.min(1, verified / 5) : 0,
        title: 'Verified physical shifts',
        why: verified > 0
          ? `${verified} SHA-256 verified session(s) from ${rovers} rover(s).`
          : 'Zero verified rover sessions uploaded yet. No model is eligible for autonomous field deployment until this turns mint.'
      }
    ];

    const ring = (frac, state) => {
      const r = 16, c = 2 * Math.PI * r, dash = (c * Math.max(0.04, frac)).toFixed(1);
      const color = state === 'ready' ? 'var(--plot)' : state === 'partial' ? 'var(--amb, #f2b04d)' : 'var(--accent)';
      return `<svg class="eh-ring" viewBox="0 0 40 40" aria-hidden="true">
        <circle cx="20" cy="20" r="${r}" fill="none" stroke="var(--line)" stroke-width="3"/>
        <circle cx="20" cy="20" r="${r}" fill="none" stroke="${color}" stroke-width="3" stroke-linecap="round"
          stroke-dasharray="${frac > 0 ? dash : 0} ${c.toFixed(1)}" transform="rotate(-90 20 20)"/>
      </svg>`;
    };

    host.innerHTML = `<div class="eh-head">
        <div>
          <span class="eyebrow"><i></i> Evidence boundary · What is proven today</span>
          <h2>Four gates from simulator to physical rover</h2>
        </div>
        <p class="eh-lede">Every number on this site is stamped with its evidence lane. High synthetic recall only clears Gate 01; physical qualification requires all four.</p>
      </div>
      <div class="eh-grid">${lanes.map(l => `
        <article class="eh-card" data-state="${l.state}">
          <div class="eh-top">
            <span class="eh-step">${l.step} / ${esc(l.tag)}</span>
            ${ring(l.meter, l.state)}
          </div>
          <strong class="eh-score">${esc(l.score)}</strong>
          <h3>${esc(l.title)}</h3>
          <p>${esc(l.why)}</p>
        </article>`).join('')}
      </div>`;
  }

  document.addEventListener('fsp:evidence', e => { latestObs = e.detail; renderHorizon(); });
  fetch('/api/field/status', { cache: 'no-store' }).then(r => r.ok ? r.json() : null).then(d => {
    if (d) { latestField = d; renderHorizon(); }
  }).catch(() => {});

  /* ==================== 2. FENCE PHYSICS ENVELOPE ==================== */
  const PLAT_LABELS = { now: 'FSP Reference', go2: 'Unitree Go2 Pro', beast_ros2: 'UGV Beast PT' };
  const STRAT_LABELS = { reactive: 'Loop + alerts', sectors: 'Sectors', rule: 'Ground-station rule' };
  const TERRAIN_LABELS = { 0: 'Original ground', 2: 'Very rough' };

  function mountPhysicsEnvelope(hostId) {
    const host = document.getElementById(hostId);
    if (!host) return;
    let payload = null;
    let platFilter = 'all', stratFilter = 'all';
    let pinnedIdx = null;

    function selectBestDefault(cells) {
      // Default inspector highlights a compelling feasible point (or the top-detected point in the active slice)
      const feasible = cells.filter(c => !c.feasibility?.infeasible);
      const pool = feasible.length ? feasible : cells;
      return pool.reduce((best, cur) => (!best || (cur.metrics?.detect_rate || 0) > (best.metrics?.detect_rate || 0)) ? cur : best, null);
    }

    function diagnose(cell) {
      if (!cell) return '<p class="note">Hover or focus any configuration point to inspect its physics and detection outcome.</p>';
      const m = cell.metrics || {}, f = cell.feasibility || {};
      const det = m.detect_rate ?? 0;
      const ci = wilson(cell.detection_events || 0, cell.events || 0);
      const lap = f.lap_s_median || 0, limit = f.max_stale_s || 900;
      const ratio = lap / limit;
      const plat = PLAT_LABELS[cell.platform] || cell.platform;
      const strat = STRAT_LABELS[cell.strategy] || cell.strategy;
      const siteM = cell.grid === 72 ? '360 m × 360 m' : '240 m × 240 m';
      const terr = TERRAIN_LABELS[cell.terrain] || `Terrain ${cell.terrain}`;
      const kit = cell.kit === 'configured' ? 'Full sensor kit' : 'Camera only';
      const verdict = f.infeasible
        ? `Physically infeasible: a ${num(lap)} s median lap is ${ratio.toFixed(1)}× slower than the ${num(limit)} s max-stale fence budget. Software tuning alone cannot close a hardware physics gap.`
        : `Holds the ${num(limit)} s fence (${num(lap)} s median lap, ${(100 * (1 - ratio)).toFixed(0)}% speed margin). Hardware headroom allows ${strat} to find ${pct(det, 1)} of intruders.`;

      return `<div class="pe-ins-head">
          <span class="pe-badge" data-infeasible="${f.infeasible ? 'true' : 'false'}">${f.infeasible ? 'Cannot hold fence' : 'Holds 900 s fence'}</span>
          <span class="mono">${esc(plat)} · ${cell.rovers} ${cell.rovers === 1 ? 'rover' : 'rovers'}</span>
        </div>
        <h4>${esc(strat)} · ${esc(kit)}</h4>
        <p class="pe-sub">${esc(siteM)} · ${esc(terr)} · 40 matched site seeds</p>
        <div class="pe-kpis">
          <div><span>Intruders found</span><strong>${pct(det, 1)}</strong><small>95% CI ${pct(ci[0], 0)}–${pct(ci[1], 0)}</small></div>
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
      const all = payload.cells || [];
      const shown = all.filter(c => (platFilter === 'all' || c.platform === platFilter) && (stratFilter === 'all' || c.strategy === stratFilter));
      const feasible = shown.filter(c => !c.feasibility?.infeasible);
      const infeasible = shown.filter(c => c.feasibility?.infeasible);
      const mean = xs => xs.length ? xs.reduce((s, c) => s + (c.metrics?.detect_rate || 0), 0) / xs.length : null;

      const W = 680, H = 336, L = 56, R = 22, T = 28, B = 48;
      const minLog = Math.log10(150), maxLog = Math.log10(12000), maxY = 0.7;
      const xOf = lap => {
        const v = Math.max(150, Math.min(12000, lap || 150));
        return L + (Math.log10(v) - minLog) / (maxLog - minLog) * (W - L - R);
      };
      const yOf = rate => T + (1 - Math.min(maxY, Math.max(0, rate || 0)) / maxY) * (H - T - B);
      const wallX = xOf(900);

      const xTicks = [200, 450, 900, 2000, 5000, 10000];
      const yTicks = [0, 0.2, 0.4, 0.6];
      const patId = `pe-hatch-${hostId}`;

      let svg = `<defs><pattern id="${patId}" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <line x1="0" y1="0" x2="0" y2="8" stroke="var(--muted)" stroke-opacity=".16" stroke-width="2"/>
        </pattern></defs>`;
      // Left feasible tint + right hatched infeasible physics wall
      svg += `<rect x="${L}" y="${T}" width="${(wallX - L).toFixed(1)}" height="${H - T - B}" fill="var(--plot)" fill-opacity=".06"/>`;
      svg += `<rect x="${wallX.toFixed(1)}" y="${T}" width="${(W - R - wallX).toFixed(1)}" height="${H - T - B}" fill="url(#${patId})"/>`;
      // Grid lines
      for (const yv of yTicks) {
        const yy = yOf(yv);
        svg += `<path d="M${L} ${yy.toFixed(1)}H${W - R}" stroke="var(--line)"/>
          <text x="${L - 8}" y="${(yy + 4).toFixed(1)}" text-anchor="end">${Math.round(yv * 100)}%</text>`;
      }
      for (const xv of xTicks) {
        const xx = xOf(xv);
        const isWall = xv === 900;
        svg += `<path d="M${xx.toFixed(1)} ${T}V${H - B}" stroke="${isWall ? 'var(--accent)' : 'var(--line)'}" stroke-width="${isWall ? 2 : 1}" ${isWall ? 'stroke-dasharray="5 4"' : ''}/>
          <text x="${xx.toFixed(1)}" y="${H - B + 18}" text-anchor="middle" ${isWall ? 'fill="var(--accent)" font-weight="600"' : ''}>${xv >= 1000 ? (xv / 1000) + 'k s' : xv + ' s'}</text>`;
      }
      // Zone headers
      svg += `<text x="${L + 8}" y="${T + 15}" fill="var(--plot)" font-weight="600">FEASIBLE · HOLDS 900 s FENCE</text>`;
      svg += `<text x="${W - R - 8}" y="${T + 15}" text-anchor="end" fill="var(--accent)" font-weight="600">PHYSICS WALL · TOO SLOW TO HOLD FENCE</text>`;
      svg += `<text x="${L}" y="14">Intruders detected (%)</text>`;
      svg += `<text x="${W - R}" y="${H - 6}" text-anchor="end">Median perimeter lap time (seconds, log scale) →</text>`;

      // Deterministic slight jitter for identical lap_s points so overlapping strategies stay individually clickable
      const activeCell = (pinnedIdx != null && shown[pinnedIdx]) ? shown[pinnedIdx] : selectBestDefault(shown);
      shown.forEach((c, idx) => {
        const jx = ((idx % 5) - 2) * 2.1;
        const cx = Math.max(L + 5, Math.min(W - R - 5, xOf(c.feasibility?.lap_s_median) + jx));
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
        `<button type="button" data-pe-group="${group}" data-pe-val="${val}" aria-pressed="${String(active)}">${esc(txt)}</button>`;

      host.innerHTML = `<div class="pe-head">
          <div>
            <span class="eyebrow"><i></i> SIM / Hardware-vs-software frontier · 5,760 matched episodes</span>
            <h2>Why software cannot fix a slow robot</h2>
            <p class="pe-lede">Each shape is one of 144 robot, site, terrain and strategy setups. Once median lap time crosses the <strong>900 s physics wall</strong> (orange dashed line), 75% of setups fail to hold the fence regardless of algorithm.</p>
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
            ${mkBtn('plat', 'all', 'All (3)', platFilter === 'all')}
            ${mkBtn('plat', 'now', 'FSP Ref', platFilter === 'now')}
            ${mkBtn('plat', 'go2', 'Go2 Pro', platFilter === 'go2')}
            ${mkBtn('plat', 'beast_ros2', 'UGV Beast', platFilter === 'beast_ros2')}
          </div>
          <div class="pe-filter" role="group" aria-label="Filter by patrol strategy">
            <span>Strategy</span>
            ${mkBtn('strat', 'all', 'All', stratFilter === 'all')}
            ${mkBtn('strat', 'reactive', '● Loop + alerts', stratFilter === 'reactive')}
            ${mkBtn('strat', 'sectors', '◆ Sectors', stratFilter === 'sectors')}
            ${mkBtn('strat', 'rule', '▲ Rule', stratFilter === 'rule')}
          </div>
        </div>
        <div class="pe-stage">
          <div class="pe-svg-wrap"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Detection rate versus median lap time across 144 simulated patrol configurations">${svg}</svg></div>
          <aside class="pe-inspector" aria-live="polite">${diagnose(activeCell)}</aside>
        </div>`;

      const insEl = host.querySelector('.pe-inspector');
      host.querySelectorAll('.pe-pt').forEach(node => {
        const idx = Number(node.dataset.idx);
        const show = () => { if (insEl && shown[idx]) insEl.innerHTML = diagnose(shown[idx]); };
        node.addEventListener('mouseenter', show);
        node.addEventListener('focus', show);
        node.addEventListener('click', () => { pinnedIdx = idx; render(); });
        node.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pinnedIdx = idx; render(); } });
      });
    }

    host.addEventListener('click', e => {
      const btn = e.target.closest('[data-pe-group]');
      if (!btn) return;
      if (btn.dataset.peGroup === 'plat') platFilter = btn.dataset.peVal;
      else stratFilter = btn.dataset.peVal;
      pinnedIdx = null;
      render();
    });

    fetch('/assets/patrol-crossed-v2.json').then(r => r.ok ? r.json() : null).then(d => {
      if (!d) return;
      payload = d;
      render();
    }).catch(() => {
      host.innerHTML = '<p class="note">Physics envelope unavailable (patrol-crossed-v2.json could not be loaded).</p>';
    });
  }

  mountPhysicsEnvelope('physics-envelope');
  mountPhysicsEnvelope('an-physics-envelope');

  /* ==================== 3. PIPELINE STAGE SURVIVAL FUNNEL ==================== */
  function renderPipelineFunnel(runs) {
    const host = document.getElementById('pipeline-funnel');
    if (!host) return;
    const pipes = (runs || []).filter(r => r.kind === 'pipeline' || r.summary?.kind === 'pipeline');
    if (!pipes.length) { host.innerHTML = '<p class="note">No pipeline runs recorded yet.</p>'; return; }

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
        ? `Primary bottleneck: ${worst.label} (${worst.failed} explicit failures across ${total} pipelines; most runs clear vision training, ONNX parity, audio and navigation cleanly before stalling or failing in Patrol RL).`
        : 'All recorded pipeline stages completed without explicit failures.'}</p>`;
  }

  document.addEventListener('fsp:registry', e => renderPipelineFunnel(e.detail));
})();
