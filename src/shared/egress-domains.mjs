// Shared srcplugins file, synchronized across repositories.
// @ts-check
// Customer-managed egress (Forge standards): the manifest names no domain; an app's admin page
// keeps groups of domains a site administrator approved through Atlassian's dialog, and the
// backend's requests to any other domain fail at Forge's proxy. Forge allows 10 groups of 10
// domains per installation; an app uses one group, or several that its admin page fills in order.
// An admin page saves every group in each `set`, so nothing depends on whether Forge replaces
// only the groups named or all of them, and builds that `set` from a fresh read (`approveDomain`),
// never from the list it loaded, so another administrator's change is kept.

/** Forge allows ten domains in one egress group. */
export const maxDomains = 10;

/**
 * The input as a bare lowercase host name (`files.example.com`), or null for anything else:
 * wildcards, schemes, ports, paths, IP addresses, single labels and over-long names. An
 * internationalized name is accepted in its ASCII form (`xn--…`), the form egress matches.
 * @param {unknown} input
 */
export function hostName(input) {
  if (typeof input !== 'string') return null;
  const value = input.trim().toLowerCase().replace(/\.$/, '');
  if (!value || value.length > 253) return null;
  return /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/.test(
    value,
  )
    ? value
    : null;
}

/**
 * What an administrator typed or pasted, as the host name to approve: a bare host, or the host of
 * a pasted address (`https://www.example.com/feed.xml` → `www.example.com`). The scheme, user
 * name, port, path, query and fragment go; `www.` stays, because egress matches the exact host.
 * An internationalized name (`bücher.example`) becomes its ASCII form, as in a pasted address.
 * @param {unknown} input
 */
export function domainFrom(input) {
  if (typeof input !== 'string') return null;
  let value = input.trim();
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) {
    try {
      value = new URL(value).hostname;
    } catch {
      return null;
    }
  } else
    value =
      value
        .replace(/^\/\//, '')
        .replace(/^[^/?#]*@/, '')
        .split(/[/?#]/)[0]
        ?.replace(/:\d+$/, '') ?? '';
  // Non-ASCII only: the URL parser converts it as browsers do, and refuses what can't be converted.
  if (/[^\p{ASCII}]/u.test(value)) {
    try {
      value = new URL(`https://${value}`).hostname;
    } catch {
      return null;
    }
  }
  return hostName(value);
}

/**
 * The domains configured in each of `keys`, from `permissions.egress.get(...)`, each sorted and
 * without duplicates; other groups are ignored. A malformed answer throws.
 * @param {unknown} response
 * @param {string[]} keys
 * @returns {Record<string, string[]>}
 */
export function configuredGroups(response, keys) {
  const results = /** @type {{ results?: unknown }} */ (response ?? {}).results;
  if (!Array.isArray(results)) throw Error('Invalid egress answer');
  /** @type {Map<string, Set<string>>} */
  const found = new Map(keys.map((key) => [key, new Set()]));
  for (const result of results) {
    const domains = result && typeof result === 'object' ? found.get(result.key) : undefined;
    if (!domains) continue;
    if (!Array.isArray(result.configured)) throw Error('Invalid egress answer');
    for (const entry of result.configured) {
      const domain = hostName(entry?.domain);
      if (domain) domains.add(domain);
    }
  }
  return Object.fromEntries(keys.map((key) => [key, [...(found.get(key) ?? [])].sort()]));
}

/**
 * Every group in `keys`, read through all of `permissions.egress.get`'s pages (it may answer in
 * pages, with `lastEvaluatedKey` naming the next). More than 20 pages throws rather than showing
 * a partial list an approval could then overwrite.
 * @param {(payload: { keys: string[], nextPageToken?: string }) => Promise<unknown>} get
 * @param {string[]} keys
 */
export async function readGroups(get, keys) {
  /** @type {unknown[]} */
  const results = [];
  /** @type {string | undefined} */
  let next;
  for (let page = 0; page < 20; page++) {
    const answer = /** @type {{ results?: unknown, lastEvaluatedKey?: unknown }} */ (
      (await get(next ? { keys, nextPageToken: next } : { keys })) ?? {}
    );
    if (!Array.isArray(answer.results)) throw Error('Invalid egress answer');
    results.push(...answer.results);
    if (answer.lastEvaluatedKey === undefined || answer.lastEvaluatedKey === null)
      return configuredGroups({ results }, keys);
    if (typeof answer.lastEvaluatedKey !== 'string' || !answer.lastEvaluatedKey)
      throw Error('Invalid egress answer');
    next = answer.lastEvaluatedKey;
  }
  throw Error('Too many egress pages');
}

/** Every approved domain across the groups, sorted. @param {Record<string, string[]>} groups */
export const allDomains = (groups) => [...new Set(Object.values(groups).flat())].sort();

/**
 * The group holding `domain`, or null. @param {Record<string, string[]>} groups
 * @param {string} domain
 */
export const groupOf = (groups, domain) =>
  Object.keys(groups).find((key) => groups[key]?.includes(domain)) ?? null;

/**
 * A site's other spelling: `www.example.com` ↔ `example.com`, a different host to egress. Only a
 * `www.` host or a two-label domain has one; `blog.example.com` has none. Admin pages name it so
 * an administrator knows it needs its own approval.
 * @param {string} domain
 */
export function wwwPair(domain) {
  if (domain.startsWith('www.')) return hostName(domain.slice(4));
  return domain.split('.').length === 2 ? `www.${domain}` : null;
}

/**
 * Where approving `input` goes: the first of `keys` with room, and that group's full new list
 * (Atlassian asks the administrator about the new domain), or a reason it can't be approved.
 * @param {Record<string, string[]>} groups
 * @param {string[]} keys
 * @param {unknown} input
 * @returns {{ ok: true, domain: string, key: string, domains: string[] } | { ok: false, error: string }}
 */
export function withDomain(groups, keys, input) {
  const domain = domainFrom(input);
  if (!domain)
    return { ok: false, error: 'Enter a domain such as example.com, or paste an address on it.' };
  if (groupOf(groups, domain)) return { ok: false, error: `${domain} is already approved.` };
  const key = keys.find((k) => (groups[k] ?? []).length < maxDomains);
  if (!key)
    return {
      ok: false,
      error: `You can approve up to ${keys.length * maxDomains} domains. Remove one first.`,
    };
  return { ok: true, domain, key, domains: [...(groups[key] ?? []), domain].sort() };
}

/**
 * Approves `input` against the groups as they are now, not as a page loaded them: reads every
 * group, saves every group with the domain added, then reads again and reports what that read
 * shows. Another administrator's change since the page loaded is kept, a removed domain stays
 * removed, and a save that failed but took effect (or resolved without taking effect) is
 * reported by what is actually approved. `approved` is null when the second read failed.
 * A failed first read throws: nothing was saved.
 * @param {() => Promise<Record<string, string[]>>} read every group in `keys` (`readGroups`)
 * @param {(groups: Record<string, string[]>) => Promise<unknown>} save sends every group
 * @param {string[]} keys
 * @param {unknown} input
 * @returns {Promise<{ ok: false, error: string, groups: Record<string, string[]> } |
 *   { ok: true, domain: string, approved: boolean | null, groups: Record<string, string[]> | null }>}
 */
export async function approveDomain(read, save, keys, input) {
  const groups = await read();
  const next = withDomain(groups, keys, input);
  if (!next.ok) return { ok: false, error: next.error, groups };
  try {
    await save({ ...groups, [next.key]: next.domains });
  } catch {
    // Declined, or the answer was lost: the read below says which.
  }
  return { ok: true, domain: next.domain, ...(await settled(read, next.domain)) };
}

/**
 * Removes `domain` from whichever group holds it now, then reads again and reports what that
 * read shows (`removed` is null when it failed). A domain already gone counts as removed. A
 * failed first read throws: nothing was changed.
 * @param {() => Promise<Record<string, string[]>>} read
 * @param {(key: string, domain: string) => Promise<unknown>} remove `permissions.egress.deleteDomain`
 * @param {string} domain
 * @returns {Promise<{ removed: boolean | null, groups: Record<string, string[]> | null }>}
 */
export async function removeDomain(read, remove, domain) {
  const groups = await read();
  const key = groupOf(groups, domain);
  if (!key) return { removed: true, groups };
  try {
    await remove(key, domain);
  } catch {
    // The read below says whether it happened.
  }
  const after = await settled(read, domain);
  return { removed: after.approved === null ? null : !after.approved, groups: after.groups };
}

/**
 * The groups after a change, and whether `domain` is in them; both null when the read failed.
 * @param {() => Promise<Record<string, string[]>>} read
 * @param {string} domain
 */
async function settled(read, domain) {
  try {
    const groups = await read();
    return { approved: groupOf(groups, domain) !== null, groups };
  } catch {
    return { approved: null, groups: null };
  }
}

/**
 * Whether Forge's proxy refused a backend request because its domain isn't approved: HTTP 403
 * with a `forge-proxy-error` header. Nothing reached the remote server.
 * @param {{ status: number, headers: { get(name: string): string | null } }} response
 */
export const proxyRefused = (response) =>
  response.status === 403 && Boolean(response.headers.get('forge-proxy-error'));
