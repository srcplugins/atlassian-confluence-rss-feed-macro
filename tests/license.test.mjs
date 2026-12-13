import './support/typescript-loader.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { forgeContract } from './support/forge-contract.mjs';
import { licenseStates } from './support/license-states.mjs';
const { registerResolvers } = await import('../src/resolvers.ts');

const refusal = /has no active subscription on this site\. A site administrator can subscribe/;
const rss = '<rss><channel><title>T</title><item><title>A</title></item></channel></rss>';

test('the feed resolver runs only for a licensed installation, and checks before any fetch', async () => {
  for (const [state, app, allowed] of licenseStates) {
    let fetches = 0;
    let reads = 0;
    const handlers = registerResolvers({
      Resolver: forgeContract().Resolver,
      fetch: async () => {
        fetches++;
        return { status: 200, headers: new Headers(), body: new Response(rss).body };
      },
      store: {
        get: async () => (reads++, undefined),
        set: async () => undefined,
      },
      appContext: () => structuredClone(app),
    });
    const result = await handlers.feed({ payload: { url: 'https://blog.example.com/feed' } });
    if (allowed) assert.equal(result.ok, true, state);
    else {
      assert.equal(result.ok, false, state);
      assert.match(result.error, refusal, state);
      assert.equal(fetches + reads, 0, state);
    }
  }
});
