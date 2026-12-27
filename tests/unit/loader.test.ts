import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
// @ts-expect-error plain JavaScript module
import { createLoader, modulesFor } from '../../frontend/shell/src/loader.js';

const manifest = JSON.parse(readFileSync(new URL('../../frontend/shell/src/manifest.json', import.meta.url), 'utf8'));
const entry = manifest.modules[0];
const registry = { get: () => true };
const good = { meta: { contractVersion: 1, version: '1' } };

test('roles decide which modules appear', () => {
  assert.equal(modulesFor(manifest, 'student').length, 3);
  assert.equal(modulesFor(manifest, 'registrar').length, 4);
});
test('code from outside /mfe/ is never loaded', () => {
  for (const bad of ['https://evil.example/x.js', '//evil.example/x.js', '/mfe/../x.js'])
    assert.deepEqual(modulesFor({ modules: [{ ...entry, entry: bad }] }, 'student'), []);
});
test('incompatible, unregistered and slow modules are rejected', async () => {
  await assert.rejects(createLoader({ importer: async () => ({ meta: { contractVersion: 2 } }), registry })(entry), /contract/);
  await assert.rejects(createLoader({ importer: async () => good, registry: { get: () => undefined } })(entry), /register/);
  await assert.rejects(createLoader({ importer: () => new Promise(() => {}), registry, timeoutMs: 10 })(entry), /timed out/);
});
test('a retry uses a fresh URL', async () => {
  const urls: string[] = [];
  const load = createLoader({ registry, importer: async (u: string) => { urls.push(u); if (urls.length === 1) throw new Error('offline'); return good; } });
  await assert.rejects(load(entry));
  assert.equal((await load(entry)).version, '1');
  assert.deepEqual(urls, [entry.entry, `${entry.entry}?retry=1`]);
});
