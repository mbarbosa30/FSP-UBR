/* Planner logic tests: node --test simulator/tests/planner.test.js */
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
const P = require('../src/p-plan.js');
const grid = (extra = {}) => ({ map: { base: 'grid', width_m: 240, height_m: 240, blocked: [] }, ground: 'paving', key_spots: [], docks: [], fleet: [], ...extra });

test('parameters mirror fsp_patrol/env.py CFG and scenarios.py families', () => {
  const py = fs.readFileSync(path.join(__dirname, '..', '..', 'fsp_patrol', 'env.py'), 'utf8');
  for (const [k, v] of Object.entries(P.CFG.sensors)) {
    const m = py.match(new RegExp(`"${k}":\\s*\\{"range": ([\\d.]+), "los": (True|False), "p": \\(([\\d.]+), ([\\d.]+)\\), "fa_h": ([\\d.]+), "w": ([\\d.]+)\\}`));
    assert.ok(m, 'sensor ' + k + ' found in env.py');
    assert.deepStrictEqual([+m[1], m[2] === 'True', +m[3], +m[4], +m[5], +m[6]], [v.range, v.los, v.p[0], v.p[1], v.fa_h, v.w], k);
  }
  for (const k of ['idle_w', 'battery_wh', 'charge_w', 'reserve', 'see_m', 'key_m', 'mic_m', 'confirm_s', 'max_stale_s', 'stuck_recover_s', 'intruder_dwell_s', 'p_det_day', 'p_det_night', 'p_mic', 'fa_cost']) {
    const m = py.match(new RegExp(`"${k}": ([\\d.]+)`)); assert.ok(m, k); assert.strictEqual(+m[1], P.CFG[k], k);
  }
  /* horizon and night are products in env.py (6 * 3600.0, 1.5 * 3600.0), so they are checked as values, not text */
  assert.strictEqual(P.CFG.horizon_s, 21600, 'trainer horizon 6 h'); assert.strictEqual(P.CFG.night_from_s, 5400, 'night from 1.5 h in');
  assert.strictEqual(P.CFG.ref_fence_m, 880, 'env.REF_FENCE_M'); assert.strictEqual(P.CFG.watch_p, 0.4, 'env.WATCH_P'); assert.strictEqual(P.CFG.refresh_s, 120, 'env.REFRESH_S');
  /* the ported-but-not-modelled blocks carry the trainer values as data, and exportPlan says so instead of claiming them */
  assert.strictEqual(P.CFG.terrain.blocks_per_h[2], 4); assert.strictEqual(P.CFG.relief.max_grade, 0.42); assert.strictEqual(P.CFG.station, null);
  assert.strictEqual(P.CFG.terrain_memory, 'imu'); assert.strictEqual(P.CFG.audio.range_m.loud, 60); assert.strictEqual(P.CFG.telemetry.doa_sigma_deg, 12);
  assert.strictEqual(P.CFG.camera_view.mode, 'all'); assert.strictEqual(P.CFG.motion.turn_dps, null); assert.strictEqual(P.CFG.geofence_m, null);
  assert.strictEqual(P.CFG.refusal.per_km, 0); assert.ok(P.NOT_MODELLED.terrain && P.NOT_MODELLED.audio && P.NOT_MODELLED.relief);
  /* surfaces: [speed, draw W above standing, stuck per 100 m] — the rehearsal's energy model, not just the CFG scalars */
  for (const [name, v] of Object.entries(P.CFG.surfaces)) {
    const m = py.match(new RegExp(`"${name}": \\(([\\d.]+), ([\\d.]+), ([\\d.]+)\\)`));
    assert.ok(m, 'surface ' + name + ' found in env.py');
    assert.deepStrictEqual([+m[1], +m[2], +m[3]], v, 'surface ' + name);
  }
  /* robot types draw their capacity from the same battery: a rehearsal must not silently use a bigger pack */
  for (const t of ['rover', 'overwatch']) assert.strictEqual(P.TYPES[t].battery_wh, P.CFG.battery_wh, 'TYPES.' + t + '.battery_wh');
  const fam = fs.readFileSync(path.join(__dirname, '..', '..', 'fsp_patrol', 'scenarios.py'), 'utf8');
  for (const f of P.FAMILY_NAMES) assert.ok(fam.includes(`"${f}": {`), 'family ' + f + ' exists in scenarios.py');
});

test('sha256 matches known vectors', () => {
  assert.strictEqual(P.sha256('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.strictEqual(P.sha256(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  assert.strictEqual(P.sha256('olá ✓'), require('crypto').createHash('sha256').update('olá ✓').digest('hex'));
});

test('site graph is connected and every pair has a path', () => {
  const S = P.buildSite(grid({ map: { base: 'grid', width_m: 240, height_m: 240, blocked: Array.from({ length: 20 }, (_, i) => 24 * 48 + 10 + i) } }));
  assert.ok(S.n > 100);
  for (let u = 0; u < S.n; u += 7) for (let v = 0; v < S.n; v += 5) assert.ok(isFinite(S.cost[u * S.n + v]), `path ${u}->${v}`);
  assert.ok(S.segs.length >= 40, 'fence points every 20 m');
});

test('walls block line of sight but not range-only sensors', () => {
  const G = 48, wall = []; for (let y = 4; y < 44; y++) wall.push(y * G + 24);   /* a wall down the middle */
  const hidden = S => { let n = 0, heard = 0; S.nodeM.forEach(([x, y], i) => S.segs.forEach(([sx, sy], g) => { if (Math.hypot(sx - x, sy - y) <= 28 && !S.cover.camera[i][g]) { n++; if (S.cover.mics[i][g]) heard++; } })); return [n, heard]; };
  const perim = [[10, 60], [230, 60], [230, 180], [10, 180]];
  const open = P.buildSite(grid({ perimeter: perim })), walled = P.buildSite(grid({ perimeter: perim, map: { base: 'grid', width_m: 240, height_m: 240, blocked: wall } }));
  assert.strictEqual(hidden(open)[0], 0, 'nothing hidden within camera range on an open site');
  const [n, heard] = hidden(walled); assert.ok(n > 0, 'the wall hides some fence from the camera'); assert.strictEqual(heard, n, 'microphones still hear all of it');
});

test('rehearsal is deterministic per seed and stays in bounds', () => {
  const S = P.buildSite(grid({ key_spots: [{ x_m: 120, y_m: 120, preset: 'protect', importance: 5 }], docks: [{ x_m: 100, y_m: 100 }] }));
  const F = [{ type: 'rover', count: 2 }, { type: 'drone', count: 1 }];
  const a = new P.Patrol(S, F, { seed: 3, horizon: 3600 }).run(), b = new P.Patrol(S, F, { seed: 3, horizon: 3600 }).run();
  assert.deepStrictEqual(a, b);
  assert.ok(a.perimeter_recent_share >= 0 && a.perimeter_recent_share <= 1);
  assert.ok(a.detected <= a.intruders && a.stranded === 0 && a.hours >= .99);
});

test('more rovers keep the fence fresher and cost more energy', () => {
  const S = P.buildSite(grid({ docks: [{ x_m: 120, y_m: 120 }] }));
  const one = P.rehearse(S, [{ type: 'rover', count: 1 }], { seeds: 2, families: ['unseen_layout'], horizon: 3600, recent_s: 300 }).overall;
  const four = P.rehearse(S, [{ type: 'rover', count: 4 }], { seeds: 2, families: ['unseen_layout'], horizon: 3600, recent_s: 300 }).overall;
  assert.ok(four.perimeter_recent_share > one.perimeter_recent_share + .1, `${four.perimeter_recent_share} vs ${one.perimeter_recent_share}`);
  assert.ok(four.wh_per_h > one.wh_per_h * 2.5);
});

test('an overwatch rover keeps a Protect spot inside its revisit target', () => {
  const S = P.buildSite(grid({ key_spots: [{ x_m: 120, y_m: 120, preset: 'protect', importance: 5 }], docks: [{ x_m: 60, y_m: 60 }] }));
  const without = P.rehearse(S, [{ type: 'rover', count: 2 }], { seeds: 2, families: ['unseen_layout'], horizon: 3600 }).overall;
  const withOw = P.rehearse(S, [{ type: 'rover', count: 2 }, { type: 'overwatch', count: 1 }], { seeds: 2, families: ['unseen_layout'], horizon: 3600 }).overall;
  assert.ok(withOw.key_over_share < without.key_over_share, `${withOw.key_over_share} < ${without.key_over_share}`);
  assert.ok(withOw.key_over_share < .1);
});

test('night is time-based, intruders scale with fence length, refresh is gradual', () => {
  const S = P.buildSite(grid({ key_spots: [{ x_m: 120, y_m: 120, preset: 'protect', importance: 5 }], docks: [{ x_m: 100, y_m: 100 }] }));
  const F = [{ type: 'rover', count: 1 }];
  const P1 = new P.Patrol(S, F, { seed: 3, horizon: 7200 });
  assert.strictEqual(P1.isNight(0), false); assert.strictEqual(P1.isNight(5399), false); assert.strictEqual(P1.isNight(5400), true);
  assert.ok(Math.abs(P1.rate_h - P.CFG.intruder_rate_per_h * S.perimeter_m / 880) < 1e-9, 'rate scales with fence length, not flat 1/h');
  const small = P.buildSite(grid({ map: { base: 'grid', width_m: 120, height_m: 120, blocked: [] }, key_spots: [], docks: [] }));
  const P2 = new P.Patrol(small, F, { seed: 3, horizon: 7200 });
  assert.ok(P2.rate_h < P1.rate_h, 'a shorter fence sees fewer intruders per hour');
  /* gradual refresh: one look in daylight leaves the watched fence fresher than before but not all the way to now */
  const P3 = new P.Patrol(S, F, { seed: 3, horizon: 3600 });
  const vNearFence = S.vis_seg.findIndex(row => row.some(Boolean));
  P3.robots[0].pos = vNearFence; P3.t = 1800; P3._observe(0);
  const fresh = [...P3.last_seen].filter(v => v > 0);
  assert.ok(fresh.length > 0, 'some fence was watched');
  assert.ok(fresh.every(v => v < 1800), 'a single look refreshes gradually, it does not stamp last_seen = t');
});

test('audio families are listed as trainer-only and never rehearsed silently', () => {
  const S = P.buildSite(grid({ key_spots: [{ x_m: 120, y_m: 120, preset: 'protect', importance: 5 }], docks: [{ x_m: 100, y_m: 100 }] }));
  assert.deepStrictEqual(P.AUDIO_NAMES, ['behind_wall', 'far_hearing', 'noisy_night', 'mic_fault', 'multi_source', 'sentinel']);
  assert.throws(() => P.familyEvents(S, 'behind_wall', 1, 7200, 3), /trainer-only/);
  assert.throws(() => P.rehearse(S, [{ type: 'rover', count: 1 }], { families: ['sentinel'], seeds: 1, horizon: 600 }), /trainer-only/);
  /* family durations are fractions of the horizon: rain/comms last H/3 at any horizon */
  for (const H of [3600, 7200, 21600]) {
    const rain = P.familyEvents(S, 'weather', 7, H, 2).events.find(e => e.kind === 'rain');
    assert.ok(Math.abs((rain.t1 - rain.t0) - H / 3) < 1e-6, 'rain lasts a third of the horizon');
    const comms = P.familyEvents(S, 'comms_loss', 7, H, 2).events[0];
    assert.ok(Math.abs((comms.t1 - comms.t0) - H / 3) < 1e-6, 'comms loss lasts a third of the horizon');
  }
});

test('scenario families inject their events like scenarios.make', () => {
  const S = P.buildSite(grid({ key_spots: [{ x_m: 40, y_m: 40, preset: 'protect', importance: 5 }, { x_m: 200, y_m: 200, preset: 'care', importance: 1 }], docks: [{ x_m: 120, y_m: 120 }, { x_m: 60, y_m: 200 }] }));
  const kinds = f => P.familyEvents(S, f, 1, 7200, 3).events.map(e => e.kind).sort();
  assert.deepStrictEqual(kinds('weather'), ['rain', 'wind']);
  assert.deepStrictEqual(kinds('sensor_fault'), ['battery_drain', 'camera_blind']);
  assert.deepStrictEqual(kinds('comms_loss'), ['comms_loss']);
  assert.deepStrictEqual(kinds('distraction'), ['decoy', 'key_intruder']);
  const lb = P.familyEvents(S, 'low_battery', 1, 7200, 3); assert.strictEqual(lb.start_bat, .3); assert.strictEqual(lb.docks.length, 1);
  const d = P.familyEvents(S, 'distraction', 1, 7200, 3).events, k = S.keys[d[1].key], seg = S.segs[d[0].seg];
  assert.strictEqual(k.preset, 'protect', 'the quiet approach targets the most important spot');
  assert.ok(Math.hypot(seg[0] - k.x, seg[1] - k.y) > 200, 'the decoy is on the far fence');
  const r = P.rehearse(S, [{ type: 'rover', count: 3 }], { seeds: 2, horizon: 3600 });
  assert.deepStrictEqual(Object.keys(r.families), P.FAMILY_NAMES);
  assert.ok(r.families.distraction.key_caught_share != null);
});

test('recommend returns ranked unique options, docks and drivable routes', () => {
  const plan = P.quickPlan({ base: 'grid', width_m: 240, height_m: 240, blocked: [] }, 120, 120, 'protect', 5);
  const rec = P.recommend(plan, { horizon: 3600, seeds: 2, screen_seeds: 2 });
  const tags = rec.options.map(o => o.tag); assert.ok(tags.includes('recommended')); assert.strictEqual(new Set(tags).size, tags.length);
  for (let i = 1; i < rec.options.length; i++) assert.ok(rec.options[i].overall.robots > rec.options[i - 1].overall.robots);
  assert.ok(rec.site.docks.length >= 1 && rec.docks_placed);
  const nR = rec.recommended.fleet.filter(f => f.type === 'rover').reduce((a, f) => a + f.count, 0);
  assert.strictEqual(Object.keys(rec.routes).length, nR);
  Object.values(rec.routes).forEach(w => { const p = P.routePath(rec.site, w); for (let i = 1; i < p.length; i++) assert.ok(rec.site.nbr[p[i - 1]].includes(p[i]) || p[i - 1] === p[i], 'route steps are graph edges'); });
});

test('export is versioned, hashed and tamper-evident; the committed fixture verifies', () => {
  const plan = grid({ key_spots: [{ x_m: 100, y_m: 100, preset: 'watch', importance: 3 }], docks: [{ x_m: 50, y_m: 50 }], fleet: [{ type: 'rover', count: 2 }, { type: 'drone', count: 1 }] });
  const out = P.exportPlan(plan, null, { created: 'x' });
  assert.strictEqual(out.schema, 'fsp.plan/v1'); assert.strictEqual(out.label, 'SIM'); assert.ok(P.verifyPlan(out));
  assert.deepStrictEqual(out.fleet.map(f => f.trainer), ['supported', 'planner only']);
  /* the plan no longer claims the CFG is 'same values': it lists what is mirrored and what is ported but not modelled */
  assert.strictEqual(typeof out.params.cfg, 'object'); assert.ok(out.params.cfg.mirrored.includes('battery_wh'));
  assert.strictEqual(out.params.cfg.not_mirrored.terrain, P.NOT_MODELLED.terrain);
  assert.ok(out.params.scenario_families.audio_trainer_only.includes('behind_wall'));
  assert.strictEqual(out.rehearsal, null);
  const bad = JSON.parse(JSON.stringify(out)); bad.key_spots[0].importance = 5; assert.ok(!P.verifyPlan(bad));
  const fix = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'plan-example.json'), 'utf8')); assert.ok(P.verifyPlan(fix));
});
