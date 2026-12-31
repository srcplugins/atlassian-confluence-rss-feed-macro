# Changelog

User-facing changes in each released version of RSS Feed Macro for Confluence.

## 1.0.1 (unreleased)

- Documentation: the README links the Atlassian Marketplace listing and the demo video.
- Documentation: the README says a token in a feed address's query string is sent to the feed's server and kept with the macro's options and the app's copy of the feed, that a feed is asked whether it changed only when it supports that, what is kept for a feed that has never been read successfully, and that Forge keeps the stored feed copies for 28 days after an uninstall without restoring them on reinstall.
- Approved feed domains page: a "Couldn't check" notice stays while you type, so you know the list may be out of date; a refused domain is marked on the field with the reason under it; after the approval that fills the list, focus moves to the domain field, and the hint says to remove a domain first, or reload the page if another administrator removed one.
- Approved feed domains page: the domain field no longer loses letters typed fast on a slow page, and **Approve domain** approves the domain the field shows.

## 1.0.0

- The **RSS Feed** macro shows the latest items of an RSS 2.0, RSS 1.0 or Atom feed on a page: 1 to 50 items, as a list with excerpts or one line each, optionally only those in chosen categories, with dates or how long ago and the authors.
- Confluence administrators approve the domains feeds may come from, up to 100, by pasting a feed's address or typing its domain, under **Confluence administration → Apps → RSS Feed Macro**.
- After a successful read, views use the app's copy for an hour. When a read fails, the page shows the last copy, up to 7 days old, with its age and the reason, and the app tries again after a few minutes (or the wait the feed asks for, up to an hour).
- Feeds that redirect to another domain are followed, up to five hops, when every domain is approved; otherwise the macro names the redirect and the domain to approve.
