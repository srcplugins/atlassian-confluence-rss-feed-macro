// Parses RSS 2.0, RSS 1.0 (RDF) and Atom into plain-text items. Feeds are untrusted: the parser
// expands no entities (a DOCTYPE's entities stay as written, external ones fail the parse); the
// app decodes XML's five, HTML's common named entities and numeric references itself. Markup is
// stripped only where the format says the text is HTML, every step is linear in the text, and only
// http(s) item links are kept.
import { XMLParser } from 'fast-xml-parser';

interface FeedItem {
  title: string;
  link: string | null;
  date: string | null;
  excerpt: string;
  author: string | null;
  categories: string[];
}
export interface Feed {
  title: string;
  /** The site the feed belongs to, when it names an http(s) one. */
  link: string | null;
  items: FeedItem[];
}

const maxItems = 50;
const excerptLength = 300;
const titleLength = 300;
const nameLength = 100;
const maxCategories = 10;
/** Markup and text read from one field: more than any visible 300 characters need. */
const rawLength = 32_768;

// Atom's text constructs arrive raw, so their `type` decides how they are read.
const atomText = ['feed.title', 'feed.entry.title', 'feed.entry.summary', 'feed.entry.content'];
const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@',
  textNodeName: '#text',
  processEntities: false,
  htmlEntities: false,
  parseTagValue: false,
  stopNodes: atomText,
});

const list = (value: unknown): unknown[] =>
  value === undefined || value === null ? [] : Array.isArray(value) ? value : [value];

function text(value: unknown): string {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return text(value[0]);
  if (value && typeof value === 'object' && '#text' in value) return text(value['#text']);
  return '';
}

const xmlNamed: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
// HTML's Latin-1 entities (U+00A0 to U+00FF, in order) and the common typographic ones.
const latin1 =
  'nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml';
const htmlNamed: Record<string, string> = {
  ...xmlNamed,
  ...Object.fromEntries(latin1.split(' ').map((name, i) => [name, String.fromCodePoint(160 + i)])),
  OElig: 'Œ',
  oelig: 'œ',
  Scaron: 'Š',
  scaron: 'š',
  Yuml: 'Ÿ',
  fnof: 'ƒ',
  circ: 'ˆ',
  tilde: '˜',
  ensp: ' ',
  emsp: ' ',
  thinsp: ' ',
  zwnj: '',
  zwj: '',
  lrm: '',
  rlm: '',
  ndash: '–',
  mdash: '—',
  lsquo: '‘',
  rsquo: '’',
  sbquo: '‚',
  ldquo: '“',
  rdquo: '”',
  bdquo: '„',
  dagger: '†',
  Dagger: '‡',
  bull: '•',
  hellip: '…',
  permil: '‰',
  prime: '′',
  Prime: '″',
  lsaquo: '‹',
  rsaquo: '›',
  euro: '€',
  trade: '™',
  larr: '←',
  rarr: '→',
  uarr: '↑',
  darr: '↓',
  harr: '↔',
  minus: '−',
  le: '≤',
  ge: '≥',
  ne: '≠',
  asymp: '≈',
  infin: '∞',
};

function decoder(named: Record<string, string>) {
  return (value: string) =>
    value.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z][a-z0-9]{1,7});/gi, (whole, name: string) => {
      if (name[0] !== '#') return Object.hasOwn(named, name) ? (named[name] as string) : whole;
      const code =
        name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : Number(name.slice(1));
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    });
}
const decodeXml = decoder(xmlNamed);
const decodeHtml = decoder(htmlNamed);

/** CDATA sections as their literal text and the rest XML-decoded, in one forward pass. */
function unwrapCdata(raw: string): string {
  let out = '';
  for (let at = 0; ;) {
    const start = raw.indexOf('<![CDATA[', at);
    if (start < 0) return out + decodeXml(raw.slice(at));
    const end = raw.indexOf(']]>', start + 9);
    out += decodeXml(raw.slice(at, start)) + raw.slice(start + 9, end < 0 ? raw.length : end);
    if (end < 0) return out;
    at = end + 3;
  }
}

/** HTML as text: script and style contents, then tags, go. Linear: each scan moves forward. */
function stripHtml(html: string): string {
  const lower = html.toLowerCase();
  // The next opening of each, searched again only once the scan has passed it.
  let script = lower.indexOf('<script');
  let style = lower.indexOf('<style');
  let out = '';
  for (let at = 0; ;) {
    if (script >= 0 && script < at) script = lower.indexOf('<script', at);
    if (style >= 0 && style < at) style = lower.indexOf('<style', at);
    const start = script < 0 ? style : style < 0 ? script : Math.min(script, style);
    if (start < 0) {
      out += html.slice(at);
      break;
    }
    out += `${html.slice(at, start)} `;
    const close = lower.indexOf(start === script ? '</script' : '</style', start + 6);
    const end = close < 0 ? -1 : lower.indexOf('>', close);
    if (end < 0) break;
    at = end + 1;
  }
  return out.replace(/<[^<>]*>/g, ' ');
}

/** A closing or self-closing tag: the sign that loosely typed RSS text is HTML. */
const looksLikeHtml = (value: string) => /<\/[a-z][\w:-]*\s*>|<[a-z][^<>]*\/>/i.test(value);

/**
 * How a field's text is read: `text` is literal (Atom `type="text"`), `html` is markup (RSS
 * descriptions, Atom `type="html"`), `xhtml` is Atom's inline XHTML, and `auto` (other RSS
 * fields) is markup only when it holds a closing tag.
 */
type Kind = 'text' | 'html' | 'xhtml' | 'auto';

/** At most `max` characters, ending in an ellipsis when cut, never splitting a character. */
export function cut(value: string, max: number): string {
  if (value.length <= max) return value;
  let head = value.slice(0, max - 1);
  if (/[\uD800-\uDBFF]$/.test(head)) head = head.slice(0, -1);
  return `${head}…`;
}

/** Feed text as plain text, at most `max` characters. */
function plain(value: unknown, max: number, kind: Kind, raw = false): string {
  const source = text(value).slice(0, rawLength);
  let body: string;
  if (kind === 'xhtml') body = decodeHtml(stripHtml(source));
  else {
    // Atom's raw text constructs keep their CDATA markers; other fields arrive without them.
    const decoded = raw ? unwrapCdata(source) : decodeXml(source);
    body =
      kind === 'text'
        ? decoded
        : kind === 'html' || looksLikeHtml(decoded)
          ? decodeHtml(stripHtml(decoded))
          : decodeHtml(decoded);
  }
  return cut(
    body
      // eslint-disable-next-line no-control-regex -- control characters are never shown
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
      .replace(/\s+/g, ' ')
      .trim(),
    max,
  );
}

/** An Atom text construct, read as its `type` says (text when absent). */
function atomPlain(value: unknown, max: number): string {
  const type =
    value && typeof value === 'object' && '@type' in value ? (value as Node)['@type'] : 'text';
  return plain(value, max, type === 'html' ? 'html' : type === 'xhtml' ? 'xhtml' : 'text', true);
}

function httpLink(value: string, base?: string): string | null {
  if (!value.trim()) return null;
  try {
    const url = new URL(decodeXml(value.trim()), base);
    return (url.protocol === 'https:' || url.protocol === 'http:') && url.href.length <= 4096
      ? url.href
      : null;
  } catch {
    return null;
  }
}

/** An RSS item's link, resolved against the feed; else its guid when that is a permalink. */
function rssLink(i: Node, base: string): string | null {
  const link = text(i.link).trim();
  if (link) return httpLink(link, base);
  const guid = i.guid;
  const permalink = !(
    guid &&
    typeof guid === 'object' &&
    (guid as Node)['@isPermaLink'] === 'false'
  );
  return permalink && text(guid).trim() ? httpLink(text(guid)) : null;
}

/** An entry's or feed's alternate link (a link without `rel` is one); never self or enclosure. */
function atomLink(value: unknown, base: string): string | null {
  const pick = (list(value) as Array<Node | string>).find(
    (l) => typeof l === 'string' || (l['@rel'] ?? 'alternate') === 'alternate',
  );
  if (typeof pick === 'string') return httpLink(pick, base);
  return pick && typeof pick['@href'] === 'string' ? httpLink(pick['@href'], base) : null;
}

const months = 'jan feb mar apr may jun jul aug sep oct nov dec';
/**
 * RFC 822 (RSS: `Tue, 01 Dec 2026 10:00:00 GMT`) or ISO 8601 (Atom, Dublin Core), as an ISO
 * string; anything else, such as "Episode 5", is no date.
 */
function isoDate(value: unknown): string | null {
  const raw = decodeXml(text(value)).trim().slice(0, 64);
  const rfc822 = new RegExp(
    `^(?:[a-z]{3},?\\s*)?\\d{1,2}\\s+(?:${months.replace(/ /g, '|')})[a-z]*\\s+\\d{2,4}\\s+\\d{1,2}:\\d{2}(?::\\d{2})?\\s*(?:[a-z]{1,5}|[+-]\\d{4})?$`,
    'i',
  );
  const iso = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/i;
  if (!rfc822.test(raw) && !iso.test(raw)) return null;
  const time = Date.parse(raw);
  return Number.isNaN(time) ? null : new Date(time).toISOString();
}

/** The first of `values` that holds a date. */
const firstDate = (...values: unknown[]) =>
  values.reduce<string | null>((found, v) => found ?? isoDate(v), null);

/** RSS's `author` is often `email (Name)`: the name when there is one. */
function author(value: unknown): string | null {
  const raw = plain(value, 400, 'auto');
  const name = /^\S+@\S+\s*\(([^()]+)\)$/.exec(raw)?.[1]?.trim() ?? raw;
  return name ? cut(name, nameLength) : null;
}

/** Category names, from text (RSS, Dublin Core) or Atom's `term`, at most ten, no repeats. */
function categories(value: unknown): string[] {
  // Enough to find ten distinct names; a feed can repeat the element any number of times.
  const names = list(value)
    .slice(0, 4 * maxCategories)
    .map((c) =>
      plain(
        c && typeof c === 'object' && '@term' in c ? (c as Node)['@term'] : c,
        nameLength,
        'auto',
      ),
    );
  return [...new Set(names.filter(Boolean))].slice(0, maxCategories);
}

type Node = Record<string, unknown>;
interface Fields {
  title: string;
  link: string | null;
  date: string | null;
  excerpt: string;
  by: unknown;
  tags: unknown;
}
/** An item; one with no title is named by its excerpt, else its address. */
function item({ title, link, date, excerpt, by, tags }: Fields): FeedItem {
  const where = link ? new URL(link) : null;
  return {
    title:
      title ||
      (excerpt
        ? cut(excerpt, 100)
        : where
          ? cut(`${where.host}${where.pathname}`, 100)
          : 'Untitled'),
    link,
    date,
    excerpt,
    author: author(by),
    categories: categories(tags),
  };
}

/**
 * At most 50 nodes, newest first: a feed written oldest first (its first dated entry older than
 * its last) is read from the end, so its new entries are the ones kept.
 */
function latest(nodes: unknown[], date: (node: Node) => string | null): Node[] {
  const dated = (nodes as Node[]).map(date).filter((d): d is string => d !== null);
  const oldestFirst =
    dated.length > 1 && (dated[0] as string) < (dated[dated.length - 1] as string);
  return (oldestFirst ? [...nodes].reverse() : nodes).slice(0, maxItems) as Node[];
}

/** Whether the document ends by closing its root element: a body cut short is not a feed. */
function complete(xml: string, root: string): boolean {
  const tail = xml.trimEnd().slice(-256);
  return new RegExp(`</(?:[\\w.-]+:)?${root}\\s*>(?:\\s*<!--(?:(?!-->)[^])*-->)*$`).test(tail);
}

/**
 * The feed, or a thrown error for anything that isn't a whole RSS or Atom document: never an
 * empty list for junk. Relative links resolve against the feed's site link, else `base` (the
 * address the feed was read from).
 */
export function parseFeed(xml: string, base: string): Feed {
  const doc = parser.parse(xml) as Record<string, Node>;
  if (doc.rss && typeof doc.rss === 'object' && complete(xml, 'rss')) {
    const channel = (doc.rss.channel ?? {}) as Node;
    const site = httpLink(text(channel.link), base);
    const date = (i: Node) => firstDate(i.pubDate, i['dc:date']);
    return {
      title: plain(channel.title, titleLength, 'auto'),
      link: site,
      items: latest(list(channel.item), date).map((i) =>
        item({
          title: plain(i.title, titleLength, 'auto'),
          link: rssLink(i, site ?? base),
          date: date(i),
          excerpt:
            plain(i.description, excerptLength, 'html') ||
            plain(i['content:encoded'], excerptLength, 'html'),
          by: text(i.author).trim() ? i.author : i['dc:creator'],
          tags: i.category ?? i['dc:subject'],
        }),
      ),
    };
  }
  if (doc.feed && typeof doc.feed === 'object' && complete(xml, 'feed')) {
    const feed = doc.feed;
    const date = (e: Node) => firstDate(e.updated, e.published);
    return {
      title: atomPlain(feed.title, titleLength),
      link: atomLink(feed.link, base),
      items: latest(list(feed.entry), date).map((e) =>
        item({
          title: atomPlain(e.title, titleLength),
          link: atomLink(e.link, base),
          date: date(e),
          excerpt: atomPlain(e.summary, excerptLength) || atomPlain(e.content, excerptLength),
          by: (list(e.author ?? feed.author)[0] as Node | undefined)?.name,
          tags: e.category,
        }),
      ),
    };
  }
  const rdf = doc['rdf:RDF'];
  if (rdf && typeof rdf === 'object' && complete(xml, 'RDF')) {
    const channel = (rdf.channel ?? {}) as Node;
    const site = httpLink(text(channel.link), base);
    const date = (i: Node) => firstDate(i['dc:date']);
    return {
      title: plain(channel.title, titleLength, 'auto'),
      link: site,
      items: latest(list(rdf.item), date).map((i) =>
        item({
          title: plain(i.title, titleLength, 'auto'),
          link: httpLink(text(i.link), site ?? base),
          date: date(i),
          excerpt: plain(i.description, excerptLength, 'html'),
          by: i['dc:creator'],
          tags: i['dc:subject'],
        }),
      ),
    };
  }
  throw Error('not an RSS or Atom feed');
}
