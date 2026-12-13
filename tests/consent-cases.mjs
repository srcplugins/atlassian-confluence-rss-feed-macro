// Inputs for the shared needs-consent contract (tests/consent.test.mjs). The macro makes no
// Atlassian request as the user: it fetches the feed's own URL and caches it in app storage.
export const exempt = {
  feed: "Fetches only the external feed URL (api.fetch) and reads and writes the app's cache.",
};
