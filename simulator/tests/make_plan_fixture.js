/* Writes tests/fixtures/plan-example.json: a recommended plan on the blank grid, used by the node and Python tests. */
const fs = require('fs'), path = require('path'), P = require('../src/p-plan.js');
const plan = { map: { base: 'grid', width_m: 240, height_m: 240, blocked: Array.from({ length: 8 }, (_, i) => 20 * 48 + 18 + i) }, ground: 'paving',
  perimeter: [[12, 12], [228, 12], [228, 200], [120, 228], [12, 228]],
  key_spots: [{ id: 'k1', x_m: 120, y_m: 110, preset: 'protect', importance: 5 }, { id: 'k2', x_m: 60, y_m: 180, preset: 'watch', importance: 3 }, { id: 'k3', x_m: 190, y_m: 60, preset: 'prevent', importance: 2 }],
  docks: [{ x_m: 100, y_m: 130 }], fleet: [] };
const rec = P.recommend(plan, { horizon: 3600, seeds: 2, screen_seeds: 2 });
const out = P.exportPlan(plan, rec, { created: '2026-12-05T00:00:00Z' });
fs.writeFileSync(path.join(__dirname, 'fixtures', 'plan-example.json'), JSON.stringify(out, null, 1) + '\n');
console.log(out.sha256, rec.recommended.label);
