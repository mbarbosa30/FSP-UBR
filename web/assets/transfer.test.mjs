import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import './transfer.js';

const {valid, show} = globalThis.FSPTransfer;
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const report = JSON.parse(read('../sim/site-v20-report.json'));

test('published data agrees with all time caps and survey costs', () => {
  assert.ok(valid(report));
  for (const invalid of [null, {...report, release:true}, {...report, label:'FIELD'},
    {...report, scope:'acceptance'}, {...report, followup:null}]) assert.equal(valid(invalid), false);
  const corrupted = structuredClone(report);
  corrupted.followup.arms.physical.points[0].reached = 101;
  assert.equal(valid(corrupted), false);
  const biased = structuredClone(report);
  biased.savings_if_new_survey.mean = biased.savings.fleet.mean;
  assert.equal(valid(biased), false);
});

test('cohort and hours select the matching counts, with no live registry dependency', () => {
  class Element {
    children = [];
    append(...nodes) { this.children.push(...nodes); }
    replaceChildren() { this.children = []; }
    setAttribute() {}
  }
  const ids = Object.fromEntries([...read('../evidence/index.html').matchAll(/\bid="([^"]+)"/g)]
    .map(([,id]) => [id, new Element()]));
  const doc = {getElementById:id => ids[id], createElement:() => new Element(),
    createElementNS:() => new Element()};
  const panel = ids['transfer-panel'], budget = ids['transfer-budget'];
  const values = () => ids['transfer-bars'].children.map(li => li.children[2].value);
  panel.value = 'followup';
  budget.value = '0';
  show(report, doc);
  assert.equal(ids['transfer-legend'].children.length, 3);
  assert.equal(ids['transfer-figure'].hidden, false);
  assert.deepEqual(values(), [80,28,23,13,0]);
  assert.match(ids['transfer-cost'].textContent, /0\.55 h more/);
  budget.value = '4';
  budget.onchange();
  assert.deepEqual(values(), [100,99,97,95,24]);
  panel.value = 'original';
  budget.value = '0';
  panel.onchange();
  assert.deepEqual(values(), [99,47,20,0,0]);
  assert.match(ids['transfer-method'].textContent, /same imperfect map/);
  show(null, doc);
  assert.equal(ids['transfer-results'].hidden, true);
  assert.equal(ids['transfer-figure'].hidden, true);
  assert.equal(ids['ob-hero-v'].textContent, '—');
});
