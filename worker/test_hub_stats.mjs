// node worker/test_hub_stats.mjs : checks web/hub/stats.js against scipy (Clopper-Pearson, Wilson) and statsmodels (Newcombe)
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const require = createRequire(import.meta.url);
const S = require('../web/hub/stats.js');
const ref = JSON.parse(readFileSync(new URL('./fixtures/stats_reference.json', import.meta.url)));
const TOL = 2e-6; let n = 0;
const close = (a, b, what) => { assert.ok(Math.abs(a - b) <= TOL, `${what}: got ${a}, want ${b}`); n++; };
for (const [k, N, lo, hi] of ref.cp) { const [a, b] = S.cp(k, N); close(a, lo, `cp(${k},${N}) lower`); close(b, hi, `cp(${k},${N}) upper`); }
for (const [k, N, lo, hi] of ref.wilson) { const [a, b] = S.wilson(k, N); close(a, lo, `wilson(${k},${N}) lower`); close(b, hi, `wilson(${k},${N}) upper`); }
for (const [a, b, c, d, lo, hi] of ref.newcombe) { const r = S.newcombe(a, b, c, d); close(r[0], lo, `newcombe(${a}/${b} - ${c}/${d}) lower`); close(r[1], hi, `newcombe(${a}/${b} - ${c}/${d}) upper`); close(r[2], a / b - c / d, 'newcombe point estimate'); }
// Newcombe 1998, Table II, row A: 56/70 against 48/80 gives 0.2000 with interval 0.0524 to 0.3339 (method 10)
const nc = S.newcombe(56, 70, 48, 80); assert.ok(Math.abs(nc[0] - 0.0524) < 5e-5 && Math.abs(nc[1] - 0.3339) < 5e-5, 'newcombe paper values'); n++;
// the interval is not symmetric: the point estimate is not its midpoint (the run page used to print the midpoint as the change)
const x = S.newcombe(30, 30, 10, 40); assert.ok(Math.abs((x[0] + x[1]) / 2 - x[2]) > 1e-2); n++;
// zero-failure evidence: how many clean tries prove a target at 95 % one-sided
assert.equal(S.zeroFail(0.95), 59); assert.equal(S.zeroFail(0.99), 299); n += 2;
assert.ok(S.lower1(59, 59) >= 0.95 - 1e-9 && S.lower1(58, 58) < 0.95); n++;
assert.deepEqual(S.cp(0, 0), [0, 1]); assert.equal(S.newcombe(1, 0, 1, 5), null); n += 2;
console.log(`hub stats ok: ${n} checks against scipy and statsmodels`);
