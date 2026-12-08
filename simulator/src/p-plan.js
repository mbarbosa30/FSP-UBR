/* ---------- On-demand planner core: a browser port of fsp_patrol/env.py plus planning ----------
   Pure logic, no DOM, so node tests can load it (simulator/tests/planner.test.js). Every number below mirrors
   fsp_patrol/env.py CFG and carries the same source tag: A = assumed until field data replaces it, R = reported by
   the robot owner, M = measured on a field clip. Everything this file produces is SIM. Protection framing only:
   robots watch fences and key spots, confirm alerts, keep coverage and come home to charge.
   Not everything in CFG is modelled here: terrain/relief, the off-grid station, camera_view/motion/geofence/refusal
   and the audio/telemetry blocks are ported as data (see CFG + NOT_MODELLED) so a plan can name them, but the
   rehearsal itself still runs on flat ground, mains charging, all-way camera views, free turns, no geofence and no
   listening episodes. exportPlan lists exactly what is mirrored and what is not; it no longer claims 'same values'. */
const FPP = (() => {
  const CFG = {
    cell_m: 5, grid: 48, idle_w: 15, battery_wh: 133, charge_w: 150, reserve: .20,
    see_m: 30, key_m: 25, mic_m: 45,
    /* surfaces: [speed m/s, draw W above standing, stuck prob per 100 m] — mirrors fsp_patrol/env.py CFG exactly.
       Total draw while moving is draw + idle_w, as in env.py _edge_cost. */
    surfaces: { asphalt: [1.0, 17, .001], paving: [.8, 20, .003], grass: [.5, 30, .01], tall_grass: [.25, 38, .06], bank: [.3, 41, .08], kerb: [.2, 41, .25], rubble: [.18, 41, .15] },
    /* terrain irregularities (A): level 0 = the original sites; 1 = rough; 2 = very rough. Ported as data only:
       the rehearsal builds one uniform ground surface and never blocks a route mid-shift. */
    terrain: { patches_per_level: 5, scatter_per_level: .025, blocks_per_h: [0, 1.5, 4], block_s: [1200, 3600], detour_s: 90 },
    /* relief (A): fractal hills, mounds and ditches; slope slows, costs energy, raises stuck risk and blocks line of
       sight. Ported as data only: the rehearsal is flat, so no slope, climb-energy or crest-blocked sight. */
    relief: { amp_m: [2.5, 7, 13], mounds_per_level: [2, 5, 9], ditches_per_level: [1, 3, 6], ditch_m: [.8, 2.2],
      mass_kg: 60, eta: .55, max_grade: .42, steep_grade: .18, steep_stuck_per_100m: .06, shake_grade: .14, shake_cam: .85, eye_m: 1, target_m: 1.6 },
    /* an off-grid charging station (A until chosen): null = mains, unlimited. Ported as data only: the rehearsal
       charges from mains, so a station's finite energy and solar top-up are never modelled. */
    station: null,
    terrain_memory: 'imu',   /* 'imu': rough ground is learned by driving it; 'none' never learns; 'oracle' knows it all. Planner: no learning, the map is the ground. */
    sensors: {
      camera: { range: 30, los: true, p: [.85, .45], fa_h: .30, w: 0 },
      mics: { range: 45, los: false, p: [.30, .40], fa_h: 1.00, w: .5 },
      mic1: { range: 22, los: false, p: [.22, .30], fa_h: 2.00, w: .2 },
      radar: { range: 10, los: true, p: [.70, .70], fa_h: .50, w: 1 },
      lidar: { range: 15, los: true, p: [.55, .55], fa_h: .20, w: 0 }
    },
    imu_slip_guard: .5, fa_cost: 1, confirm_s: 120, intruder_rate_per_h: 1, intruder_dwell_s: 900, stuck_recover_s: 1800, max_stale_s: 900,
    horizon_s: 21600, night_from_s: 5400,   /* trainer episode: 6 h, night from 1.5 h in. The planner rehearses 2 h by default (see rehearse); durations below are fractions of the horizon, so H/3 is 2 h at the trainer horizon. */
    ref_fence_m: 880,   /* fence length of the default 48 x 48 site: intruders arrive at intruder_rate_per_h per this much fence (env.REF_FENCE_M) */
    watch_p: .4, refresh_s: 120,   /* env.WATCH_P / REFRESH_S: coverage refresh is gradual in P(detect); a point counts as watched in the gap log once its combined chance passes 0.4 */
    p_det_day: .85, p_det_night: .45, p_mic: .35,   /* flat per-look chances behind sensors.camera.p and sensors.mics.p; kept here so the trainer's top-level names exist in the plan */
    /* simulated telemetry only (fsp_patrol/telemetry.py), all A: a mic array reports a bearing, never audio. Ported as
       data only: the rehearsal has no telemetry stream and no LTE/LoRa link model. */
    telemetry: { doa_sigma_deg: 12, lte_drop_p: .03, lora_recover_p: .4 },
    /* listening (fsp_patrol/listening.py), all ASSUMED: what a 4-mic array adds. Ported as data only: the planner has
       no listening episodes, no audio cues, no sentinel parking and no audio families (see AUDIO_FAMILIES). */
    audio: { p: .6, fa_h: 1, doa_sigma_deg: 12, range_m: { loud: 60, normal: 30, quiet: 12 }, loudness_mix: { loud: .25, normal: .5, quiet: .25 },
      occluded_factor: .7, noise_range: { rain: .7, wind: .6, generator: .8 }, noise_fa: { rain: 1.5, wind: 2, animals: 1.5, generator: 2 },
      false_cue_ttl_s: 180, cam_fov_deg: 110, sentinel_w: 6, sentinel_cam_duty: .25, moving_ear: .6, fog: { camera: .5, lidar: .6 } },
    /* how a robot looks and drives between checkpoints. Ported as data only: the rehearsal keeps the original
       assumptions (camera sees every way, turns free, no waits, anywhere on site, nothing refused). */
    camera_view: { mode: 'all', fov_deg: 110 },
    motion: { turn_dps: null, wait_s: 0 },
    geofence_m: null,
    refusal: { per_km: 0, operator_s: 600 },
    weather: { rain: { camera: .6, lidar: .5, radar: 1, mics: .8 }, wind: { mics_fa: 3, mics: .8 } },
    faults: { battery_drain_factor: 2.5, quiet_mics_factor: .2 },
    seg_m: 20, node_step_cells: 3
  };
  /* CFG blocks the rehearsal does NOT model, with the reason each time: exportPlan reports this list so a plan never
     claims the rehearsal covered them. */
  const NOT_MODELLED = {
    terrain: 'rehearsal ground is one uniform surface; no rough patches, no mid-shift route blocks',
    relief: 'rehearsal is flat; no slope, climb energy, stuck risk from grade, or crest-blocked line of sight',
    station: 'rehearsal charges from mains; a finite off-grid station and its solar top-up are not modelled',
    terrain_memory: 'no learning: the rehearsal treats the map as the ground (trainer default is imu)',
    audio: 'no listening episodes: no audio cues, bearing slews, sentinel parking or audio families',
    telemetry: 'no telemetry stream and no LTE/LoRa link model',
    camera_view: 'rehearsal camera sees every way at each stop (mode all); no fov, aimed or round behaviour',
    motion: 'rehearsal turns are free and there is no wait after a turn or a move',
    geofence_m: 'rehearsal rovers drive anywhere on site; no dock-centred box',
    refusal: 'rehearsal robots never refuse a move; no operator restart',
    mic1: 'no kit uses the single microphone; kits use the 4-mic array (mics) or no microphones',
    fa_cost: 'false alerts are counted, not costed: no operator-time cost in the rehearsal score'
  };
  const CFG_MIRRORED = ['cell_m', 'grid', 'idle_w', 'battery_wh', 'charge_w', 'reserve', 'see_m', 'key_m', 'mic_m', 'surfaces', 'sensors.camera', 'sensors.mics', 'sensors.radar', 'sensors.lidar', 'imu_slip_guard', 'confirm_s', 'intruder_rate_per_h', 'intruder_dwell_s', 'stuck_recover_s', 'max_stale_s', 'horizon_s', 'night_from_s', 'ref_fence_m', 'watch_p', 'refresh_s', 'p_det_day', 'p_det_night', 'p_mic', 'weather', 'faults'];
  /* where each value comes from; the trainer reads the same keys (fsp_patrol/env.py CFG) */
  const SOURCES = {
    'surfaces.*.speed': 'R planning 1.0 m/s on asphalt; M 0.22 m/s median on rough test ground; others A',
    'surfaces.*.draw_w and stuck risk': 'R: UBR rough-ground runs, 4 Dec (fsp_patrol/env.py CFG)', battery_wh: 'R: two 6 Ah 3S packs in parallel, 133 Wh (fsp_patrol/env.py CFG; fsp_patrol/specs.py sweep base)', charge_w: 'A', idle_w: 'A', reserve: 'A',
    'sensors.*': 'A (range, line of sight, detection per look, false alarms per hour, extra W)', see_m: 'A', key_m: 'A', mic_m: 'A',
    terrain: 'A, ported as data only (see NOT_MODELLED)', relief: 'A, ported as data only (see NOT_MODELLED)', station: 'A, ported as data only (see NOT_MODELLED)',
    terrain_memory: 'A, ported as data only (see NOT_MODELLED)', audio: 'A, ported as data only (see NOT_MODELLED)', telemetry: 'A, ported as data only (see NOT_MODELLED)',
    camera_view: 'A, ported as data only (see NOT_MODELLED)', motion: 'A, ported as data only (see NOT_MODELLED)', geofence_m: 'A, ported as data only (see NOT_MODELLED)',
    refusal: 'A, ported as data only (see NOT_MODELLED)', fa_cost: 'A, counted not costed (see NOT_MODELLED)',
    horizon_s: 'A, trainer episode length; planner rehearses 2 h by default', night_from_s: 'A, night starts 1.5 h into a trainer episode',
    p_det_day: 'A, same value as sensors.camera.p[0]', p_det_night: 'A, same value as sensors.camera.p[1]', p_mic: 'A, flat per-look hearing chance; sensors.mics.p is the per-sensor day/night pair',
    weather: 'A', faults: 'A', intruder_rate_per_h: 'A, per ref_fence_m of fence', intruder_dwell_s: 'A', stuck_recover_s: 'A', max_stale_s: 'A',
    'types.drone.*': 'A, planner only: the patrol trainer has no aerial model yet', 'presets.*.revisit_s': 'A, planner defaults'
  };
  /* robot types: only kits the patrol trainer models, plus the twin's drone as a planner-only responder */
  const TYPES = {
    rover: { name: 'Ground rover', kit: ['camera', 'lidar', 'mics'], role: 'patrol', speed_k: 1, battery_wh: 133, trainer: true,
      what: 'Patrols the fence and key spots, comes home to charge. Camera, lidar, microphone array, IMU slip guard.' },
    overwatch: { name: 'Overwatch rover', kit: ['camera', 'radar', 'lidar', 'mics'], role: 'overwatch', speed_k: 1, battery_wh: 133, trainer: true,
      what: 'Holds the most important key spot and only leaves to charge. Adds short-range radar.' },
    drone: { name: 'Aerial drone', kit: ['camera'], role: 'responder', speed_ms: 8, flight_s: 1800, recharge_s: 3600, see_m: 40, trainer: false,
      what: 'Waits on a dock and flies a first look at unconfirmed alerts. Sees over buildings. Planner only (assumed).' }
  };
  const PRESETS = {
    protect: { name: 'Protect', what: 'Keep it in view almost all the time: an overwatch rover holds it when there is one.', base_s: 120, step_s: 60 },
    watch: { name: 'Watch', what: 'Look at it often: a rover passes by every few minutes.', base_s: 300, step_s: 300 },
    prevent: { name: 'Prevent', what: 'Keep the fence near it fresh, so an approach is seen early.', base_s: 600, step_s: 450 },
    care: { name: 'Care', what: 'Routine check-ins, like a walk past equipment or a loading bay.', base_s: 900, step_s: 900 }
  };
  /* target revisit time for a key spot: shorter for higher importance (A, planner defaults) */
  const revisitS = (preset, imp) => { const p = PRESETS[preset] || PRESETS.watch; return p.base_s + p.step_s * (5 - clampI(imp)); };
  const clampI = v => Math.max(1, Math.min(5, Math.round(+v || 3)));
  /* scenario families: the same names as fsp_patrol/scenarios.py, scaled to the rehearsal length.
     Durations are fractions of the horizon, so they agree with the trainer when the horizon does: rain and comms loss
     last H/3 (2 h of the trainer's 6 h episode), sensor-fault and weather start times are the same fractions of the
     horizon the trainer draws in hours (t0 in [0.5, 3.5] h of 6 h = [1/12, 7/12] of H). The planner rehearses 2 h by
     default, so the same fractions are shorter in wall-clock rehearsal time; that is a rehearsal length, not a
     different scenario. */
  const FAMILIES = {
    unseen_layout: { title: 'Your layout', what: 'Your site as drawn: a layout the patrol policy has never seen, with intruders arriving at the fence about once an hour per 880 m of fence (assumed).' },
    weather: { title: 'Weather degradation', what: 'Rain for a third of the shift lowers camera and lidar detection; gusty wind raises microphone false alarms.' },
    sensor_fault: { title: 'Sensor fault', what: 'One robot\'s camera goes blind and another\'s battery drains 2.5x faster than expected.' },
    comms_loss: { title: 'Comms loss', what: 'For a third of the shift an alert reaches the other robots only if its message gets through.' },
    distraction: { title: 'Distraction', what: 'A loud cue on the fence farthest from the most important key spot while someone quietly approaches that spot.' },
    low_battery: { title: 'Low-battery handover', what: 'Every robot starts at 30% battery and only one dock works.' }
  };
  const FAMILY_NAMES = Object.keys(FAMILIES);
  /* listening families (fsp_patrol/scenarios.py AUDIO_FAMILIES): the trainer runs these only when the policy listens.
     The planner does NOT run them — it has no listening episodes, audio cues or sentinel parking — so they are listed
     here explicitly as trainer-only instead of being silently missing. familyEvents throws for them. */
  const AUDIO_FAMILIES = {
    behind_wall: { title: 'Behind a wall', what: 'At night someone works on the fence point the cameras see least, behind buildings and internal fences.', planner: 'not implemented: trainer only (fsp_patrol/scenarios.py AUDIO_FAMILIES)' },
    far_hearing: { title: 'Beyond camera range', what: 'Fog for two hours; a loud event (cutting, a bang) on the fence farthest from the docks.', planner: 'not implemented: trainer only (fsp_patrol/scenarios.py AUDIO_FAMILIES)' },
    noisy_night: { title: 'Noisy night', what: 'Rain, gusts, animals and a running generator at night, plus one real intruder.', planner: 'not implemented: trainer only (fsp_patrol/scenarios.py AUDIO_FAMILIES)' },
    mic_fault: { title: 'Microphone fault', what: 'One rover\'s microphones die mid-shift and another\'s bearing is off by 60 degrees.', planner: 'not implemented: trainer only (fsp_patrol/scenarios.py AUDIO_FAMILIES)' },
    multi_source: { title: 'Several sounds at once', what: 'Two intruders on opposite fences at the same moment, and a loud decoy.', planner: 'not implemented: trainer only (fsp_patrol/scenarios.py AUDIO_FAMILIES)' },
    sentinel: { title: 'Listening sentinel', what: 'Rovers start at 35% battery with one far dock; parking still costs 6 W with ears on.', planner: 'not implemented: trainer only (fsp_patrol/scenarios.py AUDIO_FAMILIES)' }
  };
  const AUDIO_NAMES = Object.keys(AUDIO_FAMILIES);
  const LIVE = {
    rain: 'Rain: camera detection x0.6, lidar x0.5, microphones x0.8 for 20 simulated minutes (assumed).',
    wind: 'Gusty wind: microphone false alarms x3 and detection x0.8 for 20 minutes (assumed).',
    camera_blind: 'Sensor fault: the selected robot\'s camera goes blind for the rest of the rehearsal.',
    comms_loss: 'Comms loss: for 20 minutes an alert reaches the other robots only half the time.',
    decoy: 'Distraction cue: a loud sound on the fence farthest from the most important key spot, and a quiet approach to that spot.',
    low_battery: 'Low battery: every robot drops to 30% now; watch them take turns at the docks.'
  };

  /* ---------- small helpers ---------- */
  function rng(seed) {   /* mulberry32 */
    let a = (seed >>> 0) || 1;
    const f = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    f.int = n => Math.floor(f() * n); f.uni = (a0, b0) => a0 + (b0 - a0) * f();
    f.exp = mean => -Math.log(1 - f()) * mean;
    f.poisson = lam => { if (lam <= 0) return 0; if (lam > 30) return Math.max(0, Math.round(lam + Math.sqrt(lam) * Math.sqrt(-2 * Math.log(1 - f())) * Math.cos(6.283185 * f()))); let L = Math.exp(-lam), k = 0, p = 1; do { k++; p *= f(); } while (p > L); return k - 1; };
    return f;
  }
  const hashSeed = (...xs) => xs.reduce((h, x) => { const s = String(x); for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0; return h; }, 2166136261);
  function pointInPoly(x, y, P) {
    let c = false;
    for (let i = 0, j = P.length - 1; i < P.length; j = i++) { const [xi, yi] = P[i], [xj, yj] = P[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c; }
    return c;
  }
  const polyArea = P => Math.abs(P.reduce((s, [x, y], i) => { const [x2, y2] = P[(i + 1) % P.length]; return s + x * y2 - x2 * y; }, 0)) / 2;
  const polyLen = P => P.reduce((s, p, i) => s + Math.hypot(P[(i + 1) % P.length][0] - p[0], P[(i + 1) % P.length][1] - p[1]), 0);
  const median = a => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  const r3 = x => x == null || !isFinite(x) ? null : Math.round(x * 1000) / 1000;
  function wilson(k, n, z = 1.96) {
    if (!n) return null; const p = k / n, d = 1 + z * z / n, c = (p + z * z / (2 * n)) / d, h = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d;
    return [Math.max(0, r3(c - h)), Math.min(1, r3(c + h))];
  }

  /* ---------- site: a plan becomes a grid, a node graph, fence segments, docks and key spots ---------- */
  function rectPoly(W, H, inset = 10) { return [[inset, inset], [W - inset, inset], [W - inset, H - inset], [inset, H - inset]]; }
  function buildSite(plan) {
    const c = CFG, cm = c.cell_m, W = plan.map.width_m, H = plan.map.height_m || W;
    const GX = Math.ceil(W / cm), GY = Math.ceil(H / cm);
    const poly = plan.perimeter && plan.perimeter.length >= 3 ? plan.perimeter : rectPoly(W, H);
    const wall = new Uint8Array(GX * GY); (plan.map.blocked || []).forEach(k => { if (k >= 0 && k < wall.length) wall[k] = 1; });
    const inside = new Uint8Array(GX * GY);
    for (let y = 0; y < GY; y++) for (let x = 0; x < GX; x++) inside[y * GX + x] = pointInPoly((x + .5) * cm, (y + .5) * cm, poly) ? 1 : 0;
    const free = k => inside[k] && !wall[k];
    const cellOf = (x, y) => [Math.min(GX - 1, Math.max(0, Math.floor(x / cm))), Math.min(GY - 1, Math.max(0, Math.floor(y / cm)))];
    /* node spacing: 3 cells (15 m) like the trainer, coarser on big maps so the graph stays under ~900 nodes */
    let step = c.node_step_cells; const area = polyArea(poly) / (cm * cm);
    while (area / (step * step) > 900) step++;
    const nodes = [], idx = new Map();
    for (let y = 1; y < GY; y += step) for (let x = 1; x < GX; x += step) if (free(y * GX + x)) { idx.set(y * GX + x, nodes.length); nodes.push([x, y]); }
    const line = (a, b) => { const n = Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1])) * 2 + 1, out = []; for (let i = 0; i < n; i++) { const t = n === 1 ? 0 : i / (n - 1); out.push([Math.round(a[0] + (b[0] - a[0]) * t), Math.round(a[1] + (b[1] - a[1]) * t)]); } return out; };
    const surf = c.surfaces[plan.ground] || c.surfaces.paving;
    let nbr = nodes.map(() => []), edge = new Map();
    nodes.forEach(([x, y], i) => {
      for (let dy = -step; dy <= step; dy += step) for (let dx = -step; dx <= step; dx += step) {
        if (!dx && !dy) continue; const j = idx.get((y + dy) * GX + x + dx); if (j == null) continue;
        if (line([x, y], [x + dx, y + dy]).some(([a, b]) => !free(b * GX + a)) || line([x + dx, y + dy], [x, y]).some(([a, b]) => !free(b * GX + a))) continue;   /* both ways, so the graph stays symmetric */
        const L = Math.hypot(dx, dy) * cm, t = L / surf[0];
        nbr[i].push(j); edge.set(i * 4096 + j, { t, wh: (surf[1] + c.idle_w) * t / 3600, p_stuck: 1 - Math.pow(1 - surf[2], L / 100), m: L });
      }
    });
    /* keep the largest connected part */
    const comp = new Int32Array(nodes.length).fill(-1); let nc = 0, best = -1, bestN = 0;
    for (let s = 0; s < nodes.length; s++) { if (comp[s] >= 0) continue; let n = 0; const st = [s]; comp[s] = nc; while (st.length) { const u = st.pop(); n++; for (const v of nbr[u]) if (comp[v] < 0) { comp[v] = nc; st.push(v); } } if (n > bestN) { bestN = n; best = nc; } nc++; }
    const keep = []; const remap = new Int32Array(nodes.length).fill(-1); nodes.forEach((_, i) => { if (comp[i] === best) { remap[i] = keep.length; keep.push(i); } });
    const N = keep.map(i => nodes[i]), NB = keep.map(i => nbr[i].map(j => remap[j]).filter(j => j >= 0)), E = new Map();
    keep.forEach((i, a) => nbr[i].forEach(j => { if (remap[j] >= 0) E.set(a * 4096 + remap[j], edge.get(i * 4096 + j)); }));
    /* fence segments: points every 20 m along the perimeter (the trainer uses every 4 cells = 20 m) */
    const segs = [];
    poly.forEach((p, i) => { const q = poly[(i + 1) % poly.length], L = Math.hypot(q[0] - p[0], q[1] - p[1]), n = Math.max(1, Math.round(L / c.seg_m)); for (let k = 0; k < n; k++) segs.push([p[0] + (q[0] - p[0]) * k / n, p[1] + (q[1] - p[1]) * k / n]); });
    const nodeM = N.map(([x, y]) => [(x + .5) * cm, (y + .5) * cm]);
    const losClear = (a, bm) => { const b = cellOf(bm[0], bm[1]); return !line(a, b).some(([x, y]) => (x !== b[0] || y !== b[1]) && wall[y * GX + x]); };
    const vis = (targets, range, los) => N.map((p, i) => targets.map(t => Math.hypot(nodeM[i][0] - t[0], nodeM[i][1] - t[1]) <= range && (!los || losClear(p, t))));
    const keys = (plan.key_spots || []).map((k, i) => ({ id: k.id || 'k' + (i + 1), x: k.x_m, y: k.y_m, preset: PRESETS[k.preset] ? k.preset : 'watch', importance: clampI(k.importance), revisit_s: revisitS(k.preset, k.importance) }));
    const keyPts = keys.map(k => [k.x, k.y]);
    const nearestNode = (x, y) => { let b = 0, bd = Infinity; nodeM.forEach(([a, c2], i) => { const d = (a - x) ** 2 + (c2 - y) ** 2; if (d < bd) { bd = d; b = i; } }); return b; };
    const docks = [...new Set((plan.docks || []).map(d => nearestNode(d.x_m, d.y_m)))];
    const S = {
      W, H, GX, GY, cm, poly, wall, inside, step, nodes: N, nodeM, nbr: NB, edge: E, segs, keys, keyPts, docks, line, nearestNode,
      area_m2: polyArea(poly), perimeter_m: polyLen(poly), ground: plan.ground || 'paving',
      vis_seg: vis(segs, c.see_m, true), vis_key: vis(keyPts, c.key_m, true),
      cover: {}, air_seg: vis(segs, TYPES.drone.see_m, false), air_key: vis(keyPts, TYPES.drone.see_m, false)
    };
    for (const [k, v] of Object.entries(c.sensors)) { S.cover[k] = vis(segs, v.range, v.los); S['coverKey_' + k] = vis(keyPts, v.range, v.los); }
    /* segment weights: a Prevent key spot makes the fence near it count more */
    S.segW = segs.map(([x, y]) => 1 + keys.reduce((w, k) => w + (k.preset === 'prevent' && Math.hypot(k.x - x, k.y - y) < 60 ? k.importance / 2 : 0), 0));
    allPairs(S);
    S.dist_charger = docks.length ? N.map((_, u) => Math.min(...docks.map(d => S.whTo[u * N.length + d]))) : N.map(() => Infinity);
    return S;
  }
  /* all-pairs shortest paths once per site: time cost weighted by stuck risk (like env._path_next), plus Wh */
  function allPairs(S) {
    const n = S.nodes.length; S.n = n; S.cost = new Float64Array(n * n).fill(Infinity); S.whTo = new Float32Array(n * n).fill(Infinity); S.hop = new Int16Array(n * n).fill(-1);
    const heap = []; const push = (d, v) => { heap.push([d, v]); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
    const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
    for (let t = 0; t < n; t++) {   /* reverse Dijkstra into t: hop[u*n+t] = first step from u towards t */
      const base = t; S.cost[t * n + t] = 0; S.whTo[t * n + t] = 0; S.hop[t * n + t] = t; heap.length = 0; push(0, t);
      while (heap.length) {
        const [d, v] = pop(); if (d > S.cost[v * n + base]) continue;
        for (const u of S.nbr[v]) {
          const e = S.edge.get(u * 4096 + v); if (!e) continue; const w = e.t * (1 + 20 * e.p_stuck), nd = d + w;
          if (nd < S.cost[u * n + base]) { S.cost[u * n + base] = nd; S.whTo[u * n + base] = S.whTo[v * n + base] + e.wh; S.hop[u * n + base] = v; push(nd, u); }
        }
      }
    }
  }
  function pathNext(S, u, goals) {
    let best = -1, bd = Infinity; for (const g of goals) { const d = S.cost[u * S.n + g]; if (d < bd) { bd = d; best = g; } }
    return best < 0 ? u : best === u ? u : S.hop[u * S.n + best];
  }
  const goalsSeg = (S, g) => { const out = []; for (let i = 0; i < S.n; i++) if (S.vis_seg[i][g]) out.push(i); return out; };
  const goalsKey = (S, k) => { const out = []; for (let i = 0; i < S.n; i++) if (S.vis_key[i][k]) out.push(i); return out.length ? out : [S.nearestNode(S.keys[k].x, S.keys[k].y)]; };

  /* ---------- scenario events, the way fsp_patrol/scenarios.make builds them, scaled to the rehearsal ---------- */
  function familyEvents(S, family, seed, horizon, nRobots) {
    if (AUDIO_FAMILIES[family]) throw new Error('audio family ' + family + ' is trainer-only (fsp_patrol/scenarios.py AUDIO_FAMILIES): the planner has no listening episodes');
    const r = rng(hashSeed('fam', family, seed)), H = horizon, t0 = r.uni(1 / 12, 7 / 12) * H, out = { events: [], start_bat: 1, docks: null };
    if (family === 'weather') out.events.push({ kind: 'rain', t0, t1: t0 + H / 3 }, { kind: 'wind', t0: r.uni(0, 4 / 6) * H, t1: r.uni(4 / 6, 1) * H });
    else if (family === 'sensor_fault') out.events.push({ kind: 'camera_blind', t0, rover: 0 }, { kind: 'battery_drain', t0: r.uni(.2 / 6, 2 / 6) * H, rover: Math.min(1, nRobots - 1) });
    else if (family === 'comms_loss') out.events.push({ kind: 'comms_loss', t0, t1: t0 + H / 3, packet_loss: r.uni(.3, 1) });
    else if (family === 'distraction') out.events.push(...distraction(S, t0, r.uni(30, 240)));
    else if (family === 'low_battery') { out.start_bat = .30; out.docks = S.docks.slice(0, 1); }
    return out;
  }
  function distraction(S, t0, lag) {
    const ki = topKey(S); if (ki < 0) return [{ kind: 'decoy', t0, seg: 0 }];
    const k = S.keys[ki]; let seg = 0, bd = -1; S.segs.forEach(([x, y], g) => { const d = Math.hypot(x - k.x, y - k.y); if (d > bd) { bd = d; seg = g; } });
    return [{ kind: 'decoy', t0, seg }, { kind: 'key_intruder', t0: t0 + lag, key: ki }];
  }
  const topKey = S => S.keys.reduce((b, k, i) => b < 0 || k.importance > S.keys[b].importance || (k.importance === S.keys[b].importance && k.preset === 'protect') ? i : b, -1);

  /* ---------- the rehearsal: event-driven like env.Patrol, with mixed robot types ---------- */
  class Patrol {
    constructor(S, fleet, o = {}) {
      this.S = S; this.c = CFG; this.seed = o.seed || 0; this.horizon = o.horizon || 7200; this.recent_s = o.recent_s || 900;
      /* night is time-based like env.Patrol (night = t >= night_from_s, 5400 s), not a per-episode flag: an episode
         that runs past night_from_s spends its tail at night, with the night detection chances. o.night is a
         planner-only override for a caller that wants a whole episode forced day or night. */
      this.night_from_s = o.night_from_s != null ? o.night_from_s : CFG.night_from_s;
      this.nightOverride = o.night != null ? !!o.night : null;
      this.events = (o.events || []).map(e => ({ ...e })); this.r = rng(hashSeed('main', this.seed)); this.ri = rng(hashSeed('intr', this.seed)); this.re = rng(hashSeed('ev', this.seed));
      this.docks = o.docks || S.docks; if (!this.docks.length) this.docks = [S.nearestNode(S.W / 2, S.H / 2)];
      this.t = 0; this.robots = []; this.onDecide = o.onDecide || null; this.routes = o.routes || {};
      let ord = 0;
      for (const f of fleet) for (let k = 0; k < (f.count || 0); k++) {
        const T = TYPES[f.type]; if (!T) continue; const cap = T.role === 'responder' ? T.flight_s : T.battery_wh;
        const home = this.docks[ord % this.docks.length];
        this.robots.push({ id: (f.type === 'drone' ? 'UAV-' : f.type === 'overwatch' ? 'OVW-' : 'UGV-') + (this.robots.filter(x => x.type === f.type).length + 1), type: f.type, T, kit: T.kit, pos: home, prev: home, home,
          bat: cap * (o.start_bat == null ? 1 : o.start_bat), cap, free_at: 0, dep_at: 0, stuck_until: 0, stranded: false, ret: false, tgt: null, task: null, wp: 0, aloft: false, i: ord++ });
      }
      this.n = this.robots.length; this.last_seen = new Float64Array(S.segs.length); this.key_seen = new Float64Array(S.keys.length);
      this.key_over = new Float64Array(S.keys.length); this.key_gap_max = new Float64Array(S.keys.length);
      /* intruders arrive at intruder_rate_per_h per ref_fence_m (880 m) of fence, like env.Patrol.rate_h: a bigger
         site sees more intruders, a smaller one fewer, instead of a flat 1/h everywhere. */
      this.fence_m = S.perimeter_m; this.rate_h = this.c.intruder_rate_per_h * S.perimeter_m / this.c.ref_fence_m;
      this.intr = []; this._next = this.ri.exp(3600 / this.rate_h); this._spawned = new Set();
      this.st = { intruders: 0, detected: 0, ttd: [], stuck: 0, stranded: 0, stale_area: 0, recent_area: 0, wh: 0, m: 0, false_alerts: 0, false_confirmed: 0, confirmed: 0,
        by_sensor: {}, key_intruders: 0, key_caught: 0, decoys: 0, decoys_cleared: 0, drone_flights: 0, uncertain: 0 };
      this.log = []; this.override = {};
      this.robots.forEach((_, i) => this._observe(i));
    }
    isNight(t = this.t) { return this.nightOverride != null ? this.nightOverride : t >= this.night_from_s; }
    on(kind, rover, t = this.t) { return this.events.find(e => e.kind === kind && e.t0 <= t && t < (e.t1 == null ? Infinity : e.t1) && (e.rover == null || rover == null || e.rover === rover)) || null; }
    addEvent(e) { this.events.push(e); }
    _p(k, i) {
      const R = this.robots[i]; let p = this.c.sensors[k].p[this.isNight() ? 1 : 0];
      if (k === 'camera' && this.on('camera_blind', i)) return 0;
      if (this.on('rain')) p *= this.c.weather.rain[k] == null ? 1 : this.c.weather.rain[k];
      if (k === 'mics' && this.on('wind')) p *= this.c.weather.wind.mics;
      if (R.type === 'drone' && k === 'camera' && this.on('rain')) p *= .8;   /* A: a drone flies less steadily in rain */
      return p;
    }
    _fa(i) {
      const R = this.robots[i]; if (R.type === 'drone' && !R.aloft) return 0; let tot = 0;
      for (const k of R.kit) { let f = this.c.sensors[k].fa_h; if (k === 'camera' && this.on('camera_blind', i)) f = 0; if (k === 'mics' && this.on('wind')) f *= this.c.weather.wind.mics_fa; tot += f; }
      return tot;
    }
    sensorW(R) { return R.kit.reduce((s, k) => s + this.c.sensors[k].w, 0); }
    cues(i) { return this.intr.filter(it => it.found && !it.confirmed && (i == null || it.shared !== false || it.by === i)).map(it => it.seg); }
    done() { return this.t >= this.horizon || this.robots.every(R => R.stranded); }
    /* one decision: the robot that is free first decides where to go next */
    tick() {
      let bi = -1, bt = Infinity; this.robots.forEach((R, i) => { if (R.stranded) return; const t = Math.max(R.free_at, R.stuck_until); if (t < bt) { bt = t; bi = i; } });
      if (bi < 0) { this._advance(this.horizon); return false; }
      this._advance(Math.min(bt, this.horizon)); if (this.done()) return false;
      this.decide(bi); return true;
    }
    run() { while (!this.done() && this.tick()) { /* step */ } return this.summary(); }
    runUntil(t) { while (!this.done() && this.t < t) { const R = this.robots.filter(x => !x.stranded); if (!R.length) break; const nt = Math.min(...R.map(x => Math.max(x.free_at, x.stuck_until))); if (nt > t) { this._advance(t); break; } if (!this.tick()) break; } }
    decide(i) {
      const R = this.robots[i], S = this.S; const pick = this.policy(i); let v = pick.v;
      if (this.onDecide) { const o = this.onDecide(this, i, pick); if (o != null) v = o; }
      this.move(i, v, pick.why);
    }
    move(i, v, why) {
      const R = this.robots[i], S = this.S, c = this.c, u = R.pos; let dt;
      const drain = this.on('battery_drain', i) ? c.faults.battery_drain_factor : 1; R.prev = u; R.dep_at = this.t; R.why = why || '';
      if (R.type === 'drone') {
        if (v === u) {   /* on the dock: recharge; aloft: hover and look */
          dt = 30;
          if (!R.aloft && this.docks.includes(u)) R.bat = Math.min(R.cap, R.bat + R.cap / R.T.recharge_s * dt); else { R.bat -= dt * drain; }
          if (this.docks.includes(u) && R.ret) R.aloft = false;
        } else {
          const d = Math.hypot(S.nodeM[v][0] - S.nodeM[u][0], S.nodeM[v][1] - S.nodeM[u][1]); dt = Math.max(5, d / R.T.speed_ms); R.bat -= dt * drain; R.pos = v; R.aloft = true; this.st.m += d;
          this.st.wh += dt / R.T.flight_s * 0;   /* drone energy is counted as flight time, not rover Wh */
          if (this.docks.includes(v) && R.ret) R.aloft = false;
        }
        R.free_at = this.t + dt;
        if (R.bat <= 0) { R.stranded = true; this.st.stranded++; }
        return;
      }
      if (v === u) {
        dt = 60;
        if (this.docks.includes(u)) R.bat = Math.min(R.cap, R.bat + c.charge_w * dt / 3600);
        else { const use = (c.idle_w + this.sensorW(R)) * dt / 3600 * drain; R.bat -= use; this.st.wh += use; }
      } else {
        const e = S.edge.get(u * 4096 + v); if (!e) { R.free_at = this.t + 60; return; }
        dt = e.t; const use = (e.wh + this.sensorW(R) * dt / 3600) * drain; R.bat -= use; this.st.wh += use; this.st.m += e.m;
        if (this.r() < e.p_stuck * c.imu_slip_guard) { R.stuck_until = this.t + dt + c.stuck_recover_s; this.st.stuck++; this._log('stuck', i); }
        R.pos = v;
      }
      R.free_at = this.t + dt;
      if (R.bat <= 0) { R.stranded = true; this.st.stranded++; this._log('stranded', i); }
    }
    /* the planner's policy: env.policy_target (stalest fence, cue response, reserve return) plus key spots by preset */
    policy(i) {
      const R = this.robots[i], S = this.S, c = this.c, u = R.pos, n = S.n;
      const ov = this.override[R.id]; if (ov) { if (ov.goal === u || ov.goal == null) { if (ov.once) delete this.override[R.id]; else return { v: u, why: 'operator: hold' }; } else return { v: pathNext(S, u, [ov.goal]), why: 'operator' }; }
      if (R.type === 'drone') return this.dronePolicy(i);
      const bat = R.bat / R.cap, atDock = this.docks.includes(u);
      if (atDock && (R.ret || bat < c.reserve + .15) && bat < .95) { R.ret = true; return { v: u, why: 'charging' }; }
      if (bat >= .95) R.ret = false;
      const back = Math.min(...this.docks.map(d => S.whTo[u * n + d]));
      if ((R.bat - back) / R.cap < c.reserve + .05 || R.ret) {
        /* handover: an overwatch on a Protect spot waits for relief unless the battery is close to the reserve */
        R.ret = true; return { v: pathNext(S, u, this.docks), why: 'going to charge' };
      }
      if (R.type === 'overwatch') {
        const ki = this.overwatchKey(i);
        if (ki >= 0) { const g = goalsKey(S, ki); if (g.includes(u)) return { v: u, why: 'holding key spot ' + S.keys[ki].id }; return { v: pathNext(S, u, g), why: 'to key spot ' + S.keys[ki].id }; }
      }
      const route = this.routes[R.id];
      if (route && route.length) {   /* an approved route: follow its waypoints in order */
        if (u === route[R.wp % route.length]) R.wp++;
        return { v: pathNext(S, u, [route[R.wp % route.length]]), why: 'approved route' };
      }
      const cues = this.cues(i), taken = new Set(this.robots.filter((x, k) => k !== i && x.tgt).map(x => x.tgt));
      if (cues.length && !cues.some(g => taken.has('s' + g)) && !this.robots.some(x => x.type === 'drone' && !x.stranded && x.tgt && x.tgt.startsWith('s') && cues.includes(+x.tgt.slice(1)))) {
        const seg = cues.reduce((b, g) => Math.hypot(S.segs[g][0] - S.nodeM[u][0], S.segs[g][1] - S.nodeM[u][1]) < Math.hypot(S.segs[b][0] - S.nodeM[u][0], S.segs[b][1] - S.nodeM[u][1]) ? g : b);
        const goals = []; for (let k = 0; k < n; k++) if (S.cover.camera[k][seg]) goals.push(k);
        if (goals.length) { R.tgt = 's' + seg; const nx = pathNext(S, u, goals); if (nx !== u) return { v: nx, why: 'checking an alert' }; }
      }
      /* targets: fence segments by staleness x weight, key spots by overdue share x importance */
      if (R.tgt && ((R.tgt[0] === 's' && S.vis_seg[u][+R.tgt.slice(1)]) || (R.tgt[0] === 'k' && S.vis_key[u][+R.tgt.slice(1)]) || [...taken].includes(R.tgt))) R.tgt = null;
      if (!R.tgt) {
        let best = null, bs = -Infinity;
        /* spread out like env.Patrol.obs (fence near another robot or its target counts a fifth) and prefer nearer fence (planner addition) */
        const busy = []; this.robots.forEach((x, k) => { if (k === i || x.stranded) return; busy.push(S.nodeM[x.pos]); if (x.tgt) busy.push(x.tgt[0] === 's' ? S.segs[+x.tgt.slice(1)] : [S.keys[+x.tgt.slice(1)].x, S.keys[+x.tgt.slice(1)].y]); });
        S.segs.forEach((p, g) => { if (taken.has('s' + g)) return; let sc = (this.t - this.last_seen[g]) / c.max_stale_s * S.segW[g]; if (busy.some(q => Math.hypot(q[0] - p[0], q[1] - p[1]) < 90)) sc *= .2; sc /= 1 + Math.hypot(p[0] - S.nodeM[u][0], p[1] - S.nodeM[u][1]) / 150; if (sc > bs) { bs = sc; best = 's' + g; } });
        S.keys.forEach((k, j) => { if (taken.has('k' + j)) return; const sc = (this.t - this.key_seen[j]) / k.revisit_s * (1 + k.importance / 2); if (sc > bs) { bs = sc; best = 'k' + j; } });
        R.tgt = best;
      }
      if (!R.tgt) return { v: u, why: 'watching' };
      const goals = R.tgt[0] === 's' ? goalsSeg(S, +R.tgt.slice(1)) : goalsKey(S, +R.tgt.slice(1));
      const nx = pathNext(S, u, goals.length ? goals : [u]); if (nx === u) { R.tgt = null; return { v: u, why: 'watching' }; }
      return { v: nx, why: R.tgt[0] === 's' ? 'stalest fence' : 'key spot ' + S.keys[+R.tgt.slice(1)].id };
    }
    overwatchKey(i) {   /* overwatch robots take Protect (then Watch) spots by importance, one each */
      const S = this.S, ow = this.robots.filter(x => x.type === 'overwatch' && !x.stranded), rank = ow.indexOf(this.robots[i]);
      const order = S.keys.map((k, j) => j).filter(j => S.keys[j].preset === 'protect' || S.keys[j].preset === 'watch').sort((a, b) => (S.keys[b].preset === 'protect') - (S.keys[a].preset === 'protect') || S.keys[b].importance - S.keys[a].importance);
      return rank >= 0 && rank < order.length ? order[rank] : -1;
    }
    dronePolicy(i) {
      const R = this.robots[i], S = this.S, u = R.pos;
      const home = this.docks.reduce((b, d) => S.nodeM[d] && Math.hypot(S.nodeM[d][0] - S.nodeM[u][0], S.nodeM[d][1] - S.nodeM[u][1]) < Math.hypot(S.nodeM[b][0] - S.nodeM[u][0], S.nodeM[b][1] - S.nodeM[u][1]) ? d : b, this.docks[0]);
      const back = Math.hypot(S.nodeM[home][0] - S.nodeM[u][0], S.nodeM[home][1] - S.nodeM[u][1]) / R.T.speed_ms;
      if (R.aloft && (R.bat - back) / R.cap < .3) { R.ret = true; R.tgt = null; return { v: home, why: 'returning to dock' }; }
      if (!R.aloft && R.bat / R.cap < .9) { R.ret = false; return { v: u, why: 'recharging' }; }
      const cues = this.cues(i);
      if (cues.length && (R.aloft || R.bat / R.cap >= .9)) {
        const seg = R.tgt && R.tgt[0] === 's' && cues.includes(+R.tgt.slice(1)) ? +R.tgt.slice(1) : cues[0];
        if (!R.tgt) this.st.drone_flights++;
        R.tgt = 's' + seg; let goal = u, bd = Infinity;
        for (let k = 0; k < S.n; k++) if (S.air_seg[k][seg]) { const d = Math.hypot(S.nodeM[k][0] - S.nodeM[u][0], S.nodeM[k][1] - S.nodeM[u][1]); if (d < bd) { bd = d; goal = k; } }
        return { v: goal, why: 'first look at an alert' };
      }
      R.tgt = null;
      if (R.aloft) { R.ret = true; return { v: home, why: 'returning to dock' }; }
      return { v: u, why: 'on the dock' };
    }
    _seesSeg(R, v, g, k) { return R.type === 'drone' ? R.aloft && this.S.air_seg[v][g] : k === 'camera' ? this.S.cover.camera[v][g] : this.S.cover[k][v][g]; }
    _seesKey(R, v, j, k) { return R.type === 'drone' ? R.aloft && this.S.air_key[v][j] : this.S['coverKey_' + k][v][j]; }
    _observe(i) {
      const R = this.robots[i], S = this.S, c = this.c, v = R.pos;
      if (R.type === 'drone' && !R.aloft) return;
      const keyEyes = R.type === 'drone' ? S.air_key[v] : S.vis_key[v];
      /* coverage refresh is gradual like env._observe, not binary: each working sensor shrinks the time since a
         fence point was last watched in proportion to its P(detect) here and now (combined miss chance), so a look
         in rain or at night refreshes less than a look in clear daylight, and a blind camera refreshes nothing.
         A point counts as watched in the gap log once its combined chance passes watch_p (0.4). */
      const miss = new Float64Array(S.segs.length).fill(1);
      for (const k of R.kit) {
        const p = this._p(k, i); if (!p) continue;
        const cov = R.type === 'drone' ? S.air_seg[v] : S.cover[k][v]; if (!cov) continue;
        for (let g = 0; g < S.segs.length; g++) if (cov[g]) miss[g] *= 1 - p;
      }
      for (let g = 0; g < S.segs.length; g++) if (miss[g] < 1) this.last_seen[g] = this.t - (this.t - this.last_seen[g]) * miss[g];
      const pc = R.kit.includes('camera') ? this._p('camera', i) : 0;
      if (pc > 0) keyEyes.forEach((b, j) => { if (b) this.key_seen[j] = this.t - (this.t - this.key_seen[j]) * (1 - pc); });
      for (const it of this.intr) {
        if (it.confirmed) continue;
        if (it.decoy) { if (R.kit.includes('camera') && this._seesSeg(R, v, it.seg, 'camera') && !this.on('camera_blind', i)) { it.confirmed = true; this.st.decoys_cleared++; this._log('decoy_cleared', i, { seg: it.seg }); } continue; }
        for (const k of R.kit) {
          let sees, pk;
          if (it.key != null) { sees = this._seesKey(R, v, it.key, k); pk = this._p(k, i) * (k === 'mics' ? c.faults.quiet_mics_factor : 1); }
          else { sees = this._seesSeg(R, v, it.seg, k); pk = this._p(k, i); }
          if (sees && this.r() < pk) (it.hits = it.hits || {})[k] = this.t;
        }
        const hits = it.hits || {};
        if (Object.keys(hits).length && !it.found) {
          it.found = true; it.by = i; this.st.detected++; if (it.key != null) this.st.key_caught++;
          const first = Object.keys(hits).reduce((a, b) => hits[a] <= hits[b] ? a : b); this.st.by_sensor[first] = (this.st.by_sensor[first] || 0) + 1;
          this.st.ttd.push(this.t - it.t0);
          const cl = this.on('comms_loss'); if (cl) it.shared = this.re() >= (cl.packet_loss == null ? 1 : cl.packet_loss);
          if (!hits.camera) { this.st.uncertain++; this._log('uncertain', i, { seg: it.seg, by: Object.keys(hits), real: true }); }
        }
        const recent = Object.values(hits).filter(t => this.t - t <= c.confirm_s).length;
        if (Object.keys(hits).length && (recent >= 2 || hits.camera)) { it.confirmed = true; this.st.confirmed++; this._log('confirmed', i, { seg: it.seg }); }
      }
    }
    _log(kind, i, extra) { this.log.push({ t: Math.round(this.t), kind, robot: i == null ? null : this.robots[i].id, ...(extra || {}) }); if (this.log.length > 400) this.log.shift(); }
    _advance(tn) {
      const c = this.c, S = this.S, dt = Math.max(0, tn - this.t);
      if (dt) {
        let stale = 0, recent = 0, wsum = 0; for (let g = 0; g < S.segs.length; g++) { const a = this.t - this.last_seen[g]; if (a > c.max_stale_s) stale++; if (a <= this.recent_s) recent += S.segW[g]; wsum += S.segW[g]; }
        this.st.stale_area += stale / Math.max(1, S.segs.length) * dt; this.st.recent_area += recent / Math.max(1e-9, wsum) * dt;
        S.keys.forEach((k, j) => { const gap = tn - this.key_seen[j]; this.key_gap_max[j] = Math.max(this.key_gap_max[j], gap); if (gap > k.revisit_s) this.key_over[j] += Math.min(dt, gap - k.revisit_s); });
      }
      for (const e of this.events) {
        if ((e.kind === 'decoy' || e.kind === 'key_intruder') && e.t0 <= tn && !this._spawned.has(e)) {
          this._spawned.add(e);
          if (e.kind === 'decoy') { this.intr.push({ t0: e.t0, seg: e.seg, found: true, decoy: true, hits: { mics: e.t0 } }); this.st.decoys++; this._log('uncertain', null, { seg: e.seg, by: ['mics'], real: false, decoy: true }); }
          else { const k = S.keys[e.key]; if (!k) continue; let seg = 0, bd = Infinity; S.segs.forEach(([x, y], g) => { const d = Math.hypot(x - k.x, y - k.y); if (d < bd) { bd = d; seg = g; } }); this.intr.push({ t0: e.t0, seg, key: e.key, found: false }); this.st.intruders++; this.st.key_intruders++; }
        }
      }
      this.robots.forEach((R, i) => {
        if (R.stranded || !dt) return; const nfa = this.r.poisson(this._fa(i) * dt / 3600); this.st.false_alerts += nfa;
        if (nfa) { this.st.false_confirmed += this.r.poisson(nfa * .02); const w = R.kit.map(k => this.c.sensors[k].fa_h), tw = w.reduce((a, b) => a + b, 0); for (let q = 0; q < Math.min(nfa, 3); q++) { let x = this.r() * tw, k = 0; while (k < w.length - 1 && x > w[k]) { x -= w[k]; k++; } this._log('false_alert', i, { seg: this.r.int(S.segs.length), by: [R.kit[k]] }); } }
      });
      while (this._next <= tn) { this.intr.push({ t0: this._next, seg: this.ri.int(S.segs.length), found: false }); this.st.intruders++; this._next += this.ri.exp(3600 / this.rate_h); }
      this.intr = this.intr.filter(x => tn - x.t0 < c.intruder_dwell_s || (x.found && !x.confirmed && tn - x.t0 < 2 * c.intruder_dwell_s));
      this.t = tn;
      this.robots.forEach((R, i) => { if (!R.stranded && R.free_at <= this.t && R.stuck_until <= this.t) this._observe(i); });
    }
    summary() {
      const st = this.st, T = Math.max(this.t, 1), h = T / 3600, S = this.S;
      return {
        hours: r3(h), intruders: st.intruders, detected: st.detected, detect_rate: st.intruders ? r3(st.detected / st.intruders) : null,
        ttd_s: st.ttd.map(Math.round), ttd_median_s: st.ttd.length ? Math.round(median(st.ttd)) : null,
        perimeter_recent_share: r3(st.recent_area / T), stale_share: r3(st.stale_area / T),
        key_gap_max_s: Array.from(this.key_gap_max).map(Math.round), key_over_share: S.keys.length ? r3(Array.from(this.key_over).reduce((a, b) => a + b, 0) / S.keys.length / T) : 0,
        key_caught: st.key_caught, key_intruders: st.key_intruders, decoys: st.decoys, decoys_cleared: st.decoys_cleared,
        wh: r3(st.wh), wh_per_h: r3(st.wh / h), false_alerts_per_h: r3(st.false_alerts / h), false_confirmed: st.false_confirmed,
        stuck: st.stuck, stranded: st.stranded, km: r3(st.m / 1000), drone_flights: st.drone_flights, uncertain: st.uncertain, first_by_sensor: { ...st.by_sensor }
      };
    }
  }

  /* ---------- rehearse: every family, a few seeds, day and night ----------
     Default horizon 7200 s (2 h) is a planner rehearsal length, not the trainer's horizon_s (21600 s, 6 h):
     scenario durations are fractions of the horizon (see familyEvents), so the same fractions apply at either
     length. Night is time-based (t >= night_from_s) inside each episode, so a 2 h rehearsal stays in daylight
     unless the caller passes a longer horizon; pass night_from_s explicitly to rehearse a night episode. */
  function rehearse(S, fleet, o = {}) {
    const fams = o.families || FAMILY_NAMES, seeds = o.seeds || 4, horizon = o.horizon || 7200, out = {};
    for (const f of fams) if (!FAMILIES[f]) throw new Error('unknown scenario family ' + f + (AUDIO_FAMILIES[f] ? ' (audio family: trainer-only, see AUDIO_FAMILIES)' : ''));
    const nR = fleet.reduce((a, f) => a + (f.count || 0), 0);
    for (const f of fams) {
      const E = [];
      for (let s = 0; s < seeds; s++) {
        const seed = hashSeed('rehearse', f, s, o.base || 0), ev = familyEvents(S, f, seed, horizon, nR);
        const P = new Patrol(S, fleet, { seed, horizon, night_from_s: o.night_from_s, events: ev.events, start_bat: ev.start_bat, docks: ev.docks || undefined, recent_s: o.recent_s, routes: o.routes });
        E.push(P.run());
      }
      out[f] = familyScore(f, E);
    }
    return { families: out, overall: overall(out, S, fleet) };
  }
  function familyScore(f, E) {
    const k = E.reduce((a, e) => a + e.detected, 0), n = E.reduce((a, e) => a + e.intruders, 0), mean = key => r3(E.reduce((a, e) => a + (e[key] || 0), 0) / E.length);
    const o = { episodes: E.length, detect_rate: n ? r3(k / n) : null, detect_ci95: wilson(k, n), intruders: n, ttd_median_s: median(E.flatMap(e => e.ttd_s)),
      perimeter_recent_share: mean('perimeter_recent_share'), key_over_share: mean('key_over_share'), key_gap_max_s: Math.max(0, ...E.flatMap(e => e.key_gap_max_s)),
      wh_per_h: mean('wh_per_h'), false_alerts_per_h: mean('false_alerts_per_h'), stranded: E.reduce((a, e) => a + e.stranded, 0), stuck: E.reduce((a, e) => a + e.stuck, 0) };
    if (f === 'distraction') { const kk = E.reduce((a, e) => a + e.key_caught, 0), nn = E.reduce((a, e) => a + e.key_intruders, 0); o.key_caught_share = nn ? r3(kk / nn) : null; o.key_caught_ci95 = wilson(kk, nn); }
    return o;
  }
  function overall(fam, S, fleet) {
    const F = Object.values(fam), avg = key => r3(F.reduce((a, x) => a + (x[key] || 0), 0) / F.length);
    const k = F.reduce((a, x) => a + (x.detect_rate == null ? 0 : x.detect_rate * x.intruders), 0), n = F.reduce((a, x) => a + x.intruders, 0);
    const robots = fleet.reduce((a, f) => a + (f.count || 0), 0), whh = avg('wh_per_h');
    return { robots, detect_rate: n ? r3(k / n) : null, detect_ci95: wilson(Math.round(k), n), perimeter_recent_share: avg('perimeter_recent_share'), key_over_share: avg('key_over_share'),
      wh_per_h: whh, wh_per_km2_h: S.area_m2 ? r3(whh / (S.area_m2 / 1e6)) : null, false_alerts_per_h: avg('false_alerts_per_h'), stranded: F.reduce((a, x) => a + x.stranded, 0) };
  }

  /* ---------- recommend: docks, fleet mix and count, patrol loops ---------- */
  function placeDocks(S, k) {   /* greedy k-centre on travel cost, starting next to the most important key spot */
    const n = S.n; if (!n) return [];
    const ki = topKey(S); let first = ki >= 0 ? S.nearestNode(S.keys[ki].x, S.keys[ki].y) : S.nearestNode(S.W / 2, S.H / 2);
    const out = [first];
    while (out.length < k) { let b = -1, bd = -1; for (let u = 0; u < n; u++) { const d = Math.min(...out.map(o => S.cost[u * n + o])); if (isFinite(d) && d > bd) { bd = d; b = u; } } if (b < 0) break; out.push(b); }
    return out;
  }
  function score(o) {   /* what "good" means here: fence and key spots fresh, intruders found, no stranding, fewer robots (planner weights, A) */
    return (o.perimeter_recent_share || 0) * 1 + (1 - (o.key_over_share || 0)) * .8 + (o.detect_rate || 0) * .6 - o.stranded * .5 - o.robots * .06;
  }
  const TARGETS = { perimeter_recent_share: .75, key_over_share: .1, detect_rate: .6 };   /* planner targets (A), shown as targets, not claims */
  const meets = o => (o.perimeter_recent_share || 0) >= TARGETS.perimeter_recent_share && (o.key_over_share || 0) <= TARGETS.key_over_share && (o.detect_rate == null || o.detect_rate >= TARGETS.detect_rate) && !o.stranded;
  function candidates(S, maxRobots = 6) {
    const prot = S.keys.filter(k => k.preset === 'protect').length, out = [];
    for (let g = 1; g <= 5; g++) for (let w = 0; w <= Math.min(2, prot); w++) for (let d = 0; d <= 1; d++) if (g + w + d <= maxRobots) out.push([{ type: 'rover', count: g }, { type: 'overwatch', count: w }, { type: 'drone', count: d }].filter(x => x.count));
    return out;
  }
  const fleetLabel = F => F.map(f => f.count + ' ' + (f.type === 'rover' ? 'rover' : f.type === 'overwatch' ? 'overwatch' : 'drone') + (f.count > 1 ? 's' : '')).join(' + ');
  function recommend(plan, o = {}) {
    const t0 = Date.now(), horizon = o.horizon || 7200;
    let S = buildSite(plan); const userDocks = S.docks.length > 0;
    const evalFleet = (F, seeds, fams, docks) => { const S2 = docks ? withDocks(S, docks) : S; return rehearse(S2, F, { horizon, seeds, families: fams, recent_s: o.recent_s }); };
    const docksFor = F => { if (userDocks) return null; const n = F.reduce((a, f) => a + (f.type === 'drone' ? 0 : f.count), 0); return placeDocks(S, Math.max(1, Math.min(3, Math.ceil(n / 2)))); };
    /* 1) screen every candidate quickly on the plain layout and one weather seed */
    const screened = candidates(S, o.max_robots || 6).map(F => { const r = evalFleet(F, o.screen_seeds || 4, ['unseen_layout', 'weather'], docksFor(F)); return { fleet: F, label: fleetLabel(F), overall: r.overall, score: score(r.overall), meets: meets(r.overall) }; });
    screened.sort((a, b) => a.overall.robots - b.overall.robots || b.score - a.score);
    let pick = screened.find(x => x.meets) || [...screened].sort((a, b) => b.score - a.score)[0];
    /* 2) alternatives: the best smaller fleet and the best larger one */
    const smaller = screened.filter(x => x.overall.robots < pick.overall.robots).sort((a, b) => b.score - a.score)[0];
    const larger = screened.filter(x => x.overall.robots > pick.overall.robots).sort((a, b) => b.score - a.score)[0];
    const opts = [smaller && { ...smaller, tag: 'leaner' }, { ...pick, tag: 'recommended' }, larger && { ...larger, tag: 'more cover' }].filter(Boolean);
    /* 3) rehearse those across every family */
    for (const x of opts) { const d = docksFor(x.fleet); x.docks = d || S.docks; const r = evalFleet(x.fleet, o.seeds || 4, FAMILY_NAMES, d); x.families = r.families; x.overall = r.overall; x.score = score(r.overall); x.meets = meets(r.overall); }
    /* the full rehearsal can overturn the screen: recommend the smallest option that meets the targets, else the best score */
    const byN = opts.slice().sort((a, b) => a.overall.robots - b.overall.robots), best = byN.find(x => x.meets) || byN.slice().sort((a, b) => b.score - a.score)[0];
    const bi = byN.indexOf(best); byN.forEach((x, i) => { x.tag = i === bi ? 'recommended' : i < bi ? (i === bi - 1 ? 'leaner' : 'leanest') : (i === bi + 1 ? 'more cover' : 'most cover'); });
    opts.sort((a, b) => a.overall.robots - b.overall.robots);
    const rec = best;
    const S2 = userDocks ? S : withDocks(S, rec.docks);
    return { site: S2, options: opts, screened: screened.map(x => ({ label: x.label, fleet: x.fleet, overall: x.overall, meets: x.meets })), recommended: rec, routes: routes(S2, rec.fleet),
      horizon_s: horizon, ms: Date.now() - t0, docks_placed: !userDocks };
  }
  function withDocks(S, docks) { const S2 = Object.assign(Object.create(Object.getPrototypeOf(S)), S); S2.docks = docks.slice(); S2.dist_charger = S.nodes.map((_, u) => Math.min(...docks.map(d => S.whTo[u * S.n + d]))); return S2; }
  /* patrol loops: split the fence into contiguous sectors, one per patrolling rover, and visit its key spots on the way */
  function routes(S, fleet) {
    const rovers = fleet.reduce((a, f) => a + (f.type === 'rover' ? f.count : 0), 0); if (!rovers) return {};
    const per = Math.ceil(S.segs.length / rovers), out = {};
    for (let r = 0; r < rovers; r++) {
      const segs = []; for (let g = r * per; g < Math.min(S.segs.length, (r + 1) * per); g += 2) segs.push(g);
      const wps = []; segs.forEach(g => { const goals = goalsSeg(S, g); if (!goals.length) return; const c = S.segs[g]; let b = goals[0], bd = Infinity; goals.forEach(k => { const d = Math.hypot(S.nodeM[k][0] - c[0], S.nodeM[k][1] - c[1]); if (d < bd) { bd = d; b = k; } }); if (wps[wps.length - 1] !== b) wps.push(b); });
      S.keys.forEach((k, j) => { const seg = S.segs.reduce((b, p, g) => Math.hypot(p[0] - k.x, p[1] - k.y) < Math.hypot(S.segs[b][0] - k.x, S.segs[b][1] - k.y) ? g : b, 0); if (Math.floor(seg / per) === r && k.preset !== 'protect') { const g = goalsKey(S, j); wps.splice(Math.min(wps.length, Math.floor(wps.length / 2)), 0, g[0]); } });
      out['UGV-' + (r + 1)] = wps;
    }
    return out;
  }

  /* a loop of waypoints expanded into the graph path a rover would drive */
  function routePath(S, wps) {
    const out = []; if (!wps || !wps.length) return out;
    for (let i = 0; i < wps.length; i++) { let u = wps[i]; const g = wps[(i + 1) % wps.length]; out.push(u); for (let k = 0; k < 400 && u !== g; k++) { const v = S.hop[u * S.n + g]; if (v < 0 || v === u) break; u = v; if (u !== g) out.push(u); } }
    return out;
  }

  /* ---------- export: a versioned plan the patrol trainer can load (fsp_patrol/plan_site.py) ---------- */
  function canon(v) {
    if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
    if (v && typeof v === 'object') return '{' + Object.keys(v).sort().filter(k => v[k] !== undefined).map(k => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}';
    if (typeof v === 'number') return isFinite(v) ? JSON.stringify(v) : 'null';   /* export rounds every float first, so Python's json.dumps agrees */
    return JSON.stringify(v);
  }
  function exportPlan(plan, rec, meta = {}) {
    const S = rec ? rec.site : buildSite(plan);
    const fleet = (rec ? rec.recommended.fleet : plan.fleet || []).map(f => ({ type: f.type, count: f.count, kit: TYPES[f.type].kit.slice(), trainer: TYPES[f.type].trainer ? 'supported' : 'planner only' }));
    const docks = S.docks.map(d => ({ x_m: Math.round(S.nodeM[d][0] * 10) / 10, y_m: Math.round(S.nodeM[d][1] * 10) / 10 }));
    const body = {
      schema: 'fsp.plan/v1', label: 'SIM', created: meta.created || null, base_map: plan.map.base || 'grid',
      map: { width_m: plan.map.width_m, height_m: plan.map.height_m || plan.map.width_m, cell_m: CFG.cell_m, blocked: (plan.map.blocked || []).slice().sort((a, b) => a - b) },
      ground: S.ground, perimeter: S.poly.map(([x, y]) => [Math.round(x * 10) / 10, Math.round(y * 10) / 10]),
      key_spots: S.keys.map(k => ({ id: k.id, x_m: Math.round(k.x * 10) / 10, y_m: Math.round(k.y * 10) / 10, preset: k.preset, importance: k.importance, revisit_s: k.revisit_s })),
      docks, fleet,
      params: { cfg: { source: 'fsp_patrol/env.py CFG', mirrored: CFG_MIRRORED, not_mirrored: NOT_MODELLED,
          note: 'mirrored keys share the trainer values; not_mirrored keys are ported as data in the plan but NOT modelled by the rehearsal (see simulator/src/p-plan.js NOT_MODELLED). The rehearsal horizon below is the planner default (2 h), not the trainer horizon_s (6 h).' },
        sources: SOURCES, drone: { speed_ms: TYPES.drone.speed_ms, flight_s: TYPES.drone.flight_s, recharge_s: TYPES.drone.recharge_s, see_m: TYPES.drone.see_m },
        scenario_families: { core: FAMILY_NAMES, audio_trainer_only: AUDIO_NAMES } },
      routes: rec ? Object.fromEntries(Object.entries(rec.routes).map(([k, v]) => [k, v.map(u => [Math.round(S.nodeM[u][0] * 10) / 10, Math.round(S.nodeM[u][1] * 10) / 10])])) : {},
      rehearsal: rec ? { label: 'SIM', policy: 'planner port of env.policy_target with key-spot presets', horizon_s: rec.horizon_s, trainer_horizon_s: CFG.horizon_s, night_from_s: CFG.night_from_s, overall: rec.recommended.overall,
        families: rec.recommended.families, alternatives: rec.options.map(x => ({ tag: x.tag, label: x.label, overall: x.overall })) } : null
    };
    const clean = roundDeep(body);
    return { ...clean, sha256: sha256(canon(clean)) };
  }
  function roundDeep(v) {   /* floats to 4 decimals, non-finite to null: the file and its hash then read the same in JS and Python */
    if (Array.isArray(v)) return v.map(roundDeep);
    if (v && typeof v === 'object') { const o = {}; Object.keys(v).forEach(k => { if (v[k] !== undefined) o[k] = roundDeep(v[k]); }); return o; }
    if (typeof v === 'number') return !isFinite(v) ? null : Number.isInteger(v) ? v : Math.round(v * 1e4) / 1e4;
    return v;
  }
  function verifyPlan(obj) { const { sha256: h, ...body } = obj; return h === sha256(canon(body)); }

  /* ---------- sha256 (small, sync, utf-8) ---------- */
  function sha256(str) {
    const b = unescape(encodeURIComponent(str)), K = [], H = [];
    let p = 2; for (let n = 0; n < 64; p++) { let pr = true; for (let d = 2; d * d <= p; d++) if (p % d === 0) { pr = false; break; } if (pr) { if (n < 8) H[n] = (Math.pow(p, 1 / 2) * 2 ** 32) | 0; K[n++] = (Math.pow(p, 1 / 3) * 2 ** 32) | 0; } }
    const l = b.length, words = []; for (let i = 0; i < l; i++) words[i >> 2] |= b.charCodeAt(i) << ((3 - i % 4) * 8);
    words[l >> 2] |= 0x80 << ((3 - l % 4) * 8); const nw = ((l + 8) >> 6) * 16 + 16; for (let i = words.length; i < nw; i++) words[i] = words[i] | 0;
    words[nw - 1] = l * 8; words[nw - 2] = Math.floor(l / 2 ** 29);
    const rr = (x, n) => (x >>> n) | (x << (32 - n)); const h = H.slice(); const w = new Array(64);
    for (let j = 0; j < nw; j += 16) {
      let [a, bb, c, d, e, f, g, hh] = h;
      for (let i = 0; i < 64; i++) {
        if (i < 16) w[i] = words[j + i] | 0; else { const s0 = rr(w[i - 15], 7) ^ rr(w[i - 15], 18) ^ (w[i - 15] >>> 3), s1 = rr(w[i - 2], 17) ^ rr(w[i - 2], 19) ^ (w[i - 2] >>> 10); w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0; }
        const t1 = (hh + (rr(e, 6) ^ rr(e, 11) ^ rr(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0, t2 = ((rr(a, 2) ^ rr(a, 13) ^ rr(a, 22)) + ((a & bb) ^ (a & c) ^ (bb & c))) | 0;
        hh = g; g = f; f = e; e = (d + t1) | 0; d = c; c = bb; bb = a; a = (t1 + t2) | 0;
      }
      [a, bb, c, d, e, f, g, hh].forEach((x, i) => { h[i] = (h[i] + x) | 0; });
    }
    return h.map(x => (x >>> 0).toString(16).padStart(8, '0')).join('');
  }

  /* quick mode: one point, a preset and an importance -> a square perimeter around it (size grows with importance, A) */
  function quickPlan(base, x, y, preset, importance) {
    const W = base.width_m, H = base.height_m || W, half = Math.min(W, H) / 2 - 6, r = Math.min(half, 35 + 12 * clampI(importance));
    const cx = Math.max(r + 5, Math.min(W - r - 5, x)), cy = Math.max(r + 5, Math.min(H - r - 5, y));
    return { map: base, ground: 'paving', perimeter: [[cx - r, cy - r], [cx + r, cy - r], [cx + r, cy + r], [cx - r, cy + r]].map(q => q.map(Math.round)), key_spots: [{ id: 'k1', x_m: Math.round(x), y_m: Math.round(y), preset, importance: clampI(importance) }], docks: [], fleet: [] };
  }

  const api = { CFG, SOURCES, NOT_MODELLED, CFG_MIRRORED, TYPES, PRESETS, FAMILIES, FAMILY_NAMES, AUDIO_FAMILIES, AUDIO_NAMES, LIVE, rng, hashSeed, pointInPoly, polyArea, buildSite, pathNext, familyEvents, distraction, topKey, Patrol, rehearse,
    recommend, TARGETS, placeDocks, routes, routePath, candidates, fleetLabel, exportPlan, verifyPlan, canon, sha256, quickPlan, revisitS, wilson, rectPoly, score, meets };
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  return api;
})();
