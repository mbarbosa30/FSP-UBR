import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const M = require('./lab-metrics.js');

const model = (name, map50, latency, patch = {}) => ({
  id: name, map50, latency,
  sha: 'a'.repeat(64), fingerprint: 'labels+pixels:v1', scorer: 3,
  classes: ['person', 'vehicle'],
  ev: { ms_per_image: latency, latency_metric: 'mean', test_set_sha256: 'a'.repeat(64), test_set_fingerprint: 'labels+pixels:v1', scorer_version: 3,
        resolution: 640, inference: { hardware_id: 'DGX-H100', backend: 'onnxruntime', precision: 'fp16', batch_size: 1 } },
  arch: { classes: ['person', 'vehicle'] }, ...patch
});

const a = model('A', .90, 50), b = model('B', .88, 40), c = model('C', .85, 60), d = model('D', .89, 60);
assert.ok(M.qualityKey(a), 'complete quality identity is comparable');
assert.ok(M.runtimeKey(a), 'complete runtime identity is comparable');
assert.deepEqual(M.paretoFrontier([a,b,c,d]).map(x => x.id).sort(), ['A','B'],
  'frontier retains the accuracy/latency trade-off and removes dominated models');

const otherResolution = model('E', .91, 35, { ev: { ...a.ev, resolution: 512 } });
assert.notEqual(M.qualityKey(a), M.qualityKey(otherResolution), 'different input resolution is not quality-comparable');
assert.ok(M.mismatchFields(a, otherResolution).includes('input_px'));

const otherHardware = model('F', .91, 35, { ev: { ...a.ev, inference: { ...a.ev.inference, hardware_id: 'Jetson Orin' } } });
assert.equal(M.qualityKey(a), M.qualityKey(otherHardware), 'quality can be compared on the same frozen evaluation contract');
assert.notEqual(M.runtimeKey(a), M.runtimeKey(otherHardware), 'latency cannot be compared across hardware');

const missingRuntime = model('G', .91, 35, { ev: { ...a.ev, inference: { resolution: 640 } } });
assert.equal(M.runtimeKey(missingRuntime), null, 'unknown runtime identity must not be silently grouped');
assert.ok(M.mismatchFields(a, missingRuntime).includes('hardware'));
console.log('Model Lab comparison contract: ok');

const p95 = model('P95', .90, 45, { ev: { ...a.ev, latency_metric: 'p95', latency_p95_ms: 45, ms_per_image: undefined } });
assert.notEqual(M.runtimeKey(a), M.runtimeKey(p95), 'mean and p95 latency statistics are not mixed');
