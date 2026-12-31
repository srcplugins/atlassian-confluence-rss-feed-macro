# RSS Feed Macro for Confluence

[![Check](https://github.com/srcplugins/atlassian-confluence-rss-feed-macro/actions/workflows/check.yml/badge.svg?branch=main)](https://github.com/srcplugins/atlassian-confluence-rss-feed-macro/actions/workflows/check.yml?query=branch%3Amain)

**Feed updates on your Confluence pages.**

Stop pasting release notes and status updates into Confluence pages. Insert the RSS Feed macro, enter an RSS or Atom feed's address, and the page shows the feed's latest items with their links. A Confluence administrator approves each domain feeds may come from, and the app reads nothing else.

[Watch the demo](https://youtu.be/9eiO23I3Fvo) · [Atlassian Marketplace](https://marketplace.atlassian.com/apps/1429367769/rss-feed-macro-for-confluence) · [Website](https://srcplugins.com/plugins/atlassian/rss-feed-macro-for-confluence/)

## Features

- **A feed on a page.** Insert **RSS Feed** in the editor (type `/`) and enter the feed's `https://` address under **Feed URL**. The macro shows the feed's title (linked to the feed's site when the feed names one) and its latest items (5 unless you choose up to 50 under **Items to show, 1 to 50**) in the feed's order, newest first when the feed lists oldest first, each with its date in your Confluence language and time zone. A title with a web link opens the item in a new tab; one without is plain text. An item without a title is named by the start of its excerpt, or else its link's address, or else "Untitled". RSS 2.0, RSS 1.0 (RDF) and Atom feeds work, in the character set they declare.
- **Choose what shows.** In the macro's options:
  - **Items to show, 1 to 50**: 5 when left blank, 0 or not a whole number, 50 when higher.
  - **Only items in these categories, separated by commas (empty shows all)**: category names, such as `Release, Security`, matched without regard to case. Only the feed's latest 50 items are searched; when none match, the macro says "No recent items in Release, Security."
  - **Feed title**: shown and linked to the feed's site (default), or hidden.
  - **Excerpts**: Show (default) or Hide.
  - **Dates**: the date (default), how long ago ("3 hours ago"), or hidden.
  - **Authors**: Hide (default) or Show, as "by Ana Ruiz" after the date.
  - **Layout**: **List** (title, date and excerpt; default) or **Compact** (title and date on one line).

  Items show as plain text: markup, images and media are removed (a tag written as text in a plain-text title, such as `<dialog>`, stays), and excerpts are cut at 300 characters.
- **Approved domains only.** A Confluence administrator approves each feed domain, up to 100, under **Confluence administration → Apps → RSS Feed Macro**: paste the feed's address or type its domain, and the page shows the domain it will approve. Atlassian asks them to confirm each new one. A domain covers that exact host only: `www.example.com` and `example.com` are different domains, and so are `blog.example.com` and `news.example.com`. Approve the domain exactly as the feed address spells it; for a `www.` domain or a two-label one such as `example.com`, the page names the other spelling when it isn't approved. A macro naming another domain shows "Ask a Confluence administrator to approve blog.example.com under Confluence administration → Apps → RSS Feed Macro." instead of the feed.
- **Redirects across domains.** A feed that redirects to another domain is followed, up to five hops, when every domain on the way is approved. Otherwise the macro says "The feed at example.com redirects to feeds.example.net." followed by the request to approve it.
- **Read when viewed, then from the app's copy for an hour.** The app reads a feed when a page that uses it is viewed. After a successful read, views for the next hour use the app's copy, and the next read asks the feed whether it changed, when the feed supports that.
- **The last copy when a read fails.** If a read fails, the macro shows the last copy, up to 7 days old, with its age and the reason, such as "Couldn't refresh; showing items from 3 hours ago. The feed answered HTTP 503.", or only the reason when there is no copy. It tries again after a few minutes (after the wait the feed asks for, up to an hour); views in between show the same message without contacting the feed. A domain that is no longer approved never falls back to the old copy, but a copy read less than an hour before the domain was removed, or a failure remembered before it, can still show until its time is up.

The macro works in every space, personal spaces included. It isn't supported for guests and anonymous viewers.

Feeds must be public `https://` addresses without a port or user name, up to 2,048 characters, on a domain name (internationalized names are approved in their `xn--` form). The app follows up to five redirects, each of which must also be on an approved domain; it reads at most 2 MB and waits at most 10 seconds. It sends no cookies or credentials, so feeds behind a login can't be shown. Everyone who views a page with the same feed URL sees the same copy, and anyone who can use the macro can point it at any address on an approved domain.

Rovo: not applicable. The app adds no Rovo agents or actions.

For usage, limits and troubleshooting, see the [website documentation](https://srcplugins.com/plugins/atlassian/rss-feed-macro-for-confluence/).

## Changes to Confluence

- **Installation:** adds the **RSS Feed** macro to the editor and the **RSS Feed Macro** page under **Confluence administration → Apps**.
- **Approving or removing a domain** changes only which domains the app may read from.
- **Uninstallation:** pages keep the macro and its options in their content. Uninstalling removes the approved domains, so after a reinstall an administrator approves them again. Forge keeps the app's stored feed copies for 28 days after an uninstall, but a reinstall doesn't get them back.

The app never changes pages or spaces. The macro's options are saved in the page by Confluence when someone edits the macro.

## Permissions

| Scope | Purpose |
| --- | --- |
| `storage:app` | Keep each feed's latest copy for about 7 days, so pages load quickly and survive a feed outage. |

The app also reads from the domains a Confluence administrator approves (customer-managed egress) and never contacts any other domain. It makes no Confluence requests and reads no Confluence content. Seeing the macro needs access to the page; approving domains needs Confluence administration.

## Data

For about 7 days after its last successful read (Forge can take up to 2 more days to delete an expired entry), the app stores each feed's URL, title and site link, and its latest items (up to 50, as plain text, each with its title, link, date, excerpt, author as the feed gives it, which can be an email address, and categories), when it read them, and the feed's ETag and Last-Modified. After a failed read it also stores the reason and when to try again, until the next successful read or until the entry expires. A feed that has never been read successfully still gets an entry, with its URL, the reason and when to try again, kept until that time (at most an hour; Forge can take up to 2 more days to delete it). Atlassian keeps the approved domains as the app's egress settings. The macro's options are stored in the page as the macro's parameters, with the page's versions. A feed address is used whole: a token in its query string is sent to the feed's server, and kept in the page as the macro's option and with the app's copy of the feed. Feed servers see requests from Atlassian's network, not from viewers, and nothing about viewers is stored or sent. The app logs only that an unexpected error happened, never feed URLs, items or users.

## Support

For questions, bug reports, or feature requests, email **support@srcplugins.com** or open an issue on [**GitHub**](https://github.com/srcplugins/atlassian-confluence-rss-feed-macro/issues).

## License

Licensed under the [Apache License 2.0](LICENSE.md).

Third-party components and licenses are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
