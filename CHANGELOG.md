# Changelog

User-facing changes in each released version of RSS Feed Macro for Confluence.

## 1.0.0

- The **RSS Feed** macro shows the latest items of an RSS 2.0, RSS 1.0 or Atom feed on a page: 1 to 50 items, as a list with excerpts or one line each, optionally only those in chosen categories, with dates or how long ago and the authors.
- Confluence administrators approve the domains feeds may come from, up to 100, by pasting a feed's address or typing its domain, under **Confluence administration → Apps → RSS Feed Macro**.
- After a successful read, views use the app's copy for an hour. When a read fails, the page shows the last copy, up to 7 days old, with its age and the reason, and the app tries again after a few minutes (or the wait the feed asks for, up to an hour).
- Feeds that redirect to another domain are followed, up to five hops, when every domain is approved; otherwise the macro names the redirect and the domain to approve.
