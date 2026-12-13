// The `feed` resolver's work: validates the feed URL, serves a fresh cached copy, otherwise
// fetches through customer-managed egress (conditionally when a copy exists), parses and caches.
// A failed read is remembered for a few minutes (longer when the feed asks, up to an hour), and
// meanwhile views show the last good copy with the reason, or the reason alone, without fetching.
// A refusal because the domain isn't approved is never remembered and never answered with a copy
// (though a failure remembered before the domain was removed still serves its copy until it ends).
import { createHash } from 'node:crypto';
import { hostName, proxyRefused } from './shared/egress-domains.mjs';
import { cut, parseFeed, type Feed } from './feed';

/** A failure whose message is safe to show in the macro. */
export class UserError extends Error {}
/** A failed read: `waitMs` is how long views use what they have before reading again. */
class ReadFailed extends UserError {
  readonly waitMs: number;
  constructor(message: string, waitMs = retryMs) {
    super(message);
    this.waitMs = waitMs;
  }
}
/** The feed's domain (or a redirect's) isn't approved: never hidden behind a cached copy. */
class NotApproved extends UserError {}

const freshMs = 60 * 60 * 1000;
const retryMs = 5 * 60 * 1000;
const maxRetryMs = 60 * 60 * 1000;
const keepMs = 7 * 24 * 60 * 60 * 1000;
const maxBytes = 2 * 1024 * 1024;
const timeoutMs = 10_000;
const maxRedirects = 5;
/** Under KVS's 240 KiB per value, with room for the entry's own fields. */
const maxEntryBytes = 200_000;

interface Headers {
  get(name: string): string | null;
}
interface FeedResponse {
  status: number;
  headers: Headers;
  body: ReadableStream<Uint8Array> | null;
}
export type Fetch = (
  url: string,
  init: { headers: Record<string, string>; redirect: 'manual'; signal: AbortSignal },
) => Promise<FeedResponse>;
export interface Store {
  get(key: string): Promise<unknown>;
  set(key: string, value: Entry, ttlSeconds: number): Promise<void>;
}
interface Copy {
  fetchedAt: number;
  etag: string | null;
  lastModified: string | null;
  feed: Feed;
}
/** One feed URL's cache entry: the last good copy, and the last failed read while it counts. */
interface Entry {
  url: string;
  copy: Copy | null;
  failure: { reason: string; retryAt: number } | null;
}
export interface FeedView {
  title: string;
  link: string | null;
  items: Feed['items'];
  fetchedAt: number;
  /** Set when the copy shown is older than a failed refresh. */
  refreshFailed: string | null;
}

const settings = 'under Confluence administration → Apps → RSS Feed Macro';
const approval = (domain: string, from: string | null) =>
  (from ? `The feed at ${from} redirects to ${domain}. ` : '') +
  `Ask a Confluence administrator to approve ${domain} ${settings}.`;

function httpsUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new UserError('The feed URL is not a valid https:// address.');
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port)
    throw new UserError(
      'The feed URL must be a plain https:// address, with no port or user name.',
    );
  if (!hostName(url.hostname))
    throw new UserError(`The feed URL's host can't be approved: use a domain name.`);
  url.hash = '';
  return url;
}

/** The feed URL the macro sent: https, at most 2,048 characters, its fragment removed. */
function feedUrl(payload: unknown): string {
  const raw =
    payload && typeof payload === 'object' && 'url' in payload
      ? (payload as { url: unknown }).url
      : null;
  if (typeof raw !== 'string' || !raw.trim())
    throw new UserError('Edit the macro and enter a feed URL.');
  if (raw.trim().length > 2048)
    throw new UserError('The feed URL is longer than 2,048 characters.');
  return httpsUrl(raw.trim()).href;
}

const keyFor = (url: string) => `feed:${createHash('sha256').update(url).digest('hex')}`;

const isText = (v: unknown, max: number) => typeof v === 'string' && v.length <= max;
const isItem = (v: unknown) => {
  const i = v as Record<string, unknown> | null;
  return (
    !!i &&
    typeof i === 'object' &&
    isText(i.title, 400) &&
    (i.link === null || isText(i.link, 4096)) &&
    (i.date === null || isText(i.date, 40)) &&
    isText(i.excerpt, 400) &&
    (i.author === null || isText(i.author, 100)) &&
    Array.isArray(i.categories) &&
    i.categories.every((c) => isText(c, 100))
  );
};

/** The stored entry for `url`, or null for anything else: another URL's, or another shape. */
function entryOf(value: unknown, url: string): Entry | null {
  const e = value as Partial<Entry> | null;
  if (!e || typeof e !== 'object' || e.url !== url) return null;
  const c = e.copy as Partial<Copy> | null | undefined;
  const copyOk =
    c === null ||
    (!!c &&
      typeof c.fetchedAt === 'number' &&
      (c.etag === null || typeof c.etag === 'string') &&
      (c.lastModified === null || typeof c.lastModified === 'string') &&
      !!c.feed &&
      isText(c.feed.title, 400) &&
      (c.feed.link === null || isText(c.feed.link, 4096)) &&
      Array.isArray(c.feed.items) &&
      c.feed.items.every(isItem));
  const f = e.failure;
  const failureOk = f === null || (!!f && isText(f.reason, 500) && typeof f.retryAt === 'number');
  return copyOk && failureOk ? (e as Entry) : null;
}

/**
 * The body as text, in the encoding the feed declares: a byte order mark, else the
 * `Content-Type` charset, else the XML declaration's encoding, else UTF-8.
 */
function decodeBody(bytes: Uint8Array, contentType: string | null): string {
  const bom =
    bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf
      ? 'utf-8'
      : bytes[0] === 0xfe && bytes[1] === 0xff
        ? 'utf-16be'
        : bytes[0] === 0xff && bytes[1] === 0xfe
          ? 'utf-16le'
          : null;
  const header = /;\s*charset\s*=\s*"?([\w.:-]+)"?/i.exec(contentType ?? '')?.[1];
  const declared = /^\s*<\?xml[^>]*?\sencoding\s*=\s*["']([\w.:-]+)["']/.exec(
    Buffer.from(bytes.subarray(0, 200)).toString('latin1'),
  )?.[1];
  for (const label of [bom, header, declared])
    if (label)
      try {
        return new TextDecoder(label).decode(bytes);
      } catch {
        // An encoding the runtime doesn't know: try the next source, then UTF-8.
      }
  return new TextDecoder('utf-8').decode(bytes);
}

async function readCapped(body: ReadableStream<Uint8Array> | null): Promise<Uint8Array> {
  if (!body) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let total = 0;
  const reader = body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new ReadFailed('The feed is larger than 2 MB.');
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks, total);
}

/** How long a 429 or 503 asked to wait (seconds or an HTTP date), at least 5 minutes, at most an hour. */
function waitFor(retryAfter: string | null, now: number): number {
  const value = retryAfter?.trim() ?? '';
  const ms = /^\d+$/.test(value)
    ? Number(value) * 1000
    : value
      ? Date.parse(value) - now
      : Number.NaN;
  return Number.isNaN(ms) ? retryMs : Math.min(maxRetryMs, Math.max(retryMs, ms));
}

/** Fetches the feed, following up to five redirects by hand so each hop is checked. */
async function request(fetch: Fetch, start: URL, headers: Record<string, string>) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const timedOut = () => new ReadFailed('The feed took longer than 10 seconds to answer.');
  try {
    let url = start;
    for (let hop = 0; ; hop++) {
      let response: FeedResponse;
      try {
        // eslint-disable-next-line no-restricted-syntax -- owner-approved customer-managed egress (Forge standards): only domains an administrator approved
        response = await fetch(url.href, {
          headers,
          redirect: 'manual',
          signal: controller.signal,
        });
      } catch {
        if (controller.signal.aborted) throw timedOut();
        throw new ReadFailed(`The feed couldn't be reached at ${url.hostname}.`);
      }
      if (proxyRefused(response)) {
        await response.body?.cancel().catch(() => undefined);
        const domain = hostName(url.hostname) ?? url.hostname;
        throw new NotApproved(approval(domain, hop ? (hostName(start.hostname) ?? null) : null));
      }
      if (response.status < 300 || response.status >= 400 || response.status === 304) {
        if (response.status === 304)
          return { status: 304, headers: response.headers, url } as const;
        if (response.status < 200 || response.status >= 300) {
          await response.body?.cancel().catch(() => undefined);
          throw new ReadFailed(
            `The feed answered HTTP ${response.status}.`,
            response.status === 429 || response.status === 503
              ? waitFor(response.headers.get('retry-after'), Date.now())
              : retryMs,
          );
        }
        if (Number(response.headers.get('content-length') ?? 0) > maxBytes) {
          await response.body?.cancel().catch(() => undefined);
          throw new ReadFailed('The feed is larger than 2 MB.');
        }
        try {
          const bytes = await readCapped(response.body);
          return {
            status: 200,
            headers: response.headers,
            url,
            text: decodeBody(bytes, response.headers.get('content-type')),
          } as const;
        } catch (error) {
          if (error instanceof UserError) throw error;
          if (controller.signal.aborted) throw timedOut();
          throw new ReadFailed(`The feed couldn't be reached at ${url.hostname}.`);
        }
      }
      await response.body?.cancel().catch(() => undefined);
      const location = response.headers.get('location');
      if (!location)
        throw new ReadFailed(`The feed answered HTTP ${response.status} without a target.`);
      if (hop === maxRedirects) throw new ReadFailed('The feed URL redirected more than 5 times.');
      try {
        url = httpsUrl(new URL(location, url).href);
      } catch {
        throw new ReadFailed(
          'The feed URL redirected to an address that is not a plain https:// address.',
        );
      }
    }
  } finally {
    clearTimeout(timer);
  }
}

const bytesOf = (value: unknown) => Buffer.byteLength(JSON.stringify(value));

/**
 * An item cut down to `max` bytes: the excerpt first, then categories from the last, then the
 * link, author and title.
 */
function shrink(item: Feed['items'][number], max: number): Feed['items'][number] {
  const next = { ...item, categories: [...item.categories] };
  while (bytesOf(next) > max && next.excerpt)
    next.excerpt = next.excerpt.length > 41 ? cut(next.excerpt, next.excerpt.length - 40) : '';
  while (bytesOf(next) > max && next.categories.length) next.categories.pop();
  if (bytesOf(next) > max) next.link = null;
  if (bytesOf(next) > max) next.author = null;
  while (bytesOf(next) > max && next.title.length > 41)
    next.title = cut(next.title, next.title.length - 40);
  return next;
}

/**
 * The feed trimmed so its entry fits in one KVS value with all its items (rarely needed). Items
 * are measured smallest first, each given an even share of what is left, so the room small items
 * don't use goes to the large ones.
 */
function fitted(feed: Feed, room: number): Feed {
  if (bytesOf(feed) <= room) return feed;
  let left = room - bytesOf({ ...feed, items: [] });
  const items = [...feed.items];
  const order = items.map((item, i) => ({ i, size: bytesOf(item) + 1 }));
  order.sort((a, b) => a.size - b.size);
  for (const [n, { i, size }] of order.entries()) {
    const share = Math.floor(left / (order.length - n));
    const item = size <= share ? (items[i] as FeedItem) : shrink(items[i] as FeedItem, share - 1);
    items[i] = item;
    left -= bytesOf(item) + 1;
  }
  return { ...feed, items };
}
type FeedItem = Feed['items'][number];

/** A response header kept for revalidation; an oversized one isn't worth storing. */
const kept = (value: string | null) => (value && value.length <= 512 ? value : null);

export function createService({ fetch, store }: { fetch: Fetch; store: Store }) {
  const view = (c: Copy, refreshFailed: string | null = null): FeedView => ({
    title: c.feed.title,
    link: c.feed.link,
    items: c.feed.items,
    fetchedAt: c.fetchedAt,
    refreshFailed,
  });
  /** Saves the entry for as long as it is useful: the copy's 7 days, else the failure's wait. */
  const save = async (key: string, entry: Entry, now: number) => {
    const until = Math.max(
      entry.copy ? entry.copy.fetchedAt + keepMs : 0,
      entry.failure?.retryAt ?? 0,
    );
    try {
      await store.set(key, entry, Math.max(60, Math.ceil((until - now) / 1000)));
    } catch {
      // The cache is an optimization: the next view fetches again.
    }
  };

  return {
    async load(payload: unknown): Promise<FeedView> {
      const url = feedUrl(payload);
      const key = keyFor(url);
      const read = async () => {
        try {
          return entryOf(await store.get(key), url);
        } catch {
          return null;
        }
      };
      const entry = await read();
      const now = Date.now();
      // KVS may keep an expired value a while: a copy over 7 days old is never shown.
      const copy = entry?.copy && now - entry.copy.fetchedAt < keepMs ? entry.copy : null;
      if (copy && now - copy.fetchedAt < freshMs) return view(copy);
      const failure = entry?.failure && now < entry.failure.retryAt ? entry.failure : null;
      if (failure) {
        if (copy) return view(copy, failure.reason);
        throw new UserError(failure.reason);
      }

      const headers: Record<string, string> = {
        Accept:
          'application/rss+xml, application/atom+xml, application/rdf+xml, application/xml;q=0.9, text/xml;q=0.8',
        'User-Agent': 'RSS Feed Macro for Confluence (Forge)',
      };
      if (copy?.etag) headers['If-None-Match'] = copy.etag;
      if (copy?.lastModified) headers['If-Modified-Since'] = copy.lastModified;

      try {
        const answer = await request(fetch, new URL(url), headers);
        if (answer.status === 304) {
          if (!copy) throw new ReadFailed('The feed answered HTTP 304.');
          const next = { ...copy, fetchedAt: Date.now() };
          await save(key, { url, copy: next, failure: null }, next.fetchedAt);
          return view(next);
        }
        let feed: Feed;
        try {
          feed = parseFeed(answer.text, answer.url.href);
        } catch {
          throw new ReadFailed('The URL did not return an RSS or Atom feed.');
        }
        const fresh: Copy = {
          fetchedAt: Date.now(),
          etag: kept(answer.headers.get('etag')),
          lastModified: kept(answer.headers.get('last-modified')),
          feed,
        };
        // The entry as saved, less its feed; a later failure's reason fits in the margin to 240 KiB.
        const rest = bytesOf({ url, copy: { ...fresh, feed: null }, failure: null });
        fresh.feed = fitted(feed, maxEntryBytes - rest);
        await save(key, { url, copy: fresh, failure: null }, fresh.fetchedAt);
        return view(fresh);
      } catch (error) {
        if (!(error instanceof ReadFailed)) throw error;
        // Another view may have read the feed while this one waited: its newer copy stands.
        const latest = (await read())?.copy;
        if (latest && latest.fetchedAt > (copy?.fetchedAt ?? Date.now() - keepMs))
          return view(latest);
        const at = Date.now();
        await save(
          key,
          { url, copy, failure: { reason: error.message, retryAt: at + error.waitMs } },
          at,
        );
        if (copy) return view(copy, error.message);
        throw error;
      }
    },
  };
}
