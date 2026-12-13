// The deployed entry point, src/index.ts, with the real @forge/resolver dispatch and the real
// @forge/api over a fake Forge runtime. It pins what the other tests cannot, because they inject
// `appContext`, the fetch and the store: that each manifest handler exists, that the resolver the
// macro calls is registered, and that the license checked is the one Forge reports.
import './support/typescript-loader.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { licenseStates } from './support/license-states.mjs';
import { runtime } from './support/forge-entry.mjs';

const manifest = parse(readFileSync(new URL('../manifest.yml', import.meta.url), 'utf8'));
const licensed = { environmentType: 'PRODUCTION', license: { active: true } };
const refusal = /has no active subscription on this site/;
// What Forge hands the function for the macro's `invoke('feed', { url })`, before any URL is set.
const invocation = {
  call: { functionKey: 'feed', payload: { url: '' } },
  payload: { url: '' },
  context: { extension: { type: 'macro', config: {} } },
};
const signedIn = { principal: { accountId: 'synthetic-user' } };

runtime(licensed);
const entry = await import('../src/index.ts');

test('every manifest function names an export of src/index.ts', () => {
  for (const fn of manifest.modules.function) {
    const [file, name] = fn.handler.split('.');
    assert.equal(file, 'index', fn.key);
    assert.equal(typeof entry[name], 'function', `src/index.ts exports no ${name}`);
  }
});

test('the feed resolver checks the license Forge reports before anything else', async () => {
  for (const [state, app, allowed] of licenseStates) {
    const requests = runtime(app);
    const result = await entry.handler(structuredClone(invocation), signedIn);
    assert.equal(result.ok, false, state);
    assert.match(result.error, allowed ? /Edit the macro and enter a feed URL\./ : refusal, state);
    assert.deepEqual(requests, [], state);
  }
});

test('the settings page, which only calls Atlassian from the browser, declares no resolver', () => {
  for (const module of manifest.modules['confluence:globalSettings'])
    assert.equal(module.resolver, undefined, module.key);
});
