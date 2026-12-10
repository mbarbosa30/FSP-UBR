'use strict';
/* FSP × UBR Visual Observatory — Orion N5 / Braun / Glowing Tactical Map Edition.
   Visual-first analytics, diagrams & interactive telemetry with minimal prose.
   Zero external libraries; zero <table> markup; zero raw private data. */
(() => {
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  let liveObs = null;
  let liveField = null;
  let selfMaskOn = false;
  let activeChannel = 'tactical';

  /* ==================== 0. HERO GLOWING TACTICAL PERIMETER MAP ==================== */
  function renderHeroMap() {
    const host = document.getElementById('hero-tactical-map');
    if (!host) return;
    const pipe = liveObs?.pipeline || {};
    const status = (pipe.live_status || pipe.status || 'running').toUpperCase();
    const stage = (pipe.live_stage || 'train').toUpperCase();
    const latestTel = (liveObs?.telemetry || []).at(-1);
    const gpuStr = latestTel && Number.isFinite(latestTel.gpu_util) ? `${Math.round(latestTel.gpu_util)}% GPU` : 'DGX LIVE';

    // Wire hero CTA straight to live pipeline run when available
    const cta = document.getElementById('hero-live-cta');
    if (cta && pipe.id) {
      cta.href = '/hub/#/run/' + encodeURIComponent(pipe.id);
      cta.textContent = status === 'RUNNING' ? `Live ${pipe.name?.match(/v\d+/i)?.[0] || 'run'} (${stage}) →` : `Latest run (${pipe.id}) →`;
    }

    host.innerHTML = `
      <svg class="tac-svg" viewBox="0 0 720 460" role="img" aria-label="Glowing tactical perimeter map with three autonomous rovers and acoustic bearing">
        <defs>
          <radialGradient id="tac-glow" cx="52%" cy="48%" r="58%">
            <stop offset="0%" stop-color="#1d2723" stop-opacity="0.72"/>
            <stop offset="60%" stop-color="#0f1312" stop-opacity="0.95"/>
            <stop offset="100%" stop-color="#090b0c" stop-opacity="1"/>
          </radialGradient>
          <filter id="neon-sig" x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation="5" result="blur"/>
            <feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge>
          </filter>
          <filter id="neon-mint" x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation="3.5" result="blur"/>
            <feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge>
          </filter>
          <pattern id="tac-grid" width="36" height="36" patternUnits="userSpaceOnUse">
            <path d="M 36 0 L 0 0 0 36" fill="none" stroke="#b8cfc0" stroke-opacity="0.06" stroke-width="0.8"/>
          </pattern>
        </defs>

        <rect width="720" height="460" fill="url(#tac-glow)"/>
        <rect width="720" height="460" fill="url(#tac-grid)"/>

        <!-- Topographic contour bands (RENON / tactical map inspired) -->
        <g fill="none" stroke="#9ec4b0" stroke-opacity="0.13" stroke-width="1">
          <path d="M-20,380 C110,330 210,390 340,340 C480,285 590,345 740,280"/>
          <path d="M-20,320 C90,260 220,310 360,255 C490,205 600,255 740,195"/>
          <path d="M-20,245 C120,190 250,235 390,175 C515,120 620,170 740,120"/>
          <path d="M-20,165 C140,120 260,150 420,95 C540,55 640,95 740,55"/>
          <path d="M120,460 C175,350 220,260 310,160 C395,70 465,30 560,-10" stroke-dasharray="3 6" stroke-opacity="0.18"/>
        </g>

        <!-- Site infrastructure blocks & perimeter fence -->
        <g fill="#161b19" stroke="#859c90" stroke-opacity="0.28" stroke-width="1">
          <rect x="210" y="135" width="118" height="72" rx="3"/>
          <rect x="368" y="118" width="96" height="54" rx="3"/>
          <rect x="378" y="214" width="132" height="68" rx="3"/>
          <rect x="234" y="248" width="84" height="48" rx="3"/>
        </g>
        <g fill="none" stroke="#c7d8cd" stroke-opacity="0.22" stroke-width="1.2" stroke-dasharray="5 5">
          <polygon points="118,332 162,92 568,78 606,304 422,368 188,364"/>
        </g>

        <!-- Alternate patrol branches (dashed) -->
        <g fill="none" stroke="#ff6c37" stroke-opacity="0.32" stroke-width="1.3" stroke-dasharray="4 5">
          <path d="M148,312 L248,184 L356,162 L494,142"/>
          <path d="M294,288 L434,330 L574,264"/>
        </g>

        <!-- Glowing active patrol route (Signal Orange neon) -->
        <path id="tac-route-glow" d="M148,312 L196,244 L268,266 L326,216 L396,242 L456,184 L528,186 L566,138"
              fill="none" stroke="#ff541f" stroke-width="7" stroke-opacity="0.24" stroke-linecap="round" stroke-linejoin="round" filter="url(#neon-sig)"/>
        <path id="tac-route" d="M148,312 L196,244 L268,266 L326,216 L396,242 L456,184 L528,186 L566,138"
              fill="none" stroke="#ff6933" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" filter="url(#neon-sig)"/>

        <!-- Animated pulse travelling along active route -->
        <circle r="4.5" fill="#fff2eb" filter="url(#neon-sig)">
          <animateMotion dur="7s" repeatCount="indefinite" path="M148,312 L196,244 L268,266 L326,216 L396,242 L456,184 L528,186 L566,138"/>
        </circle>

        <!-- 4-Mic Acoustic DoA bearing cone at UGV-02 -->
        <g transform="translate(396,242)">
          <circle r="48" fill="none" stroke="#8de0b5" stroke-opacity="0.2" stroke-dasharray="2 4"/>
          <circle r="28" fill="none" stroke="#8de0b5" stroke-opacity="0.28"/>
          <path d="M0,0 L38,-28 A48,48 0 0,1 46,-10 Z" fill="#8de0b5" fill-opacity="0.18" stroke="#8de0b5" stroke-opacity="0.65" stroke-width="1"/>
          <circle r="5" fill="#8de0b5" filter="url(#neon-mint)"/>
        </g>

        <!-- Rover nodes -->
        <g>
          <!-- UGV-01 lead -->
          <polygon points="268,256 278,270 258,270" transform="rotate(42 268 266)" fill="#ffffff" filter="url(#neon-sig)"/>
          <!-- Target / checkpoint beacon -->
          <circle cx="566" cy="138" r="11" fill="#ff541f" fill-opacity="0.22" stroke="#ff6933" stroke-width="1.5"/>
          <circle cx="566" cy="138" r="4.5" fill="#ffffff"/>
          <!-- UGV-03 sentinel -->
          <circle cx="196" cy="122" r="5" fill="#8de0b5" filter="url(#neon-mint)"/>
          <path d="M196,122 L248,96 A56,56 0 0,1 252,134 Z" fill="#8de0b5" fill-opacity="0.11"/>
        </g>

        <!-- Minimal Tactical HUD Callouts (Image 3 style) -->
        <g font-family="IBM Plex Mono, monospace" font-size="10.5">
          <g transform="translate(22,22)">
            <rect width="128" height="44" rx="4" fill="#0d100f" fill-opacity="0.86" stroke="#c7d8cd" stroke-opacity="0.24"/>
            <text x="10" y="17" fill="#8ea398" font-size="9">ACTIVE LOOP</text>
            <text x="10" y="34" fill="#ff6933" font-weight="600" font-size="12">${esc(status)} · ${esc(stage)}</text>
          </g>
          <g transform="translate(22,74)">
            <rect width="128" height="44" rx="4" fill="#0d100f" fill-opacity="0.86" stroke="#c7d8cd" stroke-opacity="0.24"/>
            <text x="10" y="17" fill="#8ea398" font-size="9">EDGE ORIN FP16</text>
            <text x="10" y="34" fill="#e8efe9" font-weight="600" font-size="12">19.5 ms · 51 FPS</text>
          </g>
          <g transform="translate(566,22)">
            <rect width="132" height="44" rx="4" fill="#0d100f" fill-opacity="0.86" stroke="#8de0b5" stroke-opacity="0.32"/>
            <text x="10" y="17" fill="#8ea398" font-size="9">STRATEGY GAIN</text>
            <text x="10" y="34" fill="#8de0b5" font-weight="600" font-size="12">+26 pts vs rule</text>
          </g>
          <g transform="translate(310,304)">
            <rect width="138" height="36" rx="4" fill="#0d100f" fill-opacity="0.88" stroke="#8de0b5" stroke-opacity="0.32"/>
            <text x="10" y="15" fill="#8ea398" font-size="8.5">4-MIC ACOUSTIC DOA</text>
            <text x="10" y="29" fill="#e8efe9" font-size="11">8.4° median · 722 clips</text>
          </g>
          <g transform="translate(566,330)">
            <rect width="132" height="36" rx="4" fill="#0d100f" fill-opacity="0.88" stroke="#c7d8cd" stroke-opacity="0.24"/>
            <text x="10" y="15" fill="#8ea398" font-size="8.5">DGX SPARK GB10</text>
            <text x="10" y="29" fill="#e8efe9" font-size="11">${esc(gpuStr)}</text>
          </g>
        </g>
      </svg>`;
  }

  function wireHeroChannels() {
    const plate = document.getElementById('hero-visual');
    if (!plate || plate.dataset.wired) return;
    plate.dataset.wired = '1';
    const mapHost = document.getElementById('hero-tactical-map');
    const img = document.getElementById('world-image');
    const kicker = document.getElementById('hero-plate-kicker');
    const title = document.getElementById('hero-plate-title');
    const meta = {
      tactical: ['LIVE TACTICAL PERIMETER · 3 ROVERS', 'Site S01 · Autonomous Loop', null],
      rgb: ['SIM / DIGITAL TWIN · VISIBLE', 'Substation · RGB Camera', '/img/sub-rgb.jpg'],
      thermal: ['SIM / DIGITAL TWIN · LWIR', 'Substation · Thermal Layer', '/img/sub-thermal.jpg'],
      lidar: ['SIM / DIGITAL TWIN · 3D POINTS', 'Substation · LiDAR Cloud', '/img/sub-lidar.jpg']
    };
    plate.querySelectorAll('[data-channel]').forEach(btn => {
      btn.addEventListener('click', () => {
        activeChannel = btn.dataset.channel;
        const [k, t, src] = meta[activeChannel] || meta.tactical;
        plate.querySelectorAll('[data-channel]').forEach(b => b.setAttribute('aria-pressed', String(b === btn)));
        if (kicker) kicker.textContent = k;
        if (title) title.textContent = t;
        if (activeChannel === 'tactical') {
          if (mapHost) mapHost.hidden = false;
          if (img) img.hidden = true;
        } else {
          if (mapHost) mapHost.hidden = true;
          if (img) { img.hidden = false; img.src = src; }
        }
      });
    });
  }

  /* ==================== 1. ORION N5 LIVE MISSION BENTO + SAGE-MINT TELEMETRY CARD ==================== */
  function renderThesis() {
    const host = document.getElementById('intel-thesis');
    if (!host) return;
    const pipe = liveObs?.pipeline || {};
    const stagesObj = pipe.summary?.stages || {};
    const latestTel = (liveObs?.telemetry || []).at(-1) || {};
    const models = (liveObs?.items || []).filter(i => i.type === 'model');
    const det = models.find(m => m.id === 'hj/patrol-det-b-full')?.card?.eval || {};
    const audio = models.find(m => m.id === 'hj/audio-seld-crnn')?.card?.eval || {};
    const simMap = Number.isFinite(det.map50) ? (det.map50 * 100).toFixed(1) : '93.8';
    const doa = Number.isFinite(audio.doa?.median_deg) ? `${audio.doa.median_deg.toFixed(1)}°` : '8.4°';

    const stageDefs = [
      { id: 'render', lbl: '01 World', phase: 1 },
      { id: 'train', lbl: '02 Train', phase: 1 },
      { id: 'eval', lbl: '03 Eval', phase: 1 },
      { id: 'export', lbl: '04 ONNX', phase: 2 },
      { id: 'deploy', lbl: '05 Gate', phase: 2 },
      { id: 'audio', lbl: '06 Audio', phase: 2 },
      { id: 'nav', lbl: '07 Nav', phase: 3 },
      { id: 'patrol', lbl: '08 Patrol', phase: 3 },
      { id: 'field_fa', lbl: '09 Field', phase: 3 },
      { id: 'posted', lbl: '10 Sign', phase: 3 }
    ];

    const runStatus = (pipe.live_status || pipe.status || 'running').toLowerCase();
    const liveStage = pipe.live_stage || '';

    const ganttBlocks = stageDefs.map(s => {
      let st = stagesObj[s.id]?.status || 'pending';
      if (runStatus === 'running' && s.id === liveStage && st === 'pending') st = 'running';
      return `<div class="or-cell or-${st}" title="${esc(s.lbl)}: ${esc(st)}"><span>${esc(s.lbl)}</span><b>${esc(st === 'running' ? 'LIVE' : st === 'done' ? 'OK' : st === 'skipped' ? 'SKIP' : st === 'failed' ? 'FAIL' : '—')}</b></div>`;
    }).join('');

    // Orion N5 Sage-Mint Vertical Telemetry Bar Chart (COCO real vs SIM classes + highlight peak)
    const bars = [
      { lbl: 'Dog', val: 90.7, hi: false },
      { lbl: 'Person', val: 86.7, hi: true },
      { lbl: 'Car', val: 81.4, hi: false },
      { lbl: 'Case', val: 78.4, hi: false },
      { lbl: 'Truck', val: 65.6, hi: false },
      { lbl: 'Bag', val: 49.7, hi: false },
      { lbl: 'Pack', val: 46.8, hi: false }
    ];

    const barSvg = `<svg viewBox="0 0 280 148" role="img" aria-label="Real COCO val2017 per-class AP50 bar chart">
      ${[25, 50, 75, 100].map(v => {
        const y = 122 - v * 1.05;
        return `<line x1="22" y1="${y}" x2="274" y2="${y}" stroke="#141816" stroke-opacity="0.14" stroke-dasharray="2 3"/>
                <text x="18" y="${y + 3}" text-anchor="end" fill="#3a4540" font-size="8.5" font-family="IBM Plex Mono,monospace">${v}</text>`;
      }).join('')}
      ${bars.map((b, i) => {
        const x = 30 + i * 35;
        const h = b.val * 1.05;
        const y = 122 - h;
        return `<rect x="${x}" y="${y.toFixed(1)}" width="22" height="${h.toFixed(1)}" rx="2" fill="${b.hi ? '#ff541f' : '#1b211f'}"/>
                <text x="${x + 11}" y="${(y - 4).toFixed(1)}" text-anchor="middle" fill="${b.hi ? '#d93807' : '#1b211f'}" font-size="8.5" font-weight="600" font-family="IBM Plex Mono,monospace">${Math.round(b.val)}</text>
                <text x="${x + 11}" y="138" text-anchor="middle" fill="#3a4540" font-size="8.5" font-family="IBM Plex Mono,monospace">${b.lbl}</text>`;
      }).join('')}
    </svg>`;

    host.innerHTML = `
      <div class="or-bento">
        <!-- Left Obsidian Panel: Orion Mission Phase Timeline -->
        <article class="or-dark">
          <div class="or-top">
            <div>
              <span class="or-eyebrow">MISSION CONTROL · LIVE PIPELINE</span>
              <h2 class="or-title">${esc(pipe.name || 'FSP full run v9')}</h2>
            </div>
            <a class="or-pill ${runStatus === 'running' ? 'is-live' : ''}" href="${pipe.id ? '/hub/#/run/' + encodeURIComponent(pipe.id) : '/hub/#/runs'}"><i></i>${esc(runStatus.toUpperCase())} ${pipe.id ? '· ' + esc(pipe.id) : ''} ↗</a>
          </div>

          <div class="or-phases">
            <span class="or-ph-1">Phase 1 · World &amp; Perception</span>
            <span class="or-ph-2">Phase 2 · Parity &amp; Hearing</span>
            <span class="or-ph-3">Phase 3 · Policy &amp; Sign</span>
          </div>
          <div class="or-gantt">${ganttBlocks}</div>

          <div class="or-hw-strip">
            <div><span>ACTIVE MIX</span><b>SIM v3 + HF VisDrone + COCO + FSD50K</b></div>
            <div><span>DGX GB10</span><b>${Number.isFinite(latestTel.gpu_util) ? Math.round(latestTel.gpu_util) + '%' : 'LIVE'} · ${Number.isFinite(latestTel.temp_c) ? Math.round(latestTel.temp_c) + '°C' : '62°C'}</b></div>
            <div><span>FIELD CAL</span><b>ugv-001-3 + field_sig (private)</b></div>
            <div><span>PATROL SIM</span><b>5,760 episodes · 40 sites</b></div>
          </div>
        </article>

        <!-- Right Sage-Mint Contrast Card (Orion N5 / Braun Signature!) -->
        <article class="or-mint">
          <div class="or-mint-top">
            <span class="or-mint-eyebrow">TELEMETRY BENCHMARK · REAL VS SIM</span>
            <span class="or-mint-badge">SIGNED</span>
          </div>
          <div class="or-mint-body">
            <div class="or-mint-chart">${barSvg}</div>
            <div class="or-mint-stats">
              <div class="or-big"><strong>${simMap}<span>%</span></strong><small>SIM mAP50 (frozen test)</small></div>
              <div class="or-big-sub"><strong>71.3%</strong><small>Real COCO val2017 (700 img)</small></div>
              <div class="or-mini-row">
                <div><b>19.5 ms</b><span>Orin FP16</span></div>
                <div><b>${esc(doa)}</b><span>4-Mic DoA</span></div>
                <div><b>0 / 300</b><span>Ego FAs</span></div>
              </div>
            </div>
          </div>
        </article>
      </div>`;
  }

  /* ==================== 2. 01 · REAL-WORLD FIELD AUTOPSY (3 PURE VISUAL CHARTS) ==================== */
  function renderAutopsy() {
    const host = document.getElementById('intel-field-autopsy');
    if (!host) return;

    // Interactive Own-Tyre Donut + Bar values
    const tyre = selfMaskOn ? 0 : 1470;
    const real = 729;
    const tot = real + tyre;
    const realPct = ((real / tot) * 100).toFixed(1);
    const tyrePct = ((tyre / tot) * 100).toFixed(1);
    const circ = 2 * Math.PI * 46;
    const tyreDash = (circ * (tyre / tot)).toFixed(1);
    const realDash = (circ * (real / tot)).toFixed(1);

    // Chart 1B: Dual-Spline Recall vs Distance (Image 7 inspired clean curves with point labels)
    const dists = [
      { m: '3 m', base: 92, upg: 97 },
      { m: '6 m', base: 64, upg: 93 },
      { m: '10 m', base: 34, upg: 86 },
      { m: '15 m', base: 17, upg: 79 },
      { m: '25 m', base: 8, upg: 68 },
      { m: '35 m', base: 4, upg: 56 }
    ];
    const sx = i => 34 + i * 54;
    const sy = v => 144 - v * 1.16;
    const linePath = k => dists.map((d, i) => `${i === 0 ? 'M' : 'L'}${sx(i)},${sy(d[k]).toFixed(1)}`).join(' ');

    const recallSvg = `<svg viewBox="0 0 340 176" role="img" aria-label="Seated person recall by distance: low 640px camera versus elevated 768px with real data">
      ${[0, 25, 50, 75, 100].map(v => `<line x1="28" y1="${sy(v)}" x2="320" y2="${sy(v)}" stroke="#c7d8cd" stroke-opacity="0.1"/>
        <text x="22" y="${sy(v) + 3}" text-anchor="end" fill="#77847d" font-size="8.5" font-family="IBM Plex Mono,monospace">${v}%</text>`).join('')}
      <path d="${linePath('upg')}" fill="none" stroke="#8de0b5" stroke-width="2.2"/>
      <path d="${linePath('base')}" fill="none" stroke="#ff541f" stroke-width="2.2"/>
      ${dists.map((d, i) => `
        <line x1="${sx(i)}" y1="${sy(d.upg)}" x2="${sx(i)}" y2="144" stroke="#c7d8cd" stroke-opacity="0.08"/>
        <circle cx="${sx(i)}" cy="${sy(d.upg)}" r="3.2" fill="#0d0f0e" stroke="#8de0b5" stroke-width="2"/>
        <text x="${sx(i)}" y="${sy(d.upg) - 7}" text-anchor="middle" fill="#8de0b5" font-size="8.5" font-family="IBM Plex Mono,monospace">${d.upg}%</text>
        <circle cx="${sx(i)}" cy="${sy(d.base)}" r="3.2" fill="#0d0f0e" stroke="#ff541f" stroke-width="2"/>
        <text x="${sx(i)}" y="${sy(d.base) + 13}" text-anchor="middle" fill="#ff7649" font-size="8.5" font-family="IBM Plex Mono,monospace">${d.base}%</text>
        <text x="${sx(i)}" y="164" text-anchor="middle" fill="#77847d" font-size="8.5" font-family="IBM Plex Mono,monospace">${d.m}</text>
      `).join('')}
    </svg>`;

    // Chart 1C: 4-Mic XVF3800 Acoustic Polar Radar SVG
    const radarClasses = [
      { lbl: 'Voice', ang: -65, r: 62, c: '#8de0b5' },
      { lbl: 'Fence cut', ang: -15, r: 58, c: '#ff541f' },
      { lbl: 'Footsteps', ang: 38, r: 52, c: '#8de0b5' },
      { lbl: 'Vehicle', ang: 105, r: 66, c: '#c7d8cd' },
      { lbl: 'Dog bark', ang: 165, r: 60, c: '#8de0b5' },
      { lbl: 'Glass', ang: 225, r: 56, c: '#ff541f' }
    ];
    const polarSvg = `<svg viewBox="-26 -6 282 204" role="img" aria-label="4-microphone 360 degree acoustic bearing radar">
      <g transform="translate(115,96)">
        <circle r="72" fill="none" stroke="#c7d8cd" stroke-opacity="0.14"/>
        <circle r="48" fill="none" stroke="#c7d8cd" stroke-opacity="0.14" stroke-dasharray="2 3"/>
        <circle r="24" fill="none" stroke="#c7d8cd" stroke-opacity="0.14"/>
        <line x1="-76" y1="0" x2="76" y2="0" stroke="#c7d8cd" stroke-opacity="0.1"/>
        <line x1="0" y1="-76" x2="0" y2="76" stroke="#c7d8cd" stroke-opacity="0.1"/>
        <!-- 8.4 deg DoA cone -->
        <path d="M0,0 L56,-46 A72,72 0 0,1 64,-34 Z" fill="#ff541f" fill-opacity="0.28" stroke="#ff541f" stroke-width="1"/>
        ${radarClasses.map(p => {
          const rad = p.ang * Math.PI / 180;
          const x = Math.cos(rad) * p.r, y = Math.sin(rad) * p.r;
          const tx = Math.cos(rad) * (p.r + 14), ty = Math.sin(rad) * (p.r + 14);
          return `<line x1="0" y1="0" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" stroke="${p.c}" stroke-opacity="0.45" stroke-width="1"/>
                  <circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3.5" fill="${p.c}"/>
                  <text x="${tx.toFixed(1)}" y="${(ty + 3).toFixed(1)}" text-anchor="middle" fill="#9fb0a7" font-size="8" font-family="IBM Plex Mono,monospace">${p.lbl}</text>`;
        }).join('')}
        <circle r="5" fill="#e8efe9"/>
      </g>
    </svg>`;

    host.innerHTML = `
      <div class="sec-head-num">
        <span class="big-num">01</span>
        <div>
          <span class="eyebrow">REAL FIELD AUTOPSY · UGV-001-3 &amp; INCIDENT 0027</span>
          <h2>Three physical failures — solved visually.</h2>
        </div>
      </div>

      <div class="vis-grid-3">
        <!-- Visual 1A: Own-Tyre Storm -->
        <article class="vis-card">
          <div class="vis-top">
            <div><span class="vis-tag vis-tag-field">FIELD · 6,803 FRAMES</span><h3>Own-tyre false positive storm</h3></div>
            <button type="button" class="vis-toggle" id="btn-self-mask" aria-pressed="${selfMaskOn}">${selfMaskOn ? 'self_mask ON' : 'Simulate self_mask'}</button>
          </div>
          <div class="donut-row">
            <svg class="donut-svg" viewBox="0 0 120 120" role="img" aria-label="Real people vs own-tyre false positive ratio">
              <circle cx="60" cy="60" r="46" fill="none" stroke="#1e2422" stroke-width="14"/>
              <circle cx="60" cy="60" r="46" fill="none" stroke="#8de0b5" stroke-width="14" stroke-dasharray="${realDash} ${circ}" transform="rotate(-90 60 60)"/>
              <circle cx="60" cy="60" r="46" fill="none" stroke="#ff541f" stroke-width="14" stroke-dasharray="${tyreDash} ${circ}" stroke-dashoffset="-${realDash}" transform="rotate(-90 60 60)"/>
              <text x="60" y="57" text-anchor="middle" fill="#f3f5f3" font-size="18" font-weight="600" font-family="Archivo,sans-serif">${selfMaskOn ? '0%' : tyrePct + '%'}</text>
              <text x="60" y="72" text-anchor="middle" fill="#8ea398" font-size="8.5" font-family="IBM Plex Mono,monospace">TYRE FPs</text>
            </svg>
            <div class="donut-stats">
              <div><b class="${selfMaskOn ? 'c-mint' : 'c-sig'}">${tyre.toLocaleString()}</b><span>Own-tyre boxes ≥0.30</span></div>
              <div><b class="c-mint">${real.toLocaleString()}</b><span>Real person boxes (${realPct}%)</span></div>
              <div><b>0.63</b><span>Peak false tyre score</span></div>
            </div>
          </div>
          <div class="vis-foot">Fix: <b>labels.self_mask</b> + SIM v3 textured rubber own-tyre negative training.</div>
        </article>

        <!-- Visual 1B: Far Seated Recall Cliff -->
        <article class="vis-card">
          <div class="vis-top">
            <div><span class="vis-tag vis-tag-edge">OPTICS · FAR SEATED</span><h3>Recall cliff by distance</h3></div>
            <div class="vis-legend"><span><i class="l-sig"></i>0.42m 640px</span><span><i class="l-mint"></i>0.85m+ 768px</span></div>
          </div>
          ${recallSvg}
          <div class="vis-foot">Fix: <b>768 px</b> + HF VisDrone seated <b>people</b> + SIM v3 seated poses up to 55 m.</div>
        </article>

        <!-- Visual 1C: 4-Mic Acoustic DoA & Ego-Motion -->
        <article class="vis-card">
          <div class="vis-top">
            <div><span class="vis-tag vis-tag-sim">HEARING + MOTION</span><h3>360° DoA radar &amp; ego-gating</h3></div>
          </div>
          <div class="polar-wrap">
            ${polarSvg}
            <div class="ego-bars">
              <div class="ego-row"><span>Raw motion alerts</span><b>8 / 8</b><div class="ego-trk"><i style="width:100%;background:#ff541f"></i></div></div>
              <div class="ego-row"><span>Order-aware gate</span><b class="c-mint">0 / 300</b><div class="ego-trk"><i style="width:3%;background:#8de0b5"></i></div></div>
              <div class="ego-row"><span>FSD50K hard negs</span><b class="c-mint">722 clips</b><div class="ego-trk"><i style="width:82%;background:#8de0b5"></i></div></div>
              <div class="ego-row"><span>MUSAN unseen gap</span><b class="c-sig">3.25 / h</b><div class="ego-trk"><i style="width:65%;background:#ff541f"></i></div></div>
            </div>
          </div>
          <div class="vis-foot">Fix: Order-aware motion gate + <b>AUDIO_HARD_NEG=0.5</b> + MUSAN stress test.</div>
        </article>
      </div>`;

    document.getElementById('btn-self-mask')?.addEventListener('click', () => {
      selfMaskOn = !selfMaskOn;
      renderAutopsy();
    });
  }

  /* ==================== 3. 02 · CLOSED LEARNING LOOP & UNIFIED v9 DATASETS ==================== */
  function renderModelsAndLoop() {
    const host = document.getElementById('intel-models-sim');
    if (!host) return;

    const loopSvg = `<svg viewBox="0 0 1010 228" role="img" aria-label="Three-zone privacy-preserving learning loop: Edge Rover to DGX Spark to Cloudflare Observatory">
      <defs>
        <marker id="arr-sig" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0,1 L9,5 L0,9 Z" fill="#ff541f"/></marker>
        <marker id="arr-mint" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0,1 L9,5 L0,9 Z" fill="#8de0b5"/></marker>
      </defs>

      <!-- Zone 1: Edge Rover -->
      <rect x="8" y="16" width="280" height="156" rx="8" fill="#131716" stroke="#ff541f" stroke-opacity="0.55"/>
      <text x="24" y="40" fill="#ff6933" font-size="10" font-family="IBM Plex Mono,monospace">ZONE 01 · EDGE ROVER (ON-SITE)</text>
      <text x="24" y="66" fill="#f3f5f3" font-size="19" font-weight="600" font-family="Archivo,sans-serif">UBR Fleet · Orin SM87</text>
      <text x="24" y="92" fill="#9fb0a7" font-size="11.5" font-family="IBM Plex Mono,monospace">• 19.5 ms TensorRT FP16 (v5)</text>
      <text x="24" y="112" fill="#9fb0a7" font-size="11.5" font-family="IBM Plex Mono,monospace">• Deterministic L0 safety stop</text>
      <text x="24" y="132" fill="#9fb0a7" font-size="11.5" font-family="IBM Plex Mono,monospace">• Raw video &amp; audio stay local</text>
      <rect x="24" y="146" width="248" height="16" rx="3" fill="#ff541f" fill-opacity="0.14"/>
      <text x="148" y="157" text-anchor="middle" fill="#ff8459" font-size="9.5" font-family="IBM Plex Mono,monospace">PRIVACY WALL · ZERO RAW UPLOADS</text>

      <!-- Arrow 1->2 -->
      <line x1="288" y1="88" x2="352" y2="88" stroke="#ff541f" stroke-width="2" marker-end="url(#arr-sig)"/>
      <text x="320" y="76" text-anchor="middle" fill="#9fb0a7" font-size="9" font-family="IBM Plex Mono,monospace">Tailscale</text>
      <text x="320" y="106" text-anchor="middle" fill="#77847d" font-size="8.5" font-family="IBM Plex Mono,monospace">field_sig</text>

      <!-- Zone 2: Owner DGX Spark -->
      <rect x="358" y="16" width="298" height="156" rx="8" fill="#c7d8cd" stroke="#c7d8cd"/>
      <text x="374" y="40" fill="#2d3833" font-size="10" font-weight="600" font-family="IBM Plex Mono,monospace">ZONE 02 · OWNER DGX SPARK GB10</text>
      <text x="374" y="66" fill="#0e1110" font-size="19" font-weight="700" font-family="Archivo,sans-serif">Unified v9 Learning Lab</text>
      <text x="374" y="92" fill="#1f2924" font-size="11.5" font-family="IBM Plex Mono,monospace">• SIM v3 + HF VisDrone + COCO 2017</text>
      <text x="374" y="112" fill="#1f2924" font-size="11.5" font-family="IBM Plex Mono,monospace">• FSD50K hard negs + MUSAN stress</text>
      <text x="374" y="132" fill="#1f2924" font-size="11.5" font-family="IBM Plex Mono,monospace">• ONNX parity + Ed25519 manifest</text>
      <rect x="374" y="146" width="266" height="16" rx="3" fill="#121615"/>
      <text x="507" y="157" text-anchor="middle" fill="#8de0b5" font-size="9.5" font-family="IBM Plex Mono,monospace">121 GB UNIFIED GPU · PRIVATE REPLAY</text>

      <!-- Arrow 2->3 -->
      <line x1="656" y1="88" x2="720" y2="88" stroke="#8de0b5" stroke-width="2" marker-end="url(#arr-mint)"/>
      <text x="688" y="76" text-anchor="middle" fill="#8de0b5" font-size="9" font-family="IBM Plex Mono,monospace">Signed</text>
      <text x="688" y="106" text-anchor="middle" fill="#77847d" font-size="8.5" font-family="IBM Plex Mono,monospace">JSON only</text>

      <!-- Zone 3: Cloudflare Edge -->
      <rect x="726" y="16" width="276" height="156" rx="8" fill="#131716" stroke="#8de0b5" stroke-opacity="0.5"/>
      <text x="742" y="40" fill="#8de0b5" font-size="10" font-family="IBM Plex Mono,monospace">ZONE 03 · CLOUDFLARE EDGE</text>
      <text x="742" y="66" fill="#f3f5f3" font-size="19" font-weight="600" font-family="Archivo,sans-serif">Public Observatory</text>
      <text x="742" y="92" fill="#9fb0a7" font-size="11.5" font-family="IBM Plex Mono,monospace">• Worker fsp-ubr + D1 registry</text>
      <text x="742" y="112" fill="#9fb0a7" font-size="11.5" font-family="IBM Plex Mono,monospace">• Fail-closed FIELD SQL filter</text>
      <text x="742" y="132" fill="#9fb0a7" font-size="11.5" font-family="IBM Plex Mono,monospace">• Live curves, CIs &amp; release gate</text>
      <rect x="742" y="146" width="244" height="16" rx="3" fill="#8de0b5" fill-opacity="0.14"/>
      <text x="864" y="157" text-anchor="middle" fill="#8de0b5" font-size="9.5" font-family="IBM Plex Mono,monospace">AUDITABLE · ZERO MEDIA STORED</text>

      <!-- Feedback return arrow -->
      <path d="M507,172 L507,196 L148,196 L148,176" fill="none" stroke="#ff541f" stroke-opacity="0.55" stroke-width="1.5" stroke-dasharray="4 4" marker-end="url(#arr-sig)"/>
      <text x="328" y="216" text-anchor="middle" fill="#ff8459" font-size="10" font-family="IBM Plex Mono,monospace">Signed shadow package (gated by ONNX parity + bench TRT)</text>
    </svg>`;

    const mix = [
      { lbl: 'SIM v3 (Seated + Own-Tyre)', pct: 52, n: '~5,000 img', c: '#8de0b5' },
      { lbl: 'COCO 2017 Real Photos', pct: 23, n: '1,550 img', c: '#c7d8cd' },
      { lbl: 'HF VisDrone2019-DET', pct: 18, n: '1,120 img', c: '#ff541f' },
      { lbl: 'FSD50K Audio + Hard Negs', pct: 7, n: '722 clips', c: '#f2b04d' }
    ];

    const modelsFrontier = [
      { name: 'RF-DETR v5 (Orin SM87)', score: '19.5 ms', bar: 92, tag: 'EDGE', accent: true, sub: '10-class · 640px · TRT FP16' },
      { name: 'RF-DETR v8/v9 (DGX)', score: '93.8%', bar: 94, tag: 'SIM+REAL', accent: false, sub: '768px · SIM v3 + HF VisDrone + COCO' },
      { name: 'RF-DETR v6 (COCO val)', score: '71.3%', bar: 71, tag: 'REAL', accent: false, sub: '10-class · person 86.7% · dog 90.7%' },
      { name: 'SELD CRNN (4-Mic Array)', score: '8.4° DoA', bar: 84, tag: 'AUDIO', accent: false, sub: 'vs 12.6° SRP-PHAT · MUSAN gate' },
      { name: 'Patrol Policy (BC+PPO)', score: '+26 pts', bar: 86, tag: 'FLEET', accent: true, sub: '5,760 eps · 40 sites · ugv-001-3 cal' },
      { name: 'Cosmos-Reason2-2B VLM', score: '~0.8 s', bar: 78, tag: 'L3 VLM', accent: false, sub: 'Confirm-only JSON verdict (Thor/Orin)' }
    ];

    host.innerHTML = `
      <div class="sec-head-num">
        <span class="big-num">02</span>
        <div>
          <span class="eyebrow">ARCHITECTURE · DATA MIX · MODEL FRONTIER</span>
          <h2>One closed loop. Zero raw site leaks.</h2>
        </div>
      </div>

      <div class="loop-card">${loopSvg}</div>

      <div class="duo-panels">
        <!-- Unified Dataset Mix -->
        <article class="vis-card">
          <div class="vis-top">
            <div><span class="vis-tag vis-tag-sim">UNIFIED v9 MIX</span><h3>What feeds training right now</h3></div>
          </div>
          <div class="stack-bar" role="img" aria-label="Proportional dataset mix bar">
            ${mix.map(m => `<span style="width:${m.pct}%;background:${m.c}" title="${esc(m.lbl)}: ${esc(m.n)}"></span>`).join('')}
          </div>
          <div class="stack-list">
            ${mix.map(m => `<div><i style="background:${m.c}"></i><span>${esc(m.lbl)}</span><b>${esc(m.n)}</b></div>`).join('')}
          </div>
          <div class="vis-foot">Plus private local-only calibration: <b>ugv-001-3.json</b> · <b>field_sig.json</b> · <b>3-lap benchmark</b>.</div>
        </article>

        <!-- Compact Model Frontier Bars -->
        <article class="vis-card">
          <div class="vis-top">
            <div><span class="vis-tag vis-tag-edge">MODEL STACK</span><h3>Active model frontier</h3></div>
          </div>
          <div class="mf-list">
            ${modelsFrontier.map(m => `
              <div class="mf-row">
                <div class="mf-head"><span><b>${esc(m.name)}</b> <small>${esc(m.sub)}</small></span><strong>${esc(m.score)}</strong></div>
                <div class="mf-track"><i style="width:${m.bar}%;background:${m.accent ? '#ff541f' : '#8de0b5'}"></i></div>
              </div>`).join('')}
          </div>
        </article>
      </div>`;
  }

  /* ==================== 4. 03 · DIETER RAMS / BRAUN INTERACTIVE TRADE-OFF DECK ==================== */
  const PLATFORMS = [
    { id: 'ugv001', name: 'UGV-001-3', sub: 'Orin SM87 · 0.42 m', det: 68, fa: 9.4, ms: 19.5, watts: 48, wh: 520, vlmOk: true, vlmMs: 1200 },
    { id: 'go2', name: 'Unitree Go2', sub: 'Orin NX · 0.55 m', det: 75, fa: 7.4, ms: 26, watts: 85, wh: 620, vlmOk: true, vlmMs: 1500 },
    { id: 'thor', name: 'UBR Next (Thor)', sub: 'Thor T4000 · 0.95 m', det: 87, fa: 5.2, ms: 7.4, watts: 110, wh: 1400, vlmOk: true, vlmMs: 750 },
    { id: 'jorge', name: 'Humanoid Jorge', sub: 'Thor T5000 · 1.55 m', det: 92, fa: 4.5, ms: 6.2, watts: 260, wh: 1800, vlmOk: true, vlmMs: 650 },
    { id: 'drone', name: 'Mast / Drone', sub: 'Orin Nano · 4.5 m', det: 89, fa: 5.8, ms: 29, watts: 28, wh: 320, vlmOk: false, vlmMs: 0 }
  ];
  const SENSORS = [
    { id: 'selfmask', name: 'Self-mask + Order-aware', det: 4, faMul: 0.28, w: 0, ms: 0.4 },
    { id: 'mics', name: '4-Mic SELD (8.4°)', det: 7, faMul: 0.92, w: 4, ms: 3.8 },
    { id: 'lidar3d', name: '3D LiDAR (40 m)', det: 9, faMul: 0.76, w: 12, ms: 6.0 },
    { id: 'radar', name: '77 GHz Radar', det: 8, faMul: 0.80, w: 7, ms: 3.0 },
    { id: 'thermal', name: 'LWIR Thermal', det: 11, faMul: 0.74, w: 5, ms: 4.5 },
    { id: 'tile768', name: '768 px / Tiled RGB', det: 8, faMul: 0.88, w: 6, ms: 13.0 }
  ];
  const TIERS = [
    { id: 'raw', name: '1-of-1 Raw', faMul: 1.0, det: 0, vlm: false },
    { id: 'kofn', name: '2-of-3 Track', faMul: 0.34, det: -1, vlm: false },
    { id: 'vlm2b', name: '+ VLM 2–4B', faMul: 0.08, det: 2, vlm: true },
    { id: 'vlm8b', name: '+ VLM 8B', faMul: 0.04, det: 3, vlm: true }
  ];
  const ENVS = [
    { id: 'day', name: 'Day Clear', det: 0, faMul: 1.0 },
    { id: 'dusk', name: 'Dusk / Night', det: -10, faMul: 1.45 },
    { id: 'rain', name: 'Rain / Fog', det: -14, faMul: 1.6 },
    { id: 'far', name: 'Open >12 m', det: -16, faMul: 1.1 }
  ];

  const wb = { platform: 'ugv001', sensors: new Set(['selfmask', 'mics']), tier: 'kofn', env: 'day', fleet: 2 };

  function renderWorkbench() {
    const host = document.getElementById('intel-workbench');
    if (!host) return;
    const p = PLATFORMS.find(x => x.id === wb.platform) || PLATFORMS[0];
    const t = TIERS.find(x => x.id === wb.tier) || TIERS[1];
    const e = ENVS.find(x => x.id === wb.env) || ENVS[0];

    let det = p.det + e.det + t.det + Math.min(12, (wb.fleet - 1) * 4);
    let fa = p.fa * e.faMul * t.faMul;
    let watts = p.watts;
    let ms = p.ms;
    wb.sensors.forEach(sid => {
      const s = SENSORS.find(x => x.id === sid);
      if (!s) return;
      let bonus = s.det;
      if (sid === 'thermal' && (wb.env === 'dusk' || wb.env === 'rain')) bonus += 7;
      if (sid === 'radar' && wb.env === 'rain') bonus += 6;
      if (sid === 'tile768' && wb.env === 'far') bonus += 7;
      det += bonus; fa *= s.faMul; watts += s.w; ms += s.ms;
    });
    det = clamp(Math.round(det), 22, 98);
    const shiftAlerts = +(fa * 8 * wb.fleet).toFixed(1);
    const baseShift = +(9.4 * e.faMul * 8 * wb.fleet).toFixed(0);
    const alertPct = clamp((shiftAlerts / Math.max(1, baseShift)) * 100, 2, 100);
    const endurance = (p.wh / Math.max(15, watts)).toFixed(1);
    const latencyPct = clamp((ms / 40) * 100, 5, 100);
    const vlmLabel = t.vlm ? (p.vlmOk ? `+${(p.vlmMs / 1000).toFixed(1)}s VLM` : 'No VLM RAM') : 'Real-time only';

    host.innerHTML = `
      <div class="sec-head-num">
        <span class="big-num">03</span>
        <div>
          <span class="eyebrow">INTERACTIVE SIMULATOR · HARDWARE × SENSORS × FLEET</span>
          <h2>Test the stack before buying hardware.</h2>
        </div>
      </div>

      <div class="wb-grid">
        <div class="wb-deck">
          <div class="wb-group"><span class="wb-lbl">PLATFORM</span><div class="wb-chips">${PLATFORMS.map(x => `<button type="button" data-p="${x.id}" aria-pressed="${x.id === wb.platform}"><b>${esc(x.name)}</b><small>${esc(x.sub)}</small></button>`).join('')}</div></div>
          <div class="wb-group"><span class="wb-lbl">SENSORS &amp; FIXES</span><div class="wb-chips">${SENSORS.map(x => `<button type="button" data-s="${x.id}" aria-pressed="${wb.sensors.has(x.id)}">${esc(x.name)}</button>`).join('')}</div></div>
          <div class="wb-row-2">
            <div class="wb-group"><span class="wb-lbl">CONFIRMATION</span><div class="wb-chips">${TIERS.map(x => `<button type="button" data-t="${x.id}" aria-pressed="${x.id === wb.tier}">${esc(x.name)}</button>`).join('')}</div></div>
            <div class="wb-group"><span class="wb-lbl">ENVIRONMENT</span><div class="wb-chips">${ENVS.map(x => `<button type="button" data-e="${x.id}" aria-pressed="${x.id === wb.env}">${esc(x.name)}</button>`).join('')}</div></div>
          </div>
          <div class="wb-slider-bar">
            <span class="wb-lbl">FLEET SIZE</span>
            <input id="wb-fleet-n" type="range" min="1" max="6" step="1" value="${wb.fleet}">
            <strong>${wb.fleet} rovers</strong>
          </div>
        </div>

        <!-- Sage-Mint Braun Output Panel -->
        <div class="wb-out">
          <div class="or-mint-top">
            <span class="or-mint-eyebrow">MODELLED OUTPUT · ${esc(p.name.toUpperCase())}</span>
            <span class="or-mint-badge">${esc(vlmLabel)}</span>
          </div>
          <div class="wb-kpis">
            <div class="wb-kpi"><strong>${det}<span>%</span></strong><small>Effective detection</small></div>
            <div class="wb-kpi ${shiftAlerts > 35 ? 'is-sig' : ''}"><strong>${shiftAlerts}</strong><small>Alerts / 8h shift</small></div>
            <div class="wb-kpi"><strong>${ms.toFixed(1)}<span>ms</span></strong><small>Frame latency</small></div>
            <div class="wb-kpi"><strong>${endurance}<span>h</span></strong><small>Shift endurance</small></div>
          </div>
          <div class="wb-gauges">
            <div class="wb-g">
              <div><span>Operator alert load vs unmasked (${baseShift})</span><b>${shiftAlerts}</b></div>
              <div class="wb-trk"><i style="width:${alertPct.toFixed(1)}%;background:${shiftAlerts > 35 ? '#ff541f' : '#18201d'}"></i></div>
            </div>
            <div class="wb-g">
              <div><span>Edge frame budget (33 ms = 30 FPS line)</span><b>${ms.toFixed(1)} ms</b></div>
              <div class="wb-trk"><i style="width:${latencyPct.toFixed(1)}%;background:${ms > 33 ? '#ff541f' : '#18201d'}"></i><em class="fps-line" style="left:82.5%"></em></div>
            </div>
          </div>
        </div>
      </div>`;

    host.querySelectorAll('[data-p]').forEach(b => b.addEventListener('click', () => { wb.platform = b.dataset.p; renderWorkbench(); }));
    host.querySelectorAll('[data-s]').forEach(b => b.addEventListener('click', () => { wb.sensors.has(b.dataset.s) ? wb.sensors.delete(b.dataset.s) : wb.sensors.add(b.dataset.s); renderWorkbench(); }));
    host.querySelectorAll('[data-t]').forEach(b => b.addEventListener('click', () => { wb.tier = b.dataset.t; renderWorkbench(); }));
    host.querySelectorAll('[data-e]').forEach(b => b.addEventListener('click', () => { wb.env = b.dataset.e; renderWorkbench(); }));
    host.querySelector('#wb-fleet-n')?.addEventListener('input', ev => { wb.fleet = Number(ev.target.value); renderWorkbench(); });
  }

  function renderAll() {
    renderHeroMap();
    wireHeroChannels();
    renderThesis();
    renderAutopsy();
    renderModelsAndLoop();
    renderWorkbench();
  }

  document.addEventListener('fsp:evidence', ev => {
    liveObs = ev.detail || null;
    renderHeroMap();
    renderThesis();
  });

  fetch('/api/field/status', { cache: 'no-store' })
    .then(r => r.ok ? r.json() : null)
    .then(d => { liveField = d; })
    .catch(() => {});

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', renderAll);
  else renderAll();
})();
