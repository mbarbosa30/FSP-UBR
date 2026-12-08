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
  for (const k of ['idle_w', 'battery_wh', 'charge_w', 'reserve', 'see_m', 'key_m', 'mic_m', 'confirm_s', 'max_stale_s', 'stuck_recover_s', 'intruder_dwell_s']) {
    const m = py.match(new RegExp(`"${k}": ([\\d.]+)`)); assert.ok(m, k); assert.strictEqual(+m[1], P.CFG[k], k);
  }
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
  const bad = JSON.parse(JSON.stringify(out)); bad.key_spots[0].importance = 5; assert.ok(!P.verifyPlan(bad));
  const fix = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'plan-example.json'), 'utf8')); assert.ok(P.verifyPlan(fix));
});
