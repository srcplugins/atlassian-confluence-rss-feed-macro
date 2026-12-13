// The feed resolver (src/resolvers.ts and src/service.ts) with a scripted fetch and an in-memory
// store whose entries the tests move back in time: caching, conditional revalidation, fallback,
// remembered failures and every refusal.
import './support/typescript-loader.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { forgeContract } from './support/forge-contract.mjs';
const { registerResolvers } = await import('../src/resolvers.ts');

const url = 'https://blog.example.com/feed';
const rss = (title) =>
  `<rss><channel><title>Blog</title><item><title>${title}</title><link>https://blog.example.com/1</link></item></channel></rss>`;
const refusedHop = {
  status: 403,
  headers: { 'forge-proxy-error': 'EGRESS_NOT_ALLOWED' },
  body: 'no',
};

function harness() {
  const answers = [];
  const fetches = [];
  const entries = new Map();
  const handlers = registerResolvers({
    Resolver: forgeContract().Resolver,
    fetch: async (target, init) => {
      fetches.push({ url: target, headers: { ...init.headers }, redirect: init.redirect });
      const next = answers.shift();
      if (!next) throw Error(`Unexpected fetch ${target}`);
      if (next instanceof Error) throw next;
      if (next.respond) return next.respond(init);
      return {
        status: next.status ?? 200,
        headers: new Headers(next.headers ?? {}),
        body: next.body === undefined ? null : new Response(next.body).body,
      };
    },
    store: {
      get: async (key) => structuredClone(entries.get(key)?.value),
      set: async (key, value, seconds) =>
        void entries.set(key, { value: structuredClone(value), seconds }),
    },
    appContext: () => ({ environmentType: 'DEVELOPMENT' }),
  });
  const load = (payload = { url }) => handlers.feed({ payload });
  return { answers, fetches, entries, load };
}

// The service reads the real clock; the harness moves cached entries back in time instead.
const age = (h, ms) => {
  for (const { value } of h.entries.values()) {
    if (value.copy) value.copy.fetchedAt -= ms;
    if (value.failure) value.failure.retryAt -= ms;
  }
};
const stored = (h) => [...h.entries.values()].map((e) => e.value);

test('a first view fetches and caches for 7 days; a view within the hour uses the cache', async () => {
  const h = harness();
  h.answers.push({
    body: rss('First'),
    headers: { etag: '"v1"', 'last-modified': 'Tue, 01 Dec 2026 10:00:00 GMT' },
  });
  const first = await h.load();
  assert.equal(first.ok, true);
  assert.deepEqual(first.value.items, [
    {
      title: 'First',
      link: 'https://blog.example.com/1',
      date: null,
      excerpt: '',
      author: null,
      categories: [],
    },
  ]);
  assert.equal(first.value.refreshFailed, null);
  assert.equal(h.fetches[0].redirect, 'manual');
  assert.equal(h.fetches[0].headers['If-None-Match'], undefined);
  assert.equal([...h.entries.values()][0].seconds, 7 * 86400);
  assert.match([...h.entries.keys()][0], /^feed:[0-9a-f]{64}$/);

  age(h, 59 * 60 * 1000);
  const second = await h.load({ url: `${url}#ignored` });
  assert.deepEqual(second.value.items, first.value.items);
  assert.equal(h.fetches.length, 1);
});

test('a stale copy revalidates conditionally; a 304 keeps the items without parsing', async () => {
  const h = harness();
  h.answers.push({
    body: rss('First'),
    headers: { etag: '"v1"', 'last-modified': 'Tue, 01 Dec 2026 10:00:00 GMT' },
  });
  await h.load();
  age(h, 61 * 60 * 1000);
  h.answers.push({ status: 304, body: 'not a feed, and never parsed' });
  const result = await h.load();
  assert.equal(result.value.items[0].title, 'First');
  assert.deepEqual(
    {
      etag: h.fetches[1].headers['If-None-Match'],
      since: h.fetches[1].headers['If-Modified-Since'],
    },
    { etag: '"v1"', since: 'Tue, 01 Dec 2026 10:00:00 GMT' },
  );
  // Fresh again: the next view doesn't fetch.
  await h.load();
  assert.equal(h.fetches.length, 2);
});

test('a stale copy is replaced when the feed changed', async () => {
  const h = harness();
  h.answers.push({ body: rss('First') });
  await h.load();
  age(h, 2 * 60 * 60 * 1000);
  h.answers.push({ body: rss('Second') });
  assert.equal((await h.load()).value.items[0].title, 'Second');
});

test('a failed refresh shows the last good copy with the reason', async () => {
  for (const [answer, reason] of [
    [{ status: 503 }, /answered HTTP 503/],
    [Error('ECONNRESET'), /couldn't be reached at blog\.example\.com/],
    [{ body: '<html>maintenance</html>' }, /did not return an RSS or Atom feed/],
  ]) {
    const h = harness();
    h.answers.push({ body: rss('First') });
    await h.load();
    age(h, 3 * 60 * 60 * 1000);
    h.answers.push(answer);
    const result = await h.load();
    assert.equal(result.ok, true);
    assert.equal(result.value.items[0].title, 'First');
    assert.match(result.value.refreshFailed, reason);
  }
});

test('a domain no longer approved shows the approval message, never the cached copy', async () => {
  const h = harness();
  h.answers.push({ body: rss('First') });
  await h.load();
  age(h, 3 * 60 * 60 * 1000);
  h.answers.push(refusedHop);
  assert.deepEqual(await h.load(), {
    ok: false,
    error:
      'Ask a Confluence administrator to approve blog.example.com under Confluence administration → Apps → RSS Feed Macro.',
  });
});

test('failures without a cached copy show their cause', async () => {
  const chain = (n) =>
    Array.from({ length: n }, (_, i) => ({ status: 302, headers: { location: `/${i + 1}` } }));
  for (const [payload, answers, message] of [
    [{}, [], /^Edit the macro and enter a feed URL\.$/],
    [{ url: '   ' }, [], /^Edit the macro and enter a feed URL\.$/],
    [{ url: 7 }, [], /^Edit the macro/],
    [{ url: `https://blog.example.com/${'a'.repeat(2048)}` }, [], /longer than 2,048/],
    [{ url: 'http://blog.example.com/feed' }, [], /plain https:\/\/ address/],
    [{ url: 'https://blog.example.com:8443/feed' }, [], /plain https:\/\/ address/],
    [{ url: 'https://10.0.0.1/feed' }, [], /host can't be approved/],
    [{ url: 'feed' }, [], /not a valid https:\/\/ address/],
    [
      { url },
      [refusedHop],
      /^Ask a Confluence administrator to approve blog\.example\.com under Confluence administration → Apps → RSS Feed Macro\.$/,
    ],
    [
      { url },
      [{ status: 301, headers: { location: 'https://cdn.other.com/feed' } }, refusedHop],
      /^The feed at blog\.example\.com redirects to cdn\.other\.com\. Ask a Confluence administrator to approve cdn\.other\.com under/,
    ],
    [{ url: 'https://example.com./feed' }, [refusedHop], /approve example\.com under/],
    [
      { url },
      [{ status: 302, headers: { location: 'http://blog.example.com/x' } }],
      /redirected to an address/,
    ],
    [{ url }, chain(6), /redirected more than 5 times/],
    [{ url }, [{ status: 302 }], /HTTP 302 without a target/],
    [{ url }, [{ status: 404, body: 'gone' }], /answered HTTP 404/],
    [{ url }, [{ status: 304 }], /answered HTTP 304/],
    [
      { url },
      [{ headers: { 'content-length': String(3 * 1024 * 1024) }, body: 'x' }],
      /larger than 2 MB/,
    ],
    [{ url }, [{ body: 'x'.repeat(2 * 1024 * 1024 + 1) }], /larger than 2 MB/],
    [{ url }, [{ body: '{"items":[]}' }], /did not return an RSS or Atom feed/],
  ]) {
    const h = harness();
    h.answers.push(...answers);
    const result = await h.load(payload);
    assert.equal(result.ok, false, JSON.stringify(payload).slice(0, 60));
    assert.match(result.error, message, JSON.stringify(payload).slice(0, 60));
    assert.equal(h.answers.length, 0, 'every scripted answer was used');
    assert.ok(
      stored(h).every((e) => e.copy === null),
      'nothing is cached as a copy',
    );
  }
  // Exactly five redirects are followed.
  const h = harness();
  h.answers.push(...chain(5), { body: rss('Far') });
  assert.equal((await h.load()).value.items[0].title, 'Far');
});

test('a cache that fails to read or write never fails the view', async () => {
  const handlers = registerResolvers({
    Resolver: forgeContract().Resolver,
    fetch: async () => ({
      status: 200,
      headers: new Headers(),
      body: new Response(rss('Ok')).body,
    }),
    store: {
      get: async () => {
        throw Error('kvs down');
      },
      set: async () => {
        throw Error('kvs down');
      },
    },
    appContext: () => ({ environmentType: 'DEVELOPMENT' }),
  });
  const result = await handlers.feed({ payload: { url } });
  assert.equal(result.value.items[0].title, 'Ok');
});

test('a foreign or malformed cache entry is ignored', async () => {
  const h = harness();
  h.answers.push({ body: rss('First') });
  await h.load();
  for (const entry of h.entries.values()) entry.value.url = 'https://other.example.com/feed';
  h.answers.push({ body: rss('Fetched') });
  assert.equal((await h.load()).value.items[0].title, 'Fetched');
  // An entry of another shape (an earlier build's) is not a copy either.
  for (const entry of h.entries.values()) delete entry.value.copy.feed.items[0].categories;
  h.answers.push({ body: rss('Fetched') });
  assert.equal((await h.load()).value.items[0].title, 'Fetched');
});

// Regressions from the 2026-12-01 review (rss-feed-macro#s3cz).

test('a failed read is remembered for 5 minutes: views in between show its reason without fetching', async () => {
  for (const answer of [
    { status: 404, body: 'gone' },
    { body: `<html>${'x'.repeat(1_900_000)}</html>` },
    Error('ECONNRESET'),
  ]) {
    const h = harness();
    h.answers.push(answer);
    const first = await h.load();
    assert.equal(first.ok, false);
    const second = await h.load();
    assert.deepEqual(second, first);
    assert.equal(h.fetches.length, 1, 'the second view fetched nothing');
    assert.equal(stored(h)[0].copy, null);
    assert.ok([...h.entries.values()][0].seconds <= 300);
    age(h, 5 * 60 * 1000 + 1);
    h.answers.push({ body: rss('Back') });
    assert.equal((await h.load()).value.items[0].title, 'Back');
    assert.equal(h.fetches.length, 2);
  }
});

test('a stale copy with a failing feed is shown with the reason, and the feed asked again after 5 minutes', async () => {
  const h = harness();
  h.answers.push({ body: rss('First') });
  await h.load();
  age(h, 2 * 60 * 60 * 1000);
  h.answers.push({ status: 503 });
  for (let view = 0; view < 3; view++) {
    const result = await h.load();
    assert.equal(result.value.items[0].title, 'First');
    assert.equal(result.value.refreshFailed, 'The feed answered HTTP 503.');
  }
  assert.equal(h.fetches.length, 2);
  // The copy keeps its own 7 days, not 7 more from the failure.
  assert.ok(Math.abs([...h.entries.values()][0].seconds - (7 * 86400 - 2 * 3600)) < 5);
  age(h, 5 * 60 * 1000 + 1);
  h.answers.push({ body: rss('Second') });
  assert.equal((await h.load()).value.items[0].title, 'Second');
});

test('Retry-After on a 429 or 503 is honoured, at least 5 minutes and at most an hour', async () => {
  for (const [retryAfter, minutes] of [
    ['3600', 60],
    ['86400', 60],
    ['30', 5],
    [new Date(Date.now() + 20 * 60 * 1000).toUTCString(), 20],
    ['soon', 5],
  ]) {
    const h = harness();
    h.answers.push({ body: rss('First') });
    await h.load();
    age(h, 2 * 60 * 60 * 1000);
    h.answers.push({ status: 429, headers: { 'retry-after': retryAfter } });
    await h.load();
    const wait = stored(h)[0].failure.retryAt - Date.now();
    assert.ok(Math.abs(wait - minutes * 60 * 1000) < 2000, `${retryAfter}: ${wait}`);
    age(h, (minutes - 1) * 60 * 1000);
    assert.equal((await h.load()).value.refreshFailed, 'The feed answered HTTP 429.');
    assert.equal(h.fetches.length, 2, retryAfter);
  }
});

test('a copy over 7 days old is never shown', async () => {
  const h = harness();
  h.answers.push({ body: rss('First') });
  await h.load();
  age(h, 7 * 24 * 60 * 60 * 1000 + 1);
  h.answers.push({ status: 503 });
  assert.deepEqual(await h.load(), { ok: false, error: 'The feed answered HTTP 503.' });
});

test('a feed with long links and many categories is trimmed so all 50 items are cached', async () => {
  const h = harness();
  const long = 'é'.repeat(100);
  const items = Array.from(
    { length: 60 },
    (_, i) =>
      `<item><title>${long} ${i}</title><link>https://blog.example.com/${i}/${'a'.repeat(4000)}</link><author>${long}</author>${Array.from({ length: 10 }, (__, c) => `<category>${long}${c}</category>`).join('')}<description>${long.repeat(3)}</description></item>`,
  ).join('');
  h.answers.push({ body: `<rss><channel><title>Big</title>${items}</channel></rss>` });
  const first = await h.load();
  assert.equal(first.value.items.length, 50);
  const entry = stored(h)[0];
  assert.ok(Buffer.byteLength(JSON.stringify(entry)) <= 200_000);
  assert.equal(entry.copy.feed.items.length, 50);
  assert.match(entry.copy.feed.items[49].title, /^é+ 49$/);
  assert.equal((await h.load()).value.items.length, 50);
  assert.equal(h.fetches.length, 1, 'the second view used the cache');
});

test('the body is decoded as the feed declares: header charset, BOM or XML declaration', async () => {
  const latin1 = (xml) => Buffer.from(xml, 'latin1');
  const doc = (decl) =>
    `${decl}<rss><channel><title>Zürich été</title><item><title>Café</title></item></channel></rss>`;
  for (const [body, headers] of [
    [latin1(doc('')), { 'content-type': 'application/rss+xml; charset=ISO-8859-1' }],
    [latin1(doc('<?xml version="1.0" encoding="ISO-8859-1"?>')), { 'content-type': 'text/xml' }],
    [Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(doc(''), 'utf16le')]), {}],
    [Buffer.from(doc('<?xml version="1.0" encoding="UTF-8"?>'), 'utf8'), {}],
  ]) {
    const h = harness();
    h.answers.push({ body, headers });
    const result = await h.load();
    assert.equal(result.ok, true, JSON.stringify(headers));
    assert.deepEqual([result.value.title, result.value.items[0].title], ['Zürich été', 'Café']);
  }
});

test('a feed that never answers times out after 10 seconds, and the timeout is remembered', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = harness();
  h.answers.push({
    respond: (init) =>
      new Promise((_, reject) =>
        init.signal.addEventListener('abort', () => reject(Error('aborted'))),
      ),
  });
  const pending = h.load();
  await new Promise((r) => setImmediate(r));
  t.mock.timers.tick(10_000);
  assert.deepEqual(await pending, {
    ok: false,
    error: 'The feed took longer than 10 seconds to answer.',
  });
  assert.equal(stored(h)[0].failure.reason, 'The feed took longer than 10 seconds to answer.');
});

test("an unexpected failure shows the macro's own message, not a Confluence one", async () => {
  const h = harness();
  h.answers.push({ respond: () => undefined });
  assert.deepEqual(await h.load(), {
    ok: false,
    error: "The feed couldn't be loaded. Reload the page to try again.",
  });
});

test('a read that fails after another view saved a good copy keeps that copy', async () => {
  const h = harness();
  h.answers.push({ body: rss('Old') });
  await h.load();
  age(h, 2 * 60 * 60 * 1000);
  const late = deferred();
  h.answers.push({ respond: () => late.promise }, { body: rss('New') });
  const slow = h.load();
  await new Promise((r) => setImmediate(r));
  assert.equal((await h.load()).value.items[0].title, 'New');
  late.resolve({ status: 429, headers: new Headers({ 'retry-after': '3600' }), body: null });
  const result = await slow;
  assert.equal(result.value.items[0].title, 'New');
  assert.equal(result.value.refreshFailed, null);
  assert.equal(stored(h)[0].failure, null);
  assert.equal((await h.load()).value.items[0].title, 'New');
  assert.equal(h.fetches.length, 3);
});

test('trimming gives unused room to larger items and cuts excerpts before categories', async () => {
  const h = harness();
  const cats = Array.from(
    { length: 10 },
    (_, c) => `<category>${'c'.repeat(98)}${c}</category>`,
  ).join('');
  const big = (i) =>
    `<item><title>Big ${i}</title><link>https://blog.example.com/${i}/${'a'.repeat(3300)}</link>${cats}<description>${'😀'.repeat(150)}</description></item>`;
  const small = (i) => `<item><title>Small ${i}</title></item>`;
  const items = Array.from({ length: 50 }, (_, i) => (i < 42 ? big(i) : small(i))).join('');
  h.answers.push({ body: `<rss><channel><title>Mixed</title>${items}</channel></rss>` });
  await h.load();
  const entry = stored(h)[0];
  const size = Buffer.byteLength(JSON.stringify(entry));
  assert.ok(size <= 200_000 && size > 190_000, `${size}`);
  const first = entry.copy.feed.items[0];
  assert.equal(first.categories.length, 10);
  assert.ok(first.link);
  assert.ok(!/[\uD800-\uDBFF]$/.test(first.excerpt.replace(/…$/, '')));
});

const { deferred } = await import('./support/ui-render.mjs');
