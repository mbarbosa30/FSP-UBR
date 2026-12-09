import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const hubCss = readFileSync(resolve(root, 'web/hub/hub.css'), 'utf8');
const commandCss = readFileSync(resolve(root, 'web/hub/command.css'), 'utf8');
const commandJs = readFileSync(resolve(root, 'web/hub/command.js'), 'utf8');

// A self-referential custom property resolves to the guaranteed-invalid value and
// silently removes theme/layout tokens from every page.
assert.doesNotMatch(hubCss, /--([a-z0-9_-]+)\s*:\s*var\(--\1\)/i);
for (const token of ['--wrap:', '--s3:', '--s4:', '--s5:']) {
  assert.ok(hubCss.includes(token), `Missing shared layout token ${token}`);
}

// The observatory must inherit the shared day/night palette rather than pinning
// a second, dark-only palette that breaks the global theme switch.
assert.doesNotMatch(commandCss, /#[0-9a-f]{3,8}\b|rgba?\(/i);
assert.doesNotMatch(commandJs, /#[0-9a-f]{3,8}\b|rgba?\(/i);
assert.ok(commandJs.includes('Physical evidence gates'), 'Physical calibration evidence panel is missing');
for (const token of ['--pi-panel:var(--p1)', '--pi-panel2:var(--p2)', '--pi-ink:var(--ink)', '--pi-orange:var(--sig)']) {
  assert.ok(commandCss.includes(token), `Observatory is missing theme token ${token}`);
}
console.log('Hub design tokens and theme inheritance: OK');
