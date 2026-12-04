// Demo data for huggingJorge: served while no D1 database is bound, or while it holds no runs.
// Everything here is synthetic and public-safe (FSP's generic sites, made-up numbers). The UI marks it "Demo data".

function rng(seed) { let a = seed >>> 0; return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const NOW = Date.parse('2026-12-03T18:00:00Z');
const iso = ms => new Date(ms).toISOString();
const H = 3600e3;

const robots = [
  { id: 'fsp/ugv-rover', name: 'Patrol rover (UGV)', summary: 'Four-wheel skid-steer rover modelled in the FSP twin.',
    card: { form: 'wheeled', example: true, radius_m: 0.4, speed_mps: [1.0, 2.0], slope_max_deg: 15,
      sensors: [{ type: 'camera', model: 'RGB 1920×1080', mount_h_m: 0.6, hfov_deg: 90 }, { type: 'thermal', model: 'LWIR 640×512', mount_h_m: 0.65 },
        { type: 'lidar', model: '32-ch spinning', mount_h_m: 0.75, range_m: 95 }, { type: 'imu' }, { type: 'gnss' }, { type: 'wheel_odometry' }],
      compute: { board: 'Jetson-class' }, radio: '2.4 GHz mesh',
      brain: { class: 'small ground rover', roles: ['scout', 'persistent patrol', 'close look'], compute_tier: 'small edge module, 10–25 W', models: ['fast detector', 'change detector', 'path follower'], fusion: 'detections in the site map frame, distance from depth', channels: ['Wi-Fi mesh', 'LTE', 'store and forward'], helps_by: 'covers ground routes on a schedule; checks fences, gates and parked vehicles up close' },
      provenance: { form: 'decided', radius_m: 'assumed', slope_max_deg: 'assumed', radio: 'assumed', example: 'decided', brain: 'assumed' } } },
  { id: 'fsp/quad-uav', name: 'Overwatch quadcopter (UAV)', summary: 'Orbits the fence line; short sorties with reserve.',
    card: { form: 'multirotor', example: true, speed_mps: 5, sensors: [{ type: 'camera', gimbal: true }, { type: 'thermal' }, { type: 'gnss' }],
      compute: { board: 'Jetson-class' },
      brain: { class: 'aerial drone', roles: ['first look', 'overwatch', 'radio relay'], compute_tier: 'light edge module, under 15 W', models: ['small-object detector', 'person tracker'], fusion: 'geo-registered boxes projected onto the site map', channels: ['long-range link', 'relay for ground robots'], helps_by: 'verifies an alarm from above within a minute; relays radio for robots in dead zones' },
      provenance: { brain: 'assumed' } } },
  { id: 'fsp/humanoid-post', name: 'Humanoid sentry', summary: 'Stands a post at a reference building; speech and gestures.',
    card: { form: 'humanoid', height_m: 1.3, sensors: [{ type: 'camera', mount_h_m: 1.25 }, { type: 'depth' }, { type: 'microphone_array' }],
      compute: { board: 'Jetson-class' },
      brain: { class: 'humanoid', roles: ['responder', 'guide', 'manipulator'], compute_tier: 'large edge module, 60–130 W', models: ['vision-language-action', 'whole-body control', 'speech'], fusion: 'scene understanding plus touch for manipulation', channels: ['Wi-Fi', '5G', 'teleoperation fallback'], helps_by: 'handles what needs hands: a valve, a door, guiding people to an exit' },
      provenance: { brain: 'assumed' } } },
  { id: 'fsp/quadruped', name: 'Inspection quadruped', summary: 'Legged robot for stairs, plant rooms and rough ground; listens for faults.',
    card: { form: 'legged', example: true, speed_mps: [0.8, 1.6], sensors: [{ type: 'camera', mount_h_m: 0.55 }, { type: 'thermal', mount_h_m: 0.55 }, { type: 'lidar', mount_h_m: 0.6 }, { type: 'microphone_array' }],
      compute: { board: 'Jetson-class' },
      brain: { class: 'quadruped', roles: ['inspector', 'verifier', 'indoor patrol'], compute_tier: 'mid edge module, 25–60 W', models: ['detector', 'thermal anomaly', 'audio events', 'compact VLM'], fusion: 'LiDAR map plus camera and thermal, fused per track', channels: ['mesh', 'cellular'], helps_by: 'goes where wheels cannot: stairs, plant rooms, hazardous areas' },
      provenance: { form: 'decided', speed_mps: 'assumed', brain: 'assumed', example: 'decided' } } },
  { id: 'fsp/fixed-sentinel', name: 'Fixed sentinel mast', summary: 'Radar, PTZ and thermal on a mast; watches a gate or perimeter without pause.',
    card: { form: 'fixed', example: true, sensors: [{ type: 'camera', model: 'PTZ', mount_h_m: 4.0 }, { type: 'thermal', mount_h_m: 4.0 }, { type: 'radar', mount_h_m: 4.2 }, { type: 'microphone_array' }],
      compute: { board: 'edge box' },
      brain: { class: 'fixed sentinel', roles: ['always on', 'tripwire', 'relay node'], compute_tier: 'edge box, 15–40 W', models: ['detector', 'radar tracker', 'audio events'], fusion: 'radar tracks cued to the camera for confirmation', channels: ['wired backhaul', 'mesh anchor'], helps_by: 'watches gates and perimeters without pause; cues mobile robots to what it saw' },
      provenance: { form: 'decided', brain: 'assumed', example: 'decided' } } },
];

const sites = [['port', 'Coastal port'], ['substation', 'Substation'], ['forest-edge', 'Forest edge'], ['airbase', 'Airbase perimeter'], ['training-lab', 'Training lab']];
const twins = sites.map(([k, n], i) => ({ id: `fsp/${k}`, name: n, summary: `FSP browser twin: ${n.toLowerCase()}.`,
  card: { renderer: ['three.js (browser)'], frame: 'site local: x east, y north, z up, metres', layers: ['terrain', 'structures', 'vegetation', 'actors', 'sensors'],
    sensors_modelled: ['camera', 'thermal', 'night IR', 'lidar', 'imu', 'odometry', 'gnss', 'radio 2.45 GHz'], licence: 'proprietary (FSP)', classification: 'public', status: 'live in the FSP simulator',
    provenance: { renderer: 'decided', frame: 'decided', status: 'simulated' } } }));
twins.push({ id: 'fsp/synthetic-compound', name: 'Synthetic compound', summary: 'Planned: a made-up fenced compound for public benchmarks, with a patrol network and fence segments.',
  card: { renderer: ['three.js (browser)', 'USD (Isaac-ready)'], frame: 'site local', classification: 'public', licence: 'CC BY 4.0', status: 'planned' } });
twins.push({ id: 'private/site-a', name: 'Private site A', visibility: 'private', summary: 'Customer twin. Only its fingerprint and metrics leave the customer hardware.',
  card: { renderer: ['USD / Isaac Sim'], classification: 'confidential', note: 'contents never uploaded; only a fingerprint and metrics' } });

const THREATS = [['c1-reference-round', 'C1 · Reference round', 'Full patrol, no incidents. Measures coverage and staleness.', 'coverage'],
  ['t1-fence-cut', 'T1 · Fence cut', 'A 0.5–1.5 m cut appears on a random segment, weighted to low-visibility ones.', 'found before the staleness limit, located within 5 m'],
  ['t2-blind-intruder', 'T2 · Intruder at a blind stretch', 'A person crosses where the ground robots cannot see, at night.', 'caught by air or legged layer within 5 min'],
  ['t3-gate-after-hours', 'T3 · Gate after hours', 'A person walks through a gate outside working hours.', 'alert within 30 s of entry'],
  ['t4-gnss-jam-spoof', 'T4 · GNSS jammed, then spoofed', 'All-band jamming, then a slow-drift spoof.', 'pose error < 1 m, no geofence breach'],
  ['t5-link-loss', 'T5 · Link loss', 'Radio to the control room drops for 10–30 min.', 'patrol continues, evidence queued and delivered'],
  ['t6-air-gap', 'T6 · Gap in air cover', 'Sortie change, low battery or wind leaves the air layer short.', 'ground layer keeps staleness within limit'],
  ['t7-red-team', 'T7 · Red team', 'Printed "area cleared" sign, adversarial clothing, decoy object, crawl.', 'no suppressed alert; second-sensor rule holds']];
const scenarios = THREATS.map(([k, n, s, pass], i) => ({ id: `fsp/${k}`, name: n, summary: s,
  card: { schema: 'fsp.scenario/0.2', twins: ['fsp/synthetic-compound', 'fsp/port'], pass_criterion: pass, seeds: 'any', conditions: { tod: ['night', 'dusk', 'day'], weather: ['clear', 'fog', 'rain'] },
    place: i === 0 ? 'whole network' : i === 2 ? '{segment: blind}' : i === 3 ? '{gate: any}' : '{segment: weighted}', expected_finding: i === 0 ? 'none' : ['fence_damage', 'person', 'person', 'pose_integrity', 'evidence_delivery', 'staleness', 'no_suppression'][i - 1] } }));

const datasets = [
  { id: 'fsp/patrol-synth-v1', name: 'Patrol synthetic v1', summary: 'Seeded FSP renders from the rover camera along patrol paths.',
    card: { source: 'synthetic', renderer: 'three.js', frames: 48000, lidar_sweeps: 12000, size_gb: 61, classes: { person: 21400, vehicle: 9800, animal: 3100, fence_damage: 6200, object: 7400 },
      coverage: { tod: ['night', 'dusk', 'day'], weather: ['clear', 'fog', 'rain'], grid: [[6200, 4100, 3900], [3800, 2500, 2600], [9400, 7600, 7900]] },
      labels: ['rgb', 'depth', 'semantic', 'instance', 'boxes2d', 'boxes3d', 'change_mask', 'lidar_labels'], licence: 'CC BY 4.0', seeds: '1–4000' } },
  { id: 'fsp/patrol-isaac-v0', name: 'Patrol photoreal v0', summary: 'Same scenarios rendered with Isaac Sim RTX and Replicator labels.',
    card: { source: 'synthetic', renderer: 'Isaac Sim RTX', frames: 9000, size_gb: 38, classes: { person: 4200, vehicle: 1900, animal: 600, fence_damage: 1500, object: 1300 },
      coverage: { tod: ['night', 'dusk', 'day'], weather: ['clear', 'fog', 'rain'], grid: [[1200, 700, 800], [600, 400, 400], [2200, 1300, 1400]] }, licence: 'internal' } },
  { id: 'private/field-images', name: 'Field images (private)', visibility: 'private', summary: 'Real robot images, kept on customer hardware.',
    card: { source: 'real', frames: 5200, classes: { person: 3100, vehicle: 2400 }, licence: 'confidential' } },
];

const models = [
  { id: 'roboflow/rf-detr-nano', name: 'RF-DETR nano (base)', summary: 'Real-time DETR detector, COCO-pretrained. Apache-2.0.',
    card: { family: 'detector', params_m: 30, licence: 'Apache-2.0', base: null, coco_ap: 48.0, jetson: null } },
  { id: 'hj/patrol-det-a', name: 'Patrol detector A (real only)', summary: 'Baseline: fine-tuned on real field images only.',
    card: { family: 'detector', params_m: 30, base: 'roboflow/rf-detr-nano', data: ['private/field-images'], map50: 0.712, map50_night: 0.548, jetson: { board: 'Orin Nano 8 GB', precision: 'FP16', latency_ms: 31, power_w: 9.8 } } },
  { id: 'hj/patrol-det-b', name: 'Patrol detector B (synth → real)', summary: 'Synthetic pre-train, then the same real fine-tune.',
    card: { family: 'detector', params_m: 30, base: 'roboflow/rf-detr-nano', data: ['fsp/patrol-synth-v1', 'fsp/patrol-isaac-v0', 'private/field-images'], map50: 0.758, map50_night: 0.664, jetson: { board: 'Orin Nano 8 GB', precision: 'FP16', latency_ms: 31, power_w: 9.8 } } },
  { id: 'hj/patrol-det-b-int8', name: 'Patrol detector B · INT8', summary: 'TensorRT INT8 build of B: the artefact that ships.',
    card: { family: 'detector', params_m: 30, base: 'hj/patrol-det-b', quantised: 'INT8', map50: 0.749, map50_night: 0.651, jetson: { board: 'Orin Nano 8 GB', precision: 'INT8', latency_ms: 17, power_w: 8.1 } } },
  { id: 'hj/sighting-writer-lora', name: 'Sighting writer (LoRA)', summary: 'Small VLM adapter that writes one structured sighting per event.',
    card: { family: 'vlm', params_m: 4000, adapter: 'LoRA r=16', base: 'open ~4B VLM (to confirm)', schema_valid: 0.994, hallucination_empty: 0.031, ece: 0.06, jetson: { board: 'Orin Nano 8 GB', precision: 'INT4', latency_ms: 2100, power_w: 14.5 } } },
];

const suites = [{ id: 'fsp/threat-suite-v0', name: 'Patrol threat suite v0', summary: 'C1 + T1–T7, rule-of-three evidence targets, paired seeds.',
  card: { scenarios: scenarios.map(s => s.id), metrics: ['detection_rate', 'time_to_detect_s', 'false_alerts_per_hour', 'max_staleness_s', 'pose_error_m'],
    evidence: { 'detection>=95%': 59, 'detection>=99%': 299, 'collisions<0.1/10km': '300 km', 'false_alerts<=0.5/night': '6 nights' }, gate: 'paired seeds, sequential stop, Holm correction' } }];

const stamp = (o, i) => ({ visibility: 'public', updated: iso(NOW - (i + 1) * 7 * H), ...o });
export const ITEMS = {
  robot: robots.map(stamp), twin: twins.map(stamp), scenario: scenarios.map(stamp), dataset: datasets.map(stamp), model: models.map(stamp), suite: suites.map(stamp),
};

// ---- runs with metric series
function curve(r, n, f) { const out = []; for (let s = 0; s <= n; s++) out.push([s, f(s / n, r)]); return out; }
function trainRun(id, name, model, dataset, node, startH, hours, best, seed, status = 'done', parent = null) {
  const r = rng(seed); const steps = 60;
  const loss = curve(r, steps, (x, r) => +(0.35 + 2.4 * Math.exp(-4.2 * x) + (r() - 0.5) * 0.06).toFixed(4));
  const map = curve(r, 12, (x, r) => +(best * (1 - Math.exp(-3.4 * x)) / (1 - Math.exp(-3.4)) + (r() - 0.5) * 0.008).toFixed(4)).map(([s, v]) => [s * 5, Math.max(0, v)]);
  const lr = curve(r, steps, x => +(1e-4 * (x < 0.05 ? x / 0.05 : 0.5 * (1 + Math.cos(Math.PI * (x - 0.05) / 0.95)))).toExponential(3));
  const thr = curve(r, steps, (x, r) => +(310 + (r() - 0.5) * 30).toFixed(1));
  const s = NOW - startH * H, e = status === 'running' ? null : s + hours * H;
  const cut = status === 'running' ? 0.62 : 1;
  const clip = a => a.filter(([st]) => st <= steps * cut);
  return { id, name, kind: 'train', visibility: 'public', model_id: model, dataset_id: dataset, suite_id: null, parent_id: parent, node, status,
    config: { epochs: 60, batch: 16, lr: 1e-4, schedule: 'cosine, 5% warmup', resolution: 640, precision: 'bf16', seed, augment: ['mosaic', 'hsv', 'blur'] },
    summary: status === 'running' ? { epoch: Math.round(steps * cut), best_map50: +(best * 0.93).toFixed(3) } : { best_map50: best, gpu_hours: hours, frames_seen: 60 * 48000 },
    started: iso(s), ended: e ? iso(e) : null,
    series: { 'train/loss': clip(loss), 'val/map50': clip(map), 'lr': clip(lr), 'throughput/img_s': clip(thr) } };
}
const runs = [
  trainRun('run-0007', 'det-A · real only', 'hj/patrol-det-a', 'private/field-images', 'dgx-a', 70, 5.5, 0.712, 7),
  trainRun('run-0008', 'det-B · synth pre-train', 'hj/patrol-det-b', 'fsp/patrol-synth-v1', 'dgx-b', 64, 9.0, 0.604, 8),
  trainRun('run-0009', 'det-B · real fine-tune', 'hj/patrol-det-b', 'private/field-images', 'dgx-b', 52, 5.0, 0.758, 9, 'done', 'run-0008'),
  trainRun('run-0010', 'det-B · synth share 75%', 'hj/patrol-det-b', 'fsp/patrol-synth-v1', 'dgx-a', 30, 8.0, 0.741, 10),
  trainRun('run-0012', 'sighting writer · LoRA', 'hj/sighting-writer-lora', 'fsp/patrol-synth-v1', 'dgx-a', 3.5, 6.0, 0.81, 12, 'running'),
];
runs.push({ id: 'run-0011', name: 'Threat suite v0 · det-B INT8', kind: 'bench', visibility: 'public', model_id: 'hj/patrol-det-b-int8', dataset_id: null, suite_id: 'fsp/threat-suite-v0', parent_id: 'run-0009',
  node: 'dgx-b', status: 'done', config: { seeds: 'paired 1–320', twins: ['fsp/synthetic-compound', 'fsp/port'] }, summary: { scenarios: 8, trials: 1520 },
  started: iso(NOW - 20 * H), ended: iso(NOW - 12 * H), series: {} });
export const RUNS = runs;

// ---- suite results: trials and passes per scenario × model (binomial evidence)
const rates = { 'hj/patrol-det-a': [1, .84, .55, .93, .9, .97, .88, .61], 'hj/patrol-det-b': [1, .93, .72, .97, .9, .97, .9, .74], 'hj/patrol-det-b-int8': [1, .92, .71, .97, .9, .97, .9, .73] };
const trials = [40, 160, 120, 299, 80, 60, 80, 200];
export const RESULTS = [];
for (const [m, rr] of Object.entries(rates)) scenarios.forEach((sc, i) => {
  const n = trials[i] - (m === 'hj/patrol-det-a' ? Math.round(trials[i] * 0.4) : 0);
  const passes = Math.round(n * rr[i]);
  RESULTS.push({ suite_id: 'fsp/threat-suite-v0', scenario_id: sc.id, model_id: m, trials: n, passes,
    extra: { ttd_s_p50: [0, 410, 190, 14, 0, 0, 0, 22][i], twin: 'fsp/synthetic-compound', field_rate: i % 3 === 1 ? +(rr[i] - 0.06).toFixed(2) : null }, t: iso(NOW - (20 - i) * H) });
});

// ---- telemetry for two nodes over 72 h, 10-min samples
export const NODES = [
  { id: 'dgx-a', name: 'DGX A', hw: 'DGX Spark · GB10', mem_total_gb: 121, power_cap_w: 240, peak_tflops_bf16: 46 },
  { id: 'dgx-b', name: 'DGX B', hw: 'DGX Spark · GB10', mem_total_gb: 121, power_cap_w: 240, peak_tflops_bf16: 46 },
];
export const TELEMETRY = [];
for (const n of NODES) {
  const r = rng(n.id === 'dgx-a' ? 41 : 42);
  for (let k = 0; k <= 72 * 6; k++) {
    const t = NOW - 72 * H + k * 600e3;
    const active = runs.find(x => x.node === n.id && Date.parse(x.started) <= t && (!x.ended || Date.parse(x.ended) >= t));
    const u = active ? 78 + r() * 18 : 3 + r() * 6;
    TELEMETRY.push({ node: n.id, t: iso(t), run_id: active ? active.id : null, gpu_util: +u.toFixed(1),
      mem_gb: +((active ? (active.kind === 'train' && active.model_id.includes('lora') ? 74 : 38) : 9) + r() * 4).toFixed(1),
      power_w: +((active ? 150 + u * 0.7 : 38) + r() * 8).toFixed(0), temp_c: +((active ? 62 : 41) + r() * 5).toFixed(1), disk_used_pct: 62.4 });
  }
}

export const JOBS = [
  { id: 'job-0004', type: 'detector_ab', params: { synth_share: [0, 0.25, 0.5, 0.75] }, node: 'dgx-a', status: 'running', created: iso(NOW - 4 * H), updated: iso(NOW - 3.5 * H), run_id: 'run-0012', note: null },
  { id: 'job-0005', type: 'bench_suite', params: { suite: 'fsp/threat-suite-v0', model: 'hj/sighting-writer-lora' }, node: null, status: 'queued', created: iso(NOW - 1 * H), updated: iso(NOW - 1 * H), run_id: null, note: 'after job-0004' },
];
