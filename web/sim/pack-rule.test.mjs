import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const { decide } = require('./pack-rule.js');
const golden = JSON.parse(readFileSync(new URL('./packs/v23/golden/decisions.json', import.meta.url), 'utf8'));

test('the browser rule matches the Python golden decisions', () => {
  assert.equal(golden.schema, 'fsp.golden/v1');
  assert.ok(golden.cases.length >= 6);
  for (const row of golden.cases) {
    assert.deepEqual(decide(golden.graph, row.state), row.decision, row.name);
  }
});

test('the v23 pack is the rule and does not claim a measured twin', () => {
  const { standing } = require('./pack-rule.js');
  const dir = new URL('./packs/v23/', import.meta.url);
  const manifest = JSON.parse(readFileSync(new URL('manifest.json', dir), 'utf8'));
  const scores = JSON.parse(readFileSync(new URL('scores.json', dir), 'utf8'));
  assert.equal(manifest.policy_kind, 'rule');
  assert.equal(manifest.release, false);
  assert.equal(scores.onnx_score_gate.ran, false);
  assert.equal(scores.int8_recall_gate.ran, false);
  assert.equal(standing, 'simulated twin, not yet checked against field data');
  assert.doesNotMatch(JSON.stringify(manifest) + standing, /ready for a Jetson|extreme realism|UBR rover/i);
});
