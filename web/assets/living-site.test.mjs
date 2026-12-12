import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import './living-site.js';

const {valid, validPrevious, show} = globalThis.FSPLivingSite;
const read = path => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const report = read('../sim/site-v22-report.json');
const previous = read('../sim/site-v21-overlap.json');

test('the published yard report matches its own paired counts and gate', () => {
  assert.equal(valid(report), true);
  assert.equal(validPrevious(previous), true);
  assert.equal(report.improvement_shown, false);
  assert.equal(report.arms.learned.both_delivered, 86);
  assert.equal(report.arms.muted.both_delivered, 86);
  assert.equal(report.arms.vision_only.both_delivered, 86);
  assert.equal(report.paired.scheduler.delivered.pp, 59);
  for (const invalid of [null, {...report, release: true}, {...report, label: 'FIELD'},
    {...report, scope: 'acceptance'}, {...report, improvement_shown: true}]) {
    assert.equal(valid(invalid), false);
  }
  const swapped = structuredClone(report);
  swapped.arms.scheduler.both_delivered = 86;
  assert.equal(valid(swapped), false);
  const opened = structuredClone(previous);
  opened.learned = {both_delivered: 0};
  assert.equal(validPrevious(opened), false);
});

test('the comparison control changes the counts and keeps an unfinished v21 result separate', () => {
  class Element {
    children = [];
    style = {};
    hidden = false;
    value = 'muted';
    append(...nodes) { this.children.push(...nodes); }
    replaceChildren() { this.children = []; }
    setAttribute(name, value) { this.attrs = {...this.attrs, [name]: value}; }
  }
  const ids = Object.fromEntries([...readFileSync(new URL('../evidence/index.html', import.meta.url), 'utf8')
    .matchAll(/\bid="([^"]+)"/g)].map(([, id]) => [id, new Element()]));
  const doc = {getElementById: id => ids[id], createElement: () => new Element()};
  const select = ids['yard-compare'];
  const values = () => ids['yard-bars'].children.map(row => row.children[1].textContent);
  show(report, doc, previous);
  assert.equal(ids['yard-pairs'].textContent, '86/100');
  assert.match(ids['yard-verdict'].textContent, /did not clear the predeclared delivery gain/);
  assert.match(ids['yard-verdict'].textContent, /1 site/);
  assert.match(ids['yard-normal'].textContent, /Vision: site 0\.41/);
  assert.deepEqual(values(), [
    '99 versus 99',
    '86 versus 86',
    '86 versus 86',
  ]);
  assert.match(ids['yard-difference'].textContent, /same number of sites/);
  assert.match(ids['yard-previous'].textContent, /no finished result/);
  assert.match(ids['yard-previous'].textContent, /0 of 100/);
  select.value = 'scheduler';
  select.onchange();
  assert.deepEqual(values(), [
    '99 versus 30',
    '86 versus 27',
    '86 versus 27',
  ]);
  assert.match(ids['yard-difference'].textContent, /ahead by 59 percentage points/);
  assert.match(ids['yard-cost'].textContent, /Quiet-window pages: 0 versus 58/);
  select.value = 'no_memory';
  select.onchange();
  assert.match(ids['yard-bars'].children[2].children[1].textContent, /86 versus 23/);
  show(null, doc, null);
  assert.equal(ids['yard-pairs'].textContent, '—');
  assert.equal(ids['yard-panel'].hidden, true);
  assert.match(ids['yard-previous'].textContent, /not available/);
});
