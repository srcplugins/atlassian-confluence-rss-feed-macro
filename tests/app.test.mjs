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
  assert.match(
    ui.text(),
    /You can approve up to 100 domains\. Remove one first, or reload the page if another administrator removed one\./,
  );
  await ui.press('Approve domain');
  assert.equal(
    ui.messages()[0].text,
    'You can approve up to 100 domains. Remove one first, or reload the page if another administrator removed one.',
  );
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

// Regressions from the 2026-12-01 review.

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
  assert.match(
    at100.text(),
    /You can approve up to 100 domains\. Remove one first, or reload the page if another administrator removed one\./,
  );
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

// Regressions from the 2026-12-13 reviews.

const settings = (host) => mount('settings.tsx', { host });
const domainField = (ui) => ui.all('Textfield')[0] ?? assert.fail('no domain field');
const errorText = (ui) => ui.all('ErrorMessage').map((m) => ui.textOf(m));
const notices = (ui) => ui.messages().filter((m) => m.appearance !== 'information');
/** The domains each `set` asked Atlassian to approve, in every group, in order. */
const sent = (ui) =>
  calls(ui, '__permission__egressSet').map((c) =>
    c.egresses.flatMap((e) => e.configured.map((d) => d.domain)),
  );

/**
 * The domain field as Confluence's page shows it, as measured there: a field given a `value` is put
 * back to the last one the page received after each key, until the render that key caused arrives.
 * Here that render always arrives one key late, as on a slow machine. A field without a `value`
 * keeps what was typed, unless the app replaces it with a new field (another key), which starts
 * with its `defaultValue` and has the focus only with `autoFocus`. A real browser proves the same
 * in RSS-04.
 */
function hostDomain(ui) {
  const bridge = ui.bridge;
  const rendered = () => {
    const { key, props } = domainField(ui);
    return { key, props: { ...props } };
  };
  const initial = ({ props }) => props.value ?? props.defaultValue ?? '';
  const onItsWay = [];
  let received = rendered();
  let shown = initial(received);
  let focused = false;
  ui.bridge = (cmd, data) => {
    const answered = bridge(cmd, data);
    if (cmd === 'reconcile') onItsWay.push(rendered());
    return answered;
  };
  const show = () => {
    if ('value' in received.props) shown = received.props.value;
  };
  const arrive = (count) => {
    for (const next of onItsWay.splice(0, count)) {
      const replaced = next.key !== received.key;
      received = next;
      if (replaced) {
        shown = initial(next);
        focused = Boolean(next.props.autoFocus);
        if (focused) next.props.onFocus?.();
      }
      show();
    }
  };
  const settle = () => arrive(onItsWay.length);
  return {
    /** What the page shows once every render has arrived. */
    shown() {
      settle();
      return shown;
    },
    focused() {
      settle();
      return focused;
    },
    focus() {
      settle();
      focused = true;
      received.props.onFocus?.();
    },
    blur() {
      settle();
      focused = false;
      received.props.onBlur?.();
    },
    /** Types each character at the end of what the page shows, faster than it renders. */
    async type(keys) {
      for (const key of keys) {
        const before = onItsWay.length;
        shown += key;
        received.props.onChange({ target: { value: shown } });
        show();
        await new Promise((r) => setImmediate(r));
        arrive(before);
      }
      await tick();
    },
  };
}
/** `base`, with every egress read from the n-th on failing (1: the page's own read). */
const readsFailFrom = (base, n) => {
  let reads = 0;
  return (cmd, data, call) => {
    if (cmd === '__permission__egressGet' && ++reads >= n) throw Error('bridge');
    return base(cmd, data, call);
  };
};
const fullGroups = (missing = 0) =>
  Object.fromEntries(
    groupKeys.map((key, k) => [
      key,
      Array.from(
        { length: k === groupKeys.length - 1 ? 10 - missing : 10 },
        (_, i) => `${i}.${key}.example.com`,
      ),
    ]),
  );

test('typing dismisses only a refusal of the typed value, never the outcome of a change', async () => {
  // Reads 1 (page) and 2 (before the change) succeed; the read after it fails.
  const approval = await settings(readsFailFrom(egressHost(['a.example.com']), 3));
  await approval.type('domain', 'b.example.com');
  await approval.press('Approve domain');
  await approval.type('domain', 'c.example.com');
  assert.deepEqual(notices(approval), [
    {
      appearance: 'error',
      title: null,
      text: "Couldn't check whether b.example.com changed. Reload the page to see the approved domains.",
    },
  ]);
  const removal = await settings(readsFailFrom(egressHost(['a.example.com']), 3));
  await removal.press('Remove a.example.com');
  await removal.type('domain', 'c.example.com');
  assert.match(notices(removal)[0]?.text ?? '', /^Couldn't check whether a\.example\.com changed/);
  const declined = await settings(egressHost([], { failSet: true }));
  await declined.type('domain', 'b.example.com');
  await declined.press('Approve domain');
  await declined.type('domain', 'c.example.com');
  assert.deepEqual(notices(declined), [
    { appearance: 'error', title: null, text: "b.example.com wasn't approved. Try again." },
  ]);
  const unread = await settings(readsFailFrom(egressHost(['a.example.com']), 2));
  await unread.type('domain', 'b.example.com');
  await unread.press('Approve domain');
  await unread.type('domain', 'c.example.com');
  assert.match(notices(unread)[0]?.text ?? '', /^Couldn't read the approved domains, so nothing/);
});

test('an approval or removal the page could not check says so, and keeps the list and the entry', async () => {
  const approval = await settings(readsFailFrom(egressHost(['a.example.com']), 3));
  const entry = hostDomain(approval);
  await entry.type('b.example.com');
  await approval.press('Approve domain');
  assert.deepEqual(
    notices(approval).map((m) => m.appearance),
    ['error'],
  );
  assert.deepEqual(rowText(approval), ['a.example.com']);
  assert.equal(entry.shown(), 'b.example.com');
  const removal = await settings(readsFailFrom(egressHost(['a.example.com', 'b.example.com']), 3));
  await removal.press('Remove a.example.com');
  assert.deepEqual(notices(removal), [
    {
      appearance: 'error',
      title: null,
      text: "Couldn't check whether a.example.com changed. Reload the page to see the approved domains.",
    },
  ]);
  assert.deepEqual(rowText(removal), ['a.example.com', 'b.example.com']);
  assert.notEqual(domainField(removal).props.autoFocus, true);
});

test('a refused value marks the field invalid, and an empty field is refused under it', async () => {
  const ui = await settings(egressHost(['a.example.com']));
  assert.equal(domainField(ui).props.isInvalid, false);
  await ui.press('Approve domain');
  assert.deepEqual(errorText(ui), [
    'Enter a domain such as example.com, or paste an address on it.',
  ]);
  assert.equal(domainField(ui).props.isInvalid, true);
  await ui.type('domain', 'b.example.com');
  assert.deepEqual(errorText(ui), []);
  assert.deepEqual(notices(ui), []);
  assert.equal(domainField(ui).props.isInvalid, false);
  await ui.type('domain', 'a.example.com');
  assert.deepEqual(errorText(ui), ['a.example.com is already approved.']);
  assert.equal(domainField(ui).props.isInvalid, true);
  assert.deepEqual(calls(ui, '__permission__egressSet'), []);
});

test('the settings page shows a spinner, and no field, until the list is read', async () => {
  const first = deferred();
  const base = egressHost(['a.example.com']);
  let reads = 0;
  const ui = await settings((cmd, data, n) =>
    cmd === '__permission__egressGet' && ++reads === 1
      ? first.promise.then(() => base(cmd, data, n))
      : base(cmd, data, n),
  );
  assert.equal(ui.spinner(), 'Loading approved domains');
  assert.equal(ui.all('Textfield').length, 0);
  assert.deepEqual(ui.labels(), []);
  first.resolve();
  await tick();
  assert.equal(ui.spinner(), null);
  assert.deepEqual(ui.labels(), ['Approve domain', 'Remove a.example.com']);
});

test('the domain field takes focus only when the pressed button goes', async () => {
  // The first group full, the list not: Approve domain stays enabled and keeps focus.
  const net = Array.from({ length: 10 }, (_, i) => `${i}.example.net`);
  const ui = await settings(
    egressHost({ feeds: net, 'feeds-2': ['a.example.com', 'c.example.com'] }),
  );
  const entry = hostDomain(ui);
  await entry.type('b.example.com');
  await ui.press('Approve domain');
  assert.match(ui.text(), /Approved b\.example\.com\./);
  assert.equal(entry.shown(), '');
  assert.equal(entry.focused(), false);
  await ui.press('Remove a.example.com');
  assert.equal(entry.focused(), true);
  // Also after the field was emptied once more, and with an entry not approved yet, which stays.
  entry.blur();
  await entry.type('d.example.com');
  await ui.press('Remove c.example.com');
  assert.equal(entry.focused(), true);
  assert.equal(entry.shown(), 'd.example.com');
  await ui.press('Approve domain');
  assert.deepEqual(sent(ui).at(-1), [...net, 'b.example.com', 'd.example.com']);
});

// The domain field on a slow page.

test('a feed address typed faster than the page renders is shown, previewed and approved whole', async () => {
  const ui = await settings(egressHost([]));
  const entry = hostDomain(ui);
  await entry.type('https://blog.example.com/feed');
  assert.equal(entry.shown(), 'https://blog.example.com/feed');
  assert.match(ui.text(), /Will approve blog\.example\.com only\./);
  await ui.press('Approve domain');
  assert.deepEqual(sent(ui), [['blog.example.com']]);
  assert.match(ui.text(), /Approved blog\.example\.com\./);
  assert.equal(entry.shown(), '');
  // The emptied field takes the next domain the same way.
  await entry.type('news.example.com');
  assert.equal(entry.shown(), 'news.example.com');
  await ui.press('Approve domain');
  assert.deepEqual(sent(ui).at(-1), ['blog.example.com', 'news.example.com']);
  assert.equal(entry.shown(), '');
});

test('Approve pressed before the last keys are rendered approves the domain the field shows', async () => {
  const ui = await settings(egressHost([]));
  const entry = hostDomain(ui);
  await entry.type('blog.example.co');
  // The button the page still holds: the one rendered before the last key.
  const early = ui.button('Approve domain').node.props.onClick;
  await entry.type('m');
  early();
  await tick();
  assert.deepEqual(sent(ui), [['blog.example.com']]);
  assert.deepEqual(
    notices(ui).map((m) => m.text),
    ['Approved blog.example.com.'],
  );
  assert.equal(entry.shown(), '');
});

test('a declined approval keeps the domain, and Approve sends it again', async () => {
  const ui = await settings(egressHost([], { failSet: true }));
  const entry = hostDomain(ui);
  await entry.type('blog.example.com');
  await ui.press('Approve domain');
  assert.equal(entry.shown(), 'blog.example.com');
  await ui.press('Approve domain');
  assert.deepEqual(sent(ui), [['blog.example.com'], ['blog.example.com']]);
});

test('a domain typed while an approval runs is kept, and is the one approved next', async () => {
  const answer = deferred();
  const ui = await settings(egressHost([], { set: answer.promise }));
  const entry = hostDomain(ui);
  await entry.type('example.co');
  await ui.press('Approve domain');
  await entry.type('m');
  answer.resolve();
  await tick();
  assert.match(ui.text(), /Approved example\.co\./);
  assert.equal(entry.shown(), 'example.com');
  assert.match(ui.text(), /Will approve example\.com only\./);
  await ui.press('Approve domain');
  assert.deepEqual(sent(ui).at(-1), ['example.co', 'example.com']);
});

test('focus back in the field during an approval stays there when it empties', async () => {
  const answer = deferred();
  const ui = await settings(egressHost([], { set: answer.promise }));
  const entry = hostDomain(ui);
  await entry.type('blog.example.com');
  await ui.press('Approve domain');
  entry.focus();
  answer.resolve();
  await tick();
  assert.equal(entry.shown(), '');
  assert.equal(entry.focused(), true);
});

test('a removal answered while the administrator types in the field leaves the field alone', async () => {
  const answer = deferred();
  const base = egressHost(['a.example.com']);
  const ui = await settings((cmd, data) =>
    cmd === '__permission__egressDeleteDomain'
      ? answer.promise.then(() => base(cmd, data))
      : base(cmd, data),
  );
  const entry = hostDomain(ui);
  const before = domainField(ui).key;
  await ui.press('Remove a.example.com');
  entry.focus();
  await entry.type('blog.example');
  answer.resolve();
  await tick();
  assert.match(ui.text(), /Removed a\.example\.com\./);
  assert.equal(domainField(ui).key, before);
  await entry.type('.com');
  assert.equal(entry.shown(), 'blog.example.com');
});

test('a key pressed as the app replaces the field counts only for the field it was pressed in', async () => {
  const ui = await settings(egressHost(['a.example.com']));
  const entry = hostDomain(ui);
  await entry.type('example.co');
  // The field and the button the page still holds once the removal has put a new field there.
  const replaced = domainField(ui).props;
  const early = ui.button('Approve domain').node.props.onClick;
  await ui.press('Remove a.example.com');
  replaced.onChange({ target: { value: 'example.com' } });
  replaced.onBlur?.();
  await tick();
  assert.equal(entry.shown(), 'example.co');
  assert.match(ui.text(), /Will approve example\.co only\./);
  // Pressed beside the replaced field, Approve means its text, which the page no longer shows.
  early();
  await tick();
  assert.deepEqual(sent(ui), []);
  assert.match(ui.text(), /example\.com wasn't approved\. Try again\./);
  assert.equal(entry.shown(), 'example.co');
});

test('a domain edited after Approve is pressed, before Atlassian asks, is not sent as it was', async () => {
  const read = deferred();
  const base = egressHost([]);
  let reads = 0;
  // Read 1 is the page's own, 2 the one before the change.
  const ui = await settings((cmd, data, call) =>
    cmd === '__permission__egressGet' && ++reads === 2
      ? read.promise.then(() => base(cmd, data, call))
      : base(cmd, data, call),
  );
  const entry = hostDomain(ui);
  await entry.type('example.co');
  await ui.press('Approve domain');
  await entry.type('m');
  read.resolve();
  await tick();
  assert.deepEqual(sent(ui), []);
  assert.match(ui.text(), /example\.co wasn't approved\. Try again\./);
  assert.equal(entry.shown(), 'example.com');
  await ui.press('Approve domain');
  assert.deepEqual(sent(ui), [['example.com']]);
  assert.match(ui.text(), /Approved example\.com\./);
});

test('the emptied field shows no error, and a late focus of the one it replaced counts for nothing', async () => {
  const ui = await settings(egressHost(['a.example.com']));
  const entry = hostDomain(ui);
  await entry.type('b.example.com');
  const replaced = domainField(ui).props;
  await ui.press('Approve domain');
  assert.equal(entry.shown(), '');
  assert.equal(domainField(ui).props.isInvalid, false);
  assert.deepEqual(errorText(ui), []);
  replaced.onFocus?.();
  await ui.press('Remove a.example.com');
  assert.equal(entry.focused(), true);
});

test('the approval that fills the list moves focus to the field, and the hint says how to approve more', async () => {
  const ui = await settings(egressHost(fullGroups(1)));
  const before = domainField(ui).key;
  await ui.type('domain', 'z.example.com');
  await ui.press('Approve domain');
  assert.match(ui.text(), /Approved z\.example\.com\./);
  assert.match(ui.text(), /100 of 100 used/);
  assert.equal(ui.button('Approve domain').disabled, true);
  assert.notEqual(domainField(ui).key, before);
  assert.equal(domainField(ui).props.autoFocus, true);
  assert.deepEqual(errorText(ui), [
    'You can approve up to 100 domains. Remove one first, or reload the page if another administrator removed one.',
  ]);
});

test('a refusal applies to the value pressed, not one typed while the page checked it', async () => {
  const held = deferred();
  const base = egressHost(['a.example.com']);
  let reads = 0;
  const ui = await settings((cmd, data, n) =>
    cmd === '__permission__egressGet' && ++reads === 2
      ? held.promise.then(() => base(cmd, data, n))
      : base(cmd, data, n),
  );
  ui.button('Approve domain').node.props.onClick();
  await tick();
  await ui.type('domain', 'b.example.com');
  held.resolve();
  await tick();
  assert.equal(domainField(ui).props.isInvalid, false);
  assert.deepEqual(errorText(ui), []);
  assert.match(ui.text(), /Will approve b\.example\.com only\./);
});

test('a press refused because another administrator filled the list gives one reason and moves focus', async () => {
  const host = egressHost(fullGroups(1));
  const ui = await settings(host);
  const before = domainField(ui).key;
  host.groups.set('feeds-10', [...host.groups.get('feeds-10'), 'x.example.com']);
  await ui.type('domain', 'z.example.com');
  await ui.press('Approve domain');
  const reason =
    'You can approve up to 100 domains. Remove one first, or reload the page if another administrator removed one.';
  assert.deepEqual(notices(ui), [{ appearance: 'error', title: null, text: reason }]);
  assert.deepEqual(errorText(ui), [reason]);
  assert.equal(domainField(ui).props.isInvalid, true);
  assert.notEqual(domainField(ui).key, before);
  assert.equal(ui.button('Approve domain').disabled, true);
  assert.deepEqual(calls(ui, '__permission__egressSet'), []);
});

test('a press for the domain another administrator approved to fill the list says it is approved', async () => {
  const host = egressHost(fullGroups(1));
  const ui = await settings(host);
  host.groups.set('feeds-10', [...host.groups.get('feeds-10'), 'x.example.com']);
  await ui.type('domain', 'x.example.com');
  await ui.press('Approve domain');
  assert.deepEqual(notices(ui), [
    { appearance: 'error', title: null, text: 'x.example.com is already approved.' },
  ]);
  assert.deepEqual(calls(ui, '__permission__egressSet'), []);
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
