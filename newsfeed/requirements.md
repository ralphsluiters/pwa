# Requirements: News Feed PWA (Newsfeed)

## 1. Overview
A Progressive Web App (PWA) for reading RSS/Atom feeds (similar to Feedly), used primarily on a mobile phone. Feeds are organised in groups. The app shows all unread articles as a compact card list; articles are triaged by swiping (mark as read / read later) and opened in a clean reading view. Per-feed rules (auto-expiry, keyword muting, retention) keep the inbox small.

## 2. Goals
- Fast triage of many unread articles with swipe gestures, one hand, on mobile.
- Installable on the home screen and readable offline.
- Every action is reversible (undo).
- Full data portability through a versioned backup (state + settings + feeds).
- Noise reduction through per-feed expiry and keyword rules.

## 3. Non-Goals (v1)
- No user accounts, no server-side storage or cloud sync.
- No sharing/social features, no comments, no recommendation/AI features.
- No full-text extraction of truncated articles from the source website (only what the feed delivers).
- No push notifications for new articles.
- No paywalled-content handling.

## 4. Users
Single user per device who follows news/blog sources (e.g. Golem.de).

## 5. Terminology
- **Feed:** a subscribed RSS/Atom source (URL, title, icon).
- **Group (Category):** named collection of feeds. A feed belongs to exactly one group (or "Ungrouped").
- **Article (Entry):** one item of a feed.
- **Unread / Read:** read status of an article.
- **Opened:** the article was opened in the full reading view (implies read).
- **Read later:** article flagged for a separate list.
- **Page:** the articles currently visible on screen (one screenful of the list). Swiping a page away marks all of its articles as read.
- **Muted article:** article whose title contains a muted keyword of its feed; shown greyed out.
- **Expiry feed:** feed whose unread articles are marked read automatically after N days.
- **Retention:** number of days after which read articles are removed from the app.
- **Backup:** versioned JSON file with all feeds, groups, settings and article states.

## 6. Functional Requirements

### 6.1 Feeds and groups
- FR-1: The user can add a feed by URL. Entering a website URL triggers feed auto-discovery (`<link rel="alternate" type="application/rss+xml|atom+xml">`). The feed is validated and fetched before it is saved; errors (unreachable, not a feed) are shown clearly.
- FR-2: The app supports **RSS 0.9x/1.0/2.0, Atom** and **OPML**. Example feed for testing: `https://rss.golem.de/rss.php?feed=RSS2.0`.
- FR-3: OPML import: the user picks an OPML file (or pastes its content). Outline hierarchy is mapped to groups; the dialog shows the feeds to be added (with duplicates marked) and lets the user confirm. OPML export of all feeds/groups is available.
- FR-4: The user can create, rename, reorder and delete groups. Deleting a group asks whether its feeds are moved to "Ungrouped" or deleted.
- FR-5: The user can move a feed to another group, rename it, change its URL and delete it (with confirmation; deletes its articles).
- FR-6: Duplicate feed URLs are rejected (normalised URL comparison).
- FR-7: Feed title and icon (favicon or feed image) are taken from the feed and cached.

### 6.2 Fetching and refreshing
- FR-8: Feeds are refreshed on app start, on pull-to-refresh and via a refresh button; optionally periodically while the app is open (interval configurable, default 30 min). Periodic background sync is used where supported (best effort).
- FR-9: New articles are identified by GUID/ID (fallback: link, then hash of title + date) so that no article is added twice. Updated articles keep their read state.
- FR-10: Refresh runs in parallel with a limit (e.g. 4 concurrent requests), shows progress and reports failing feeds without blocking the others. Failing feeds are marked with a warning and the last error.
- FR-11: Offline: the app opens with the stored articles; refresh is disabled with a hint; refresh resumes when online.
- FR-12: Conditional requests (ETag / Last-Modified) are used where the server and browser allow it.
- FR-13: Fetching feeds directly from the browser is blocked by CORS for many sites; see section 11 for the proxy requirement. The proxy URL is configurable in the settings (empty = direct fetch).

### 6.3 Unread list (main view)
- FR-14: The home view shows all **unread** articles across all feeds, newest first (sort order switchable: newest / oldest first), with filter chips per group and a feed filter.
- FR-15: Feeds (and groups) without unread articles are **hidden by default** in navigation and filters; a toggle "Leere Feeds anzeigen" shows them. Unread counters are shown per group and feed.
- FR-16: Each article is shown as a card with: headline, the first lines of text (plain text, HTML stripped, about 2–3 lines), feed name/icon, publication time (relative) and — if the feed provides one — a thumbnail image (enclosure, `media:content`, `media:thumbnail`, or first `<img>` of the content). Cards without image use the full width for text.
- FR-17: Muted articles (FR-31) are shown greyed out.
- FR-18: Long lists are loaded progressively (virtualised or paged) so that thousands of articles remain smooth.
- FR-19: An empty state ("Alles gelesen") is shown when no unread articles remain.

### 6.4 Gestures and triage
- FR-20: **Swipe right** on an article marks it as read; the card slides out of the list.
- FR-21: **Swipe left** on an article flags it for **Read later** (Späterlesen); it leaves the unread list and appears in the Read-later list. (Swipe directions may be swapped in the settings.)
- FR-22: **No paging, no whole-page swipe.** The list is continuous. A **reload button (🔄)** (also pull-to-refresh) fetches all feeds, runs maintenance and rebuilds the list so that all read articles drop out. Articles opened in the reader stay dimmed in the list until the next reload.
- FR-23: Every mark-as-read / read-later action is **undoable**: a snackbar ("Rückgängig") is shown for several seconds after single and page actions, and the last actions are reversible via an undo button in the toolbar (undo stack of at least the last 20 actions). Items marked read can always be restored through the "Recently read" list (FR-37).
- FR-25: Desktop fallback: buttons/keyboard shortcuts (e.g. `j`/`k` navigate, `m` read, `l` later, `o` open) in addition to gestures.
- FR-26: Gestures show colour/icon feedback while dragging (e.g. green check for read, blue bookmark for later).

### 6.5 Reading view
- FR-27: Tapping an article opens the **full article view**: headline, feed, date, author (if available), hero image (if available) and the complete content from the feed (`content:encoded` / Atom `content` / `description`) in a clean, readable layout (sanitised HTML; scripts, iframes and tracking pixels removed; images scaled to the width; adjustable font size; light/dark).
- FR-28: Opening an article **automatically marks it as read** and as **opened** (FR-38). Closing returns to the same scroll position in the list.
- FR-29: If the feed entry has a link, a button "Im Browser öffnen" opens the original article in a new tab/browser. If no link exists, the button is hidden.
- FR-30: In the reading view the user can: mark unread again, toggle Read later, go to the next/previous article in the current list (swipe or buttons), and share the link (Web Share API where available).

### 6.5a Per-feed rules
- FR-31: **Keyword muting:** per feed a list of words/phrases can be defined (case-insensitive, whole word or substring configurable). If a word occurs in an article title, the article is shown greyed out; per feed the user chooses the behaviour: *grey out only* or *grey out and mark read automatically*. Changing the list re-evaluates existing unread articles (the user is asked whether to apply it retroactively).
- FR-32: **Expiry feeds:** a feed can be flagged "mit Ablauf" with a number of days N. Unread articles older than N days (by publication date, fallback: fetch date) are marked read automatically (evaluated on app start, on refresh and daily while open). They behave like normally read articles (undoable, shown in "Recently read").
- FR-33: **Retention:** read articles are removed from the app N days after they were marked read (configurable per feed, global default 30 days). Articles flagged "Read later" are never removed automatically. Removed articles are not re-added by later refreshes as long as they are still present in the feed (their IDs are kept in a lightweight "seen" list per feed, pruned when they disappear from the feed).
- FR-34: Defaults for the rules are configurable globally and can be overridden per feed.

### 6.6 Lists
- FR-35: **Read later** list: all flagged articles, newest flagged first; swipe right marks read (and removes the flag), swipe left removes the flag only (back to unread); tap opens the reading view.
- FR-36: **Recently read** list: all articles marked read (via swipe, page swipe, opening, expiry or muting), newest action first, with the reason shown (swiped / opened / expired / muted). Per entry the user can mark it unread again (swipe or button). Entries disappear after the retention period (FR-33).
- FR-37: Recently read offers a filter/toggle **"Nur geöffnete"** that shows only articles that were opened in the full view.
- FR-38: Each article stores: `read` (bool), `readAt`, `readReason` (`swipe`|`page`|`opened`|`expired`|`muted`), `opened` (bool), `openedAt`, `readLater` (bool), `readLaterAt`.
- FR-39: Marking an article unread again clears `read`, `readAt` and `readReason`; `opened` is kept for history unless the user resets it.

### 6.7 Search
- FR-40: A search field searches words in article **title, text/content, feed name and author** across all stored articles (unread, read, read later). Results show the status of each article and can be limited to unread / read later / all, and to a group or feed.
- FR-41: Search is case- and diacritic-insensitive, supports multiple words (AND) and quoted phrases, highlights matches in the result and responds instantly (index kept locally, < 300 ms for 10,000 articles).

### 6.8 Backup and restore
- FR-42: The user can **create a backup** (menu) as a JSON file: `"type": "newsfeed-backup"`, `"version": N`. It contains all groups, all feeds (including URLs, per-feed rules, keyword lists, expiry and retention settings), all global settings, and the **status of all stored articles** (read/unread, read-later, opened, timestamps, reason). Article content may be included optionally ("mit Artikelinhalten") to enable offline restore; without content, only the state keyed by article ID plus the "seen" lists is stored and content is re-fetched from the feeds.
- FR-43: The backup format is **versioned**. The importer checks `version`: older versions are migrated step by step (migration functions v1→v2→…); files with a newer version than the app supports are rejected with a clear message; unknown fields are ignored.
- FR-44: **Restore** reads a backup file via file picker, shows a summary (groups, feeds, articles, read/unread counts, backup date, version) and, after confirmation, replaces all data. Invalid files are rejected without changing existing data. Optionally "Zusammenführen" merges (existing read states win on newer timestamps).
- FR-45: Export uses the Web Share API / file download, whichever is available (share sheet on touch devices, download on desktop), with a confirmation dialog and a result message. The date of the last backup is shown in the settings together with a reminder hint when the last backup is older than 30 days.
- FR-46: Backup → restore → backup yields equivalent data (round-trip stable).

### 6.9 Settings
- FR-47: Global settings: refresh interval, sort order, swipe direction mapping, default retention days, default expiry (off), default keyword behaviour, font size of reading view, theme (system/light/dark), proxy URL, show empty feeds, confirm on page swipe (on/off), snippet length (lines).
- FR-48: "Über die App" shows version, the splash content and storage usage; the user can clear cached images/articles (keeping feeds and settings).

### 6.10 Splash screen
- FR-49: On every start a splash screen with the title **"Newsfeed"** and the subtitle **"VibeCoded by Ralph Sluiters"** is shown for about **1 second**, then fades to the main view. Tapping it closes it immediately. The version number is shown small in a corner.

## 7. Data Model (local, IndexedDB; JSON representation)
```json
{
  "type": "newsfeed-backup",
  "version": 1,
  "createdAt": "2026-12-02T10:00:00Z",
  "settings": {
    "refreshMinutes": 30, "sort": "newest", "swipeRight": "read", "swipeLeft": "later",
    "defaultRetentionDays": 30, "defaultExpiryDays": null, "proxyUrl": "",
    "theme": "system", "showEmptyFeeds": false, "fontScale": 1.0
  },
  "groups": [ { "id": "uuid", "name": "Tech", "order": 0 } ],
  "feeds": [
    {
      "id": "uuid",
      "groupId": "uuid",
      "url": "https://rss.golem.de/rss.php?feed=RSS2.0",
      "title": "Golem.de",
      "expiry": { "enabled": true, "days": 3 },
      "retentionDays": 14,
      "mutedWords": ["Gutschein", "Angebot"],
      "mutedAction": "grey",
      "seenIds": ["guid1", "guid2"]
    }
  ],
  "articles": [
    {
      "id": "feedId:guid",
      "feedId": "uuid",
      "guid": "…",
      "title": "…",
      "link": "https://…",
      "author": "…",
      "published": "2026-12-02T08:00:00Z",
      "fetched": "2026-12-02T09:00:00Z",
      "image": "https://…",
      "summary": "plain text start",
      "content": "<sanitised html>",
      "state": {
        "read": true, "readAt": "…", "readReason": "swipe",
        "opened": false, "openedAt": null,
        "readLater": false, "readLaterAt": null
      }
    }
  ]
}
```
- IndexedDB stores: `groups`, `feeds`, `articles` (indexes: feedId, published, read, readLater, readAt), `meta`. localStorage only for small UI settings.
- The same `version` number is used for the IndexedDB schema (migrations run on upgrade) and the backup format.

## 8. Non-Functional Requirements
- NFR-1 **Platform:** Current mobile Safari (iOS) and Chrome (Android); desktop browsers supported.
- NFR-2 **PWA:** Web app manifest, service worker, installable, icons, standalone display mode.
- NFR-3 **Offline:** Stored articles (incl. content and cached thumbnails) are readable offline; actions are stored locally.
- NFR-4 **Storage:** IndexedDB; the app requests persistent storage where available; storage usage is visible and old data is cleaned up via retention.
- NFR-5 **Privacy:** No analytics/tracking. Data leaves the device only for fetching feeds (and the configured proxy). Remote images in articles are loaded only on demand when offline-cache is unavailable; tracking pixels are stripped.
- NFR-6 **Security:** Feed HTML is sanitised (allow-list) before display; external links open with `rel="noopener noreferrer"`; a Content Security Policy is set; XML is parsed with `DOMParser` (no external entities).
- NFR-7 **Usability:** Mobile-first, one-hand use, large tap targets, smooth gesture animations (60 fps), haptic feedback where supported, light/dark mode.
- NFR-8 **Performance:** Start < 2 s; list interactions < 100 ms; refresh of 50 feeds in the background without blocking the UI (parsing on the main thread, since DOMParser is unavailable in workers).
- NFR-9 **Accessibility:** Contrast, screen-reader labels, scalable fonts, all gestures also available as buttons/menus.
- NFR-10 **Hosting:** Static files over HTTPS (e.g. GitHub Pages); the proxy (if needed) is a separate small service.
- NFR-11 **Scale:** At least 100 feeds and 20,000 stored articles.
- NFR-12 **Internationalisation:** UI language German; dates/times in local format and time zone.

## 9. UI Screens
1. **Splash:** "Newsfeed" – "VibeCoded by Ralph Sluiters", 1 s.
2. **Home / Unread:** group chips (empty ones hidden), article cards, pull-to-refresh, search icon, undo button, menu.
3. **Article card interaction:** swipe right (read), swipe left (later), swipe up on list (page read).
4. **Reading view:** hero image, headline, content, buttons: open in browser, unread, later, previous/next, share.
5. **Read later list.**
6. **Recently read list** with "Nur geöffnete" toggle.
7. **Search:** field, filters, result list with highlights.
8. **Feeds & groups management:** add feed / OPML import, groups, move/rename/delete, per-feed rules (expiry, keywords, retention), error status.
9. **Settings:** global settings, backup/restore, about.
10. **Menu (⋮):** add feed, import OPML, export OPML, create backup, restore backup, settings, about.

## 10. Acceptance Criteria (examples)
- AC-1: Adding `https://rss.golem.de/rss.php?feed=RSS2.0` creates a feed with title, and its articles appear as unread cards with headline, first lines of text and image if present.
- AC-2: An Atom feed and an OPML file with nested groups are imported correctly; OPML creates the groups and feeds, duplicates are skipped and reported.
- AC-3: Swiping an article right removes it from the unread list and adds it to "Recently read"; "Rückgängig" restores it as unread at its original position.
- AC-4: Swiping left moves an article to "Späterlesen"; it is not deleted by retention.
- AC-5: Pressing the reload button refreshes all feeds and removes all read articles from the list.
- AC-6: A feed with zero unread articles is not shown in the group/feed navigation unless "Leere Feeds anzeigen" is active.
- AC-7: Tapping an article opens the full text; after returning it is read and also appears under "Nur geöffnete". "Im Browser öffnen" opens the original link; for entries without link the button is absent.
- AC-8: Searching "kubernetes" finds articles containing it in title or content, including already read ones, and highlights the match.
- AC-9: With expiry = 3 days on a feed, an unread article published 4 days ago is marked read automatically after the next refresh and appears in "Recently read" with reason "expired".
- AC-10: With muted word "Gutschein" on a feed, a title containing it is shown greyed out (or marked read, depending on setting).
- AC-11: A read article of a feed with retention 14 days is removed 14 days after it was read and is not re-added by the next refresh.
- AC-12: Creating a backup, wiping the app data and restoring the file restores groups, feeds, settings, rules and the read/unread/later/opened state of all articles identically (round trip).
- AC-13: A backup with an older `version` is migrated and imported; a backup with a newer version is rejected with a message without data change; an invalid file changes nothing.
- AC-14: The splash screen "Newsfeed / VibeCoded by Ralph Sluiters" is visible about one second after start.
- AC-15: The app opens offline and shows stored articles; opening a stored article works offline.
- AC-16: The version number (`version.js`) is increased with every code change.

## 11. Open Questions / Risks
1. **CORS (critical):** Most feeds (including Golem.de) do not send `Access-Control-Allow-Origin`, so a pure static PWA cannot fetch them directly. Options: (a) small own proxy (e.g. Cloudflare Worker / serverless function) that fetches the feed and adds CORS headers — recommended, configurable via FR-13; (b) public CORS proxies (privacy/reliability concerns); (c) native wrapper (Capacitor) without CORS limits. Which option is wanted for v1? The proxy must restrict targets (no SSRF to private networks) and rate-limit.
2. **Background refresh:** Periodic Background Sync is only available on Chrome/Android installed PWAs; on iOS new articles are fetched when the app opens. Acceptable?
3. **Swipe-up page gesture:** Conflicts with normal scrolling. Proposal: a dedicated "pull-up" at the end of the list/page bottom and/or an overscroll gesture with a threshold, plus an explicit button. To be validated on real devices.
4. **Page definition:** Resolved — no paging (see FR-22).
5. **Storage limits:** iOS Safari may evict data; backups (FR-42/45) with a reminder are the safety net. Should article content be part of the backup by default?
6. **Images:** Caching thumbnails offline increases storage; proposal: cache only thumbnails of unread/read-later articles, limited to a size budget.
7. **Truncated feeds:** Some feeds only deliver a teaser; v1 shows the teaser and the "Im Browser öffnen" button. Reader-mode extraction is a possible later feature.
8. **Muted words match mode:** substring vs. whole word default — proposal: whole word, case-insensitive.
9. **Tech stack:** Proposal analogous to the flashcard app: vanilla JS (ES modules), IndexedDB, no build step, feed parsing via `DOMParser` on the main thread. CORS strategy (decided): direct fetch → own proxy (Cloudflare Worker, URL in settings, see `worker/worker.js`) → public CORS proxies (toggle in settings).

## 12. Milestones
1. M1: Project skeleton, manifest, service worker, splash screen, IndexedDB layer with migrations.
2. M2: Feed parsing (RSS/Atom/OPML), feed/group management, proxy integration, refresh.
3. M3: Unread list with cards, swipe gestures, undo, empty-feed hiding.
4. M4: Reading view, open in browser, opened tracking, Read later and Recently read lists.
5. M5: Per-feed rules (expiry, muted words, retention), search.
6. M6: Versioned backup/restore, OPML export, settings.
7. M7: Polish, accessibility, offline testing on real devices.
