// The feed parser (src/feed.ts) on hand-written samples: the expected values are read off the
// samples themselves.
import './support/typescript-loader.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
const { parseFeed: parse } = await import('../src/feed.ts');
const base = 'https://feeds.example.com/feed.xml';
const parseFeed = (xml) => parse(xml, base);

test('RSS 2.0: titles, links, dates and plain-text excerpts as written', () => {
  const feed = parseFeed(`<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:atom="http://www.w3.org/2005/Atom"><channel>
  <title>Release notes &amp; news</title><link>https://example.com/</link>
  <atom:link href="https://example.com/feed.xml" rel="self"/>
  <item><title>Version 2 &#8211; out now</title><link>https://example.com/v2?a=1&amp;b=2</link>
    <pubDate>Tue, 01 Dec 2026 10:00:00 GMT</pubDate><author>news@example.com (Ana Ruiz)</author>
    <category domain="x">Release</category><category>Release</category><category>Security</category>
    <description>&lt;p&gt;Hello &lt;b&gt;world&lt;/b&gt; &amp;amp; friends&lt;/p&gt;</description></item>
  <item><title><![CDATA[Fixes <i>galore</i>]]></title><link>javascript:alert(1)</link>
    <dc:creator>Bo Chen</dc:creator>
    <description><![CDATA[<p>Line one</p>&nbsp;<p>Line two</p>]]></description></item>
  <item><link>https://example.com/untitled</link><pubDate>not a date</pubDate></item>
</channel></rss>`);
  assert.equal(feed.title, 'Release notes & news');
  assert.equal(feed.link, 'https://example.com/');
  assert.deepEqual(feed.items, [
    {
      title: 'Version 2 – out now',
      link: 'https://example.com/v2?a=1&b=2',
      date: '2026-12-01T10:00:00.000Z',
      excerpt: 'Hello world & friends',
      author: 'Ana Ruiz',
      categories: ['Release', 'Security'],
    },
    {
      title: 'Fixes galore',
      link: null,
      date: null,
      excerpt: 'Line one Line two',
      author: 'Bo Chen',
      categories: [],
    },
    {
      title: 'example.com/untitled',
      link: 'https://example.com/untitled',
      date: null,
      excerpt: '',
      author: null,
      categories: [],
    },
  ]);
});

test('Atom: the alternate link, updated date and summary', () => {
  const feed =
    parseFeed(`<feed xmlns="http://www.w3.org/2005/Atom"><title type="text">Atom feed</title>
  <link rel="self" href="https://example.com/atom.xml"/><link href="https://example.com/"/>
  <author><name>Site Team</name></author>
  <entry><title>One</title><author><name>Cy Diaz</name></author>
    <category term="Release" label="Releases"/><category term="cloud"/><link rel="self" href="https://example.com/self"/>
    <link rel="alternate" href="https://example.com/one"/><updated>2026-11-30T08:00:00Z</updated>
    <summary type="html">&lt;em&gt;Short&lt;/em&gt; summary</summary></entry>
  <entry><title>Two</title><link href="http://example.com/two"/><published>2026-11-29T08:00:00+01:00</published>
    <content type="html">Body</content></entry>
</feed>`);
  assert.equal(feed.title, 'Atom feed');
  assert.equal(feed.link, 'https://example.com/');
  assert.deepEqual(feed.items, [
    {
      title: 'One',
      link: 'https://example.com/one',
      date: '2026-11-30T08:00:00.000Z',
      excerpt: 'Short summary',
      author: 'Cy Diaz',
      categories: ['Release', 'cloud'],
    },
    {
      title: 'Two',
      link: 'http://example.com/two',
      date: '2026-11-29T07:00:00.000Z',
      excerpt: 'Body',
      author: 'Site Team',
      categories: [],
    },
  ]);
});

test('RSS 1.0 (RDF): items beside the channel, with Dublin Core dates', () => {
  const feed =
    parseFeed(`<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns="http://purl.org/rss/1.0/" xmlns:dc="http://purl.org/dc/elements/1.1/">
  <channel><title>RDF feed</title><link>https://example.com/</link></channel>
  <item><title>R1</title><link>https://example.com/r1</link><dc:date>2026-10-01</dc:date><description>D</description>
    <dc:creator>Di Ng</dc:creator><dc:subject>News</dc:subject></item>
</rdf:RDF>`);
  assert.deepEqual(feed, {
    title: 'RDF feed',
    link: 'https://example.com/',
    items: [
      {
        title: 'R1',
        link: 'https://example.com/r1',
        date: '2026-10-01T00:00:00.000Z',
        excerpt: 'D',
        author: 'Di Ng',
        categories: ['News'],
      },
    ],
  });
});

test('long titles and excerpts are cut with an ellipsis, and at most 50 items are kept', () => {
  const items = Array.from({ length: 60 }, (_, i) => `<item><title>${i}</title></item>`).join('');
  const long = 'x'.repeat(400);
  const feed = parseFeed(
    `<rss><channel><title>${long}</title><item><title>${long}</title><description>${long}</description></item>${items}</channel></rss>`,
  );
  assert.equal(feed.items.length, 50);
  assert.equal(feed.title.length, 300);
  assert.ok(feed.items[0].excerpt.endsWith('…'));
  assert.equal(feed.items[0].excerpt.length, 300);
  const tagged = parseFeed(
    `<rss><channel><item><title>t</title><author>${long}</author>${Array.from({ length: 12 }, (_, i) => `<category>c${i}</category>`).join('')}</item></channel></rss>`,
  );
  assert.equal(tagged.items[0].author.length, 100);
  assert.deepEqual(
    tagged.items[0].categories,
    Array.from({ length: 10 }, (_, i) => `c${i}`),
  );
});

test("a feed's site link is never its self link, and an overlong link is not a link", () => {
  const self = parseFeed(
    '<feed xmlns="http://www.w3.org/2005/Atom"><title>S</title><link rel="self" href="https://ex.com/feed.atom"/></feed>',
  );
  assert.equal(self.link, null);
  const long = `https://ex.com/${'a'.repeat(5000)}`;
  const rss = parseFeed(
    `<rss><channel><title>L</title><link>${long}</link><item><title>i</title><link>${long}</link></item></channel></rss>`,
  );
  assert.deepEqual([rss.link, rss.items[0].link], [null, null]);
});

test("a DOCTYPE's own entities stay as written; external entities, HTML and JSON are not feeds", () => {
  const laughs =
    parseFeed(`<?xml version="1.0"?><!DOCTYPE lolz [<!ENTITY lol "lol"><!ENTITY lol2 "&lol;&lol;&lol;&lol;">]>
<rss><channel><title>&lol2;</title></channel></rss>`);
  assert.equal(laughs.title, '&lol2;');
  for (const junk of [
    '<?xml version="1.0"?><!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]><rss><channel><title>&e;</title></channel></rss>',
    '<!doctype html><html><body><p>Not a feed</p></body></html>',
    '{"version":"https://jsonfeed.org/version/1.1","items":[]}',
    '',
  ])
    assert.throws(() => parseFeed(junk), undefined, junk.slice(0, 40));
});

test('an RSS feed with no items is a feed with no items', () => {
  assert.deepEqual(parseFeed('<rss><channel><title>Quiet</title></channel></rss>'), {
    title: 'Quiet',
    link: null,
    items: [],
  });
});

// Regressions from the 2026-12-01 review (rss-feed-macro#s3cz), each read off its sample.

test('a long run of < with no > is stripped in linear time', () => {
  const start = performance.now();
  const feed = parseFeed(
    `<rss><channel><item><title>${'&lt;'.repeat(100_000)}</title><category><![CDATA[${'<'.repeat(300_000)}]]></category><description><![CDATA[${'<'.repeat(300_000)}]]></description></item></channel></rss>`,
  );
  assert.ok(performance.now() - start < 1000, `took ${performance.now() - start} ms`);
  assert.equal(feed.items.length, 1);
});

test('HTML entities, literal tags in text and Atom xhtml read as written', () => {
  const rss = parseFeed(`<rss><channel><title>T</title>
  <item><title>The &lt;dialog&gt; element</title><description>It&amp;rsquo;s here &amp;mdash; caf&amp;eacute; &amp;hellip; &amp;Eacute;t&amp;eacute;</description></item>
  </channel></rss>`);
  assert.equal(rss.items[0].title, 'The <dialog> element');
  assert.equal(rss.items[0].excerpt, 'It’s here — café … Été');
  const atom =
    parseFeed(`<feed xmlns="http://www.w3.org/2005/Atom"><title type="xhtml"><div xmlns="http://www.w3.org/1999/xhtml">Hello <b>bold</b> world</div></title>
  <entry><title type="text">Using &lt;template&gt; in Vue</title><link href="https://ex.com/1"/>
    <summary type="html"><![CDATA[<p>A <i>b</i> &amp; c</p>]]></summary></entry>
  <entry><title type="xhtml"><div xmlns="http://www.w3.org/1999/xhtml">X <em>marks</em> it</div></title><link href="https://ex.com/2"/>
    <content type="xhtml"><div xmlns="http://www.w3.org/1999/xhtml"><p>Para <a href="x">one</a>.</p></div></content></entry>
</feed>`);
  assert.equal(atom.title, 'Hello bold world');
  assert.deepEqual(
    atom.items.map((i) => [i.title, i.excerpt]),
    [
      ['Using <template> in Vue', 'A b & c'],
      ['X marks it', 'Para one .'],
    ],
  );
});

test('empty elements fall through to the next source; junk is no date', () => {
  const feed =
    parseFeed(`<rss xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel><title>T</title>
  <item><title>a</title><pubDate/><dc:date>2026-10-01T00:00:00Z</dc:date><description/><content:encoded>&lt;p&gt;Body&lt;/p&gt;</content:encoded></item>
  <item><title>b</title><pubDate>Episode 5</pubDate></item>
  <item><title>c</title><pubDate>12</pubDate></item>
  <item><title>d</title><pubDate>Tue, 01 Sep 2026 10:00:00 +0100</pubDate></item>
</channel></rss>`);
  assert.deepEqual(
    feed.items.map((i) => [i.title, i.date, i.excerpt]),
    [
      ['a', '2026-10-01T00:00:00.000Z', 'Body'],
      ['b', null, ''],
      ['c', null, ''],
      ['d', '2026-09-01T09:00:00.000Z', ''],
    ],
  );
});

test('links come from a permalink guid or resolve relative to the site; enclosures are not links', () => {
  const rss = parseFeed(`<rss><channel><title>T</title><link>https://site.example.com/blog/</link>
  <item><title>a</title><guid>https://site.example.com/a</guid></item>
  <item><title>b</title><guid isPermaLink="false">https://site.example.com/b</guid></item>
  <item><title>c</title><link>/posts/c</link></item>
  <item><title>d</title><guid>12345</guid></item>
</channel></rss>`);
  assert.deepEqual(
    rss.items.map((i) => i.link),
    ['https://site.example.com/a', null, 'https://site.example.com/posts/c', null],
  );
  const noSite = parseFeed(
    '<rss><channel><title>T</title><item><title>x</title><link>x/1</link></item></channel></rss>',
  );
  assert.equal(noSite.items[0].link, 'https://feeds.example.com/x/1');
  const atom = parseFeed(`<feed xmlns="http://www.w3.org/2005/Atom"><title>A</title>
  <entry><title>Pod</title><link rel="enclosure" href="https://cdn.example.com/1.mp3"/></entry>
  <entry><title>Rel</title><link href="/two"/></entry></feed>`);
  assert.deepEqual(
    atom.items.map((i) => i.link),
    [null, 'https://feeds.example.com/two'],
  );
});

test('an oldest-first feed over 50 items keeps its 50 newest, newest first', () => {
  const items = Array.from(
    { length: 60 },
    (_, i) =>
      `<item><title>${i}</title><pubDate>${new Date(Date.UTC(2026, 0, 1 + i)).toUTCString()}</pubDate></item>`,
  ).join('');
  const feed = parseFeed(`<rss><channel><title>T</title>${items}</channel></rss>`);
  assert.equal(feed.items.length, 50);
  assert.deepEqual([feed.items[0].title, feed.items[49].title], ['59', '10']);
});

test('a body cut short is not a feed, even one cut between items', () => {
  for (const xml of [
    '<rss><channel><title>T</title><item><title>a</title></item>',
    '<feed xmlns="http://www.w3.org/2005/Atom"><title>A</title><entry><title>x</title></entry>',
  ])
    assert.throws(() => parseFeed(xml), undefined, xml);
  assert.equal(
    parseFeed('<rss><channel><title>T</title></channel></rss>\n<!-- cached -->\n').title,
    'T',
  );
});

test('authors keep parentheses that are part of the name; cuts never split a character', () => {
  const feed = parseFeed(`<rss xmlns:dc="http://purl.org/dc/elements/1.1/"><channel><title>T</title>
  <item><title>a</title><dc:creator>Jane Doe (Editor)</dc:creator></item>
  <item><title>b</title><author>jo@example.com (Jo Lee)</author></item>
  <item><title>${'x'.repeat(298)}😀😀</title></item>
</channel></rss>`);
  assert.deepEqual(
    feed.items.slice(0, 2).map((i) => i.author),
    ['Jane Doe (Editor)', 'Jo Lee'],
  );
  assert.equal(feed.items[2].title, `${'x'.repeat(298)}…`);
});

test('an untitled item is named by its excerpt, else its address', () => {
  const feed = parseFeed(`<rss><channel><title>T</title>
  <item><description>Short note about the release</description><link>https://ex.com/1</link></item>
  <item><link>https://ex.com/posts/2</link></item>
  <item><description></description></item>
</channel></rss>`);
  assert.deepEqual(
    feed.items.map((i) => i.title),
    ['Short note about the release', 'ex.com/posts/2', 'Untitled'],
  );
});

test('fields that look almost like tags, and script pairs, parse in linear time', () => {
  const almost = `&lt;a${'b'.repeat(32_760)}`;
  const cats = Array.from({ length: 63 }, () => `<category>${almost}</category>`).join('');
  const titles = Array.from({ length: 50 }, () => `<item><title>${almost}</title></item>`).join('');
  const scripts = '&lt;script&gt;&lt;/script&gt;'.repeat(1900);
  const descs = Array.from(
    { length: 50 },
    () => `<item><title>s</title><description>${scripts}</description></item>`,
  ).join('');
  for (const body of [`<item><title>c</title>${cats}</item>`, titles, descs]) {
    const start = performance.now();
    parseFeed(`<rss><channel><title>T</title>${body}</channel></rss>`);
    assert.ok(performance.now() - start < 1000, `took ${performance.now() - start} ms`);
  }
});

test('script and style blocks leave nothing behind', () => {
  const feed = parseFeed(`<rss><channel><title>T</title>
  <item><title>a</title><description>&lt;p&gt;Hello&lt;/p&gt;&lt;script&gt;evil()&lt;/script&gt;World</description></item>
  <item><title>b</title><description>&lt;p&gt;Hello&lt;/p&gt;&lt;style type="x"&gt;p{}&lt;/style &gt;World</description></item>
</channel></rss>`);
  assert.deepEqual(
    feed.items.map((i) => i.excerpt),
    ['Hello World', 'Hello World'],
  );
});
