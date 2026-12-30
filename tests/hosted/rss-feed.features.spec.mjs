// Hosted journeys for RSS Feed Macro: marked pages in the fixture space (or the administrator's own
// personal space) hold the macro, and the journeys read what it shows as the administrator. The
// settings journey removes blog.github.com and approves it again (the app's own setting on the owned
// acceptance site); xkcd.com never is approved.
import { randomUUID } from 'node:crypto';
import { FixtureRun, isRunMarker, markers } from '@srcplugins/atlassian-forge-test-framework/core';
import {
  test,
  expect,
  confluenceTarget,
  findSpace,
  installation,
  journalFile,
  pageAdapter,
  personalSpace,
} from '@srcplugins/atlassian-forge-test-framework/confluence';

const app = 'rss-feed-macro';
const approved = 'https://blog.github.com/feed/';
const unapproved = 'https://xkcd.com/atom.xml';

function macroAdf(config) {
  const { appId, environmentId } = installation(app);
  const key = `${appId}/${environmentId}/static/rss-feed`;
  return {
    type: 'doc',
    version: 1,
    content: [
      { type: 'paragraph', content: [{ type: 'text', text: 'Synthetic data only.' }] },
      {
        type: 'extension',
        attrs: {
          extensionType: 'com.atlassian.ecosystem',
          extensionKey: key,
          parameters: {
            localId: randomUUID(),
            extensionId: `ari:cloud:ecosystem::extension/${key}`,
            extensionTitle: 'RSS Feed',
            guestParams: config,
          },
          layout: 'default',
          localId: randomUUID(),
        },
      },
    ],
  };
}

function macroPages(call, space, runId) {
  const base = pageAdapter(call, space, runId);
  return {
    ...base,
    async create(expected) {
      if (
        !isRunMarker(expected?.marker, runId) ||
        !expected.title.startsWith(`${expected.marker} `)
      )
        throw Error('Unmarked page fixture.');
      const { status, body } = await call('/wiki/api/v2/pages', 'POST', {
        spaceId: space.id,
        status: 'current',
        title: expected.title,
        body: {
          representation: 'atlas_doc_format',
          value: JSON.stringify(macroAdf(expected.config)),
        },
      });
      if (status < 200 || status > 299)
        throw Object.assign(Error(`Page create refused (HTTP ${status}).`), {
          definitiveRejection: [400, 401, 403, 404, 409].includes(status),
        });
      return { id: body?.id };
    },
  };
}

const openPage = (page, spaceKey, id) =>
  page.goto(`${confluenceTarget().site}/wiki/spaces/${spaceKey}/pages/${id}`, {
    waitUntil: 'domcontentloaded',
  });

/**
 * Marked pages holding the macro, removed after the journey: in the fixture space, or with
 * `personal` in the administrator's own personal space, which Confluence creates unmarked, so
 * only the run's marked pages are written there.
 */
async function withPages(confluence, configs, journey, { personal = false } = {}) {
  const runId = randomUUID();
  const space = personal ? await personalSpace(confluence) : await findSpace(confluence, app);
  if (!space) throw Error('Fixture space missing: run forge-test prepare.');
  const run = FixtureRun.create({
    app,
    site: confluenceTarget().host,
    projectId: space.id,
    save: journalFile(runId).save,
    adapters: { macroPage: macroPages(confluence, space, runId) },
    runId,
  });
  try {
    const ids = [];
    for (const [i, [name, config]] of configs.entries()) {
      const marker = markers.runMarker(runId, i + 1);
      ids.push((await run.create('macroPage', { marker, title: `${marker} ${name}`, config })).id);
    }
    await journey(space.key, ids);
  } finally {
    await run.cleanup();
  }
}

/** The macro's items: list entries linking to the approved feed's site. */
const feedItems = (page) =>
  page.getByRole('listitem').filter({ has: page.locator('a[href^="https://blog.github.com/"]') });
const relativeDate = /\bago\b|yesterday|last (week|month|year)/;

test.describe.configure({ mode: 'serial' });

/**
 * Types into the emptied domain field as an administrator does, and checks the field kept every
 * key and the focus. Typed once, with a 40 ms key delay on a page slowed 30 times: when the field
 * had a `value`, it lost letters there in every try.
 */
async function typeFast(page, input, text) {
  await input.click();
  await expect(input).toHaveValue('');
  const devtools = await page.context().newCDPSession(page);
  await devtools.send('Emulation.setCPUThrottlingRate', { rate: 30 });
  try {
    // On a slowed page a slower machine needs longer than one action's usual limit for every key.
    await input.pressSequentially(text, { delay: 40, timeout: 90_000 });
  } finally {
    await devtools.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    await devtools.detach();
  }
  // Read once the last key's round trip has settled: right after typing, a late write isn't in yet.
  await page.waitForTimeout(500);
  expect(await input.inputValue(), 'the field holds every key typed').toBe(text);
  await expect(input).toBeFocused();
}

test('RSS-04: the settings page removes a feed domain, and approves it from an address typed fast', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const { appId, environmentId } = installation(app);
  await page.goto(
    `${confluenceTarget().site}/wiki/admin/forge/apps/${appId}/${environmentId}/rss-feed-settings`,
    { waitUntil: 'domcontentloaded' },
  );
  await expect(page.getByRole('heading', { name: 'Approved feed domains' })).toBeVisible({
    timeout: 60_000,
  });
  const approve = page.getByRole('button', { name: 'Approve domain', exact: true });
  await expect(approve).toBeEnabled({ timeout: 30_000 });
  const remove = page.getByRole('button', { name: 'Remove blog.github.com', exact: true });
  const input = page.getByLabel('Domain to approve', { exact: true });
  await expect(page.getByText(/\d+ of 100 used/)).toBeVisible();
  // Removed first, so every run approves it again below. A run that stops in between leaves it
  // missing, and the next run approves it.
  if (await remove.count()) {
    await remove.click();
    await expect(page.getByText('Removed blog.github.com.', { exact: false })).toBeVisible({
      timeout: 30_000,
    });
    await expect(remove).toBeHidden();
    await expect(input).toBeFocused();
  }
  // A feed's address approves its host.
  await typeFast(page, input, approved);
  await expect(
    page.getByText('Will approve blog.github.com only.', { exact: false }),
  ).toBeVisible();
  await approve.click();
  // Atlassian asks the administrator to confirm a new egress domain, and names it.
  // A new site can show its own dialog too, so the prompt is the one with a confirming button.
  const prompt = page
    .getByRole('dialog')
    .filter({ has: page.getByRole('button', { name: /allow|approve|confirm/i }) })
    .first();
  await expect(prompt.getByText('blog.github.com', { exact: false }).first()).toBeVisible({
    timeout: 30_000,
  });
  // The press took the removal's notice from above the field; the text stays.
  await expect(input).toHaveValue(approved);
  await prompt
    .getByRole('button', { name: /allow|approve|confirm/i })
    .last()
    .click();
  await expect(page.getByText('Approved blog.github.com.', { exact: true })).toBeVisible({
    timeout: 30_000,
  });
  await expect(remove).toBeVisible();
  await expect(input).toHaveValue('');
});

test('RSS-01: an approved feed shows its latest items, then again from the cache', async ({
  page,
  confluence,
}) => {
  test.setTimeout(300_000);
  await withPages(
    confluence,
    [
      ['list', { feedUrl: approved, count: '3' }],
      [
        'compact',
        {
          feedUrl: approved,
          count: '2',
          excerpts: 'hide',
          layout: 'compact',
          feedTitle: 'hide',
          dates: 'relative',
        },
      ],
    ],
    async (spaceKey, [list, compact]) => {
      const items = page.locator('a[href^="https://blog.github.com/"]');
      // The first view reads the feed; the second is served from the app's cache.
      for (let view = 0; view < 2; view += 1) {
        await openPage(page, spaceKey, list);
        const title = page.getByRole('heading', { name: /GitHub Blog/i });
        await expect(title).toBeVisible({ timeout: 90_000 });
        // The feed title links to the site, then one link per item.
        await expect(title.getByRole('link')).toHaveCount(1);
        await expect(items).toHaveCount(4, { timeout: 30_000 });
        await expect(page.getByText(/Couldn't refresh/)).toHaveCount(0);
      }
      // Title hidden, dates as how long ago.
      await openPage(page, spaceKey, compact);
      await expect(items).toHaveCount(2, { timeout: 90_000 });
      await expect(page.getByRole('heading', { name: /GitHub Blog/i })).toHaveCount(0);
      await expect(
        page.getByText(/\bago\b|yesterday|last (week|month|year)/).first(),
      ).toBeVisible();
    },
  );
});

test('RSS-03: a feed on a domain nobody approved asks for approval', async ({
  page,
  confluence,
}) => {
  test.setTimeout(300_000);
  await withPages(confluence, [['unapproved', { feedUrl: unapproved }]], async (spaceKey, [id]) => {
    await openPage(page, spaceKey, id);
    await expect(
      page.getByText(
        'Ask a Confluence administrator to approve xkcd.com under Confluence administration → Apps → RSS Feed Macro.',
      ),
    ).toBeVisible({ timeout: 90_000 });
    await expect(page.locator('a[href^="https://xkcd.com/"]')).toHaveCount(0);
  });
});

test("RSS-05: the macro shows an approved feed in the administrator's personal space", async ({
  page,
  confluence,
}) => {
  test.setTimeout(300_000);
  await withPages(
    confluence,
    [['personal', { feedUrl: approved, count: '2' }]],
    async (spaceKey, [id]) => {
      expect(spaceKey).toMatch(/^~/);
      await openPage(page, spaceKey, id);
      const title = page.getByRole('heading', { name: /GitHub Blog/i });
      await expect(title).toBeVisible({ timeout: 90_000 });
      // The feed title's link, then one link per item.
      await expect(page.locator('a[href^="https://blog.github.com/"]')).toHaveCount(3, {
        timeout: 30_000,
      });
    },
    { personal: true },
  );
});

test('RSS-06: options chosen in the macro panel are saved as values and shape the feed', async ({
  page,
  confluence,
}) => {
  test.setTimeout(300_000);
  await withPages(
    confluence,
    [['panel', { feedUrl: approved, count: '3' }]],
    async (spaceKey, [id]) => {
      await page.goto(`${confluenceTarget().site}/wiki/spaces/${spaceKey}/pages/edit-v2/${id}`, {
        waitUntil: 'domcontentloaded',
      });
      // Select the macro by its label (its content holds links), then open its options.
      const label = page.getByText('RSS Feed', { exact: true }).first();
      await expect(label).toBeVisible({ timeout: 90_000 });
      // The macro's toolbar can miss a click made while the editor is still settling: select it
      // again until its Edit button opens the panel.
      const dates = page.getByRole('combobox', { name: 'Dates' });
      await expect(async () => {
        await label.click();
        await page
          .getByRole('button', { name: /^edit$/i })
          .first()
          .click({ timeout: 10_000 });
        await expect(dates).toBeVisible({ timeout: 20_000 });
      }).toPass({ timeout: 120_000 });
      await dates.click();
      await page.getByRole('option', { name: 'Relative, such as 3 hours ago' }).click();
      await page.getByRole('combobox', { name: 'Layout' }).click();
      await page.getByRole('option', { name: /^Compact/ }).click();
      const count = page.getByRole('textbox', { name: 'Items to show, 1 to 50' });
      await count.fill('2');
      // The panel applies a typed value when the field loses focus; the editor's preview isn't
      // checked (it can lag the panel), the stored options and the published view are.
      await count.press('Tab');
      await page.getByRole('button', { name: 'Update', exact: true }).click();
      await page.waitForURL((u) => !String(u).includes('/edit-v2/'), { timeout: 60_000 });

      // What Confluence stored: every option as a plain string, the chosen ones as chosen.
      const { status, body } = await confluence(
        `/wiki/api/v2/pages/${id}?body-format=atlas_doc_format`,
      );
      expect(status).toBe(200);
      const adf = JSON.parse(body.body.atlas_doc_format.value);
      const params = adf.content.find((node) => node.type === 'extension')?.attrs?.parameters;
      expect(params?.guestParams).toMatchObject({
        feedUrl: approved,
        count: '2',
        dates: 'relative',
        layout: 'compact',
      });
      for (const value of Object.values(params.guestParams)) expect(typeof value).toBe('string');

      await openPage(page, spaceKey, id);
      await expect(page.getByRole('heading', { name: /GitHub Blog/i })).toBeVisible({
        timeout: 90_000,
      });
      await expect(page.locator('a[href^="https://blog.github.com/"]')).toHaveCount(3, {
        timeout: 30_000,
      });
      await expect(feedItems(page)).toHaveCount(2);
      await expect(feedItems(page).first()).toContainText(relativeDate);
    },
  );
});
