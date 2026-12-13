// The real UI Kit resources (src/macro.tsx, src/settings.tsx) through the real @forge/react
// reconciler against a fake host bridge: every state each screen can show.
import './support/typescript-loader.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { deferred, mount, ok, refused, tick } from './support/ui-render.mjs';

const macro = (config) => ({
  locale: 'en_GB',
  timezone: 'UTC',
  extension: { type: 'macro', ...(config ? { config } : {}) },
});
const url = 'https://blog.example.com/feed';
const items = Array.from({ length: 8 }, (_, i) => ({
  title: `Post ${i + 1}`,
  link: i === 1 ? null : `https://blog.example.com/${i + 1}`,
  date: '2026-11-30T08:00:00.000Z',
  excerpt: `Excerpt ${i + 1}`,
  author: i === 0 ? 'Ana Ruiz' : null,
  categories: i % 2 ? ['Release'] : ['security', 'Cloud'],
}));
const feed = (over = {}) => ({
  title: 'Blog',
  link: 'https://blog.example.com/',
  items,
  fetchedAt: Date.now(),
  refreshFailed: null,
  ...over,
});
const links = (ui) => ui.all('Link').map((l) => [ui.textOf(l), l.props.href, l.props.openNewTab]);

test('without a URL the macro asks for one and fetches nothing', async () => {
  for (const config of [undefined, {}, { feedUrl: '  ' }]) {
    const ui = await mount('macro.tsx', {
      productContext: macro(config),
      answer: () => ok(feed()),
    });
    assert.match(ui.text(), /Edit the macro and enter a feed URL\./);
    assert.equal(ui.count('feed'), 0);
  }
});

test('the default list shows five items with links, dates and excerpts', async () => {
  const ui = await mount('macro.tsx', {
    productContext: macro({ feedUrl: ` ${url} ` }),
    answer: () => ok(feed()),
  });
  assert.deepEqual(ui.invokes, [{ name: 'feed', payload: { url } }]);
  assert.equal(ui.all('Heading').map((h) => ui.textOf(h))[0], 'Blog');
  assert.deepEqual(links(ui), [
    ['Blog', 'https://blog.example.com/', true],
    ['Post 1', 'https://blog.example.com/1', true],
    ['Post 3', 'https://blog.example.com/3', true],
    ['Post 4', 'https://blog.example.com/4', true],
    ['Post 5', 'https://blog.example.com/5', true],
  ]);
  assert.match(ui.text(), /Post 2/);
  assert.doesNotMatch(ui.text(), /Post 6/);
  assert.match(ui.text(), /30 Nov 2026/);
  assert.match(ui.text(), /Excerpt 1/);
  assert.doesNotMatch(ui.text(), /Ana Ruiz/);
});

test('the options choose the count, hide excerpts and the compact layout', async () => {
  const ui = await mount('macro.tsx', {
    productContext: macro({
      feedUrl: url,
      count: ' 7 ',
      excerpts: 'hide',
      layout: 'compact',
    }),
    answer: () => ok(feed()),
  });
  assert.match(ui.text(), /Post 7/);
  assert.doesNotMatch(ui.text(), /Post 8|Excerpt/);
  assert.equal(ui.all('Inline').length, 7);
  for (const [count, last] of [
    ['0', 5],
    ['x', 5],
    ['2.5', 5],
    ['-3', 5],
    ['', 5],
    ['1', 1],
    ['50', 8],
    ['900', 8],
  ]) {
    const other = await mount('macro.tsx', {
      productContext: macro({ feedUrl: url, count }),
      answer: () => ok(feed()),
    });
    assert.match(other.text(), new RegExp(`Post ${last}`), count);
    assert.doesNotMatch(other.text(), new RegExp(`Post ${last + 1}`), count);
  }
});

test('more than 50 items asked for shows 50', async () => {
  const many = Array.from({ length: 50 }, (_, i) => ({ ...items[0], title: `Item ${i + 1}` }));
  const ui = await mount('macro.tsx', {
    productContext: macro({ feedUrl: url, count: '80', excerpts: 'hide' }),
    answer: () => ok(feed({ items: many })),
  });
  assert.equal(ui.all('Link').length, 51);
});

test('dates can be relative or hidden, and authors shown', async () => {
  const recent = items.map((item, i) => ({
    ...item,
    date: new Date(Date.now() - (i ? 3 * 86400_000 : 3 * 3600_000)).toISOString(),
  }));
  const ui = await mount('macro.tsx', {
    productContext: macro({ feedUrl: url, dates: 'relative', authors: 'show', count: '2' }),
    answer: () => ok(feed({ items: recent })),
  });
  assert.match(ui.text(), /3 hours ago · by Ana Ruiz/);
  assert.match(ui.text(), /3 days ago/);
  const hidden = await mount('macro.tsx', {
    productContext: macro({ feedUrl: url, dates: 'hide', authors: 'show' }),
    answer: () => ok(feed()),
  });
  assert.doesNotMatch(hidden.text(), /2026/);
  assert.match(hidden.text(), /by Ana Ruiz/);
});

test('a category filter keeps matching items, ignoring case; no match says so', async () => {
  const ui = await mount('macro.tsx', {
    productContext: macro({ feedUrl: url, categories: ' SECURITY ,, nope ', count: '2' }),
    answer: () => ok(feed()),
  });
  assert.deepEqual(
    links(ui).map((l) => l[0]),
    ['Blog', 'Post 1', 'Post 3'],
  );
  const none = await mount('macro.tsx', {
    productContext: macro({ feedUrl: url, categories: 'Gardening, Cooking' }),
    answer: () => ok(feed()),
  });
  assert.match(none.text(), /No recent items in Gardening, Cooking\./);
});

test('the feed title can be hidden, and is plain text when the feed names no site', async () => {
  const hidden = await mount('macro.tsx', {
    productContext: macro({ feedUrl: url, feedTitle: 'hide' }),
    answer: () => ok(feed()),
  });
  assert.equal(hidden.all('Heading').length, 0);
  const plain = await mount('macro.tsx', {
    productContext: macro({ feedUrl: url }),
    answer: () => ok(feed({ link: null })),
  });
  assert.equal(plain.textOf(plain.all('Heading')[0]), 'Blog');
  assert.equal(plain.all('Link', plain.all('Heading')[0]).length, 0);
});

test('loading, an empty feed and a stale copy each say so', async () => {
  const answer = deferred();
  const ui = await mount('macro.tsx', {
    productContext: macro({ feedUrl: url }),
    answer: () => answer.promise,
  });
  assert.equal(ui.spinner(), 'Loading feed');
  answer.resolve(ok(feed({ items: [] })));
  await tick();
  assert.match(ui.text(), /This feed has no items\./);

  const stale = await mount('macro.tsx', {
    productContext: macro({ feedUrl: url }),
    answer: () =>
      ok(
        feed({
          fetchedAt: Date.now() - 3 * 60 * 60 * 1000,
          refreshFailed: 'The feed answered HTTP 503.',
        }),
      ),
  });
  assert.deepEqual(stale.messages(), [
    {
      appearance: 'warning',
      title: null,
      text: "Couldn't refresh; showing items from 3 hours ago. The feed answered HTTP 503.",
    },
  ]);
  assert.match(stale.text(), /Post 1/);
});

test("a refusal shows the resolver's message; anything else a fixed one", async () => {
  const refusal = await mount('macro.tsx', {
    productContext: macro({ feedUrl: url }),
    answer: () =>
      refused(
        'Ask a Confluence administrator to approve blog.example.com under Confluence administration → Apps → RSS Feed Macro.',
      ),
  });
  assert.deepEqual(
    refusal.messages().map((m) => m.text),
    [
      'Ask a Confluence administrator to approve blog.example.com under Confluence administration → Apps → RSS Feed Macro.',
    ],
  );
  for (const answer of [
    () => {
      throw Error('socket hang up');
    },
    () => ok(feed({ items: [{ ...items[0], title: 'bad', link: 'javascript:alert(1)' }] })),
    () => ok(feed({ link: 'javascript:alert(1)' })),
    () => ok(feed({ items: [{ ...items[0], categories: 'Release' }] })),
    () => ok(feed({ items: [{ ...items[0], author: 'x'.repeat(101) }] })),
  ]) {
    const failure = await mount('macro.tsx', { productContext: macro({ feedUrl: url }), answer });
    assert.match(failure.text(), /The feed couldn't be loaded\. Reload the page to try again\./);
    assert.doesNotMatch(failure.text(), /socket|javascript/);
  }
});

const groupKeys = ['feeds', ...Array.from({ length: 9 }, (_, i) => `feeds-${i + 2}`)];
const set = (key, domains) => ({
  key,
  description: 'Feed domains the RSS Feed macro may read',
  configured: domains.map((domain) => ({ domain, type: ['FETCH_BACKEND_SIDE'] })),
});
/**
 * A host whose egress groups change with set and deleteDomain, as Forge's do. `set` replaces
 * only the groups it names; `pageSize` answers get in pages of that many groups.
 */
function egressHost(
  initial,
  { failSet = false, failGet = false, pageSize = 0, set: setMode, remove: removeMode } = {},
) {
  // `initial` is a list (all in `feeds`) or { key: [domains] }.
  const groups = new Map(Object.entries(Array.isArray(initial) ? { feeds: initial } : initial));
  const results = () => [
    { key: 'unrelated', configured: [{ domain: 'other.example.com', type: ['IMAGES'] }] },
    ...[...groups].map(([key, domains]) => ({
      key,
      description: 'x',
      configured: domains.map((domain) => ({ domain, type: ['FETCH_BACKEND_SIDE'] })),
    })),
  ];
  const host = (cmd, data) => {
    if (cmd === '__permission__egressGet') {
      if (failGet) throw Error('bridge');
      const all = results();
      if (!pageSize) return { results: all };
      const from = Number(data.nextPageToken ?? 0);
      const to = from + pageSize;
      return {
        results: all.slice(from, to),
        ...(to < all.length ? { lastEvaluatedKey: String(to) } : {}),
      };
    }
    if (cmd === '__permission__egressSet') {
      if (failSet) throw Error('declined');
      // `noop` resolves without saving; `lost` saves, then the answer is lost.
      if (setMode === 'noop') return { results: results() };
      for (const e of data.egresses)
        groups.set(
          e.key,
          e.configured.map((c) => c.domain),
        );
      if (setMode === 'lost') throw Error('connection reset');
      if (setMode instanceof Promise) return setMode.then(() => ({ results: results() }));
      return { results: results() };
    }
    if (cmd === '__permission__egressDeleteDomain') {
      groups.set(
        data.key,
        (groups.get(data.key) ?? []).filter((d) => d !== data.domain),
      );
      if (removeMode === 'lost') throw Error('connection reset');
    }
    return undefined;
  };
  host.groups = groups;
  return host;
}
const calls = (ui, cmd) => ui.hostCalls.filter((c) => c.cmd === cmd).map((c) => c.data);
const rowText = (ui) => ui.all('Row').map((r) => ui.textOf(r.children[0]));

test('the settings page lists approved feed domains from every group and page, or says none are', async () => {
  const empty = await mount('settings.tsx', { host: egressHost([]) });
  const { header, description } = empty.all('EmptyState')[0].props;
  assert.equal(header, 'No domains approved yet');
  assert.match(description, /^Macros can't show any feed until one is\./);
  assert.match(empty.text(), /0 of 100 used/);
  assert.deepEqual(calls(empty, '__permission__egressGet'), [{ keys: groupKeys }]);
  const some = await mount('settings.tsx', {
    host: egressHost(
      { feeds: ['b.example.com', 'example.org'], 'feeds-3': ['a.example.com', 'www.example.org'] },
      { pageSize: 1 },
    ),
  });
  assert.deepEqual(rowText(some), [
    'a.example.com',
    'b.example.com',
    'example.org',
    'www.example.org',
  ]);
  assert.deepEqual(some.labels(), [
    'Approve domain',
    'Remove a.example.com',
    'Remove b.example.com',
    'Remove example.org',
    'Remove www.example.org',
  ]);
  assert.match(some.text(), /4 of 100 used/);
  assert.equal(calls(some, '__permission__egressGet').length, 3);
});

test('a pasted feed address previews and approves its exact host, naming the other www spelling', async () => {
  const ui = await mount('settings.tsx', { host: egressHost(['a.example.com', 'example.org']) });
  assert.match(ui.text(), /Paste the feed address, or type its domain/);
  assert.match(ui.text(), /www\.example\.com and example\.com are different domains/);
  await ui.type('domain', 'https://www.Confluent.io/rss.xml');
  assert.match(
    ui.text(),
    /Will approve www\.confluent\.io only\. confluent\.io is a different domain: approve it too if feeds use it\./,
  );
  await ui.type('domain', 'www.example.org');
  assert.match(ui.text(), /Will approve www\.example\.org only\.www\.example\.com and/);
  assert.doesNotMatch(ui.text(), /example\.org is a different domain/);
  await ui.type('domain', 'https://blog.example.com/feed');
  assert.match(ui.text(), /Will approve blog\.example\.com only\./);
  assert.doesNotMatch(ui.text(), /is a different domain/);
  await ui.type('domain', 'https://');
  assert.match(ui.text(), /Enter a domain such as example\.com/);
  await ui.type('domain', 'a.example.com');
  assert.match(ui.text(), /a\.example\.com is already approved\./);
  await ui.type('domain', ' https://www.Confluent.io/rss.xml ');
  await ui.press('Approve domain');
  assert.deepEqual(calls(ui, '__permission__egressSet'), [
    { egresses: [set('feeds', ['a.example.com', 'example.org', 'www.confluent.io'])] },
  ]);
  assert.match(ui.text(), /Approved www\.confluent\.io\./);
  assert.deepEqual(rowText(ui), ['a.example.com', 'example.org', 'www.confluent.io']);
});

test('approving fills the first group with room and saves every group, once; removing takes only that domain, once', async () => {
  const ten = (p) => Array.from({ length: 10 }, (_, i) => `${p}${i}.example.com`);
  const ui = await mount('settings.tsx', {
    host: egressHost({
      feeds: ten('a'),
      'feeds-2': ['example.net'],
      'feeds-3': ['www.example.net'],
    }),
  });
  await ui.type('domain', 'blog.example.com');
  const { node } = ui.button('Approve domain');
  node.props.onClick();
  node.props.onClick();
  await tick();
  assert.deepEqual(calls(ui, '__permission__egressSet'), [
    {
      egresses: [
        set('feeds', ten('a')),
        set('feeds-2', ['blog.example.com', 'example.net']),
        set('feeds-3', ['www.example.net']),
      ],
    },
  ]);
  assert.match(ui.text(), /13 of 100 used/);
  await ui.pressTwice('Remove example.net');
  assert.deepEqual(calls(ui, '__permission__egressDeleteDomain'), [
    { key: 'feeds-2', domain: 'example.net', type: 'FETCH_BACKEND_SIDE' },
  ]);
  assert.match(
    ui.text(),
    /Removed example\.net\. Macros stop reading it now; pages can show items already read from it for up to an hour\./,
  );
  assert.match(ui.text(), /12 of 100 used/);
  assert.ok(rowText(ui).some((text) => text === 'www.example.net'));
});

test('with all 100 used, approving is off and the reason is given', async () => {
  const full = Object.fromEntries(
    groupKeys.map((key) => [key, Array.from({ length: 10 }, (_, i) => `${i}.${key}.example.com`)]),
  );
  const ui = await mount('settings.tsx', { host: egressHost(full) });
  assert.match(ui.text(), /100 of 100 used/);
  assert.equal(ui.button('Approve domain').disabled, true);
  await ui.type('domain', 'new.example.com');
  assert.match(ui.text(), /You can approve up to 100 domains\. Remove one first\./);
  await ui.press('Approve domain');
  assert.deepEqual(calls(ui, '__permission__egressSet'), []);
});

test('invalid, declined and unreadable states say so', async () => {
  const ui = await mount('settings.tsx', { host: egressHost(['a.example.com']) });
  await ui.type('domain', '*.example.com');
  await ui.press('Approve domain');
  assert.deepEqual(ui.messages()[0], {
    appearance: 'error',
    title: null,
    text: 'Enter a domain such as example.com, or paste an address on it.',
  });
  assert.deepEqual(calls(ui, '__permission__egressSet'), []);

  const declined = await mount('settings.tsx', { host: egressHost([], { failSet: true }) });
  await declined.type('domain', 'example.com');
  await declined.press('Approve domain');
  assert.match(declined.text(), /example\.com wasn't approved\. Try again\./);

  const unreadable = await mount('settings.tsx', { host: egressHost([], { failGet: true }) });
  assert.deepEqual(unreadable.messages(), [
    {
      appearance: 'error',
      title: "Couldn't read the approved domains",
      text: 'Reload the page to try again.',
    },
  ]);
  assert.equal(unreadable.spinner(), null);
});

// Regressions from the 2026-12-01 review (rss-feed-macro#s3cz).

test('approving from a stale page keeps what other administrators changed since it loaded', async () => {
  const host = egressHost(['a.example.com', 'removed.example.com']);
  const ui = await mount('settings.tsx', { host });
  // Behind the page's back: one domain removed, another approved.
  host.groups.set('feeds', ['a.example.com', 'b.example.com']);
  await ui.type('domain', 'c.example.com');
  await ui.press('Approve domain');
  assert.deepEqual(calls(ui, '__permission__egressSet'), [
    { egresses: [set('feeds', ['a.example.com', 'b.example.com', 'c.example.com'])] },
  ]);
  assert.deepEqual(rowText(ui), ['a.example.com', 'b.example.com', 'c.example.com']);
  assert.match(ui.text(), /Approved c\.example\.com\./);
});

test('notices follow what a read after the change shows, not whether the call resolved', async () => {
  const lost = await mount('settings.tsx', { host: egressHost([], { set: 'lost' }) });
  await lost.type('domain', 'new.example.com');
  await lost.press('Approve domain');
  assert.deepEqual(lost.messages()[0], {
    appearance: 'success',
    title: null,
    text: 'Approved new.example.com.',
  });
  assert.deepEqual(rowText(lost), ['new.example.com']);

  const noop = await mount('settings.tsx', { host: egressHost([], { set: 'noop' }) });
  await noop.type('domain', 'new.example.com');
  await noop.press('Approve domain');
  assert.equal(noop.messages()[0].text, "new.example.com wasn't approved. Try again.");
  assert.equal(noop.all('EmptyState').length, 1);

  const removed = await mount('settings.tsx', {
    host: egressHost(['a.example.com'], { remove: 'lost' }),
  });
  await removed.press('Remove a.example.com');
  assert.match(removed.messages()[0].text, /^Removed a\.example\.com\./);
  assert.equal(removed.all('EmptyState').length, 1);
});

test('the pressed button shows as loading and the others as disabled; focus moves to the field after a removal', async () => {
  const gate = deferred();
  const ui = await mount('settings.tsx', {
    host: egressHost(['a.example.com'], { set: gate.promise }),
  });
  assert.equal(ui.all('Textfield')[0].props.autoFocus, false);
  await ui.type('domain', 'b.example.com');
  ui.button('Approve domain').node.props.onClick();
  await tick();
  assert.deepEqual(
    ui.buttons().map(({ label, loading, disabled }) => [label, loading, disabled]),
    [
      ['Approve domain', true, false],
      ['Remove a.example.com', false, true],
    ],
  );
  gate.resolve();
  await tick();
  assert.deepEqual(
    ui.buttons().map(({ loading, disabled }) => [loading, disabled]),
    [
      [false, false],
      [false, false],
      [false, false],
    ],
  );
  await ui.press('Remove a.example.com');
  assert.equal(ui.all('Textfield')[0].props.autoFocus, true);
});

test('a fixed input clears the error, and a full page says why before anything is typed', async () => {
  const ui = await mount('settings.tsx', { host: egressHost(['a.example.com']) });
  await ui.type('domain', '*.example.com');
  await ui.press('Approve domain');
  const errors = () => ui.messages().filter((m) => m.appearance === 'error');
  assert.equal(errors().length, 1);
  await ui.type('domain', 'good.example.com');
  assert.deepEqual(errors(), []);
  const full = Object.fromEntries(
    groupKeys.map((key) => [key, Array.from({ length: 10 }, (_, i) => `${i}.${key}.example.com`)]),
  );
  const at100 = await mount('settings.tsx', { host: egressHost(full) });
  assert.match(at100.text(), /You can approve up to 100 domains\. Remove one first\./);
});

test('the settings page names every column and says removal takes up to an hour to show', async () => {
  const ui = await mount('settings.tsx', { host: egressHost(['a.example.com']) });
  const head = ui.all('ContentWrapper').find((w) => w.props.name === 'head');
  assert.deepEqual(
    ui.all('Cell', head).map((c) => ui.textOf(c)),
    ['Domain', 'Action'],
  );
  assert.match(ui.text(), /pages can show items already read from it for up to an hour/);
  assert.doesNotMatch(ui.text(), /at once/);
});

test('items are a list, and relative dates round to the next unit', async () => {
  const ago = (ms) => new Date(Date.now() - ms).toISOString();
  const day = 86400_000;
  const dated = [
    ago(-30_000),
    ago(59.6 * 60_000),
    ago(29 * day),
    ago(350 * day),
    ago(360 * day),
  ].map((date, i) => ({ ...items[0], title: `D${i}`, date }));
  const ui = await mount('macro.tsx', {
    productContext: macro({ feedUrl: url, dates: 'relative', excerpts: 'hide', count: '9' }),
    answer: () => ok(feed({ items: dated })),
  });
  assert.equal(ui.all('List').length, 1);
  assert.equal(ui.all('ListItem').length, 5);
  assert.deepEqual(
    ui.all('ListItem').map((li) => ui.textOf(li).replace(/^D\d/, '')),
    ['now', '1 hour ago', '4 weeks ago', '11 months ago', 'last year'],
  );
});

test('when the read before a change fails, nothing is sent and the page says so', async () => {
  const base = egressHost(['a.example.com']);
  let fail = false;
  const host = (cmd, data, n) => {
    if (fail && cmd === '__permission__egressGet') throw Error('bridge');
    return base(cmd, data, n);
  };
  const ui = await mount('settings.tsx', { host });
  fail = true;
  await ui.type('domain', 'b.example.com');
  await ui.press('Approve domain');
  await ui.press('Remove a.example.com');
  assert.deepEqual(calls(ui, '__permission__egressSet'), []);
  assert.deepEqual(calls(ui, '__permission__egressDeleteDomain'), []);
  assert.equal(
    ui.messages()[0].text,
    "Couldn't read the approved domains, so nothing changed. Try again.",
  );
  assert.deepEqual(rowText(ui), ['a.example.com']);
});
