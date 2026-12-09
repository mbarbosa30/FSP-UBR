import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Script } from 'node:vm';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(resolve(root, 'web/hub/index.html'), 'utf8');
const sources = [...html.matchAll(/<script\\s+src="([^"]+)"\\s*><\\/script>/g)].map(x => x[1]);
assert.ok(sources.length > 0, 'Hub HTML must load its application scripts');

const bundle = sources.map(src => {
  const path = src.startsWith('/assets/')
    ? resolve(root, 'web', src.slice(1))
    : resolve(root, 'web/hub', src);
  return '\\n;/* ' + src + ' */\\n' + readFileSync(path, 'utf8');
}).join('\\n');

assert.doesNotThrow(() => new Script(bundle, { filename: 'fsp-hub-classic-scripts.js' }),
  'Classic script globals must not collide; a duplicate top-level const/function prevents later scripts from parsing');
console.log('Hub classic-script global declarations: OK');
