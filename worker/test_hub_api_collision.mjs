// Hub classic-script global-scope regression test: run from the repo root as
// `node worker/test_hub_api_collision.mjs`.
// web/hub/index.html loads its scripts as classic (non-module) scripts, so
// every top-level declaration in every listed script shares one global scope.
// A name declared with let/const/class in one script and declared again in
// any other script is a SyntaxError at load time ("Identifier 'x' has already
// been declared") and the later script never runs. That is exactly what
// happened with `api`: web/hub/lab-metrics.js declared `const api` (a lab
// helpers object) and web/hub/hub.js declared `async function api` (the fetch
// helper), so hub.js never ran and the Hub stuck on its loading screen.
// No browser, no network: file assertions only.
import { readFileSync, existsSync } from 'node:fs';

const read = p => readFileSync(p, 'utf8');
let pass = 0, fail = 0;
const ok = (name, cond) => {
  if (cond) { pass++; console.log('ok   ' + name); }
  else { fail++; console.log('FAIL ' + name); }
};

const html = read('web/hub/index.html');
const scripts = [...html.matchAll(/<script\s+src="([^"]+)"/g)].map(m => m[1]);
ok('hub index loads scripts as classic scripts (no type=module)', !/<script[^>]*type="module"/.test(html));
ok('hub index loads lab-metrics.js before hub.js', scripts.indexOf('lab-metrics.js') !== -1 && scripts.indexOf('hub.js') !== -1 && scripts.indexOf('lab-metrics.js') < scripts.indexOf('hub.js'));

// Top-level declarations only: column-0 `const|let|var <name>`, `function`
// (incl. `async function`), and `class <name>`. Indented declarations live
// inside a function or block and do not touch the global scope.
const declRe = /^(?:const|let|var)\s+([A-Za-z_$][\w$]*)/;
const fnRe = /^(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)\s*\(/;
const clsRe = /^class\s+([A-Za-z_$][\w$]*)/;
const byName = new Map(); // name -> [{file, lexical}]
for (const src of scripts) {
  const path = src.startsWith('/') ? 'web' + src : 'web/hub/' + src;
  ok(`script listed in hub index exists: ${src}`, existsSync(path));
  if (!existsSync(path)) continue;
  for (const line of read(path).split('\n')) {
    if (line !== line.trimStart()) continue;
    const m = declRe.exec(line) || fnRe.exec(line) || clsRe.exec(line);
    if (!m) continue;
    const lexical = /^(?:const|let|class)/.test(line);
    if (!byName.has(m[1])) byName.set(m[1], []);
    byName.get(m[1]).push({ file: src, lexical });
  }
}

// A name is a load-time collision when it is declared lexically (const/let/
// class) in one script and declared again in any other script. var+var and
// function+function re-declarations are harmless and are not flagged.
const collisions = [];
for (const [name, decls] of byName) {
  const files = new Set(decls.map(d => d.file));
  if (files.size > 1 && decls.some(d => d.lexical)) {
    collisions.push(`${name} in ${[...files].join(', ')}`);
  }
}
ok('no top-level name is declared twice across the Hub scripts', collisions.length === 0);
if (collisions.length) console.log('     collisions: ' + collisions.join(' ; '));

// Direct regression assertion for the reported bug: exactly one `api` in
// the whole page, and it is hub.js's fetch helper.
const apiDecls = byName.get('api') || [];
ok('exactly one top-level `api` across the Hub scripts (hub.js fetch helper)',
  apiDecls.length === 1 && apiDecls[0].file === 'hub.js' && !apiDecls[0].lexical);
ok('lab-metrics.js no longer declares a top-level `api` object',
  !(byName.get('api') || []).some(d => d.file === 'lab-metrics.js'));
ok('lab-metrics.js still exposes its helpers as FSP_LAB_METRICS / module.exports',
  read('web/hub/lab-metrics.js').includes('globalThis.FSP_LAB_METRICS = labApi')
  && read('web/hub/lab-metrics.js').includes('module.exports = labApi'));

console.log(`\n${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
