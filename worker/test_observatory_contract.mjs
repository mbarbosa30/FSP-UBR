import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const worker = readFileSync(new URL('./index.js', import.meta.url), 'utf8');
const ui = readFileSync(new URL('../web/hub/command.js', import.meta.url), 'utf8');

assert.match(worker, /if \(p === '\/api\/observatory'\)/, 'Worker must expose the Observatory endpoint');
assert.match(worker, /async function getObservatory\(env, demo\)/, 'Observatory endpoint must have a dedicated compact data builder');
assert.match(worker, /registry_count:/, 'Observatory payload must expose total visible registry count');
assert.match(worker, /results_count:/, 'Observatory payload must expose an evaluation count without returning all result rows');
assert.match(worker, /telemetry_count:/, 'Observatory payload must distinguish raw telemetry count from plotted bins');
assert.match(worker, /sensor_evidence:/, 'Observatory payload must carry explicit sensor provenance');
assert.match(worker, /detector_run:/, 'Observatory payload must include the compact detector run contract');

assert.match(ui, /api\('\/observatory'\)/, 'Hub first render must use the compact Observatory endpoint');
assert.doesNotMatch(ui, /api\('\/summary'\)/, 'Hub first render must not fetch the heavyweight summary bundle');
assert.doesNotMatch(ui, /api\('\/runs\//, 'Hub first render must not fan out into serial run-detail requests');
assert.match(ui, /d\.registry_count/, 'Registry KPI must use the total registry count');
assert.match(ui, /d\.results_count/, 'Evaluation KPI must use the compact result count');
assert.match(ui, /d\.telemetry_count/, 'Telemetry KPI must use raw sample count');
assert.match(ui, /x\.detail/, 'Sensor provenance cards must explain evidence state');

console.log('Observatory first-render contract: all assertions passed');
