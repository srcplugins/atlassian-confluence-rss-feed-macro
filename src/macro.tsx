// The RSS Feed macro: the feed's latest items, from the `feed` resolver. Its options (the classic
// config panel) are the feed URL, how many items, a category filter, the feed title, excerpts,
// dates, authors and the layout.
import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Heading,
  Inline,
  Label,
  Link,
  List,
  ListItem,
  SectionMessage,
  Select,
  Spinner,
  Stack,
  Text,
  Textfield,
  useConfig,
  useProductContext,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import { PublicResponseError } from './shared/response.mjs';
import { readFeed, type FeedView, type Item } from './client';

const maxCount = 50;
const defaultCount = 5;
const choices = <T extends string>(...pairs: Array<[T, string]>) =>
  pairs.map(([value, label]) => ({ label, value }));
const titleChoices = choices(['show', 'Show, linked to the site'], ['hide', 'Hide']);
const excerptChoices = choices(['show', 'Show'], ['hide', 'Hide']);
const dateChoices = choices(
  ['date', 'Date, such as 30 Nov 2026'],
  ['relative', 'Relative, such as 3 hours ago'],
  ['hide', 'Hide'],
);
const authorChoices = choices(['hide', 'Hide'], ['show', 'Show']);
const layouts = choices(
  ['list', 'List: title, date and excerpt'],
  ['compact', 'Compact: title and date on one line'],
);

function Config() {
  return (
    <>
      <Label labelFor="feedUrl">Feed URL</Label>
      <Textfield id="feedUrl" name="feedUrl" placeholder="https://example.com/feed.xml" />
      <Label labelFor="count">Items to show, 1 to 50</Label>
      <Textfield id="count" name="count" placeholder={String(defaultCount)} />
      <Label labelFor="categories">
        Only items in these categories, separated by commas (empty shows all)
      </Label>
      <Textfield id="categories" name="categories" placeholder="Release, Security" />
      <Label labelFor="feedTitle">Feed title</Label>
      <Select
        inputId="feedTitle"
        name="feedTitle"
        options={titleChoices}
        defaultValue={titleChoices[0]}
      />
      <Label labelFor="excerpts">Excerpts</Label>
      <Select
        inputId="excerpts"
        name="excerpts"
        options={excerptChoices}
        defaultValue={excerptChoices[0]}
      />
      <Label labelFor="dates">Dates</Label>
      <Select inputId="dates" name="dates" options={dateChoices} defaultValue={dateChoices[0]} />
      <Label labelFor="authors">Authors</Label>
      <Select
        inputId="authors"
        name="authors"
        options={authorChoices}
        defaultValue={authorChoices[0]}
      />
      <Label labelFor="layout">Layout</Label>
      <Select inputId="layout" name="layout" options={layouts} defaultValue={layouts[0]} />
    </>
  );
}

/** A saved option: the classic panel saves each field, a Select's choice included, as a string. */
const option = (value: unknown): string => (typeof value === 'string' ? value : '');

/** Items to show: a whole number from 1 to 50; above 50 shows 50, anything else the default. */
function itemCount(value: unknown): number {
  const raw = option(value).trim();
  if (!/^\d+$/.test(raw)) return defaultCount;
  const count = Number(raw);
  return count < 1 ? defaultCount : Math.min(count, maxCount);
}

function settings(config: Record<string, unknown> | undefined) {
  const dates = option(config?.dates);
  return {
    url: option(config?.feedUrl).trim(),
    count: itemCount(config?.count),
    categories: [
      ...new Set(
        option(config?.categories)
          .split(',')
          .map((c) => c.trim())
          .filter(Boolean),
      ),
    ],
    showTitle: option(config?.feedTitle) !== 'hide',
    excerpts: option(config?.excerpts) !== 'hide',
    dates: dates === 'relative' || dates === 'hide' ? dates : 'date',
    authors: option(config?.authors) === 'show',
    compact: option(config?.layout) === 'compact',
  } as const;
}

function age(ms: number) {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'}`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} hour${hours === 1 ? '' : 's'}`;
  const days = Math.round(hours / 24);
  return `${days} days`;
}

/**
 * How long ago (or ahead), in the reader's language: "now", "3 hours ago", "yesterday", "last
 * year". Each unit is used only while its rounded count stays below the next unit's size.
 */
function relative(iso: string, locale: string, now: number): string {
  let format: Intl.RelativeTimeFormat;
  try {
    format = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  } catch {
    format = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
  }
  const seconds = (new Date(iso).getTime() - now) / 1000;
  const days = seconds / 86400;
  const steps: Array<[Intl.RelativeTimeFormatUnit, number, number]> = [
    ['minute', seconds / 60, 60],
    ['hour', seconds / 3600, 24],
    ['day', days, 7],
    ['week', days / 7, 5],
    ['month', days / 30.44, 12],
  ];
  if (Math.abs(seconds) < 60) return format.format(0, 'second');
  for (const [unit, value, next] of steps)
    if (Math.abs(Math.round(value)) < next && !(unit === 'week' && Math.abs(days) >= 30))
      return format.format(Math.round(value), unit);
  return format.format(Math.round(days / 365.25) || Math.sign(days), 'year');
}

function ItemView({
  item,
  excerpts,
  compact,
  authors,
  format,
}: {
  item: Item;
  excerpts: boolean;
  compact: boolean;
  authors: boolean;
  format: ((iso: string) => string) | null;
}) {
  const title = item.link ? (
    <Link href={item.link} openNewTab>
      {item.title}
    </Link>
  ) : (
    <Text>{item.title}</Text>
  );
  const meta = [
    item.date && format ? format(item.date) : null,
    authors && item.author ? `by ${item.author}` : null,
  ].filter(Boolean);
  const line = meta.length ? <Text color="color.text.subtle">{meta.join(' · ')}</Text> : null;
  if (compact)
    return (
      <Inline space="space.100" alignBlock="baseline">
        {title}
        {line}
      </Inline>
    );
  return (
    <Stack space="space.050">
      {title}
      {line}
      {excerpts && item.excerpt ? <Text>{item.excerpt}</Text> : null}
    </Stack>
  );
}

type State =
  { loading: true } | { loading: false; feed: FeedView } | { loading: false; error: string };

function App() {
  const context = useProductContext();
  // useConfig follows edits to the options; the product context has them from the first render.
  const config = (useConfig() ??
    (context?.extension as { config?: unknown } | undefined)?.config) as
    Record<string, unknown> | undefined;
  const { url, count, categories, showTitle, excerpts, dates, authors, compact } = settings(config);
  const [state, setState] = useState<State>({ loading: true });

  useEffect(() => {
    if (!url) return;
    let current = true;
    setState({ loading: true });
    invoke('feed', { url })
      .then((response) => readFeed(response))
      .then(
        (feed) => current && setState({ loading: false, feed }),
        (error: unknown) =>
          current &&
          setState({
            loading: false,
            error:
              error instanceof PublicResponseError
                ? error.message
                : "The feed couldn't be loaded. Reload the page to try again.",
          }),
      );
    return () => {
      current = false;
    };
  }, [url]);

  if (!context) return <Spinner label="Loading feed" />;
  if (!url) return <Text>Edit the macro and enter a feed URL.</Text>;
  if (state.loading) return <Spinner label="Loading feed" />;
  if ('error' in state)
    return (
      <SectionMessage appearance="warning">
        <Text>{state.error}</Text>
      </SectionMessage>
    );
  const { feed } = state;
  const locale = (context?.locale ?? 'en-US').replace('_', '-');
  const absolute = (iso: string) => {
    try {
      return new Date(iso).toLocaleDateString(locale, {
        dateStyle: 'medium',
        ...(context?.timezone ? { timeZone: context.timezone } : {}),
      } as Intl.DateTimeFormatOptions);
    } catch {
      return new Date(iso).toISOString().slice(0, 10);
    }
  };
  const now = Date.now();
  const format =
    dates === 'hide'
      ? null
      : dates === 'relative'
        ? (iso: string) => relative(iso, locale, now)
        : absolute;
  const wanted = new Set(categories.map((c) => c.toLowerCase()));
  const shown = (
    wanted.size
      ? feed.items.filter((item) => item.categories.some((c) => wanted.has(c.toLowerCase())))
      : feed.items
  ).slice(0, count);
  return (
    <Stack space="space.150">
      {showTitle && feed.title ? (
        <Heading as="h3">
          {feed.link ? (
            <Link href={feed.link} openNewTab>
              {feed.title}
            </Link>
          ) : (
            feed.title
          )}
        </Heading>
      ) : null}
      {feed.refreshFailed ? (
        <SectionMessage appearance="warning">
          <Text>{`Couldn't refresh; showing items from ${age(now - feed.fetchedAt)} ago. ${feed.refreshFailed}`}</Text>
        </SectionMessage>
      ) : null}
      {shown.length ? (
        <List type="unordered">
          {shown.map((item, index) => (
            <ListItem key={index}>
              <ItemView
                item={item}
                excerpts={excerpts}
                compact={compact}
                authors={authors}
                format={format}
              />
            </ListItem>
          ))}
        </List>
      ) : feed.items.length ? (
        <Text>{`No recent items in ${categories.join(', ')}.`}</Text>
      ) : (
        <Text>This feed has no items.</Text>
      )}
    </Stack>
  );
}

ForgeReconciler.render(<App />);
ForgeReconciler.addConfig(<Config />);
