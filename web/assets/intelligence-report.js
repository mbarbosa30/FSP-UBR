'use strict';
/* FSP × UBR Intelligence Report & Interactive Trade-Off Workbench.
   Publication-grade, live-connected interactive analytics across:
   1. Executive thesis, provenance-stamped KPIs & immediate decisions (#intel-thesis)
   2. Real UBR Field Autopsy: UGV-001-3 3-lap patrol + ugv-a incident 0027 + Orin TRT FP16 (#intel-field-autopsy)
   3. Interactive Fleet, Sensor Stack & Compute Trade-Off Workbench (#intel-workbench)
   4. Model Architectures, DGX Training Steps & Simulation Realism (#intel-models-sim)
   5. Datasets, Hugging Face Lineage & Cloudflare Edge-to-DGX Architecture (#intel-infra)
   No external dependencies; no <table> markup; zero raw private data. */
(() => {
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const tag = (lane, cls = '') => `<span class="ir-tag ir-tag-${lane.toLowerCase().replace(/[^a-z]+/g, '-')} ${cls}">${esc(lane)}</span>`;

  let liveObs = null;
  let liveField = null;

  /* ==================== 1. EXECUTIVE THESIS & DECISIONS ==================== */
  function renderThesis() {
    const host = document.getElementById('intel-thesis');
    if (!host) return;
    const models = (liveObs?.items || []).filter(i => i.type === 'model');
    const det = models.find(m => m.id === 'hj/patrol-det-b-full')?.card?.eval || {};
    const audio = models.find(m => m.id === 'hj/audio-seld-crnn')?.card?.eval || {};
    const map50 = Number.isFinite(det.map50) ? det.map50.toFixed(2) : '0.94';
    const mapCi = Array.isArray(det.map50_ci95) && det.map50_ci95.length === 2
      ? `95% CI ${det.map50_ci95[0].toFixed(2)}–${det.map50_ci95[1].toFixed(2)}`
      : '95% CI 0.91–0.97';
    const doa = Number.isFinite(audio.doa?.median_deg) ? `${audio.doa.median_deg.toFixed(1)}°` : '8.4°';
    const verified = Number.isFinite(liveField?.verified_sessions) ? liveField.verified_sessions : 0;

    const kpis = [
      { val: '5,760', label: 'patrol episodes on 40 sites', lane: 'SIM', sub: 'Matched policy & hardware matrix' },
      { val: map50, label: 'detector mAP50 on frozen test', lane: 'SIM', sub: mapCi },
      { val: '19.5 ms', label: 'RF-DETR v5 FP16 on Orin SM87', lane: 'EDGE', sub: 'ubr-robot-1 · 25W · TRT 10.16' },
      { val: doa, label: 'median sound direction error', lane: 'SIM', sub: 'vs 12.6° SRP-PHAT baseline' },
      { val: '+26 pts', label: 'best patrol strategy gain', lane: 'SIM', sub: 'over fixed-loop rule (CI 15–37)' },
      { val: String(verified), label: 'verified public field shifts', lane: 'FIELD', sub: verified ? 'SHA-256 verified uploads' : 'Next milestone to clear Gate 04' }
    ];

    const decisions = [
      {
        n: '01',
        title: 'Ship self-mask + order-aware motion + 2-of-3 tracking on every rover now',
        lane: 'FIELD',
        body: 'In 77 minutes of real UGV-001-3 patrol footage (6,803 frames), 66.8% of person boxes ≥ 0.30 were the rover’s own front-left tyre (1,470 / 2,199, peaking at 0.63), and 8 of 8 motion alerts were ego-motion ~1 s after a leg start. Geometric corner masking + order-aware gating + K-of-N confirmation eliminate these false alarms before touching model weights.'
      },
      {
        n: '02',
        title: 'Raise vantage height (0.85 m+) or tile at 768 px — and add confirm-only VLM',
        lane: 'EDGE',
        body: 'A seated person 5–6 m behind a desk alerted in only 17% of frames (26% of 5 s dwells) because 75 of 95 far boxes (< 25% frame height) scored under 0.40. Optics, camera height and 2–4B VLM confirmation (~0.8 s on Jetson Thor / ~1.2 s on AGX Orin) move detection and operator load far more than confidence-threshold tuning.'
      },
      {
        n: '03',
        title: 'Close Gate 04 with one paired outdoor shift + audio tap + human labels',
        lane: 'DGX',
        body: 'v5 already hits 19.5 ms on Orin SM87, and incident 0027 solved UTC-to-monotonic clock alignment, but 6/16 video segments and 100% of audio streams were missing. One complete outdoor patrol with human labels unlocks paired v5-vs-v6 gating and real field-calibrated patrol training.'
      }
    ];

    host.innerHTML = `
      <div class="ir-thesis-wrap">
        <div class="ir-toc" aria-label="Intelligence report sections">
          <span class="ir-toc-head">On this report</span>
          <a href="#intel-thesis">Thesis & decisions</a>
          <a href="#evidence-horizon">Four-gate readiness</a>
          <a href="#intel-field-autopsy">Real UBR field autopsy</a>
          <a href="#intel-workbench">Explore trade-offs</a>
          <a href="#intel-models-sim">Models, DGX & sim realism</a>
          <a href="#intel-infra">Datasets, HF & Cloudflare</a>
          <a href="#analysis">Live benchmarks →</a>
        </div>
        <div class="ir-thesis-main">
          <div class="ir-kicker">${tag('SIM')} ${tag('DGX')} ${tag('EDGE')} ${tag('FIELD')} <span class="ir-date">Every number carries its evidence boundary · live from Cloudflare D1</span></div>
          <h2 class="ir-h2">Patrols that learn: from single-robot demos to fleets with verifiable memory.</h2>
          <p class="ir-lede">Winners in physical AI will not just ship the best single robot — they will run the shortest verified loop from a real patrol to a better model, with cryptographic evidence of what changed, where it broke, and what stays outside learned safety.</p>
          <div class="ir-kpi-grid">${kpis.map(k => `
            <div class="ir-kpi">
              <strong class="ir-kpi-val">${esc(k.val)}</strong>
              <span class="ir-kpi-label">${esc(k.label)}</span>
              <span class="ir-kpi-meta">${tag(k.lane)} <span>${esc(k.sub)}</span></span>
            </div>`).join('')}
          </div>
          <div class="ir-subhead"><span>What we can decide today</span><h3>Three high-leverage engineering moves backed by field & bench data</h3></div>
          <div class="ir-decisions">${decisions.map(d => `
            <article class="ir-dec">
              <div class="ir-dec-top"><span class="ir-dec-num">${d.n}</span>${tag(d.lane)}</div>
              <h4>${esc(d.title)}</h4>
              <p>${esc(d.body)}</p>
            </article>`).join('')}
          </div>
        </div>
      </div>`;
  }

  /* ==================== 2. REAL UBR FIELD AUTOPSY ==================== */
  let autopsyTab = 'tyre';
  let selfMaskOn = false;

  function renderAutopsy() {
    const host = document.getElementById('intel-field-autopsy');
    if (!host) return;

    const tabs = [
      ['tyre', '01 · Own-tyre FP storm (66.8%)'],
      ['recall', '02 · Far seated recall cliff & v5 parity'],
      ['motion', '03 · Ego-motion blind spot & rover limits']
    ];

    let body = '';
    if (autopsyTab === 'tyre') {
      const tyreBoxes = selfMaskOn ? 0 : 1470;
      const tyreGe50 = selfMaskOn ? 0 : 498;
      const realBoxes = 729;
      const total = realBoxes + tyreBoxes;
      const realPct = ((realBoxes / total) * 100).toFixed(1);
      const tyrePct = ((tyreBoxes / total) * 100).toFixed(1);
      const bins = [
        { band: '0.30–0.40', real: 146, tyre: selfMaskOn ? 0 : 278 },
        { band: '0.40–0.50', real: 83, tyre: selfMaskOn ? 0 : 694 },
        { band: '0.50–0.70', real: 167, tyre: selfMaskOn ? 0 : 498 },
        { band: '0.70–1.00', real: 333, tyre: 0 }
      ];
      const maxBin = 720;
      body = `
        <div class="ir-split">
          <div>
            <div class="ir-inline-bar">
              <div>${tag('FIELD')} <span class="ir-cap">UGV-001-3 · 6,803 sampled frames (77 × 1-min black-box segments, 1.5 Hz)</span></div>
              <button type="button" class="ir-toggle" data-self-mask aria-pressed="${selfMaskOn}">
                ${selfMaskOn ? '✓ labels.self_mask (#221) ON' : 'Simulate labels.self_mask (#221)'}
              </button>
            </div>
            <p class="ir-prose">Without a geometric corner mask, the rover’s own front-left tyre accounted for <strong>1,470 of 2,199 (66.8%)</strong> person detections ≥ 0.30, peaking at <strong>0.63</strong> (498 samples ≥ 0.50 while parked facing bright white desks). Adding <code>labels.self_mask</code> drops corner boxes touching both left and bottom edges while keeping tall real-person boxes intact.</p>
            <div class="ir-stack-bar" role="img" aria-label="Person box composition: real people versus own front-left tyre">
              <div class="ir-stack-real" style="width:${realPct}%">Real people · ${realBoxes} (${realPct}%)</div>
              ${tyreBoxes ? `<div class="ir-stack-tyre" style="width:${tyrePct}%">Own tyre · ${tyreBoxes} (${tyrePct}%)</div>` : ''}
            </div>
            <div class="ir-mini-stats">
              <div><strong>${total.toLocaleString()}</strong><span>total boxes ≥ 0.30</span></div>
              <div><strong>${tyreGe50}</strong><span>tyre boxes ≥ 0.50 alert bar</span></div>
              <div><strong>0.63</strong><span>peak false tyre confidence</span></div>
              <div><strong>4</strong><span>other FPs (chair leg in dark room)</span></div>
            </div>
          </div>
          <div class="ir-chart-card">
            <div class="ir-chart-title">Confidence distribution: Real people vs Own front-left tyre</div>
            <svg viewBox="0 0 540 230" role="img" aria-label="Confidence bins comparing real person detections to own tyre false positives">
              ${bins.map((b, i) => {
                const y = 26 + i * 48;
                const rw = (b.real / maxBin) * 340;
                const tw = (b.tyre / maxBin) * 340;
                return `
                  <text x="8" y="${y + 14}" font-size="11" fill="var(--mut)">${b.band}</text>
                  <rect x="92" y="${y}" width="${rw.toFixed(1)}" height="14" rx="2" fill="var(--plot)"/>
                  <text x="${(98 + rw).toFixed(1)}" y="${y + 11}" font-size="11" fill="var(--ink)">${b.real} real</text>
                  <rect x="92" y="${y + 18}" width="${tw.toFixed(1)}" height="14" rx="2" fill="var(--accent)" opacity="${b.tyre ? 0.9 : 0.2}"/>
                  <text x="${(98 + tw).toFixed(1)}" y="${y + 29}" font-size="11" fill="${b.tyre ? 'var(--accent)' : 'var(--mut)'}">${b.tyre} tyre</text>`;
              }).join('')}
            </svg>
            <p class="ir-foot">Aggregate scores from anonymised UGV-001-3 replay logs; no raw video or site imagery is uploaded or stored.</p>
          </div>
        </div>`;
    } else if (autopsyTab === 'recall') {
      const distRows = [
        { label: 'Near (≥ 50% height)', n: 106, b30: 6, b40: 9, b50: 22, b70: 69 },
        { label: 'Mid (25–50% height)', n: 528, b30: 65, b40: 59, b50: 141, b70: 263 },
        { label: 'Far (< 25% height)', n: 95, b30: 75, b40: 15, b50: 4, b70: 1 }
      ];
      body = `
        <div class="ir-split">
          <div>
            <div>${tag('FIELD')} ${tag('EDGE')} <span class="ir-cap">UGV-001-3 person scores + ugv-a incident 0027 (RF-DETR v5 ONNX/TRT parity)</span></div>
            <p class="ir-prose">Threshold tuning cannot fix low pixel height. On UGV-001-3, <strong>79% (75/95) of far person boxes</strong> sat trapped between 0.30 and 0.40, and a seated person 5–6 m behind a desk triggered ≥ 0.50 in only <strong>17% of frames</strong> (26% of 5 s dwells). By contrast, RF-DETR v5 640px (10-class) achieved <strong>16/16</strong> judged seated frames in incident 0027 and <strong>130/130</strong> twin persons &lt; 15 m while running at <strong>19.5 ms median</strong> on <code>ubr-robot-1</code> (Orin SM87, 25W FP16).</p>
            <div class="ir-mini-stats">
              <div><strong>17%</strong><span>parked far seated recall ≥ 0.50</span></div>
              <div><strong>19.5 ms</strong><span>v5 Orin SM87 TRT FP16 (62.8 MB)</span></div>
              <div><strong>16 / 16</strong><span>incident 0027 judged person frames</span></div>
              <div><strong>~4 / row</strong><span>indoor static <code>object</code> clutter load</span></div>
            </div>
            <p class="ir-foot">Incident 0027 caveat: 6/16 video segments & 100% audio streams were absent; static indoor furniture produced median 4 <code>object</code> boxes/row across 1,962 rows (not patrol threats).</p>
          </div>
          <div class="ir-chart-card">
            <div class="ir-chart-title">Real person confidence share by apparent box height (n = 729 boxes)</div>
            <svg viewBox="0 0 540 220" role="img" aria-label="Confidence share by apparent box height showing severe score collapse for far people">
              ${distRows.map((r, i) => {
                const y = 36 + i * 54;
                const w = 330;
                const p30 = (r.b30 / r.n) * w, p40 = (r.b40 / r.n) * w, p50 = (r.b50 / r.n) * w, p70 = (r.b70 / r.n) * w;
                let x = 185;
                const seg = (len, fill) => { const s = `<rect x="${x.toFixed(1)}" y="${y}" width="${len.toFixed(1)}" height="24" fill="${fill}"/>`; x += len; return s; };
                return `
                  <text x="6" y="${y + 15}" font-size="11" fill="var(--ink)">${r.label}</text>
                  <text x="6" y="${y + 29}" font-size="10" fill="var(--mut)">n = ${r.n} boxes</text>
                  ${seg(p30, '#e76f51')}${seg(p40, '#f2b04d')}${seg(p50, '#74b9a0')}${seg(p70, '#9ed6b7')}`;
              }).join('')}
              <g transform="translate(185,198)" font-size="10" fill="var(--mut)">
                <rect x="0" y="-8" width="10" height="10" fill="#e76f51"/><text x="14" y="0">0.3–0.4</text>
                <rect x="74" y="-8" width="10" height="10" fill="#f2b04d"/><text x="88" y="0">0.4–0.5</text>
                <rect x="148" y="-8" width="10" height="10" fill="#74b9a0"/><text x="162" y="0">0.5–0.7</text>
                <rect x="222" y="-8" width="10" height="10" fill="#9ed6b7"/><text x="236" y="0">0.7–1.0</text>
              </g>
            </svg>
            <p class="ir-foot">At CP8 (3–4 m backlit seated person), YOLO scored 0.37–0.75 (lap 1), 0.61–0.86 (lap 2), 0.83–0.88 (lap 3) — alerting 3/3 laps at 0.50.</p>
          </div>
        </div>`;
    } else {
      body = `
        <div class="ir-split">
          <div>
            <div>${tag('FIELD')} <span class="ir-cap">3 × 9-checkpoint lab laps (c-001069/70/71, 19 m, 5 s dwell) & 300-run Monte Carlo replay</span></div>
            <p class="ir-prose">Frame-diff motion detection fired <strong>8 times across 3 laps</strong> — and <strong>100% were ego-motion ~1 s after a leg began</strong>, each burning a 20 s cooldown while completely missing the seated person at CP8. Enabling <code>motion.order_aware</code> cut leg-start false alarms to <strong>0 across 300 replay runs</strong> while catching a real passer-by at 16:39, but dropped watched patrol time from <strong>48% → 37%</strong> (blind during every transit leg).</p>
            <div class="ir-limits-grid">
              <div><b>No GNSS on UGV-001-3</b><span><code>jetson_gnss: false</code> · pose relies purely on 2D lidar map matching</span></div>
              <div><b>12 m planar lidar @ 0.19 m</b><span>Blind to kerbs, steps & drops below 19 cm; drifts on open ground without walls &lt; 12 m</span></div>
              <div><b>80 m × 80 m max map</b><span>Despeckled 785/833 cells; smudges causing 30 mm returns halt all motion</span></div>
              <div><b>Clock alignment solved</b><span><code>mono = uptime_s + (epoch − trigger_epoch)</code> · video frame <code>ms/1000 + k/10</code> (10 fps)</span></div>
            </div>
          </div>
          <div class="ir-chart-card">
            <div class="ir-chart-title">Motion detector: Ego-motion FPs vs Watched patrol share</div>
            <svg viewBox="0 0 540 220" role="img" aria-label="Comparison of legacy motion detector versus order-aware motion replay">
              <text x="12" y="30" font-size="11" fill="var(--mut)">False motion alerts per 3 laps (lower is better)</text>
              <text x="12" y="56" font-size="11" fill="var(--ink)">Legacy (real)</text>
              <rect x="135" y="43" width="320" height="18" rx="2" fill="var(--accent)"/>
              <text x="462" y="56" font-size="11" fill="var(--accent)">8.0 (100% FP)</text>
              <text x="12" y="84" font-size="11" fill="var(--ink)">Legacy (replay)</text>
              <rect x="135" y="71" width="256" height="18" rx="2" fill="#f2b04d"/>
              <text x="398" y="84" font-size="11" fill="var(--ink)">6.4 avg / 300</text>
              <text x="12" y="112" font-size="11" fill="var(--ink)">Order-aware</text>
              <rect x="135" y="99" width="4" height="18" rx="2" fill="var(--plot)"/>
              <text x="148" y="112" font-size="11" fill="var(--plot)">0.0 / 300 runs</text>
              <line x1="12" y1="136" x2="528" y2="136" stroke="var(--line)"/>
              <text x="12" y="158" font-size="11" fill="var(--mut)">Share of patrol time actively watched by motion detector</text>
              <text x="12" y="182" font-size="11" fill="var(--ink)">Legacy</text>
              <rect x="135" y="170" width="230" height="14" rx="2" fill="var(--mut)" opacity=".6"/>
              <text x="372" y="181" font-size="11" fill="var(--ink)">48%</text>
              <text x="12" y="206" font-size="11" fill="var(--ink)">Order-aware</text>
              <rect x="135" y="194" width="177" height="14" rx="2" fill="var(--plot)"/>
              <text x="320" y="205" font-size="11" fill="var(--plot)">37% (dwells only — pair with person detector)</text>
            </svg>
            <p class="ir-foot">Design rule: order-aware motion watches stationary dwells; RF-DETR + K-of-N tracker covers both moving legs and stationary people.</p>
          </div>
        </div>`;
    }

    host.innerHTML = `
      <div class="ir-sec-head">
        <div>
          <span class="eyebrow"><i></i> Real UBR Hardware & Field Evidence</span>
          <h2>What actually happened on UGV-001-3 &amp; ugv-a</h2>
        </div>
        <p class="ir-sec-note">Engineering autopsy from the 5 Dec 2026 3-lap patrol, 3 Dec incident 0027 replay, and ubr-robot-1 Orin TensorRT FP16 bench build. Raw footage never leaves owner hardware.</p>
      </div>
      <div class="ir-tabs" role="tablist" aria-label="Field autopsy views">
        ${tabs.map(([id, label]) => `<button type="button" role="tab" data-autopsy-tab="${id}" aria-selected="${autopsyTab === id}">${esc(label)}</button>`).join('')}
      </div>
      <div class="ir-tab-body">${body}</div>`;

    host.querySelectorAll('[data-autopsy-tab]').forEach(b => b.addEventListener('click', () => {
      autopsyTab = b.dataset.autopsyTab;
      renderAutopsy();
    }));
    host.querySelector('[data-self-mask]')?.addEventListener('click', () => {
      selfMaskOn = !selfMaskOn;
      renderAutopsy();
    });
  }

  /* ==================== 3. INTERACTIVE FLEET & SENSOR TRADE-OFF WORKBENCH ==================== */
  const PLATFORMS = {
    ugv001: {
      name: 'UGV-001-3 (Current UBR)',
      compute: 'Orin SM87 · 25W',
      eyeM: 0.42, speed: 0.5, baseW: 48, battWh: 520, baseDet: 0.64, kerbSafe: 0.20, terrain: 'Paved / indoors',
      detMs: 19.5, vlm2bMs: 1200, vlm8bMs: 2800,
      note: 'Real measured baseline: 19.5 ms RF-DETR v5 FP16, 12 m planar lidar @ 0.19 m, no GNSS, Wi-Fi hotspot.'
    },
    beast: {
      name: 'UGV Beast (Compact 4WD)',
      compute: 'Orin NX 16GB · 25W',
      eyeM: 0.35, speed: 0.9, baseW: 42, battWh: 380, baseDet: 0.58, kerbSafe: 0.25, terrain: 'Compact outdoor / gravel',
      detMs: 24.0, vlm2bMs: 1250, vlm8bMs: 3600,
      note: 'Low 0.35 m mast hurts far seated recall unless paired with 768 px tiling or mast extension.'
    },
    go2: {
      name: 'Unitree Go2 Pro (Quadruped)',
      compute: 'Orin NX + 4D LiDAR · 35W',
      eyeM: 0.55, speed: 1.5, baseW: 95, battWh: 360, baseDet: 0.72, kerbSafe: 0.88, terrain: 'Stairs, kerbs, wet grass',
      detMs: 22.0, vlm2bMs: 1200, vlm8bMs: 3200,
      note: 'Solves kerb & stair barriers effortlessly; higher locomotion power halves endurance vs wheeled rovers.'
    },
    roverNext: {
      name: 'UBR Rover Next (Thor T4000)',
      compute: 'Jetson Thor T4000 · 64GB · 40–70W',
      eyeM: 0.95, speed: 1.4, baseW: 72, battWh: 960, baseDet: 0.84, kerbSafe: 0.62, terrain: 'Industrial yard & perimeter',
      detMs: 8.5, vlm2bMs: 780, vlm8bMs: 1350,
      note: '273 GB/s bandwidth enables ~0.8 s Cosmos-Reason2-2B/4B confirmation + 0.95 m eye height eliminates far-box collapse.'
    },
    humanoid: {
      name: 'Humanoid "Jorge" (Thor T5000)',
      compute: 'Jetson Thor T5000 · 128GB · 90W',
      eyeM: 1.55, speed: 1.1, baseW: 240, battWh: 1100, baseDet: 0.90, kerbSafe: 0.92, terrain: 'Doors, gates, stairs, indoor/yard',
      detMs: 6.2, vlm2bMs: 650, vlm8bMs: 1100,
      note: 'Human eye height (1.55 m) + 128 GB runs perception + Cosmos-Reason2-8B + GR00T N1.6 VLA concurrently.'
    },
    fixedDrone: {
      name: 'Fixed Mast / Patrol Drone',
      compute: 'Orin NX / Nano Super · 15W',
      eyeM: 4.5, speed: 4.0, baseW: 38, battWh: 260, baseDet: 0.88, kerbSafe: 0.98, terrain: 'Aerial / elevated vantage (SORA 2.5)',
      detMs: 26.0, vlm2bMs: 1500, vlm8bMs: 4200,
      note: 'Zero ground friction & top-down coverage; drones face SORA 2.5 rules (Jan 2027) and short flight duration.'
    }
  };

  const wbState = {
    platform: 'ugv001',
    condition: 'day',
    fleet: 2,
    confirm: 'kofn',
    sensors: {
      mics: true,
      lidar3d: false,
      radar: false,
      thermal: false,
      rgb768: false,
      gnss: false,
      selfMask: true
    }
  };

  function computeTradeoffs(cfg) {
    const p = PLATFORMS[cfg.platform];
    const s = cfg.sensors;
    const cond = cfg.condition;

    // Detection score (0..0.99)
    let det = p.baseDet;
    if (s.rgb768) det += 0.08;
    if (s.mics) det += (cond === 'night' || cond === 'rain') ? 0.11 : 0.06;
    if (s.thermal) det += (cond === 'night' ? 0.20 : cond === 'rain' ? 0.09 : 0.03);
    if (s.radar) det += (cond === 'rain' ? 0.16 : 0.05);
    if (s.lidar3d) det += 0.04;
    if (cond === 'night') det -= (s.thermal ? 0.02 : 0.22);
    if (cond === 'rain') det -= (s.radar ? 0.04 : 0.18);
    if (cond === 'open' && !s.lidar3d && !s.gnss) det -= 0.10;
    if (cond === 'jammed' && !s.lidar3d) det -= 0.06;
    // Fleet coverage bonus (diminishing returns)
    det += Math.min(0.11, (cfg.fleet - 1) * 0.035);
    det = clamp(det, 0.22, 0.98);

    // False alarms per hour per robot -> operator alerts per 8h shift
    let faPerH = s.selfMask ? 1.8 : 9.4; // raw tyre + ego-motion storm without self_mask
    if (s.mics) faPerH += (cond === 'rain' ? 1.4 : 0.65); // MUSAN unseen noise penalty
    if (s.thermal) faPerH -= 0.25;
    if (s.radar) faPerH -= 0.20;
    if (cfg.confirm === 'kofn') faPerH *= 0.34;
    else if (cfg.confirm === 'vlm2b') faPerH *= 0.11;
    else if (cfg.confirm === 'vlm8b') faPerH *= 0.06;
    faPerH = Math.max(0.05, faPerH);
    const alertsPerShift = faPerH * 8 * cfg.fleet;

    // Frame latency & power
    let ms = p.detMs * (s.rgb768 ? 1.48 : 1.0) + (s.mics ? 4.2 : 0) + (s.thermal ? 5.5 : 0);
    let extraW = (s.mics ? 2 : 0) + (s.lidar3d ? 12 : 4) + (s.radar ? 6 : 0) + (s.thermal ? 4 : 0) + (s.gnss ? 3 : 0);
    let vlmMs = 0;
    if (cfg.confirm === 'vlm2b') { vlmMs = p.vlm2bMs; extraW += 12; }
    else if (cfg.confirm === 'vlm8b') { vlmMs = p.vlm8bMs; extraW += 22; }
    const totalW = p.baseW + extraW;
    const enduranceH = p.battWh / totalW;

    // Navigation & localisation resilience (0..1)
    let nav = p.kerbSafe * 0.45 + 0.30;
    if (s.lidar3d) nav += 0.22;
    if (s.gnss && cond !== 'jammed') nav += 0.16;
    if (cond === 'open' && !s.lidar3d && !s.gnss) nav -= 0.34; // UGV-001-3 12m open-ground drift
    if (cond === 'jammed' && !s.lidar3d) nav -= 0.16;
    if (cond === 'rain' && !s.radar) nav -= 0.08;
    nav = clamp(nav, 0.15, 0.97);

    // Operator comfort (inverse of alert fatigue, 0..1)
    const opLoadScore = clamp(1 - Math.log10(1 + alertsPerShift) / 2.2, 0.08, 0.98);
    // Compute headroom vs 10 Hz (100 ms) budget
    const computeScore = clamp(1 - (ms / 110), 0.15, 0.98);
    // Endurance score (vs 12h target)
    const enduranceScore = clamp(enduranceH / 12, 0.15, 0.98);

    const warnings = [];
    if (!s.selfMask) warnings.push('Own front-left tyre & ego-motion unmasked → expect severe false-positive storm.');
    if (cond === 'open' && !s.lidar3d && !s.gnss) warnings.push('Open ground > 12 m without 3D LiDAR or GNSS → UGV-001-3 planar lidar drifts on wheels/gyro.');
    if (cond === 'night' && !s.thermal && !s.mics) warnings.push('Night patrol with RGB only → severe recall drop on unlit perimeters.');
    if (cond === 'rain' && !s.radar) warnings.push('Rain/fog degrades RGB + LiDAR and raises mic false alarms; 77 GHz radar keeps range.');
    if (cfg.confirm === 'vlm8b' && (cfg.platform === 'ugv001' || cfg.platform === 'beast' || cfg.platform === 'fixedDrone')) warnings.push('8B VLM decode exceeds tight edge memory/latency budget on Orin NX/SM87; prefer 2–4B NVFP4/INT4.');
    if (p.eyeM < 0.5 && !s.rgb768) warnings.push('Low camera eye height (< 0.5 m) at 640 px risks the far seated-person recall cliff (< 25% frame height).');

    return {
      det, faPerH, alertsPerShift, ms, vlmMs, totalW, enduranceH, nav,
      axes: [det, opLoadScore, nav, computeScore, enduranceScore],
      warnings
    };
  }

  function renderWorkbench() {
    const host = document.getElementById('intel-workbench');
    if (!host) return;
    const cur = computeTradeoffs(wbState);
    const base = computeTradeoffs({
      platform: 'ugv001', condition: wbState.condition, fleet: wbState.fleet, confirm: 'raw',
      sensors: { mics: false, lidar3d: false, radar: false, thermal: false, rgb768: false, gnss: false, selfMask: false }
    });
    const p = PLATFORMS[wbState.platform];

    const axisLabels = ['Detection', 'Low Op Load', 'Nav Safety', 'Compute', 'Endurance'];
    const cx = 190, cy = 128, rad = 78;
    const poly = vals => vals.map((v, i) => {
      const a = -Math.PI / 2 + (i * 2 * Math.PI) / vals.length;
      return `${(cx + Math.cos(a) * rad * v).toFixed(1)},${(cy + Math.sin(a) * rad * v).toFixed(1)}`;
    }).join(' ');

    const sensorDefs = [
      ['selfMask', 'Self-mask + order-aware', 'FIELD fix'],
      ['mics', '4-mic SELD array (8.4° DoA)', 'SIM'],
      ['lidar3d', '3D LiDAR (40 m vs 12 m 2D)', 'HW'],
      ['radar', '77 GHz all-weather radar', 'HW'],
      ['thermal', 'LWIR thermal camera', 'HW'],
      ['rgb768', '768 px / tiled RGB optics', 'SIM'],
      ['gnss', 'GNSS + RTK positioning', 'HW']
    ];
    const condDefs = [
      ['day', 'Day clear'],
      ['night', 'Dusk / night'],
      ['rain', 'Rain / fog'],
      ['open', 'Open ground > 12 m'],
      ['jammed', 'GPS & RF jammed']
    ];
    const confirmDefs = [
      ['raw', 'Raw 1-of-1 (no filter)'],
      ['kofn', 'Tracker 2-of-3 (K-of-N)'],
      ['vlm2b', '+ VLM 2–4B confirm-only'],
      ['vlm8b', '+ VLM 8B (Thor class)']
    ];

    host.innerHTML = `
      <div class="ir-sec-head">
        <div>
          <span class="eyebrow"><i></i> Interactive Trade-Off Explorer · Hardware × Sensors × Models × Fleet</span>
          <h2>Explore the trade-offs before buying hardware or training</h2>
        </div>
        <p class="ir-sec-note">Compare robot platforms (wheeled, quadruped, humanoid, drone), sensor combinations (with/without mics, 3D lidar, radar, thermal), and VLM confirmation tiers against the unmasked UGV-001-3 baseline. Modelled from measured bench/field anchors + SIM assumptions.</p>
      </div>
      <div class="ir-wb-grid">
        <div class="ir-wb-controls">
          <div class="ir-ctrl-group">
            <span class="ir-ctrl-label">1 · Robot platform &amp; compute</span>
            <div class="ir-pill-row">${Object.entries(PLATFORMS).map(([id, pl]) => `
              <button type="button" class="ir-chip" data-wb-plat="${id}" aria-pressed="${wbState.platform === id}">
                <b>${esc(pl.name)}</b><small>${esc(pl.compute)} · eye ${pl.eyeM} m</small>
              </button>`).join('')}
            </div>
          </div>
          <div class="ir-ctrl-group">
            <span class="ir-ctrl-label">2 · Sensor stack (toggle with / without)</span>
            <div class="ir-toggle-grid">${sensorDefs.map(([k, lbl, tagTxt]) => `
              <button type="button" class="ir-sensor-btn" data-wb-sensor="${k}" aria-pressed="${wbState.sensors[k]}">
                <span class="ir-dot"></span><span>${esc(lbl)}</span><em>${tagTxt}</em>
              </button>`).join('')}
            </div>
          </div>
          <div class="ir-ctrl-duo">
            <div class="ir-ctrl-group">
              <span class="ir-ctrl-label">3 · Confirmation &amp; L3 reasoning</span>
              <div class="ir-stack-btns">${confirmDefs.map(([k, lbl]) => `
                <button type="button" class="ir-mini-btn" data-wb-confirm="${k}" aria-pressed="${wbState.confirm === k}">${esc(lbl)}</button>`).join('')}
              </div>
            </div>
            <div class="ir-ctrl-group">
              <span class="ir-ctrl-label">4 · Environment &amp; fleet (${wbState.fleet} robot${wbState.fleet > 1 ? 's' : ''})</span>
              <div class="ir-stack-btns">${condDefs.map(([k, lbl]) => `
                <button type="button" class="ir-mini-btn" data-wb-cond="${k}" aria-pressed="${wbState.condition === k}">${esc(lbl)}</button>`).join('')}
              </div>
              <label class="ir-slider-row"><span>Fleet size</span><input type="range" min="1" max="5" step="1" value="${wbState.fleet}" data-wb-fleet><strong>${wbState.fleet}</strong></label>
            </div>
          </div>
        </div>
        <div class="ir-wb-output">
          <div class="ir-wb-plat-note">${tag('ASSUMED')} ${tag('EDGE')} <strong>${esc(p.name)}</strong> — ${esc(p.note)}</div>
          <div class="ir-wb-gauges">
            <div><small>Effective detection</small><strong>${(cur.det * 100).toFixed(0)}%</strong><span>baseline ${(base.det * 100).toFixed(0)}%</span></div>
            <div><small>Operator alerts / 8h shift</small><strong class="${cur.alertsPerShift > 30 ? 'ir-warn-num' : ''}">${cur.alertsPerShift.toFixed(1)}</strong><span>${cur.faPerH.toFixed(2)} FA/h/bot (vs ${base.faPerH.toFixed(1)})</span></div>
            <div><small>Per-frame + VLM budget</small><strong>${cur.ms.toFixed(1)} ms</strong><span>${cur.vlmMs ? `+ ${(cur.vlmMs / 1000).toFixed(2)}s event VLM` : 'Detector only (no L3 VLM)'}</span></div>
            <div><small>Power &amp; endurance</small><strong>${cur.enduranceH.toFixed(1)} h</strong><span>${cur.totalW} W avg · ${p.battWh} Wh</span></div>
          </div>
          <div class="ir-wb-visuals">
            <svg viewBox="0 0 380 278" role="img" aria-label="Five-axis capability envelope comparing selected configuration to baseline UGV-001-3">
              ${[0.25, 0.5, 0.75, 1].map(r => `<polygon points="${poly([r, r, r, r, r])}" fill="none" stroke="var(--line)" stroke-width="1"/>`).join('')}
              ${axisLabels.map((lbl, i) => {
                const a = -Math.PI / 2 + (i * 2 * Math.PI) / axisLabels.length;
                const x2 = cx + Math.cos(a) * rad, y2 = cy + Math.sin(a) * rad;
                const lx = cx + Math.cos(a) * (rad + 26), ly = cy + Math.sin(a) * (rad + 20);
                const anchor = Math.cos(a) > 0.25 ? 'start' : Math.cos(a) < -0.25 ? 'end' : 'middle';
                return `<line x1="${cx}" y1="${cy}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="var(--line)"/><text x="${lx.toFixed(1)}" y="${(ly + 3).toFixed(1)}" text-anchor="${anchor}" style="font-size:10.5px;fill:var(--mut)">${lbl}</text>`;
              }).join('')}
              <polygon points="${poly(base.axes)}" fill="var(--accent)" fill-opacity="0.10" stroke="var(--accent)" stroke-dasharray="4 3" stroke-width="1.5"/>
              <polygon points="${poly(cur.axes)}" fill="var(--plot)" fill-opacity="0.22" stroke="var(--plot)" stroke-width="2.2"/>
              <g transform="translate(18,252)">
                <rect x="0" y="-7" width="14" height="3" fill="var(--plot)"/><text x="20" y="-3" style="font-size:10.5px;fill:var(--ink)">Selected stack</text>
                <rect x="148" y="-7" width="14" height="3" fill="var(--accent)"/><text x="168" y="-3" style="font-size:10.5px;fill:var(--mut)">Unmasked UGV-001-3</text>
              </g>
            </svg>
            <div class="ir-wb-diag">
              <div class="ir-diag-title">Operator alert load reduction (alerts / 8h shift)</div>
              <div class="ir-bar-pair">
                <span>Unmasked baseline</span>
                <div class="ir-track"><i style="width:100%;background:var(--accent)"></i></div>
                <b>${base.alertsPerShift.toFixed(0)}</b>
              </div>
              <div class="ir-bar-pair">
                <span>Selected stack</span>
                <div class="ir-track"><i style="width:${clamp((cur.alertsPerShift / Math.max(1, base.alertsPerShift)) * 100, 3, 100).toFixed(1)}%;background:var(--plot)"></i></div>
                <b>${cur.alertsPerShift.toFixed(1)}</b>
              </div>
              <div class="ir-warnings">
                ${cur.warnings.length
                  ? cur.warnings.map(w => `<p class="ir-warn-item">▲ ${esc(w)}</p>`).join('')
                  : '<p class="ir-ok-item">✓ Balanced stack for this condition: no critical single-sensor blind spots flagged.</p>'}
              </div>
            </div>
          </div>
        </div>
      </div>`;

    host.querySelectorAll('[data-wb-plat]').forEach(b => b.addEventListener('click', () => { wbState.platform = b.dataset.wbPlat; renderWorkbench(); }));
    host.querySelectorAll('[data-wb-sensor]').forEach(b => b.addEventListener('click', () => { wbState.sensors[b.dataset.wbSensor] = !wbState.sensors[b.dataset.wbSensor]; renderWorkbench(); }));
    host.querySelectorAll('[data-wb-confirm]').forEach(b => b.addEventListener('click', () => { wbState.confirm = b.dataset.wbConfirm; renderWorkbench(); }));
    host.querySelectorAll('[data-wb-cond]').forEach(b => b.addEventListener('click', () => { wbState.condition = b.dataset.wbCond; renderWorkbench(); }));
    host.querySelector('[data-wb-fleet]')?.addEventListener('input', e => { wbState.fleet = Number(e.target.value); renderWorkbench(); });
  }

  /* ==================== 4. MODEL ARCHITECTURES, DGX PIPELINE & SIM REALISM ==================== */
  let modelFilter = 'all';

  const MODELS = [
    {
      cat: 'seeing', name: 'RF-DETR Small 640 (v5, 10-class)', lane: 'EDGE',
      metric: '19.5 ms Orin FP16 · 130/130 twin <15m',
      arch: 'DINOv2-backed DETR · 62.8 MB TensorRT FP16 plan · plain resize 640×640',
      detail: 'Deployed incumbent on ugv-a (0.25 FA/round vs v3 1.23; warehouse box recall 0.562 vs 0.305; 8,148 COCO rehearsal images). Exact 10 classes: person, person_lying, backpack, handbag, suitcase, dog, car, truck, box, object.'
    },
    {
      cat: 'seeing', name: 'RF-DETR v8 (768 px, 7-class)', lane: 'SIM',
      metric: '0.9416 mAP50 (CI 0.910–0.972)',
      arch: 'Higher-res synthetic patrol detector · 304-frame frozen test set c403da4a0ba1',
      detail: 'Strongest synthetic headline accuracy (+1.8 pts over v7 0.9234) and better small-object reach, but target Jetson Orin latency/thermals at 768 px are not yet measured.'
    },
    {
      cat: 'seeing', name: 'RF-DETR v6 Candidate (640 px, 10-class)', lane: 'SIM',
      metric: '0.689 mAP50 · 40% COCO 2017 mix',
      arch: 'Matches UBR 10-class schema · strict scene-disjoint audit & ONNX parity gate',
      detail: 'Weakest classes are dog (0.104 AP, 0/7 recall) and handbag (0.226 AP). Release gate stays BLOCKED until paired human-labelled native UBR clips beat v5.'
    },
    {
      cat: 'hearing', name: 'SELD CRNN (4-Mic Acoustic Array)', lane: 'SIM',
      metric: '8.4° median DoA · vs 12.6° SRP-PHAT',
      arch: 'Log-mel + GCC-PHAT convolutional-recurrent DoA & event classifier',
      detail: 'Trained on FSD50K CC0/CC-BY range-fetched clips + procedural site beds. Strictly held-out MUSAN stress test exposes a 2–3× SIM-to-unseen-noise false-alarm gap (val 1.0/h vs test 3.25/h).'
    },
    {
      cat: 'reasoning', name: 'Cosmos-Reason2-2B / 8B & Qwen3-VL', lane: 'EDGE',
      metric: '73–151 tok/s Thor · 55–99 tok/s Orin',
      arch: 'TensorRT Edge-LLM NVFP4 (Thor) / INT4 AWQ (Orin) · confirm-only L3 verifier',
      detail: '+27–33 pts over base Qwen3-VL on Smart Spaces / Warehouse AI. Produces ~60-token structured JSON alert verdicts in ~0.8 s on Thor T4000 (~1.2 s AGX Orin). Keep safety guardrails intact per NVIDIA Open Model License.'
    },
    {
      cat: 'navigation', name: 'Route-Cost Ridge+Poisson & Motion GRU', lane: 'DGX',
      metric: 'TartanDrive pretrain + 3-lap lab benchmark',
      arch: 'Classical costmap + learned edge cost + causal camera-odom GRU',
      detail: 'Pretrained on Hugging Face apairo-robotics/tartandrive_offroad (LeRobot format) for offline UBR transfer; 3-lap lab timing benchmark checks speed, turn, and dwell realism.'
    },
    {
      cat: 'patrol', name: 'Patrol Policy (Loop+Alerts / BC / PPO)', lane: 'SIM',
      metric: '+26 pts over rule · 5,760 episodes',
      arch: '6 seeded curriculum families (3× failure replay) + provisional site engrams',
      detail: 'Tests unseen layouts, 2h rain/wind, blind camera faults, 2h comms loss, distraction lures, and 3-rover single-dock battery handovers. L0 safety controller always stays non-learned.'
    },
    {
      cat: 'reasoning', name: 'GR00T N1.6 / Cosmos 3 Roadmap', lane: 'ASSUMED',
      metric: 'Humanoid loco-manipulation & omnimodal MoT',
      arch: '3B SigLIP2 + 32-layer DiT (GR00T N1.6) · Cosmos 3 Nano 16B / Super 64B',
      detail: 'Targeted for humanoid "Jorge" (Thor T5000 128 GB) to open gates/doors. Note: GR00T-N1.6-3B carries NVIDIA-OneWay-Noncommercial-License; commercial deployment requires license clearance.'
    }
  ];

  const DGX_STAGES = [
    ['01', 'Render Twin', 'Three.js headless RGB/thermal/lidar · scene-disjoint seeds'],
    ['02', 'Audit & Decontam', 'dataset_audit.py · SHA-256 manifest & split checks'],
    ['03', 'Public Mix', 'COCO 2017 (v6) · FSD50K (audio) · TartanDrive (motion)'],
    ['04', 'DGX Train', 'RF-DETR / SELD CRNN / Nav / Patrol PPO on Spark GB10'],
    ['05', 'Frozen Eval', 'eval_detector.py + fog/rain/glare + MUSAN unseen stress'],
    ['06', 'ONNX Parity', 'Exact CPU/GPU box match on frozen split (gate-blocking)'],
    ['07', 'Jetson TRT FP16', 'On-target trtexec build (ubr-robot-1 19.5 ms v5 bench)'],
    ['08', 'Sign & Attest', 'Ed25519 signed manifest + SHA-256 data card'],
    ['09', 'Hub Publish', 'Compact JSON cards & metrics → Cloudflare Worker + D1']
  ];

  function renderModelsAndSim() {
    const host = document.getElementById('intel-models-sim');
    if (!host) return;
    const cats = [
      ['all', 'All architectures (8)'],
      ['seeing', 'Seeing'],
      ['hearing', 'Hearing'],
      ['reasoning', 'Reasoning (VLM/VLA)'],
      ['navigation', 'Navigation & Motion'],
      ['patrol', 'Patrol & Memory']
    ];
    const shown = modelFilter === 'all' ? MODELS : MODELS.filter(m => m.cat === modelFilter);

    host.innerHTML = `
      <div class="ir-sec-head">
        <div>
          <span class="eyebrow"><i></i> Model Architectures, DGX Training Steps &amp; Simulation Realism</span>
          <h2>Every model family, training stage, and sim-to-real boundary</h2>
        </div>
        <p class="ir-sec-note">From deployed 19.5 ms TensorRT detectors on Orin to DGX Spark training loops and the roadmap to Isaac Sim 6.2 + NuRec 3DGS + Cosmos 3.</p>
      </div>
      <div class="ir-tabs" role="tablist" aria-label="Filter model architectures">
        ${cats.map(([id, lbl]) => `<button type="button" role="tab" data-mfilter="${id}" aria-selected="${modelFilter === id}">${esc(lbl)}</button>`).join('')}
      </div>
      <div class="ir-model-grid">${shown.map(m => `
        <article class="ir-model-card">
          <div class="ir-model-top">${tag(m.lane)}<span class="ir-model-cat">${esc(m.cat.toUpperCase())}</span></div>
          <h3>${esc(m.name)}</h3>
          <div class="ir-model-metric">${esc(m.metric)}</div>
          <p class="ir-model-arch">${esc(m.arch)}</p>
          <p class="ir-model-detail">${esc(m.detail)}</p>
        </article>`).join('')}
      </div>
      <div class="ir-subhead"><span>DGX Spark GB10 training loop</span><h3>Nine gated steps from twin capture to signed hub card</h3></div>
      <div class="ir-stepper">${DGX_STAGES.map(([n, t, d]) => `
        <div class="ir-step"><span>${n}</span><b>${esc(t)}</b><p>${esc(d)}</p></div>`).join('')}
      </div>
      <div class="ir-subhead"><span>Simulation realism &amp; upgrade path</span><h3>Where today’s Three.js twin works — and where physical reality breaks it</h3></div>
      <div class="ir-sim-grid">
        <article class="ir-sim-card">
          <div class="ir-model-top">${tag('SIM')}<span>Today · Browser Three.js Twin (/sim/)</span></div>
          <h4>Fast, deterministic, zero-install procedural training</h4>
          <ul>
            <li>Generates exact bounding boxes across 5+ site layouts, camera heights, and weather corruptions (fog, rain, glare) overnight on one DGX.</li>
            <li>Runs 5,760 matched patrol episodes across 40 sites to prove strategy &amp; fleet-size physics before building hardware.</li>
            <li><strong>Known realism gaps:</strong> no lens smudges (caused 30 mm lidar halts on UGV-001), no chassis self-occlusion (missed own-tyre FP storm), no kerb/drop physics in 2D planar lidar, and synthetic audio beds understate unseen noise FAs by 2–3×.</li>
          </ul>
        </article>
        <article class="ir-sim-card">
          <div class="ir-model-top">${tag('DGX')}<span>Next · Isaac Sim 6.2 + Newton 1.6.1 + NuRec 3DGS + Cosmos Transfer</span></div>
          <h4>Photorealistic site twins from real walks &amp; RTX sensors</h4>
          <ul>
            <li>Real site photos/LiDAR → COLMAP/3DGRUT → <strong>NuRec USDZ Gaussian-splat twin</strong> loaded in Isaac Sim 6.2 (DGX Spark / RTX PRO 6000; requires RT cores — A100/H100 unsupported).</li>
            <li><strong>Isaac Lab 3.0 + Newton</strong> enables kit-less MuJoCo-Warp locomotion &amp; quadruped/humanoid physics with <code>isaaclab_ppisp</code> camera ISP fidelity.</li>
            <li><strong>Cosmos Transfer / Cosmos 3</strong> adds photorealistic dusk, rain &amp; shadow shift. <strong>Honest caveats:</strong> Isaac Sim 6.0/6.1 RTX LiDAR multi-echo <code>echoId</code> is broken (always 0), and Motion BVH adds heavy VRAM cost.</li>
          </ul>
        </article>
      </div>`;

    host.querySelectorAll('[data-mfilter]').forEach(b => b.addEventListener('click', () => {
      modelFilter = b.dataset.mfilter;
      renderModelsAndSim();
    }));
  }

  /* ==================== 5. DATASETS, HUGGING FACE & CLOUDFLARE ARCHITECTURE ==================== */
  const DATASETS = [
    { name: 'COCO 2017 (train + val2017)', src: 'REAL-PUBLIC', use: 'RF-DETR v5 (8,148 img) & v6 (40% share) rehearsal to stop catastrophic forgetting on person/bag/dog/car/truck. val2017 strictly untouched.', lic: 'CC BY 4.0 / Flickr' },
    { name: 'FSD50K (Zenodo 4060432)', src: 'REAL-PUBLIC', use: 'Range-fetched CC0/CC-BY audio clips for 8 event classes, 8 background beds & confusable machinery/animal hard negatives.', lic: 'CC0 / CC-BY' },
    { name: 'MUSAN (OpenSLR SLR17)', src: 'REAL-PUBLIC', use: 'Strictly held-out TEST-ONLY noise & music stress corpus (enforced by unit test). Exposes 2–3× unseen-noise FA gap.', lic: 'CC BY 4.0' },
    { name: 'HF: apairo-robotics/tartandrive_offroad', src: 'REAL-PUBLIC', use: 'LeRobot off-road front-camera + odometry sequences (rev 33671548) pretraining FSP Motion GRU before offline UBR transfer.', lic: 'HF Public' },
    { name: 'HF: nvidia/Cosmos-Reason2-{2B,8B}', src: 'EDGE', use: 'Physical-AI VLM backbones post-trained on Smart Spaces, Metropolis & AV collision data for confirm-only event reasoning.', lic: 'NVIDIA Open Model' },
    { name: 'HF: nvidia/GR00T-N1.6-3B', src: 'ASSUMED', use: 'Unitree G1 & bimanual VLA foundation reference for humanoid gate/door manipulation roadmap.', lic: 'Non-Commercial (!)' },
    { name: 'FSP Procedural Site Twins', src: 'SIM', use: 'Scene-disjoint Three.js synthetic captures with exact 10-class labels, lying persons, weather corruptions & patrol episodes.', lic: 'FSP Internal' },
    { name: 'UBR Field Bundles (0027 + UGV-001-3)', src: 'FIELD', use: 'Local-only 77-min patrol + 11-min e-stop logs for offline replay, self-mask QA & 3-lap timing. Zero raw bytes uploaded.', lic: 'Private / Owner-Only' }
  ];

  function renderInfra() {
    const host = document.getElementById('intel-infra');
    if (!host) return;
    host.innerHTML = `
      <div class="ir-sec-head">
        <div>
          <span class="eyebrow"><i></i> Data Lineage &amp; Edge-to-Cloud Architecture</span>
          <h2>Hugging Face datasets, open corpora &amp; Cloudflare integration</h2>
        </div>
        <p class="ir-sec-note">The tests go to the data: raw rover video, audio and ROS bags stay on owner machines; Cloudflare Workers + D1 store only compact signed cards, SHA-256 hashes, metrics and heartbeats.</p>
      </div>
      <div class="ir-ds-grid">${DATASETS.map(d => `
        <article class="ir-ds-card">
          <div class="ir-model-top">${tag(d.src)}<span class="ir-ds-lic">${esc(d.lic)}</span></div>
          <h4>${esc(d.name)}</h4>
          <p>${esc(d.use)}</p>
        </article>`).join('')}
      </div>
      <div class="ir-subhead"><span>Cloudflare Workers + D1 + DGX architecture</span><h3>Three-zone privacy &amp; deployment topology</h3></div>
      <div class="ir-arch-zones">
        <article class="ir-zone">
          <div class="ir-zone-kicker">Zone 1 · Rover edge (owner site)</div>
          <h4>UBR Rovers &amp; Fleet</h4>
          <ul>
            <li>Orin SM87 (19.5 ms v5) / Jetson Thor T4000–T5000</li>
            <li>Read-only shadow observer (zero ROS motion commands)</li>
            <li>L0 safety stop &amp; geofence strictly outside learned models</li>
            <li>Black-box MKV, LiDAR point clouds &amp; IMU stay local</li>
          </ul>
          <div class="ir-zone-foot"><strong>Privacy wall:</strong> zero raw video/audio leaves site; verified via <code>CLOSED/ARRIVED</code> + SHA-256</div>
        </article>
        <div class="ir-zone-link" aria-hidden="true"><span>Tailscale<br>local sync</span><b>→</b></div>
        <article class="ir-zone">
          <div class="ir-zone-kicker ir-k-mint">Zone 2 · Owner DGX cluster</div>
          <h4>DGX Spark GB10 (121 GB × 3)</h4>
          <ul>
            <li>Nodes: <code>lw-supercomputer-01</code> · <code>dgx-a</code> · <code>dgx-b</code></li>
            <li>Pulls COCO 2017, FSD50K, MUSAN &amp; HF TartanDrive locally</li>
            <li>Trains RF-DETR, SELD CRNN, Nav &amp; Patrol PPO overnight</li>
            <li>Runs private field replays &amp; Ed25519 manifest signing</li>
          </ul>
          <div class="ir-zone-foot"><strong><code>hj_agent.py</code> · <code>RUNNER_TOKEN</code>:</strong> posts compact JSON cards, metrics, heartbeats &amp; telemetry</div>
        </article>
        <div class="ir-zone-link" aria-hidden="true"><span>HTTPS JSON<br>cards only</span><b>→</b></div>
        <article class="ir-zone ir-zone-cf">
          <div class="ir-zone-kicker ir-k-sig">Zone 3 · Cloudflare edge</div>
          <h4>Worker <code>fsp-ubr</code> + D1</h4>
          <ul>
            <li>Serves static <code>./web</code> + <code>/api/*</code> from one Worker</li>
            <li>Cloudflare D1 <code>hugging-jorge</code> (migrations 0001–0003)</li>
            <li>Strict <code>visibility</code> + <code>FIELD</code> fail-closed SQL boundary</li>
            <li>Zero R2 raw media · <code>/ubr/</code> fail-closed awaiting Access</li>
          </ul>
          <div class="ir-zone-foot"><strong>Workers Builds:</strong> auto-deploys <code>main</code> (<code>npx wrangler deploy</code>); logs 100%, traces 10%</div>
        </article>
      </div>`;
  }

  function renderAll() {
    renderThesis();
    renderAutopsy();
    renderWorkbench();
    renderModelsAndSim();
    renderInfra();
  }

  document.addEventListener('fsp:evidence', ({ detail }) => {
    liveObs = detail;
    renderThesis();
  });

  fetch('/api/field/status', { cache: 'no-store' })
    .then(r => r.ok ? r.json() : null)
    .then(d => { if (d) { liveField = d; renderThesis(); } })
    .catch(() => {});

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', renderAll);
  else renderAll();
})();
