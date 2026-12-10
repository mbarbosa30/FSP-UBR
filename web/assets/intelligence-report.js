'use strict';
/* FSP × UBR Immersive Visual Observatory.
   Design grammar:
   - Glowing Tactical Route + RENON Geospatial Inspection (interactive nodes + shift timeline scrub)
   - NOTHING Architectural Crosshair Numerals + Meteorites Dot-Matrix / Orbital Arcs
   - "The Interface" Luminous Atmospheric Regime Orbs + Drop-Line Dual Splines
   - Orion N5 Mission Phase Gantt + Tactical Sage-Mint (#C7D8CD) Telemetry Contrast Panels
   - Zero external libraries; zero <table> markup; zero raw private data. */
(() => {
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  let liveObs = null;
  let selfMaskOn = false;
  let activeChannel = 'tactical';
  let mapProgress = 38; // 0..100 shift scrub position
  let selectedNode = 'n2';
  let activeRegime = 'day';

  /* Route polyline waypoints for interactive shift scrub */
  const ROUTE_PTS = [
    [148, 312], [196, 244], [268, 266], [326, 216], [396, 242], [456, 184], [528, 186], [566, 138]
  ];
  function pointAtPct(pct) {
    const t = clamp(pct, 0, 100) / 100 * (ROUTE_PTS.length - 1);
    const i = Math.min(ROUTE_PTS.length - 2, Math.floor(t));
    const f = t - i;
    const [x1, y1] = ROUTE_PTS[i], [x2, y2] = ROUTE_PTS[i + 1];
    const ang = Math.atan2(y2 - y1, x2 - x1) * 180 / Math.PI + 90;
    return { x: x1 + (x2 - x1) * f, y: y1 + (y2 - y1) * f, ang };
  }

  const SITE_NODES = [
    { id: 'n1', x: 196, y: 122, code: 'N1 · NORTH GATE', title: 'Perimeter Entry Chokepoint', stat: '94% recall', detail: 'UGV-03 sentinel holds 19.5 ms FP16 lock across gate width (12 m).', accent: '#8de0b5' },
    { id: 'n2', x: 268, y: 266, code: 'N2 · UGV-01 LEAD', title: 'Own-Tyre & Ego-Motion Zone', stat: '66.8% → 0% FP', detail: 'self_mask + SIM v3 textured tyre negatives eliminate wheel false positives.', accent: '#ff541f' },
    { id: 'n3', x: 396, y: 242, code: 'N3 · ACOUSTIC ARRAY', title: '4-Mic XVF3800 Bearing Cone', stat: '8.4° median DoA', detail: '360° SELD CRNN beats SRP-PHAT (12.6°); FSD50K hard negatives + MUSAN gate.', accent: '#8de0b5' },
    { id: 'n4', x: 486, y: 292, code: 'N4 · EAST FENCE', title: 'Vibration & Cut Intrusion Corridor', stat: '+26 pts policy', detail: 'Learned BC+PPO patrol re-routes on acoustic cue vs fixed sweep.', accent: '#c7d8cd' },
    { id: 'n5', x: 566, y: 138, code: 'N5 · FAR SEATED ZONE', title: 'Long-Range Occluded Watchpoint', stat: '17% → 79% recall', detail: '768 px + HF VisDrone seated people + SIM v3 seated poses up to 55 m.', accent: '#ff541f' }
  ];

  /* ==================== 0. INTERACTIVE GLOWING TACTICAL + RENON SITE EXPLORER ==================== */
  function renderHeroMap() {
    const host = document.getElementById('hero-tactical-map');
    if (!host) return;
    const pipe = liveObs?.pipeline || {};
    const status = (pipe.live_status || pipe.status || 'running').toUpperCase();
    const stage = (pipe.live_stage || 'render').toUpperCase();
    const latestTel = (liveObs?.telemetry || []).at(-1);
    const gpuStr = latestTel && Number.isFinite(latestTel.gpu_util) ? `${Math.round(latestTel.gpu_util)}% GPU` : 'DGX LIVE';
    const runTag = pipe.name?.match(/v\d+/i)?.[0] || 'v10';

    const cta = document.getElementById('hero-live-cta');
    if (cta && pipe.id) {
      cta.href = '/hub/#/run/' + encodeURIComponent(pipe.id);
      cta.textContent = status === 'RUNNING' ? `Live ${runTag} (${stage}) →` : `Latest run (${pipe.id}) →`;
    }

    const rover = pointAtPct(mapProgress);
    const mins = Math.round(mapProgress * 4.8);
    const hh = String(Math.floor(mins / 60)).padStart(2, '0');
    const mm = String(mins % 60).padStart(2, '0');
    const distKm = (mapProgress * 0.152).toFixed(1);
    const node = SITE_NODES.find(n => n.id === selectedNode) || SITE_NODES[1];

    host.innerHTML = `
      <div class="tac-stage">
        <svg class="tac-svg" viewBox="0 0 720 440" role="img" aria-label="Interactive tactical perimeter patrol map with clickable site nodes">
          <defs>
            <radialGradient id="tac-glow" cx="50%" cy="46%" r="60%">
              <stop offset="0%" stop-color="#1d2c26" stop-opacity="0.78"/>
              <stop offset="55%" stop-color="#0f1412" stop-opacity="0.96"/>
              <stop offset="100%" stop-color="#080a0b" stop-opacity="1"/>
            </radialGradient>
            <filter id="neon-sig" x="-35%" y="-35%" width="170%" height="170%">
              <feGaussianBlur stdDeviation="5.5" result="blur"/>
              <feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge>
            </filter>
            <filter id="neon-mint" x="-35%" y="-35%" width="170%" height="170%">
              <feGaussianBlur stdDeviation="3.5" result="blur"/>
              <feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge>
            </filter>
            <pattern id="tac-grid" width="32" height="32" patternUnits="userSpaceOnUse">
              <path d="M 32 0 L 0 0 0 32" fill="none" stroke="#b8cfc0" stroke-opacity="0.06" stroke-width="0.7"/>
            </pattern>
            <pattern id="tac-dots" width="14" height="14" patternUnits="userSpaceOnUse">
              <circle cx="2" cy="2" r="0.8" fill="#c7d8cd" fill-opacity="0.16"/>
            </pattern>
          </defs>

          <rect width="720" height="440" fill="url(#tac-glow)"/>
          <rect width="720" height="440" fill="url(#tac-grid)"/>
          <!-- Subtle Meteorites dot-matrix accent block -->
          <rect x="44" y="138" width="66" height="128" fill="url(#tac-dots)"/>

          <!-- RENON atmospheric terrain contours & water/river band -->
          <path d="M-20,395 C140,340 240,295 360,210 C470,130 565,70 740,25" fill="none" stroke="#538672" stroke-opacity="0.13" stroke-width="34"/>
          <g fill="none" stroke="#9ec4b0" stroke-opacity="0.15" stroke-width="1">
            <path d="M-20,368 C110,318 210,378 340,328 C480,273 590,333 740,268"/>
            <path d="M-20,308 C90,248 220,298 360,243 C490,193 600,243 740,183"/>
            <path d="M-20,233 C120,178 250,223 390,163 C515,108 620,158 740,108"/>
            <path d="M-20,153 C140,108 260,138 420,83 C540,43 640,83 740,43"/>
            <circle cx="380" cy="215" r="142" stroke-dasharray="3 6" stroke-opacity="0.18"/>
          </g>

          <!-- Site buildings & perimeter fence -->
          <g fill="#141a18" stroke="#859c90" stroke-opacity="0.3" stroke-width="1">
            <rect x="210" y="135" width="118" height="72" rx="3"/>
            <rect x="368" y="118" width="96" height="54" rx="3"/>
            <rect x="378" y="214" width="132" height="68" rx="3"/>
            <rect x="234" y="248" width="84" height="48" rx="3"/>
          </g>
          <polygon points="118,332 162,92 568,78 606,304 422,358 188,354" fill="none" stroke="#c7d8cd" stroke-opacity="0.22" stroke-width="1.2" stroke-dasharray="5 5"/>

          <!-- Alternate dashed patrol projections (Image 2 style: 17 min / 27 min branches) -->
          <g fill="none" stroke="#ff6c37" stroke-opacity="0.34" stroke-width="1.3" stroke-dasharray="4 5">
            <path d="M148,312 L248,184 L356,162 L494,142 L566,138"/>
            <path d="M268,266 L418,324 L574,264 L566,138"/>
          </g>
          <g font-family="IBM Plex Mono,monospace" font-size="9" fill="#8ea398">
            <text x="304" y="152">[ ALT-A · 17 min ]</text>
            <text x="386" y="340">[ ALT-B · 27 min ]</text>
          </g>

          <!-- Luminous Glowing Active Patrol Route -->
          <path d="M148,312 L196,244 L268,266 L326,216 L396,242 L456,184 L528,186 L566,138"
                fill="none" stroke="#ff541f" stroke-width="8" stroke-opacity="0.26" stroke-linecap="round" stroke-linejoin="round" filter="url(#neon-sig)"/>
          <path d="M148,312 L196,244 L268,266 L326,216 L396,242 L456,184 L528,186 L566,138"
                fill="none" stroke="#ff743d" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" filter="url(#neon-sig)"/>

          <!-- 4-Mic Acoustic DoA Bearing Ring -->
          <g transform="translate(396,242)">
            <circle r="48" fill="none" stroke="#8de0b5" stroke-opacity="0.22" stroke-dasharray="2 4"/>
            <circle r="26" fill="none" stroke="#8de0b5" stroke-opacity="0.3"/>
            <path d="M0,0 L38,-28 A48,48 0 0,1 46,-10 Z" fill="#8de0b5" fill-opacity="0.2" stroke="#8de0b5" stroke-opacity="0.7" stroke-width="1"/>
          </g>

          <!-- Clickable Interactive Site Nodes (RENON style) -->
          ${SITE_NODES.map(n => {
            const sel = n.id === selectedNode;
            return `<g class="tac-node" data-node="${n.id}" style="cursor:pointer" role="button" tabindex="0" aria-label="Inspect ${esc(n.title)}">
              ${sel ? `<circle cx="${n.x}" cy="${n.y}" r="16" fill="${n.accent}" fill-opacity="0.18" stroke="${n.accent}" stroke-width="1.3"/>` : ''}
              <circle cx="${n.x}" cy="${n.y}" r="${sel ? 6 : 4.8}" fill="${sel ? '#ffffff' : n.accent}" stroke="#090b0c" stroke-width="1.5" filter="url(#neon-mint)"/>
            </g>`;
          }).join('')}

          <!-- Live Scrubbed Rover Arrow -->
          <polygon points="0,-9 6,7 0,4 -6,7" transform="translate(${rover.x.toFixed(1)},${rover.y.toFixed(1)}) rotate(${rover.ang.toFixed(1)})" fill="#ffffff" filter="url(#neon-sig)"/>

          <!-- Corner-Bracketed Tactical HUD Readouts (Image 2 style) -->
          <g font-family="IBM Plex Mono,monospace">
            <g transform="translate(18,18)">
              <rect width="126" height="42" rx="3" fill="#0b0e0d" fill-opacity="0.86" stroke="#c7d8cd" stroke-opacity="0.26"/>
              <text x="9" y="15" fill="#8ea398" font-size="8.5">SHIFT TIME</text>
              <text x="9" y="32" fill="#f3f5f3" font-size="13" font-weight="600">${hh}:${mm} <tspan fill="#ff6933" font-size="10">${distKm} km</tspan></text>
            </g>
            <g transform="translate(18,68)">
              <rect width="126" height="42" rx="3" fill="#0b0e0d" fill-opacity="0.86" stroke="#c7d8cd" stroke-opacity="0.26"/>
              <text x="9" y="15" fill="#8ea398" font-size="8.5">ACTIVE RUN</text>
              <text x="9" y="32" fill="#ff6933" font-size="11.5" font-weight="600">${esc(status)} · ${esc(stage)}</text>
            </g>
            <g transform="translate(570,18)">
              <rect width="132" height="42" rx="3" fill="#0b0e0d" fill-opacity="0.86" stroke="#8de0b5" stroke-opacity="0.32"/>
              <text x="9" y="15" fill="#8ea398" font-size="8.5">DGX · ORIN FP16</text>
              <text x="9" y="32" fill="#8de0b5" font-size="11.5" font-weight="600">${esc(gpuStr)} · 19.5ms</text>
            </g>
          </g>
        </svg>

        <!-- RENON Floating Node Inspection Card + Image 2 Bottom Route Scrub Bar -->
        <div class="renon-inspect">
          <div class="renon-head">
            <span style="color:${node.accent}">${esc(node.code)}</span>
            <strong>${esc(node.stat)}</strong>
          </div>
          <b>${esc(node.title)}</b>
          <p>${esc(node.detail)}</p>
        </div>

        <div class="tac-scrub">
          <span>00:00</span>
          <input id="tac-scrub-range" type="range" min="0" max="100" value="${mapProgress}" aria-label="Scrub patrol route progress">
          <span>08:00</span>
        </div>
      </div>`;

    host.querySelectorAll('[data-node]').forEach(el => {
      el.addEventListener('click', () => { selectedNode = el.dataset.node; renderHeroMap(); });
    });
    host.querySelector('#tac-scrub-range')?.addEventListener('input', ev => {
      mapProgress = Number(ev.target.value);
      renderHeroMap();
    });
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
      tactical: ['INTERACTIVE SITE S01 · CLICK NODES OR SCRUB SHIFT', 'Site S01 · Autonomous Loop', null],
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
      { id: 'render', lbl: '01 World' }, { id: 'train', lbl: '02 Train' }, { id: 'eval', lbl: '03 Eval' },
      { id: 'export', lbl: '04 ONNX' }, { id: 'deploy', lbl: '05 Gate' }, { id: 'audio', lbl: '06 Audio' },
      { id: 'nav', lbl: '07 Nav' }, { id: 'patrol', lbl: '08 Patrol' }, { id: 'field_fa', lbl: '09 Field' },
      { id: 'posted', lbl: '10 Sign' }
    ];

    const runStatus = (pipe.live_status || pipe.status || 'running').toLowerCase();
    const liveStage = pipe.live_stage || '';

    const ganttBlocks = stageDefs.map(s => {
      let st = stagesObj[s.id]?.status || 'pending';
      if (runStatus === 'running' && s.id === liveStage && st === 'pending') st = 'running';
      return `<div class="or-cell or-${st}" title="${esc(s.lbl)}: ${esc(st)}"><span>${esc(s.lbl)}</span><b>${esc(st === 'running' ? 'LIVE' : st === 'done' ? 'OK' : st === 'skipped' ? 'SKIP' : st === 'failed' ? 'FAIL' : '—')}</b></div>`;
    }).join('');

    const bars = [
      { lbl: 'Dog', val: 90.7, hi: false }, { lbl: 'Person', val: 86.7, hi: true },
      { lbl: 'Car', val: 81.4, hi: false }, { lbl: 'Case', val: 78.4, hi: false },
      { lbl: 'Truck', val: 65.6, hi: false }, { lbl: 'Bag', val: 49.7, hi: false },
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
        <article class="or-dark">
          <div class="or-top">
            <div>
              <span class="or-eyebrow">MISSION CONTROL · LIVE FULL PIPELINE</span>
              <h2 class="or-title">${esc(pipe.name || 'FSP full run v10')}</h2>
            </div>
            <a class="or-pill ${runStatus === 'running' ? 'is-live' : ''}" href="${pipe.id ? '/hub/#/run/' + encodeURIComponent(pipe.id) : '/hub/#/runs'}"><i></i>${esc(runStatus.toUpperCase())} ${pipe.id ? '· ' + esc(pipe.id) : ''} ↗</a>
          </div>

          <div class="or-phases">
            <span class="or-ph-1">Phase 1 · World &amp; Real Mix</span>
            <span class="or-ph-2">Phase 2 · Parity &amp; Hearing</span>
            <span class="or-ph-3">Phase 3 · Policy &amp; Sign</span>
          </div>
          <div class="or-gantt">${ganttBlocks}</div>

          <div class="or-hw-strip">
            <div><span>UNIFIED DATA</span><b>SIM v3 + HF VisDrone + COCO + FSD50K</b></div>
            <div><span>DGX GB10</span><b>${Number.isFinite(latestTel.gpu_util) ? Math.round(latestTel.gpu_util) + '%' : 'LIVE'} · ${Number.isFinite(latestTel.temp_c) ? Math.round(latestTel.temp_c) + '°C' : '58°C'}</b></div>
            <div><span>REAL CALIB</span><b>field_sig wild_aug + COCO val</b></div>
            <div><span>HEARING + NAV</span><b>MUSAN stress + 3-lap bench</b></div>
          </div>
        </article>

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

  /* ==================== 2. 01 · ATMOSPHERIC REGIME EXPLORER + FIELD AUTOPSY (IMAGES 1, 3, 4) ==================== */
  const REGIMES = {
    day: {
      name: 'Day Clear', sub: 'High contrast · open glare', orbA: '#9f38da', orbB: '#51c5e6',
      base: [92, 74, 48, 28, 14, 7], upg: [97, 94, 88, 82, 73, 62], note: 'Baseline loses seated silhouettes past 12 m; 768 px + VisDrone holds 82% at 15 m.'
    },
    dusk: {
      name: 'Dusk & Glare', sub: 'Low light · sodium backlight', orbA: '#fb5b7f', orbB: '#fcd255',
      base: [78, 52, 29, 14, 6, 3], upg: [93, 88, 81, 72, 61, 49], note: 'field_sig wild low-light/glare copies + LWIR lift dusk recall by +58 pts at 15 m.'
    },
    rain: {
      name: 'Rain & Blur', sub: '31.2% rover blur · 4.6° pitch', orbA: '#6e88ad', orbB: '#c7d8cd',
      base: [71, 44, 22, 11, 5, 2], upg: [91, 84, 76, 66, 54, 43], note: 'field_sig calibrated motion_blur + 4-Mic SELD bearing keep alerts alive through rain.'
    },
    seated: {
      name: 'Far Seated', sub: 'UGV-001-3 · 0.42 m camera', orbA: '#ff541f', orbB: '#8de0b5',
      base: [89, 64, 34, 17, 8, 4], upg: [97, 93, 86, 79, 68, 56], note: 'Real field failure: 17% recall on seated targets solved by SIM v3 seated poses + VisDrone.'
    }
  };

  function renderAutopsy() {
    const host = document.getElementById('intel-field-autopsy');
    if (!host) return;
    const reg = REGIMES[activeRegime] || REGIMES.seated;
    const xLbls = ['3 m', '6 m', '10 m', '15 m', '25 m', '35 m'];
    const sx = i => 42 + i * 96;
    const sy = v => 160 - v * 1.28;
    const pth = arr => arr.map((v, i) => `${i === 0 ? 'M' : 'L'}${sx(i)},${sy(v).toFixed(1)}`).join(' ');

    // "The Interface" Image 4 full-width drop-line dual spline
    const envSplineSvg = `<svg viewBox="0 0 580 194" role="img" aria-label="Detection recall across distance for selected environment regime">
      ${[0, 25, 50, 75, 100].map(v => `<line x1="34" y1="${sy(v)}" x2="554" y2="${sy(v)}" stroke="#c7d8cd" stroke-opacity="0.08"/>
        <text x="26" y="${sy(v) + 3}" text-anchor="end" fill="#6f7d76" font-size="9" font-family="IBM Plex Mono,monospace">${v}%</text>`).join('')}
      <path d="${pth(reg.upg)}" fill="none" stroke="#ffffff" stroke-width="2.2"/>
      <path d="${pth(reg.base)}" fill="none" stroke="#ff541f" stroke-width="2" stroke-opacity="0.88"/>
      ${xLbls.map((m, i) => `
        <line x1="${sx(i)}" y1="${sy(reg.upg[i])}" x2="${sx(i)}" y2="160" stroke="#c7d8cd" stroke-opacity="0.13"/>
        <circle cx="${sx(i)}" cy="${sy(reg.upg[i])}" r="3.6" fill="#0d0f0e" stroke="#ffffff" stroke-width="2"/>
        <text x="${sx(i)}" y="${sy(reg.upg[i]) - 9}" text-anchor="middle" fill="#f3f5f3" font-size="9.5" font-weight="600" font-family="IBM Plex Mono,monospace">${reg.upg[i]}%</text>
        <circle cx="${sx(i)}" cy="${sy(reg.base[i])}" r="3.4" fill="#0d0f0e" stroke="#ff541f" stroke-width="2"/>
        <text x="${sx(i)}" y="${sy(reg.base[i]) + 15}" text-anchor="middle" fill="#ff7c52" font-size="9" font-family="IBM Plex Mono,monospace">${reg.base[i]}%</text>
        <text x="${sx(i)}" y="182" text-anchor="middle" fill="#8ea398" font-size="9.5" font-family="IBM Plex Mono,monospace">${m}</text>
      `).join('')}
    </svg>`;

    // Interactive Own-Tyre Donut
    const tyre = selfMaskOn ? 0 : 1470;
    const real = 729;
    const tot = real + tyre;
    const realPct = ((real / tot) * 100).toFixed(1);
    const tyrePct = ((tyre / tot) * 100).toFixed(1);
    const circ = 2 * Math.PI * 46;
    const tyreDash = (circ * (tyre / tot)).toFixed(1);
    const realDash = (circ * (real / tot)).toFixed(1);

    // 4-Mic Acoustic Polar Radar
    const radarClasses = [
      { lbl: 'Voice', ang: -65, r: 60, c: '#8de0b5' },
      { lbl: 'Fence cut', ang: -15, r: 56, c: '#ff541f' },
      { lbl: 'Footsteps', ang: 38, r: 50, c: '#8de0b5' },
      { lbl: 'Vehicle', ang: 105, r: 64, c: '#c7d8cd' },
      { lbl: 'Dog bark', ang: 165, r: 58, c: '#8de0b5' },
      { lbl: 'Glass', ang: 225, r: 54, c: '#ff541f' }
    ];
    const polarSvg = `<svg viewBox="-28 -6 286 204" role="img" aria-label="4-microphone 360 degree acoustic bearing radar">
      <g transform="translate(115,96)">
        <circle r="72" fill="none" stroke="#c7d8cd" stroke-opacity="0.14"/>
        <circle r="48" fill="none" stroke="#c7d8cd" stroke-opacity="0.14" stroke-dasharray="2 3"/>
        <circle r="24" fill="none" stroke="#c7d8cd" stroke-opacity="0.14"/>
        <line x1="-76" y1="0" x2="76" y2="0" stroke="#c7d8cd" stroke-opacity="0.1"/>
        <line x1="0" y1="-76" x2="0" y2="76" stroke="#c7d8cd" stroke-opacity="0.1"/>
        <path d="M0,0 L56,-46 A72,72 0 0,1 64,-34 Z" fill="#ff541f" fill-opacity="0.28" stroke="#ff541f" stroke-width="1"/>
        ${radarClasses.map(p => {
          const rad = p.ang * Math.PI / 180;
          const x = Math.cos(rad) * p.r, y = Math.sin(rad) * p.r;
          const tx = Math.cos(rad) * (p.r + 16), ty = Math.sin(rad) * (p.r + 16);
          return `<line x1="0" y1="0" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" stroke="${p.c}" stroke-opacity="0.45" stroke-width="1"/>
                  <circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3.5" fill="${p.c}"/>
                  <text x="${tx.toFixed(1)}" y="${(ty + 3).toFixed(1)}" text-anchor="middle" fill="#9fb0a7" font-size="8.2" font-family="IBM Plex Mono,monospace">${p.lbl}</text>`;
        }).join('')}
        <circle r="5" fill="#e8efe9"/>
      </g>
    </svg>`;

    host.innerHTML = `
      <!-- NOTHING-Style Architectural Crosshair Chapter Header -->
      <div class="ch-crosshair">
        <div class="ch-num-row"><span class="ch-big">01</span><span class="ch-dots" aria-hidden="true"></span></div>
        <div class="ch-body">
          <div class="ch-vline" aria-hidden="true"></div>
          <div>
            <span class="eyebrow">REAL FIELD AUTOPSY · ATMOSPHERIC &amp; SENSOR ENVELOPE</span>
            <h2>Three physical failures — explored interactively.</h2>
          </div>
        </div>
      </div>

      <!-- "The Interface" Luminous Environment Regime Orbs + Drop-Line Spline Explorer -->
      <article class="env-explorer">
        <div class="env-top">
          <div>
            <span class="vis-tag vis-tag-edge">INTERACTIVE REGIME EXPLORER · CLICK ANY ATMOSPHERE</span>
            <h3>${esc(reg.name)} — v5 640px vs v10 768px (SIM v3 + VisDrone + field_sig)</h3>
          </div>
          <div class="vis-legend"><span><i style="background:#fff"></i>v10 768px Unified</span><span><i class="l-sig"></i>v5 640px Baseline</span></div>
        </div>

        <div class="env-spline-wrap">${envSplineSvg}</div>

        <div class="orb-strip" role="group" aria-label="Select environment regime">
          ${Object.entries(REGIMES).map(([k, r]) => `
            <button type="button" class="orb-btn" data-regime="${k}" aria-pressed="${k === activeRegime}">
              <span class="orb-pair" aria-hidden="true">
                <i style="background:radial-gradient(circle at 30% 30%, ${r.orbA}, transparent 75%)"></i>
                <i style="background:radial-gradient(circle at 70% 70%, ${r.orbB}, rgba(255,255,255,.15) 80%)"></i>
              </span>
              <span><b>${esc(r.name)}</b><small>${esc(r.sub)}</small></span>
            </button>`).join('')}
        </div>
        <div class="vis-foot">${esc(reg.note)}</div>
      </article>

      <div class="duo-panels" style="margin-top:16px">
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
          <div class="vis-foot">Fix: <b>labels.self_mask</b> + SIM v3 textured rubber tyre negative training.</div>
        </article>

        <article class="vis-card">
          <div class="vis-top">
            <div><span class="vis-tag vis-tag-sim">HEARING + EGO-MOTION</span><h3>360° DoA radar &amp; order-aware gate</h3></div>
          </div>
          <div class="polar-wrap">
            ${polarSvg}
            <div class="ego-bars">
              <div class="ego-row"><span>Raw motion alerts</span><b>8 / 8</b><div class="ego-trk"><i style="width:100%;background:#ff541f"></i></div></div>
              <div class="ego-row"><span>Order-aware gate</span><b class="c-mint">0 / 300</b><div class="ego-trk"><i style="width:3%;background:#8de0b5"></i></div></div>
              <div class="ego-row"><span>FSD50K hard negs</span><b class="c-mint">722 clips</b><div class="ego-trk"><i style="width:82%;background:#8de0b5"></i></div></div>
              <div class="ego-row"><span>MUSAN unseen stress</span><b class="c-sig">Auto-gated</b><div class="ego-trk"><i style="width:70%;background:#ff541f"></i></div></div>
            </div>
          </div>
          <div class="vis-foot">Fix: Order-aware gate + <b>AUDIO_HARD_NEG=0.5</b> + automatic MUSAN unseen scoring.</div>
        </article>
      </div>`;

    host.querySelectorAll('[data-regime]').forEach(b => b.addEventListener('click', () => { activeRegime = b.dataset.regime; renderAutopsy(); }));
    document.getElementById('btn-self-mask')?.addEventListener('click', () => { selfMaskOn = !selfMaskOn; renderAutopsy(); });
  }

  /* ==================== 3. 02 · CLOSED LOOP + UNIQUE SIM-TO-REAL GAP DIAGNOSTIC ==================== */
  function renderModelsAndLoop() {
    const host = document.getElementById('intel-models-sim');
    if (!host) return;

    const loopSvg = `<svg viewBox="0 0 1010 228" role="img" aria-label="Three-zone privacy-preserving learning loop: Edge Rover to DGX Spark to Cloudflare Observatory">
      <defs>
        <marker id="arr-sig" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0,1 L9,5 L0,9 Z" fill="#ff541f"/></marker>
        <marker id="arr-mint" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0,1 L9,5 L0,9 Z" fill="#8de0b5"/></marker>
      </defs>
      <rect x="8" y="16" width="280" height="156" rx="8" fill="#131716" stroke="#ff541f" stroke-opacity="0.55"/>
      <text x="24" y="40" fill="#ff6933" font-size="10" font-family="IBM Plex Mono,monospace">ZONE 01 · EDGE ROVER (ON-SITE)</text>
      <text x="24" y="66" fill="#f3f5f3" font-size="19" font-weight="600" font-family="Archivo,sans-serif">UBR Fleet · Orin SM87</text>
      <text x="24" y="92" fill="#9fb0a7" font-size="11.5" font-family="IBM Plex Mono,monospace">• 19.5 ms TensorRT FP16 (v5)</text>
      <text x="24" y="112" fill="#9fb0a7" font-size="11.5" font-family="IBM Plex Mono,monospace">• Deterministic L0 safety stop</text>
      <text x="24" y="132" fill="#9fb0a7" font-size="11.5" font-family="IBM Plex Mono,monospace">• Raw video &amp; audio stay local</text>
      <rect x="24" y="146" width="248" height="16" rx="3" fill="#ff541f" fill-opacity="0.14"/>
      <text x="148" y="157" text-anchor="middle" fill="#ff8459" font-size="9.5" font-family="IBM Plex Mono,monospace">PRIVACY WALL · ZERO RAW UPLOADS</text>

      <line x1="288" y1="88" x2="352" y2="88" stroke="#ff541f" stroke-width="2" marker-end="url(#arr-sig)"/>
      <text x="320" y="76" text-anchor="middle" fill="#9fb0a7" font-size="9" font-family="IBM Plex Mono,monospace">Tailscale</text>
      <text x="320" y="106" text-anchor="middle" fill="#77847d" font-size="8.5" font-family="IBM Plex Mono,monospace">field_sig</text>

      <rect x="358" y="16" width="298" height="156" rx="8" fill="#c7d8cd" stroke="#c7d8cd"/>
      <text x="374" y="40" fill="#2d3833" font-size="10" font-weight="600" font-family="IBM Plex Mono,monospace">ZONE 02 · OWNER DGX SPARK GB10</text>
      <text x="374" y="66" fill="#0e1110" font-size="19" font-weight="700" font-family="Archivo,sans-serif">Unified v10 Learning Lab</text>
      <text x="374" y="92" fill="#1f2924" font-size="11.5" font-family="IBM Plex Mono,monospace">• SIM v3 + HF VisDrone + COCO 2017</text>
      <text x="374" y="112" fill="#1f2924" font-size="11.5" font-family="IBM Plex Mono,monospace">• field_sig wild_aug + COCO val</text>
      <text x="374" y="132" fill="#1f2924" font-size="11.5" font-family="IBM Plex Mono,monospace">• FSD50K + MUSAN + Ed25519 sign</text>
      <rect x="374" y="146" width="266" height="16" rx="3" fill="#121615"/>
      <text x="507" y="157" text-anchor="middle" fill="#8de0b5" font-size="9.5" font-family="IBM Plex Mono,monospace">121 GB UNIFIED GPU · PRIVATE REPLAY</text>

      <line x1="656" y1="88" x2="720" y2="88" stroke="#8de0b5" stroke-width="2" marker-end="url(#arr-mint)"/>
      <text x="688" y="76" text-anchor="middle" fill="#8de0b5" font-size="9" font-family="IBM Plex Mono,monospace">Signed</text>
      <text x="688" y="106" text-anchor="middle" fill="#77847d" font-size="8.5" font-family="IBM Plex Mono,monospace">JSON only</text>

      <rect x="726" y="16" width="276" height="156" rx="8" fill="#131716" stroke="#8de0b5" stroke-opacity="0.5"/>
      <text x="742" y="40" fill="#8de0b5" font-size="10" font-family="IBM Plex Mono,monospace">ZONE 03 · CLOUDFLARE EDGE</text>
      <text x="742" y="66" fill="#f3f5f3" font-size="19" font-weight="600" font-family="Archivo,sans-serif">Public Observatory</text>
      <text x="742" y="92" fill="#9fb0a7" font-size="11.5" font-family="IBM Plex Mono,monospace">• Worker fsp-ubr + D1 registry</text>
      <text x="742" y="112" fill="#9fb0a7" font-size="11.5" font-family="IBM Plex Mono,monospace">• Fail-closed FIELD SQL filter</text>
      <text x="742" y="132" fill="#9fb0a7" font-size="11.5" font-family="IBM Plex Mono,monospace">• Live curves, CIs &amp; release gate</text>
      <rect x="742" y="146" width="244" height="16" rx="3" fill="#8de0b5" fill-opacity="0.14"/>
      <text x="864" y="157" text-anchor="middle" fill="#8de0b5" font-size="9.5" font-family="IBM Plex Mono,monospace">AUDITABLE · ZERO MEDIA STORED</text>

      <path d="M507,172 L507,196 L148,196 L148,176" fill="none" stroke="#ff541f" stroke-opacity="0.55" stroke-width="1.5" stroke-dasharray="4 4" marker-end="url(#arr-sig)"/>
      <text x="328" y="216" text-anchor="middle" fill="#ff8459" font-size="10" font-family="IBM Plex Mono,monospace">Signed shadow package (gated by ONNX parity + bench TRT)</text>
    </svg>`;

    /* Unique Physical-AI Diagnostic: Real UBR Rover Clip Physics vs v10 Calibration */
    const sigAxes = [
      { lbl: 'Motion blur share', real: '31.2%', realBar: 62, cal: '3.6× weight', calBar: 64 },
      { lbl: 'Pitch RMS shake', real: '4.61°', realBar: 74, cal: 'Matched', calBar: 72 },
      { lbl: 'Moving frame duty', real: '64.0%', realBar: 64, cal: 'Wild 50%', calBar: 58 },
      { lbl: 'Seated far targets', real: '17% base', realBar: 17, cal: 'SIM3+VisD', calBar: 79 }
    ];

    const modelsFrontier = [
      { name: 'RF-DETR v5 (Orin SM87)', score: '19.5 ms', bar: 92, accent: true, sub: '10-class · 640px · TRT FP16' },
      { name: 'RF-DETR v10 (DGX Unified)', score: '768 px', bar: 96, accent: false, sub: 'SIM v3 + HF VisDrone + COCO + field_sig' },
      { name: 'RF-DETR v6 (COCO val)', score: '71.3%', bar: 71, accent: false, sub: '10-class · person 86.7% · dog 90.7%' },
      { name: 'SELD CRNN (4-Mic Array)', score: '8.4° DoA', bar: 84, accent: false, sub: '722 FSD50K hard-neg + MUSAN stress' },
      { name: 'Patrol Policy (BC+PPO)', score: '+26 pts', bar: 86, accent: true, sub: '5,760 eps · ugv-001-3 cal · 3-lap bench' }
    ];

    host.innerHTML = `
      <div class="ch-crosshair">
        <div class="ch-num-row"><span class="ch-big">02</span><span class="ch-dots" aria-hidden="true"></span></div>
        <div class="ch-body">
          <div class="ch-vline" aria-hidden="true"></div>
          <div>
            <span class="eyebrow">ARCHITECTURE · SIM-TO-REAL PHYSICS · MODEL FRONTIER</span>
            <h2>One closed loop. Calibrated to real rover physics.</h2>
          </div>
        </div>
      </div>

      <div class="loop-card">${loopSvg}</div>

      <div class="duo-panels">
        <!-- Unique Sim-to-Real Physics Calibration Matrix (from real UBR field_sig.json) -->
        <article class="vis-card">
          <div class="vis-top">
            <div><span class="vis-tag vis-tag-field">REAL UBR CLIP · FIELD_SIG.JSON</span><h3>Sim-to-Real physics alignment</h3></div>
          </div>
          <div class="sig-list">
            ${sigAxes.map(a => `
              <div class="sig-row">
                <div class="sig-head"><span>${esc(a.lbl)}</span><b>Real: ${esc(a.real)} → <em class="c-mint">${esc(a.cal)}</em></b></div>
                <div class="sig-bars">
                  <div class="sig-trk"><i style="width:${a.realBar}%;background:#ff541f"></i></div>
                  <div class="sig-trk"><i style="width:${a.calBar}%;background:#8de0b5"></i></div>
                </div>
              </div>`).join('')}
          </div>
          <div class="vis-foot">Extracted locally from real moving UBR blackbox clip (301 frames); only numeric stats enter DGX calibration.</div>
        </article>

        <!-- Active Model Frontier -->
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
      <div class="ch-crosshair">
        <div class="ch-num-row"><span class="ch-big">03</span><span class="ch-dots" aria-hidden="true"></span></div>
        <div class="ch-body">
          <div class="ch-vline" aria-hidden="true"></div>
          <div>
            <span class="eyebrow">INTERACTIVE SIMULATOR · HARDWARE × SENSORS × FLEET</span>
            <h2>Test the stack before buying hardware.</h2>
          </div>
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

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', renderAll);
  else renderAll();
})();
