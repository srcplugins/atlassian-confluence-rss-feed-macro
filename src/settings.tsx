// Confluence administration → Apps → RSS Feed Macro: the domains feeds may come from, in up to ten
// Forge egress groups of ten. Approving reads the groups afresh, adds the exact host to the first
// group with room and saves every group; Atlassian asks the administrator to confirm it. Removing
// deletes it from the group holding it now. Each notice reports what a read after the change
// shows, never whether the call resolved. www.example.com and example.com are different hosts:
// the page says so rather than guessing.
import React, { useEffect, useRef, useState } from 'react';
import ForgeReconciler, {
  Box,
  DynamicTable,
  EmptyState,
  ErrorMessage,
  Heading,
  HelperMessage,
  Inline,
  Label,
  LoadingButton,
  Lozenge,
  SectionMessage,
  Spinner,
  Stack,
  Text,
  Textfield,
  xcss,
} from '@forge/react';
import { permissions } from '@forge/bridge';
import {
  allDomains,
  approveDomain,
  domainFrom,
  groupOf,
  maxDomains,
  readGroups,
  removeDomain,
  withDomain,
  wwwPair,
} from './shared/egress-domains.mjs';

const keys = ['feeds', ...Array.from({ length: 9 }, (_, i) => `feeds-${i + 2}`)];
const limit = keys.length * maxDomains;
const description = 'Feed domains the RSS Feed macro may read';
const backend = 'FETCH_BACKEND_SIDE' as never;
const full = `You can approve up to ${limit} domains. Remove one first, or reload the page if another administrator removed one.`;
const unchecked = (domain: string) =>
  `Couldn't check whether ${domain} changed. Reload the page to see the approved domains.`;

const panel = xcss({
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'radius.large',
  padding: 'space.200',
});
const grow = xcss({ flexGrow: 1 });

/** `refusal`: the value pressed, refused before anything was sent; editing the field dismisses it. */
type Notice = { appearance: 'success' | 'error'; text: string; refusal?: string } | null;
type Groups = Record<string, string[]>;
const filled = (groups: Groups | null) => (groups ? allDomains(groups).length >= limit : false);
/** Whether the domain `input` names is already approved in `groups`. */
const approvedIn = (groups: Groups, input: string) => {
  const domain = domainFrom(input);
  return domain !== null && groupOf(groups, domain) !== null;
};

const read = () => readGroups((payload) => permissions.egress.get(payload), keys);
const save = (groups: Groups) =>
  // Every group, so the result is right whether Forge replaces the named groups or all.
  permissions.egress.set({
    egresses: keys
      .filter((key) => groups[key]?.length)
      .map((key) => ({
        key,
        description,
        configured: (groups[key] ?? []).map((domain) => ({ domain, type: [backend] })),
      })),
  });

function Admin() {
  const [groups, setGroups] = useState<Groups | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [draft, setDraft] = useState('');
  /** The pressed button's key while its change runs: it shows as loading, the others disabled. */
  const [pressed, setPressed] = useState<string | null>(null);
  const running = useRef(false);
  const [notice, setNotice] = useState<Notice>(null);
  /** The domain field on the page and the text it started with: a new one, by its key, per `fill`. */
  const [field, setField] = useState({ key: 0, text: '', autoFocus: false });
  /**
   * What each domain field shows, by its key, and whether the latest has the focus. A press can come
   * before the last key's render reaches the page, whose Approve domain button is then an older
   * render's: it approves what the field rendered with it shows, never an older text.
   */
  const onPage = useRef({ texts: [''], focused: false });

  useEffect(() => {
    read().then(
      (value) => setGroups(value),
      () => setLoadFailed(true),
    );
  }, []);

  /** Runs one change at a time; `work` returns the notice and the groups read after it. */
  async function change(
    key: string,
    work: () => Promise<{ notice: Notice; groups: Groups | null }>,
  ) {
    if (running.current) return;
    running.current = true;
    setPressed(key);
    setNotice(null);
    try {
      const outcome = await work();
      setNotice(outcome.notice);
      if (outcome.groups) setGroups(outcome.groups);
    } catch {
      // The first read failed: nothing was sent.
      setNotice({
        appearance: 'error',
        text: "Couldn't read the approved domains, so nothing changed. Try again.",
      });
    }
    running.current = false;
    setPressed(null);
  }

  /**
   * Puts a new domain field on the page, with this text, when the text or the focus has to change:
   * `focus` when the pressed button goes or ends disabled. Focus already in the field stays there.
   */
  function fill(text: string, focus: boolean) {
    const { texts, focused } = onPage.current;
    if (text === texts.at(-1) && (focused || !focus)) return;
    onPage.current = { texts: [...texts, text], focused: false };
    setDraft(text);
    setField({ key: texts.length, text, autoFocus: focus || focused });
  }
  const shown = () => onPage.current.texts.at(-1) ?? '';
  /** Whether this render's domain field is still the one on the page, not since replaced. */
  const latest = () => field.key === onPage.current.texts.length - 1;

  function approve() {
    const value = onPage.current.texts[field.key] ?? '';
    void change('approve', async () => {
      const result = await approveDomain(
        read,
        (next) => {
          // Atlassian's dialog must name the domain the field shows: nothing is sent for an older one.
          if (shown() !== value) throw Error('Edited since Approve was pressed');
          return save(next);
        },
        keys,
        value,
      );
      // An approved text goes, unless it was edited meanwhile. At the limit Approve domain is
      // disabled, so focus can't stay on it.
      const done = result.ok && result.approved && shown() === value;
      fill(done ? '' : shown(), filled(result.groups));
      if (!result.ok)
        return {
          notice: {
            appearance: 'error',
            // Full now: the same reason as the hint under the field, unless the domain is in it.
            text: filled(result.groups) && !approvedIn(result.groups, value) ? full : result.error,
            refusal: value,
          },
          groups: result.groups,
        };
      const text =
        result.approved === null
          ? unchecked(result.domain)
          : result.approved
            ? `Approved ${result.domain}.`
            : `${result.domain} wasn't approved. Try again.`;
      return {
        notice: { appearance: result.approved ? 'success' : 'error', text },
        groups: result.groups,
      };
    });
  }

  function remove(domain: string) {
    void change(`remove:${domain}`, async () => {
      const result = await removeDomain(
        read,
        (key, name) => permissions.egress.deleteDomain({ key, domain: name, type: backend }),
        domain,
      );
      // The pressed button goes with its row.
      if (result.removed) fill(shown(), true);
      const text =
        result.removed === null
          ? unchecked(domain)
          : result.removed
            ? `Removed ${domain}. Macros stop reading it now; pages can show items already read from it for up to an hour.`
            : `${domain} wasn't removed. Try again.`;
      return {
        notice: { appearance: result.removed ? 'success' : 'error', text },
        groups: result.groups,
      };
    });
  }

  const domains = groups ? allDomains(groups) : [];
  const preview = groups && draft.trim() ? withDomain(groups, keys, draft) : null;
  const other = preview?.ok ? wwwPair(preview.domain) : null;
  /** Why the field's value is refused: as typed, or as pressed (an empty field has no preview). */
  const refused =
    preview && !preview.ok ? preview.error : notice?.refusal === draft ? notice.text : null;
  const hint =
    domains.length >= limit ? (
      <ErrorMessage>{full}</ErrorMessage>
    ) : refused ? (
      <ErrorMessage>{refused}</ErrorMessage>
    ) : !preview?.ok ? (
      <HelperMessage>
        Paste the feed address, or type its domain, such as blog.example.com.
      </HelperMessage>
    ) : (
      <HelperMessage>
        {`Will approve ${preview.domain} only.` +
          (other && !domains.includes(other)
            ? ` ${other} is a different domain: approve it too if feeds use it.`
            : '')}
      </HelperMessage>
    );

  return (
    <Stack space="space.300">
      <Stack space="space.100">
        <Heading as="h2">Approved feed domains</Heading>
        <Text>
          RSS Feed macros on this site read feeds only from the domains approved here. Atlassian
          asks you to confirm each new domain. When you remove one, macros stop reading it, though
          pages can show items already read from it for up to an hour.
        </Text>
      </Stack>
      {notice ? (
        <SectionMessage appearance={notice.appearance}>
          <Text>{notice.text}</Text>
        </SectionMessage>
      ) : null}
      {loadFailed ? (
        <SectionMessage appearance="error" title="Couldn't read the approved domains">
          <Text>Reload the page to try again.</Text>
        </SectionMessage>
      ) : groups === null ? (
        <Spinner label="Loading approved domains" />
      ) : (
        <>
          <Box xcss={panel}>
            <Stack space="space.100">
              <Label labelFor="domain">Domain to approve</Label>
              <Inline space="space.100" alignBlock="start">
                <Box xcss={grow}>
                  {/*
                    No `value`: UI Kit puts a field that has one back to its last rendered text after
                    each key, until the next render crosses the bridge, so a key pressed meanwhile
                    would lose letters. `defaultValue` is only the text a field starts with.
                  */}
                  <Textfield
                    key={`domain-${field.key}`}
                    id="domain"
                    name="domain"
                    placeholder="https://blog.example.com/feed.xml"
                    autoFocus={field.autoFocus}
                    isInvalid={refused !== null}
                    defaultValue={field.text}
                    // Events of a field since replaced say nothing about the one now on the page.
                    onFocus={() => {
                      if (latest()) onPage.current.focused = true;
                    }}
                    onBlur={() => {
                      if (latest()) onPage.current.focused = false;
                    }}
                    onChange={(e) => {
                      onPage.current.texts[field.key] = e.target.value;
                      if (!latest()) return;
                      setDraft(e.target.value);
                      // The field's own hint now says what it will do. A change's outcome stays:
                      // an unchecked one means the list on screen may be out of date.
                      if (notice?.refusal !== undefined) setNotice(null);
                    }}
                  />
                </Box>
                <LoadingButton
                  appearance="primary"
                  isLoading={pressed === 'approve'}
                  isDisabled={
                    (pressed !== null && pressed !== 'approve') || domains.length >= limit
                  }
                  onClick={approve}
                >
                  Approve domain
                </LoadingButton>
              </Inline>
              {hint}
            </Stack>
          </Box>
          <SectionMessage
            appearance="information"
            title="Approve the domain exactly as it appears in the feed address"
          >
            <Stack space="space.100">
              <Text>
                www.example.com and example.com are different domains, and so are blog.example.com
                and news.example.com. For https://www.example.com/feed.xml, approve www.example.com.
              </Text>
              <Text>
                Some sites redirect one spelling to the other. If a macro asks for the other one,
                approve it too.
              </Text>
            </Stack>
          </SectionMessage>
          <Stack space="space.100">
            <Inline spread="space-between" alignBlock="center">
              <Heading as="h3">Domains</Heading>
              <Lozenge appearance={domains.length >= limit ? 'moved' : 'default'}>
                {`${domains.length} of ${limit} used`}
              </Lozenge>
            </Inline>
            {domains.length ? (
              <DynamicTable
                label="Approved feed domains"
                head={{
                  cells: [
                    { key: 'domain', content: 'Domain' },
                    { key: 'actions', content: 'Action' },
                  ],
                }}
                rows={domains.map((domain) => ({
                  key: domain,
                  cells: [
                    { key: 'domain', content: domain },
                    {
                      key: 'actions',
                      content: (
                        <Inline alignInline="end">
                          <LoadingButton
                            appearance="subtle"
                            isLoading={pressed === `remove:${domain}`}
                            isDisabled={pressed !== null && pressed !== `remove:${domain}`}
                            onClick={() => remove(domain)}
                          >
                            {`Remove ${domain}`}
                          </LoadingButton>
                        </Inline>
                      ),
                    },
                  ],
                }))}
                rowsPerPage={25}
              />
            ) : (
              <EmptyState
                header="No domains approved yet"
                description="Macros can't show any feed until one is. Paste a feed's address above to start."
              />
            )}
          </Stack>
        </>
      )}
    </Stack>
  );
}

ForgeReconciler.render(<Admin />);
