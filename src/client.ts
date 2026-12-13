// Reads the `feed` resolver's answer: the macro renders only values of the expected shape.
import { isRecord, isText, unwrapResponse } from './shared/response.mjs';

export interface Item {
  title: string;
  link: string | null;
  date: string | null;
  excerpt: string;
  author: string | null;
  categories: string[];
}
export interface FeedView {
  title: string;
  link: string | null;
  items: Item[];
  fetchedAt: number;
  refreshFailed: string | null;
}

const isLink = (value: unknown): value is string | null =>
  value === null || (isText(value, 4096) && /^https?:\/\//.test(value));
const isDate = (value: unknown): value is string | null =>
  value === null || (isText(value, 40) && !Number.isNaN(Date.parse(value)));

function readItem(value: unknown): Item {
  if (
    !isRecord(value) ||
    !isText(value.title, 400) ||
    !isLink(value.link) ||
    !isDate(value.date) ||
    !isText(value.excerpt, 400) ||
    !(value.author === null || isText(value.author, 100)) ||
    !Array.isArray(value.categories) ||
    value.categories.length > 10 ||
    !value.categories.every((c) => isText(c, 100))
  )
    throw Error('Invalid response');
  return {
    title: value.title,
    link: value.link,
    date: value.date,
    excerpt: value.excerpt,
    author: value.author,
    categories: value.categories as string[],
  };
}

/** The feed the resolver read. A refusal throws its public message; a malformed answer throws. */
export function readFeed(response: unknown): FeedView {
  const value = unwrapResponse(response);
  if (
    !isRecord(value) ||
    !isText(value.title, 400) ||
    !isLink(value.link) ||
    !Array.isArray(value.items) ||
    typeof value.fetchedAt !== 'number' ||
    !(value.refreshFailed === null || isText(value.refreshFailed, 500))
  )
    throw Error('Invalid response');
  return {
    title: value.title,
    link: value.link,
    items: value.items.map(readItem),
    fetchedAt: value.fetchedAt,
    refreshFailed: value.refreshFailed,
  };
}
