// Hub P1 fixes: Intelligence headline, benchmark opening state, live compute.
// Run from the repo root as `node worker/test_hub_intelligence_fixes.mjs`.
// No browser, no network: file assertions only.
import { readFileSync } from 'node:fs';
const read = p => readFileSync(p, 'utf8');
const analysis = read('web/assets/analysis.js');
const crossed = read('web/assets/crossed.js');
const observatory = read('web/assets/observatory.js');
let pass = 0, fail = 0;
const ok = (name, cond) => { if (cond) { pass++; console.log('ok   ' + name); } else { fail++; console.log('FAIL ' + name); } };

// 1 · Intelligence headline leads with the declared baseline, and the
// chronological comparison is labelled separately. Comparability requires the
// same test set, scorer, resolution and architecture.
ok('analysis defines the evaluation-contract check', analysis.includes('function sameEvalContract'));
const contractStart = analysis.indexOf('function sameEvalContract');
const contract = analysis.slice(contractStart, analysis.indexOf('\n}\n', contractStart));
ok('contract checks test set, scorer, resolution and architecture',
  ['test_set', 'scorer', 'resolution', 'architecture'].every(k => contract.includes(k)));
ok('contract does not enforce a class-map check (the payload has no such field)', !contract.includes('classes'));
ok('previous-run lookup uses the contract, not test-set equality alone',
  analysis.includes('sameEvalContract(x, last)') && !analysis.includes("x.test_set && x.test_set === last.test_set"));
ok('headline reads the declared baseline run', analysis.includes('last.baseline_run') && analysis.includes('Declared baseline'));
ok('baseline leads the chronological comparison',
  analysis.indexOf('Declared baseline') !== -1 &&
  analysis.indexOf('Declared baseline') < analysis.indexOf('points over the previous run'));
ok('no-comparison fallback cites the evaluation contract',
  analysis.includes('no earlier run shared its evaluation contract'));

// 2 · Benchmark opens on a slice where the fence holds, summarises the slice
// outcome in one line, and persists the selected slice in the URL.
ok('crossed restores the slice from URL params', crossed.includes('URLSearchParams') && crossed.includes('params.get('));
ok('crossed writes the slice back to the URL without dropping the hash',
  crossed.includes('replaceState') && crossed.includes('location.hash'));
ok('crossed defaults to a slice where the fence holds',
  crossed.includes('defaultFeasibleRovers') && crossed.includes('sliceHasHold'));
ok('crossed summarises the slice outcome in one line',
  crossed.includes('an-crossed-slice') && crossed.includes('hold the fence'));
ok('change handler persists then renders',
  crossed.includes("root.addEventListener('change', () => { writeParams(); render(); })"));

// 3 · Live compute: the connection indicator reflects telemetry age, and the
// pipeline outcome shows its states with timestamps and links.
ok('connection label accounts for telemetry age',
  observatory.includes('function connectionLabel') && observatory.includes('telemetry stale') && observatory.includes('telemetry live'));
ok('boot uses the telemetry-aware connection label',
  observatory.includes("setText('#connection', connectionLabel(sum))"));
ok('pipeline name links to its run page',
  observatory.includes("'/hub/#/run/'") && observatory.includes("nameEl.innerHTML='<a href="));
ok('pipeline shows the run end time', observatory.includes('run.ended') && observatory.includes("'#run-ended'"));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
